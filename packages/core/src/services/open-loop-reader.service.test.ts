// ============================================================================
// Vault — Open Loop Reader Tests
// A loop is what someone marked as one. Every reader must agree on what is open.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import type { ListOpenLoopsInput, SaveMemoryInput } from '../types/index.js';
import { Vault } from '../vault.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const inDays = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString();
const TOMORROW = inDays(1);
const YESTERDAY = inDays(-1);

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-open-loop-reader-'));
  vault = new Vault(root);
  vault.initialize();
  vault.createProject({ name: 'Shop', projectType: 'work_project', description: 'Online shop.', canonicalRoot: root });
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

function save(title: string, overrides: Partial<SaveMemoryInput> = {}): string {
  return vault.saveMemory({
    title,
    project: 'Shop',
    memoryType: 'session',
    subject: title,
    summary: `${title} summary`,
    ...overrides,
  }).item.itemUid;
}

function saveLoop(title: string, overrides: Partial<SaveMemoryInput> = {}): string {
  return save(title, { nextSteps: ['Ship it'], openLoop: true, ...overrides });
}

function setColumns(itemUid: string, columns: Record<string, unknown>): void {
  const names = Object.keys(columns);
  getRawDatabase()!
    .prepare(`UPDATE memory_items SET ${names.map((name) => `${name} = ?`).join(', ')} WHERE item_uid = ?`)
    .run(...names.map((name) => columns[name]), itemUid);
}

const list = (input: ListOpenLoopsInput = {}) => vault.listOpenLoops({ project: 'Shop', ...input });
const listed = (input: ListOpenLoopsInput = {}) => list(input).items.map((item) => item.itemUid).sort();

/** What each reader shows as open, as sorted IDs. */
async function shownByEveryReader(project?: string): Promise<Record<string, string[]>> {
  const all = vault.listOpenLoops({ project, limit: 1000 });
  const pack = await vault.recallContext({ project, queryText: 'checkout' });
  expect(vault.countOpenLoops({ project })).toMatchObject({ total: all.total, snoozed: all.snoozed, quiet: all.quiet });
  expect(pack).toMatchObject({ openLoopTotal: all.total, snoozedLoops: all.snoozed, quietLoops: all.quiet });
  return {
    list: all.items.map((item) => item.itemUid).sort(),
    ranked: vault.getOpenLoops(project).map((loop) => loop.itemUid).sort(),
  };
}

describe('one definition of an open loop', () => {
  it('gives every reader the loops that were marked and are still open', async () => {
    const active = saveLoop('Active');
    const stale = saveLoop('Stale');
    setColumns(stale, { status: 'stale' });
    setColumns(saveLoop('Snoozed'), { snoozed_until: TOMORROW });
    const woken = saveLoop('Snooze is over');
    setColumns(woken, { snoozed_until: YESTERDAY });
    vault.resolveLoop({ itemUid: saveLoop('Closed'), outcome: 'fixed' });
    vault.archiveMemory(saveLoop('Archived'));

    const expected = [active, stale, woken].sort();
    for (const project of ['Shop', undefined]) {
      expect(await shownByEveryReader(project)).toEqual({ list: expected, ranked: expected });
    }
    expect(list().snoozed).toBe(1);
    expect(list({ includeSnoozed: true }).total).toBe(4);
  });

  it('leaves next steps and debugging notes that nobody marked as plain text', () => {
    const steps = save('Idea', { nextSteps: ['Maybe try another color'] });
    save('Strange timeout', { routineType: 'debugging' });
    expect(list().total).toBe(0);
    expect(vault.getMemoryDetail(steps)?.nextSteps).toEqual(['Maybe try another color']);
  });

  it('compares a stored snooze as a moment, and shows a loop whose snooze is unreadable', () => {
    const over = saveLoop('Other time zone');
    // An hour ago, written so that it looks later than now when compared as text.
    setColumns(over, { snoozed_until: new Date(Date.now() + 13 * DAY_MS / 24).toISOString().replace('Z', '+14:00') });
    const unreadable = saveLoop('Broken snooze');
    setColumns(unreadable, { snoozed_until: 'zzz next week' });
    expect(listed()).toEqual([over, unreadable].sort());
  });

  it('filters, groups and pages', () => {
    const tagged = saveLoop('Tagged', { tags: ['release'], priority: 'high' });
    const plain = saveLoop('Plain');
    const elsewhere = saveLoop('Elsewhere', { project: 'Blog' });

    expect(vault.listOpenLoops({ tags: ['Release'] }).items.map((item) => item.itemUid)).toEqual([tagged]);
    expect(vault.listOpenLoops({ priority: 'high' }).items.map((item) => item.itemUid)).toEqual([tagged]);
    expect(vault.countOpenLoops({ byProject: true }).byProject).toEqual({ Blog: 1, Shop: 2 });

    const seen: string[] = [];
    for (let offset = 0; ; offset += 1) {
      const page = vault.listOpenLoops({ limit: 1, offset });
      seen.push(...page.items.map((item) => item.itemUid));
      if (!page.hasMore) break;
    }
    expect(seen.sort()).toEqual([tagged, plain, elsewhere].sort());
  });
});

