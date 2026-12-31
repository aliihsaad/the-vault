// ============================================================================
// Vault — Promotion Service Tests
// Promoting marks what matters. It never decides whether work is still open.
// ============================================================================

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Vault } from '../vault.js';
import { setEnrichmentClient } from './enrichment.service.js';
import type { CompletionParams, EnrichmentClient } from './openrouter-client.js';
import type { MemoryItem, SaveMemoryInput } from '../types/index.js';

describe('promotion', () => {
  let root: string;
  let vault: Vault;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vault-promotion-'));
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

  function save(input: Partial<SaveMemoryInput> = {}): MemoryItem {
    return vault.saveMemory({
      title: 'Login fix',
      project: 'Shop',
      memoryType: 'handoff',
      subject: 'login',
      summary: 'Finish the login fix.',
      ...input,
    }).item;
  }

  function saveLoop(input: Partial<SaveMemoryInput> = {}): MemoryItem {
    return save({ nextSteps: ['Deploy the fix'], ...input });
  }

  function read(itemUid: string): MemoryItem {
    return vault.findMemory({ limit: 100 }).find((item) => item.itemUid === itemUid)!;
  }

  function openLoopUids(): string[] {
    return vault.listOpenLoops({ project: 'Shop' }).items.map((item) => item.itemUid);
  }

  describe('open work', () => {
    it('keeps a promoted loop in every list of open loops', async () => {
      const loop = saveLoop();
      const promoted = vault.promoteMemory(loop.itemUid);

      expect(promoted).toMatchObject({ promoted: true, status: 'active' });
      expect(openLoopUids()).toEqual([loop.itemUid]);
      expect(vault.countOpenLoops({ project: 'Shop' }).total).toBe(1);
      expect(vault.getOpenLoops('Shop').map((item) => item.itemUid)).toEqual([loop.itemUid]);
      const pack = await vault.recallContext({ project: 'Shop' });
      expect(pack.openLoops.map((item) => item.itemUid)).toEqual([loop.itemUid]);
    });

    it('lets a promoted loop be closed alone and in a batch, and keeps it promoted', () => {
      const alone = saveLoop();
      const inBatch = saveLoop({ title: 'Payment fix' });
      vault.promoteMemory(alone.itemUid);
      vault.promoteMemory(inBatch.itemUid);

      vault.resolveLoop({ itemUid: alone.itemUid, outcome: 'fixed' });
      const batch = vault.resolveLoopBatch({ items: [{ itemUid: inBatch.itemUid, outcome: 'fixed' }] });

      expect(batch).toMatchObject({ resolved: [inBatch.itemUid], failed: [] });
      expect(openLoopUids()).toEqual([]);
      for (const { itemUid } of [alone, inBatch]) {
        expect(read(itemUid)).toMatchObject({ status: 'resolved', outcome: 'fixed', promoted: true });
      }
    });

    it('leaves closed and draft memories as they are', () => {
      const closed = saveLoop();
      const draft = save({ status: 'draft' });
      vault.resolveLoop({ itemUid: closed.itemUid, outcome: 'fixed' });

      expect(vault.promoteMemory(closed.itemUid)).toMatchObject({ status: 'resolved', outcome: 'fixed', promoted: true });
      expect(vault.promoteMemory(draft.itemUid)).toMatchObject({ status: 'draft', promoted: true });
    });

    it('writes the flag and the kept status to the Markdown file', () => {
      const loop = saveLoop();
      vault.promoteMemory(loop.itemUid);

      const file = readFileSync(loop.vaultPath!, 'utf-8');
      expect(file).toContain('status: active');
      expect(file).toContain('promoted: true');
    });

    it('returns null for a memory that does not exist', () => {
      expect(vault.promoteMemory('vm_missing')).toBeNull();
    });
  });

  describe('rescuing', () => {
    it.each(['stale', 'archived', 'pending_delete'] as const)('makes a %s memory active again', (status) => {
      const item = save();
      vault.updateMemory(item.itemUid, { status });

      expect(vault.promoteMemory(item.itemUid)).toMatchObject({ status: 'active', promoted: true });
    });

    it('brings a closed loop back as closed, not as open work', () => {
      const loop = saveLoop();
      vault.resolveLoop({ itemUid: loop.itemUid, outcome: 'fixed' });
      vault.archiveMemory(loop.itemUid);

      expect(vault.promoteMemory(loop.itemUid)).toMatchObject({ status: 'resolved', outcome: 'fixed' });
      expect(openLoopUids()).toEqual([]);
    });
  });

  describe('reopening', () => {
    it('clears the old outcome', () => {
      const loop = saveLoop();
      vault.resolveLoop({ itemUid: loop.itemUid, outcome: 'fixed' });

      expect(vault.updateMemory(loop.itemUid, { status: 'active' })).toMatchObject({ status: 'active', outcome: null });
      expect(openLoopUids()).toEqual([loop.itemUid]);
    });

    it('keeps the outcome when a closed loop is edited or archived', () => {
      const loop = saveLoop();
      vault.resolveLoop({ itemUid: loop.itemUid, outcome: 'fixed' });

      expect(vault.updateMemory(loop.itemUid, { title: 'Login fix, done' })?.outcome).toBe('fixed');
      expect(vault.updateMemory(loop.itemUid, { status: 'resolved' })?.outcome).toBe('fixed');
      expect(vault.archiveMemory(loop.itemUid)?.outcome).toBe('fixed');
    });
  });

  describe('status "promoted" as shorthand for the flag', () => {
    it('saves an active, promoted memory', () => {
      const loop = saveLoop({ status: 'promoted' });

      expect(loop).toMatchObject({ status: 'active', promoted: true });
      expect(read(loop.itemUid)).toMatchObject({ status: 'active', promoted: true });
      expect(openLoopUids()).toEqual([loop.itemUid]);
    });

    it('promotes on update and leaves the status alone', () => {
      const draft = save({ status: 'draft' });

      expect(vault.updateMemory(draft.itemUid, { status: 'promoted' })).toMatchObject({ status: 'draft', promoted: true });
    });

    it('finds promoted memories whatever their status', () => {
      const loop = saveLoop();
      const closed = saveLoop({ title: 'Closed' });
      save({ title: 'Not promoted' });
      vault.promoteMemory(loop.itemUid);
      vault.promoteMemory(closed.itemUid);
      vault.resolveLoop({ itemUid: closed.itemUid, outcome: 'fixed' });

      const found = vault.findMemory({ status: 'promoted' }).map((item) => item.itemUid);
      expect(found.sort()).toEqual([loop.itemUid, closed.itemUid].sort());
    });

    it('gives way to an explicit flag', () => {
      const item = save();

      expect(vault.updateMemory(item.itemUid, { status: 'promoted', promoted: false }))
        .toMatchObject({ status: 'active', promoted: false });
    });
  });

  describe('the promoted field on update', () => {
    it('promotes with the same rules as promoteMemory', () => {
      const item = save();
      vault.updateMemory(item.itemUid, { status: 'stale' });

      expect(vault.updateMemory(item.itemUid, { promoted: true })).toMatchObject({ status: 'active', promoted: true });
    });

    it('respects a status given at the same time', () => {
      const item = save();

      expect(vault.updateMemory(item.itemUid, { promoted: true, status: 'archived' }))
        .toMatchObject({ status: 'archived', promoted: true });
    });

    it('demotes without touching the status, and logs it once', () => {
      const loop = saveLoop();
      vault.promoteMemory(loop.itemUid);

      expect(vault.updateMemory(loop.itemUid, { promoted: false })).toMatchObject({ status: 'active', promoted: false });
      vault.updateMemory(loop.itemUid, { promoted: false });

      expect(vault.getRecentLogs(50, { actionType: 'demote' })).toEqual([
        expect.objectContaining({ targetItemId: loop.itemUid, message: 'Demoted: Login fix' }),
      ]);
    });
  });

  describe('merging', () => {
    it('promotes the kept memory and leaves its loop open', () => {
      const keep = saveLoop();
      const merge = save({ title: 'Login notes' });
      vault.promoteMemory(merge.itemUid);

      vault.mergeMemoryItems(keep.itemUid, merge.itemUid);

      expect(read(keep.itemUid)).toMatchObject({ status: 'active', promoted: true });
      expect(openLoopUids()).toEqual([keep.itemUid]);
    });

    it('keeps a closed memory closed', () => {
      const keep = saveLoop();
      const merge = save({ title: 'Login notes' });
      vault.resolveLoop({ itemUid: keep.itemUid, outcome: 'fixed' });
      vault.promoteMemory(merge.itemUid);

      vault.mergeMemoryItems(keep.itemUid, merge.itemUid);

      expect(read(keep.itemUid)).toMatchObject({ status: 'resolved', outcome: 'fixed', promoted: true });
    });
  });

  it('never promotes at save time, even when the AI answers yes to everything', async () => {
    const prompts: CompletionParams[] = [];
    setEnrichmentClient({
      isAvailable: () => true,
      complete: async (params) => {
        prompts.push(params);
        return { text: 'yes', model: 'mock', finishReason: 'stop', usage: { promptTokens: 0, completionTokens: 0 } };
      },
    } as EnrichmentClient);

    const item = save({
      memoryType: 'decision',
      summary: 'We chose Postgres over MySQL for every service, because of its JSON support and extensions.',
    });
    await settle();

    expect(prompts.length).toBeGreaterThan(0);
    expect(prompts.filter((prompt) => /promot/i.test(prompt.systemPrompt))).toEqual([]);
    expect(read(item.itemUid)).toMatchObject({ status: 'active', promoted: false });
  });
});
