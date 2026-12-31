// ============================================================================
// Vault — Open Loop Reader Tests
// Every reader must agree on what is open, for every kind of loop.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import type { ActorContext, CreateOpenLoopInput, Project, SaveMemoryInput } from '../types/index.js';
import { Vault } from '../vault.js';
import { openLoopReason } from './open-loop-reader.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const TOMORROW = new Date(Date.now() + DAY_MS).toISOString();
const YESTERDAY = new Date(Date.now() - DAY_MS).toISOString();

let root: string;
let vault: Vault;
let actor: ActorContext;
let shop: Project;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-open-loop-reader-'));
  vault = new Vault(root);
  vault.initialize();
  actor = vault.getOpenLoopInstallationDefaults().actor;
  shop = vault.createProject({
    name: 'Shop',
    projectType: 'work_project',
    description: 'Online shop.',
    canonicalRoot: root,
  });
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

function setColumns(itemUid: string, columns: Record<string, unknown>): void {
  const names = Object.keys(columns);
  getRawDatabase()!
    .prepare(`UPDATE memory_items SET ${names.map((name) => `${name} = ?`).join(', ')} WHERE item_uid = ?`)
    .run(...names.map((name) => columns[name]), itemUid);
}

function createDedicated(key: string, overrides: Partial<CreateOpenLoopInput> = {}) {
  return vault.createOpenLoop({
    projectUid: shop.projectUid!,
    title: `Dedicated ${key}`,
    commitment: 'Deliver a verified checkout.',
    deferredReason: 'Needs a later check.',
    ownerKind: 'user',
    ownerReference: actor.actorUid,
    immediateNextAction: 'Run the checkout test.',
    triggerKind: 'checkpoint',
    triggerValue: 'next session',
    currentEvidenceSummary: 'Not checked yet.',
    closureCriteria: 'The checkout test passes.',
    priority: 'high',
    dedupeKey: key,
    sourceContext: { source: 'test' },
    creatingActor: actor,
    idempotencyKey: `create-${key}`,
    ...overrides,
  }).loop;
}

function snoozeDedicated(loopUid: string, version: number, snoozedUntil: string): void {
  const requested = vault.requestLoopSnooze({
    loopUid,
    snoozedUntil,
    reason: 'Waiting.',
    requester: actor,
    expectedVersion: version,
    idempotencyKey: `snooze-${loopUid}`,
  });
  vault.decideLoopSnooze({
    requestUid: requested.request.requestUid,
    loopUid,
    decision: 'approved',
    reason: 'Fine.',
    approver: actor,
    expectedVersion: requested.loop.version,
    idempotencyKey: `approve-${loopUid}`,
  });
}

/** What each reader shows as open, as sorted IDs. */
async function shownByEveryReader(project?: string): Promise<Record<string, string[]>> {
  const listed = vault.listOpenLoops({ project, limit: 1000 });
  const pack = await vault.recallContext({ project, queryText: 'checkout' });
  expect(vault.countOpenLoops({ project }).total).toBe(listed.total);
  expect(pack.openLoopTotal).toBe(listed.total);
  expect(pack.snoozedLoops).toBe(listed.snoozed);
  return {
    list: listed.items.map((item) => item.itemUid).sort(),
    ranked: vault.getOpenLoops(project).map((loop) => loop.itemUid).sort(),
  };
}

