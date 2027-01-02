// ============================================================================
// Vault — Promotion Repair Tests
// Vaults written by v0.7 and older, where promoting replaced the status and
// recall promoted memories by itself. `old` writes what those versions wrote.
// ============================================================================

import Database from 'better-sqlite3';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import type { MemoryItem, SaveMemoryInput } from '../types/index.js';

const EDITOR_KEYS = 'updatedAt, title, subject, summary, content, status, priority, routineType, '
  + 'keywordsJson, tagsJson, nextStepsJson, relatedItemIdsJson, relatedFilesJson';

describe('repairing old promotions', () => {
  let root: string;
  let dbPath: string;
  let backupPath: string;
  let vault: Vault;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vault-repair-'));
    dbPath = join(root, 'registry', 'vault.db');
    backupPath = `${dbPath}.honest-promotion.pre-migration.bak`;
    vault = new Vault(root);
    vault.initialize();
  });

  afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    vault.reset();
    rmSync(root, { recursive: true, force: true });
  });

  function log(actionType: string, itemUid: string | null, message: string, metadata?: unknown): void {
    getRawDatabase()!.prepare(`
      INSERT INTO activity_logs (timestamp, source_client, action_type, target_item_id, status, message, metadata_json)
      VALUES (?, 'system', ?, ?, 'success', ?, ?)
    `).run(new Date().toISOString(), actionType, itemUid, message, metadata ? JSON.stringify(metadata) : null);
  }

  function set(itemUid: string, values: Record<string, unknown>): void {
    const columns = Object.keys(values).map((column) => `${column} = ?`).join(', ');
    getRawDatabase()!.prepare(`UPDATE memory_items SET ${columns} WHERE item_uid = ?`)
      .run(...Object.values(values), itemUid);
  }

  const old = {
    promote(itemUid: string): void {
      set(itemUid, { status: 'promoted', promoted: 1 });
      log('promote', itemUid, `Promoted: ${read(itemUid).title}`);
    },
    autoPromote(...itemUids: string[]): void {
      for (const itemUid of itemUids) {
        // Only memories in heavy use were promoted automatically.
        set(itemUid, { access_count: 12 });
        old.promote(itemUid);
      }
      log('promote', null, `Auto-promoted ${itemUids.length} memory item(s)`, { promotedItemUids: itemUids });
    },
    demote(itemUid: string): void {
      set(itemUid, { status: 'active', promoted: 0 });
      log('update', itemUid, 'Updated: updatedAt, status, promoted');
    },
    update(itemUid: string, values: Record<string, unknown>, keys: string): void {
      set(itemUid, values);
      log('update', itemUid, `Updated: updatedAt, ${keys}`);
    },
    saveInEditor(itemUid: string, status: string): void {
      set(itemUid, { status });
      log('update', itemUid, `Updated: ${EDITOR_KEYS}`);
    },
    mergeInto(itemUid: string, promoted: boolean): void {
      if (promoted) set(itemUid, { status: 'promoted', promoted: 1 });
      log('update', itemUid, 'Updated: updatedAt, summary, content, status, priority, promoted, keywordsJson, '
        + 'tagsJson, nextStepsJson, relatedItemIdsJson, relatedFilesJson');
      log('update', itemUid, `Merged memory vm_other into ${itemUid}`);
    },
    markStale(itemUid: string): void {
      set(itemUid, { status: 'stale' });
      log('update', itemUid, `Marked stale: ${read(itemUid).title}`, { lifecycleStage: 'stale' });
    },
  };

  function saveLoop(input: Partial<SaveMemoryInput> = {}): string {
    return vault.saveMemory({
      title: 'Login fix',
      project: 'Shop',
      memoryType: 'handoff',
      subject: 'login',
      summary: 'Finish the login fix.',
      nextSteps: ['Deploy the fix'],
      openLoop: true,
      ...input,
    }).item.itemUid;
  }

  function saveClosed(input: Partial<SaveMemoryInput> = {}): string {
    const uid = saveLoop(input);
    vault.resolveLoop({ itemUid: uid, outcome: 'fixed' });
    return uid;
  }

  function read(itemUid: string): MemoryItem {
    return vault.findMemory({ limit: 100 }).find((item) => item.itemUid === itemUid)!;
  }

  function openLoopUids(): string[] {
    return vault.listOpenLoops({ project: 'Shop', limit: 100 }).items.map((item) => item.itemUid);
  }

  /** Starts the vault again, as after an upgrade or the next day. */
  function restart(): void {
    vault.close();
    vault.initialize();
  }

  function repairLogs(): Array<{ message: string; metadata: any }> {
    return (getRawDatabase()!.prepare(
      "SELECT message, metadata_json FROM activity_logs WHERE message LIKE 'Repaired promotions%' ORDER BY id",
    ).all() as Array<{ message: string; metadata_json: string }>)
      .map((row) => ({ message: row.message, metadata: JSON.parse(row.metadata_json) }));
  }

  describe('status', () => {
    it('brings a hidden loop back and keeps the promotion someone made', () => {
      const uid = saveLoop();
      old.promote(uid);
      expect(openLoopUids()).toEqual([]);

      restart();

      expect(read(uid)).toMatchObject({ status: 'active', promoted: true, outcome: null });
      expect(openLoopUids()).toEqual([uid]);
    });

    it('keeps a closed loop closed', () => {
      const uid = saveClosed();
      old.promote(uid);

      restart();

      expect(read(uid)).toMatchObject({ status: 'resolved', outcome: 'fixed', promoted: true });
      expect(openLoopUids()).toEqual([]);
    });

    it.each<[string, (uid: string) => void]>([
      ['merged', (uid) => old.mergeInto(uid, false)],
      ['promoted by a merge', (uid) => old.mergeInto(uid, true)],
      ['edited without its status', (uid) => old.update(uid, { title: 'Fixed' }, 'title')],
      ['closed by an update', (uid) => old.update(uid, { status: 'resolved', outcome: 'obsolete' }, 'status, outcome')],
      ['archived', (uid) => { set(uid, { status: 'archived' }); log('archive', uid, 'Archived: Login fix'); }],
    ])('keeps a closed loop closed that was later %s and then promoted', (_name, change) => {
      const uid = saveClosed();
      change(uid);
      old.promote(uid);

      restart();

      expect(read(uid).status).toBe('resolved');
      expect(openLoopUids()).toEqual([]);
    });

    it('is not confused by a title that contains the words it looks for', () => {
      const uid = saveClosed({ title: 'Updated: status, Marked stale' });
      old.promote(uid);

      restart();

      expect(read(uid).status).toBe('resolved');
    });

    it.each<[string, (uid: string) => void]>([
      ['set to active', (uid) => old.update(uid, { status: 'active' }, 'status')],
      ['reopened and marked stale', (uid) => { set(uid, { status: 'active' }); old.markStale(uid); }],
      ['saved in the editor, which may have reopened it', (uid) => old.saveInEditor(uid, 'active')],
    ])('brings back a closed loop that was %s, and asks to check it', (_name, change) => {
      const uid = saveClosed();
      change(uid);
      old.promote(uid);

      restart();

      expect(read(uid)).toMatchObject({ status: 'active', outcome: null });
      expect(openLoopUids()).toEqual([uid]);
      expect(repairLogs()[0].metadata.reopened).toEqual([{ itemUid: uid, title: 'Login fix' }]);
    });

    it('keeps a loop closed that was reopened and closed again', () => {
      const uid = saveClosed();
      old.update(uid, { status: 'active' }, 'status');
      vault.resolveLoop({ itemUid: uid, outcome: 'wont_fix' });
      old.promote(uid);

      restart();

      expect(read(uid)).toMatchObject({ status: 'resolved', outcome: 'wont_fix' });
    });

    it('sets the flag when someone promoted by status, and reads that as nothing more', () => {
      const open = saveLoop();
      const closed = saveClosed({ title: 'Payment fix' });
      old.update(open, { status: 'promoted' }, 'status');
      old.update(closed, { status: 'promoted' }, 'status');

      restart();

      expect(read(open)).toMatchObject({ status: 'active', promoted: true });
      expect(read(closed)).toMatchObject({ status: 'resolved', outcome: 'fixed', promoted: true });
    });

    it('leaves updated_at alone, so old loops do not look new', () => {
      const uid = saveLoop();
      old.promote(uid);
      set(uid, { updated_at: '2026-01-02T03:04:05.000Z' });

      restart();

      expect(read(uid)).toMatchObject({ status: 'active', updatedAt: '2026-01-02T03:04:05.000Z' });
    });
  });

  describe('automatic promotions', () => {
    it('are undone, and their loops come back', () => {
      const loop = saveLoop();
      const closed = saveClosed({ title: 'Payment fix' });
      old.autoPromote(loop, closed);

      restart();

      expect(read(loop)).toMatchObject({ status: 'active', promoted: false });
      expect(read(closed)).toMatchObject({ status: 'resolved', outcome: 'fixed', promoted: false });
      expect(openLoopUids()).toEqual([loop]);
    });

    it.each<[string, (uid: string) => void]>([
      ['promoted it later', (uid) => { old.autoPromote(uid); old.promote(uid); }],
      ['demoted and promoted it later', (uid) => { old.autoPromote(uid); old.demote(uid); old.promote(uid); }],
      ['merged it later', (uid) => { old.autoPromote(uid); old.mergeInto(uid, true); }],
      ['promoted it first, so the automatic run skipped it', (uid) => { old.promote(uid); old.autoPromote(saveLoop()); }],
      ['may have promoted it by status first', (uid) => {
        old.update(uid, { status: 'promoted' }, 'status');
        old.autoPromote(uid);
      }],
    ])('stay when someone %s', (_name, change) => {
      const uid = saveLoop();
      change(uid);

      restart();

      expect(read(uid)).toMatchObject({ status: 'active', promoted: true });
    });

    it('are undone when the choice came before a demotion', () => {
      const uid = saveLoop();
      old.promote(uid);
      old.demote(uid);
      old.autoPromote(uid);

      restart();

      expect(read(uid).promoted).toBe(false);
    });

    it('stay on a memory that would lose its protection from archiving', () => {
      const uid = saveLoop();
      old.autoPromote(uid);
      set(uid, { access_count: 0 }); // promoted for its references, which are gone

      restart();

      expect(read(uid)).toMatchObject({ status: 'active', promoted: true });
      expect(repairLogs()[0].metadata.keptAutomatic).toEqual([uid]);
    });

    it('do not come back as suggestions without real use', () => {
      const uid = saveLoop();
      old.autoPromote(uid);
      restart();

      expect(vault.suggestPromotions()).toEqual([]);
    });
  });

  describe('running again', () => {
    it('changes nothing the second time', () => {
      const uid = saveLoop();
      old.autoPromote(uid);
      restart();
      vault.promoteMemory(uid);
      const before = read(uid);

      restart();
      restart();

      expect(read(uid)).toEqual(before);
      expect(repairLogs()).toHaveLength(1);
    });

    it('handles what an old process promotes after the first repair', () => {
      const first = saveLoop();
      old.autoPromote(first);
      restart();
      const second = saveLoop({ title: 'Payment fix' });
      vault.promoteMemory(first);
      old.autoPromote(second);

      restart();

      expect(read(first)).toMatchObject({ status: 'active', promoted: true });
      expect(read(second)).toMatchObject({ status: 'active', promoted: false });
      expect(repairLogs()).toHaveLength(2);
    });

    it('does nothing to a vault that never promoted', () => {
      saveLoop();

      restart();

      expect(repairLogs()).toEqual([]);
      expect(existsSync(backupPath)).toBe(false);
    });
  });

  describe('safety', () => {
    it('keeps a copy of the database and the old values from before the first repair', () => {
      const uid = saveClosed();
      old.autoPromote(uid);
      restart();
      old.autoPromote(uid);
      restart();

      const backup = new Database(backupPath, { readonly: true });
      try {
        expect(backup.prepare('SELECT status, promoted, outcome FROM memory_items WHERE item_uid = ?').get(uid))
          .toEqual({ status: 'promoted', promoted: 1, outcome: 'fixed' });
      } finally {
        backup.close();
      }
      expect(readdirSync(dirname(dbPath)).filter((name) => name.includes('partial'))).toEqual([]);
      const ledger = getRawDatabase()!.prepare(
        "SELECT pre_state_json FROM migration_ledger WHERE migration_uid LIKE 'honest-promotion:%' ORDER BY id",
      ).all() as Array<{ pre_state_json: string }>;
      expect(ledger).toHaveLength(2);
      expect(JSON.parse(ledger[0].pre_state_json).items).toEqual([
        { itemUid: uid, status: 'promoted', promoted: true, outcome: 'fixed' },
      ]);
    });

    it('opens the vault unrepaired when the copy cannot be made, and repairs it next time', () => {
      const uid = saveLoop();
      old.promote(uid);
      vault.close();
      const partial = `${backupPath}.${process.pid}.partial`;
      mkdirSync(join(partial, 'in-the-way'), { recursive: true });

      vault.initialize();

      expect(getRawDatabase()!.prepare('SELECT status FROM memory_items WHERE item_uid = ?').get(uid))
        .toEqual({ status: 'promoted' });
      expect(vault.getRecentLogs(10, { actionType: 'error' })[0].message).toMatch(/^Marking open loops and repairing promotions failed: /);

      rmSync(partial, { recursive: true });
      restart();
      expect(read(uid).status).toBe('active');
    });

    it('undoes everything when it fails halfway', () => {
      const uids = [saveLoop(), saveLoop({ title: 'Payment fix' })];
      uids.forEach(old.promote);
      getRawDatabase()!.exec(`
        CREATE TRIGGER fail_second BEFORE UPDATE ON memory_items
        WHEN OLD.item_uid = '${uids[1]}' AND NEW.status = 'active'
        BEGIN SELECT RAISE(ABORT, 'disk trouble'); END
      `);

      restart();
      const statuses = () => uids.map((uid) => read(uid).status as string);
      expect(statuses()).toEqual(['promoted', 'promoted']);

      getRawDatabase()!.exec('DROP TRIGGER fail_second');
      restart();
      expect(statuses()).toEqual(['active', 'active']);
    });
  });

  it('does not speak of loops when nobody marked one', () => {
    const note = saveClosed();
    old.update(note, { status: 'active' }, 'status');
    old.promote(note);
    set(note, { open_loop: 0 });

    restart();

    expect(read(note)).toMatchObject({ status: 'active', promoted: true });
    expect(repairLogs()).toMatchObject([{
      message: 'Repaired promotions: 1 memory got its status back.', metadata: { openLoops: [], reopened: [] },
    }]);
  });

  it('sums up what it did in one log entry', () => {
    const loop = saveLoop();
    const closed = saveClosed({ title: 'Payment fix' });
    const reopened = saveClosed({ title: 'Search fix' });
    old.update(reopened, { status: 'active' }, 'status');
    old.autoPromote(loop, closed);
    old.promote(reopened);

    restart();

    expect(repairLogs()).toEqual([{
      message: 'Repaired promotions: 3 memories got their status back, 2 of them open loops. '
        + 'Undid 2 automatic promotions. 1 loop was closed once and is open again: please check it.',
      metadata: {
        openLoops: [loop, reopened],
        reopened: [{ itemUid: reopened, title: 'Search fix' }],
        undoneAutomatic: [loop, closed],
        keptAutomatic: [],
        backupPath,
      },
    }]);
  });

  describe('Markdown files', () => {
    const fileOf = (uid: string): string => readFileSync(read(uid).vaultPath!, 'utf-8');

    it('follow in the background', async () => {
      const uids = Array.from({ length: 60 }, (_, index) => saveLoop({ title: `Fix ${index}` }));
      old.autoPromote(...uids);

      restart();

      await vi.waitFor(() => {
        expect(uids.filter((uid) => fileOf(uid).includes('status: active')).length).toBe(60);
        expect(vault.getSetting('memory_file_jobs')).toEqual([]);
      }, 5_000);
    });

    it('are finished by the next start when the first one was cut short', async () => {
      const uid = saveLoop();
      old.promote(uid);
      restart();
      expect(vault.getSetting('memory_file_jobs')).toEqual([{ kind: 'write', itemUid: uid }]);
      restart(); // before the background work began

      await vi.waitFor(() => expect(fileOf(uid)).toContain('promoted: true'), 5_000);
      expect(vault.getSetting('memory_file_jobs')).toEqual([]);
    });

    it('are written again in this vault when they are gone', async () => {
      const missing = saveLoop();
      const elsewhere = saveLoop({ title: 'Payment fix' });
      const missingPath = read(missing).vaultPath!;
      const foreignPath = join(root, 'other-machine', 'payment-fix.md');
      rmSync(missingPath);
      set(elsewhere, { vault_path: foreignPath });
      [missing, elsewhere].forEach(old.promote);

      restart();

      await vi.waitFor(() => expect(vault.getSetting('memory_file_jobs')).toEqual([]), 5_000);
      expect(existsSync(missingPath)).toBe(true);
      expect(read(elsewhere).vaultPath).toMatch(/\/projects\/.*-payment-fix-.{8}\.md$/);
      expect(existsSync(read(elsewhere).vaultPath!)).toBe(true);
      expect(existsSync(dirname(foreignPath))).toBe(false);
      expect(openLoopUids().sort()).toEqual([missing, elsewhere].sort());
    });
  });
});
