// ============================================================================
// Vault — Open Loop Reader
// The one definition of an open loop. Recall, the lists, the counts, the
// clean-up and the desktop app all ask here.
//
//   memory with next steps      open while active or stale
//   debugging memory without    open while active; it may be a finished fix
//   dedicated loop              open until it is resolved
//
// Brains hold lessons, not work, so debugging notes there are not loops. The
// database keeps open next steps out of brains; should one hold some anyway,
// they still count, because hiding them would lose them.
// ============================================================================

import { and, eq, inArray, ne, notInArray, or } from 'drizzle-orm';
import { memoryItems, openLoops, projects } from '../database/schema.js';
import {
  CLOSED_STATUS_VALUES,
  OPEN_LOOP_BUCKET_HIGH_THRESHOLD,
  OPEN_LOOP_BUCKET_MEDIUM_THRESHOLD,
  OPEN_LOOP_PRIORITY_WEIGHT,
  OPEN_LOOP_RECENT_REFERENCE_BOOST,
  OPEN_LOOP_RECENT_REFERENCE_DAYS,
  OPEN_LOOP_ROUTINE_WEIGHT,
} from '../rules/controlled-values.js';
import { CountOpenLoopsInputSchema, ListOpenLoopsInputSchema } from '../rules/validation.js';
import { now } from '../utils/datetime.js';
import type { MemoryRow } from './memory-record.js';
import type {
  CountOpenLoopsInput,
  CountOpenLoopsResult,
  ListOpenLoopsInput,
  ListOpenLoopsResult,
  MemoryOpenLoopReason,
  OpenLoop,
  OpenLoopBucket,
  OpenLoopKind,
  OpenLoopListItem,
  RankedOpenLoops,
} from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;
type DedicatedRow = typeof openLoops.$inferSelect;

/** One open loop of either kind, with everything any reader shows. */
type OpenLoopRecord = OpenLoopListItem & Pick<OpenLoop, 'summary' | 'routineType'> & { snoozed: boolean };

const DAY_MS = 24 * 60 * 60 * 1000;
const MEMORY_STATUSES_WITH_OPEN_STEPS = ['active', 'stale'];

/** Why a memory is an open loop, or null when it isn't one. */
export function openLoopReason(
  item: { status: string; nextSteps: string[]; routineType: string | null },
  projectType?: string | null,
): MemoryOpenLoopReason | null {
  if (item.nextSteps.length > 0) {
    return MEMORY_STATUSES_WITH_OPEN_STEPS.includes(item.status) ? 'next_steps' : null;
  }
  const isOpenDebugging = item.routineType === 'debugging' && item.status === 'active';
  return isOpenDebugging && projectType !== 'brain_context' ? 'debugging' : null;
}

/** The same question for a stored row, which knows only its project's name. */
export function openLoopReasonForRow(db: DB, row: MemoryRow): MemoryOpenLoopReason | null {
  const project = db
    .select({ projectType: projects.projectType })
    .from(projects)
    .where(eq(projects.name, row.project))
    .get();
  return openLoopReason(toLoopFacts(row), project?.projectType);
}

/** Uids of every memory that is an open loop, snoozed or not. */
export function openMemoryLoopUids(db: DB): Set<string> {
  return new Set(readMemoryLoops(db).map((loop) => loop.itemUid));
}

/** Memories in a project whose next steps nobody has closed yet, snoozed or not. */
export function countOpenNextSteps(db: DB, projectName?: string): number {
  return readMemoryLoops(db, projectName).filter((loop) => loop.reason === 'next_steps').length;
}

/** Like countOpenNextSteps, plus drafts: a brain may hold neither. */
export function countUnclosedNextSteps(db: DB, projectName: string): number {
  return db
    .select({ nextStepsJson: memoryItems.nextStepsJson })
    .from(memoryItems)
    .where(and(eq(memoryItems.project, projectName), notInArray(memoryItems.status, [...CLOSED_STATUS_VALUES])))
    .all()
    .filter((row) => parseNextSteps(row.nextStepsJson).length > 0).length;
}

export function listOpenLoops(db: DB, input: ListOpenLoopsInput = {}): ListOpenLoopsResult {
  const validated = ListOpenLoopsInputSchema.parse(input);
  const { shown, snoozed } = selectOpenLoops(db, validated);
  const end = validated.offset + validated.limit;

  return {
    source: 'open_loops',
    total: shown.length,
    snoozed,
    limit: validated.limit,
    offset: validated.offset,
    hasMore: end < shown.length,
    generatedAt: now(),
    items: shown.slice(validated.offset, end).map(toListItem),
  };
}

