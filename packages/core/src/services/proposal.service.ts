// ============================================================================
// Vault — Project Proposal Service
// Suggestions that wait for the user: from the project review, from heavy use
// of a memory, and from clients that can't ask the user themselves.
// ============================================================================

import { and, desc, eq, inArray } from 'drizzle-orm';
import { memoryItems, projectProposals, projectRelationships } from '../database/schema.js';
import { now } from '../utils/datetime.js';
import { generateProposalUid } from '../utils/uid.js';
import {
  PROPOSAL_TYPES,
  PROPOSAL_STATUSES,
  type ProposalStatus,
  type ProposalType,
} from '../rules/controlled-values.js';
import { logActivity } from './log.service.js';
import { answerOrigin, requireUser } from './actor.service.js';
import { mergeProject } from './project-merge.service.js';
import { addProjectRelationship, updateProjectDescription } from './project.service.js';
import { parseProposalPayload } from './proposal-payload.js';
import { canBePromoted, promoteMemory } from './promotion.service.js';
import type {
  CreateProjectProposalInput,
  DecideProjectProposalInput,
  DecideProjectProposalResult,
  FindProjectProposalsQuery,
  MergeProjectResult,
  ProjectProposal,
  ProjectProposalPayload,
} from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

// ---------------------------------------------------------------------------
// Create
// ---------------------------------------------------------------------------

/**
 * Suggest something for the user to decide. Doesn't ask twice:
 *  - description: replaces one that is waiting for the same project.
 *  - relationship: returns the one that is waiting or was answered.
 *  - merge, promotion: returns the one that is waiting. Whether to suggest one
 *    that was rejected is up to the caller: the user may have asked for it.
 */
export function createProjectProposal(
  db: DB,
  logsPath: string,
  input: CreateProjectProposalInput,
): ProjectProposal {
  const payload = input.payload;
  const timestamp = now();

  if (payload.type === 'description') {
    supersedePendingDescriptions(db, input.project);
    return insertProposal(db, logsPath, input, payload, 'pending', timestamp);
  }

  const known = findSuggestion(db, payload, payload.type === 'relationship' ? ANSWERED_OR_WAITING : ['pending']);
  if (known) return known;

  // Already there: record it as accepted so the history reflects reality.
  const isDone = payload.type === 'relationship'
    && relationshipAlreadyApplied(db, payload.sourceProject, payload.targetProject, payload.linkType);
  return insertProposal(db, logsPath, input, payload, isDone ? 'accepted' : 'pending', timestamp);
}

const ANSWERED_OR_WAITING: ProposalStatus[] = ['pending', 'accepted', 'rejected'];

type SuggestionBetween = Exclude<ProjectProposalPayload, { type: 'description' }>;

function findSuggestion(
  db: DB,
  payload: SuggestionBetween,
  statuses: ProposalStatus[],
): ProjectProposal | null {
  const row = db
    .select()
    .from(projectProposals)
    .where(and(eq(projectProposals.proposalType, payload.type), inArray(projectProposals.status, statuses)))
    .orderBy(desc(projectProposals.id))
    .all()
    .find((candidate) => isSameSuggestion(parseProposalPayload(candidate.payloadJson), payload));
  return row ? mapRow(row) : null;
}

function isSameSuggestion(left: ProjectProposalPayload | null, right: SuggestionBetween): boolean {
  if (left?.type === 'promotion' && right.type === 'promotion') return left.itemUid === right.itemUid;
  if (left?.type === 'relationship' && right.type === 'relationship') {
    return isSamePair(left, right) && left.linkType === right.linkType;
  }
  return left?.type === 'merge' && right.type === 'merge' && isSamePair(left, right);
}

interface ProjectPair {
  sourceProject: string;
  targetProject: string;
}

function isSamePair(left: ProjectPair, right: ProjectPair): boolean {
  return left.sourceProject === right.sourceProject && left.targetProject === right.targetProject;
}

// ---------------------------------------------------------------------------
// What the review leaves alone
// ---------------------------------------------------------------------------

/** Whether merging these two is waiting for an answer or was turned down, in either direction. */
export function isMergeSettledOrWaiting(db: DB, one: string, other: string): boolean {
  return [[one, other], [other, one]].some(([sourceProject, targetProject]) =>
    findSuggestion(db, { type: 'merge', sourceProject: sourceProject!, targetProject: targetProject! }, ['pending', 'rejected']));
}

export function wasDescriptionRejected(db: DB, project: string): boolean {
  return db
    .select({ id: projectProposals.id })
    .from(projectProposals)
    .where(and(
      eq(projectProposals.project, project),
      eq(projectProposals.proposalType, 'description'),
      eq(projectProposals.status, 'rejected'),
    ))
    .get() !== undefined;
}

