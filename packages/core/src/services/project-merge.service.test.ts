// ============================================================================
// Vault — Project Merge Tests
// A merge happens completely or not at all, and records never lose their file.
// ============================================================================

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import type { ActorContext, CreateOpenLoopInput, ProjectMergePlan, SaveMemoryInput } from '../types/index.js';
import { Vault } from '../vault.js';

let root: string;
let vault: Vault;
let user: ActorContext;
let keys = 0;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-merge-'));
  open();
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

function open(): void {
  vault = new Vault(root);
  vault.initialize();
  user = vault.userActor('codex');
}

/** A new start of Vault, which finishes the file work that was left. */
async function restart(): Promise<void> {
  vault.reset();
  open();
  await new Promise((resolve) => setTimeout(resolve, 120));
}

const key = () => `key-${(keys += 1)}`;

function work(name: string) {
  return vault.createProject({ name, projectType: 'work_project', description: `${name}.`, canonicalRoot: join(root, 'src', name) });
}

function brain(name: string) {
  return vault.createProject({ name, projectType: 'brain_context', memoryPurpose: 'Lessons.' });
}

function legacy(name: string): void {
  getRawDatabase()!.prepare(`
    INSERT INTO projects (name, version, classification_version, type_config_json, created_at, updated_at)
    VALUES (?, 0, 0, '{}', '2026-01-01', '2026-01-01')
  `).run(name);
}

function save(project: string, title = 'Zebra migration', overrides: Partial<SaveMemoryInput> = {}) {
  return vault.saveMemory({
    title, project, memoryType: 'decision', subject: title, summary: `${title} summary`, ...overrides,
  }).item;
}

function loop(project: string, overrides: Partial<CreateOpenLoopInput> = {}) {
  return vault.createOpenLoop({
    projectUid: vault.getProject(project)!.projectUid!,
    title: `Check ${project}`,
    commitment: 'Deliver it.',
    deferredReason: 'Later.',
    ownerKind: 'user',
    ownerReference: 'user',
    immediateNextAction: 'Look.',
    triggerKind: 'checkpoint',
    triggerValue: 'next session',
    currentEvidenceSummary: 'None.',
    closureCriteria: 'It works.',
    priority: 'high',
    dedupeKey: key(),
    sourceContext: { source: 'test' },
    creatingActor: vault.agentActor('codex'),
    idempotencyKey: key(),
    ...overrides,
  }).loop;
}

function setGate(project: string, nextState: 'gate_active' | 'shadow' = 'gate_active') {
  vault.transitionProjectLifecycle({
    project, nextState, reason: 'Test', actor: user,
    evidence: [{ kind: 'test', reference: 'suite', description: 'Passed.' }],
    expectedVersion: vault.getProject(project)!.version, idempotencyKey: key(),
  });
}

const merge = (sourceProject: string, targetProject: string, expected?: string) =>
  vault.mergeProject({ sourceProject, targetProject, actor: user, expected });

const detail = (itemUid: string) => vault.getMemoryDetail(itemUid, { countUse: false })!;

/** Every row a merge may touch, and every file, to compare before and after. */
function snapshot(): unknown {
  const tables = ['projects', 'memory_items', 'open_loops', 'project_events', 'gate_events', 'tasks',
    'project_relationships', 'project_proposals', 'graphify_project_state', 'settings', 'activity_logs'];
  return {
    rows: tables.map((table) => getRawDatabase()!.prepare(`SELECT * FROM ${table} ORDER BY id`).all()),
    files: listFiles(join(root, 'projects')).map((path) => [path, readFileSync(path, 'utf-8')]),
  };
}

