import { describe, expect, it } from 'vitest';
import type { DedicatedLoopClosure } from '@the-vault/core';
import { howToCloseDedicatedLoop } from './loop-replies.js';

function closure(overrides: Partial<DedicatedLoopClosure> = {}): DedicatedLoopClosure {
  return {
    loopUid: 'vl_1',
    title: 'Ship checkout',
    state: 'open',
    version: 3,
    outcome: 'fixed',
    closureCriteria: 'A paid test order.',
    needsVerification: true,
    missingEvidence: { problem: 'Fixed resolution lacks evidence', acceptedKinds: ['test', 'deployment'] },
    ...overrides,
  };
}

describe('howToCloseDedicatedLoop', () => {
  it('asks for evidence first, then the closing call', () => {
    const { steps } = howToCloseDedicatedLoop(closure());
    expect(steps).toHaveLength(2);
    expect(steps[0]).toContain('vault_add_loop_evidence');
    expect(steps[0]).toContain('expected_version: 3');
    expect(steps[0]).toContain('transition_to_verification: true');
    expect(steps[0]).toContain('test, deployment');
    expect(steps[1]).toContain('vault_resolve_open_loop');
    expect(steps[1]).toContain('the version step 1 returns');
  });

  it('goes straight to closing when nothing is missing', () => {
    const { steps } = howToCloseDedicatedLoop(closure({
      state: 'verification_needed', needsVerification: false, missingEvidence: null,
    }));
    expect(steps).toHaveLength(1);
    expect(steps[0]).toContain('vault_resolve_open_loop');
    expect(steps[0]).toContain('expected_version: 3');
  });

  it('names the other loop for a duplicate', () => {
    const { steps } = howToCloseDedicatedLoop(closure({
      outcome: 'duplicate',
      needsVerification: false,
      missingEvidence: { problem: 'Lacks canonical loop', acceptedKinds: ['source'] },
    }));
    expect(steps[0]).toContain("the other loop's ID");
    expect(steps[0]).not.toContain('transition_to_verification');
    expect(steps[1]).toContain('duplicate_of_loop_uid');
  });
});
