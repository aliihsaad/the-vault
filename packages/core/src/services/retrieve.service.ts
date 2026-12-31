// ============================================================================
// Vault — Retrieve Service
// Find, filter, recall, and get memory items.
// ============================================================================

import { eq, ne, and, like, desc, gte, lte, sql, or, inArray, notInArray } from 'drizzle-orm';
import { existsSync, unlinkSync } from 'node:fs';
import { memoryItems } from '../database/schema.js';
import { isClosedStatus } from '../rules/controlled-values.js';
import {
  FindMemoryQuerySchema,
  RecallQuerySchema,
  ResolveLoopBatchInputSchema,
  ResolveLoopInputSchema,
} from '../rules/validation.js';
import {
  phraseRelevanceScore,
  queryHasRelevanceInputs,
  rankCandidates,
  relevanceScore,
} from './ranking.service.js';
import {
  readMemoryFile,
  archiveFile,
  normalizeOrderedValues,
  normalizeRelatedFiles,
  normalizeTagLikeValues,
  rehomeMemoryFile,
} from './file.service.js';
import { mapMemoryRow, persistMemoryFile } from './memory-record.js';
import { recordUse, resolvePromotion } from './promotion.service.js';
import { logActivity } from './log.service.js';
import { refuseNextStepsInBrain } from './brain-guard.js';
import { isDedicatedLoop, refuseClosingWithoutEvidence } from './dedicated-loop-closure.service.js';
import { isOpenLoopServiceError } from './open-loop-errors.js';
import { openLoopReasonForRow, parseNextSteps, rankOpenLoops } from './open-loop-reader.service.js';
import { closestProjectNames, findProjectRow } from './project-lookup.service.js';
import { getProject, resolveCanonicalProjectName } from './project.service.js';
import { isEnrichmentAvailable, reRankWithLLM, generateContextSummary } from './enrichment.service.js';
import { expandRecallWithRelated, surfaceProactiveContext } from './agent-duties.service.js';
import { futureMoment } from '../utils/date-input.js';
import { now } from '../utils/datetime.js';
import { extractMemoryUidTokens, pickMentionedUids } from '../utils/memory-uid.js';
import type {
  DedicatedLoopClosure,
  MemoryItem,
  MemoryItemDetail,
  MemoryUpdates,
  RecallMatch,
  MemoryPack,
  FindMemoryQuery,
  RecallQuery,
  ResolveLoopInput,
  ResolveLoopBatchResult,
  ResolveLoopBatchInput,
} from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

function toRecallReasons(signals: Record<string, number>): string[] {
  const reasonMap: Array<[key: string, label: string]> = [
    ['projectMatch', 'same project'],
    ['titleExact', 'exact title match'],
    ['titlePartial', 'partial title match'],
    ['subjectExact', 'exact subject match'],
    ['subjectPartial', 'partial subject match'],
    ['keywordOverlap', 'keyword overlap'],
    ['tagOverlap', 'tag overlap'],
    ['promoted', 'promoted memory'],
    ['promotedDecision', 'promoted decision'],
    ['canonicalPromoted', 'canonical memory'],
    ['typePriority', 'high-value memory type'],
    ['priorityBoost', 'priority boost'],
    ['recency7d', 'recent within 7 days'],
    ['recency30d', 'recent within 30 days'],
    ['highAccess', 'frequently accessed'],
    ['memoryUidExact', 'exact memory UID match'],
    ['relatedToTopMatch', 'related to top match'],
    ['proactiveContext', 'proactive context'],
    ['queryTextTitle', 'query matched title'],
    ['queryTextSubject', 'query matched subject'],
    ['queryTextSummary', 'query matched summary'],
    ['queryTextTag', 'query matched tags'],
    ['queryTextKeyword', 'query matched keywords'],
    ['queryTextWordTitle', 'query words matched title'],
    ['queryTextWordSubject', 'query words matched subject'],
    ['queryTextWordSummary', 'query words matched summary'],
  ];

  return reasonMap
    .filter(([key]) => (signals[key] || 0) > 0)
    .sort((left, right) => (signals[right[0]] || 0) - (signals[left[0]] || 0))
    .slice(0, 4)
    .map(([, label]) => label);
}

