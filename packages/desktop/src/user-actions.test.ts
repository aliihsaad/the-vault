import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '@the-vault/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userActions, type UserActions } from '../electron/user-actions.js';
import { closingBatches } from './open-loop-ui.js';

const SOMEONE_ELSE = { actorUid: 'codex', actorKind: 'agent', roles: ['owner'] };

let root: string;
let vault: Vault;
let asUser: UserActions;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-user-actions-'));
  vault = new Vault(root);
  vault.initialize();
  asUser = userActions(vault);
  for (const name of ['Shop', 'shop old']) createProject(name);
});

afterEach(() => {
  vault.close();
  rmSync(root, { recursive: true, force: true });
});

function createProject(name: string): void {
  vault.createProject({ name, description: 'A shop', projectType: 'work_project', canonicalRoot: root });
}

function save(project: string, title: string): string {
  return vault.saveMemory({ title, project, memoryType: 'decision', subject: title, summary: 'Text.' }).item.itemUid;
}

/** What the window sends, with fields that it has no say in. */
function fromWindow<T>(input: object): T {
  return {
    ...input,
    actor: SOMEONE_ELSE,
    createdBy: 'codex',
    decidedBy: 'codex',
  } as T;
}

describe('what the user does in the app is theirs, whatever the window says', () => {
  it('decides about reports, and gets those to fix as text', () => {
    const { reportUid } = vault.reportProblem({ kind: 'idea', whatHappened: 'Tags could have colors.', client: 'codex', vaultVersion: '0.8.0' });
    expect(asUser.listReports()).toMatchObject({ reports: [{ reportUid, status: 'new' }], toFix: 'No reports.' });
    asUser.decideReport(fromWindow({ reportUid, status: 'accepted' }));
    expect(asUser.listReports()).toMatchObject({
      reports: [{ reportUid, status: 'accepted' }], toFix: expect.stringContaining('Tags could have colors.'),
    });
  });

  it('deletes a memory for good', () => {
    const uid = save('Shop', 'Old notes');
    vault.archiveMemory(uid);
    expect(asUser.deleteMemories([uid]).deleted).toEqual([uid]);
    expect(vault.getMemoryDetail(uid)).toBeNull();
  });

  it('changes, closes, promotes and archives memories, and puts old versions back', () => {
    const uid = vault.saveMemory({
      title: 'Login fix', project: 'Shop', memoryType: 'decision', subject: 'login', summary: 'Use cookies.', nextSteps: ['Ship it'], openLoop: true,
    }).item.itemUid;
    asUser.updateMemory(uid, { summary: 'Use tokens.' });
    const [version] = vault.getMemoryHistory(uid)!.versions;
    expect(version!.replacedBy).toBe('user');

    expect(asUser.restoreMemoryVersion(uid, version!.versionId)).toMatchObject({ summary: 'Use cookies.' });
    asUser.resolveLoop({ itemUid: uid, outcome: 'fixed' });
    asUser.promoteMemory(uid);
    asUser.archiveMemory(uid);

    const logged = vault.getRecentLogs(200).filter(({ targetItemId, sourceClient }) => targetItemId === uid && sourceClient === 'user');
    expect(logged.map(({ actionType }) => actionType).reverse()).toEqual(['update', 'update', 'resolve_loop', 'promote', 'archive']);
  });

  it('closes the loops that look finished, and only the chosen ones', () => {
    const [login, refunds] = ['Login fix', 'Refunds'].map((title) => vault.saveMemory({
      title, project: 'Shop', memoryType: 'handoff', subject: title, summary: `${title} is not done.`, nextSteps: ['Ship it'], openLoop: true,
    }).item.itemUid);
    vault.saveMemory({
      title: 'Shipped', project: 'Shop', memoryType: 'session', subject: 'release', summary: 'Both are live.', relatedItemIds: [login!, refunds!],
    });
    const { items } = vault.listOpenLoops({ maybeFinished: true });
    expect(items.map(({ itemUid }) => itemUid).sort()).toEqual([login, refunds].sort());

    const [batch] = closingBatches(items.filter(({ itemUid }) => itemUid === login));
    expect(asUser.resolveLoopBatch(batch!)).toMatchObject({ resolved: [login], failed: [] });
    expect(vault.getMemoryDetail(login!)).toMatchObject({ status: 'resolved', outcome: 'fixed', content: expect.stringContaining('Finished by "Shipped"') });
    expect(vault.listOpenLoops().items.map(({ itemUid }) => itemUid)).toEqual([refunds]);
    expect(vault.getRecentLogs(20).find(({ actionType }) => actionType === 'resolve_loop')).toMatchObject({ sourceClient: 'user' });
  });

  it('merges a project the way the preview said', () => {
    save('shop old', 'Old notes');
    const preview = asUser.previewProjectMerge('shop old', 'Shop');
    expect(preview.whatHappens).toEqual(['1 memory moves.', '"shop old" is removed.']);

    asUser.mergeProject(fromWindow({ sourceProject: 'shop old', targetProject: 'Shop', expected: preview.fingerprint }));
    expect(vault.getProject('shop old')).toBeNull();
    expect(vault.findMemory({ project: 'Shop' })).toHaveLength(1);
  });

  it('merges nothing when something changed since the preview', () => {
    const { fingerprint } = asUser.previewProjectMerge('shop old', 'Shop');
    save('shop old', 'Just in');
    expect(() => asUser.mergeProject({ sourceProject: 'shop old', targetProject: 'Shop', expected: fingerprint }))
      .toThrow(/changed since/);
    expect(vault.getProject('shop old')).not.toBeNull();
  });

  it('removes an empty project, and only an empty one', () => {
    asUser.removeEmptyProject('shop old');
    expect(vault.getProject('shop old')).toBeNull();

    save('Shop', 'In use');
    expect(() => asUser.removeEmptyProject('Shop')).toThrow(/still holds 1 memory/);
  });

  it('decides about a suggestion', () => {
    const { proposalUid } = vault.createProjectProposal({
      project: 'Shop', payload: { type: 'description', description: 'Sells shoes' }, createdBy: 'codex',
    });
    const { proposal, applied } = asUser.decideProjectProposal(fromWindow({ proposalUid, decision: 'accept' }));
    expect(applied).toBe(true);
    expect(proposal).toMatchObject({ status: 'accepted', decidedBy: 'user' });
  });

  it('converts a project', () => {
    const { version } = vault.getProject('shop old')!;
    asUser.convertProjectType(fromWindow({
      project: 'shop old', targetType: 'brain_context', config: { memoryPurpose: 'Lessons' },
      reason: 'It holds lessons', expectedVersion: version, idempotencyKey: 'convert',
    }));
    expect(vault.getProject('shop old')!.projectType).toBe('brain_context');
  });

  it('links projects', () => {
    const link = asUser.addProjectRelationship(fromWindow({ sourceProject: 'shop old', targetProject: 'Shop', linkType: 'related_to' }));
    expect(link.createdBy).toBe('user');
  });
});
