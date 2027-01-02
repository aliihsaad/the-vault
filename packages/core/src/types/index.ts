// ============================================================================
// Vault — TypeScript Types
// All interfaces and type definitions for the memory system.
// ============================================================================

import type {
  MemoryType,
  RoutineType,
  StatusInput,
  StatusValue,
  PriorityValue,
  SourceApp,
  LinkType,
  ProjectLinkType,
  ProposalType,
  ProposalStatus,
  ReportKind,
  ReportStatus,
  ActionType,
  OutcomeValue,
  ProjectType,
  AuthorizationPolicyMode,
  AuthorizationAction,
  ActorKind,
  EvidenceKind,
  ApprovalDecision,
} from '../rules/controlled-values.js';

// ---------------------------------------------------------------------------
// Memory Item
// ---------------------------------------------------------------------------
export interface MemoryItem {
  id: number;
  itemUid: string;
  title: string;
  project: string;
  sourceApp: SourceApp;
  sourceSessionId: string | null;
  memoryType: MemoryType;
  subject: string;
  summary: string;
  content: string | null;
  keywords: string[];
  tags: string[];
  routineType: RoutineType | null;
  status: StatusValue;
  priority: PriorityValue;
  promoted: boolean;
  nextSteps: string[];
  /** Someone said that this must be finished later. It is an open loop while it is active or stale. */
  openLoop: boolean;
  relatedItemIds: string[];
  relatedFiles: string[];
  vaultPath: string | null;
  createdAt: string;
  updatedAt: string;
  lastAccessedAt: string | null;
  /** Up to v0.7 this counted nearly every recall. It no longer grows. */
  accessCount: number;
  /** Times the memory was opened or really matched a question. */
  useCount: number;
  /** Until this moment an open loop is left out of the lists. It changes nothing else. */
  snoozedUntil: string | null;
  /**
   * Resolution outcome set by vault_resolve_loop when closing an open loop.
   * Null until the item transitions to status='resolved' via the resolve
   * tool. Only meaningful when paired with that status.
   */
  outcome: OutcomeValue | null;
}

/** Names a memory without its text. */
export interface MemoryReference {
  itemUid: string;
  title: string;
  createdAt: string;
}

/** A memory that someone is still writing. */
export type MemoryDraft = Partial<Pick<MemoryItem, 'project' | 'title' | 'subject' | 'summary'>>;

/** A memory that says much of what a text says. */
export interface SimilarMemory {
  item: MemoryItem;
  /** How much of the text it has, from 0 to 1. Rare words count more. */
  similarity: number;
}

/** A memory in a list. */
export interface ListedMemory extends MemoryItem {
  /** The memory that counts now in the place of this one. */
  replacedBy: MemoryReference | null;
}

// ---------------------------------------------------------------------------
// Save Input
// ---------------------------------------------------------------------------
export interface SaveMemoryInput {
  title: string;
  project: string;
  memoryType: MemoryType;
  subject: string;
  summary: string;
  content?: string;
  keywords?: string[];
  tags?: string[];
  routineType?: RoutineType;
  status?: StatusInput;
  priority?: PriorityValue;
  sourceApp?: SourceApp;
  sourceSessionId?: string;
  nextSteps?: string[];
  /** It must be finished later. Needs a next step that says what is left. */
  openLoop?: boolean;
  relatedItemIds?: string[];
  relatedFiles?: string[];
  /** IDs of older memories of this project that no longer count. */
  supersedes?: string[];
}

// ---------------------------------------------------------------------------
// Update Memory Input
// ---------------------------------------------------------------------------
export type MemoryUpdates = Omit<Partial<MemoryItem>, 'status'> & {
  status?: StatusInput;
  /** All that this memory replaces. An empty list undoes it. */
  supersedes?: string[];
};

