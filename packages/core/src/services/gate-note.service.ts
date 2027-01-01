// ============================================================================
// Vault — Gate Note
// A project's gate asks agents to finish its open dedicated loops before other
// work. It can't stop an agent, so it is said at the start of every session.
// ============================================================================

import { quote } from '../utils/quote.js';
import { rankOpenLoops } from './open-loop-reader.service.js';
import { findProjectRow } from './project-lookup.service.js';
import type { ActiveGate } from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

const MOST_LOOPS_NAMED = 5;

/** The gate of a project with the loops it asks for, or nothing while it is off. */
export function readActiveGate(db: DB, project: string): ActiveGate | undefined {
  const row = findProjectRow(db, project);
  if (row?.lifecycleState !== 'gate_active') return undefined;

  const { loops, snoozed } = rankOpenLoops(db, row.name, 'dedicated');
  return {
    project: row.name,
    loops: loops.slice(0, MOST_LOOPS_NAMED).map(({ itemUid, title }) => ({ loopUid: itemUid, title })),
    openLoops: loops.length,
    snoozedLoops: snoozed,
  };
}

/** What to tell an agent. A gate without an open loop asks for nothing. */
export function describeActiveGate({ project, loops, openLoops, snoozedLoops }: ActiveGate): string {
  const gate = `The gate of ${quote(project)} is on`;
  if (openLoops === 0) {
    return snoozedLoops > 0
      ? `${gate}, but its ${snoozedLoops === 1 ? 'open dedicated loop is' : `${snoozedLoops} open dedicated loops are`} snoozed, so there is nothing to finish now.`
      : `${gate}, but it has no open dedicated loop, so there is nothing to finish first. `
        + 'Tell the user that it can be turned off. Only they can do that.';
  }

  const named = loops.map(({ loopUid, title }) => `${quote(title)} (${loopUid})`).join(', ');
  const unnamed = openLoops - loops.length;
  return `${gate}: finish ${openLoops === 1 ? 'this dedicated loop' : `these ${openLoops} dedicated loops`} before you start other work: `
    + `${named}${unnamed > 0 ? ` and ${unnamed} more` : ''}. `
    + 'If the user asks for something else, tell them about the gate first. Only they can turn it off.';
}
