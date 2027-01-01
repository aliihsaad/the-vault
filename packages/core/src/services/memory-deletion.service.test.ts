// ============================================================================
// Vault — Memory Deletion Tests
// Deleting is for good, so it removes exactly what the user agreed to.
// ============================================================================

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import type { ActorContext, SaveMemoryInput } from '../types/index.js';
import { Vault } from '../vault.js';

let root: string;
let vault: Vault;
let user: ActorContext;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-deletion-'));
  open();
  vault.createProject({ name: 'Shop', projectType: 'work_project', description: 'Online shop.', canonicalRoot: root });
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

function open(): void {
  vault = new Vault(root);
  vault.initialize();
  user = vault.userActor('claude-code');
}

function save(title: string, overrides: Partial<SaveMemoryInput> = {}): string {
  return vault.saveMemory({
    title, project: 'Shop', memoryType: 'decision', subject: title, summary: `${title} summary`, ...overrides,
  }).item.itemUid;
}

function archived(title: string): string {
  const uid = save(title);
  vault.archiveMemory(uid);
  return uid;
}

const detail = (uid: string) => vault.getMemoryDetail(uid, { countUse: false });
const remove = (...itemUids: string[]) => vault.deleteMemories({ itemUids, actor: user });

function link(source: string, target: string): void {
  getRawDatabase()!.prepare(`
    INSERT INTO memory_links (source_item_id, target_item_id, link_type, created_at) VALUES (?, ?, 'related', '2026-01-01')
  `).run(source, target);
}

/** Replaces a file with a folder that isn't empty, which can't be removed like a file. */
function lockFile(path: string): () => void {
  rmSync(path);
  mkdirSync(join(path, 'inside'), { recursive: true });
  return () => rmSync(path, { recursive: true });
}

describe('the preview', () => {
  it('shows what goes and how many memories refer to it', () => {
    const uid = archived('Old plan');
    save('First', { relatedItemIds: [uid] });
    link(save('Second'), uid);

    expect(vault.previewMemoryDeletion([uid, uid])).toEqual({
      items: [{ itemUid: uid, title: 'Old plan', memoryType: 'decision', project: 'Shop', status: 'archived', referencedBy: 2 }],
      fingerprint: expect.any(String),
    });
    expect(detail(uid)).not.toBeNull();
  });

  it("doesn't count references between memories that go together", () => {
    const [one, two] = [archived('One'), archived('Two')];
    link(one, two);
    link(two, one);

    expect(vault.previewMemoryDeletion([one, two]).items.map(({ referencedBy }) => referencedBy)).toEqual([0, 0]);
  });
});

describe('what is refused', () => {
  it('names every memory that can not be deleted, and deletes none', () => {
    const fine = archived('Fine');
    const live = save('Live');
    const promoted = archived('Promoted');
    getRawDatabase()!.prepare('UPDATE memory_items SET promoted = 1 WHERE item_uid = ?').run(promoted);

    const attempt = () => remove(fine, live, promoted, 'vm_unknown');

    expect(attempt).toThrow(/Nothing was deleted/);
    expect(attempt).toThrow(/"Live" \(vm_[^)]+\) is active.*archive it first/i);
    expect(attempt).toThrow(/"Promoted" \(vm_[^)]+\) is promoted/);
    expect(attempt).toThrow(/vm_unknown doesn't exist/);
    expect(detail(fine)).not.toBeNull();
  });

  it('an empty list', () => {
    expect(() => remove()).toThrow(/at least one/);
  });

  it('an agent that did not ask the user', () => {
    const uid = archived('Old plan');
    expect(() => vault.deleteMemories({ itemUids: [uid], actor: vault.agentActor('codex') })).toThrow(/Only the user can delete/);
    expect(detail(uid)).not.toBeNull();
  });

  it.each<[string, (uid: string) => void]>([
    ['restored', (uid) => vault.updateMemory(uid, { status: 'active' })],
    ['edited', (uid) => vault.updateMemory(uid, { summary: 'New.' })],
    ['referred to', (uid) => save('Newer', { relatedItemIds: [uid] })],
  ])('a memory that was %s since the user was asked', (_, change) => {
    const uid = archived('Old plan');
    const { fingerprint } = vault.previewMemoryDeletion([uid]);
    change(uid);

    expect(() => vault.deleteMemories({ itemUids: [uid], actor: user, expected: fingerprint })).toThrow(/Nothing was deleted/);
    expect(detail(uid)).not.toBeNull();
  });
});

