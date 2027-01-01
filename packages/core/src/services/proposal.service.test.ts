// ============================================================================
// Vault — Suggestion Tests
// The user decides about a suggestion, and a "no" lasts.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import type { ActorContext, ProjectProposalPayload, SaveMemoryInput } from '../types/index.js';
import { Vault } from '../vault.js';

let root: string;
let vault: Vault;
let user: ActorContext;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-proposals-'));
  vault = new Vault(root);
  vault.initialize();
  user = vault.userActor('codex');
  createProject('Shop');
  createProject('Shop App');
});

afterEach(async () => {
  vault.setEnrichmentClient(null);
  await new Promise((resolve) => setTimeout(resolve, 20));
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

function createProject(name: string): void {
  vault.createProject({ name, projectType: 'work_project', description: `${name}.`, canonicalRoot: join(root, name) });
}

function save(project: string, title: string, overrides: Partial<SaveMemoryInput> = {}): string {
  return vault.saveMemory({
    title, project, memoryType: 'decision', subject: title, summary: `${title} summary`, ...overrides,
  }).item.itemUid;
}

const suggest = (project: string, payload: ProjectProposalPayload) =>
  vault.createProjectProposal({ project, payload, createdBy: 'system' });
const merge = (sourceProject: string, targetProject: string): ProjectProposalPayload =>
  ({ type: 'merge', sourceProject, targetProject });
const RELATED: ProjectProposalPayload =
  { type: 'relationship', sourceProject: 'Shop', targetProject: 'Shop App', linkType: 'predecessor_of' };

const decide = (proposalUid: string, decision: 'accept' | 'reject', expected?: string) =>
  vault.decideProjectProposal({ proposalUid, decision, actor: user, expected });
const waiting = () => vault.listProjectProposals({ status: 'pending' });

/** A rejection as v0.7.0 stored it. */
function rejectLikeBefore(project: string, payload: ProjectProposalPayload): void {
  getRawDatabase()!.prepare(`
    INSERT INTO project_proposals
      (proposal_uid, project, proposal_type, payload_json, status, evidence_item_uids_json, created_by, decided_by, decided_at, created_at, updated_at)
    VALUES ('vp_old', ?, ?, ?, 'rejected', '[]', 'agent', 'claude', '2026-01-02', '2026-01-01', '2026-01-02')
  `).run(project, payload.type, JSON.stringify(payload));
}

describe('deciding', () => {
  it.each(['accept', 'reject'] as const)('is up to the user: an agent can not %s', (decision) => {
    const { proposalUid } = suggest('Shop', RELATED);
    expect(() => vault.decideProjectProposal({ proposalUid, decision, actor: vault.agentActor('codex') }))
      .toThrow(/Only the user can decide/);
    expect(waiting()).toHaveLength(1);
  });

  it.each([
    ['accept', 'accepted', 'proposal_accept'],
    ['reject', 'rejected', 'proposal_reject'],
  ] as const)('records who did it and where: %s', (decision, status, actionType) => {
    const { proposalUid } = suggest('Shop', RELATED);

    expect(decide(proposalUid, decision).proposal).toMatchObject({ status, decidedBy: 'user' });

    expect(vault.getRecentLogs(1)[0]).toMatchObject({
      actionType, sourceClient: 'user', metadata: { proposalType: 'relationship', answeredIn: 'codex' },
    });
  });

  it('happens once', () => {
    const { proposalUid } = suggest('Shop', RELATED);
    decide(proposalUid, 'reject');
    expect(() => decide(proposalUid, 'accept')).toThrow('already decided: rejected');
    expect(vault.listProjectRelationships('Shop')).toEqual([]);
  });

  it('applies what was accepted', () => {
    decide(suggest('Shop', RELATED).proposalUid, 'accept');
    decide(suggest('Shop', { type: 'description', description: 'Sells shoes.' }).proposalUid, 'accept');

    expect(vault.listProjectRelationships('Shop')).toMatchObject([{ linkType: 'predecessor_of', createdBy: 'user' }]);
    expect(vault.getProject('Shop')!.description).toBe('Sells shoes.');
    expect(waiting()).toEqual([]);
  });
});

describe('reading one', () => {
  it('shows a promotion as withdrawn once its memory is archived', () => {
    const itemUid = save('Shop', 'Zebra');
    const { proposalUid } = suggest('Shop', { type: 'promotion', itemUid, title: 'Zebra', useCount: 12, referenceCount: 0 });
    vault.archiveMemory(itemUid);
    expect(vault.getProjectProposal(proposalUid)!.status).toBe('superseded');
  });
});

describe('accepting a merge', () => {
  it('merges, and says what happened', () => {
    save('Shop App', 'Checkout');
    const { proposalUid } = suggest('Shop', merge('Shop App', 'Shop'));

    expect(decide(proposalUid, 'accept')).toMatchObject({
      applied: true, proposal: { status: 'accepted', decidedBy: 'user' }, merge: { memories: 1, targetProject: 'Shop' },
    });
    expect(vault.getProject('Shop App')).toBeNull();
  });

  it('leaves the suggestion waiting, with the reason, when it can not be done', () => {
    vault.createProject({ name: 'brain', projectType: 'brain_context', memoryPurpose: 'Rules.' });
    const { proposalUid } = suggest('brain', merge('Shop', 'brain'));

    expect(decide(proposalUid, 'accept')).toMatchObject({
      applied: false, error: expect.stringMatching(/same kind|brain/), proposal: { status: 'pending', decidedBy: null },
    });
    expect(vault.getProject('Shop')).not.toBeNull();
    expect(vault.getRecentLogs(1)[0]).toMatchObject({ actionType: 'proposal_accept', status: 'failure' });
  });

  it('does nothing when the projects changed since the user was asked', () => {
    const { proposalUid } = suggest('Shop', merge('Shop App', 'Shop'));
    const { fingerprint } = vault.previewProjectMerge('Shop App', 'Shop');
    save('Shop App', 'Checkout');

    expect(decide(proposalUid, 'accept', fingerprint)).toMatchObject({ applied: false, error: expect.stringMatching(/changed/) });
    expect(vault.getProject('Shop App')).not.toBeNull();
    expect(waiting()).toHaveLength(1);
  });

  it('can be suggested again for a project that was created anew', () => {
    decide(suggest('Shop', merge('Shop App', 'Shop')).proposalUid, 'accept');
    createProject('Shop App');
    expect(suggest('Shop', merge('Shop App', 'Shop')).status).toBe('pending');
  });
});

describe('a rejected relationship', () => {
  it.each<[string, () => void]>([
    ['now', () => { decide(suggest('Shop', RELATED).proposalUid, 'reject'); }],
    ['before this version', () => rejectLikeBefore('Shop', RELATED)],
  ])('is not suggested again: rejected %s', (_, reject) => {
    reject();
    expect(suggest('Shop', RELATED).status).toBe('rejected');
    expect(waiting()).toEqual([]);
    expect(suggest('Shop', { ...RELATED, linkType: 'related_to' } as ProjectProposalPayload).status).toBe('pending');
  });

  it('can still be added directly', () => {
    decide(suggest('Shop', RELATED).proposalUid, 'reject');
    vault.addProjectRelationship({ sourceProject: 'Shop', targetProject: 'Shop App', linkType: 'predecessor_of', createdBy: 'codex' });
    expect(vault.listProjectRelationships('Shop')).toMatchObject([{ createdBy: 'codex' }]);
  });
});

describe('a rejected merge', () => {
  const review = async () =>
    (await vault.executeProjectReview('Shop', { force: true })).proposalsCreated.filter(({ proposalType }) => proposalType === 'merge');

  beforeEach(() => { save('Shop', 'Cart'); });

  it('is suggested in the first place', async () => {
    expect((await review()).map(({ payload }) => payload)).toEqual([merge('Shop App', 'Shop')]);
  });

  it.each<[string, () => void]>([
    ['the same way', () => rejectLikeBefore('Shop', merge('Shop App', 'Shop'))],
    ['the other way round', () => rejectLikeBefore('Shop App', merge('Shop', 'Shop App'))],
  ])('is not suggested again: rejected %s', async (_, reject) => {
    reject();
    expect(await review()).toEqual([]);
  });

  it('is not suggested the other way round while it waits', async () => {
    suggest('Shop App', merge('Shop', 'Shop App'));
    expect(await review()).toEqual([]);
    expect(waiting()).toHaveLength(1);
  });

  it('can still be asked for, or done directly', () => {
    decide(suggest('Shop', merge('Shop App', 'Shop')).proposalUid, 'reject');
    expect(suggest('Shop', merge('Shop App', 'Shop')).status).toBe('pending');
    expect(vault.mergeProject({ sourceProject: 'Shop App', targetProject: 'Shop', actor: user }).targetProject).toBe('Shop');
  });
});

describe('a rejected description', () => {
  let drafts: number;

  beforeEach(() => {
    drafts = 0;
    vault.setSetting('agent.project_maintenance.enabled', true);
    vault.setSetting('agent.project_maintenance.cooldown_days', 0);
    vault.setEnrichmentClient({
      isAvailable: () => true,
      complete: async ({ systemPrompt }) => {
        const isDraft = systemPrompt.includes('validated project metadata');
        if (isDraft) drafts += 1;
        return {
          text: isDraft
            ? '{"description":"Portfolio is a local-first platform for publishing animated case studies from a maintained project catalog."}'
            : '{}',
          model: 'mock-model',
          usage: { promptTokens: 0, completionTokens: 0 },
        };
      },
    });
    createProject('Portfolio');
    vault.updateProjectDescription('Portfolio', null);
    for (const title of ['Case study catalog', 'Publishing workflow', 'Animated case studies']) {
      save('Portfolio', title, {
        summary: 'The local-first platform publishes animated case studies from a maintained project catalog.',
        tags: ['portfolio', 'publishing'],
      });
    }
    rejectLikeBefore('Portfolio', { type: 'description', description: 'A thing.' });
  });

  const descriptions = async (options?: { force: boolean }) =>
    (await vault.executeProjectReview('Portfolio', options)).proposalsCreated.filter(({ proposalType }) => proposalType === 'description');

  it('is not replaced by the automatic review, which does not even draft one', async () => {
    expect(await descriptions()).toEqual([]);
    expect(drafts).toBe(0);
  });

  it('is replaced when someone starts the review', async () => {
    expect(await descriptions({ force: true })).toHaveLength(1);
  });

  it('says nothing about a project that the first one was merged into', () => {
    createProject('Site');
    vault.mergeProject({ sourceProject: 'Portfolio', targetProject: 'Site', actor: user });
    expect(vault.listProjectProposals({ project: 'Site' })).toEqual([]);
  });
});