export function countOpenLoops(db: DB, input: CountOpenLoopsInput = {}): CountOpenLoopsResult {
  const validated = CountOpenLoopsInputSchema.parse(input);
  const { shown, snoozed } = selectOpenLoops(db, validated);
  const ofKind = (kind: OpenLoopKind) => shown.filter((loop) => loop.kind === kind).length;

  return {
    source: 'open_loops',
    total: shown.length,
    snoozed,
    byKind: { memory: ofKind('memory'), dedicated: ofKind('dedicated') },
    ...(validated.byProject ? { byProject: countByProject(shown) } : {}),
    generatedAt: now(),
  };
}

/** Open loops by urgency, for recall and the desktop app. Snoozed ones are only counted. */
export function rankOpenLoops(db: DB, project?: string): RankedOpenLoops {
  const loops = readOpenLoops(db, project);
  const at = Date.now();
  const bucketOrder: Record<OpenLoopBucket, number> = { high: 0, medium: 1, low: 2 };

  return {
    loops: loops
      .filter((loop) => !loop.snoozed)
      .map((loop) => toRankedLoop(loop, at))
      .sort((left, right) =>
        bucketOrder[left.bucket] - bucketOrder[right.bucket]
        || right.score - left.score
        || right.daysOpen - left.daysOpen),
    snoozed: loops.filter((loop) => loop.snoozed).length,
  };
}

