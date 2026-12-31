// ============================================================================
// Vault — Dedicated Loop Closure
// Says what a dedicated loop still needs before it can be closed. Changes
// nothing, and uses the same evidence rules as closing does.
// ============================================================================

import { eq } from 'drizzle-orm';
import { openLoops } from '../database/schema.js';
import { OpenLoopServiceError } from './open-loop-errors.js';
import { findEvidenceGap, requireOpenLoop } from './open-loop.service.js';
import type { LoopOutcome } from '../rules/controlled-values.js';
import type { DedicatedLoopClosure } from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

export function isDedicatedLoop(db: DB, uid: string): boolean {
  return db.select({ id: openLoops.id }).from(openLoops).where(eq(openLoops.loopUid, uid)).get() !== undefined;
}

export function describeLoopClosure(db: DB, loopUid: string, outcome: LoopOutcome): DedicatedLoopClosure {
  const loop = requireOpenLoop(db, loopUid);
  if (loop.state === 'resolved') {
    throw new OpenLoopServiceError('LOOP_ALREADY_RESOLVED', `Loop ${loopUid} is already resolved`);
  }

  return {
    loopUid,
    title: loop.title,
    state: loop.state,
    version: loop.version,
    outcome,
    closureCriteria: loop.closureCriteria,
    needsVerification: loop.state === 'snoozed' || (outcome === 'fixed' && loop.state !== 'verification_needed'),
    missingEvidence: findEvidenceGap(db, loop, outcome),
  };
}

/** Closing a dedicated loop as if it were a memory would skip its evidence. */
export function refuseClosingWithoutEvidence(db: DB, loopUid: string, outcome: LoopOutcome): never {
  const closure = describeLoopClosure(db, loopUid, outcome);
  throw new OpenLoopServiceError(
    'DEDICATED_LOOP_NEEDS_EVIDENCE',
    `"${closure.title}" is a dedicated loop. It is closed with evidence, not like a memory. Nothing was changed.`,
    { closure },
  );
}
