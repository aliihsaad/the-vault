import { and, desc, eq, type SQL } from 'drizzle-orm';
import {
  memoryItems,
  projects,
  projectRelationships,
} from '../database/schema.js';
import { getSetting, setSetting } from '../config/settings.js';
import { slugify } from '../rules/naming.js';
import { logActivity } from './log.service.js';
import { lifetimeUses, mapMemoryRow, readMemories } from './memory-record.js';
import { countReferences, MANY_REFERENCES } from './memory-references.js';
import { readReplacements, replaceByMerge } from './memory-replacement.service.js';
import { searchMemories, toSearchWords } from './memory-search.service.js';
import { canBeOpen, isOpenLoop, openLoopUids } from './open-loop-reader.service.js';
import { findProjectRow } from './project-lookup.service.js';
import { isDiscarded, NOT_DISCARDED } from './discarded.js';
import { createProjectProposal, isMergeSettledOrWaiting } from './proposal.service.js';
import {
  scoreProjectSimilarity,
  type ProjectSimilarityDocument,
  type ProjectSimilarityMemory,
} from './project-similarity.js';
import {
  archiveMemory,
  markMemoryPendingDelete,
  markMemoryStale,
  updateMemory,
} from './memory-update.service.js';
import { writeMemories } from './memory-write.service.js';
import { now } from '../utils/datetime.js';
import type {
  AgentDutyMaintenanceResult,
  MemoryItem,
  MergeMemoryItemsResult,
  BriefingSection,
  ProjectBriefing,
  ProjectProposal,
  ProjectReviewOptions,
  ProjectReviewResult,
  StaleArchivalOptions,
} from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

const NON_ARCHIVABLE_MEMORY_TYPES = new Set(['decision', 'plan', 'handoff']);

// Items used at least this many times are considered actively useful and stay
// protected from staleness even when untouched past the cutoff, and so are items
// that many others refer to. For the rest, age wins.
const STALE_LOW_USAGE_THRESHOLD = 3;
const PRIORITY_RANK: Record<MemoryItem['priority'], number> = {
  low: 0,
  normal: 1,
  high: 2,
  critical: 3,
  canonical: 4,
};

export function mergeMemoryItems(
  db: DB,
  logsPath: string,
  keepUid: string,
  mergeUid: string,
): MergeMemoryItemsResult | null {
  if (keepUid === mergeUid) {
    return null;
  }
  return writeMemories(db, () => mergeRecords(db, logsPath, keepUid, mergeUid)).result;
}

function mergeRecords(
  db: DB,
  logsPath: string,
  keepUid: string,
  mergeUid: string,
): MergeMemoryItemsResult | null {
  const keepItem = getMemoryItemByUid(db, keepUid);
  const mergeItem = getMemoryItemByUid(db, mergeUid);
  if (!keepItem || !mergeItem) {
    return null;
  }

  const mergedContent = mergeDistinctContent(keepItem, mergeItem);
  const mergedSummary = mergeSummary(keepItem.summary, mergeItem.summary);
  const mergedPriority = pickHigherPriority(keepItem.priority, mergeItem.priority);
  const mergedPromoted = keepItem.promoted || mergeItem.promoted;

  const updatedKeep = updateMemory(db, logsPath, keepUid, {
    summary: mergedSummary,
    content: mergedContent,
    keywords: Array.from(new Set([...keepItem.keywords, ...mergeItem.keywords])),
    tags: Array.from(new Set([...keepItem.tags, ...mergeItem.tags])),
    nextSteps: Array.from(new Set([...keepItem.nextSteps, ...mergeItem.nextSteps])),
    relatedFiles: Array.from(new Set([...keepItem.relatedFiles, ...mergeItem.relatedFiles])),
    relatedItemIds: Array.from(new Set([
      ...keepItem.relatedItemIds,
      ...mergeItem.relatedItemIds,
    ])).filter((itemUid) => itemUid !== keepUid && itemUid !== mergeUid),
    priority: mergedPriority,
    promoted: mergedPromoted || undefined,
    // Otherwise the loop would be gone with the memory that is archived now.
    openLoop: (isOpenLoop(mergeItem) && canBeOpen(keepItem.status)) || undefined,
  });

  if (!updatedKeep) {
    return null;
  }

  const updatedReferenceItemUids = replaceMergedReferences(db, logsPath, keepUid, mergeUid);
  replaceByMerge(db, keepUid, mergeUid);
  const archivedItem = archiveMemory(db, logsPath, mergeUid);

  logActivity(db, logsPath, {
    sourceClient: 'system',
    project: keepItem.project,
    actionType: 'update',
    targetItemId: keepUid,
    status: 'success',
    message: `Merged memory ${mergeUid} into ${keepUid}`,
    metadata: {
      keepUid,
      mergeUid,
      updatedReferenceItemUids,
    },
  });

  return {
    keptItem: updatedKeep,
    archivedItem,
    updatedReferenceItemUids,
  };
}

