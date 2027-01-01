// ============================================================================
// Vault — Memory File Check
// Compares every memory with its Markdown file, and brings the two together.
// The database counts, except for what only a file has: that happens when an
// older database was put back, or a save was cut short. Nothing is thrown away.
// Afterwards it compares the search index with the memories.
// ============================================================================

import { and, eq } from 'drizzle-orm';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { getSetting, setSetting } from '../config/settings.js';
import { getOpenVaultRoot, getRawDatabase } from '../database/connection.js';
import { activityLogs, memoryItems } from '../database/schema.js';
import { repairSearchIndex } from '../database/search-index.js';
import { getProjectSubdirectories } from '../rules/naming.js';
import { parseMemoryFile, renderMemoryFile, type MemoryInFile } from './file.service.js';
import { logActivity } from './log.service.js';
import { listFileJobs, queueFiles, runFileQueue, type FileJob } from './memory-file-queue.service.js';
import { locateMemoryFile } from './memory-path.js';
import { mapMemoryRow } from './memory-record.js';
import { listSupersedes } from './memory-references.js';
import { linkOlder } from './memory-replacement.service.js';
import { changeMemory, fileFollows, insertMemory, readMemoryRow, VAULT_ITSELF, writeMemories } from './memory-write.service.js';
import { findProjectRow } from './project-lookup.service.js';
import { isKnownText } from './replaced-files.js';
import type { FileCheckResult } from '../types/index.js';
import type { VaultDB } from '../database/connection.js';

const CLAIM_KEY = 'memory_file_check';
/** What the last check left alone, so that the log names each file once. */
const LEFT_KEY = 'memory_files_left';
const EVERY_MS = 24 * 60 * 60 * 1000;
/** After this long, a check that didn't finish never will. */
const GIVEN_UP_AFTER_MS = 10 * 60 * 1000;
/** Vault up to v0.7 wrote a file before its record. */
const STILL_SAVING_MS = 60 * 1000;
const MEMORIES_PER_BATCH = 25;

// ---------------------------------------------------------------------------
// When to check
// ---------------------------------------------------------------------------

interface Claim {
  at: number;
  done: boolean;
}

/** Whether the caller should check now: once a day across all processes. */
export function claimFileCheck(db: VaultDB, nowMs = Date.now()): boolean {
  const isDue = (): boolean => {
    const last = getSetting(db, CLAIM_KEY) as Claim | null | undefined;
    // Absolute, so a clock set back can't keep the check away for long.
    return !last || Math.abs(nowMs - last.at) >= (last.done ? EVERY_MS : GIVEN_UP_AFTER_MS);
  };

  return isDue() && getRawDatabase()!.transaction(() => {
    if (!isDue()) return false;
    setSetting(db, CLAIM_KEY, { at: nowMs, done: false } satisfies Claim);
    return true;
  }).immediate();
}

export function finishFileCheck(db: VaultDB, nowMs = Date.now()): void {
  setSetting(db, CLAIM_KEY, { at: nowMs, done: true } satisfies Claim);
}

/** Check soon, no matter when the last one was. */
export function requestFileCheck(db: VaultDB): void {
  setSetting(db, CLAIM_KEY, null);
}

// ---------------------------------------------------------------------------
// The check
// ---------------------------------------------------------------------------

interface Stray {
  path: string;
  updatedAt: string;
}

