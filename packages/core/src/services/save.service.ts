// ============================================================================
// Vault — Save Service
// Implements the full save protocol (Section 12 of the master plan).
// ============================================================================

import { and, desc, eq, isNull } from 'drizzle-orm';
import { memoryItems, tags as tagsTable } from '../database/schema.js';
import { generateItemUid, generateShortUid } from '../utils/uid.js';
import { now } from '../utils/datetime.js';
import { SaveMemoryInputSchema } from '../rules/validation.js';
import {
  buildVaultPath,
  normalizeOrderedValues,
  normalizeRelatedFiles,
  normalizeTagLikeValues,
} from './file.service.js';
import {
  ensureProject,
  getProject,
  inferProjectNameFromRelatedFiles,
  relatedFilesContainProjectSlug,
} from './project.service.js';
import { refuseNextStepsInBrain } from './brain-guard.js';
import { logActivity } from './log.service.js';
import { suggestClosed } from './loop-hints.service.js';
import { refuseClosedLoop, refuseEmptyLoop } from './loop-mark.js';
import { openLoopUids } from './open-loop-reader.service.js';
import { executeProjectReview } from './agent-duties.service.js';
import { mapMemoryRow } from './memory-record.js';
import { listSupersedes } from './memory-references.js';
import { setSupersedes, suggestReplaced } from './memory-replacement.service.js';
import { fileFollows, insertMemory, readMemoryRow, writeMemories } from './memory-write.service.js';
import type { MemoryItem, SaveMemoryInput, SaveMemoryResult } from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

/**
 * Save a memory item to the registry, and then write its Markdown file.
 *
 * Validates and normalizes the input, makes sure the project exists, and stores
 * record, tags and log entry in one step. No other memory is changed.
 */
export function saveMemory(
  db: DB,
  vaultRoot: string,
  logsPath: string,
  input: SaveMemoryInput,
): SaveMemoryResult {
  const startTime = Date.now();

  const validated = SaveMemoryInputSchema.parse(input);

  const itemUid = generateItemUid();
  const shortUid = generateShortUid();

  const normalizedRelatedFiles = normalizeRelatedFiles(validated.relatedFiles || []);

  // Resolve project to its canonical name first so casing/slug variants
  // collapse before any path is built or row is inserted. The requested project
  // is always honoured: re-routing would override the caller's explicit choice
  // (e.g. a brain memory that cites a work project's file) and would write into
  // a project the caller's admission check never covered. When absolute related
  // file paths point at exactly one other known project, return it as a
  // suggestion so a caller working from stale context can re-save.
  const trimmedProject = validated.project.trim();
  const normalizedProject = ensureProject(db, vaultRoot, trimmedProject);
  const relatedFileProject = inferProjectNameFromRelatedFiles(db, normalizedRelatedFiles);
  const projectSuggestion =
    relatedFileProject
    && relatedFileProject !== normalizedProject
    && !relatedFilesContainProjectSlug(normalizedRelatedFiles, normalizedProject)
      ? relatedFileProject
      : null;
  const normalizedTitle = validated.title.trim();
  const normalizedSubject = validated.subject.trim();
  const normalizedSummary = validated.summary.trim();
  const normalizedContent = validated.content?.trim() || null;
  const normalizedTags = normalizeTagLikeValues(validated.tags || []);
  const normalizedKeywords = normalizeTagLikeValues(validated.keywords || []);
  const normalizedNextSteps = normalizeOrderedValues(validated.nextSteps || []);
  const normalizedRelatedItemIds = normalizeOrderedValues(validated.relatedItemIds || []);
  refuseNextStepsInBrain(getProject(db, normalizedProject), normalizedNextSteps);

  const timestamp = now();
  const vaultPath = buildVaultPath(
    vaultRoot,
    normalizedProject,
    validated.memoryType,
    normalizedTitle,
    shortUid,
    timestamp,
  );

  const item: MemoryItem = {
    id: 0, // The database gives the real one
    itemUid,
    title: normalizedTitle,
    project: normalizedProject,
    sourceApp: validated.sourceApp || 'manual',
    sourceSessionId: validated.sourceSessionId || null,
    memoryType: validated.memoryType,
    subject: normalizedSubject,
    summary: normalizedSummary,
    content: normalizedContent,
    keywords: normalizedKeywords,
    tags: normalizedTags,
    routineType: validated.routineType || null,
    status: validated.status === 'promoted' ? 'active' : validated.status,
    priority: validated.priority || 'normal',
    promoted: validated.status === 'promoted',
    nextSteps: normalizedNextSteps,
    openLoop: validated.openLoop,
    relatedItemIds: normalizedRelatedItemIds,
    relatedFiles: normalizedRelatedFiles,
    vaultPath,
    createdAt: timestamp,
    updatedAt: timestamp,
    lastAccessedAt: null,
    accessCount: 0,
    useCount: 0,
    snoozedUntil: null,
    outcome: null,
  };
  if (item.openLoop) refuseClosedLoop(item);
  refuseEmptyLoop(item);

  const { result: same, filePending } = writeMemories(db, () => {
    const same = findSameMemory(db, item);
    if (same) {
      // Writes the file if that failed the first time.
      fileFollows(same.itemUid);
      return same;
    }

    insertMemory(db, item);
    if (validated.supersedes.length > 0) setSupersedes(db, itemUid, validated.supersedes);
    registerTags(db, item.tags, timestamp);
    logActivity(db, logsPath, {
      sourceClient: item.sourceApp,
      project: item.project,
      actionType: 'save',
      targetItemId: itemUid,
      status: 'success',
      latencyMs: Date.now() - startTime,
      message: `Saved: ${item.title}`,
    });
    return null;
  });
  // Read again, because the file may have got another name.
  const row = readMemoryRow(db, (same ?? item).itemUid);
  const saved = row ? mapMemoryRow(row) : same ?? item;
  const outcome = {
    success: true,
    item: saved,
    vaultPath: saved.vaultPath ?? '',
    filePending,
    mayReplace: suggestReplaced(db, saved),
    mayClose: suggestClosed(db, saved, openLoopUids(db, saved.project)),
  };
  if (same) {
    return {
      ...outcome,
      projectSuggestion: null,
      alreadySaved: true,
      notApplied: [
        ...listMissing(item, saved, input),
        ...(includesAll(listSupersedes(db, saved.itemUid), validated.supersedes) ? [] : ['supersedes' as const]),
      ],
      message: `This is already saved as "${saved.title}" (${saved.itemUid}), so nothing was saved again.`,
    };
  }
  reviewProjectLater(db, logsPath, saved.project);

  const suggestionNote = projectSuggestion
    ? ` Its related files point to project "${projectSuggestion}"; it was saved under "${normalizedProject}" as requested. Re-save there if that was intended.`
    : '';
  return {
    ...outcome,
    projectSuggestion,
    alreadySaved: false,
    notApplied: [],
    message: `Memory saved: "${item.title}" (${itemUid}).${suggestionNote}`,
  };
}