describe('one definition of an open loop', () => {
  it('gives every reader the same open loops, whatever their kind', async () => {
    const active = save('Active steps', { nextSteps: ['Ship it'] });
    const stale = save('Stale steps', { nextSteps: ['Still promised'] });
    setColumns(stale, { status: 'stale' });
    const debugging = save('Active debugging', { routineType: 'debugging' });
    const staleDebugging = save('Old debugging', { routineType: 'debugging' });
    setColumns(staleDebugging, { status: 'stale' });
    const snoozed = save('Snoozed steps', { nextSteps: ['Later'] });
    setColumns(snoozed, { snoozed_until: TOMORROW });
    const woken = save('Snooze is over', { nextSteps: ['Now'] });
    setColumns(woken, { snoozed_until: YESTERDAY });
    const closed = save('Closed steps', { nextSteps: ['Done'] });
    vault.resolveLoop({ itemUid: closed, outcome: 'fixed' });
    const archived = save('Archived steps', { nextSteps: ['Gone'] });
    vault.archiveMemory(archived);
    save('Nothing to do');
    const dedicated = createDedicated('open');
    const dedicatedSnoozed = createDedicated('snoozed');
    snoozeDedicated(dedicatedSnoozed.loopUid, dedicatedSnoozed.version, TOMORROW);

    const expected = [active, stale, debugging, woken, dedicated.loopUid].sort();
    for (const project of ['Shop', undefined]) {
      const shown = await shownByEveryReader(project);
      expect(shown.list).toEqual(expected);
      expect(shown.ranked).toEqual(expected);
    }
    expect(vault.listOpenLoops({ project: 'Shop' }).snoozed).toBe(2);
    expect(vault.listOpenLoops({ project: 'Shop', includeSnoozed: true }).total).toBe(expected.length + 2);
    expect(vault.countOpenLoops({ project: 'Shop' })).toMatchObject({
      total: expected.length,
      snoozed: 2,
      byKind: { memory: 4, dedicated: 1 },
    });
    expect(vault.countOpenLoops({ project: 'Shop', includeSnoozed: true }).total).toBe(expected.length + 2);
  });

  it('says why each loop is open and what it needs next', () => {
    const steps = save('Steps', { nextSteps: ['Ship it'], routineType: 'debugging' });
    const debugging = save('Debugging', { routineType: 'debugging' });
    const dedicated = createDedicated('described');

    const items = new Map(vault.listOpenLoops({ project: 'Shop' }).items.map((item) => [item.itemUid, item]));
    expect(items.get(steps)).toMatchObject({ kind: 'memory', reason: 'next_steps', state: 'active', version: null });
    expect(items.get(debugging)).toMatchObject({ kind: 'memory', reason: 'debugging', nextSteps: [] });
    expect(items.get(dedicated.loopUid)).toMatchObject({
      kind: 'dedicated',
      reason: 'commitment',
      state: 'open',
      version: 1,
      memoryType: null,
      title: 'Dedicated described',
      subject: 'Deliver a verified checkout.',
      nextSteps: ['Run the checkout test.'],
      priority: 'high',
    });
    expect(vault.getOpenLoops('Shop').find((loop) => loop.kind === 'dedicated')).toMatchObject({
      itemUid: dedicated.loopUid,
      summary: 'Deliver a verified checkout.',
      memoryType: null,
      routineType: null,
    });
  });

  it('keeps dedicated loops out once they are resolved, and back in once their snooze is over', () => {
    const resolved = createDedicated('resolved');
    getRawDatabase()!
      .prepare("UPDATE open_loops SET state = 'resolved', terminal_outcome = 'obsolete' WHERE loop_uid = ?")
      .run(resolved.loopUid);
    const woken = createDedicated('woken');
    snoozeDedicated(woken.loopUid, woken.version, TOMORROW);
    getRawDatabase()!.prepare('UPDATE open_loops SET snoozed_until = ? WHERE loop_uid = ?').run(YESTERDAY, woken.loopUid);
    const waiting = createDedicated('waiting');
    getRawDatabase()!
      .prepare("UPDATE open_loops SET state = 'snoozed', dependency_trigger = 'supplier replies' WHERE loop_uid = ?")
      .run(waiting.loopUid);

    const result = vault.listOpenLoops({ project: 'Shop' });
    expect(result.items.map((item) => item.itemUid)).toEqual([woken.loopUid]);
    expect(result.snoozed).toBe(1);
  });

  it('compares a stored snooze as a moment, and shows a loop whose snooze is unreadable', () => {
    const over = save('Other time zone', { nextSteps: ['Now'] });
    // 13 hours ago, written so that it looks later than now when compared as text.
    const local = new Date(Date.now() + DAY_MS / 24).toISOString().replace('Z', '+14:00');
    setColumns(over, { snoozed_until: local });
    const unreadable = save('Broken snooze', { nextSteps: ['Now'] });
    setColumns(unreadable, { snoozed_until: 'zzz next week' });

    expect(vault.listOpenLoops({ project: 'Shop' }).items.map((item) => item.itemUid).sort())
      .toEqual([over, unreadable].sort());
    expect(vault.getOpenLoops('Shop')).toHaveLength(2);
  });

  it('counts no debugging notes in a brain, but would never hide next steps left in one', () => {
    vault.createProject({ name: 'claude-code-brain', projectType: 'brain_context', memoryPurpose: 'Lessons.' });
    save('Tool quirk', { project: 'claude-code-brain', memoryType: 'reference', routineType: 'debugging' });
    expect(vault.listOpenLoops({ project: 'claude-code-brain' }).total).toBe(0);
    expect(vault.getOpenLoops()).toEqual([]);

    const leftOver = { status: 'active', nextSteps: ['Left over'], routineType: null };
    expect(openLoopReason(leftOver, 'brain_context')).toBe('next_steps');
  });

  it('filters, groups and pages over both kinds', () => {
    const tagged = save('Tagged', { nextSteps: ['A'], tags: ['release'], priority: 'high' });
    const plain = save('Plain', { nextSteps: ['B'] });
    const elsewhere = save('Elsewhere', { nextSteps: ['C'], project: 'Blog' });
    const dedicated = createDedicated('paged');

    expect(vault.listOpenLoops({ tags: ['Release'] }).items.map((item) => item.itemUid)).toEqual([tagged]);
    expect(vault.listOpenLoops({ priority: 'high' }).items.map((item) => item.itemUid).sort())
      .toEqual([tagged, dedicated.loopUid].sort());
    expect(vault.countOpenLoops({ byProject: true }).byProject).toEqual({ Blog: 1, Shop: 3 });

    const seen: string[] = [];
    for (let offset = 0; ; offset += 1) {
      const page = vault.listOpenLoops({ limit: 1, offset });
      seen.push(...page.items.map((item) => item.itemUid));
      if (!page.hasMore) break;
    }
    expect(seen.sort()).toEqual([tagged, plain, elsewhere, dedicated.loopUid].sort());
  });
});