function toRecallMatch(score: number, signals: Record<string, number>, item: MemoryItem): RecallMatch {
  return {
    item,
    score,
    signals,
    reasons: toRecallReasons(signals),
  };
}

// ---------------------------------------------------------------------------
// findMemory — Structured filter/search
// ---------------------------------------------------------------------------
export function findMemory(db: DB, query: FindMemoryQuery): MemoryItem[] {
  const validated = FindMemoryQuerySchema.parse(query);
  const conditions = [];

  if (validated.project) {
    conditions.push(eq(memoryItems.project, resolveCanonicalProjectName(db, validated.project)));
  }
  if (validated.memoryType) {
    conditions.push(eq(memoryItems.memoryType, validated.memoryType));
  }
  if (validated.subject) {
    conditions.push(like(memoryItems.subject, `%${validated.subject}%`));
  }
  if (validated.status === 'promoted') {
    conditions.push(eq(memoryItems.promoted, true));
  } else if (validated.status) {
    conditions.push(eq(memoryItems.status, validated.status));
  }
  if (validated.priority) {
    conditions.push(eq(memoryItems.priority, validated.priority));
  }
  if (validated.promoted !== undefined) {
    conditions.push(eq(memoryItems.promoted, validated.promoted));
  }
  if (validated.sourceApp) {
    conditions.push(eq(memoryItems.sourceApp, validated.sourceApp));
  }
  if (validated.dateFrom) {
    conditions.push(gte(memoryItems.createdAt, validated.dateFrom));
  }
  if (validated.dateTo) {
    conditions.push(lte(memoryItems.createdAt, validated.dateTo));
  }

  // Keyword filter: an item matches if ANY keyword appears as a substring of its
  // keywords, title, subject, summary or content (SQLite LIKE is case-insensitive).
  const keywordTerms = (validated.keywords ?? []).map((kw) => kw.trim()).filter(Boolean);
  if (keywordTerms.length > 0) {
    conditions.push(or(...keywordTerms.map((kw) => {
      const pattern = `%${kw}%`;
      return or(
        like(memoryItems.keywordsJson, pattern),
        like(memoryItems.title, pattern),
        like(memoryItems.subject, pattern),
        like(memoryItems.summary, pattern),
        like(memoryItems.content, pattern),
      );
    })));
  }

  // Tag filter: every listed tag must appear in the JSON array
  if (validated.tags && validated.tags.length > 0) {
    for (const tag of validated.tags) {
      conditions.push(like(memoryItems.tagsJson, `%${tag.toLowerCase()}%`));
    }
  }

  const rows =
    conditions.length > 0
      ? db
          .select()
          .from(memoryItems)
          .where(and(...conditions))
          .orderBy(desc(memoryItems.createdAt))
          .limit(validated.limit || 20)
          .offset(validated.offset || 0)
          .all()
      : db
          .select()
          .from(memoryItems)
          .orderBy(desc(memoryItems.createdAt))
          .limit(validated.limit || 20)
          .offset(validated.offset || 0)
          .all();

  return rows.map(mapMemoryRow);
}

// Query-relevance points at which an item really matches the question, e.g. a
// partial subject match, two keyword hits, or the phrase in its summary. Only
// such items feed the context summary and count as used. See decision
// vm_ycp9qL_0Vui9Fh9X.
const REAL_MATCH_MIN_RELEVANCE = 20;

// Cross-project matches need a phrase-level hit (at least the whole query phrase
// in a summary) and are capped, so other projects never flood a scoped recall.
const CROSS_PROJECT_MIN_PHRASE_RELEVANCE = 15;
const CROSS_PROJECT_CAP = 3;

function isRealMatch({ signals }: { signals: Record<string, number> }): boolean {
  return relevanceScore(signals) >= REAL_MATCH_MIN_RELEVANCE;
}