/** Next steps are stored as a JSON list. Very old rows hold plain text. */
export function parseNextSteps(raw: string | null): string[] {
  const value = raw?.trim();
  if (!value) return [];

  try {
    const parsed = JSON.parse(value) as unknown;
    return typeof parsed === 'string' ? cleanStrings([parsed]) : cleanStrings(parsed);
  } catch {
    return [value];
  }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** Every open loop, oldest change first. */
function readOpenLoops(db: DB, project?: string): OpenLoopRecord[] {
  return [...readMemoryLoops(db, project), ...readDedicatedLoops(db, project)]
    .sort((left, right) => compareText(left.updatedAt, right.updatedAt));
}

function readMemoryLoops(db: DB, project?: string): OpenLoopRecord[] {
  const rows = db
    .select({ memory: memoryItems, projectType: projects.projectType })
    .from(memoryItems)
    .leftJoin(projects, eq(projects.name, memoryItems.project))
    .where(and(
      inArray(memoryItems.status, MEMORY_STATUSES_WITH_OPEN_STEPS),
      // All that openLoopReason could accept, so that not every memory has to be read.
      or(ne(memoryItems.nextStepsJson, '[]'), eq(memoryItems.routineType, 'debugging')),
      project ? eq(memoryItems.project, project) : undefined,
    ))
    .orderBy(memoryItems.id)
    .all();

  return rows.flatMap(({ memory, projectType }) => {
    const facts = toLoopFacts(memory);
    const reason = openLoopReason(facts, projectType);
    return reason ? [fromMemory(memory, facts.nextSteps, reason)] : [];
  });
}

function readDedicatedLoops(db: DB, project?: string): OpenLoopRecord[] {
  return db
    .select({ loop: openLoops, projectName: projects.name })
    .from(openLoops)
    .innerJoin(projects, eq(projects.projectUid, openLoops.projectUid))
    .where(and(
      ne(openLoops.state, 'resolved'),
      project ? eq(projects.name, project) : undefined,
    ))
    .orderBy(openLoops.id)
    .all()
    .map(({ loop, projectName }) => fromDedicated(loop, projectName));
}

function fromMemory(row: MemoryRow, nextSteps: string[], reason: MemoryOpenLoopReason): OpenLoopRecord {
  return {
    kind: 'memory',
    reason,
    state: row.status as OpenLoopRecord['state'],
    version: null,
    itemUid: row.itemUid,
    title: row.title,
    project: row.project,
    memoryType: row.memoryType as OpenLoopRecord['memoryType'],
    subject: row.subject,
    summary: row.summary,
    priority: row.priority as OpenLoopRecord['priority'],
    routineType: row.routineType as OpenLoopRecord['routineType'],
    tags: parseList(row.tagsJson),
    nextSteps,
    snoozedUntil: row.snoozedUntil,
    snoozed: isInFuture(row.snoozedUntil),
    lastAccessedAt: row.lastAccessedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function fromDedicated(row: DedicatedRow, project: string): OpenLoopRecord {
  return {
    kind: 'dedicated',
    reason: 'commitment',
    state: row.state as OpenLoopRecord['state'],
    version: row.version,
    itemUid: row.loopUid,
    title: row.title,
    project,
    memoryType: null,
    subject: row.commitment,
    summary: row.commitment,
    priority: row.priority as OpenLoopRecord['priority'],
    routineType: null,
    tags: [],
    nextSteps: cleanStrings([row.immediateNextAction]),
    snoozedUntil: row.snoozedUntil,
    // Without a date it waits for something to happen, so it stays snoozed.
    snoozed: row.state === 'snoozed' && (row.snoozedUntil === null || isInFuture(row.snoozedUntil)),
    lastAccessedAt: null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toLoopFacts(row: MemoryRow): { status: string; nextSteps: string[]; routineType: string | null } {
  return { status: row.status, nextSteps: parseNextSteps(row.nextStepsJson), routineType: row.routineType };
}

// ---------------------------------------------------------------------------
// Selecting and shaping
// ---------------------------------------------------------------------------

function selectOpenLoops(
  db: DB,
  filters: Omit<ListOpenLoopsInput, 'limit' | 'offset'>,
): { shown: OpenLoopRecord[]; snoozed: number } {
  const tags = (filters.tags ?? []).map((tag) => tag.toLowerCase());
  const matching = readOpenLoops(db, filters.project).filter((loop) => {
    const loopTags = loop.tags.map((tag) => tag.toLowerCase());
    return (!filters.priority || loop.priority === filters.priority)
      && (!filters.createdFrom || loop.createdAt >= filters.createdFrom)
      && (!filters.createdTo || loop.createdAt <= filters.createdTo)
      && tags.every((tag) => loopTags.includes(tag));
  });

  return {
    shown: filters.includeSnoozed ? matching : matching.filter((loop) => !loop.snoozed),
    snoozed: matching.filter((loop) => loop.snoozed).length,
  };
}

function countByProject(loops: OpenLoopRecord[]): Record<string, number> {
  const names = [...new Set(loops.map((loop) => loop.project))]
    .sort((left, right) => left.toLowerCase().localeCompare(right.toLowerCase()));
  return Object.fromEntries(names.map((name) => [name, loops.filter((loop) => loop.project === name).length]));
}

function toListItem({ summary: _summary, routineType: _routineType, snoozed: _snoozed, ...item }: OpenLoopRecord): OpenLoopListItem {
  return item;
}

function toRankedLoop(loop: OpenLoopRecord, at: number): OpenLoop {
  const daysOpen = Math.max(0, Math.floor((at - Date.parse(loop.updatedAt)) / DAY_MS));
  const recentlyReferenced = loop.lastAccessedAt !== null
    && at - Date.parse(loop.lastAccessedAt) <= OPEN_LOOP_RECENT_REFERENCE_DAYS * DAY_MS;
  const score = (OPEN_LOOP_PRIORITY_WEIGHT[loop.priority] ?? 5)
    + daysOpen * 2
    + (recentlyReferenced ? OPEN_LOOP_RECENT_REFERENCE_BOOST : 0)
    + (loop.routineType ? OPEN_LOOP_ROUTINE_WEIGHT[loop.routineType] ?? 0 : 0);
  const { snoozed: _snoozed, createdAt: _createdAt, updatedAt, ...shared } = loop;

  return { ...shared, lastUpdated: updatedAt, daysOpen, score, bucket: bucketForScore(score), recentlyReferenced };
}

function bucketForScore(score: number): OpenLoopBucket {
  if (score >= OPEN_LOOP_BUCKET_HIGH_THRESHOLD) return 'high';
  if (score >= OPEN_LOOP_BUCKET_MEDIUM_THRESHOLD) return 'medium';
  return 'low';
}

/** Compared as a moment. An unreadable date hides nothing. */
function isInFuture(value: string | null): boolean {
  return value !== null && Date.parse(value) > Date.now();
}

function parseList(raw: string | null): string[] {
  try {
    return cleanStrings(JSON.parse(raw || '[]'));
  } catch {
    return [];
  }
}

function cleanStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