/**
 * Tiered staleness pipeline:
 *   active → stale (idle ≥ activeToStaleDays, lightly used)
 *   stale → archived (no rescue ≥ staleToArchivedDays, still lightly used)
 *   archived → pending_delete (no rescue ≥ archivedToPendingDeleteDays)
 *
 * Each transition advances at most one stage per item per run; the next
 * stage requires a fresh updatedAt window to elapse, giving the user real
 * wall-clock time to intervene. pending_delete is terminal-for-the-agent —
 * actual deletion requires explicit user confirmation.
 *
 * Backward compat: if a number is passed instead of an options object, it
 * is interpreted as activeToStaleDays; the later cutoffs scale from it
 * (×2 and ×4) so existing call sites keep their semantics.
 */
export function executeStaleArchival(
  db: DB,
  logsPath: string,
  optionsOrDays?: StaleArchivalOptions | number,
): AgentDutyMaintenanceResult {
  if (optionsOrDays === undefined && !getBooleanSetting(db, 'agent.stale_archival.enabled', false)) {
    return { archivedItemUids: [], staledItemUids: [], pendingDeleteItemUids: [] };
  }

  const opts = normalizeStaleOptions(optionsOrDays ?? {
    activeToStaleDays: getNumberSetting(db, 'agent.stale_archival.active_to_stale_days', 30),
    staleToArchivedDays: getNumberSetting(db, 'agent.stale_archival.stale_to_archived_days', 30),
    archivedToPendingDeleteDays: getNumberSetting(db, 'agent.stale_archival.archived_to_pending_delete_days', 60),
  });
  const dayMs = 24 * 60 * 60 * 1000;
  const nowMs = Date.now();
  const activeCutoff = nowMs - opts.activeToStaleDays * dayMs;
  const staleCutoff = nowMs - opts.staleToArchivedDays * dayMs;
  const archivedCutoff = nowMs - opts.archivedToPendingDeleteDays * dayMs;

  const archivedItemUids: string[] = [];
  const staledItemUids: string[] = [];
  const pendingDeleteItemUids: string[] = [];

  const items = db.select().from(memoryItems).all().map(mapMemoryRow);
  const references = countReferences(db);
  const openLoops = new Set(openLoopUids(db));
  for (const item of items) {
    if (openLoops.has(item.itemUid)) continue;
    if (item.promoted || !isLightlyUsed(item, references)) continue;
    if (NON_ARCHIVABLE_MEMORY_TYPES.has(item.memoryType)) continue;

    if (item.status === 'active' && hasRestedSince(item, activeCutoff)) {
      if (markMemoryStale(db, logsPath, item.itemUid)) {
        staledItemUids.push(item.itemUid);
      }
      continue;
    }

    if (item.status === 'stale' && hasRestedSince(item, staleCutoff)) {
      if (archiveMemory(db, logsPath, item.itemUid)) {
        archivedItemUids.push(item.itemUid);
      }
      continue;
    }

    if (item.status === 'archived' && hasRestedSince(item, archivedCutoff)) {
      if (markMemoryPendingDelete(db, logsPath, item.itemUid)) {
        pendingDeleteItemUids.push(item.itemUid);
      }
    }
  }

  const summaryCounts = {
    staled: staledItemUids.length,
    archived: archivedItemUids.length,
    pendingDelete: pendingDeleteItemUids.length,
  };
  if (summaryCounts.staled + summaryCounts.archived + summaryCounts.pendingDelete > 0) {
    logActivity(db, logsPath, {
      sourceClient: 'system',
      actionType: 'archive',
      status: 'success',
      message:
        `Lifecycle pass: staled=${summaryCounts.staled}, archived=${summaryCounts.archived}, ` +
        `pending_delete=${summaryCounts.pendingDelete}`,
      metadata: {
        ...opts,
        staledItemUids,
        archivedItemUids,
        pendingDeleteItemUids,
      },
    });
  }

  return {
    archivedItemUids,
    staledItemUids,
    pendingDeleteItemUids,
  };
}

