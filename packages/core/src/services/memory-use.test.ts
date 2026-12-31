// ============================================================================
// Vault — Memory Use Tests
// A memory is used when someone opens it or when it matches a question.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import { setEnrichmentClient } from './enrichment.service.js';
import { rankCandidates } from './ranking.service.js';
import type { EnrichmentClient } from './openrouter-client.js';
import type { MemoryItem, SaveMemoryInput } from '../types/index.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('counting use', () => {
  let root: string;
  let vault: Vault;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vault-use-'));
    vault = new Vault(root);
    vault.initialize();
  });

  afterEach(async () => {
    setEnrichmentClient(null);
    await settle();
    vault.reset();
    rmSync(root, { recursive: true, force: true });
  });

  /** Lets the work a save starts in the background finish first. */
  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }

  function save(input: Partial<SaveMemoryInput> = {}): string {
    return vault.saveMemory({
      title: 'Login redirect loop',
      project: 'Shop',
      memoryType: 'summary',
      subject: 'login redirect',
      summary: 'The session cookie was dropped after sign-in.',
      ...input,
    }).item.itemUid;
  }

  function read(itemUid: string): MemoryItem {
    return vault.findMemory({ limit: 100 }).find((item) => item.itemUid === itemUid)!;
  }

  function set(itemUid: string, column: string, value: unknown): void {
    getRawDatabase()!.prepare(`UPDATE memory_items SET ${column} = ? WHERE item_uid = ?`).run(value, itemUid);
  }

  describe('recall', () => {
    it('counts nothing when nothing matched, however often it is asked', async () => {
      const uids = ['Login redirect loop', 'Checkout redesign', 'Database backups'].map((title) => save({ title }));

      for (let round = 0; round < 12; round += 1) {
        const pack = await vault.recallContext({ project: 'Shop', queryText: 'zzqx wvvk' });
        expect(pack.topMatches).toHaveLength(3);
      }

      for (const uid of uids) {
        expect(read(uid)).toMatchObject({ useCount: 0, accessCount: 0, lastAccessedAt: null });
      }
    });

    it('counts a memory that matches the question, once per recall', async () => {
      const match = save();
      const other = save({ title: 'Checkout redesign', subject: 'checkout', summary: 'New layout.' });

      await vault.recallContext({ project: 'Shop', queryText: 'login redirect' });
      expect(read(match).useCount).toBe(1);
      await vault.recallContext({ project: 'Shop', queryText: 'login redirect' });

      expect(read(match).useCount).toBe(2);
      expect(read(match).lastAccessedAt).not.toBeNull();
      expect(read(other)).toMatchObject({ useCount: 0, lastAccessedAt: null });
    });

    it('does not count a weak hit such as one shared tag', async () => {
      const uid = save({ tags: ['backend'] });

      const pack = await vault.recallContext({ project: 'Shop', tags: ['backend'] });

      expect(pack.topMatches[0]?.signals.tagOverlap).toBeGreaterThan(0);
      expect(read(uid).useCount).toBe(0);
    });

    it('does not count a recall without a question', async () => {
      const uid = save();

      await vault.recallContext({ project: 'Shop' });

      expect(read(uid)).toMatchObject({ useCount: 0, lastAccessedAt: null });
    });

    it('does not count memories that only came along through a link', async () => {
      const linked = save({ title: 'Checkout redesign', subject: 'checkout', summary: 'New layout.' });
      const match = save({ relatedItemIds: [linked] });

      const pack = await vault.recallContext({ project: 'Shop', queryText: 'login redirect', limit: 1 });

      expect(pack.topMatches.map((item) => item.item.itemUid)).toEqual([match, linked]);
      expect(read(match).useCount).toBe(1);
      expect(read(linked).useCount).toBe(0);
    });

    it('counts a match that is shown from another project', async () => {
      const elsewhere = save({ project: 'Blog' });
      save({ title: 'Checkout redesign', subject: 'checkout', summary: 'New layout.' });

      const pack = await vault.recallContext({ project: 'Shop', queryText: 'login redirect' });

      expect(pack.crossProject?.map((match) => match.item.itemUid)).toEqual([elsewhere]);
      expect(read(elsewhere).useCount).toBe(1);
    });

    it('is not fooled by the score an AI gives', async () => {
      const uids = ['Login redirect loop', 'Checkout redesign', 'Database backups'].map((title) => save({ title }));
      setEnrichmentClient({
        isAvailable: () => true,
        complete: async () => ({
          text: '[{"idx":0,"score":100},{"idx":1,"score":100},{"idx":2,"score":100}]',
          model: 'mock',
          finishReason: 'stop',
          usage: { promptTokens: 0, completionTokens: 0 },
        }),
      } as EnrichmentClient);

      const pack = await vault.recallContext({ project: 'Shop', queryText: 'zzqx wvvk' });

      expect(pack.topScore).toBeGreaterThan(90);
      expect(uids.map((uid) => read(uid).useCount)).toEqual([0, 0, 0]);
    });
  });

  describe('opening', () => {
    it('counts a memory that is opened in full', () => {
      const uid = save();

      expect(vault.getMemoryDetail(uid)).toMatchObject({ useCount: 1, lastAccessedAt: expect.any(String) });
      expect(read(uid)).toMatchObject({ useCount: 1, lastAccessedAt: expect.any(String) });
    });

    it('does not count a load that nobody asked for', () => {
      const uid = save();

      expect(vault.getMemoryDetail(uid, { countUse: false })).toMatchObject({ useCount: 0, lastAccessedAt: null });
      expect(read(uid)).toMatchObject({ useCount: 0, lastAccessedAt: null });
    });
  });

  it('keeps the old access count as it was', async () => {
    const uid = save();
    set(uid, 'access_count', 7);

    await vault.recallContext({ project: 'Shop', queryText: 'login redirect' });
    vault.getMemoryDetail(uid);

    expect(read(uid)).toMatchObject({ accessCount: 7, useCount: 2 });
  });

  it('ranks by old and new use together', () => {
    const uid = save();
    set(uid, 'access_count', 3);
    set(uid, 'use_count', 3);

    expect(rankCandidates([read(uid)], { project: 'Shop' })[0].signals.highAccess).toBeGreaterThan(0);
  });

  describe('protection from archiving', () => {
    const ONE_MONTH = { activeToStaleDays: 30, staleToArchivedDays: 30, archivedToPendingDeleteDays: 60 };

    function saveOld(title: string, input: Partial<SaveMemoryInput> = {}): string {
      const uid = save({ title, ...input });
      const longAgo = new Date(Date.now() - 90 * DAY_MS).toISOString();
      set(uid, 'created_at', longAgo);
      set(uid, 'updated_at', longAgo);
      return uid;
    }

    it('adds old and new use together', () => {
      const used = saveOld('Used');
      const unused = saveOld('Unused');
      set(used, 'access_count', 2);
      set(used, 'use_count', 1);

      expect(vault.executeStaleArchival(ONE_MONTH).staledItemUids).toEqual([unused]);
    });

    it('keeps memories that three others refer to, at every stage', () => {
      const active = saveOld('Active base');
      const stale = saveOld('Stale base');
      const archived = saveOld('Archived base');
      const lonely = saveOld('Two references');
      set(stale, 'status', 'stale');
      set(archived, 'status', 'archived');
      for (const title of ['One', 'Two']) {
        save({ title, relatedItemIds: [active, stale, archived, lonely] });
      }
      save({ title: 'Three', relatedItemIds: [active, stale, archived] });

      expect(vault.executeStaleArchival(ONE_MONTH)).toMatchObject({
        staledItemUids: [lonely],
        archivedItemUids: [],
        pendingDeleteItemUids: [],
      });
    });
  });

  it('adds the counter to a vault made by an older version', () => {
    const uid = save();
    set(uid, 'access_count', 4);
    getRawDatabase()!.exec('ALTER TABLE memory_items DROP COLUMN use_count');
    vault.close();

    vault.initialize();

    expect(read(uid)).toMatchObject({ accessCount: 4, useCount: 0 });
  });
});