function insertProposal(
  db: DB,
  logsPath: string,
  input: CreateProjectProposalInput,
  payload: ProjectProposalPayload,
  status: ProposalStatus,
  timestamp: string,
): ProjectProposal {
  const proposalUid = generateProposalUid();
  db.insert(projectProposals)
    .values({
      proposalUid,
      project: input.project,
      proposalType: payload.type,
      payloadJson: JSON.stringify(payload),
      rationale: input.rationale ?? null,
      confidence: input.confidence ?? null,
      status,
      sourceTaskUid: input.sourceTaskUid ?? null,
      evidenceItemUidsJson: JSON.stringify(input.evidenceItemUids ?? []),
      createdBy: input.createdBy,
      decidedBy: status === 'pending' ? null : input.createdBy,
      decidedAt: status === 'pending' ? null : timestamp,
      decisionNote: status === 'pending'
        ? null
        : 'Auto-recorded as accepted (relationship already existed)',
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .run();

  const row = db
    .select()
    .from(projectProposals)
    .where(eq(projectProposals.proposalUid, proposalUid))
    .get();
  const proposal = mapRow(row!);

  logActivity(db, logsPath, {
    timestamp,
    sourceClient: input.createdBy,
    project: input.project,
    actionType: 'proposal_create',
    targetItemId: proposalUid,
    status: 'success',
    aiUsed: false,
    message: `Created ${payload.type} proposal for ${input.project}`,
    metadata: { proposalType: payload.type, status },
  });

  return proposal;
}

function supersedePendingDescriptions(db: DB, project: string): void {
  const pending = db
    .select()
    .from(projectProposals)
    .where(
      and(
        eq(projectProposals.project, project),
        eq(projectProposals.proposalType, 'description'),
        eq(projectProposals.status, 'pending'),
      ),
    )
    .all();
  if (pending.length === 0) return;

  const timestamp = now();
  db.update(projectProposals)
    .set({
      status: 'superseded',
      decidedAt: timestamp,
      decisionNote: 'Superseded by a newer description proposal',
      updatedAt: timestamp,
    })
    .where(
      inArray(
        projectProposals.id,
        pending.map((p) => p.id),
      ),
    )
    .run();
}

/**
 * Withdraw suggestions whose memory is gone, discarded or already promoted.
 * Checked when the queue is read, so it holds whichever way the memory changed.
 */
function withdrawOutdatedPromotions(db: DB): void {
  const outdated = listPendingPromotions(db).filter(({ itemUid }) => {
    const memory = db.select().from(memoryItems).where(eq(memoryItems.itemUid, itemUid)).get();
    return !memory || !canBePromoted(memory);
  });
  if (outdated.length === 0) return;

  const timestamp = now();
  db.update(projectProposals)
    .set({
      status: 'superseded',
      decidedAt: timestamp,
      decisionNote: 'Withdrawn: the memory was promoted, archived or deleted',
      updatedAt: timestamp,
    })
    .where(and(
      eq(projectProposals.status, 'pending'),
      inArray(projectProposals.id, outdated.map(({ row }) => row.id)),
    ))
    .run();
}

function listPendingPromotions(db: DB): Array<{ row: typeof projectProposals.$inferSelect; itemUid: string }> {
  return db
    .select()
    .from(projectProposals)
    .where(and(eq(projectProposals.proposalType, 'promotion'), eq(projectProposals.status, 'pending')))
    .all()
    .flatMap((row) => {
      const payload = parseProposalPayload(row.payloadJson);
      return payload?.type === 'promotion' ? [{ row, itemUid: payload.itemUid }] : [];
    });
}

function relationshipAlreadyApplied(
  db: DB,
  source: string,
  target: string,
  linkType: string,
): boolean {
  const existing = db
    .select()
    .from(projectRelationships)
    .where(
      and(
        eq(projectRelationships.sourceProject, source),
        eq(projectRelationships.targetProject, target),
        eq(projectRelationships.linkType, linkType),
      ),
    )
    .get();
  return Boolean(existing);
}

// ---------------------------------------------------------------------------
// Read
// ---------------------------------------------------------------------------

export function listProjectProposals(
  db: DB,
  query: FindProjectProposalsQuery = {},
): ProjectProposal[] {
  withdrawOutdatedPromotions(db);

  const conditions = [];
  if (query.project) conditions.push(eq(projectProposals.project, query.project));
  if (query.status) conditions.push(eq(projectProposals.status, query.status));
  if (query.proposalType) conditions.push(eq(projectProposals.proposalType, query.proposalType));

  const baseQuery = db.select().from(projectProposals);
  const filtered = conditions.length > 0 ? baseQuery.where(and(...conditions)) : baseQuery;
  const rows = filtered
    .orderBy(desc(projectProposals.createdAt), desc(projectProposals.id))
    .limit(query.limit ?? 50)
    .all();
  return rows.map(mapRow);
}

export function getProjectProposal(db: DB, proposalUid: string): ProjectProposal | null {
  withdrawOutdatedPromotions(db);
  const row = db
    .select()
    .from(projectProposals)
    .where(eq(projectProposals.proposalUid, proposalUid))
    .get();
  return row ? mapRow(row) : null;
}

// ---------------------------------------------------------------------------
// Decide (accept / reject)
// ---------------------------------------------------------------------------

/**
 * Record what the user decided. On accept, it is applied first, so a suggestion
 * that can't be carried out keeps waiting and `error` says why.
 */
export function decideProjectProposal(
  db: DB,
  vaultRoot: string,
  logsPath: string,
  input: DecideProjectProposalInput,
): DecideProjectProposalResult {
  requireUser(input.actor, 'decide about a suggestion');
  withdrawOutdatedPromotions(db);

  const row = db
    .select()
    .from(projectProposals)
    .where(eq(projectProposals.proposalUid, input.proposalUid))
    .get();
  if (!row) throw new Error(`Proposal not found: ${input.proposalUid}`);
  if (row.status !== 'pending') throw new Error(`Proposal already decided: ${row.status}`);

  if (input.decision === 'reject') {
    const proposal = recordDecision(db, row, 'rejected', input);
    logDecision(db, logsPath, row, input, `Rejected ${row.proposalType} proposal for ${row.project}`);
    return { proposal, applied: false };
  }

  let merge: MergeProjectResult | undefined;
  try {
    merge = applyProposal(db, vaultRoot, logsPath, row, input);
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    logDecision(db, logsPath, row, input, `Failed to apply ${row.proposalType} proposal: ${error}`, 'failure');
    return { proposal: mapRow(row), applied: false, error };
  }
  const proposal = recordDecision(db, row, 'accepted', input);
  logDecision(db, logsPath, row, input, `Accepted ${row.proposalType} proposal for ${row.project}`);
  return { proposal, applied: true, ...(merge && { merge }) };
}

type ProposalRow = typeof projectProposals.$inferSelect;

function applyProposal(
  db: DB,
  vaultRoot: string,
  logsPath: string,
  row: ProposalRow,
  { actor, expected }: DecideProjectProposalInput,
): MergeProjectResult | undefined {
  const payload = parseProposalPayload(row.payloadJson);
  if (!payload) throw new Error(`Proposal ${row.proposalUid} has invalid payload_json`);

  switch (payload.type) {
    case 'description':
      if (!updateProjectDescription(db, row.project, payload.description)) {
        throw new Error(`Project not found: ${row.project}`);
      }
      return undefined;
    case 'relationship':
      addProjectRelationship(db, { ...payload, createdBy: 'user' });
      return undefined;
    case 'merge':
      return mergeProject(db, vaultRoot, logsPath, { ...payload, actor, expected });
    case 'promotion':
      if (!promoteMemory(db, logsPath, payload.itemUid, 'user')) throw new Error(`Memory not found: ${payload.itemUid}`);
      return undefined;
  }
}

function recordDecision(
  db: DB,
  row: ProposalRow,
  status: 'accepted' | 'rejected',
  { decisionNote }: DecideProjectProposalInput,
): ProjectProposal {
  const timestamp = now();
  return mapRow(db.update(projectProposals)
    .set({
      status,
      decidedBy: 'user',
      decidedAt: timestamp,
      decisionNote: decisionNote ?? null,
      updatedAt: timestamp,
    })
    .where(eq(projectProposals.id, row.id))
    .returning()
    .get());
}

function logDecision(
  db: DB,
  logsPath: string,
  row: ProposalRow,
  { decision, actor }: DecideProjectProposalInput,
  message: string,
  status: 'success' | 'failure' = 'success',
): void {
  logActivity(db, logsPath, {
    sourceClient: 'user',
    project: row.project,
    actionType: decision === 'accept' ? 'proposal_accept' : 'proposal_reject',
    targetItemId: row.proposalUid,
    status,
    aiUsed: false,
    message,
    metadata: { proposalType: row.proposalType, ...answerOrigin(actor) },
  });
}

// ---------------------------------------------------------------------------
// Mappers / guards
// ---------------------------------------------------------------------------

function isProposalType(value: string): value is ProposalType {
  return (PROPOSAL_TYPES as readonly string[]).includes(value);
}

function isProposalStatus(value: string): value is ProposalStatus {
  return (PROPOSAL_STATUSES as readonly string[]).includes(value);
}

function safeParseEvidence(json: string): string[] {
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed) && parsed.every((v) => typeof v === 'string')) {
      return parsed;
    }
  } catch {
    // fall through
  }
  return [];
}

function mapRow(row: typeof projectProposals.$inferSelect): ProjectProposal {
  const proposalType: ProposalType = isProposalType(row.proposalType) ? row.proposalType : 'description';
  const status: ProposalStatus = isProposalStatus(row.status) ? row.status : 'pending';
  const payload = parseProposalPayload(row.payloadJson) ?? { type: 'description', description: '' };
  return {
    id: row.id,
    proposalUid: row.proposalUid,
    project: row.project,
    proposalType,
    payload,
    rationale: row.rationale,
    confidence: row.confidence,
    status,
    sourceTaskUid: row.sourceTaskUid,
    evidenceItemUids: safeParseEvidence(row.evidenceItemUidsJson),
    createdBy: row.createdBy,
    decidedBy: row.decidedBy,
    decidedAt: row.decidedAt,
    decisionNote: row.decisionNote,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
