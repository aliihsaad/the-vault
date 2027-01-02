// ============================================================================
// Vault — Promotion Suggestion Service
// Heavy use hints that a memory matters. It becomes a proposal in the review
// queue; only an accepted proposal promotes.
// ============================================================================

import { and, eq, isNotNull, ne } from 'drizzle-orm';
import { activityLogs, memoryItems, projectProposals } from '../database/schema.js';
import { countDeclaredReferences, MANY_REFERENCES } from './memory-references.js';
import { canBePromoted } from './promotion.service.js';
import { createProjectProposal, listProjectProposals } from './proposal.service.js';
import type { ProjectProposal, ProjectProposalPayload } from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

/** Uses from which a memory is worth asking about. */
const MANY_USES = 10;
/** More than this and nobody reads the queue. */
const MAX_WAITING = 10;

interface Candidate {
  itemUid: string;
  title: string;
  project: string;
  useCount: number;
  referenceCount: number;
}

/** Fill the queue with the strongest candidates that nobody has decided about yet. */
export function suggestPromotions(db: DB, logsPath: string): ProjectProposal[] {
  const waiting = listProjectProposals(db, { status: 'pending', proposalType: 'promotion', limit: MAX_WAITING });
  const free = MAX_WAITING - waiting.length;
  if (free <= 0) return [];

  return listCandidates(db)
    .sort((left, right) => strength(right) - strength(left))
    .slice(0, free)
    // The queue shows the newest first, so the strongest goes in last.
    .reverse()
    .map((candidate) => createProjectProposal(db, logsPath, {
      project: candidate.project,
      payload: {
        type: 'promotion',
        itemUid: candidate.itemUid,
        title: candidate.title,
        useCount: candidate.useCount,
        referenceCount: candidate.referenceCount,
      },
      rationale: explain(candidate),
      evidenceItemUids: [candidate.itemUid],
      createdBy: 'system',
    }))
    .reverse();
}

function listCandidates(db: DB): Candidate[] {
  const references = countDeclaredReferences(db);
  const decided = listDecidedItemUids(db);

  return db
    .select({
      itemUid: memoryItems.itemUid,
      title: memoryItems.title,
      project: memoryItems.project,
      status: memoryItems.status,
      promoted: memoryItems.promoted,
      useCount: memoryItems.useCount,
    })
    .from(memoryItems)
    .where(eq(memoryItems.promoted, false))
    .all()
    .filter((row) => canBePromoted(row) && !decided.has(row.itemUid))
    .map(({ itemUid, title, project, useCount }) => ({
      itemUid,
      title,
      project,
      useCount,
      referenceCount: references.get(itemUid) ?? 0,
    }))
    .filter((candidate) => strength(candidate) >= 1);
}

/**
 * Memories someone already decided about: a suggestion that is waiting or was
 * answered, or a demotion. A withdrawn suggestion was never answered.
 */
function listDecidedItemUids(db: DB): Set<string> {
  const suggested = db
    .select({ payload: projectProposals.payloadJson })
    .from(projectProposals)
    .where(and(eq(projectProposals.proposalType, 'promotion'), ne(projectProposals.status, 'superseded')))
    .all()
    .map((row) => (JSON.parse(row.payload) as Extract<ProjectProposalPayload, { type: 'promotion' }>).itemUid);
  const demoted = db
    .select({ itemUid: activityLogs.targetItemId })
    .from(activityLogs)
    .where(and(eq(activityLogs.actionType, 'demote'), isNotNull(activityLogs.targetItemId)))
    .all()
    .map((row) => row.itemUid!);
  return new Set([...suggested, ...demoted]);
}

/** 1 or more means worth asking about. */
function strength({ useCount, referenceCount }: Candidate): number {
  return Math.max(useCount / MANY_USES, referenceCount / MANY_REFERENCES);
}

function explain({ useCount, referenceCount }: Candidate): string {
  const used = `Used ${useCount} times`;
  const referred = `${referenceCount} other memories refer to it`;
  if (referenceCount < MANY_REFERENCES) return `${used}.`;
  return useCount < MANY_USES ? `${referred}.` : `${used}, and ${referred}.`;
}