/** The existing memories a query names by UID, in whatever case it writes them. */
function findRequestedItemUids(db: DB, query: RecallQuery): string[] {
  const texts = [query.queryText, query.subject, query.keywords, query.tags];
  const tokens = extractMemoryUidTokens(...texts).map((uid) => uid.toLowerCase());
  if (tokens.length === 0) return [];

  const existing = db
    .select({ itemUid: memoryItems.itemUid })
    .from(memoryItems)
    .where(inArray(sql`lower(${memoryItems.itemUid})`, tokens))
    .all();
  return pickMentionedUids(existing.map((row) => row.itemUid), ...texts);
}

// ---------------------------------------------------------------------------
// recallContext — Smart recall with ranking
// ---------------------------------------------------------------------------
export async function recallContext(
  db: DB,
  logsPath: string,
  query: RecallQuery,
): Promise<MemoryPack> {
  const startTime = Date.now();
  const validated = RecallQuerySchema.parse(query);
  const requestedItemUids = findRequestedItemUids(db, validated);

  // Step 1: Get broad candidate set. Resolve the project through the registry
  // so slug/casing variants ("vault-collab", "VAULT COLLAB") reach the
  // canonical stored name instead of silently matching nothing. A project that
  // doesn't exist yet is how a new one starts, so recall answers and says so.
  const knownProject = validated.project ? findProjectRow(db, validated.project) : null;
  const projectName = knownProject?.name ?? validated.project;
  const conditions = [];
  if (projectName) {
    conditions.push(requestedItemUids.length > 0
      ? or(eq(memoryItems.project, projectName), inArray(memoryItems.itemUid, requestedItemUids))
      : eq(memoryItems.project, projectName));
  }
  // Exclude terminal lifecycle states by default. Stale items still surface
  // (they're a soft warning, not removal); promoted items always surface even
  // when archived — but only within the project scope above. Composed with
  // drizzle or() so the OR is parenthesized and can never escape the project
  // filter (a raw sql fragment here previously leaked every promoted item
  // from every project into every recall).
  const recallableState = or(
    notInArray(memoryItems.status, ['archived', 'pending_delete']),
    eq(memoryItems.promoted, true),
  );
  conditions.push(requestedItemUids.length > 0
    ? or(recallableState, inArray(memoryItems.itemUid, requestedItemUids))
    : recallableState);

  const candidates =
    conditions.length > 0
      ? db
          .select()
          .from(memoryItems)
          .where(and(...conditions))
          .all()
      : db.select().from(memoryItems).all();

  const items = candidates.map(mapMemoryRow);

  // Step 2: Rank candidates (against the resolved project name so the
  // same-project signal fires consistently for slug/casing queries)
  const ranked = rankCandidates(items, { ...validated, project: projectName }, requestedItemUids);

  // Step 3: Take top N
  const limit = validated.limit || 10;
  const topCandidates = ranked.slice(0, limit);

  // Step 4: Build initial matches
  let topMatches = topCandidates.map(({ item, score, signals }) =>
    toRecallMatch(score, signals, item),
  );

  // Step 4b: AI re-ranking (if enrichment is available and we have 3-15 candidates)
  if (isEnrichmentAvailable()) {
    try {
      topMatches = await reRankWithLLM(validated, topMatches);
    } catch {
      // Silent fallback — keep deterministic ranking
    }
  }

  // Step 5: Build memory pack
  const pack: MemoryPack = {
    summaries: [],
    decisions: [],
    plans: [],
    other: [],
    related: [],
    proactive: [],
    topMatches,
    totalCandidates: candidates.length,
    topScore: topMatches.length > 0 ? topMatches[0].score : 0,
    openLoops: [],
    openLoopTotal: 0,
    snoozedLoops: 0,
    ...(projectName && !knownProject
      ? { unknownProject: { name: projectName, closest: closestProjectNames(db, projectName) } }
      : {}),
  };

  const expandedPack = expandRecallWithRelated(db, pack, topMatches);
  let proactive: MemoryItem[] = [];
  if (projectName) {
    const sessionKeywords = [
      ...(validated.keywords || []),
      ...(validated.tags || []),
      ...(validated.queryText ? validated.queryText.split(/\s+/) : []),
    ].filter((value) => value && value.length > 2);

    proactive = surfaceProactiveContext(db, projectName, sessionKeywords, 5)
      .filter((item) => !expandedPack.topMatches.some((match) => match.item.itemUid === item.itemUid));
  }

  expandedPack.proactive = proactive;
  expandedPack.topScore = expandedPack.topMatches.length > 0 ? expandedPack.topMatches[0].score : 0;

  // Step 5-cross: a scoped recall still shows the few strongest query matches
  // from other projects (e.g. a rule saved under a work project while recalling a
  // brain), ranked by phrase-level relevance only, in their own section.
  expandedPack.crossProject = [];
  if (projectName && queryHasRelevanceInputs(validated)) {
    const shownUids = new Set(expandedPack.topMatches.map((match) => match.item.itemUid));
    const foreignItems = db
      .select()
      .from(memoryItems)
      .where(and(ne(memoryItems.project, projectName), recallableState))
      .all()
      .map(mapMemoryRow)
      .filter((item) => !shownUids.has(item.itemUid));
    expandedPack.crossProject = rankCandidates(foreignItems, { ...validated, project: undefined }, requestedItemUids)
      .map((candidate) => ({
        candidate,
        phrase: phraseRelevanceScore(candidate.signals),
        relevance: relevanceScore(candidate.signals),
      }))
      .filter(({ phrase }) => phrase >= CROSS_PROJECT_MIN_PHRASE_RELEVANCE)
      .sort((left, right) => right.phrase - left.phrase || right.relevance - left.relevance)
      .slice(0, CROSS_PROJECT_CAP)
      .map(({ candidate }) => toRecallMatch(candidate.score, candidate.signals, candidate.item));
  }

  // Step 5a: Surface open loops scoped to the recall query so skills can
  // close-the-loop on every recall. See plan vm_-wkwx67j33XDx2aE Step 3.
  // Cap to avoid swamping recall responses; skills only need the most
  // urgent few. expandRecallWithRelated may have widened the result set
  // beyond the original limit, so the cap is independent.
  const OPEN_LOOPS_RECALL_CAP = 5;
  const openLoops = rankOpenLoops(db, projectName);
  expandedPack.openLoops = openLoops.loops.slice(0, OPEN_LOOPS_RECALL_CAP);
  expandedPack.openLoopTotal = openLoops.loops.length;
  expandedPack.snoozedLoops = openLoops.snoozed;

  for (const match of expandedPack.topMatches) {
    const { item } = match;
    switch (item.memoryType) {
      case 'summary':
      case 'session':
        expandedPack.summaries.push(item);
        break;
      case 'decision':
        expandedPack.decisions.push(item);
        break;
      case 'plan':
        expandedPack.plans.push(item);
        break;
      default:
        expandedPack.other.push(item);
    }
  }

  // Step 5b: AI context summary, grounded only in items that actually match the
  // query. Gates on query-relevance signals (not project/promoted/recency boosts)
  // from before LLM re-ranking, which rescales scores so the top item always looks
  // strong. With no real match the model would fill the gap with general
  // knowledge, so no summary is produced. Project-only recall summarizes the top items.
  const realMatches = topCandidates.filter(isRealMatch);
  const groundingCandidates = queryHasRelevanceInputs(validated) ? realMatches : topCandidates;
  const strongUids = new Set(groundingCandidates.map((candidate) => candidate.item.itemUid));
  const groundingItems = expandedPack.topMatches
    .map((match) => match.item)
    .filter((item) => strongUids.has(item.itemUid));
  if (isEnrichmentAvailable() && groundingItems.length > 0) {
    try {
      expandedPack.contextSummary = await generateContextSummary(validated, groundingItems) ?? undefined;
    } catch {
      // Silent fallback
    }
  }

  // Step 5c: Count the real matches as used. Being in the same project, promoted,
  // recent, or linked to a match says nothing about the question.
  recordUse(db, [...realMatches, ...expandedPack.crossProject.filter(isRealMatch)]
    .map((match) => match.item.itemUid));

  // Step 6: Log the recall
  const latencyMs = Date.now() - startTime;
  logActivity(db, logsPath, {
    sourceClient: 'system',
    project: validated.project,
    actionType: 'recall',
    status: 'success',
    latencyMs,
    aiUsed: isEnrichmentAvailable(),
    message: `Recalled ${expandedPack.topMatches.length} items from ${candidates.length} candidates`,
    metadata: {
      query: validated,
      totalCandidates: candidates.length,
      topScore: expandedPack.topScore,
      resultCount: expandedPack.topMatches.length,
      enriched: isEnrichmentAvailable(),
      relatedCount: expandedPack.related.length,
      proactiveCount: expandedPack.proactive.length,
      topMatches: expandedPack.topMatches.map((match) => ({
        itemUid: match.item.itemUid,
        score: match.score,
        reasons: match.reasons,
      })),
    },
  });

  return expandedPack;
}