describe('loops that nobody touches', () => {
  it('leave the lists after 30 days, are counted, and can be shown', async () => {
    const quiet = saveLoop('Forgotten');
    setColumns(quiet, { updated_at: inDays(-31) });
    const recent = saveLoop('Recent');
    setColumns(recent, { updated_at: inDays(-29) });

    expect(await shownByEveryReader('Shop')).toEqual({ list: [recent], ranked: [recent] });
    expect(list()).toMatchObject({ total: 1, quiet: 1 });
    expect(listed({ includeQuiet: true })).toEqual([quiet, recent].sort());
    expect(vault.countOpenLoops({ project: 'Shop', includeQuiet: true }).total).toBe(2);
    expect(vault.getOpenLoops('Shop', { includeQuiet: true }).map((loop) => loop.itemUid).sort()).toEqual([quiet, recent].sort());
  });

  it('come back when they are opened, changed, or when their snooze ends', () => {
    const opened = saveLoop('Opened');
    setColumns(opened, { updated_at: inDays(-90), last_accessed_at: YESTERDAY });
    const woken = saveLoop('Woken');
    setColumns(woken, { updated_at: inDays(-90), snoozed_until: YESTERDAY });
    const changed = saveLoop('Changed');
    setColumns(changed, { updated_at: inDays(-90) });
    expect(listed()).toEqual([opened, woken].sort());

    vault.updateMemory(changed, { nextSteps: ['Ship it on Monday'] });
    expect(listed()).toEqual([opened, woken, changed].sort());
  });

  it('count as snoozed while they are, not as quiet', () => {
    setColumns(saveLoop('Long snooze'), { updated_at: inDays(-90), snoozed_until: TOMORROW });
    expect(list()).toMatchObject({ total: 0, snoozed: 1, quiet: 0 });
  });
});

describe('loops that look finished', () => {
  it('name the latest later memory that links to them or replaces them', () => {
    const linked = saveLoop('Checkout fails');
    const replaced = saveLoop('Old plan');
    const open = saveLoop('Untouched');
    setColumns(linked, { created_at: inDays(-5) });
    setColumns(replaced, { created_at: inDays(-5) });
    const first = save('Checkout looked at', { relatedItemIds: [linked] });
    setColumns(first, { created_at: inDays(-3) });
    const second = save('Checkout repaired', { relatedItemIds: [linked] });
    const plan = save('New plan', { supersedes: [replaced] });

    const byUid = new Map(list().items.map((item) => [item.itemUid, item.maybeFinishedBy]));
    expect(byUid.get(linked)).toMatchObject({ itemUid: second, title: 'Checkout repaired' });
    expect(byUid.get(replaced)).toMatchObject({ itemUid: plan });
    expect(byUid.get(open)).toBeNull();
    expect(listed({ maybeFinished: true })).toEqual([linked, replaced].sort());
    expect(vault.countOpenLoops({ project: 'Shop', maybeFinished: true }).total).toBe(2);
  });

  it('are not judged by an earlier memory, another project, or one that was thrown away', () => {
    const loop = saveLoop('Checkout fails');
    setColumns(loop, { created_at: inDays(-5) });
    setColumns(save('Earlier', { relatedItemIds: [loop] }), { created_at: inDays(-9) });
    save('Elsewhere', { project: 'Blog', relatedItemIds: [loop] });
    vault.archiveMemory(save('Thrown away', { relatedItemIds: [loop] }));
    setColumns(save('Damaged', { relatedItemIds: [loop] }), { related_item_ids_json: '["oops' });
    expect(list().items[0]!.maybeFinishedBy).toBeNull();
  });

  it('come last in what a session starts with', () => {
    const finished = saveLoop('Urgent but done', { priority: 'high' });
    setColumns(finished, { created_at: inDays(-20), updated_at: inDays(-20) });
    save('It is done', { relatedItemIds: [finished] });
    const open = saveLoop('Small but open', { priority: 'low' });
    expect(vault.getOpenLoops('Shop').map((loop) => loop.itemUid)).toEqual([open, finished]);
  });
});