function normalizeStaleOptions(
  optionsOrDays: StaleArchivalOptions | number,
): Required<StaleArchivalOptions> {
  if (typeof optionsOrDays === 'number') {
    const base = optionsOrDays;
    return {
      activeToStaleDays: base,
      staleToArchivedDays: base * 2,
      archivedToPendingDeleteDays: base * 4,
    };
  }
  return {
    activeToStaleDays: optionsOrDays.activeToStaleDays ?? 30,
    staleToArchivedDays: optionsOrDays.staleToArchivedDays ?? 30,
    archivedToPendingDeleteDays: optionsOrDays.archivedToPendingDeleteDays ?? 60,
  };
}

function hasRestedSince(item: MemoryItem, cutoffTime: number): boolean {
  // Whichever came last: being opened, or being changed. Every transition
  // bumps updatedAt, so each stage gets its full rest. Going by the last
  // access alone moved old memories through all the stages within hours.
  const changed = Date.parse(item.updatedAt || item.createdAt);
  const opened = item.lastAccessedAt ? Date.parse(item.lastAccessedAt) : changed;
  return Math.max(changed, opened) <= cutoffTime;
}

/** Whether nothing but its age decides if a memory is kept. */
export function isLightlyUsed(item: MemoryItem, references: Map<string, number>): boolean {
  return lifetimeUses(item) < STALE_LOW_USAGE_THRESHOLD
    && (references.get(item.itemUid) ?? 0) < MANY_REFERENCES;
}

/** The live memories of a project, the newest first, apart from those that a newer one replaced. */
function readProject(db: DB, project: string): { counting: MemoryItem[]; replaced: MemoryItem[] } {
  const live = db
    .select()
    .from(memoryItems)
    .where(eq(memoryItems.project, project))
    .all()
    .map(mapMemoryRow)
    .filter((item) => !isDiscarded(item))
    .sort(sortNewestFirst);
  const replacements = readReplacements(db);
  const isReplaced = ({ itemUid }: MemoryItem) => replacements.currentOf(itemUid) !== null;
  return { counting: live.filter((item) => !isReplaced(item)), replaced: live.filter(isReplaced) };
}

/**
 * What is good to know about a project, whatever the question: its promoted
 * decisions, active plans and latest handoffs, and what has the keywords.
 */
