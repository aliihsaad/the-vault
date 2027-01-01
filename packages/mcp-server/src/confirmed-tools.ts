// ============================================================================
// Vault — Tools the User Confirms
// Deleting, merging and answering suggestions. Vault asks the user itself; the
// agent only says what it is about.
// ============================================================================

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { describeProjectMerge, type MergeProjectResult, type ProjectMergePlan, type ProjectProposal, type Vault } from '@the-vault/core';
import { z } from 'zod';
import { clientName } from './actor.js';
import { askAboutDeletion, askAboutMerge, askAboutSuggestion, type SuggestionQuestion } from './questions.js';
import { describeError, toolError } from './tool-errors.js';
import { askForDecision, notDone, refused, waitingForUser, type Session } from './user-decision.js';

const IN_PROPOSALS = 'It is in the desktop app, under Reviews, Proposals.';

export function registerConfirmedTools(
  server: McpServer,
  vault: Vault,
  briefProposal: (proposal: ProjectProposal) => object,
): void {
  server.tool(
    'vault_confirm_delete',
    'Delete memories for good, with their files. Vault shows the user the titles and asks them itself, so don\'t ask first. Only for memories that are archived or in pending_delete. If the client can\'t show questions, they wait in the desktop app instead: the reply says which.',
    {
      item_uids: z.array(z.string().min(1)).min(1).max(20).describe('Memories to delete, 1 to 20. One question covers them all'),
    },
    async (args, call) => replying(() => confirmDeletion({ server, vault, call }, args.item_uids)),
  );

  server.tool(
    'vault_merge_project',
    'Move everything in one project into another existing one of the same kind, and remove the first. Vault shows the user what will happen and asks them itself. Use dry_run to see the same preview without asking. If the client can\'t show questions, it becomes a suggestion in the desktop app: the reply says which.',
    {
      source_project: z.string().min(1).describe('Project to merge from. It is removed'),
      target_project: z.string().min(1).describe('Project to merge into. It has to exist'),
      dry_run: z.boolean().optional().describe('Only return what would happen (default: false)'),
    },
    async (args, call) => replying(() => (args.dry_run
      ? success(briefPlan(vault.previewProjectMerge(args.source_project, args.target_project)), { dry_run: true })
      : confirmMerge({ server, vault, call }, args.source_project, args.target_project))),
  );

  server.tool(
    'vault_decide_project_proposal',
    'Let the user answer a waiting suggestion. Vault shows it to them and they pick accept, reject or later; you can\'t answer for them. An accepted one is carried out at once: the description is set, the relationship added, the projects merged or the memory promoted. A rejected one is not suggested again.',
    {
      proposal_uid: z.string().min(1).describe('The proposal UID (from vault_list_project_proposals)'),
    },
    async (args, call) => replying(() => answerSuggestion({ server, vault, call }, args.proposal_uid, briefProposal)),
  );
}

async function confirmDeletion(session: Session, itemUids: string[]) {
  const { vault, server } = session;
  const unchanged = 'Nothing was deleted.';
  const decision = await askForDecision(session, {
    question: () => askAboutDeletion(vault.previewMemoryDeletion(itemUids)),
    unchanged,
    elsewhere: 'They can also decide in the desktop app: a memory whose status is set to pending_delete with vault_update_memory shows there under Reviews, Pending deletes.',
  });
  if (decision.picked === null) return decision.reply;
  if (decision.picked === 'no') return notDone(`The user said no. ${unchanged}`);
  if (decision.picked === 'cannot_ask') {
    const { items } = vault.previewMemoryDeletion(itemUids);
    for (const { itemUid, status } of items) {
      if (status !== 'pending_delete') vault.markMemoryPendingDelete(itemUid, clientName(server));
    }
    return waitingForUser(`${unchanged} The user can confirm it in the desktop app, under Reviews, Pending deletes.`, {
      pending_item_uids: items.map(({ itemUid }) => itemUid),
    });
  }

  const { deleted, referencesRemoved, filesWaiting } = vault.deleteMemories({
    itemUids, actor: decision.user, expected: decision.asked.fingerprint,
  });
  return success({
    deleted_item_uids: deleted,
    references_removed: referencesRemoved,
    files_waiting: filesWaiting,
    message: [
      `Deleted for good: ${deleted.length} ${deleted.length === 1 ? 'memory' : 'memories'}.`,
      filesWaiting.length > 0 && 'Some files could not be removed now. Vault tries again at its next start.',
      'Automatic backups made earlier still contain them until those backups are replaced.',
    ].filter(Boolean).join(' '),
  });
}

