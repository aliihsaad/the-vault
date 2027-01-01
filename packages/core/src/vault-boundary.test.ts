// ============================================================================
// Vault — Boundary Tests
// What callers type for projects and dates is understood or refused, never
// quietly answered with nothing.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from './database/connection.js';
import type { SaveMemoryInput } from './types/index.js';
import { Vault } from './vault.js';

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-boundary-'));
  vault = new Vault(root);
  vault.initialize();
  vault.createProject({ name: 'Shop', projectType: 'work_project', description: 'Online shop.', canonicalRoot: root });
  vault.createProject({ name: 'Blog', projectType: 'work_project', description: 'Blog.', canonicalRoot: root });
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

function setCreatedAt(itemUid: string, createdAt: Date): void {
  getRawDatabase()!.prepare('UPDATE memory_items SET created_at = ? WHERE item_uid = ?')
    .run(createdAt.toISOString(), itemUid);
}

/** Every method that reads one project, with what it finds there. */
const READERS: Record<string, (project: string) => unknown> = {
  findMemory: (project) => vault.findMemory({ project }).length,
  getLatest: (project) => vault.getLatest(project).length,
  getOpenLoops: (project) => vault.getOpenLoops(project).length,
  listOpenLoops: (project) => vault.listOpenLoops({ project }).total,
  countOpenLoops: (project) => vault.countOpenLoops({ project }).total,
  findTasks: (project) => vault.findTasks({ project, createdBy: 'tester' }).length,
  listProjectProposals: (project) => vault.listProjectProposals({ project }).length,
  getProjectBriefing: (project) => vault.getProjectBriefing(project).recentSummaries.length,
  inventoryLegacyLoopCandidates: (project) => vault.inventoryLegacyLoopCandidates(project).total,
  getOpenLoopShadowTelemetry: (project) => vault.getOpenLoopShadowTelemetry(project).legacyCount,
};

describe('project names', () => {
  beforeEach(() => {
    const itemUid = save('Checkout', { nextSteps: ['Ship it'] });
    vault.createTask({ title: 'Check', taskType: 'summarize', prompt: 'Check it.', project: 'Shop', createdBy: 'tester' });
    vault.createProjectProposal({
      project: 'Shop',
      payload: { type: 'description', description: 'A shop.' },
      evidenceItemUids: [itemUid],
      rationale: 'It sells things.',
      createdBy: 'system',
    });
  });

  it.each(Object.keys(READERS))('%s finds a project in any casing and refuses an unknown one', (name) => {
    const read = READERS[name]!;
    expect(read('Shop')).toBe(1);
    expect(read('shop')).toBe(1);
    expect(() => read('Shpo')).toThrow('Project not found: "Shpo". Did you mean "Shop"?');
  });

  it('refuses unknown projects when it writes or suggests, too', () => {
    const itemUid = save('Another');
    expect(() => vault.suggestSavePath('Shpo', 'plan', 'Title')).toThrow(/Did you mean "Shop"/);
    expect(vault.suggestSavePath('shop', 'plan', 'Title')).toBe(vault.suggestSavePath('Shop', 'plan', 'Title'));
    expect(() => vault.requestClusterSummary({ itemUids: [itemUid], project: 'Shpo', createdBy: 'test' })).toThrow(/Did you mean "Shop"/);
    expect(() => vault.createTask({ createdBy: 'test', title: 'T', taskType: 'summarize', prompt: 'P', project: 'Shpo' }))
      .toThrow(/Did you mean "Shop"/);
    expect(() => vault.addProjectRelationship({ sourceProject: 'Shop', targetProject: 'Blgo', linkType: 'related_to', createdBy: 'user' }))
      .toThrow(/Did you mean "Blog"/);
    expect(vault.addProjectRelationship({ sourceProject: 'shop', targetProject: 'BLOG', linkType: 'related_to', createdBy: 'user' }))
      .toMatchObject({ sourceProject: 'Shop', targetProject: 'Blog' });
  });

  it('still recalls for a project that does not exist yet, and says so', async () => {
    const pack = await vault.recallContext({ project: 'Shpo', queryText: 'Checkout' });
    expect(pack).toMatchObject({ topMatches: [], openLoopTotal: 0, unknownProject: { name: 'Shpo', closest: ['Shop'] } });
    expect((await vault.recallContext({ project: 'SHOP' })).unknownProject).toBeUndefined();
    expect((await vault.recallContext({ queryText: 'Checkout' })).unknownProject).toBeUndefined();
  });
});

