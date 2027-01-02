// ============================================================================
// Vault — AI Removal
// Up to v0.7, Vault called AI models: they rewrote short summaries and worked
// through a task list. This puts the authors' summaries back, moves the tasks
// that someone asked for out of the list, and removes API keys and settings.
// It runs at every start, because Vault processes from before the upgrade can
// stay open for days and still add tasks.
// ============================================================================

import type Database from 'better-sqlite3';
import { API_KEY_SETTINGS, deleteSettings, getSetting, setSetting } from '../config/settings.js';
import { getRawDatabase, type VaultDB } from '../database/connection.js';
import { backUpBefore } from '../database/pre-migration-backup.js';
import { MEMORY_CONTENT_MAX_CHARS } from '../rules/validation.js';
import { logActivity } from './log.service.js';
import { changeMemory, readMemoryRow, VAULT_ITSELF, writeMemories } from './memory-write.service.js';
import { findProjectRow } from './project-lookup.service.js';
import { saveMemory } from './save.service.js';
import { isWaiting, writeTaskList, type OldTask } from './task-list-export.js';

const PROVIDER_SETTINGS = [
  'ai_provider', 'ai_provider_primary', 'ai_provider_fallback', 'llm_hub_base_url',
  'enrichment_model', 'enrichment_model_llm_hub', 'model_routing_table', 'model_routing_table_llm_hub',
  'background_tasks_held_projects', 'task_runner',
];
/** Older versions read these, and take a missing one for on. */
const SWITCHES = ['enrichment_enabled', 'background_tasks_enabled'];
/** Set while the text of removed keys may still be in the database file. */
const WIPE_PENDING = 'removed_keys_in_file';

const MOST_NEXT_STEPS = 20;
const LONGEST_NEXT_STEP = 500;

interface Paths {
  dbPath: string;
  vaultRoot: string;
  logsPath: string;
}

/**
 * Take out what older versions left. Everything or nothing is changed. Returns
 * whether there was anything. Throws when it can't, and then the next start
 * tries again.
 */
export function removeAi(db: VaultDB, paths: Paths): boolean {
  const raw = getRawDatabase()!;
  if (!hasTasks(raw) && !hasKeys(raw)) {
    removeSettings(db);
    return false;
  }

  const backupPath = backUpBefore('without-ai', paths.dbPath);
  let removeList = () => {};
  raw.pragma('secure_delete = ON');
  try {
    return writeMemories(db, () => {
      // Another process may have done it meanwhile.
      const [hadTasks, hadKeys] = [hasTasks(raw), hasKeys(raw)];
      if (!hadTasks && !hadKeys) return false;

      const summaries = putSummariesBack(db, paths.logsPath);
      const { tasks, ownTasks } = readTasks(db, raw);
      const list = tasks.length > 0 ? writeTaskList(paths.vaultRoot, tasks) : null;
      if (list) {
        removeList = list.remove;
        saveLoops(db, paths, tasks, list.name);
      }
      raw.exec('DELETE FROM tasks');
      removeSettings(db);
      if (hadKeys) setSetting(db, WIPE_PENDING, true);

      logActivity(db, paths.logsPath, {
        sourceClient: VAULT_ITSELF,
        actionType: 'update',
        status: 'success',
        message: describe({ summaries, tasks, ownTasks, hadKeys, listName: list?.name }),
        metadata: { backupPath },
      });
      return true;
    }, { filesLater: true }).result;
  } catch (error) {
    removeList();
    throw error;
  } finally {
    raw.pragma('secure_delete = OFF');
  }
}

/**
 * Write the database file anew, so that it no longer has the text of removed
 * keys, nor of keys that were replaced earlier. Until no other process is in
 * the way, every start tries again.
 */
export function wipeRemovedKeys(db: VaultDB): void {
  if (getSetting(db, WIPE_PENDING) !== true) return;
  const raw = getRawDatabase()!;
  raw.exec('VACUUM');
  const [{ busy }] = raw.pragma('wal_checkpoint(TRUNCATE)') as [{ busy: number }];
  if (busy === 0) deleteSettings(raw, [WIPE_PENDING]);
}