/** `pause` is called after every few memories, so that a large vault stays responsive. */
export async function checkMemoryFiles(
  db: VaultDB,
  logsPath: string,
  pause: () => Promise<void> = async () => {},
): Promise<FileCheckResult> {
  const result: FileCheckResult = {
    checked: 0, found: [], written: [], setAside: [], takenIn: [], added: [], left: [], waiting: [],
    searchRepaired: false,
  };
  const records = db.select({ itemUid: memoryItems.itemUid, path: memoryItems.vaultPath }).from(memoryItems).all();
  const claimed = new Set(records.flatMap(({ path }) => (path ? [locateMemoryFile(path)] : [])));
  const strays = new Set(listMemoryFiles().filter((path) => !claimed.has(path)));
  const strayOf = new Map<string, Stray>();
  for (const batch of inBatches([...strays])) {
    for (const path of batch) rememberNewest(strayOf, path);
    await pause();
  }

  for (const batch of inBatches(records)) {
    const behind: string[] = [];
    for (const { itemUid, path } of batch) {
      result.checked += 1;
      const attempt = guarded(result, path && locateMemoryFile(path), () =>
        checkMemory(db, logsPath, itemUid, strayOf.get(itemUid)?.path));
      if (!attempt) continue;
      if (attempt.relinked) {
        result.found.push(itemUid);
        strays.delete(attempt.relinked);
      }
      if (attempt.state === 'taken-in') result.takenIn.push(itemUid);
      if (attempt.state === 'behind') behind.push(itemUid);
    }
    writeAgain(db, behind, result);
    await pause();
  }

  for (const batch of inBatches([...strays])) {
    for (const path of batch) guarded(result, path, () => checkStray(db, logsPath, path, result));
    await pause();
  }

  result.searchRepaired = repairSearchIndex(getRawDatabase()!);
  logResult(db, logsPath, result);
  return result;
}

/** One file that can't be read must not keep the others from being checked. */
function guarded<T>(result: FileCheckResult, path: string | null, work: () => T): T | null {
  try {
    return work();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    result.left.push({ path: path ?? '', reason: `It could not be read: ${message}` });
    return null;
  }
}

// ---------------------------------------------------------------------------
// A memory and its file
// ---------------------------------------------------------------------------

interface Checked {
  /** The place where the file was found, when the record named another one. */
  relinked: string | null;
  state: 'fine' | 'behind' | 'taken-in';
}

function checkMemory(db: VaultDB, logsPath: string, itemUid: string, stray: string | undefined): Checked | null {
  let item = readMemory(db, itemUid);
  if (!item) return null; // deleted since the check began

  const isGone = !item.vaultPath || !existsSync(item.vaultPath);
  const relinked = isGone && stray ? stray : null;
  if (relinked) {
    db.update(memoryItems).set({ vaultPath: relinked }).where(eq(memoryItems.itemUid, itemUid)).run();
    item = readMemory(db, itemUid)!;
  }
  if (isGone && !relinked) return { relinked, state: 'behind' };

  const text = readFileSync(item.vaultPath!, 'utf-8');
  if (text === renderMemoryFile(item, listSupersedes(db, itemUid))) {
    // Moves it to its folder, in case it wasn't there.
    return { relinked, state: relinked ? 'behind' : 'fine' };
  }
  return { relinked, state: takeIn(db, logsPath, itemUid) ? 'taken-in' : 'behind' };
}

/** Gives the memory what its file says, if that is newer. The older text goes into the history. */
function takeIn(db: VaultDB, logsPath: string, itemUid: string): boolean {
  return writeMemories(db, () => {
    // Read again under the write lock: another process may have just changed both.
    const row = readMemoryRow(db, itemUid);
    const path = row?.vaultPath && locateMemoryFile(row.vaultPath);
    if (!path || !existsSync(path)) return false;

    const file = parseMemoryFile(readFileSync(path, 'utf-8'));
    const isNewer = file?.isIntact && file.memory.itemUid === itemUid
      && Date.parse(file.memory.updatedAt) > Date.parse(row.updatedAt);
    if (!isNewer) return false;

    changeMemory(db, logsPath, row, {
      values: {
        ...toColumns(file.memory),
        project: findProjectRow(db, file.memory.project)?.name ?? row.project,
      },
      by: VAULT_ITSELF,
      log: { actionType: 'update', message: `Took in the newer text of its file: ${file.memory.title}` },
    });
    takeInSupersedes(db, file.memory);
    return true;
  }).result;
}