// ---------------------------------------------------------------------------
// getLatest — Most recent N items
// ---------------------------------------------------------------------------
export function getLatest(
  db: DB,
  project?: string,
  limit: number = 10,
): MemoryItem[] {
  const conditions = [];
  if (project) {
    conditions.push(eq(memoryItems.project, resolveCanonicalProjectName(db, project)));
  }

  const rows =
    conditions.length > 0
      ? db
          .select()
          .from(memoryItems)
          .where(and(...conditions))
          .orderBy(desc(memoryItems.createdAt))
          .limit(limit)
          .all()
      : db
          .select()
          .from(memoryItems)
          .orderBy(desc(memoryItems.createdAt))
          .limit(limit)
          .all();

  return rows.map(mapMemoryRow);
}

// ---------------------------------------------------------------------------
// getMemoryDetail — Full item with file content. Opening a memory is using it.
// ---------------------------------------------------------------------------
export function getMemoryDetail(
  db: DB,
  itemUid: string,
  { countUse = true }: { countUse?: boolean } = {},
): MemoryItemDetail | null {
  if (countUse) recordUse(db, [itemUid]);

  const row = db
    .select()
    .from(memoryItems)
    .where(eq(memoryItems.itemUid, itemUid))
    .get();

  if (!row) return null;

  const item = mapMemoryRow(row);

  // Read file content if vault path exists
  let fileContent: string | null = null;
  if (item.vaultPath) {
    const parsed = readMemoryFile(item.vaultPath);
    if (parsed) {
      fileContent = parsed.content;
    }
  }

  return { ...item, fileContent };
}

