// ============================================================================
// Vault — Proposal Payload
// Reads what a stored suggestion proposes.
// ============================================================================

import type { ProjectProposalPayload } from '../types/index.js';

/** Null for a payload that can't be read. */
export function parseProposalPayload(json: string): ProjectProposalPayload | null {
  try {
    const parsed: unknown = JSON.parse(json);
    const isPayload = typeof parsed === 'object' && parsed !== null && 'type' in parsed && typeof parsed.type === 'string';
    return isPayload ? parsed as ProjectProposalPayload : null;
  } catch {
    return null;
  }
}