describe('a deletion', () => {
  it('takes the record, its file and every reference to it', () => {
    const uid = archived('Old plan');
    const { vaultPath } = detail(uid)!;
    const kept = save('Kept');
    const referring = save('Referring', { relatedItemIds: [uid, kept] });
    link(uid, kept);
    link(kept, uid);
    link(kept, referring);
    const { updatedAt } = detail(referring)!;

    expect(remove(uid)).toEqual({ deleted: [uid], referencesRemoved: 2, filesWaiting: [] });

    expect(detail(uid)).toBeNull();
    expect(existsSync(vaultPath!)).toBe(false);
    expect(detail(referring)).toMatchObject({ relatedItemIds: [kept], updatedAt });
    expect(readFileSync(detail(referring)!.vaultPath!, 'utf-8')).not.toContain(uid);
    expect(getRawDatabase()!.prepare('SELECT source_item_id AS a, target_item_id AS b FROM memory_links').all())
      .toEqual([{ a: kept, b: referring }]);
  });

  it('records who decided and where', () => {
    const uid = archived('Old plan');
    remove(uid);

    expect(vault.getRecentLogs(1)[0]).toMatchObject({
      actionType: 'delete', sourceClient: 'user', targetItemId: uid, project: 'Shop',
      message: 'Deleted: Old plan', metadata: { answeredIn: 'claude-code' },
    });
  });

  it('works on what the clean-up set aside', () => {
    const uid = save('Forgotten');
    vault.markMemoryPendingDelete(uid);
    expect(remove(uid).deleted).toEqual([uid]);
  });

  it('happens completely or not at all', () => {
    const [one, two] = [archived('One'), archived('Two')];
    const referring = save('Referring', { relatedItemIds: [one, two] });
    getRawDatabase()!.exec(`
      CREATE TEMP TRIGGER boom BEFORE DELETE ON memory_items WHEN OLD.item_uid = '${two}'
      BEGIN SELECT RAISE(ABORT, 'boom'); END
    `);

    expect(() => remove(one, two)).toThrow(/boom/);

    expect(existsSync(detail(one)!.vaultPath!)).toBe(true);
    expect(detail(referring)!.relatedItemIds).toEqual([one, two]);
  });

  it('reports a file that can not be removed, and removes it at the next start', async () => {
    const uid = archived('Old plan');
    const path = detail(uid)!.vaultPath!;
    const unlock = lockFile(path);

    expect(remove(uid)).toMatchObject({ deleted: [uid], filesWaiting: [path] });

    unlock();
    const { writeFileSync } = await import('node:fs');
    writeFileSync(path, `---\nitem_uid: ${uid}\n---\nOld plan`);
    vault.reset();
    open();
    await expect.poll(() => existsSync(path)).toBe(false);
  });

  it("leaves a file that by now is another memory's", () => {
    const uid = archived('Old plan');
    const other = save('Other');
    const path = detail(other)!.vaultPath!;
    getRawDatabase()!.prepare('UPDATE memory_items SET vault_path = ? WHERE item_uid = ?').run(path, uid);

    remove(uid);

    expect(readFileSync(detail(other)!.vaultPath!, 'utf-8')).toContain('Other');
  });
});