// ---------------------------------------------------------------------------
// Save Result
// ---------------------------------------------------------------------------
export interface SaveMemoryResult {
  success: boolean;
  item: MemoryItem;
  vaultPath: string;
  /** Another project the related files point to; the item stays in the requested project. */
  projectSuggestion?: string | null;
  /** The same memory was there, and nothing was saved again. `item` is the one that was there. */
  alreadySaved: boolean;
  /** With `alreadySaved`: fields of the input that the memory doesn't have. They were not added. */
  notApplied: Array<
    'tags' | 'keywords' | 'relatedFiles' | 'relatedItemIds' | 'priority' | 'routineType' | 'status' | 'openLoop' | 'supersedes'
  >;
  /** Older memories that its text says it replaces, that say nearly the same, or that look like an older version of it. */
  mayReplace: MemoryReference[];
  /** Open loops of the project that it may have finished: it links to them or replaces them. */
  mayClose: MemoryReference[];
  /** The memory is saved, but its Markdown file couldn't be written yet. Vault tries again at its next start. */
  filePending: boolean;
  message: string;
}

// ---------------------------------------------------------------------------
// Find / Filter Query
// ---------------------------------------------------------------------------
export interface FindMemoryQuery {
  project?: string;
  memoryType?: MemoryType;
  subject?: string;
  keywords?: string[];
  tags?: string[];
  status?: StatusInput;
  priority?: PriorityValue;
  promoted?: boolean;
  sourceApp?: SourceApp;
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}

// ---------------------------------------------------------------------------
// Recall Query (smart recall)
// ---------------------------------------------------------------------------
export interface RecallQuery {
  project?: string;
  subject?: string;
  keywords?: string[];
  tags?: string[];
  queryText?: string;
  limit?: number;
}

// ---------------------------------------------------------------------------
// Recall Match
// ---------------------------------------------------------------------------
export interface RecallMatch {
  item: MemoryItem;
  /** How much of the question the memory has, from 0 to 100. Without a question: points for the start of a session. */
  score: number;
  reasons: string[];
  /** The words of the question that the memory has. */
  matchedWords: string[];
  /** Whether enough of the question stands together in it. Only such a result may be used as the answer. */
  isClear: boolean;
  /** The part of the full text that has words of the question which the summary lacks. Word for word, with … where it was cut. */
  passage?: string;
  /** Older memories that this one stands for now. */
  replaces: MemoryReference[];
}

/** How well the best result of a recall fits the question. */
export type MatchStrength = 'strong' | 'weak' | 'none';

// ---------------------------------------------------------------------------
// Recall Check
// ---------------------------------------------------------------------------
export interface RecallCheckOptions {
  /** Only the questions asked in this project. */
  project?: string;
  /** At most this many questions, the latest first. 200 when left out. */
  limit?: number;
}

/** How well the questions from the activity log are answered now. */
export interface RecallCheck {
  /** Questions that an agent reported as answered wrongly, and that the user accepted. */
  reported: {
    /** For so many the right memory comes first now. */
    right: number;
    wrong: StillWrongQuestion[];
  };
  /** Different questions. The same words in the same project are one. */
  questions: number;
  strong: number;
  weak: number;
  none: number;
  /** Those without a strong match, the latest first. */
  unclear: UnclearQuestion[];
}

export interface StillWrongQuestion {
  project: string | null;
  question: string;
  rightItemUid: string;
  /** What comes first in its place. */
  firstItemUid: string | null;
}

export interface UnclearQuestion {
  project: string | null;
  question: string;
  keywords: string[];
  match: Exclude<MatchStrength, 'strong'>;
  note: string;
}

// ---------------------------------------------------------------------------
// Memory Pack (recall result)
// ---------------------------------------------------------------------------
export interface MemoryPack {
  summaries: MemoryItem[];
  decisions: MemoryItem[];
  plans: MemoryItem[];
  other: MemoryItem[];
  related: MemoryItem[];
  proactive: MemoryItem[];
  topMatches: RecallMatch[];
  /** How well the best result fits. Not there without a question. It is a label: weak results are in `topMatches`, too. */
  match?: MatchStrength;
  /** What to tell whoever asked, unless the match is strong. */
  matchNote?: string;
  /** How many memories have any of the words. Without a question, how many there are. */
  totalCandidates: number;
  topScore: number;
  /**
   * Clear matches from OTHER projects when recall is project-scoped.
   * Kept apart from topMatches so project results are never diluted.
   */
  crossProject?: RecallMatch[];
  /** The most urgent open loops in scope. */
  openLoops: OpenLoop[];
  /** Every open loop in scope. `openLoops` holds only the most urgent few. */
  openLoopTotal: number;
  /** Loops in scope that are snoozed, so not in `openLoops`. */
  snoozedLoops: number;
  /** Loops in scope that nobody touched for a while, so not in `openLoops`. */
  quietLoops: number;
  /** Set when the requested project doesn't exist, with the closest names that do. */
  unknownProject?: { name: string; closest: string[] };
}