describe('what else relies on the definition', () => {
  it('lets the clean-up age everything except open loops', () => {
    const longAgo = new Date(Date.now() - 90 * DAY_MS).toISOString();
    const old = { created_at: longAgo, updated_at: longAgo, last_accessed_at: null };
    const steps = save('Old steps', { nextSteps: ['Still promised'] });
    const staleSteps = save('Old stale steps', { nextSteps: ['Still promised'] });
    const debugging = save('Old debugging', { routineType: 'debugging' });
    const snoozed = save('Old snoozed', { nextSteps: ['Later'] });
    const finished = save('Old session');
    const closed = save('Old closed', { nextSteps: ['Done'] });
    for (const itemUid of [steps, staleSteps, debugging, snoozed, finished, closed]) setColumns(itemUid, old);
    setColumns(staleSteps, { status: 'stale' });
    setColumns(snoozed, { snoozed_until: TOMORROW });
    setColumns(closed, { status: 'resolved' });

    const result = vault.executeStaleArchival(30);
    expect(result.staledItemUids).toEqual([finished]);
    expect(result.archivedItemUids).toEqual([]);
    expect(vault.countOpenLoops({ project: 'Shop', includeSnoozed: true }).total).toBe(4);
  });

  it('lets a brain be classified once its next steps are closed, and keeps them closed', () => {
    const itemUid = save('Early note', { project: 'old-brain', nextSteps: ['Check it'] });
    const classify = (idempotencyKey: string) => vault.classifyProject({
      project: 'old-brain',
      targetType: 'brain_context',
      config: { memoryPurpose: 'Lessons.' },
      actor,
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

  it('keeps the shadow telemetry counting memory loops on one side and dedicated ones on the other', () => {
    save('Steps', { nextSteps: ['Ship it'] });
    save('Debugging', { routineType: 'debugging' });
    createDedicated('telemetry');
    createDedicated('telemetry-two');
    expect(vault.getOpenLoopShadowTelemetry('Shop')).toMatchObject({
      legacyCount: 1,
      dedicatedCount: 2,
      divergence: 1,
    });
  });
});
