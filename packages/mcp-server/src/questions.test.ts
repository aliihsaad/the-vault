import type { ProjectMergePlan, ProjectProposal } from '@the-vault/core';
import { describe, expect, it } from 'vitest';
import { askAboutBypass, askAboutConversion, askAboutDeletion, askAboutGate, askAboutMerge, askAboutSnooze, askAboutSuggestion } from './questions.js';

const memory = { itemUid: 'vm_1', title: 'Zebra migration', memoryType: 'decision' as const, project: 'Shop', status: 'archived', referencedBy: 0 };
const plan: ProjectMergePlan = {
  sourceProject: 'shop-old',
  targetProject: 'Shop',
  projectType: 'work_project',
  memories: 3,
  dedicatedLoops: 0,
  openDedicatedLoops: 0,
  tasks: 0,
  relationships: 0,
  losesGate: false,
  blocksTarget: false,
  becomesHeldBack: false,
  folders: { moved: [], dropped: [] },
  fingerprint: 'f',
};
const proposal = {
  proposalUid: 'prop_1',
  project: 'Shop',
  rationale: null,
  createdBy: 'agent',
} as ProjectProposal;

describe('deleting', () => {
  it('shows one memory and that it is final', () => {
    expect(askAboutDeletion({ items: [{ ...memory, referencedBy: 1 }], fingerprint: 'f' })).toEqual({
      message: 'Delete this memory for good?\n\n'
        + '  "Zebra migration", a decision in "Shop" (1 other memory refers to it)\n\n'
        + "This can't be undone.",
      options: { yes: 'Yes, delete it', no: 'No, keep it' },
      fingerprint: 'f',
    });
  });

  it('lists several, one per line', () => {
    const items = [memory, { ...memory, title: 'Two\nlines', memoryType: 'artifact' as const, referencedBy: 2 }];
    expect(askAboutDeletion({ items, fingerprint: 'f' })).toMatchObject({
      message: 'Delete these 2 memories for good?\n\n'
        + '  "Zebra migration", a decision in "Shop"\n'
        + '  "Two lines", an artifact in "Shop" (2 other memories refer to it)\n\n'
        + "This can't be undone.",
      options: { yes: 'Yes, delete them', no: 'No, keep them' },
    });
  });
});

describe('merging', () => {
  it('says what moves and what goes', () => {
    expect(askAboutMerge(plan)).toEqual({
      message: 'Merge "shop-old" into "Shop"?\n\n'
        + '  3 memories move.\n'
        + '  "shop-old" is removed.\n\n'
        + "This can't be undone. Vault backs up its database first.",
      options: { yes: 'Yes, merge them', no: 'No, keep both' },
      fingerprint: 'f',
    });
  });

  it('names everything that ends or changes', () => {
    const { message } = askAboutMerge({
      ...plan,
      memories: 1,
      dedicatedLoops: 2,
      openDedicatedLoops: 1,
      tasks: 1,
      relationships: 4,
      losesGate: true,
      becomesHeldBack: true,
      folders: { moved: ['/new'], dropped: ['/old'] },
    });
    expect(message).toContain('  1 memory, 2 dedicated loops (1 open), 1 task and 4 links to other projects move.\n');
    expect(message).toContain('  The gate of "shop-old" is on. "Shop" has none, so it no longer applies.\n');
    expect(message).toContain('  "Shop" will be held back from background tasks, like "shop-old".\n');
    expect(message).toContain('  "Shop" takes over the folder "/new".\n');
    expect(message).toContain('  Vault forgets the folder "/old": "Shop" has its own. The folder itself stays.\n');
  });

  it('warns when new work in the target will be blocked', () => {
    expect(askAboutMerge({ ...plan, blocksTarget: true }).message)
      .toContain('  The gate of "Shop" is on, so the open loops that move there will block new tasks.\n');
  });

  it('says when there is nothing to move', () => {
    expect(askAboutMerge({ ...plan, memories: 0 }).message).toContain('  "shop-old" is empty, so nothing moves.\n');
  });
});

describe('suggestions', () => {
  const options = { accept: 'Accept it', reject: 'Reject it', later: 'Decide later' };

  it('shows a description with the reason for it', () => {
    expect(askAboutSuggestion({
      ...proposal,
      rationale: 'All its memories are about payments.',
      payload: { type: 'description', description: 'Takes payments.' },
    })).toEqual({
      message: 'Accept this suggestion?\n\n'
        + '  Describe "Shop" as "Takes payments."\n'
        + '  Reason: "All its memories are about payments."\n'
        + '  Suggested by Vault\'s own review.',
      options,
    });
  });

  it('shows a relationship in words', () => {
    expect(askAboutSuggestion({
      ...proposal,
      createdBy: 'codex',
      payload: { type: 'relationship', sourceProject: 'Shop', targetProject: 'Bank', linkType: 'predecessor_of', note: 'Same team.' },
    }).message).toBe('Accept this suggestion?\n\n'
      + '  Link "Shop" to "Bank" as "predecessor of" ("Same team.")\n'
      + '  Suggested by codex.');
  });

  it('shows a promotion by the title of the memory', () => {
    const promotion = { ...proposal, payload: { type: 'promotion' as const, itemUid: 'vm_1', title: 'Old title', useCount: 12, referenceCount: 0 } };
    expect(askAboutSuggestion(promotion, { memoryTitle: 'Zebra migration' }).message)
      .toContain('  Promote "Zebra migration" in "Shop", so that recall favors it\n');
  });

  it('shows what a merge would do', () => {
    const merge = { ...proposal, payload: { type: 'merge' as const, sourceProject: 'shop-old', targetProject: 'Shop' } };
    expect(askAboutSuggestion(merge, { merge: plan })).toEqual({
      message: 'Accept this suggestion?\n\n'
        + '  Merge "shop-old" into "Shop"\n'
        + '  3 memories move.\n'
        + '  "shop-old" is removed.\n'
        + '  Suggested by Vault\'s own review.\n\n'
        + "This can't be undone. Vault backs up its database first.",
      options,
      fingerprint: 'f',
    });
  });

  it('only offers to reject what cannot be accepted', () => {
    const merge = { ...proposal, payload: { type: 'merge' as const, sourceProject: 'shop-old', targetProject: 'Shop' } };
    expect(askAboutSuggestion(merge, { obstacle: 'Project "shop-old" does not exist.' })).toEqual({
      message: 'Reject this suggestion?\n\n'
        + '  Merge "shop-old" into "Shop"\n'
        + '  It can\'t be accepted now: Project "shop-old" does not exist.\n'
        + '  Suggested by Vault\'s own review.',
      options: { reject: 'Reject it', later: 'Decide later' },
    });
  });
});