// ---------------------------------------------------------------------------
// Resolve Loop input (vault_resolve_loop)
// ---------------------------------------------------------------------------
export interface ResolveLoopInput {
  itemUid: string;
  outcome: OutcomeValue;
  resolutionNote?: string;
}

// ---------------------------------------------------------------------------
// Exhaustive Open Loop tools
// ---------------------------------------------------------------------------
export interface ListOpenLoopsInput {
  project?: string;
  tags?: string[];
  priority?: PriorityValue;
  createdFrom?: string;
  createdTo?: string;
  includeSnoozed?: boolean;
  includeQuiet?: boolean;
  /** Only loops that a later memory may have finished. */
  maybeFinished?: boolean;
  limit?: number;
  offset?: number;
}

/** What every reader says about an open loop. */
export interface OpenLoopIdentity {
  itemUid: string;
  snoozedUntil: string | null;
  /** The latest later memory that links to the loop or replaces it. Only a hint: someone has to check. */
  maybeFinishedBy: MemoryReference | null;
}

export interface OpenLoopListItem extends OpenLoopIdentity {
  title: string;
  project: string;
  memoryType: MemoryType;
  subject: string;
  priority: PriorityValue;
  tags: string[];
  nextSteps: string[];
  lastAccessedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ListOpenLoopsResult {
  source: 'open_loops';
  total: number;
  /** Matching loops that are snoozed. Left out of `items` unless asked for. */
  snoozed: number;
  /** Matching loops that nobody touched for a while. Left out of `items` unless asked for. */
  quiet: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  generatedAt: string;
  items: OpenLoopListItem[];
}

export interface CountOpenLoopsInput {
  project?: string;
  tags?: string[];
  priority?: PriorityValue;
  createdFrom?: string;
  createdTo?: string;
  includeSnoozed?: boolean;
  includeQuiet?: boolean;
  maybeFinished?: boolean;
  byProject?: boolean;
}

export interface CountOpenLoopsResult {
  source: 'open_loops';
  total: number;
  snoozed: number;
  quiet: number;
  byProject?: Record<string, number>;
  generatedAt: string;
}

export interface ResolveLoopBatchItemInput {
  itemUid: string;
  outcome: OutcomeValue;
  resolutionNote?: string;
}

export interface ResolveLoopBatchInput {
  items: ResolveLoopBatchItemInput[];
}

export type ResolveLoopBatchFailureReason =
  | 'not_found'
  | 'not_open_loop'
  | 'duplicate_item_uid'
  | 'validation_error'
  | 'internal_error';

export interface ResolveLoopBatchFailure {
  itemUid: string;
  reason: ResolveLoopBatchFailureReason;
  message: string;
}

export interface ResolveLoopBatchResult {
  requested: number;
  resolved: string[];
  failed: ResolveLoopBatchFailure[];
  generatedAt: string;
}

/** A memory right after it was changed. */
export interface WrittenMemory extends MemoryItem {
  /** The change is saved, but its Markdown file couldn't be written yet. Vault tries again at its next start. */
  filePending: boolean;
}

// ---------------------------------------------------------------------------
// File Check
// ---------------------------------------------------------------------------

export interface FileCheckResult {
  /** How many memories were compared with their file. */
  checked: number;
  /** Memories whose file was somewhere else in the vault. */
  found: string[];
  /** Memories whose file was gone, behind or changed, and is written again. */
  written: string[];
  /** Copies of files with text that Vault didn't know, made before they were overwritten. */
  setAside: string[];
  /** Memories whose file was newer, and that say now what it says. */
  takenIn: string[];
  /** Memories that were only there as a file. */
  added: string[];
  /** Files that were not touched, and why. */
  left: Array<{ path: string; reason: string }>;
  /** Files that can't be written now. Vault tries again at its next start. */
  waiting: string[];
  /** The search index didn't match the memories, and was built again. */
  searchRepaired: boolean;
}

// ---------------------------------------------------------------------------
// Memory History
// ---------------------------------------------------------------------------
/** What a memory says. Changing any of it keeps the version before. */
export type MemoryText = Pick<
  MemoryItem,
  'title' | 'subject' | 'summary' | 'content' | 'nextSteps' | 'keywords' | 'tags' | 'relatedFiles'
>;

export interface MemoryVersionSummary {
  versionId: number;
  replacedAt: string;
  /** `user`, a client such as `codex`, `system` for Vault itself, or null when a Vault process from before the history did it. */
  replacedBy: string | null;
  /** What the change that replaced this version altered. */
  changed: Array<keyof MemoryText>;
}

export interface MemoryVersion extends MemoryVersionSummary {
  /** The whole text as it was. */
  text: MemoryText;
}

export interface MemoryHistory {
  itemUid: string;
  /** The title it has now. */
  title: string;
  /** The newest first. */
  versions: MemoryVersionSummary[];
}

/** A memory right after an old version was put back. */
export interface RestoredMemory extends WrittenMemory {
  /** What that changed. Empty when the memory said the same already. */
  restored: Array<keyof MemoryText>;
}

// ---------------------------------------------------------------------------
// Memory Item Detail
// ---------------------------------------------------------------------------
export interface MemoryItemDetail extends ListedMemory {
  /** How many versions the history has. */
  olderVersions: number;
  /** What this memory says it replaces. */
  supersedes: MemoryReference[];
}

// ---------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------
export interface Project {
  id: number;
  name: string;
  slug: string;
  description: string | null;
  projectUid: string | null;
  projectType: ProjectType;
  authorizationPolicyId: string | null;
  evidencePolicyId: string | null;
  classificationVersion: number;
  classifiedByActorUid: string | null;
  classifiedAt: string | null;
  version: number;
  canonicalRoot: string | null;
  repositoryUrl: string | null;
  defaultBranch: string | null;
  ownerActorUid: string | null;
  ownerRole: string | null;
  memoryPurpose: string | null;
  typeConfig: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
  memoryCount?: number;
  relationships?: ProjectRelationship[];
}

export interface ActorContext {
  actorUid: string;
  actorKind: ActorKind;
  roles: string[];
  /** For an agent: the installation whose user it works for. */
  onBehalfOf?: string;
  /** For the user: where they answered, such as `codex` or `desktop`. */
  answeredIn?: string;
  externalProvider?: string;
  externalDecisionId?: string;
  externalApproved?: boolean;
}

export interface AuthorizationPolicy {
  policyUid: string;
  name: string;
  mode: AuthorizationPolicyMode;
  ownerActorUid: string | null;
  allowedRoles: string[];
  quorum: number;
  externalProvider: string | null;
  actions: AuthorizationAction[];
  version: number;
  enabled: boolean;
}

export interface EvidencePolicyRequirements {
  minimumReferences: number;
  fixedKinds: EvidenceKind[];
  duplicateKinds: EvidenceKind[];
  retirementKinds: EvidenceKind[];
}

export interface EvidencePolicy {
  policyUid: string;
  name: string;
  requirements: EvidencePolicyRequirements;
  version: number;
  enabled: boolean;
}

export interface OpenLoopInstallationDefaults {
  actor: ActorContext;
  authorizationPolicyUid: string;
  evidencePolicyUid: string;
}

export interface CreateProjectInput {
  name: string;
  projectType: Exclude<ProjectType, 'unclassified'>;
  description?: string;
  canonicalRoot?: string;
  repositoryUrl?: string;
  defaultBranch?: string;
  ownerActorUid?: string;
  ownerRole?: string;
  memoryPurpose?: string;
  authorizationPolicyId?: string;
  evidencePolicyId?: string;
  typeConfig?: Record<string, unknown>;
}

export interface ProjectClassificationConfig {
  description?: string;
  canonicalRoot?: string;
  repositoryUrl?: string;
  defaultBranch?: string;
  ownerActorUid?: string;
  ownerRole?: string;
  memoryPurpose?: string;
  authorizationPolicyId?: string;
  evidencePolicyId?: string;
  typeConfig?: Record<string, unknown>;
}

export interface ClassifyProjectInput {
  project: string;
  targetType: Exclude<ProjectType, 'unclassified'>;
  config: ProjectClassificationConfig;
  actor: ActorContext;
  expectedVersion: number;
  idempotencyKey: string;
  authorizationRequestUid?: string;
  dryRun?: boolean;
}

export interface ConvertProjectTypeInput extends ClassifyProjectInput {
  reason: string;
}

export interface ProjectClassificationReport {
  project: Project;
  requestedType: Exclude<ProjectType, 'unclassified'>;
  dryRun: boolean;
  allowed: boolean;
  reasonCodes: string[];
}

export interface ProjectClassificationResult extends ProjectClassificationReport {
  project: Project;
  idempotentReplay: boolean;
  eventUid: string | null;
}

/**
 * Per-project activity delta used by the Overview "Project radar" panel.
 * Counts are over `memory_items.created_at` for the trailing 7 days vs the
 * preceding 7 days. `direction` is 'inactive' when no memory has been
 * created in the last 14 days, otherwise the sign of the delta.
 */
export type ProjectMomentumDirection = 'up' | 'down' | 'flat' | 'inactive';

export interface ProjectMomentum {
  name: string;
  last7dCount: number;
  prior7dCount: number;
  delta: number;
  direction: ProjectMomentumDirection;
  lastActivityAt: string | null;
}

// ---------------------------------------------------------------------------
// Project Workspace Registry
// ---------------------------------------------------------------------------
export interface ProjectWorkspaceConfig {
  project: string;
  workspacePath: string;
  trusted: boolean;
  gitRootDetected: boolean;
  lastValidatedAt: string;
  notes: string | null;
}

export type ProjectWorkspaceRegistry = Record<string, ProjectWorkspaceConfig>;

export interface SetProjectWorkspaceInput {
  project: string;
  workspacePath: string;
  trusted?: boolean;
  notes?: string | null;
}

export interface WorkspaceValidationResult {
  ok: boolean;
  workspacePath: string;
  exists: boolean;
  isDirectory: boolean;
  gitRootDetected: boolean;
  message: string;
}

/**
 * Open-loops panel surfacing — derived bucket from the deterministic
 * scoring formula in retrieve.service.ts (priority + days_open*2 +
 * recency boost + routine weight). High-value rows are unfinished work
 * the user has implicitly committed to (memories with non-empty
 * next_steps or active debugging items).
 */
export type OpenLoopBucket = 'high' | 'medium' | 'low';

export interface OpenLoop extends OpenLoopIdentity {
  title: string;
  project: string;
  memoryType: MemoryType;
  subject: string;
  summary: string;
  priority: PriorityValue;
  routineType: RoutineType | null;
  tags: string[];
  nextSteps: string[];
  lastUpdated: string;
  lastAccessedAt: string | null;
  daysOpen: number;
  score: number;
  bucket: OpenLoopBucket;
  recentlyReferenced: boolean;
}

export interface RankedOpenLoops {
  loops: OpenLoop[];
  snoozed: number;
  quiet: number;
}

export interface ApprovalRequest {
  requestUid: string;
  action: AuthorizationAction;
  targetUid: string;
  policyUid: string;
  policyVersion: number;
  requesterActorUid: string;
  requesterActorKind: ActorKind;
  scope: Record<string, unknown>;
  reason: string;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  expiresAt: string | null;
  trigger: Record<string, unknown> | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface ApprovalRecord {
  approvalUid: string;
  requestUid: string;
  action: AuthorizationAction;
  targetUid: string;
  policyUid: string;
  policyVersion: number;
  actorUid: string;
  actorKind: ActorKind;
  actorRoles: string[];
  decision: ApprovalDecision;
  scope: Record<string, unknown>;
  reason: string;
  externalDecisionId: string | null;
  externalProvider: string | null;
  eventUid: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Project Relationship
// ---------------------------------------------------------------------------
export interface ProjectRelationship {
  id: number;
  sourceProject: string;
  targetProject: string;
  linkType: ProjectLinkType;
  note: string | null;
  confidence: number | null;
  createdBy: string;
  createdAt: string;
}

export interface AddProjectRelationshipInput {
  sourceProject: string;
  targetProject: string;
  linkType: ProjectLinkType;
  note?: string;
  confidence?: number;
  /** Who adds it: `user`, or the name of the agent's client. */
  createdBy: string;
}

// ---------------------------------------------------------------------------
// Project Proposal (review surface for project_review duty and promotions)
// ---------------------------------------------------------------------------
export type ProjectProposalPayload =
  | { type: 'description'; description: string }
  | {
      type: 'relationship';
      sourceProject: string;
      targetProject: string;
      linkType: ProjectLinkType;
      note?: string;
    }
  | {
      type: 'merge';
      sourceProject: string;
      targetProject: string;
    }
  | {
      type: 'promotion';
      itemUid: string;
      title: string;
      /** Uses and references when it was suggested. */
      useCount: number;
      referenceCount: number;
    };

/** What went wrong for an agent while it used Vault. */
export interface AgentReport {
  reportUid: string;
  /** A call that failed. Everything else was said by an agent. */
  isAutomatic: boolean;
  kind: ReportKind;
  tool: string | null;
  whatHappened: string;
  expected: string | null;
  /** For a wrong answer: what was asked, and the memory that should have come first. */
  question: string | null;
  rightItemUid: string | null;
  project: string | null;
  /** Who reported it last, and with which version of Vault. */
  client: string;
  vaultVersion: string;
  status: ReportStatus;
  /** It was fixed and happened again. */
  cameBack: boolean;
  times: number;
  firstAt: string;
  lastAt: string;
  decidedAt: string | null;
}

export interface ReportProblemInput {
  kind: ReportKind;
  whatHappened: string;
  expected?: string;
  tool?: string;
  project?: string;
  question?: string;
  rightItemUid?: string;
  client: string;
  vaultVersion: string;
}

export interface FailedCall {
  tool: string;
  /** As the agent saw it. Never what it sent. */
  error: string;
  client: string;
  vaultVersion: string;
}

export interface FindReportsQuery {
  /** All of them when left out. */
  status?: ReportStatus[];
}

export interface DecideReportInput {
  reportUid: string;
  status: ReportStatus;
  actor: ActorContext;
}

export interface ProjectProposal {
  id: number;
  proposalUid: string;
  project: string;
  proposalType: ProposalType;
  payload: ProjectProposalPayload;
  rationale: string | null;
  confidence: number | null;
  status: ProposalStatus;
  evidenceItemUids: string[];
  createdBy: string;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProjectProposalInput {
  project: string;
  payload: ProjectProposalPayload;
  rationale?: string;
  confidence?: number;
  evidenceItemUids?: string[];
  /** Who suggests it: `user`, `system`, or the name of the agent's client. */
  createdBy: string;
}

export interface DecideProjectProposalInput {
  proposalUid: string;
  decision: 'accept' | 'reject';
  /** Has to be the user. */
  actor: ActorContext;
  decisionNote?: string;
  /** For a merge: the fingerprint of the plan the user saw. Nothing is merged if it no longer fits. */
  expected?: string;
}

export interface FindProjectProposalsQuery {
  project?: string;
  status?: ProposalStatus;
  proposalType?: ProposalType;
  limit?: number;
}

export interface DecideProjectProposalResult {
  proposal: ProjectProposal;
  applied: boolean; // true if accepted and the apply path ran successfully
  /** Why an accepted suggestion couldn't be applied. It keeps waiting. */
  error?: string;
  /** What moved, when a merge was accepted. */
  merge?: MergeProjectResult;
}

// ---------------------------------------------------------------------------
// Deleting Memories, Merging Projects
// ---------------------------------------------------------------------------

/** What deleting would remove, for showing the user before they decide. */
export interface MemoryDeletionPlan {
  items: Array<Pick<MemoryItem, 'itemUid' | 'title' | 'memoryType' | 'project'> & {
    status: string;
    /** How many memories that stay refer to it. */
    referencedBy: number;
  }>;
  /** Changes when anything above does. Pass it on as `expected`. */
  fingerprint: string;
}

export interface DeleteMemoriesInput {
  itemUids: string[];
  /** Has to be the user. */
  actor: ActorContext;
  /** The fingerprint of the plan the user saw. Nothing is deleted if it no longer fits. */
  expected?: string;
}

export interface DeleteMemoriesResult {
  deleted: string[];
  /** How many memories referred to a deleted one. */
  referencesRemoved: number;
  /** Files that couldn't be changed now. The next start tries again. */
  filesWaiting: string[];
}

/** What a merge would do, for showing the user before they decide. */
export interface ProjectMergePlan {
  sourceProject: string;
  targetProject: string;
  projectType: 'work_project' | 'brain_context';
  memories: number;
  relationships: number;
  /** Source folders the target takes over, and those it doesn't because it has its own. */
  folders: { moved: string[]; dropped: string[] };
  /** Changes when anything above does. Pass it on as `expected`. */
  fingerprint: string;
}

export interface MergeProjectInput {
  sourceProject: string;
  targetProject: string;
  /** Has to be the user. */
  actor: ActorContext;
  /** The fingerprint of the plan the user saw. The merge is refused if it no longer fits. */
  expected?: string;
}

export interface MergeProjectResult extends ProjectMergePlan {
  movedItemUids: string[];
  filesRelocated: number;
  /** Files that were already gone before the merge. */
  filesMissing: number;
  /** Where files are that couldn't move now. They follow at the next start. */
  filesWaiting: string[];
  rewrittenRelationshipIds: number[];
  removedRelationshipIds: number[];
  rewrittenProposalUids: string[];
  /** Waiting suggestions about the project that is gone. */
  withdrawnProposalUids: string[];
  backupPath: string;
}

// ---------------------------------------------------------------------------
// Project Review (project_review duty)
// ---------------------------------------------------------------------------
export type ProjectReviewSkipReason =
  | 'disabled'
  | 'cooldown'
  | 'project_not_found'
  | 'below_item_threshold';

export interface ProjectReviewOptions {
  /** Bypass the cooldown and threshold gates. */
  force?: boolean;
  /** Don't persist proposals; just compute what would be proposed. */
  dryRun?: boolean;
}

export interface ProjectReviewResult {
  project: string;
  skipped: boolean;
  skipReason?: ProjectReviewSkipReason;
  proposalsCreated: ProjectProposal[];
  candidatesEvaluated: number;
  reviewedAt: string;
}

// ---------------------------------------------------------------------------
// Tag
// ---------------------------------------------------------------------------
export interface Tag {
  id: number;
  name: string;
  normalizedName: string;
  category: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Memory Link
// ---------------------------------------------------------------------------
export interface MemoryLink {
  id: number;
  sourceItemId: string;
  targetItemId: string;
  linkType: LinkType;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Activity Log Entry
// ---------------------------------------------------------------------------
export interface ActivityLogEntry {
  id?: number;
  timestamp?: string;
  sourceClient: string;
  project?: string;
  actionType: ActionType;
  targetItemId?: string;
  status?: string;
  latencyMs?: number;
  aiUsed?: boolean;
  message?: string;
  metadata?: Record<string, unknown>;
}

export interface MergeMemoryItemsResult {
  keptItem: MemoryItem;
  archivedItem: MemoryItem | null;
  updatedReferenceItemUids: string[];
}

export interface AgentDutyMaintenanceResult {
  archivedItemUids: string[];
  /** Items just transitioned active → stale by this run. */
  staledItemUids?: string[];
  /** Items just transitioned archived → pending_delete by this run. */
  pendingDeleteItemUids?: string[];
}

export interface StaleArchivalOptions {
  /**
   * Days an active item must be idle (not used, not edited) before
   * being marked 'stale'. Default 30.
   */
  activeToStaleDays?: number;
  /**
   * Days a stale item must remain untouched (since being marked stale)
   * before being archived. Default 30.
   */
  staleToArchivedDays?: number;
  /**
   * Days an archived item must remain untouched before being flagged
   * 'pending_delete' for user review. Default 60.
   */
  archivedToPendingDeleteDays?: number;
}

export type BriefingSection =
  | 'keyKnowledge'
  | 'promotedDecisions'
  | 'activePlans'
  | 'recentSummaries'
  | 'recentHandoffs'
  | 'promotedItems';

export interface ProjectBriefing {
  project: string;
  /** Promoted or canonical memories of any type. A brain's other memories follow them. */
  keyKnowledge: MemoryItem[];
  promotedDecisions: MemoryItem[];
  activePlans: MemoryItem[];
  recentSummaries: MemoryItem[];
  recentHandoffs: MemoryItem[];
  promotedItems: MemoryItem[];
  proactiveContext: MemoryItem[];
  /** How many memories each section would hold without the limit. */
  totals: Record<BriefingSection, number>;
  /** Memories left out of every section, because a newer one replaced them. */
  replacedLeftOut: number;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
export interface VaultSettings {
  vault_root: string;
  [key: string]: unknown;
}
