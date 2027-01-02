// ============================================================================
// Vault — Promotion Suggestion Tests
// Heavy use leads to a suggestion. Only an accepted suggestion promotes.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import type { MemoryItem, ProjectProposal, SaveMemoryInput } from '../types/index.js';

describe('promotion suggestions', () => {
  let root: string;
  let vault: Vault;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vault-suggestions-'));
    vault = new Vault(root);
    vault.initialize();
  });

  afterEach(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
    vault.reset();
    rmSync(root, { recursive: true, force: true });
  });

  function save(title: string, input: Partial<SaveMemoryInput> = {}): string {
    return vault.saveMemory({
      title,
      project: 'Shop',
      memoryType: 'decision',
      subject: title,
      summary: `${title}, explained.`,
      ...input,
    }).item.itemUid;
  }

  function saveUsed(title: string, useCount: number, input: Partial<SaveMemoryInput> = {}): string {
    const uid = save(title, input);
    getRawDatabase()!.prepare('UPDATE memory_items SET use_count = ? WHERE item_uid = ?').run(useCount, uid);
    return uid;
  }

  function read(itemUid: string): MemoryItem {
    return vault.findMemory({ limit: 100 }).find((item) => item.itemUid === itemUid)!;
  }

  /** Up to v0.7, a save linked look-alikes in both places. Those links are still there. */
  function linkAsOlderVersionsDid(itemUid: string, others: string[]): void {
    const raw = getRawDatabase()!;
    raw.prepare('UPDATE memory_items SET related_item_ids_json = ? WHERE item_uid = ?').run(JSON.stringify(others), itemUid);
    for (const other of others) {
      raw.prepare("INSERT INTO memory_links (source_item_id, target_item_id, link_type, created_at) VALUES (?, ?, 'related', ?)")
        .run(itemUid, other, new Date().toISOString());
    }
  }

  function waiting(): ProjectProposal[] {
    return vault.listProjectProposals({ status: 'pending', proposalType: 'promotion' });
  }

  function waitingTitles(): string[] {
    return waiting().map(({ payload }) => payload.type === 'promotion' ? payload.title : '');
  }

  describe('when to suggest', () => {
    it('suggests a memory used 10 times and leaves the memory alone', () => {
      const used = saveUsed('Use Postgres', 10);
      saveUsed('Use tabs', 9);

      expect(vault.suggestPromotions()).toHaveLength(1);

      expect(waiting()).toEqual([expect.objectContaining({
        project: 'Shop',
        proposalType: 'promotion',
        payload: { type: 'promotion', itemUid: used, title: 'Use Postgres', useCount: 10, referenceCount: 0 },
        rationale: 'Used 10 times.',
        evidenceItemUids: [used],
      })]);
      expect(read(used)).toMatchObject({ promoted: false, status: 'active' });
    });

    it('suggests a memory that 3 others refer to', () => {
      const base = save('Coding rules');
      const almost = save('Style guide');
      save('One', { relatedItemIds: [base, almost] });
      save('Two', { relatedItemIds: [base, almost] });
      vault.suggestPromotions();
      expect(waiting()).toEqual([]);

      save('Three', { relatedItemIds: [base] });
      vault.suggestPromotions();

      expect(waiting()).toEqual([expect.objectContaining({
        payload: expect.objectContaining({ itemUid: base, useCount: 0, referenceCount: 3 }),
        rationale: '3 other memories refer to it.',
      })]);
    });

    it('gives both reasons when there are two', () => {
      const base = saveUsed('Coding rules', 14);
      for (const title of ['One', 'Two', 'Three', 'Four']) save(title, { relatedItemIds: [base] });

      vault.suggestPromotions();

      expect(waiting()[0].rationale).toBe('Used 14 times, and 4 other memories refer to it.');
    });

    it('ignores links that older versions added between look-alikes', () => {
      const uids = ['one', 'two', 'three', 'four'].map((word) => save(`Checkout timeout on payment ${word}`, {
        subject: 'checkout payment timeout',
        summary: 'The checkout payment request times out after thirty seconds.',
        keywords: ['checkout', 'payment', 'timeout'],
        tags: ['bug'],
      }));
      for (const uid of uids) linkAsOlderVersionsDid(uid, uids.filter((other) => other !== uid));
      expect(read(uids[0]).relatedItemIds).toHaveLength(3);

      expect(vault.suggestPromotions()).toEqual([]);
    });

    it('ignores the old access count, which grew without real use', () => {
      const uid = save('Seen often');
      getRawDatabase()!.prepare('UPDATE memory_items SET access_count = 500 WHERE item_uid = ?').run(uid);

      expect(vault.suggestPromotions()).toEqual([]);
    });

    it('skips memories that are promoted or on their way out', () => {
      vault.promoteMemory(saveUsed('Promoted', 50));
      vault.archiveMemory(saveUsed('Archived', 50));
      vault.updateMemory(saveUsed('Leaving', 50), { status: 'pending_delete' });

      expect(vault.suggestPromotions()).toEqual([]);
    });
  });

  describe('the queue', () => {
    it('holds the 10 strongest, strongest first, and refills as they are decided', () => {
      for (let uses = 10; uses < 23; uses += 1) saveUsed(`Used ${uses}`, uses);

      vault.suggestPromotions();
      vault.suggestPromotions();
      expect(waitingTitles()).toEqual([22, 21, 20, 19, 18, 17, 16, 15, 14, 13].map((uses) => `Used ${uses}`));

      vault.decideProjectProposal({ proposalUid: waiting()[0].proposalUid, decision: 'reject', actor: vault.userActor('desktop') });
      vault.suggestPromotions();
      expect(waitingTitles()).toHaveLength(10);
      expect(waitingTitles()).toContain('Used 12');
    });

    it.each<[string, (uid: string) => void]>([
      ['promoted', (uid) => vault.promoteMemory(uid)],
      ['archived', (uid) => vault.archiveMemory(uid)],
      ['deleted', (uid) => { vault.archiveMemory(uid); vault.deleteMemories({ itemUids: [uid], actor: vault.userActor('desktop') }); }],
    ])('drops a suggestion at once when its memory is %s', (_name, change) => {
      const uid = saveUsed('Use Postgres', 10);
      vault.suggestPromotions();
      const [{ proposalUid }] = waiting();

      change(uid);

      expect(waiting()).toEqual([]);
      expect(() => vault.decideProjectProposal({ proposalUid, decision: 'accept', actor: vault.userActor('desktop') })).toThrow('superseded');
    });

    it('cannot be accepted for a memory that was archived since the list was shown', () => {
      const uid = saveUsed('Use Postgres', 10);
      const [{ proposalUid }] = vault.suggestPromotions();
      vault.archiveMemory(uid);

      expect(() => vault.decideProjectProposal({ proposalUid, decision: 'accept', actor: vault.userActor('desktop') })).toThrow('superseded');
      expect(read(uid)).toMatchObject({ status: 'archived', promoted: false });
    });
  });

  describe('deciding', () => {
    it('promotes on accept and leaves the open loop open', () => {
      const uid = saveUsed('Use Postgres', 10, { nextSteps: ['Migrate the old tables'], openLoop: true });
      const [{ proposalUid }] = vault.suggestPromotions();

      expect(vault.decideProjectProposal({ proposalUid, decision: 'accept', actor: vault.userActor('desktop') })).toMatchObject({ applied: true });

      expect(read(uid)).toMatchObject({ promoted: true, status: 'active' });
      expect(vault.countOpenLoops({ project: 'Shop' }).total).toBe(1);
    });

    it('changes nothing on reject', () => {
      const uid = saveUsed('Use Postgres', 10);
      const [{ proposalUid }] = vault.suggestPromotions();

      vault.decideProjectProposal({ proposalUid, decision: 'reject', actor: vault.userActor('desktop') });

      expect(read(uid)).toMatchObject({ promoted: false, status: 'active' });
    });
  });

  describe('asking only once', () => {
    it('does not return after a rejection', () => {
      saveUsed('Use Postgres', 10);
      const [{ proposalUid }] = vault.suggestPromotions();
      vault.decideProjectProposal({ proposalUid, decision: 'reject', actor: vault.userActor('desktop') });

      expect(vault.suggestPromotions()).toEqual([]);
    });

    it('does not return after an accepted memory is demoted', () => {
      const uid = saveUsed('Use Postgres', 10);
      const [{ proposalUid }] = vault.suggestPromotions();
      vault.decideProjectProposal({ proposalUid, decision: 'accept', actor: vault.userActor('desktop') });
      vault.updateMemory(uid, { promoted: false });

      expect(vault.suggestPromotions()).toEqual([]);
    });

    it('does not suggest a memory that was promoted and demoted by hand', () => {
      const uid = saveUsed('Use Postgres', 10);
      vault.promoteMemory(uid);
      vault.updateMemory(uid, { promoted: false });

      expect(vault.suggestPromotions()).toEqual([]);
    });

    it('may return after a restore, because nobody decided about it', () => {
      const uid = saveUsed('Use Postgres', 10);
      vault.suggestPromotions();
      vault.archiveMemory(uid);
      expect(waiting()).toEqual([]);
      vault.updateMemory(uid, { status: 'active' });

      expect(vault.suggestPromotions()).toHaveLength(1);
    });

    it('returns the waiting suggestion when the same one is created again', () => {
      const uid = saveUsed('Use Postgres', 10);
      const [first] = vault.suggestPromotions();

      const again = vault.createProjectProposal({
        project: 'Shop',
        payload: { type: 'promotion', itemUid: uid, title: 'Use Postgres', useCount: 11, referenceCount: 0 },
        createdBy: 'system',
      });

      expect(again.proposalUid).toBe(first.proposalUid);
      expect(waiting()).toHaveLength(1);
    });
  });
});