export function surfaceProactiveContext(
  db: DB,
  project: string,
  sessionKeywords: string[] = [],
  limit: number = 5,
): MemoryItem[] {
  const replacements = readReplacements(db);
  const newest = (count: number, ...conditions: SQL[]) => db
    .select({ itemUid: memoryItems.itemUid })
    .from(memoryItems)
    .where(and(eq(memoryItems.project, project), NOT_DISCARDED, ...conditions))
    .orderBy(desc(memoryItems.updatedAt), memoryItems.id)
    .all()
    .filter(({ itemUid }) => replacements.currentOf(itemUid) === null)
    .slice(0, count);

  const found = [
    ...newest(limit, eq(memoryItems.promoted, true), eq(memoryItems.memoryType, 'decision')),
    ...newest(limit, eq(memoryItems.memoryType, 'plan'), eq(memoryItems.status, 'active')),
    ...newest(Math.min(2, limit), eq(memoryItems.memoryType, 'handoff')),
    ...searchMemories(db, toSearchWords(sessionKeywords), { project })
      .filter(({ itemUid }) => replacements.currentOf(itemUid) === null),
  ];
  return readMemories(db, [...new Set(found.map(({ itemUid }) => itemUid))].slice(0, limit));
}

export function buildProjectBriefing(
  db: DB,
  project: string,
  sessionKeywords: string[] = [],
  limit: number = 5,
): ProjectBriefing {
  const { counting: items, replaced } = readProject(db, project);

  const isKey = (item: MemoryItem) => item.promoted || item.priority === 'canonical';
  const isBrain = findProjectRow(db, project)?.projectType === 'brain_context';
  const sections: Record<BriefingSection, MemoryItem[]> = {
    keyKnowledge: [...items.filter(isKey), ...(isBrain ? items.filter((item) => !isKey(item)) : [])],
    promotedDecisions: items.filter((item) => item.memoryType === 'decision' && item.promoted),
    activePlans: items.filter((item) => item.memoryType === 'plan' && item.status === 'active'),
    recentSummaries: items.filter((item) => item.memoryType === 'summary' || item.memoryType === 'session'),
    recentHandoffs: items.filter((item) => item.memoryType === 'handoff'),
    promotedItems: items.filter((item) => item.promoted),
  };

  return {
    project,
    keyKnowledge: sections.keyKnowledge.slice(0, limit),
    promotedDecisions: sections.promotedDecisions.slice(0, limit),
    activePlans: sections.activePlans.slice(0, limit),
    recentSummaries: sections.recentSummaries.slice(0, limit),
    recentHandoffs: sections.recentHandoffs.slice(0, Math.min(3, limit)),
    promotedItems: sections.promotedItems.slice(0, limit),
    proactiveContext: surfaceProactiveContext(db, project, sessionKeywords, limit),
    totals: {
      keyKnowledge: sections.keyKnowledge.length,
      promotedDecisions: sections.promotedDecisions.length,
      activePlans: sections.activePlans.length,
      recentSummaries: sections.recentSummaries.length,
      recentHandoffs: sections.recentHandoffs.length,
      promotedItems: sections.promotedItems.length,
    },
    replacedLeftOut: replaced.length,
  };
}

function replaceMergedReferences(
  db: DB,
  logsPath: string,
  keepUid: string,
  mergeUid: string,
): string[] {
  const updatedReferenceItemUids: string[] = [];
  const items = db.select().from(memoryItems).all().map(mapMemoryRow);

  for (const item of items) {
    if (item.itemUid === keepUid || item.itemUid === mergeUid) {
      continue;
    }

    if (!item.relatedItemIds.includes(mergeUid)) {
      continue;
    }

    const nextRelated = item.relatedItemIds.map((relatedUid) =>
      relatedUid === mergeUid ? keepUid : relatedUid,
    );

    updateMemory(db, logsPath, item.itemUid, {
      relatedItemIds: Array.from(new Set(nextRelated)).filter((uid) => uid !== item.itemUid),
    });
    updatedReferenceItemUids.push(item.itemUid);
  }

  return updatedReferenceItemUids;
}