async function confirmMerge(session: Session, sourceProject: string, targetProject: string) {
  const { vault, server } = session;
  const unchanged = 'Nothing was merged.';
  const decision = await askForDecision(session, {
    question: () => askAboutMerge(vault.previewProjectMerge(sourceProject, targetProject)),
    unchanged,
    elsewhere: 'They can also do it in the desktop app: deleting a project there asks where its memories should go.',
  });
  if (decision.picked === null) return decision.reply;
  if (decision.picked === 'no') return notDone(`The user said no. ${unchanged}`);
  if (decision.picked === 'cannot_ask') {
    const plan = vault.previewProjectMerge(sourceProject, targetProject);
    const { proposalUid } = vault.createProjectProposal({
      project: plan.sourceProject,
      payload: { type: 'merge', sourceProject: plan.sourceProject, targetProject: plan.targetProject },
      createdBy: clientName(server),
    });
    return waitingForUser(`${unchanged} It is now a suggestion the user can accept in the desktop app, under Reviews, Proposals.`, {
      proposal_uid: proposalUid,
    });
  }

  return success(briefMerge(vault.mergeProject({
    sourceProject, targetProject, actor: decision.user, expected: decision.asked.fingerprint,
  })));
}

async function answerSuggestion(session: Session, proposalUid: string, brief: (proposal: ProjectProposal) => object) {
  const { vault } = session;
  const unchanged = 'The suggestion is still waiting.';
  const decision = await askForDecision(session, {
    question: () => readSuggestion(vault, proposalUid),
    unchanged,
    elsewhere: IN_PROPOSALS,
  });
  if (decision.picked === null) return decision.reply;
  if (decision.picked === 'cannot_ask') {
    return waitingForUser(`${unchanged} ${IN_PROPOSALS}`, { proposal_uid: proposalUid });
  }
  if (decision.picked === 'later') return notDone(`The user will decide later. ${unchanged} ${IN_PROPOSALS}`);

  const { proposal, applied, error, merge } = vault.decideProjectProposal({
    proposalUid, decision: decision.picked, actor: decision.user, expected: decision.asked.fingerprint,
  });
  if (error) return refused(`The user accepted, but it could not be carried out: ${error} ${unchanged}`);
  return success({ applied, proposal: brief(proposal), ...(merge && { merge: briefMerge(merge) }) });
}

function readSuggestion(vault: Vault, proposalUid: string): SuggestionQuestion {
  const proposal = vault.getProjectProposal(proposalUid);
  if (!proposal) throw new Error(`Proposal not found: ${proposalUid}`);
  if (proposal.status !== 'pending') throw new Error(`This suggestion isn't waiting any more: it is ${proposal.status}.`);

  const { payload } = proposal;
  if (payload.type === 'promotion') {
    return askAboutSuggestion(proposal, { memoryTitle: vault.getMemoryDetail(payload.itemUid, { countUse: false })?.title });
  }
  if (payload.type !== 'merge') return askAboutSuggestion(proposal);
  try {
    return askAboutSuggestion(proposal, { merge: vault.previewProjectMerge(payload.sourceProject, payload.targetProject) });
  } catch (error) {
    return askAboutSuggestion(proposal, { obstacle: describeError(error) });
  }
}

function briefPlan(plan: ProjectMergePlan) {
  return {
    source_project: plan.sourceProject,
    target_project: plan.targetProject,
    memories: plan.memories,
    dedicated_loops: plan.dedicatedLoops,
    open_dedicated_loops: plan.openDedicatedLoops,
    tasks: plan.tasks,
    relationships: plan.relationships,
    what_happens: describeProjectMerge(plan),
  };
}

function briefMerge(result: MergeProjectResult) {
  return {
    source_project: result.sourceProject,
    target_project: result.targetProject,
    source_project_deleted: true,
    moved_item_count: result.movedItemUids.length,
    moved_loop_uids: result.movedLoopUids,
    files_relocated: result.filesRelocated,
    files_missing: result.filesMissing,
    files_waiting: result.filesWaiting,
    folders_moved: result.folders.moved,
    folders_dropped: result.folders.dropped,
    rewritten_relationship_ids: result.rewrittenRelationshipIds,
    removed_relationship_ids: result.removedRelationshipIds,
    rewritten_task_uids: result.rewrittenTaskUids,
    rewritten_proposal_uids: result.rewrittenProposalUids,
    withdrawn_proposal_uids: result.withdrawnProposalUids,
    held_back_from_background_tasks: result.becomesHeldBack,
    backup_path: result.backupPath,
  };
}

function success(...parts: object[]) {
  const reply = Object.assign({ success: true }, ...parts) as object;
  return { content: [{ type: 'text' as const, text: JSON.stringify(reply, null, 2) }] };
}

async function replying<T>(run: () => T | Promise<T>) {
  try {
    return await run();
  } catch (error) {
    return toolError(error);
  }
}