describe('what else relies on the definition', () => {
  it('lets the clean-up age everything except open loops, quiet and snoozed ones too', () => {
    const longAgo = inDays(-90);
    const old = { created_at: longAgo, updated_at: longAgo, last_accessed_at: null };
    const loop = saveLoop('Old loop');
    const snoozed = saveLoop('Old snoozed');
    const unmarked = save('Old idea', { nextSteps: ['Maybe'] });
    const finished = save('Old session');
    for (const itemUid of [loop, snoozed, unmarked, finished]) setColumns(itemUid, old);
    setColumns(snoozed, { snoozed_until: TOMORROW });

    expect(vault.executeStaleArchival(30).staledItemUids!.sort()).toEqual([unmarked, finished].sort());
    expect(list({ includeSnoozed: true, includeQuiet: true }).total).toBe(2);
  });

  it('lets a brain be classified once its next steps are closed, and keeps them closed', () => {
    const itemUid = save('Early note', { project: 'old-brain', nextSteps: ['Check it'] });
    const classify = (idempotencyKey: string) => vault.classifyProject({
      project: 'old-brain',
      targetType: 'brain_context',
      config: { memoryPurpose: 'Lessons.' },
      actor: vault.userActor('desktop'),
      expectedVersion: 0,
      idempotencyKey,
    });

    for (const status of ['active', 'stale', 'draft']) {
      setColumns(itemUid, { status });
      expect(() => classify(`as-${status}`)).toThrow(/not allowed: BRAIN_CONTEXT_NEXT_STEPS_FORBIDDEN/);
    }
    setColumns(itemUid, { status: 'active' });
    vault.resolveLoop({ itemUid, outcome: 'fixed' });
    expect(classify('closed').project.projectType).toBe('brain_context');

    expect(() => setColumns(itemUid, { status: 'active' })).toThrow(/BRAIN_CONTEXT_NEXT_STEPS_FORBIDDEN/);
    setColumns(itemUid, { status: 'archived' });
    expect(vault.getMemoryDetail(itemUid)?.nextSteps).toEqual(['Check it']);
  });

  it('replaces the old database rule in a vault made by an earlier version', () => {
    getRawDatabase()!.exec(`
      CREATE TRIGGER trg_projects_brain_zero_next_steps BEFORE UPDATE OF project_type ON projects
      BEGIN SELECT RAISE(ABORT, 'OLD_RULE'); END;
      CREATE TRIGGER trg_memory_items_brain_next_steps_update BEFORE UPDATE OF project, next_steps_json ON memory_items
      BEGIN SELECT RAISE(ABORT, 'OLD_RULE'); END;
    `);
    vault.close();
    vault = new Vault(root);
    vault.initialize();

    const rules = getRawDatabase()!
      .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name LIKE '%next_steps%' ORDER BY name")
      .pluck().all();
    expect(rules).toEqual([
      'trg_memory_items_brain_next_steps_insert',
      'trg_memory_items_brain_open_next_steps_update',
      'trg_projects_brain_zero_open_next_steps',
    ]);
  });
});