function mergeDistinctContent(keepItem: MemoryItem, mergeItem: MemoryItem): string | undefined {
  const baseSections = [keepItem.content?.trim()].filter(Boolean) as string[];
  const mergeSummaryBlock = `Merged summary from ${mergeItem.title} (${mergeItem.itemUid}):\n${mergeItem.summary.trim()}`;
  const mergeContentBlock = mergeItem.content?.trim()
    ? `Merged content from ${mergeItem.title} (${mergeItem.itemUid}):\n${mergeItem.content.trim()}`
    : '';

  if (!baseSections.some((section) => section.includes(mergeSummaryBlock))) {
    baseSections.push(mergeSummaryBlock);
  }
  if (mergeContentBlock && !baseSections.some((section) => section.includes(mergeContentBlock))) {
    baseSections.push(mergeContentBlock);
  }

  return baseSections.length > 0 ? baseSections.join('\n\n') : undefined;
}

function mergeSummary(left: string, right: string): string {
  const normalizedLeft = left.trim();
  const normalizedRight = right.trim();

  if (!normalizedLeft) {
    return normalizedRight;
  }
  if (!normalizedRight || normalizedLeft === normalizedRight) {
    return normalizedLeft;
  }
  if (normalizedLeft.includes(normalizedRight)) {
    return normalizedLeft;
  }
  if (normalizedRight.includes(normalizedLeft)) {
    return normalizedRight;
  }

  const merged = `${normalizedLeft}\n\nMerged note: ${normalizedRight}`;
  return merged.length <= 5000 ? merged : merged.slice(0, 4997).trimEnd() + '...';
}

function pickHigherPriority(
  left: MemoryItem['priority'],
  right: MemoryItem['priority'],
): MemoryItem['priority'] {
  return PRIORITY_RANK[left] >= PRIORITY_RANK[right] ? left : right;
}

function getMemoryItemByUid(db: DB, itemUid: string): MemoryItem | null {
  const row = db
    .select()
    .from(memoryItems)
    .where(eq(memoryItems.itemUid, itemUid))
    .get();

  return row ? mapMemoryRow(row) : null;
}

function sortNewestFirst(left: MemoryItem, right: MemoryItem): number {
  return Date.parse(right.updatedAt) - Date.parse(left.updatedAt);
}

// ===========================================================================
// Project review
// Looks for projects that are probably the same as this one, and suggests
// merging them. Off by default: agent.project_maintenance.enabled, with a pause
// between two reviews of a project and a minimum number of memories.
// ===========================================================================

const PROJECT_REVIEW_LAST_KEY = 'agent.project_maintenance.last_review_per_project';