function listFiles(folder: string): string[] {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true, recursive: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

/** Puts something in the way of a memory's file at the target, so that it can't move there. */
function blockFolder(slug: string, type = 'decisions'): () => void {
  const folder = join(root, 'projects', slug, type);
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(dirname(folder), { recursive: true });
  writeFileSync(folder, 'in the way');
  return () => rmSync(folder);
}

describe('what a merge is refused for', () => {
  function expectRefused(source: string, target: string, message: RegExp): void {
    const before = snapshot();
    expect(() => vault.previewProjectMerge(source, target)).toThrow(message);
    expect(() => merge(source, target)).toThrow(message);
    expect(snapshot()).toEqual(before);
  }

  it('an unknown project, with the closest name', () => {
    work('Shop');
    work('Storefront');
    save('Shop');

    expectRefused('Shop', 'Storefornt', /Storefront/);
    expectRefused('Shpo', 'Storefront', /Shop/);
  });

  it('the same project, whatever its casing', () => {
    work('Shop');
    expectRefused('Shop', 'shop', /itself/);
  });

  it('a project of another kind', () => {
    work('Shop');
    brain('codex-brain');

    expectRefused('Shop', 'codex-brain', /"Shop" is a work project and "codex-brain" is a brain/);
    expectRefused('codex-brain', 'Shop', /same kind/);
  });

  it('a target without a type', () => {
    work('Shop');
    legacy('Old');
    expectRefused('Shop', 'Old', /"Old" has no type yet.*vault_classify_project/);
  });

  it('open next steps that would end up in a brain', () => {
    brain('codex-brain');
    legacy('Old');
    save('Old', 'Unfinished', { nextSteps: ['Finish it'] });
    expectRefused('Old', 'codex-brain', /1 memory in "Old" has open next steps/);
  });

  it('waiting tasks that would end up in a brain', () => {
    brain('codex-brain');
    legacy('Old');
    vault.createTask({ createdBy: 'test', taskType: 'coding', title: 'Build', prompt: 'Build it.', project: 'Old' });
    expectRefused('Old', 'codex-brain', /1 task in "Old" is still waiting/);
  });

  it('the same open loop in both projects', () => {
    work('Shop');
    work('Storefront');
    loop('Shop', { dedupeKey: 'checkout', title: 'Verify the checkout' });
    loop('Storefront', { dedupeKey: 'checkout' });
    expectRefused('Shop', 'Storefront', /"Verify the checkout"/);
  });

  it('an agent that did not ask the user', () => {
    work('Shop');
    work('Storefront');
    const agent = vault.agentActor('codex');
    const before = snapshot();
    expect(() => vault.mergeProject({ sourceProject: 'Shop', targetProject: 'Storefront', actor: agent }))
      .toThrow(/Only the user can merge/);
    expect(snapshot()).toEqual(before);
  });

  it('anything that changed since the user was asked', () => {
    work('Shop');
    work('Storefront');
    save('Shop');
    const { fingerprint } = vault.previewProjectMerge('Shop', 'Storefront');
    save('Shop', 'Saved while the question was open');
    const before = snapshot();

    expect(() => merge('Shop', 'Storefront', fingerprint)).toThrow(/changed.*Nothing was merged/);
    expect(snapshot()).toEqual(before);
  });
});

describe('the preview', () => {
  it('says what moves and what is lost, and changes nothing', () => {
    work('Shop');
    work('Storefront');
    save('Shop');
    save('Shop', 'Second');
    loop('Shop');
    setGate('Shop');
    vault.createTask({ createdBy: 'test', taskType: 'coding', title: 'Build', prompt: 'x', project: 'Shop', workIntent: 'urgent_safety', actor: user });
    const before = snapshot();

    expect(vault.previewProjectMerge('shop', 'storefront')).toEqual({
      sourceProject: 'Shop',
      targetProject: 'Storefront',
      projectType: 'work_project',
      memories: 2,
      dedicatedLoops: 1,
      openDedicatedLoops: 1,
      tasks: 1,
      relationships: 0,
      losesGate: true,
      blocksTarget: false,
      becomesHeldBack: false,
      folders: { moved: [], dropped: [join(root, 'src', 'Shop')] },
      fingerprint: expect.any(String),
    } satisfies ProjectMergePlan);
    expect(snapshot()).toEqual(before);
  });

  it('has the same fingerprint until something changes', () => {
    work('Shop');
    work('Storefront');
    const first = vault.previewProjectMerge('Shop', 'Storefront').fingerprint;
    expect(vault.previewProjectMerge('Shop', 'Storefront').fingerprint).toBe(first);
    setGate('Storefront');
    expect(vault.previewProjectMerge('Shop', 'Storefront').fingerprint).not.toBe(first);
  });
});

describe('a merge', () => {
  it('moves everything, with files that name the new project', () => {
    work('Shop');
    work('Storefront');
    const memory = save('Shop', 'Zebra migration', { content: 'All the details.' });
    const dedicated = loop('Shop');
    const task = vault.createTask({ createdBy: 'test', taskType: 'coding', title: 'Build', prompt: 'x', project: 'Shop' });

    const result = merge('Shop', 'Storefront');

    expect(result).toMatchObject({
      movedItemUids: [memory.itemUid], movedLoopUids: [dedicated.loopUid], rewrittenTaskUids: [task.taskUid],
      filesRelocated: 1, filesMissing: 0, filesWaiting: [],
    });
    expect(vault.getProject('Shop')).toBeNull();
    expect(detail(memory.itemUid)).toMatchObject({ project: 'Storefront', updatedAt: memory.updatedAt });
    expect(detail(memory.itemUid).vaultPath).toContain('/projects/storefront/decisions/');
    expect(readFileSync(detail(memory.itemUid).vaultPath!, 'utf-8')).toMatch(/^project: Storefront$/m);
    expect(readFileSync(detail(memory.itemUid).vaultPath!, 'utf-8')).toContain('All the details.');
    expect(existsSync(join(root, 'projects', 'shop'))).toBe(false);
  });

  it('takes along the history of a gate', () => {
    const shop = work('Shop');
    const storefront = work('Storefront');
    setGate('Shop');
    vault.evaluateProjectGate({ projectUid: shop.projectUid!, workIntent: 'normal_work', actor: user, idempotencyKey: key() });

    merge('Shop', 'Storefront');

    for (const table of ['project_events', 'gate_events']) {
      expect(getRawDatabase()!.prepare(`SELECT DISTINCT project_uid AS uid FROM ${table}`).all())
        .toEqual([{ uid: storefront.projectUid }]);
    }
  });

  it.each(['project_events', 'gate_events'])('changes nothing else about history: %s', (table) => {
    const shop = work('Shop');
    setGate('Shop');
    vault.evaluateProjectGate({ projectUid: shop.projectUid!, workIntent: 'normal_work', actor: user, idempotencyKey: key() });
    const columns = (getRawDatabase()!.pragma(`table_info(${table})`) as Array<{ name: string }>)
      .map(({ name }) => name).filter((name) => name !== 'project_uid');

    for (const column of columns) {
      expect(() => getRawDatabase()!.exec(`UPDATE ${table} SET ${column} = ${column}`), column).toThrow(/APPEND_ONLY/);
    }
    expect(() => getRawDatabase()!.exec(`DELETE FROM ${table}`)).toThrow(/APPEND_ONLY/);
  });

  it('works in a vault that an older version made', () => {
    work('Shop');
    work('Storefront');
    setGate('Shop');
    getRawDatabase()!.exec(`
      CREATE TRIGGER trg_project_events_append_only_update BEFORE UPDATE ON project_events
      BEGIN SELECT RAISE(ABORT, 'PROJECT_EVENTS_APPEND_ONLY'); END
    `);
    vault.reset();
    open();

    merge('Shop', 'Storefront');

    expect(vault.getProject('Shop')).toBeNull();
  });

  it('keeps text that was added to a file by hand', () => {
    work('Shop');
    work('Storefront');
    const memory = save('Shop');
    writeFileSync(memory.vaultPath!, `${readFileSync(memory.vaultPath!, 'utf-8')}\nMy own note.\n`);

    merge('Shop', 'Storefront');

    const kept = join(root, 'backups', 'replaced-files');
    expect(readdirSync(kept).map((name) => readFileSync(join(kept, name), 'utf-8'))).toEqual([
      expect.stringContaining('My own note.'),
    ]);
  });

  it('gives a file a free name when the target has one with the same name', () => {
    work('Shop');
    work('Storefront');
    const memory = save('Shop');
    const taken = memory.vaultPath!.replace('/shop/', '/storefront/');
    mkdirSync(dirname(taken), { recursive: true });
    writeFileSync(taken, 'Something else.');

    merge('Shop', 'Storefront');

    expect(detail(memory.itemUid).vaultPath).toBe(taken.replace('-migration-', '-migration-2-'));
    expect(readFileSync(detail(memory.itemUid).vaultPath!, 'utf-8')).toContain('Zebra migration');
    expect(readFileSync(taken, 'utf-8')).toBe('Something else.');
  });

  it('counts a file that was missing before', () => {
    work('Shop');
    work('Storefront');
    const memory = save('Shop');
    rmSync(memory.vaultPath!);

    expect(merge('Shop', 'Storefront')).toMatchObject({ filesRelocated: 0, filesMissing: 1, filesWaiting: [] });
    expect(detail(memory.itemUid).vaultPath).toContain('/projects/storefront/');
  });

  it('merges two old projects that differ only in casing', () => {
    legacy('Shop');
    legacy('shop');
    const upper = save('Shop');
    getRawDatabase()!.prepare("UPDATE memory_items SET project = 'shop'").run();
    vault.classifyProject({
      project: 'Shop', targetType: 'work_project', config: { description: 'x', canonicalRoot: root },
      actor: user, expectedVersion: 0, idempotencyKey: key(),
    });

    expect(merge('shop', 'Shop')).toMatchObject({ movedItemUids: [upper.itemUid], filesMissing: 0 });

    expect(vault.listProjects().map(({ name }) => name)).toEqual(['Shop']);
    expect(detail(upper.itemUid)).toMatchObject({ project: 'Shop', vaultPath: upper.vaultPath });
    expect(readFileSync(detail(upper.itemUid).vaultPath!, 'utf-8')).toContain('Zebra migration');
  });

  it('merges an old project into a brain', () => {
    brain('codex-brain');
    legacy('Old');
    const memory = save('Old', 'Done', { status: 'resolved', nextSteps: ['Was done'] });

    merge('Old', 'codex-brain');

    expect(detail(memory.itemUid).project).toBe('codex-brain');
  });

  it('rewires relationships and withdraws suggestions about the old project', () => {
    for (const name of ['Shop', 'Storefront', 'Docs']) work(name);
    vault.addProjectRelationship({ sourceProject: 'Docs', targetProject: 'Shop', linkType: 'related_to', createdBy: 'user' });
    vault.addProjectRelationship({ sourceProject: 'Shop', targetProject: 'Storefront', linkType: 'related_to', createdBy: 'user' });
    const suggest = (project: string, payload: Parameters<Vault['createProjectProposal']>[0]['payload']) =>
      vault.createProjectProposal({ project, payload, createdBy: 'system' }).proposalUid;
    const about = suggest('Shop', { type: 'description', description: 'A shop.' });
    const other = suggest('Docs', { type: 'merge', sourceProject: 'Shop', targetProject: 'Docs' });
    const unrelated = suggest('Docs', { type: 'description', description: 'Docs.' });

    const result = merge('Shop', 'Storefront');

    expect(result.withdrawnProposalUids.sort()).toEqual([about, other].sort());
    expect(vault.listProjectProposals({ status: 'pending' }).map(({ proposalUid }) => proposalUid)).toEqual([unrelated]);
    expect(vault.listProjectRelationships('Storefront')).toMatchObject([{ sourceProject: 'Docs', targetProject: 'Storefront' }]);
  });

  it('records who decided and what the removed project held', () => {
    work('Shop');
    work('Storefront');
    merge('Shop', 'Storefront');

    expect(vault.getRecentLogs(1, { project: 'Storefront' })[0]).toMatchObject({
      sourceClient: 'user',
      metadata: { answeredIn: 'codex', removedProject: { name: 'Shop', description: 'Shop.' } },
    });
  });

  it('makes a backup first, and keeps the newest five', () => {
    work('Target');
    for (let n = 0; n < 7; n += 1) work(`Part ${n}`);
    const paths = Array.from({ length: 7 }, (_, n) => merge(`Part ${n}`, 'Target').backupPath);

    expect(paths.map(existsSync)).toEqual([false, false, true, true, true, true, true]);
    const copy = new (getRawDatabase()!.constructor as new (path: string) => NonNullable<ReturnType<typeof getRawDatabase>>)(paths[6]!);
    expect(copy.prepare("SELECT count(*) AS n FROM projects WHERE name = 'Part 6'").get()).toEqual({ n: 1 });
    copy.close();
  });
});

describe('the source folder and the graph', () => {
  const folder = (name: string) => {
    const path = join(root, 'code', name);
    mkdirSync(path, { recursive: true });
    return path;
  };

  it('move when the target has none', () => {
    work('Shop');
    work('Storefront');
    const code = folder('shop');
    vault.setProjectWorkspace({ project: 'Shop', workspacePath: code, trusted: true });
    vault.setGraphifyProjectSourceRoot('Shop', code);

    expect(merge('Shop', 'Storefront').folders).toEqual({ moved: [code], dropped: [join(root, 'src', 'Shop')] });

    expect(vault.getProjectWorkspace('Storefront')).toMatchObject({ project: 'Storefront', workspacePath: code, trusted: true });
    expect(vault.getProjectWorkspace('Shop')).toBeNull();
    expect(vault.getGraphifyProjectState('Storefront')).toMatchObject({ sourceRoot: code, freshness: 'missing' });
    expect(vault.getGraphifyProjectState('Shop')).toBeNull();
  });

  it('stay out when the target has its own, and the reply names the one that is gone', () => {
    work('Shop');
    work('Storefront');
    vault.setProjectWorkspace({ project: 'Shop', workspacePath: folder('shop') });
    vault.setProjectWorkspace({ project: 'Storefront', workspacePath: folder('storefront') });
    const graph = join(root, 'extensions', 'graphify', 'projects', 'shop');
    mkdirSync(graph, { recursive: true });
    writeFileSync(join(graph, 'graph.json'), '{}');

    expect(merge('Shop', 'Storefront').folders).toEqual({
      moved: [], dropped: [join(root, 'code', 'shop'), join(root, 'src', 'Shop')],
    });

    expect(vault.getProjectWorkspace('Storefront')!.workspacePath).toBe(join(root, 'code', 'storefront'));
    expect(vault.getProjectWorkspace('Shop')).toBeNull();
    expect(existsSync(graph)).toBe(false);
  });

  it('keep the graph of a project that shares the folder name', () => {
    legacy('Shop');
    legacy('shop');
    vault.classifyProject({
      project: 'Shop', targetType: 'work_project', config: { description: 'x', canonicalRoot: root },
      actor: user, expectedVersion: 0, idempotencyKey: key(),
    });
    const graph = join(root, 'extensions', 'graphify', 'projects', 'shop');
    mkdirSync(graph, { recursive: true });

    merge('shop', 'Shop');

    expect(existsSync(graph)).toBe(true);
  });

  it('mark the graph of the target as outdated', () => {
    work('Shop');
    work('Storefront');
    save('Shop');
    vault.setGraphifyProjectSourceRoot('Storefront', folder('storefront'));
    getRawDatabase()!.prepare("UPDATE graphify_project_state SET freshness = 'fresh'").run();

    merge('Shop', 'Storefront');

    expect(vault.getGraphifyProjectState('Storefront')!.freshness).toBe('stale');
  });
});

describe('when something fails', () => {
  it.each([
    'UPDATE ON memory_items', 'UPDATE ON open_loops', 'UPDATE ON project_events', 'UPDATE ON gate_events',
    'UPDATE ON tasks', 'UPDATE ON project_relationships', 'UPDATE ON project_proposals', 'DELETE ON projects',
    "INSERT ON activity_logs WHEN NEW.message LIKE 'Merged%'",
  ])('leaves every record and file as it was: %s', (step) => {
    for (const name of ['Shop', 'Storefront', 'Docs']) work(name);
    const shop = vault.getProject('Shop')!;
    save('Shop');
    loop('Shop');
    vault.createTask({ createdBy: 'test', taskType: 'coding', title: 'Build', prompt: 'x', project: 'Shop' });
    vault.evaluateProjectGate({ projectUid: shop.projectUid!, workIntent: 'normal_work', actor: user, idempotencyKey: key() });
    setGate('Shop');
    vault.addProjectRelationship({ sourceProject: 'Docs', targetProject: 'Shop', linkType: 'related_to', createdBy: 'user' });
    vault.createProjectProposal({ project: 'Shop', payload: { type: 'description', description: 'x' }, createdBy: 'system' });
    const before = snapshot();
    const [what, when] = step.split(' WHEN ');
    getRawDatabase()!.exec(`CREATE TEMP TRIGGER boom BEFORE ${what} ${when ? `WHEN ${when}` : ''} BEGIN SELECT RAISE(ABORT, 'boom'); END`);

    expect(() => merge('Shop', 'Storefront')).toThrow(/boom/);

    getRawDatabase()!.exec('DROP TRIGGER boom');
    expect(snapshot()).toEqual(before);
    merge('Shop', 'Storefront');
  });

  it('keeps the record at a file that cannot move, and moves it at the next start', async () => {
    work('Shop');
    work('Storefront');
    const memory = save('Shop');
    const unblock = blockFolder('storefront');

    expect(merge('Shop', 'Storefront')).toMatchObject({ filesRelocated: 0, filesMissing: 0, filesWaiting: [memory.vaultPath] });
    expect(detail(memory.itemUid)).toMatchObject({ project: 'Storefront', vaultPath: memory.vaultPath });
    expect(readFileSync(detail(memory.itemUid).vaultPath!, 'utf-8')).toContain('Zebra migration');

    unblock();
    await restart();
    expect(detail(memory.itemUid).vaultPath).toContain('/projects/storefront/');
    expect(readFileSync(detail(memory.itemUid).vaultPath!, 'utf-8')).toMatch(/^project: Storefront$/m);
    expect(existsSync(memory.vaultPath!)).toBe(false);
  });

  it('finds a file again when Vault stopped right after moving it', async () => {
    work('Shop');
    work('Storefront');
    const memory = save('Shop');
    const unblock = blockFolder('storefront');
    merge('Shop', 'Storefront');
    unblock();
    const moved = memory.vaultPath!.replace('/shop/', '/storefront/');
    mkdirSync(dirname(moved), { recursive: true });
    writeFileSync(moved, readFileSync(memory.vaultPath!, 'utf-8'));
    rmSync(memory.vaultPath!);

    await restart();

    expect(detail(memory.itemUid).vaultPath).toBe(moved);
    expect(readFileSync(moved, 'utf-8')).toMatch(/^project: Storefront$/m);
  });
});
