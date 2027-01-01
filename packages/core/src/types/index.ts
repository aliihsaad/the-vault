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
  ActionType,
  TaskType,
  TaskStatus,
  TaskPriority,
  OutcomeValue,
  ProjectType,
  ProjectLifecycleState,
  AuthorizationPolicyMode,
  AuthorizationAction,
  ActorKind,
  LoopState,
  LoopOutcome,
  LoopPriority,
  LoopBlockingScope,
  LoopTriggerKind,
  LoopEventType,
  WorkIntent,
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
  /**
   * If set and in the future, the item is suppressed from the open-loops
   * panel until the timestamp passes. ISO 8601 string. Filter-only — does
   * not affect recall ranking.
   */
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
  /** Why the saved memory now counts as an open loop, or null when it doesn't. */
  openLoop: MemoryOpenLoopReason | null;
  /** The same memory was there, and nothing was saved again. `item` is the one that was there. */
  alreadySaved: boolean;
  /** With `alreadySaved`: fields of the input that the memory doesn't have. They were not added. */
  notApplied: Array<
    'tags' | 'keywords' | 'relatedFiles' | 'relatedItemIds' | 'priority' | 'routineType' | 'status' | 'supersedes'
  >;
  /** For a decision: older ones about the same thing that still count. It may replace them. */
  mayReplace: MemoryReference[];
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
  /** Different questions. The same words in the same project are one. */
  questions: number;
  strong: number;
  weak: number;
  none: number;
  /** Those without a strong match, the latest first. */
  unclear: UnclearQuestion[];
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
  contextSummary?: string;
  /** Set when AI is on but couldn't help with this recall: what it didn't do. */
  aiNote?: string;
  /**
   * Clear matches from OTHER projects when recall is project-scoped.
   * Kept apart from topMatches so project results are never diluted.
   */
  crossProject?: RecallMatch[];
  /**
   * Active open loops scoped to the recall query. Skills must surface these
   * before answering and prompt the user to resolve, snooze, or acknowledge
   * each. Sorted high → low by bucket then score. See plan
   * vm_-wkwx67j33XDx2aE Step 3.
   */
  openLoops: OpenLoop[];
  /** Every open loop in scope. `openLoops` holds only the most urgent few. */
  openLoopTotal: number;
  /** Loops in scope that are snoozed, so not in `openLoops`. */
  snoozedLoops: number;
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
/** Where an open loop lives: in a memory, or in the dedicated table with evidence. */
export type OpenLoopKind = 'memory' | 'dedicated';

/** Why a memory counts as an open loop. */
export type MemoryOpenLoopReason = 'next_steps' | 'debugging';

export type OpenLoopReason = MemoryOpenLoopReason | 'commitment';

export interface ListOpenLoopsInput {
  project?: string;
  tags?: string[];
  priority?: PriorityValue;
  createdFrom?: string;
  createdTo?: string;
  includeSnoozed?: boolean;
  limit?: number;
  offset?: number;
}

/** What every reader says about an open loop. */
export interface OpenLoopIdentity {
  kind: OpenLoopKind;
  reason: OpenLoopReason;
  state: StatusValue | LoopState;
  /** Only dedicated loops have one. Changing them requires it. */
  version: number | null;
  snoozedUntil: string | null;
  /** `vm_…` for a memory, `vl_…` for a dedicated loop. */
  itemUid: string;
}

export interface OpenLoopListItem extends OpenLoopIdentity {
  title: string;
  project: string;
  memoryType: MemoryType | null;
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
  byProject?: boolean;
}