export function executeProjectReview(
  db: DB,
  logsPath: string,
  projectName: string,
  options: ProjectReviewOptions = {},
): ProjectReviewResult {
  const reviewedAt = now();
  const force = options.force === true;
  const dryRun = options.dryRun === true;

  const enabled = getBooleanSetting(db, 'agent.project_maintenance.enabled', false);
  if (!enabled && !force) {
    return emptyReviewResult(projectName, 'disabled', reviewedAt);
  }

  const projectRow = findProjectRow(db, projectName);
  if (!projectRow) {
    return emptyReviewResult(projectName, 'project_not_found', reviewedAt);
  }

  const canonicalName = projectRow.name;
  const projectSlug = slugify(canonicalName);

  // Cooldown gate
  const cooldownDays = getNumberSetting(db, 'agent.project_maintenance.cooldown_days', 7);
  const lastReviewed = getLastReviewedMap(db);
  const lastTs = lastReviewed[projectSlug];
  if (!force && lastTs && cooldownDays > 0) {
    const lastTime = Date.parse(lastTs);
    if (!Number.isNaN(lastTime)) {
      const cutoff = Date.now() - cooldownDays * 24 * 60 * 60 * 1000;
      if (lastTime > cutoff) {
        return emptyReviewResult(canonicalName, 'cooldown', reviewedAt);
      }
    }
  }

  // Item threshold gate
  const minItems = getNumberSetting(db, 'agent.project_maintenance.min_items_for_review', 3);
  const projectItems = db
    .select()
    .from(memoryItems)
    .where(eq(memoryItems.project, canonicalName))
    .all()
    .map(mapMemoryRow);
  const activeItems = projectItems.filter((item) => !isDiscarded(item));
  if (!force && activeItems.length < minItems) {
    return emptyReviewResult(canonicalName, 'below_item_threshold', reviewedAt);
  }

  const proposalsCreated: ProjectProposal[] = [];
  let candidatesEvaluated = 0;

  const mergeMaxItems = getNumberSetting(db, 'agent.project_maintenance.merge_candidate_max_items', 2);
  const mergeCandidates = findMergeCandidates(db, projectRow.id, canonicalName, mergeMaxItems);
  for (const candidate of mergeCandidates) {
    candidatesEvaluated += 1;
    if (dryRun || isMergeSettledOrWaiting(db, candidate.sourceProject, candidate.targetProject)) continue;
    const created = createProjectProposal(db, logsPath, {
      project: candidate.targetProject,
      payload: {
        type: 'merge',
        sourceProject: candidate.sourceProject,
        targetProject: candidate.targetProject,
      },
      rationale: candidate.rationale,
      confidence: candidate.confidence,
      evidenceItemUids: candidate.evidenceItemUids,
      createdBy: 'agent',
    });
    proposalsCreated.push(created);
  }

  // Persist cooldown stamp
  lastReviewed[projectSlug] = reviewedAt;
  setSetting(db, PROJECT_REVIEW_LAST_KEY, lastReviewed);

  if (proposalsCreated.length > 0) {
    logActivity(db, logsPath, {
      timestamp: reviewedAt,
      sourceClient: 'system',
      project: canonicalName,
      actionType: 'enrich',
      status: 'success',
      message: `Project review created ${proposalsCreated.length} proposal(s) for ${canonicalName}`,
      metadata: {
        dutyType: 'project_review',
        candidatesEvaluated,
        proposalUids: proposalsCreated.map((p) => p.proposalUid),
      },
    });
  }

  return {
    project: canonicalName,
    skipped: false,
    proposalsCreated,
    candidatesEvaluated,
    reviewedAt,
  };
}

interface MergeCandidate {
  sourceProject: string;
  targetProject: string;
  rationale: string;
  confidence: number;
  evidenceItemUids: string[];
}

/**
 * Find likely duplicate projects using identity, naming, description, memory
 * topics, and related-file evidence. A name-only match still requires a small
 * side, preserving the old typo-cleanup behavior. Strong semantic/file matches
 * may compare two established projects with unrelated names. Brain and Work
 * projects are never compared as merge candidates.
 */
function findMergeCandidates(
  db: DB,
  projectId: number,
  canonicalName: string,
  maxItems: number,
): MergeCandidate[] {
  const allProjects = db.select().from(projects).all();
  const reviewedProject = allProjects.find((row) => row.id === projectId);
  const others = allProjects.filter((row) => row.id !== projectId);
  if (!reviewedProject || others.length === 0) return [];

  const activeItemsByProject = new Map<string, MemoryItem[]>();
  for (const item of db.select().from(memoryItems).all().map(mapMemoryRow)) {
    if (isDiscarded(item)) continue;
    const projectItems = activeItemsByProject.get(item.project) || [];
    projectItems.push(item);
    activeItemsByProject.set(item.project, projectItems);
  }

  const allRels = db.select().from(projectRelationships).all();
  const candidates: MergeCandidate[] = [];
  const reviewedItems = activeItemsByProject.get(canonicalName) || [];
  const reviewedDocument = toProjectSimilarityDocument(reviewedProject, reviewedItems);

  for (const other of others) {
    const linked = allRels.some(
      (rel) =>
        (rel.sourceProject === canonicalName && rel.targetProject === other.name)
        || (rel.sourceProject === other.name && rel.targetProject === canonicalName),
    );
    if (linked) continue;

    const otherItems = activeItemsByProject.get(other.name) || [];
    const similarity = scoreProjectSimilarity(
      reviewedDocument,
      toProjectSimilarityDocument(other, otherItems),
      maxItems,
    );
    if (!similarity.isCandidate) continue;

    const direction = chooseMergeDirection(
      reviewedProject,
      other,
      reviewedItems.length,
      otherItems.length,
    );
    const signals = similarity.signals.length > 0
      ? similarity.signals.join('; ')
      : `combined similarity ${Math.round(similarity.score * 100)}%`;

    candidates.push({
      sourceProject: direction.source,
      targetProject: direction.target,
      rationale: `Potential duplicate despite project naming: ${signals}. Keep "${direction.target}" (${direction.targetCount} active item(s)) and review merging "${direction.source}" (${direction.sourceCount} active item(s)).`,
      confidence: similarity.confidence,
      evidenceItemUids: similarity.evidenceItemUids,
    });
  }

  return candidates;
}