describe('removing a project that is empty', () => {
  const projects = () => vault.listProjects().map(({ name }) => name);

  it.each<[string, RegExp, () => void]>([
    ['a memory, even a discarded one', /1 memory/, () => { archived('Old plan'); }],
    ['a dedicated loop', /1 dedicated loop/, () => {
      vault.createOpenLoop({
        projectUid: vault.getProject('Shop')!.projectUid!, title: 'Check', commitment: 'x', deferredReason: 'x',
        ownerKind: 'user', ownerReference: 'user', immediateNextAction: 'x', triggerKind: 'checkpoint', triggerValue: 'x',
        currentEvidenceSummary: 'x', closureCriteria: 'x', priority: 'high', dedupeKey: 'x', sourceContext: { source: 'test' },
        creatingActor: user, idempotencyKey: 'x',
      });
    }],
  ])('is refused with %s', (_, reason, fill) => {
    expect(vault.getProjectContents('shop')).toEqual([]);
    fill();
    expect(vault.getProjectContents('shop')).toEqual([expect.stringMatching(reason)]);
    expect(() => vault.removeEmptyProject('Shop', user)).toThrow(reason);
    expect(projects()).toContain('Shop');
  });

  it('is not stopped by a task that an older Vault process left behind', () => {
    getRawDatabase()!.prepare(`
      INSERT INTO tasks (task_uid, title, task_type, project, prompt, created_at, updated_at)
      VALUES ('vt_old', 'Build', 'coding', 'Shop', 'x', '2026-08-01', '2026-08-01')
    `).run();
    expect(vault.getProjectContents('Shop')).toEqual([]);
    vault.removeEmptyProject('Shop', user);
    expect(projects()).not.toContain('Shop');
  });

  it('is refused for an agent', () => {
    expect(() => vault.removeEmptyProject('Shop', vault.agentActor('codex'))).toThrow(/Only the user/);
  });

  it('takes its history, suggestions, relationships and folders along', () => {
    vault.createProject({ name: 'Docs', projectType: 'work_project', description: 'Docs.', canonicalRoot: root });
    const { projectUid } = vault.getProject('Shop')!;
    vault.transitionProjectLifecycle({
      project: 'Shop', nextState: 'gate_active', reason: 'x', actor: user, expectedVersion: vault.getProject('Shop')!.version,
      evidence: [{ kind: 'test', reference: 'suite', description: 'Passed.' }], idempotencyKey: 'gate',
    });
    vault.evaluateProjectGate({ projectUid: projectUid!, workIntent: 'normal_work', actor: user, idempotencyKey: 'evaluate' });
    vault.addProjectRelationship({ sourceProject: 'Docs', targetProject: 'Shop', linkType: 'related_to', createdBy: 'user' });
    vault.createProjectProposal({ project: 'Shop', payload: { type: 'description', description: 'x' }, createdBy: 'system' });
    vault.setProjectWorkspace({ project: 'Shop', workspacePath: root });
    vault.setGraphifyProjectSourceRoot('Shop', root);

    vault.removeEmptyProject('shop', user);

    expect(projects()).toEqual(['Docs']);
    expect(vault.listProjectRelationships('Docs')).toEqual([]);
    expect(vault.listProjectProposals({ status: 'pending' })).toEqual([]);
    expect(vault.listProjectWorkspaces()).toEqual([]);
    expect(vault.getGraphifyProjectState('Shop')).toBeNull();
    expect(existsSync(join(root, 'projects', 'shop'))).toBe(false);
    expect(getRawDatabase()!.pragma('foreign_key_check')).toEqual([]);
    expect(vault.getRecentLogs(1)[0]).toMatchObject({
      sourceClient: 'user', message: 'Removed empty project "Shop"',
      metadata: { answeredIn: 'claude-code', removedProject: { name: 'Shop' } },
    });
  });

  it("can't take the history of a project that still exists", () => {
    vault.transitionProjectLifecycle({
      project: 'Shop', nextState: 'gate_active', reason: 'x', actor: user, expectedVersion: vault.getProject('Shop')!.version,
      evidence: [{ kind: 'test', reference: 'suite', description: 'Passed.' }], idempotencyKey: 'gate',
    });
    expect(() => getRawDatabase()!.exec('DELETE FROM project_events')).toThrow(/APPEND_ONLY/);
  });
});