// ---------------------------------------------------------------------------
// updateMemory — Partial update of a memory item
// ---------------------------------------------------------------------------
export function updateMemory(
  db: DB,
  vaultRoot: string,
  logsPath: string,
  itemUid: string,
  updates: MemoryUpdates,
): MemoryItem | null {
  const row = db
    .select()
    .from(memoryItems)
    .where(eq(memoryItems.itemUid, itemUid))
    .get();

  if (!row) return null;

  const promotion = resolvePromotion(row, updates);
  const reopens = promotion.status !== undefined && !isClosedStatus(promotion.status);
  if (updates.nextSteps !== undefined || reopens) {
    const nextSteps = updates.nextSteps ? normalizeOrderedValues(updates.nextSteps) : parseNextSteps(row.nextStepsJson);
    refuseNextStepsInBrain(getProject(db, row.project), nextSteps);
  }

  const setValues: Record<string, unknown> = {
    updatedAt: now(),
  };

  const nextTitle = updates.title !== undefined ? updates.title.trim() : row.title;

  if (updates.title !== undefined) setValues.title = nextTitle;
  if (updates.subject !== undefined) setValues.subject = updates.subject.trim();
  if (updates.summary !== undefined) setValues.summary = updates.summary.trim();
  if (updates.content !== undefined) setValues.content = updates.content?.trim() || null;
  Object.assign(setValues, promotion);
  if (updates.priority !== undefined) setValues.priority = updates.priority;
  if (updates.routineType !== undefined)
    setValues.routineType = updates.routineType?.trim() || null;
  if (updates.keywords !== undefined)
    setValues.keywordsJson = JSON.stringify(normalizeTagLikeValues(updates.keywords));
  if (updates.tags !== undefined)
    setValues.tagsJson = JSON.stringify(normalizeTagLikeValues(updates.tags));
  if (updates.nextSteps !== undefined)
    setValues.nextStepsJson = JSON.stringify(normalizeOrderedValues(updates.nextSteps));
  if (updates.relatedItemIds !== undefined)
    setValues.relatedItemIdsJson = JSON.stringify(normalizeOrderedValues(updates.relatedItemIds));
  if (updates.relatedFiles !== undefined)
    setValues.relatedFilesJson = JSON.stringify(normalizeRelatedFiles(updates.relatedFiles));
  if (updates.snoozedUntil !== undefined)
    setValues.snoozedUntil = updates.snoozedUntil === null ? null : futureMoment(updates.snoozedUntil, 'snoozedUntil');
  if (updates.outcome !== undefined)
    setValues.outcome = updates.outcome ?? null;

  if (updates.title !== undefined && nextTitle !== row.title && row.vaultPath) {
    const nextVaultPath = rehomeMemoryFile(vaultRoot, {
      vaultPath: row.vaultPath,
      project: row.project,
      memoryType: row.memoryType as MemoryItem['memoryType'],
      title: nextTitle,
      createdAt: row.createdAt,
    });

    if (nextVaultPath) {
      setValues.vaultPath = nextVaultPath;
    }
  }

  db.update(memoryItems)
    .set(setValues)
    .where(eq(memoryItems.itemUid, itemUid))
    .run();

  // Log the update
  logActivity(db, logsPath, {
    sourceClient: 'system',
    actionType: 'update',
    targetItemId: itemUid,
    status: 'success',
    message: `Updated: ${Object.keys(setValues).join(', ')}`,
  });

  if (row.promoted && setValues.promoted === false) {
    logActivity(db, logsPath, {
      sourceClient: 'system',
      actionType: 'demote',
      targetItemId: itemUid,
      project: row.project,
      status: 'success',
      message: `Demoted: ${row.title}`,
    });
  }

  // Return updated item
  const updated = db
    .select()
    .from(memoryItems)
    .where(eq(memoryItems.itemUid, itemUid))
    .get();
  if (!updated) return null;

  const updatedItem = mapMemoryRow(updated);
  persistMemoryFile(updatedItem);
  return updatedItem;
}

