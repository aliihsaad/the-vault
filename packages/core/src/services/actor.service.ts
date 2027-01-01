// ============================================================================
// Vault — Actors
// Who does something. An agent works on the user's behalf under its own name.
// Decisions that can't be undone, or that loosen a rule the user set, are the
// user's: only someone who really asked them may act with userActor().
// ============================================================================

import { getOpenLoopInstallationDefaults } from './open-loop-policy.service.js';
import { OpenLoopServiceError } from './open-loop-errors.js';
import type { ActorContext } from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

/** The user, after they answered. `answeredIn` is where, such as `codex` or `desktop`. */
export function userActor(db: DB, answeredIn: string): ActorContext {
  const { actor } = getOpenLoopInstallationDefaults(db);
  return { actorUid: actor.actorUid, actorKind: 'user', roles: ['owner'], answeredIn };
}

/** An agent, named after its client, such as `claude-code`. */
export function agentActor(db: DB, client: string): ActorContext {
  const { actor } = getOpenLoopInstallationDefaults(db);
  return { actorUid: client, actorKind: 'agent', roles: ['agent'], onBehalfOf: actor.actorUid };
}

/** Refuses anyone but the user. `what` completes "Only the user can …". */
export function requireUser(actor: ActorContext, what: string): void {
  if (actor.actorKind === 'user') return;
  throw new OpenLoopServiceError(
    'USER_DECISION_REQUIRED',
    `Only the user can ${what}. ${actor.actorUid} has to ask them first.`,
    { actorUid: actor.actorUid, actorKind: actor.actorKind },
  );
}

/** For the record of a decision: where the user answered, if they did. */
export function answerOrigin(actor: ActorContext): { answeredIn?: string } {
  return actor.answeredIn ? { answeredIn: actor.answeredIn } : {};
}
