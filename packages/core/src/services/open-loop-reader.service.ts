// ============================================================================
// Vault — Open Loop Reader
// The one definition of an open loop: a memory that someone marked as one and
// that is active or stale. Next steps without the mark are text. Recall, the
// lists, the counts, the clean-up and the desktop app all ask here.
//
// Two kinds of open loops stay out of the lists, and every list counts them:
//   snoozed   until the moment that was set
//   quiet     nobody changed or opened it for LOOP_QUIET_DAYS
// ============================================================================

import { and, eq, inArray, notInArray } from 'drizzle-orm';
import { memoryItems } from '../database/schema.js';
import {
  CLOSED_STATUS_VALUES,
  LOOP_QUIET_DAYS,
  OPEN_LOOP_BUCKET_HIGH_THRESHOLD,
  OPEN_LOOP_BUCKET_MEDIUM_THRESHOLD,
  OPEN_LOOP_PRIORITY_WEIGHT,
  OPEN_LOOP_RECENT_REFERENCE_BOOST,
  OPEN_LOOP_RECENT_REFERENCE_DAYS,
  OPEN_LOOP_ROUTINE_WEIGHT,
} from '../rules/controlled-values.js';
import { CountOpenLoopsInputSchema, ListOpenLoopsInputSchema } from '../rules/validation.js';
import { now } from '../utils/datetime.js';
import { parseNextSteps } from '../utils/stored-list.js';
import { findFinishers } from './loop-hints.service.js';
import { mapMemoryRow } from './memory-record.js';
import type {
  CountOpenLoopsInput,
  CountOpenLoopsResult,
  ListOpenLoopsInput,
  ListOpenLoopsResult,
  MemoryItem,
  OpenLoop,
  OpenLoopBucket,
  OpenLoopListItem,
  RankedOpenLoops,
} from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

type RankOpenLoopsInput = Pick<ListOpenLoopsInput, 'project' | 'includeQuiet'>;

/** An open loop with everything any reader shows. */
type OpenLoopRecord = MemoryItem & Pick<OpenLoop, 'maybeFinishedBy'> & { rest: 'snoozed' | 'quiet' | null };

const DAY_MS = 24 * 60 * 60 * 1000;
const OPEN_STATUSES = ['active', 'stale'];

/** Whether work with this status is still going on, so that it can be a loop. */
export function canBeOpen(status: string): boolean {
  return OPEN_STATUSES.includes(status);
}

export function isOpenLoop(item: Pick<MemoryItem, 'openLoop' | 'status'>): boolean {
  return item.openLoop && canBeOpen(item.status);
}

export function isSnoozed({ snoozedUntil }: Pick<MemoryItem, 'snoozedUntil'>): boolean {
  return toTime(snoozedUntil) > Date.now();
}

/** Uids of every open loop, also those that are snoozed or quiet. */
export function openLoopUids(db: DB, project?: string): string[] {
  return db.select({ itemUid: memoryItems.itemUid }).from(memoryItems).where(isOpenLoopRow(project)).all()
    .map(({ itemUid }) => itemUid);
}

/** Memories in a project with next steps that are neither closed nor discarded, marked or not. A brain may hold none. */
export function countUnclosedNextSteps(db: DB, projectName: string): number {
  return db
    .select({ nextStepsJson: memoryItems.nextStepsJson })
    .from(memoryItems)
    .where(and(eq(memoryItems.project, projectName), notInArray(memoryItems.status, [...CLOSED_STATUS_VALUES])))
    .all()
    .filter((row) => parseNextSteps(row.nextStepsJson).length > 0).length;
}

/** Open loops in pages, oldest change first. */
export function listOpenLoops(db: DB, input: ListOpenLoopsInput = {}): ListOpenLoopsResult {
  const validated = ListOpenLoopsInputSchema.parse(input);
  const { shown, snoozed, quiet } = selectOpenLoops(db, validated);
  const end = validated.offset + validated.limit;

  return {
    source: 'open_loops',
    total: shown.length,
    snoozed,
    quiet,
    limit: validated.limit,
    offset: validated.offset,
    hasMore: end < shown.length,
    generatedAt: now(),
    items: shown.slice(validated.offset, end).map(toListItem),
  };
}

export function countOpenLoops(db: DB, input: CountOpenLoopsInput = {}): CountOpenLoopsResult {
  const validated = CountOpenLoopsInputSchema.parse(input);
  const { shown, snoozed, quiet } = selectOpenLoops(db, validated);
  return {
    source: 'open_loops',
    total: shown.length,
    snoozed,
    quiet,
    ...(validated.byProject ? { byProject: countByProject(shown) } : {}),
    generatedAt: now(),
  };
}

/** Open loops by urgency, for recall and the desktop app. Those that look finished come last. */
export function rankOpenLoops(db: DB, filters: RankOpenLoopsInput = {}): RankedOpenLoops {
  const { shown, snoozed, quiet } = selectOpenLoops(db, filters);
  const at = Date.now();
  const bucketOrder: Record<OpenLoopBucket, number> = { high: 0, medium: 1, low: 2 };
  const looksFinished = (loop: OpenLoop) => Number(loop.maybeFinishedBy !== null);

  return {
    loops: shown
      .map((loop) => toRankedLoop(loop, at))
      .sort((left, right) =>
        looksFinished(left) - looksFinished(right)
        || bucketOrder[left.bucket] - bucketOrder[right.bucket]
        || right.score - left.score
        || right.daysOpen - left.daysOpen),
    snoozed,
    quiet,
  };
}