// ---------------------------------------------------------------------------
// archiveMemory — Archive an item
// ---------------------------------------------------------------------------
export function archiveMemory(
  db: DB,
  vaultRoot: string,
  logsPath: string,
  itemUid: string,
): MemoryItem | null {
  const row = db
    .select()
    .from(memoryItems)
    .where(eq(memoryItems.itemUid, itemUid))
    .get();

  if (!row) return null;

  // Archive the file
  if (row.vaultPath) {
    const newPath = archiveFile(vaultRoot, row.vaultPath);
    if (newPath) {
      db.update(memoryItems)
        .set({ vaultPath: newPath })
        .where(eq(memoryItems.itemUid, itemUid))
        .run();
    }
  }

  db.update(memoryItems)
    .set({
      status: 'archived',
      updatedAt: now(),
    })
    .where(eq(memoryItems.itemUid, itemUid))
    .run();

  logActivity(db, logsPath, {
    sourceClient: 'system',
    actionType: 'archive',
    targetItemId: itemUid,
    project: row.project,
    status: 'success',
    message: `Archived: ${row.title}`,
  });

  const updated = db
    .select()
    .from(memoryItems)
    .where(eq(memoryItems.itemUid, itemUid))
    .get();
  if (!updated) return null;

  const updatedItem = mapMemoryRow(updated);
  persistMemoryFile(updatedItem);
  return updatedItem;
}

// ---------------------------------------------------------------------------
// Lifecycle transitions: active → stale → archived → pending_delete → deleted
// ---------------------------------------------------------------------------

/**
 * Flag a memory as 'stale' — soft warning that it has been idle and lightly
 * used. Stays recallable (de-prioritized) so the user has a chance to reach
 * back for it. Promoted items are never marked stale.
 */
