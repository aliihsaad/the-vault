import type { ProjectMergePlan, ProjectProposal } from '@the-vault/core';
import { describe, expect, it } from 'vitest';
import { askAboutConversion, askAboutDeletion, askAboutMerge, askAboutSuggestion } from './questions.js';

const memory = { itemUid: 'vm_1', title: 'Zebra migration', memoryType: 'decision' as const, project: 'Shop', status: 'archived', referencedBy: 0 };
const plan: ProjectMergePlan = {
  sourceProject: 'shop-old',
  targetProject: 'Shop',
  projectType: 'work_project',
  memories: 3,
  relationships: 0,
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
      relationships: 4,
      folders: { moved: ['/new'], dropped: ['/old'] },
    });
    expect(message).toContain('  1 memory and 4 links to other projects move.\n');
    expect(message).toContain('  "Shop" takes over the folder "/new".\n');
    expect(message).toContain('  Vault forgets the folder "/old": "Shop" has its own. The folder itself stays.\n');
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

describe('converting', () => {
  it('says what the project becomes', () => {
    expect(askAboutConversion({ project: 'Shop', targetType: 'brain_context', reason: 'Only lessons.', askedBy: 'codex' })).toEqual({
      message: 'Turn "Shop" from a work project into a brain?\n\n'
        + '  A brain holds lessons and preferences, and takes no open work.\n'
        + '  Reason from codex: "Only lessons."',
      options: { yes: 'Yes, convert it', no: 'No, leave it as it is' },
    });
    expect(askAboutConversion({ project: 'Notes', targetType: 'work_project', reason: 'x', askedBy: 'codex' }).message)
      .toBe('Turn "Notes" from a brain into a work project?\n\n'
        + '  A work project can have open loops.\n'
        + '  Reason from codex: "x"');
  });
});