// ---------------------------------------------------------------------------
// Reading and selecting
// ---------------------------------------------------------------------------

/** isOpenLoop() for a query. */
function isOpenLoopRow(project?: string) {
  return and(
    eq(memoryItems.openLoop, true),
    inArray(memoryItems.status, OPEN_STATUSES),
    project ? eq(memoryItems.project, project) : undefined,
  );
}

function readOpenLoops(db: DB, project?: string): OpenLoopRecord[] {
  const items = db.select().from(memoryItems).where(isOpenLoopRow(project)).orderBy(memoryItems.id).all().map(mapMemoryRow);
  const finishers = findFinishers(db, items, project);
  return items
    .map((item) => ({ ...item, maybeFinishedBy: finishers.get(item.itemUid) ?? null, rest: restOf(item) }))
    .sort((left, right) => compareText(left.updatedAt, right.updatedAt));
}

function selectOpenLoops(
  db: DB,
  filters: Omit<ListOpenLoopsInput, 'limit' | 'offset'>,
): { shown: OpenLoopRecord[]; snoozed: number; quiet: number } {
  const tags = (filters.tags ?? []).map((tag) => tag.toLowerCase());
  const matching = readOpenLoops(db, filters.project).filter((loop) => {
    const loopTags = loop.tags.map((tag) => tag.toLowerCase());
    return (!filters.priority || loop.priority === filters.priority)
      && (!filters.createdFrom || loop.createdAt >= filters.createdFrom)
      && (!filters.createdTo || loop.createdAt <= filters.createdTo)
      && (!filters.maybeFinished || loop.maybeFinishedBy !== null)
      && tags.every((tag) => loopTags.includes(tag));
  });
  const wanted = { snoozed: filters.includeSnoozed, quiet: filters.includeQuiet };

  return {
    shown: matching.filter(({ rest }) => rest === null || wanted[rest]),
    snoozed: matching.filter(({ rest }) => rest === 'snoozed').length,
    quiet: matching.filter(({ rest }) => rest === 'quiet').length,
  };
}

/** A snooze that has ended counts as a touch: someone wanted to be reminded then. */
function restOf(item: MemoryItem): OpenLoopRecord['rest'] {
  if (isSnoozed(item)) return 'snoozed';
  const lastTouched = Math.max(toTime(item.updatedAt), toTime(item.lastAccessedAt), toTime(item.snoozedUntil));
  return Date.now() - lastTouched > LOOP_QUIET_DAYS * DAY_MS ? 'quiet' : null;
}

/** Compared as a moment. An unreadable date is long past, so it hides nothing by itself. */
function toTime(value: string | null): number {
  return Date.parse(value ?? '') || 0;
}

// ---------------------------------------------------------------------------
// Shaping
// ---------------------------------------------------------------------------

function countByProject(loops: OpenLoopRecord[]): Record<string, number> {
  const names = [...new Set(loops.map((loop) => loop.project))]
    .sort((left, right) => left.toLowerCase().localeCompare(right.toLowerCase()));
  return Object.fromEntries(names.map((name) => [name, loops.filter((loop) => loop.project === name).length]));
}

function toListItem(loop: OpenLoopRecord): OpenLoopListItem {
  const {
    itemUid, title, project, memoryType, subject, priority, tags, nextSteps,
    snoozedUntil, maybeFinishedBy, lastAccessedAt, createdAt, updatedAt,
  } = loop;
  return {
    itemUid, title, project, memoryType, subject, priority, tags, nextSteps,
    snoozedUntil, maybeFinishedBy, lastAccessedAt, createdAt, updatedAt,
  };
}

function toRankedLoop(loop: OpenLoopRecord, at: number): OpenLoop {
  const daysOpen = Math.max(0, Math.floor((at - Date.parse(loop.updatedAt)) / DAY_MS));
  const recentlyReferenced = loop.lastAccessedAt !== null
    && at - Date.parse(loop.lastAccessedAt) <= OPEN_LOOP_RECENT_REFERENCE_DAYS * DAY_MS;
  const score = (OPEN_LOOP_PRIORITY_WEIGHT[loop.priority] ?? 5)
    + daysOpen * 2
    + (recentlyReferenced ? OPEN_LOOP_RECENT_REFERENCE_BOOST : 0)
    + (loop.routineType ? OPEN_LOOP_ROUTINE_WEIGHT[loop.routineType] ?? 0 : 0);
  const { createdAt: _createdAt, updatedAt: lastUpdated, ...shared } = toListItem(loop);

  return {
    ...shared,
    summary: loop.summary,
    routineType: loop.routineType,
    lastUpdated,
    daysOpen,
    score,
    bucket: bucketForScore(score),
    recentlyReferenced,
  };
}

function bucketForScore(score: number): OpenLoopBucket {
  if (score >= OPEN_LOOP_BUCKET_HIGH_THRESHOLD) return 'high';
  if (score >= OPEN_LOOP_BUCKET_MEDIUM_THRESHOLD) return 'medium';
  return 'low';
}

function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
