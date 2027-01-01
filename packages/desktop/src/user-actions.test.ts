import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault, type CreateOpenLoopInput } from '@the-vault/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userActions, type UserActions } from '../electron/user-actions.js';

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
    approver: SOMEONE_ELSE,
    requester: SOMEONE_ELSE,
    creatingActor: SOMEONE_ELSE,
    verifier: SOMEONE_ELSE,
    createdBy: 'codex',
    decidedBy: 'codex',
  } as T;
}

function createLoop(): { loopUid: string; version: number } {
  return asUser.createOpenLoop(fromWindow<Omit<CreateOpenLoopInput, 'creatingActor'>>({
    projectUid: vault.getProject('Shop')!.projectUid!,
    title: 'Card payments',
    commitment: 'Take card payments.',
    deferredReason: 'Not live yet.',
    ownerKind: 'user',
    ownerReference: 'owner',
    immediateNextAction: 'Ask for the keys',
    triggerKind: 'dependency',
    triggerValue: 'Keys arrive',
    currentEvidenceSummary: 'Built.',
    closureCriteria: 'A paid test order.',
    priority: 'high',
    dedupeKey: 'payments',
    sourceContext: { origin: 'test' },
    idempotencyKey: 'loop',
  })).loop;
}

describe('what the user does in the app is theirs, whatever the window says', () => {
  it('deletes a memory for good', () => {
    const uid = save('Shop', 'Old notes');
    vault.archiveMemory(uid);
    expect(asUser.deleteMemories([uid]).deleted).toEqual([uid]);
    expect(vault.getMemoryDetail(uid)).toBeNull();
  });

  it('changes, closes, promotes and archives memories, and puts old versions back', () => {
    const uid = vault.saveMemory({
      title: 'Login fix', project: 'Shop', memoryType: 'decision', subject: 'login', summary: 'Use cookies.', nextSteps: ['Ship it'],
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

  it('answers a snooze that an agent asked for', () => {
    const { loopUid, version } = createLoop();
    const { request } = vault.requestLoopSnooze({
      loopUid,
      reason: 'Waiting for the bank.',
      snoozedUntil: '2090-01-01T00:00:00.000Z',
      requester: vault.agentActor('codex'),
      expectedVersion: version,
      idempotencyKey: 'ask',
    });
    const [waiting] = vault.listSnoozeRequests();
    expect(waiting).toMatchObject({ requestUid: request.requestUid, requestedBy: 'codex' });

    asUser.decideLoopSnooze(fromWindow({
      requestUid: waiting!.requestUid, loopUid, decision: 'approved', expectedVersion: waiting!.loopVersion,
    }));
    expect(vault.getDedicatedOpenLoop(loopUid)!.state).toBe('snoozed');
    expect(vault.listSnoozeRequests()).toEqual([]);
  });

  it('turns a gate off', () => {
    const change = (nextState: 'gate_active' | 'shadow', idempotencyKey: string) => {
      asUser.transitionProjectLifecycle(fromWindow({
        project: 'Shop',
        nextState,
        reason: 'Testing',
        evidence: [{ kind: 'read_back', reference: 'x', description: 'ok' }],
        expectedVersion: vault.getProject('Shop')!.version,
        idempotencyKey,
      }));
      return vault.getProject('Shop')!.lifecycleState;
    };
    expect(change('gate_active', 'on')).toBe('gate_active');
    expect(change('shadow', 'off')).toBe('shadow');
  });

  it('converts a project', () => {
    const { version } = vault.getProject('shop old')!;
    asUser.convertProjectType(fromWindow({
      project: 'shop old', targetType: 'brain_context', config: { memoryPurpose: 'Lessons' },
      reason: 'It holds lessons', expectedVersion: version, idempotencyKey: 'convert',
    }));
    expect(vault.getProject('shop old')!.projectType).toBe('brain_context');
  });

  it('creates tasks and links', () => {
    const task = asUser.createTask(fromWindow({ title: 'Sum up', taskType: 'summarize', prompt: 'Do it', project: 'Shop' }));
    expect(task.createdBy).toBe('user');

    const link = asUser.addProjectRelationship(fromWindow({ sourceProject: 'shop old', targetProject: 'Shop', linkType: 'related_to' }));
    expect(link.createdBy).toBe('user');
  });
});