/** A file without any may come from a Vault that didn't know them, so nothing is undone. */
function takeInSupersedes(db: VaultDB, { itemUid, supersedes }: MemoryInFile): void {
  if (supersedes.length > 0) linkOlder(db, itemUid, supersedes);
}

function toColumns(memory: MemoryInFile): Partial<typeof memoryItems.$inferInsert> {
  const { itemUid: _, createdAt: __, supersedes: ___, keywords, tags, nextSteps, relatedItemIds, relatedFiles, ...columns } = memory;
  return {
    ...columns,
    keywordsJson: JSON.stringify(keywords),
    tagsJson: JSON.stringify(tags),
    nextStepsJson: JSON.stringify(nextSteps),
    relatedItemIdsJson: JSON.stringify(relatedItemIds),
    relatedFilesJson: JSON.stringify(relatedFiles),
  };
}

function writeAgain(db: VaultDB, itemUids: string[], result: FileCheckResult): void {
  if (itemUids.length === 0) return;
  const jobs: FileJob[] = itemUids.map((itemUid) => ({ kind: 'write', itemUid }));
  getRawDatabase()!.transaction(() => queueFiles(db, jobs)).immediate();
  const { waiting, setAside } = runFileQueue(db, jobs);
  result.waiting.push(...waiting);
  result.setAside.push(...setAside);

  const notWritten = new Set([...result.found, ...listFileJobs(db).map(({ itemUid }) => itemUid)]);
  result.written.push(...itemUids.filter((itemUid) => !notWritten.has(itemUid)));
}

// ---------------------------------------------------------------------------
// A file that no memory names
// ---------------------------------------------------------------------------

function checkStray(db: VaultDB, logsPath: string, path: string, result: FileCheckResult): void {
  if (!existsSync(path) || Date.now() - statSync(path).mtimeMs < STILL_SAVING_MS) return;

  const text = readFileSync(path, 'utf-8');
  const file = parseMemoryFile(text);
  const reason = file
    ? writeMemories(db, () => addMemory(db, logsPath, path, text, file)).result
    : "It isn't a memory that Vault wrote.";
  if (reason) result.left.push({ path, reason });
  else result.added.push(file!.memory.itemUid);
}

/** Returns why it didn't, or null when it did. */
function addMemory(
  db: VaultDB,
  logsPath: string,
  path: string,
  text: string,
  { memory, isIntact }: NonNullable<ReturnType<typeof parseMemoryFile>>,
): string | null {
  const { itemUid } = memory;
  const project = findProjectRow(db, memory.project)?.name;
  if (readMemoryRow(db, itemUid)) return "It is a copy of a memory's file.";
  if (wasDeleted(db, itemUid)) return 'Its memory was deleted.';
  if (!isIntact) return 'Its text does not match its header.';
  if (!project) return `Its project "${memory.project}" does not exist.`;
  if (isSavedAlready(db, memory, text)) return 'The same memory is already there.';

  insertMemory(db, { ...memory, project, vaultPath: path, lastAccessedAt: null, accessCount: 0, useCount: 0 });
  takeInSupersedes(db, memory);
  logActivity(db, logsPath, {
    sourceClient: VAULT_ITSELF,
    project,
    actionType: 'save',
    targetItemId: itemUid,
    status: 'success',
    message: `Added again from its file: ${memory.title}`,
  });
  return null;
}

function wasDeleted(db: VaultDB, itemUid: string): boolean {
  return Boolean(db
    .select({ id: activityLogs.id })
    .from(activityLogs)
    .where(and(eq(activityLogs.actionType, 'delete'), eq(activityLogs.targetItemId, itemUid)))
    .limit(1)
    .get());
}

/** An agent whose save failed has usually saved it again, and may have changed or closed it since. */
function isSavedAlready(db: VaultDB, memory: MemoryInFile, text: string): boolean {
  return db
    .select()
    .from(memoryItems)
    .where(and(eq(memoryItems.subject, memory.subject), eq(memoryItems.memoryType, memory.memoryType)))
    .all()
    .some((row) => isKnownText(db, mapMemoryRow(row), text));
}