function toProjectSimilarityDocument(
  project: typeof projects.$inferSelect,
  items: MemoryItem[],
): ProjectSimilarityDocument {
  return {
    name: project.name,
    description: project.description,
    projectType: project.projectType,
    canonicalRoot: project.canonicalRoot,
    repositoryUrl: project.repositoryUrl,
    memories: items.map(toProjectSimilarityMemory),
  };
}

function toProjectSimilarityMemory(item: MemoryItem): ProjectSimilarityMemory {
  return {
    itemUid: item.itemUid,
    title: item.title,
    subject: item.subject,
    summary: item.summary,
    keywords: item.keywords,
    tags: item.tags,
    relatedFiles: item.relatedFiles,
    memoryType: item.memoryType,
    promoted: item.promoted,
    updatedAt: item.updatedAt,
  };
}

function chooseMergeDirection(
  left: typeof projects.$inferSelect,
  right: typeof projects.$inferSelect,
  leftCount: number,
  rightCount: number,
): { source: string; target: string; sourceCount: number; targetCount: number } {
  if (leftCount !== rightCount) {
    return leftCount < rightCount
      ? { source: left.name, target: right.name, sourceCount: leftCount, targetCount: rightCount }
      : { source: right.name, target: left.name, sourceCount: rightCount, targetCount: leftCount };
  }

  const leftMetadata = projectRetentionScore(left);
  const rightMetadata = projectRetentionScore(right);
  if (leftMetadata !== rightMetadata) {
    return leftMetadata > rightMetadata
      ? { source: right.name, target: left.name, sourceCount: rightCount, targetCount: leftCount }
      : { source: left.name, target: right.name, sourceCount: leftCount, targetCount: rightCount };
  }

  const keepLeft = left.createdAt < right.createdAt
    || (left.createdAt === right.createdAt && left.name.localeCompare(right.name) <= 0);
  return keepLeft
    ? { source: right.name, target: left.name, sourceCount: rightCount, targetCount: leftCount }
    : { source: left.name, target: right.name, sourceCount: leftCount, targetCount: rightCount };
}

function projectRetentionScore(project: typeof projects.$inferSelect): number {
  return Number(Boolean(project.description?.trim()))
    + Number(Boolean(project.repositoryUrl?.trim()))
    + Number(Boolean(project.canonicalRoot?.trim()))
    + Number(Boolean(project.projectUid));
}

function emptyReviewResult(
  projectName: string,
  skipReason: ProjectReviewResult['skipReason'],
  reviewedAt: string,
): ProjectReviewResult {
  return {
    project: projectName,
    skipped: true,
    skipReason,
    proposalsCreated: [],
    candidatesEvaluated: 0,
    reviewedAt,
  };
}

function getLastReviewedMap(db: DB): Record<string, string> {
  const raw = getSetting(db, PROJECT_REVIEW_LAST_KEY);
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === 'string') out[key] = value;
    }
    return out;
  }
  return {};
}

function getBooleanSetting(db: DB, key: string, fallback: boolean): boolean {
  const value = getSetting(db, key);
  return typeof value === 'boolean' ? value : fallback;
}

function getNumberSetting(db: DB, key: string, fallback: number): number {
  const value = getSetting(db, key);
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}