export interface CountOpenLoopsResult {
  source: 'open_loops';
  total: number;
  snoozed: number;
  byKind: Record<OpenLoopKind, number>;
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
  | 'dedicated_loop'
  | 'duplicate_item_uid'
  | 'validation_error'
  | 'internal_error';

export interface ResolveLoopBatchFailure {
  itemUid: string;
  reason: ResolveLoopBatchFailureReason;
  message: string;
  /** For a dedicated loop: what it still needs. */
  closure?: DedicatedLoopClosure;
}

/** What a dedicated loop still needs before it can be closed with an outcome. */
export interface DedicatedLoopClosure {
  loopUid: string;
  title: string;
  state: LoopState;
  version: number;
  outcome: LoopOutcome;
  closureCriteria: string;
  /** It has to pass through `verification_needed` first. */
  needsVerification: boolean;
  missingEvidence: EvidenceGap | null;
}

export interface EvidenceGap {
  problem: string;
  acceptedKinds: EvidenceKind[];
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
  lifecycleState: ProjectLifecycleState | null;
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

export interface TransitionProjectLifecycleInput {
  project: string;
  nextState: Exclude<ProjectLifecycleState, 'unclassified'>;
  reason: string;
  evidence?: AddLoopEvidenceReferenceInput[];
  actor: ActorContext;
  expectedVersion: number;
  idempotencyKey: string;
  authorizationRequestUid?: string;
}

export interface ProjectLifecycleTransitionResult {
  eventUid: string;
  project: Project;
  previousState: ProjectLifecycleState;
  nextState: ProjectLifecycleState;
  reason: string;
  idempotentReplay: boolean;
}

export interface ProjectClassificationReport {
  project: Project;
  requestedType: Exclude<ProjectType, 'unclassified'>;
  dryRun: boolean;
  allowed: boolean;
  reasonCodes: string[];
  legacyCandidateCount: number;
  dedicatedNonterminalLoopCount: number;
  dedicatedLoopCount: number;
  resultingLifecycleState: ProjectLifecycleState;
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

// ---------------------------------------------------------------------------
// Project Context Pack
// ---------------------------------------------------------------------------
export type ProjectContextPackSectionKind = 'description' | 'recall' | 'latest' | 'activity';

export interface ProjectContextPackSection {
  kind: ProjectContextPackSectionKind;
  title: string;
  content: string;
}

export interface ProjectContextPackInput {
  project: string;
  title?: string;
  prompt?: string;
  maxRecall?: number;
  maxLatest?: number;
  maxLogs?: number;
  /** Leave out recalled memories of these projects. */
  excludeProject?: (project: string) => boolean;
}

export interface ProjectContextPack {
  project: string;
  queryText: string;
  markdown: string;
  sections: ProjectContextPackSection[];
  generatedAt: string;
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
  memoryType: MemoryType | null;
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
}

// ---------------------------------------------------------------------------
// Open-Loops v2 dedicated lifecycle
// ---------------------------------------------------------------------------
export interface LoopEvidenceReference {
  evidenceUid: string;
  kind: EvidenceKind;
  reference: string;
  description: string;
  immutableHash: string | null;
  addedByActorUid: string;
  addedByActorKind: ActorKind;
  addedAt: string;
}

export interface AddLoopEvidenceReferenceInput {
  kind: EvidenceKind;
  reference: string;
  description: string;
  immutableHash?: string;
}

export interface DedicatedOpenLoop {
  id: number;
  loopUid: string;
  projectUid: string;
  projectName: string;
  title: string;
  commitment: string;
  deferredReason: string;
  ownerKind: ActorKind;
  ownerReference: string;
  immediateNextAction: string;
  triggerKind: LoopTriggerKind;
  triggerValue: string;
  currentEvidenceSummary: string;
  closureCriteria: string;
  evidence: LoopEvidenceReference[];
  state: LoopState;
  terminalOutcome: LoopOutcome | null;
  priority: LoopPriority;
  blockingScope: LoopBlockingScope;
  dedupeKey: string;
  sourceMemoryUid: string | null;
  sourceTaskUid: string | null;
  sourceSessionUid: string | null;
  sourceHandoffUid: string | null;
  externalReference: string | null;
  sourceContext: Record<string, unknown>;
  creatingActorUid: string;
  creatingActorKind: ActorKind;
  resumeState: Exclude<LoopState, 'snoozed' | 'resolved'> | null;
  snoozedUntil: string | null;
  dependencyTrigger: string | null;
  resolutionNote: string | null;
  resolvedAt: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface CreateOpenLoopInput {
  projectUid: string;
  title: string;
  commitment: string;
  deferredReason: string;
  ownerKind: ActorKind;
  ownerReference: string;
  immediateNextAction: string;
  triggerKind: LoopTriggerKind;
  triggerValue: string;
  currentEvidenceSummary: string;
  closureCriteria: string;
  priority: LoopPriority;
  blockingScope?: LoopBlockingScope;
  dedupeKey: string;
  sourceMemoryUid?: string;
  sourceTaskUid?: string;
  sourceSessionUid?: string;
  sourceHandoffUid?: string;
  externalReference?: string;
  sourceContext: Record<string, unknown>;
  creatingActor: ActorContext;
  idempotencyKey: string;
  authorizationRequestUid?: string;
  correlationUid?: string;
}

export interface CreateOpenLoopResult {
  loop: DedicatedOpenLoop;
  eventUid: string;
  idempotentReplay: boolean;
}

export interface OpenLoopMutationResult {
  loop: DedicatedOpenLoop;
  eventUid: string;
  idempotentReplay: boolean;
}

export interface ListDedicatedOpenLoopsInput {
  projectUid?: string;
  states?: LoopState[];
  includeResolved?: boolean;
  limit?: number;
  offset?: number;
}

export interface ListDedicatedOpenLoopsResult {
  source: 'dedicated_open_loops';
  total: number;
  limit: number;
  offset: number;
  hasMore: boolean;
  generatedAt: string;
  items: DedicatedOpenLoop[];
}

export interface CountDedicatedOpenLoopsInput {
  projectUid?: string;
  states?: LoopState[];
  includeResolved?: boolean;
  byProject?: boolean;
}

export interface CountDedicatedOpenLoopsResult {
  source: 'dedicated_open_loops';
  total: number;
  byProject?: Record<string, number>;
  generatedAt: string;
}

export interface TransitionOpenLoopInput {
  loopUid: string;
  nextState: Exclude<LoopState, 'snoozed' | 'resolved'>;
  reason: string;
  actor: ActorContext;
  expectedVersion: number;
  idempotencyKey: string;
  correlationUid?: string;
}

export interface AddLoopEvidenceInput {
  loopUid: string;
  evidence: AddLoopEvidenceReferenceInput[];
  currentEvidenceSummary: string;
  actor: ActorContext;
  expectedVersion: number;
  idempotencyKey: string;
  transitionToVerification?: boolean;
  correlationUid?: string;
}

export interface ResolveOpenLoopInput {
  loopUid: string;
  outcome: LoopOutcome;
  resolutionNote: string;
  verifier: ActorContext;
  expectedVersion: number;
  idempotencyKey: string;
  duplicateOfLoopUid?: string;
  correlationUid?: string;
}

export interface ResolveOpenLoopResult {
  loop: DedicatedOpenLoop;
  gate: ProjectGateResult;
  eventUid: string;
  idempotentReplay: boolean;
}

export interface RecoverOpenLoopInput {
  loopUid: string;
  reason: string;
  actor: ActorContext;
  expectedVersion: number;
  idempotencyKey: string;
  authorizationRequestUid?: string;
  recoveryState?: Exclude<LoopState, 'snoozed' | 'resolved'>;
  correlationUid?: string;
}

export interface RequestLoopSnoozeInput {
  loopUid: string;
  reason: string;
  snoozedUntil?: string;
  dependencyTrigger?: string;
  requester: ActorContext;
  expectedVersion: number;
  idempotencyKey: string;
}

export interface DecideLoopSnoozeInput {
  requestUid: string;
  loopUid: string;
  decision: ApprovalDecision;
  reason: string;
  approver: ActorContext;
  expectedVersion: number;
  idempotencyKey: string;
}

/** A snooze of a dedicated loop that waits for the user's answer. */
export interface PendingSnoozeRequest {
  requestUid: string;
  loopUid: string;
  loopVersion: number;
  loopTitle: string;
  project: string;
  reason: string;
  snoozedUntil: string | null;
  dependencyTrigger: string | null;
  /** The agent that asked. Null for a request of v0.7 or older, which didn't record that. */
  requestedBy: string | null;
  requestedAt: string;
}

export interface RequestLoopSnoozeResult {
  request: ApprovalRequest;
  loop: DedicatedOpenLoop;
  eventUid: string;
  idempotentReplay: boolean;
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

export interface SnoozeDecisionResult {
  request: ApprovalRequest;
  approval: ApprovalRecord | null;
  loop: DedicatedOpenLoop;
  policySatisfied: boolean;
  idempotentReplay: boolean;
}

export type ProjectGateReasonCode =
  | 'NO_BLOCKERS'
  | 'SAME_PROJECT_BLOCKED'
  | 'RELATED_LOOP_REQUIRED'
  | 'RELATED_LOOP_NOT_BLOCKING'
  | 'RELATED_LOOP_ALLOWED'
  | 'MEMORY_MAINTENANCE_ALLOWED'
  | 'BRAIN_MEMORY_ALLOWED'
  | 'BRAIN_LOOP_OPERATION_DENIED'
  | 'URGENT_SAFETY_AUTHORIZED'
  | 'URGENT_SAFETY_UNAUTHORIZED'
  | 'PROJECT_UNCLASSIFIED'
  | 'PROJECT_NOT_FOUND';

export interface EvaluateProjectGateInput {
  projectUid: string;
  workIntent: WorkIntent;
  relatedLoopUid?: string;
  actor: ActorContext;
  idempotencyKey: string;
  authorizationRequestUid?: string;
}

/** What bypassing a project's gate for an urgent safety fix would skip. */
export interface GateBypassPreview {
  /** False while the gate is off or nothing blocks it: then there is nothing to bypass. */
  needed: boolean;
  project: string;
  blockers: Array<{ loopUid: string; title: string }>;
}

export interface ProjectGateResult {
  allowed: boolean;
  projectUid: string;
  projectType: ProjectType;
  policyVersion: number;
  blockerUids: string[];
  reasonCode: ProjectGateReasonCode;
  allowedIntents: WorkIntent[];
  evaluatedAt: string;
  idempotentReplay: boolean;
}

export interface LegacyLoopCandidate {
  itemUid: string;
  project: string;
  status: StatusValue;
  routineType: RoutineType | null;
  nextSteps: string[];
  snoozedUntil: string | null;
  outcome: OutcomeValue | null;
  reasons: Array<'non_empty_next_steps' | 'snoozed' | 'active_debugging' | 'resolved'>;
}

export interface LegacyLoopCandidateReport {
  generatedAt: string;
  total: number;
  byReason: Record<string, number>;
  candidates: LegacyLoopCandidate[];
  dedicatedLoopsCreated: 0;
}

export interface OpenLoopShadowTelemetry {
  generatedAt: string;
  projectUid: string | null;
  projectName: string | null;
  projectType: ProjectType | null;
  lifecycleState: ProjectLifecycleState | null;
  legacySource: 'legacy_memory_items';
  dedicatedSource: 'dedicated_open_loops';
  legacyCount: number;
  dedicatedCount: number;
  divergence: number;
  brainInvariantSatisfied: boolean;
  /** True when new tasks in this project are refused while dedicated loops are open. */
  gateEnforced: boolean;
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

export interface ProjectProposal {
  id: number;
  proposalUid: string;
  project: string;
  proposalType: ProposalType;
  payload: ProjectProposalPayload;
  rationale: string | null;
  confidence: number | null;
  status: ProposalStatus;
  sourceTaskUid: string | null;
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
  sourceTaskUid?: string;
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
  dedicatedLoops: number;
  openDedicatedLoops: number;
  tasks: number;
  relationships: number;
  /** The source's gate is on and the target's is off. */
  losesGate: boolean;
  /** The target's gate is on, and an open loop that moves there will block it. */
  blocksTarget: boolean;
  /** The source is held back from background tasks, so the target will be too. */
  becomesHeldBack: boolean;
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
  rewrittenTaskUids: string[];
  rewrittenProposalUids: string[];
  /** Waiting suggestions about the project that is gone. */
  withdrawnProposalUids: string[];
  movedLoopUids: string[];
  backupPath: string;
}

// ---------------------------------------------------------------------------
// Project Review (project_review duty)
// ---------------------------------------------------------------------------
export type ProjectReviewSkipReason =
  | 'disabled'
  | 'cooldown'
  | 'project_not_found'
  | 'below_item_threshold'
  | 'held_back';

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

// ---------------------------------------------------------------------------
// Vault Task
// ---------------------------------------------------------------------------
export interface TaskProviderAttemptError {
  provider: 'openrouter' | 'llm-hub';
  models: string[];
  error: string;
  timestamp: string;
}

export interface TaskResultMetadata extends Record<string, unknown> {
  primaryProviderError?: TaskProviderAttemptError;
  /**
   * Unsuccessful provider attempts that preceded the provider which
   * ultimately completed the task.
   */
  providerAttempts?: TaskProviderAttemptError[];
}

export interface VaultTask {
  id: number;
  taskUid: string;
  title: string;
  taskType: TaskType;
  status: TaskStatus;
  priority: TaskPriority;
  project: string | null;
  prompt: string;
  context: Record<string, unknown>;
  routedModel: string | null;
  resultText: string | null;
  resultMetadata: TaskResultMetadata | null;
  errorMessage: string | null;
  retryCount: number;
  maxRetries: number;
  parentTaskUid: string | null;
  sourceMemoryUid: string | null;
  targetMemoryUid: string | null;
  workIntent?: WorkIntent;
  relatedLoopUid?: string | null;
  createdBy: string;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

/** Ask for a summary of several memories, as a task. */
export interface ClusterSummaryInput {
  itemUids: string[];
  queryContext?: string;
  project?: string;
  createdBy: string;
}

// ---------------------------------------------------------------------------
// Create Task Input
// ---------------------------------------------------------------------------
export interface CreateTaskInput {
  title: string;
  taskType: TaskType;
  prompt: string;
  priority?: TaskPriority;
  /** Canonical project scope. Required: task admission is governed per project. */
  project: string;
  context?: Record<string, unknown>;
  maxRetries?: number;
  parentTaskUid?: string;
  sourceMemoryUid?: string;
  targetMemoryUid?: string;
  workIntent?: WorkIntent;
  relatedLoopUid?: string;
  actor?: ActorContext;
  authorizationRequestUid?: string;
  /** Durable task-creation idempotency key; exact replays return the original row. */
  idempotencyKey?: string;
  /** Who asks for it: `user`, `system`, or the name of the agent's client. */
  createdBy: string;
}

// ---------------------------------------------------------------------------
// Find Task Query
// ---------------------------------------------------------------------------
export interface FindTaskQuery {
  status?: TaskStatus;
  taskType?: TaskType;
  priority?: TaskPriority;
  project?: string;
  createdBy?: string;
  limit?: number;
  offset?: number;
}

// ---------------------------------------------------------------------------
// Task Queue Stats
// ---------------------------------------------------------------------------
export interface TaskQueueStats {
  pending: number;
  running: number;
  completed: number;
  failed: number;
  cancelled: number;
  byType: Record<string, number>;
}

// ---------------------------------------------------------------------------
// Agent Duties
// ---------------------------------------------------------------------------
export interface DuplicateMatch {
  itemUid: string;
  title: string;
  similarity: number;
  suggestedAction: 'merge' | 'link';
}

export interface DuplicateDetectionResult {
  sourceItemUid: string;
  matches: DuplicateMatch[];
  linkedItemUids: string[];
}

export interface AgentDutyScheduleTask {
  taskUid: string;
  taskType: TaskType;
  reason: 'quality_check' | 'metadata_organize' | 'duplicate_review';
}

export interface AgentDutyScheduleResult {
  sourceItemUid: string;
  createdTasks: AgentDutyScheduleTask[];
  duplicateDetection: DuplicateDetectionResult;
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
// Model Route Configuration
// ---------------------------------------------------------------------------
export interface ModelRouteConfig {
  taskType: TaskType;
  modelId: string;
  fallbackModelId?: string;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

export interface ModelRoutingTable {
  routes: ModelRouteConfig[];
  defaultModelId: string;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
export interface VaultSettings {
  vault_root: string;
  openrouter_api_key: string;
  enrichment_model: string;
  enrichment_enabled: boolean;
  recall_max_results: number;
  recall_compact_limit?: number;
  recall_top_match_limit?: number;
  recall_detail_expansion_limit?: number;
  recall_related_limit?: number;
  recall_proactive_limit?: number;
  auto_log: boolean;
  model_routing_table?: Partial<ModelRoutingTable> | null;
  [key: string]: unknown;
}