// ---------------------------------------------------------------------------
// Finding files, and the log
// ---------------------------------------------------------------------------

/** Every Markdown file in the folders where Vault puts memories. */
function listMemoryFiles(): string[] {
  const root = getOpenVaultRoot();
  const homes = [`${root}/shared`, ...listNames(`${root}/projects`).map((slug) => `${root}/projects/${slug}`)];
  return homes.flatMap((home) => getProjectSubdirectories().flatMap((folder) =>
    listNames(`${home}/${folder}`).filter((name) => name.endsWith('.md')).map((name) => `${home}/${folder}/${name}`)));
}

function listNames(folder: string): string[] {
  try {
    return readdirSync(folder);
  } catch {
    return [];
  }
}

/** A memory can have more than one file that no record names. The newest is its own. */
function rememberNewest(strayOf: Map<string, Stray>, path: string): void {
  try {
    const memory = parseMemoryFile(readFileSync(path, 'utf-8'))?.memory;
    if (!memory) return;
    const other = strayOf.get(memory.itemUid);
    if (!other || other.updatedAt < memory.updatedAt) strayOf.set(memory.itemUid, { path, updatedAt: memory.updatedAt });
  } catch {
    // It is looked at again below, where a file that can't be read is reported.
  }
}

function readMemory(db: VaultDB, itemUid: string) {
  const row = readMemoryRow(db, itemUid);
  return row ? mapMemoryRow(row) : null;
}

function inBatches<T>(values: T[]): T[][] {
  const batches: T[][] = [];
  for (let at = 0; at < values.length; at += MEMORIES_PER_BATCH) batches.push(values.slice(at, at + MEMORIES_PER_BATCH));
  return batches;
}

/** Nothing repaired and nothing new to say: no entry. */
function logResult(db: VaultDB, logsPath: string, result: FileCheckResult): void {
  const known = new Set((getSetting(db, LEFT_KEY) as string[] | undefined) ?? []);
  const isNews = result.left.some(({ path }) => !known.has(path));
  if (isNews || known.size !== result.left.length) setSetting(db, LEFT_KEY, result.left.map(({ path }) => path));

  const repaired = [result.found, result.written, result.takenIn, result.added, result.setAside];
  if (!isNews && !result.searchRepaired && repaired.every((list) => list.length === 0)) return;
  logActivity(db, logsPath, {
    sourceClient: VAULT_ITSELF,
    actionType: 'update',
    status: 'success',
    message: describeFileCheck(result),
    metadata: {
      written: result.written.length,
      found: result.found.length,
      setAside: result.setAside,
      takenIn: result.takenIn,
      added: result.added,
      left: result.left,
      searchRepaired: result.searchRepaired,
    },
  });
}

/** What the check did, in a sentence or a few. */
export function describeFileCheck(result: FileCheckResult): string {
  const { checked, found, written, setAside, takenIn, added, left, waiting, searchRepaired } = result;
  const files = (count: number) => `${count} ${count === 1 ? 'file' : 'files'}`;
  const memories = (count: number) => `${count} ${count === 1 ? 'memory' : 'memories'}`;
  const parts = [
    written.length > 0 && `Wrote ${files(written.length)} again.`,
    setAside.length > 0 && `Kept a copy of ${files(setAside.length)} with unknown text in backups/replaced-files.`,
    found.length > 0 && `Found ${files(found.length)} in another place.`,
    takenIn.length > 0 && `Updated ${memories(takenIn.length)} from a newer file.`,
    added.length > 0 && `Added ${memories(added.length)} again from a file.`,
    left.length > 0 && `Left ${files(left.length)} alone.`,
    waiting.length > 0 && `${files(waiting.length)} can't be written now. Vault tries again at its next start.`,
    searchRepaired && 'Built the search index again.',
  ].filter(Boolean);
  return [`Checked the files of ${memories(checked)}.`, ...(parts.length > 0 ? parts : ['Everything is in order.'])].join(' ');
}