function hasTasks(raw: Database.Database): boolean {
  return raw.prepare('SELECT 1 FROM tasks LIMIT 1').get() !== undefined;
}

/** Older versions store an empty text while there is no key. */
function hasKeys(raw: Database.Database): boolean {
  return raw.prepare(`
    SELECT 1 FROM settings
    WHERE key IN (SELECT value FROM json_each(?)) AND value_json NOT IN ('""', 'null') LIMIT 1
  `).get(JSON.stringify(API_KEY_SETTINGS)) !== undefined;
}

function removeSettings(db: VaultDB): void {
  const old = [...API_KEY_SETTINGS, ...PROVIDER_SETTINGS];
  if (old.some((key) => getSetting(db, key) !== undefined)) deleteSettings(getRawDatabase()!, old);
  for (const key of SWITCHES) if (getSetting(db, key) !== false) setSetting(db, key, false);
}

// ---------------------------------------------------------------------------
// Summaries
// ---------------------------------------------------------------------------

interface Rewrite {
  itemUid: string;
  before: string;
  after: string;
}

/**
 * Only where the summary is still exactly what the model wrote. The model's
 * text becomes an older version. `updatedAt` stays: nobody worked on it.
 */
function putSummariesBack(db: VaultDB, logsPath: string): number {
  const rewrites = groupBy(readRewrites(), ({ itemUid }) => itemUid);
  let putBack = 0;
  for (const [itemUid, latestFirst] of rewrites) {
    const row = readMemoryRow(db, itemUid);
    if (!row) continue;
    const summary = latestFirst.reduce((text, { before, after }) => (text === after ? before : text), row.summary);
    if (summary === row.summary) continue;

    changeMemory(db, logsPath, row, {
      values: { summary },
      by: VAULT_ITSELF,
      log: { actionType: 'update', message: `Put back the summary its author wrote: ${row.title}` },
    });
    putBack += 1;
  }
  return putBack;
}

/** What the log says about summaries that were replaced, the latest first. */
function readRewrites(): Rewrite[] {
  const raw = getRawDatabase()!;
  const findResult = raw.prepare('SELECT result_text FROM tasks WHERE task_uid = ?').pluck();
  const entries = raw.prepare(`
    SELECT target_item_id AS itemUid, metadata_json AS metadata FROM activity_logs
    WHERE action_type = 'enrich' AND target_item_id IS NOT NULL AND metadata_json LIKE '%"previousSummary"%'
    ORDER BY id DESC
  `).all() as Array<{ itemUid: string; metadata: string }>;

  return entries.flatMap(({ itemUid, metadata }) => {
    const { previousSummary: before, taskUid } = parseObject(metadata);
    const after = readNewSummary(String(findResult.get(taskUid) ?? ''));
    return typeof before === 'string' && after ? [{ itemUid, before, after }] : [];
  });
}

/** The models answered with JSON, often with other text around it. */
function readNewSummary(result: string): string | null {
  const { summary } = parseObject(result.slice(result.indexOf('{'), result.lastIndexOf('}') + 1));
  return typeof summary === 'string' ? summary.trim() : null;
}

// ---------------------------------------------------------------------------
// Tasks
// ---------------------------------------------------------------------------

interface TaskRow {
  title: string;
  type: string;
  status: string;
  project: string | null;
  prompt: string;
  context: string;
  result: string | null;
  resultMetadata: string | null;
  error: string | null;
  askedBy: string;
  askedAt: string;
}