describe('dedicated loops', () => {
  const request = {
    requestUid: 'r', loopUid: 'l', loopVersion: 2, loopTitle: 'Ship checkout', project: 'Shop', reason: 'The bank is closed.',
    snoozedUntil: new Date(2099, 0, 1).toISOString(), dependencyTrigger: null, requestedBy: 'codex', requestedAt: '2026-01-01T00:00:00.000Z',
  };

  it('asks about a snooze with its reason and end', () => {
    expect(askAboutSnooze(request)).toEqual({
      message: 'Snooze this dedicated loop?\n\n'
        + '  "Ship checkout" in "Shop"\n'
        + '  Until 2099-01-01\n'
        + '  Reason from codex: "The bank is closed."\n\n'
        + 'While it is snoozed, it is left out of the open loops and blocks no new tasks.',
      options: { yes: 'Yes, snooze it', no: 'No, keep it open', later: 'Decide later' },
      fingerprint: '2',
    });
  });

  it('names nobody when it is not known who asked', () => {
    expect(askAboutSnooze({ ...request, requestedBy: null }).message).toContain('  Reason: "The bank is closed."\n');
  });

  it('shows the time when it is not midnight', () => {
    expect(askAboutSnooze({ ...request, snoozedUntil: new Date(2099, 0, 1, 9, 30).toISOString() }).message)
      .toContain('  Until 2099-01-01 09:30\n');
  });

  it('shows what else can end it', () => {
    expect(askAboutSnooze({ ...request, snoozedUntil: null, dependencyTrigger: 'Keys\narrive' }).message)
      .toContain('  Until this happens: "Keys arrive"\n');
  });

  const blockers = [{ loopUid: 'l', title: 'Ship checkout' }];

  it('asks about a gate with the loops that block it', () => {
    expect(askAboutGate({ project: 'Shop', blockers, reason: 'In the way.', askedBy: 'codex' })).toEqual({
      message: 'Turn off the gate of "Shop"?\n\n'
        + '  It holds back new tasks until this loop is closed:\n'
        + '  - "Ship checkout"\n'
        + '  Reason from codex: "In the way."',
      options: { yes: 'Yes, turn it off', no: 'No, keep it on' },
    });
    expect(askAboutGate({ project: 'Shop', blockers: [], reason: 'Done.', askedBy: 'codex' }).message)
      .toContain('  No open loop is blocking it now.\n');
  });

  it('names at most ten loops, and counts the rest', () => {
    const many = Array.from({ length: 12 }, (_, index) => ({ loopUid: `${index}`, title: `Loop ${index + 1}` }));
    const { message } = askAboutGate({ project: 'Shop', blockers: many, reason: 'x', askedBy: 'codex' });
    expect(message).toContain('until these 12 loops are closed:');
    expect(message).toContain('  - "Loop 10"\n  - and 2 more\n');
    expect(message).not.toContain('Loop 11');
  });

  it('asks about a bypass', () => {
    expect(askAboutBypass({ project: 'Shop', blockers })).toEqual({
      message: 'Let urgent safety work past the gate of "Shop"?\n\n'
        + '  It holds back new tasks until this loop is closed:\n'
        + '  - "Ship checkout"',
      options: { yes: 'Yes, let it through', no: 'No, respect the gate' },
    });
  });
});

describe('converting', () => {
  it('says what the project becomes and that its gate goes off', () => {
    expect(askAboutConversion({ project: 'Shop', targetType: 'brain_context', gateIsOn: true, reason: 'Only lessons.', askedBy: 'codex' })).toEqual({
      message: 'Turn "Shop" from a work project into a brain?\n\n'
        + '  A brain holds lessons and preferences, and takes no open work.\n'
        + '  Its gate is on now and will be off.\n'
        + '  Reason from codex: "Only lessons."',
      options: { yes: 'Yes, convert it', no: 'No, leave it as it is' },
    });
    expect(askAboutConversion({ project: 'Notes', targetType: 'work_project', gateIsOn: false, reason: 'x', askedBy: 'codex' }).message)
      .toBe('Turn "Notes" from a brain into a work project?\n\n'
        + '  A work project can have open loops and tasks.\n'
        + '  Reason from codex: "x"');
  });
});
