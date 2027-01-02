// ============================================================================
// Vault — Loop Mark
// A memory becomes an open loop only when someone says so, and only when it
// says what is left to do. Otherwise nobody could finish it.
// ============================================================================

import type { MemoryItem } from '../types/index.js';
import { canBeOpen } from './open-loop-reader.service.js';

/** For someone who marks a memory, or changes its status. */
export function refuseEmptyLoop({ openLoop, status, nextSteps }: Pick<MemoryItem, 'openLoop' | 'status' | 'nextSteps'>): void {
  if (!openLoop || !canBeOpen(status) || nextSteps.length > 0) return;
  throw new Error(
    'open_loop: an open loop needs a next step that says what is left to do. '
    + 'When nothing is left, close it with vault_resolve_loop.',
  );
}

/** For someone who marks a memory. A closed one keeps its mark, but can't get one. */
export function refuseClosedLoop({ status }: Pick<MemoryItem, 'status'>): void {
  if (canBeOpen(status)) return;
  throw new Error(`open_loop: only a memory with the status active or stale can be an open loop, and this one is ${status}.`);
}