export function markMemoryStale(
  db: DB,
  logsPath: string,
  itemUid: string,
): MemoryItem | null {
  const row = db.select().from(memoryItems).where(eq(memoryItems.itemUid, itemUid)).get();
  if (!row || row.promoted) return null;

  db.update(memoryItems)
    .set({ status: 'stale', updatedAt: now() })
    .where(eq(memoryItems.itemUid, itemUid))
    .run();

  logActivity(db, logsPath, {
    sourceClient: 'system',
    actionType: 'update',
    targetItemId: itemUid,
    project: row.project,
    status: 'success',
    message: `Marked stale: ${row.title}`,
    metadata: { lifecycleStage: 'stale' },
  });

  const updated = db.select().from(memoryItems).where(eq(memoryItems.itemUid, itemUid)).get();
  return updated ? mapMemoryRow(updated) : null;
}

/**
 * Flag an archived memory as 'pending_delete'. The agent never auto-deletes;
 * it just queues the candidate. Final removal requires confirmMemoryDelete
 * (driven by user action via the dashboard or an explicit MCP tool).
 */
export function markMemoryPendingDelete(
  db: DB,
  logsPath: string,
  itemUid: string,
): MemoryItem | null {
  const row = db.select().from(memoryItems).where(eq(memoryItems.itemUid, itemUid)).get();
  if (!row || row.promoted) return null;

  db.update(memoryItems)
    .set({ status: 'pending_delete', updatedAt: now() })
    .where(eq(memoryItems.itemUid, itemUid))
    .run();

  logActivity(db, logsPath, {
    sourceClient: 'system',
    actionType: 'update',
    targetItemId: itemUid,
    project: row.project,
    status: 'success',
    message: `Pending delete: ${row.title}`,
    metadata: { lifecycleStage: 'pending_delete' },
  });

  const updated = db.select().from(memoryItems).where(eq(memoryItems.itemUid, itemUid)).get();
  return updated ? mapMemoryRow(updated) : null;
}

/**
 * Permanently delete a pending_delete (or archived) memory. Removes the DB
 * row and the Markdown file. Refuses unless the item is in pending_delete or
 * archived — so an active or stale item can never be lost by a stray call.
 */
export function confirmMemoryDelete(
  db: DB,
  vaultRoot: string,
  logsPath: string,
  itemUid: string,
): boolean {
  const row = db.select().from(memoryItems).where(eq(memoryItems.itemUid, itemUid)).get();
  if (!row) return false;
  if (row.promoted) return false;
  if (row.status !== 'pending_delete' && row.status !== 'archived') return false;

  if (row.vaultPath) {
    try {
      if (existsSync(row.vaultPath)) unlinkSync(row.vaultPath);
    } catch {
      // Filesystem failure must not block DB deletion: the row is source of
      // truth and the file may have been moved or removed externally.
    }
  }

  db.delete(memoryItems).where(eq(memoryItems.itemUid, itemUid)).run();

  logActivity(db, logsPath, {
    sourceClient: 'system',
    actionType: 'delete',
    targetItemId: itemUid,
    project: row.project,
    status: 'success',
    message: `Deleted: ${row.title}`,
    metadata: { lifecycleStage: 'deleted', vaultRoot },
  });

  return true;
}

