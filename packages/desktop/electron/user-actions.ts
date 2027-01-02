import {
  describeProjectMerge,
  describeReports,
  type AddProjectRelationshipInput,
  type AgentReport,
  type ClassifyProjectInput,
  type ConvertProjectTypeInput,
  type DecideProjectProposalInput,
  type DecideReportInput,
  type MemoryUpdates,
  type MergeProjectInput,
  type ProjectMergePlan,
  type ResolveLoopBatchInput,
  type ResolveLoopInput,
  type Vault,
} from '@the-vault/core';

/** Which open loops the window asks for. */
export interface OpenLoopFilters {
  project?: string;
  /** Also those that nobody touched for a while. */
  includeQuiet?: boolean;
}

export type ProjectMergePreview = ProjectMergePlan & { whatHappens: string[] };

export interface ReportListing {
  reports: AgentReport[];
  /** Those the user wants fixed, as text for an agent that does it. */
  toFix: string;
}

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
    resolveLoopBatch: (input: ResolveLoopBatchInput) => vault.resolveLoopBatch(input, BY_USER),

    classifyProject: (input: Omit<ClassifyProjectInput, 'actor'>) => vault.classifyProject({ ...input, actor: user() }),
    convertProjectType: (input: Omit<ConvertProjectTypeInput, 'actor'>) => vault.convertProjectType({ ...input, actor: user() }),

    addProjectRelationship: (input: Omit<AddProjectRelationshipInput, 'createdBy'>) =>
      vault.addProjectRelationship({ ...input, createdBy: 'user' }),
    decideProjectProposal: (input: Omit<DecideProjectProposalInput, 'actor'>) => vault.decideProjectProposal({ ...input, actor: user() }),

    decideReport: (input: Omit<DecideReportInput, 'actor'>) => vault.decideReport({ ...input, actor: user() }),
    listReports: (): ReportListing => ({
      reports: vault.listReports(),
      toFix: describeReports(vault.listReports({ status: ['accepted'] })),
    }),

    deleteMemories: (itemUids: string[]) => vault.deleteMemories({ itemUids, actor: user() }),
    removeEmptyProject: (name: string) => vault.removeEmptyProject(name, user()),
    mergeProject: (input: Omit<MergeProjectInput, 'actor'>) => vault.mergeProject({ ...input, actor: user() }),
    previewProjectMerge: (sourceProject: string, targetProject: string): ProjectMergePreview => {
      const plan = vault.previewProjectMerge(sourceProject, targetProject);
      return { ...plan, whatHappens: describeProjectMerge(plan) };
    },
  };
}
