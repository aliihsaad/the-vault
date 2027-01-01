import {
  describeProjectMerge,
  type AddLoopEvidenceInput,
  type AddProjectRelationshipInput,
  type ApprovalDecision,
  type ClassifyProjectInput,
  type ConvertProjectTypeInput,
  type CreateOpenLoopInput,
  type CreateTaskInput,
  type DecideProjectProposalInput,
  type EvaluateProjectGateInput,
  type MemoryUpdates,
  type MergeProjectInput,
  type ProjectMergePlan,
  type RecoverOpenLoopInput,
  type RequestLoopSnoozeInput,
  type ResolveLoopInput,
  type ResolveOpenLoopInput,
  type TransitionProjectLifecycleInput,
  type Vault,
} from '@the-vault/core';

export interface SnoozeAnswer {
  requestUid: string;
  loopUid: string;
  decision: ApprovalDecision;
  /** The loop's version in the request the user saw. */
  expectedVersion: number;
}

export type ProjectMergePreview = ProjectMergePlan & { whatHappens: string[] };

/** How the log and the history of a memory name the user. */
const BY_USER = 'user';

export type UserActions = ReturnType<typeof userActions>;

/**
 * What the user does in this app. Whoever uses it owns the vault, so the main
 * process says that it was them, whatever else the window sends.
 */
export function userActions(vault: Vault) {
  const user = () => vault.userActor('desktop');

  return {
    updateMemory: (itemUid: string, updates: MemoryUpdates) => vault.updateMemory(itemUid, updates, BY_USER),
    restoreMemoryVersion: (itemUid: string, versionId: number) => vault.restoreMemoryVersion(itemUid, versionId, BY_USER),
    promoteMemory: (itemUid: string) => vault.promoteMemory(itemUid, BY_USER),
    archiveMemory: (itemUid: string) => vault.archiveMemory(itemUid, BY_USER),
    resolveLoop: (input: ResolveLoopInput) => vault.resolveLoop(input, BY_USER),

    createOpenLoop: (input: Omit<CreateOpenLoopInput, 'creatingActor'>) => vault.createOpenLoop({ ...input, creatingActor: user() }),
    addLoopEvidence: (input: Omit<AddLoopEvidenceInput, 'actor'>) => vault.addLoopEvidence({ ...input, actor: user() }),
    resolveOpenLoop: (input: Omit<ResolveOpenLoopInput, 'verifier'>) => vault.resolveOpenLoop({ ...input, verifier: user() }),
    recoverOpenLoop: (input: Omit<RecoverOpenLoopInput, 'actor'>) => vault.recoverOpenLoop({ ...input, actor: user() }),
    requestLoopSnooze: (input: Omit<RequestLoopSnoozeInput, 'requester'>) => vault.requestLoopSnooze({ ...input, requester: user() }),
    decideLoopSnooze: ({ requestUid, loopUid, decision, expectedVersion }: SnoozeAnswer) => vault.decideLoopSnooze({
      requestUid,
      loopUid,
      decision,
      expectedVersion,
      reason: 'Answered in desktop',
      approver: user(),
      idempotencyKey: `${requestUid}:${decision}`,
    }),

    evaluateProjectGate: (input: Omit<EvaluateProjectGateInput, 'actor'>) => vault.evaluateProjectGate({ ...input, actor: user() }),
    transitionProjectLifecycle: (input: Omit<TransitionProjectLifecycleInput, 'actor'>) =>
      vault.transitionProjectLifecycle({ ...input, actor: user() }),
    classifyProject: (input: Omit<ClassifyProjectInput, 'actor'>) => vault.classifyProject({ ...input, actor: user() }),
    convertProjectType: (input: Omit<ConvertProjectTypeInput, 'actor'>) => vault.convertProjectType({ ...input, actor: user() }),

    createTask: (input: Omit<CreateTaskInput, 'actor' | 'createdBy'>) => vault.createTask({ ...input, actor: user(), createdBy: 'user' }),
    addProjectRelationship: (input: Omit<AddProjectRelationshipInput, 'createdBy'>) =>
      vault.addProjectRelationship({ ...input, createdBy: 'user' }),
    decideProjectProposal: (input: Omit<DecideProjectProposalInput, 'actor'>) => vault.decideProjectProposal({ ...input, actor: user() }),

    deleteMemories: (itemUids: string[]) => vault.deleteMemories({ itemUids, actor: user() }),
    removeEmptyProject: (name: string) => vault.removeEmptyProject(name, user()),
    mergeProject: (input: Omit<MergeProjectInput, 'actor'>) => vault.mergeProject({ ...input, actor: user() }),
    previewProjectMerge: (sourceProject: string, targetProject: string): ProjectMergePreview => {
      const plan = vault.previewProjectMerge(sourceProject, targetProject);
      return { ...plan, whatHappens: describeProjectMerge(plan) };
    },
  };
}
