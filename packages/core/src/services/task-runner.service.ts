// ============================================================================
// Vault — Task Runner Role
// Many Vault processes are open at once (one per connected client, plus the
// app). Only the one holding this role works through the task queue, so the
// user never pays for parallel AI calls.
// ============================================================================

import { getRawDatabase, type VaultDB } from '../database/connection.js';
import { getSetting, setSetting } from '../config/settings.js';

const ROLE_KEY = 'task_runner';
/** How often the holder confirms it is alive; checks in between only read. */
const CONFIRM_EVERY_MS = 30_000;
/** A holder silent for this long has crashed or been closed. */
const TAKE_OVER_AFTER_MS = 120_000;

const CLEAN_UP_KEY = 'memory_clean_up_at';
const CLEAN_UP_EVERY_MS = 60 * 60_000;

interface RunnerRole {
  holder: string;
  seenAt: number;
}

export interface TaskRunnerClaim {
  granted: boolean;
  /** Why the role was refused; null when granted. */
  reason: string | null;
}

/** Take, or keep, the role of the one process that runs background tasks. */
export function claimTaskRunner(db: VaultDB, holder: string, nowMs = Date.now()): TaskRunnerClaim {
  if (getSetting(db, 'background_tasks_enabled') === false) {
    return { granted: false, reason: 'Background tasks are turned off.' };
  }
  if (getSetting(db, 'enrichment_enabled') === false) {
    return { granted: false, reason: 'AI enrichment is turned off in Settings.' };
  }

  const claim = (write: boolean): boolean => {
    const role = getSetting(db, ROLE_KEY) as RunnerRole | undefined;
    // Absolute, so a clock set back can't leave the role taken for hours.
    const silentMs = role ? Math.abs(nowMs - role.seenAt) : Infinity;
    if (role && role.holder !== holder && silentMs < TAKE_OVER_AFTER_MS) return false;
    if (role?.holder === holder && silentMs < CONFIRM_EVERY_MS) return true;
    if (write) {
      setSetting(db, ROLE_KEY, { holder, seenAt: nowMs } satisfies RunnerRole);
      return true;
    }
    // Check again under the write lock: another process may claim it first.
    return getRawDatabase()!.transaction(() => claim(true)).immediate();
  };

  return claim(false)
    ? { granted: true, reason: null }
    : { granted: false, reason: 'Another Vault process is running the tasks.' };
}

/** Give up the role so another process can continue right away. */
export function releaseTaskRunner(holder: string): void {
  getRawDatabase()!
    .prepare("DELETE FROM settings WHERE key = ? AND json_extract(value_json, '$.holder') = ?")
    .run(ROLE_KEY, holder);
}

/**
 * Whether the caller should clean up memories now: once an hour across all
 * processes. Separate from the role above, because the clean-up needs no AI.
 */
export function claimMemoryCleanUp(db: VaultDB, nowMs = Date.now()): boolean {
  const isDue = (): boolean => {
    const last = getSetting(db, CLEAN_UP_KEY);
    return typeof last !== 'number' || Math.abs(nowMs - last) >= CLEAN_UP_EVERY_MS;
  };

  return isDue() && getRawDatabase()!.transaction(() => {
    if (!isDue()) return false;
    setSetting(db, CLEAN_UP_KEY, nowMs);
    return true;
  }).immediate();
}