// ---------------------------------------------------------------------------
// resolveLoop — Close an open loop with an outcome.
//
// Atomic single-call close: sets status='resolved', stores the outcome enum
// value, optionally appends a resolution note to content, and logs a
// dedicated `resolve_loop` activity row so adoption (close-rate) is
// queryable from activity_logs. See plan vm_-wkwx67j33XDx2aE Step 3.
// ---------------------------------------------------------------------------
export function resolveLoop(
  db: DB,
  logsPath: string,
  input: ResolveLoopInput,
): MemoryItem | null {
  const validated = ResolveLoopInputSchema.parse(input);

  const row = db
    .select()
    .from(memoryItems)
    .where(eq(memoryItems.itemUid, validated.itemUid))
    .get();
  if (!row) {
    if (isDedicatedLoop(db, validated.itemUid)) refuseClosingWithoutEvidence(db, validated.itemUid, validated.outcome);
    return null;
  }

  const timestamp = now();
  const note = validated.resolutionNote?.trim();
  const nextContent = note
    ? appendResolutionNote(row.content, note, validated.outcome, timestamp)
    : row.content;

  db.update(memoryItems)
    .set({
      status: 'resolved',
      outcome: validated.outcome,
      content: nextContent,
      snoozedUntil: null,
      updatedAt: timestamp,
    })
    .where(eq(memoryItems.itemUid, validated.itemUid))
    .run();

  logActivity(db, logsPath, {
    sourceClient: 'system',
    project: row.project,
    actionType: 'resolve_loop',
    targetItemId: validated.itemUid,
    status: 'success',
    message: `Resolved loop (${validated.outcome}): ${row.title}`,
    metadata: {
      outcome: validated.outcome,
      hasNote: Boolean(note),
    },
  });

  const updated = db
    .select()
    .from(memoryItems)
    .where(eq(memoryItems.itemUid, validated.itemUid))
    .get();
  if (!updated) return null;

  const updatedItem = mapMemoryRow(updated);
  persistMemoryFile(updatedItem);
  return updatedItem;
}

export function resolveLoopBatch(
  db: DB,
  logsPath: string,
  input: ResolveLoopBatchInput,
): ResolveLoopBatchResult & { resolvedItems: MemoryItem[] } {
  const validated = ResolveLoopBatchInputSchema.parse(input);
  const seen = new Set<string>();
  const resolved: string[] = [];
  const resolvedItems: MemoryItem[] = [];
  const failed: ResolveLoopBatchResult['failed'] = [];

  for (const item of validated.items) {
    if (seen.has(item.itemUid)) {
      failed.push({
        itemUid: item.itemUid,
        reason: 'duplicate_item_uid',
        message: 'Duplicate item_uid in batch request.',
      });
      continue;
    }
    seen.add(item.itemUid);

    const row = db
      .select()
      .from(memoryItems)
      .where(eq(memoryItems.itemUid, item.itemUid))
      .get();

    if (!row && !isDedicatedLoop(db, item.itemUid)) {
      failed.push({
        itemUid: item.itemUid,
        reason: 'not_found',
        message: 'Memory item not found.',
      });
      continue;
    }

    if (row && !openLoopReasonForRow(db, row)) {
      failed.push({
        itemUid: item.itemUid,
        reason: 'not_open_loop',
        message: 'This memory is not an open loop. Nothing was changed.',
      });
      continue;
    }

    try {
      const updated = resolveLoop(db, logsPath, {
        itemUid: item.itemUid,
        outcome: item.outcome,
        resolutionNote: item.resolutionNote,
      });

      if (!updated) {
        failed.push({
          itemUid: item.itemUid,
          reason: 'internal_error',
          message: 'Memory item could not be resolved after preflight.',
        });
        continue;
      }

      resolved.push(item.itemUid);
      resolvedItems.push(updated);
    } catch (error) {
      if (isOpenLoopServiceError(error)) {
        const closure = error.details['closure'] as DedicatedLoopClosure | undefined;
        failed.push({
          itemUid: item.itemUid,
          reason: closure ? 'dedicated_loop' : 'not_open_loop',
          message: error.message,
          ...(closure ? { closure } : {}),
        });
        continue;
      }
      failed.push({
        itemUid: item.itemUid,
        reason: 'internal_error',
        message: error instanceof Error ? error.message : 'Unexpected error while resolving loop.',
      });
    }
  }

  return {
    requested: validated.items.length,
    resolved,
    failed,
    generatedAt: now(),
    resolvedItems,
  };
}

function appendResolutionNote(
  current: string | null,
  note: string,
  outcome: string,
  timestamp: string,
): string {
  const header = `## Resolution (${outcome}) — ${timestamp}`;
  const block = `${header}\n\n${note}`;
  if (!current || current.trim().length === 0) return block;
  return `${current.trimEnd()}\n\n${block}`;
}