describe('date filters', () => {
  /** A local time on a local day, as people mean it. */
  const at = (day: number, hour: number) => new Date(2026, 5, day, hour, 30);

  beforeEach(() => {
    setCreatedAt(save('Early on the 10th', { nextSteps: ['A'] }), at(10, 0));
    setCreatedAt(save('Late on the 10th', { nextSteps: ['B'] }), at(10, 23));
    setCreatedAt(save('On the 11th', { nextSteps: ['C'] }), at(11, 12));
  });

  it('take a plain date as that whole local day', () => {
    const day = '2026-06-10';
    expect(vault.findMemory({ dateFrom: day, dateTo: day })).toHaveLength(2);
    expect(vault.listOpenLoops({ createdFrom: day, createdTo: day }).total).toBe(2);
    expect(vault.countOpenLoops({ createdFrom: day, createdTo: day }).total).toBe(2);
    expect(vault.countOpenLoops({ createdFrom: '2026-06-11' }).total).toBe(1);
  });

  it('take a timestamp in any time zone', () => {
    const noon = at(10, 12);
    const elsewhere = new Date(noon.getTime() + 5 * 60 * 60 * 1000).toISOString().replace('Z', '+05:00');
    expect(vault.findMemory({ dateTo: elsewhere }).map((item) => item.title)).toEqual(['Early on the 10th']);
  });

  it.each(['yesterday', '2026-02-31', '06/10/2026'])('refuse "%s"', (value) => {
    expect(() => vault.findMemory({ dateFrom: value })).toThrow(/YYYY-MM-DD/);
    expect(() => vault.listOpenLoops({ createdTo: value })).toThrow(/YYYY-MM-DD/);
    expect(() => vault.countOpenLoops({ createdFrom: value })).toThrow(/YYYY-MM-DD/);
  });
});

describe('project briefing', () => {
  it('shows a brain its canonical memories first, then the rest', () => {
    vault.createProject({ name: 'claude-code-brain', projectType: 'brain_context', memoryPurpose: 'Lessons.' });
    const brain = { project: 'claude-code-brain', memoryType: 'reference' } as const;
    const canonical = save('Operating rules', { ...brain, priority: 'canonical' });
    const notes = ['First', 'Second', 'Third'].map((title) => save(title, brain));
    [canonical, ...notes].forEach((itemUid, index) => setCreatedAt(itemUid, new Date(2026, 0, index + 1)));

    const briefing = vault.getProjectBriefing('claude-code-brain', [], 3);
    expect(briefing.keyKnowledge.map((item) => item.title)).toEqual(['Operating rules', 'Third', 'Second']);
    expect(briefing.totals.keyKnowledge).toBe(4);
  });

  it('shows a work project only what is promoted or canonical, of any type', () => {
    save('Ordinary note');
    save('House style', { memoryType: 'reference', priority: 'canonical' });
    vault.promoteMemory(save('Deploy steps', { memoryType: 'artifact' }));

    const briefing = vault.getProjectBriefing('Shop');
    expect(briefing.keyKnowledge.map((item) => item.title).sort()).toEqual(['Deploy steps', 'House style']);
    expect(briefing.totals).toMatchObject({ keyKnowledge: 2, recentSummaries: 1, promotedItems: 1, activePlans: 0 });
  });

  it('leaves out what is waiting for deletion, and says how much was cut', () => {
    const doomed = save('Doomed');
    vault.archiveMemory(doomed);
    vault.markMemoryPendingDelete(doomed);
    for (const title of ['A', 'B', 'C']) save(title);

    const briefing = vault.getProjectBriefing('Shop', [], 2);
    expect(briefing.recentSummaries).toHaveLength(2);
    expect(briefing.totals.recentSummaries).toBe(3);
    expect(vault.getProjectBriefing('Shop').proactiveContext.map((item) => item.itemUid)).not.toContain(doomed);
  });
});

it('says whether the project gate is on', () => {
  const shop = vault.getProject('Shop')!;
  expect(vault.getOpenLoopShadowTelemetry('Shop').gateEnforced).toBe(false);
  vault.transitionProjectLifecycle({
    project: shop.projectUid!,
    nextState: 'gate_active',
    reason: 'Finish what is open first.',
    evidence: [{ kind: 'read_back', reference: 'vault', description: 'Checked.' }],
    actor: vault.getOpenLoopInstallationDefaults().actor,
    expectedVersion: shop.version,
    idempotencyKey: 'gate-on',
  });
  expect(vault.getOpenLoopShadowTelemetry('Shop').gateEnforced).toBe(true);
});
