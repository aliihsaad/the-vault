// ============================================================================
// Vault — Housekeeping Tests
// What Vault does by itself once an hour: cleaning up memories that nobody
// uses, and proposing to promote those in heavy use.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-housekeeping-'));
  vault = new Vault(root);
  vault.initialize();
});

afterEach(() => {
  vi.restoreAllMocks();
  vault.reset();
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe('the hourly check', () => {
  let lines: string[];
  beforeEach(() => { lines = []; });

  const check = (times = { firstCheckMs: 5, intervalMs: 20 }) => vault.startMaintenance((line) => lines.push(line), times);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 150));

  it('cleans up and proposes promotions, once an hour across all processes', async () => {
    const cleanUp = vi.spyOn(vault, 'executeStaleArchival');
    const suggest = vi.spyOn(vault, 'suggestPromotions');
    check();
    await settle();
    expect([cleanUp, suggest].map((work) => work.mock.calls.length)).toEqual([1, 1]);

    // Another process, a moment later.
    vault.close();
    vault.initialize();
    check();
    await settle();
    expect(cleanUp).toHaveBeenCalledTimes(1);
  });

  it('is never skipped because the last one took place a moment less than an hour ago', async () => {
    const cleanUp = vi.spyOn(vault, 'executeStaleArchival');
    vault.setSetting('memory_clean_up_at', Date.now() - 60 * MINUTE_MS + 2_000);
    check({ firstCheckMs: 5, intervalMs: 60_000 });
    await vi.waitFor(() => expect(cleanUp).toHaveBeenCalledTimes(1));
  });

  it('goes on with the file check when the clean-up fails', async () => {
    vi.spyOn(vault, 'executeStaleArchival').mockImplementation(() => { throw new Error('the disk is full'); });
    check({ firstCheckMs: 5, intervalMs: 60_000 });
    await vi.waitFor(() => expect(lines.some((line) => line.startsWith('Checked'))).toBe(true));
    expect(lines).toContain('memory clean-up failed: the disk is full');
  });
});

describe('cleaning up memories that nobody uses', () => {
  let itemUid: string;

  beforeEach(() => {
    vault.setSetting('agent.stale_archival.enabled', true);
    itemUid = vault.saveMemory({
      title: 'Old note', project: 'Lifecycle', memoryType: 'summary', subject: 'old', summary: 'old', sourceApp: 'codex',
    }).item.itemUid;
    age({ updated: 200, accessed: 200 });
  });

  function age(days: { updated: number; accessed: number }): void {
    const ago = (n: number) => new Date(Date.now() - n * DAY_MS).toISOString();
    getRawDatabase()!.prepare('UPDATE memory_items SET updated_at = ?, last_accessed_at = ? WHERE item_uid = ?')
      .run(ago(days.updated), ago(days.accessed), itemUid);
  }

  const status = () => (getRawDatabase()!.prepare('SELECT status FROM memory_items WHERE item_uid = ?')
    .get(itemUid) as { status: string }).status;

  it('lets a memory rest the full time at each stage, even if it was last opened long ago', () => {
    vault.executeStaleArchival();
    expect(status()).toBe('stale');
    vault.executeStaleArchival();
    expect(status()).toBe('stale');

    age({ updated: 31, accessed: 200 });
    vault.executeStaleArchival();
    expect(status()).toBe('archived');
    vault.executeStaleArchival();
    expect(status()).toBe('archived');
  });

  it('does not mark a recently edited memory stale', () => {
    age({ updated: 1, accessed: 200 });
    vault.executeStaleArchival();
    expect(status()).toBe('active');
  });

  it('does nothing when it is turned off in Settings', () => {
    vault.setSetting('agent.stale_archival.enabled', false);
    vault.executeStaleArchival();
    expect(status()).toBe('active');
  });

  it('uses the day counts from Settings', () => {
    vault.setSetting('agent.stale_archival.active_to_stale_days', 365);
    vault.executeStaleArchival();
    expect(status()).toBe('active');
  });
});
