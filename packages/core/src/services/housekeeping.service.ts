// ============================================================================
// Vault — Housekeeping
// Many Vault processes are open at once: one for each connected client, plus
// the app. This lets one of them clean up the memories each hour.
// ============================================================================

import { getSetting, setSetting } from '../config/settings.js';
import { getRawDatabase, type VaultDB } from '../database/connection.js';

const CLEAN_UP_KEY = 'memory_clean_up_at';
/** A little less than the hour between two checks, or every second one would come too early. */
const CLEAN_UP_EVERY_MS = 55 * 60_000;

/** Whether the caller should clean up memories now. */
export function claimMemoryCleanUp(db: VaultDB, nowMs = Date.now()): boolean {
  const isDue = (): boolean => {
    const last = getSetting(db, CLEAN_UP_KEY);
    // Absolute, so that a clock set back can't stop the clean-up for long.
    return typeof last !== 'number' || Math.abs(nowMs - last) >= CLEAN_UP_EVERY_MS;
  };

  // Check again under the write lock: another process may claim it first.
  return isDue() && getRawDatabase()!.transaction(() => {
    if (!isDue()) return false;
    setSetting(db, CLEAN_UP_KEY, nowMs);
    return true;
  }).immediate();
}