/**
 * An agent that isn't sure its save arrived sends it again. That is the same
 * memory, unless the first one was changed, closed or archived since.
 */
function findSameMemory(db: DB, item: MemoryItem): MemoryItem | null {
  const row = db
    .select()
    .from(memoryItems)
    .where(and(
      eq(memoryItems.subject, item.subject),
      eq(memoryItems.project, item.project),
      eq(memoryItems.memoryType, item.memoryType),
      eq(memoryItems.status, item.status),
      eq(memoryItems.title, item.title),
      eq(memoryItems.summary, item.summary),
      item.content === null ? isNull(memoryItems.content) : eq(memoryItems.content, item.content),
      eq(memoryItems.nextStepsJson, JSON.stringify(item.nextSteps)),
    ))
    .orderBy(desc(memoryItems.id))
    .limit(1)
    .get();
  return row ? mapMemoryRow(row) : null;
}

/** What the input asks for and the memory doesn't have. More than asked for, such as tags added later, is fine. */
function listMissing(wanted: MemoryItem, existing: MemoryItem, input: SaveMemoryInput): SaveMemoryResult['notApplied'] {
  const lists = (['tags', 'keywords', 'relatedFiles', 'relatedItemIds'] as const)
    .filter((field) => !includesAll(existing[field], wanted[field]));
  const values = (['priority', 'routineType'] as const)
    .filter((field) => input[field] !== undefined && wanted[field] !== existing[field]);
  return [
    ...lists,
    ...values,
    ...(wanted.promoted && !existing.promoted ? ['status' as const] : []),
    ...(wanted.openLoop && !existing.openLoop ? ['openLoop' as const] : []),
  ];
}

function includesAll(values: string[], wanted: string[]): boolean {
  return wanted.every((value) => values.includes(value));
}

function registerTags(db: DB, names: string[], createdAt: string): void {
  if (names.length === 0) return;
  db.insert(tagsTable)
    .values(names.map((name) => ({ name, normalizedName: name, category: null, createdAt })))
    .onConflictDoNothing()
    .run();
}

/** Only looks for projects to merge, and that is off by default. The memory is saved by now, so it may not fail loudly. */
function reviewProjectLater(db: DB, logsPath: string, project: string): void {
  setImmediate(() => {
    try {
      executeProjectReview(db, logsPath, project);
    } catch {
      // The vault may be closed by now. The next save tries again.
    }
  });
}