/** The tasks that someone asked for, and how many Vault had given itself. */
function readTasks(db: VaultDB, raw: Database.Database): { tasks: OldTask[]; ownTasks: number } {
  const rows = raw.prepare(`
    SELECT title, task_type AS type, status, project, prompt, context_json AS context, result_text AS result,
      result_metadata_json AS resultMetadata, error_message AS error, created_by AS askedBy, created_at AS askedAt
    FROM tasks ORDER BY id
  `).all() as TaskRow[];
  const asked = rows.filter(({ context }) => !String(parseObject(context).dutyType ?? '').startsWith('post_save_'));

  const tasks = asked.map(({ context: _context, resultMetadata, ...task }): OldTask => {
    const project = task.project ? findProjectRow(db, task.project) : null;
    const { savedMemoryUid, primaryAssetPath } = parseObject(resultMetadata);
    return {
      ...task,
      title: task.title.replace(/\s+/g, ' ').trim(),
      project: project?.name ?? task.project,
      savedAs: [savedMemoryUid, primaryAssetPath].filter((place): place is string => typeof place === 'string'),
      // A brain takes no open work.
      inLoop: isWaiting(task) && project !== null && project.projectType !== 'brain_context',
    };
  });
  return { tasks, ownTasks: rows.length - asked.length };
}

/** One open loop for each project, so that an agent sees what nobody did. */
function saveLoops(db: VaultDB, { vaultRoot, logsPath }: Paths, tasks: OldTask[], listName: string): void {
  for (const [project, waiting] of groupBy(tasks.filter(({ inLoop }) => inLoop), (task) => task.project!)) {
    const steps = waiting.map(({ title }) => title.slice(0, LONGEST_NEXT_STEP));
    const nextSteps = steps.length <= MOST_NEXT_STEPS ? steps : [
      ...steps.slice(0, MOST_NEXT_STEPS - 1),
      `Do ${steps.length - MOST_NEXT_STEPS + 1} more tasks, which are in ${listName}`,
    ];
    saveMemory(db, vaultRoot, logsPath, {
      title: "Tasks that were still waiting in Vault's task list",
      project,
      memoryType: 'handoff',
      subject: "Vault's old task list",
      summary: 'Vault no longer does tasks itself, and these were still waiting. Do them, or close this loop when they are '
        + `no longer needed. The whole list is in ${listName} in the vault folder.`,
      content: waiting.map(({ title, prompt }) => `## ${title}\n\n${prompt}`).join('\n\n').slice(0, MEMORY_CONTENT_MAX_CHARS),
      sourceApp: 'other',
      nextSteps,
      openLoop: true,
    });
  }
}

// ---------------------------------------------------------------------------
// Saying what was done
// ---------------------------------------------------------------------------

interface Done {
  summaries: number;
  tasks: OldTask[];
  ownTasks: number;
  hadKeys: boolean;
  listName?: string;
}

function describe({ summaries, tasks, ownTasks, hadKeys, listName }: Done): string {
  const waiting = tasks.filter(isWaiting);
  const inLoops = waiting.filter(({ inLoop }) => inLoop).length;
  const left = waiting.length - inLoops;
  const parts = [
    summaries > 0 && (summaries === 1 ? "1 summary is its author's again." : `${summaries} summaries are their authors' again.`),
    tasks.length > 0 && `${count(tasks.length, 'task is', 'tasks are')} in ${listName}.`,
    inLoops > 0 && `${tasks.length === 1 ? 'It' : `${inLoops} of them`} ${inLoops === 1 ? 'was' : 'were'} still waiting and ${inLoops === 1 ? 'is' : 'are'} in an open loop now.`,
    left > 0 && `${count(left, 'waiting one is', 'waiting ones are')} only at the top of that file.`,
    ownTasks > 0 && `${count(ownTasks, 'task', 'tasks')} that Vault had given itself ${ownTasks === 1 ? 'is' : 'are'} gone.`,
    hadKeys && "API keys are removed. Delete them on the provider's website, too.",
  ].filter(Boolean);
  return `Took AI out of Vault: ${parts.join(' ')}`;
}

function count(amount: number, one: string, many: string): string {
  return `${amount} ${amount === 1 ? one : many}`;
}

function groupBy<T>(values: T[], keyOf: (value: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const value of values) groups.set(keyOf(value), [...(groups.get(keyOf(value)) ?? []), value]);
  return groups;
}

/** An old record that can't be read has nothing to tell. */
function parseObject(text: string | null): Record<string, unknown> {
  try {
    const value = JSON.parse(text ?? '{}') as unknown;
    return value !== null && typeof value === 'object' ? value as Record<string, unknown> : {};
  } catch {
    return {};
  }
}
