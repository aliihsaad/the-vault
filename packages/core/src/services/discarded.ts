// ============================================================================
// Vault — Discarded Memories
// Archived or waiting for deletion: someone set it aside. It stays out of
// sight unless it is asked for by its ID or found in a search.
// ============================================================================

import { notInArray } from 'drizzle-orm';
import { memoryItems } from '../database/schema.js';

const DISCARDED_STATUSES = ['archived', 'pending_delete'];

export function isDiscarded({ status }: { status: string }): boolean {
  return DISCARDED_STATUSES.includes(status);
}

/** The same rule for a query on memory_items. */
export const NOT_DISCARDED = notInArray(memoryItems.status, DISCARDED_STATUSES);
