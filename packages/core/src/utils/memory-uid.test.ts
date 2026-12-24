import { describe, expect, it } from 'vitest';
import { extractMemoryUidTokens } from './memory-uid.js';

describe('extractMemoryUidTokens', () => {
  it('keeps a trailing dash or underscore that belongs to the UID', () => {
    expect(extractMemoryUidTokens('recall vm_POWZYLCNmR8vNnv- please')).toEqual(['vm_POWZYLCNmR8vNnv-']);
    expect(extractMemoryUidTokens('see vm_POWZYLCNmR8vNnv_.')).toEqual(['vm_POWZYLCNmR8vNnv_']);
  });

  it('leaves out punctuation around a UID', () => {
    expect(extractMemoryUidTokens('(vm_6W5eiOnZ7P1EX1kp), "vm_-wkwx67j33XDx2aE".')).toEqual([
      'vm_6W5eiOnZ7P1EX1kp',
      'vm_-wkwx67j33XDx2aE',
    ]);
  });

  it('finds a UID that runs into the following text', () => {
    expect(extractMemoryUidTokens('vm_6W5eiOnZ7P1EX1kp-based plan')).toContain('vm_6W5eiOnZ7P1EX1kp');
    expect(extractMemoryUidTokens('vm_6W5eiOnZ7P1EX1kp-- the handoff')).toContain('vm_6W5eiOnZ7P1EX1kp');
  });

  it('still finds early hand-written UIDs that are longer than generated ones', () => {
    expect(extractMemoryUidTokens('vm_xk9m2qTaskAgentPlan')).toContain('vm_xk9m2qTaskAgentPlan');
    expect(extractMemoryUidTokens('vm_xk9m2qTaskAgentPlan-- the handoff')).toContain('vm_xk9m2qTaskAgentPlan');
  });
});
