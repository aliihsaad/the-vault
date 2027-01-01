// ============================================================================
// Vault Core — Public API
// ============================================================================

export { Vault } from './vault.js';

// Types
export type {
  MemoryItem,
  MemoryUpdates,
  SaveMemoryInput,
  SaveMemoryResult,
  FindMemoryQuery,
  RecallQuery,
  MemoryPack,
  DedicatedLoopClosure,
  OpenLoopIdentity,
  MemoryItemDetail,
  MemoryReference,
  ListedMemory,
  MemoryText,
  MemoryHistory,
  MemoryVersion,
  MemoryVersionSummary,
  RestoredMemory,
  WrittenMemory,
  FileCheckResult,
  MatchStrength,
  RecallCheck,
  RecallCheckOptions,
  RecallMatch,
  UnclearQuestion,
  Project,
  CreateProjectInput,
  ActorContext,
  AuthorizationPolicy,
  EvidencePolicy,
  EvidencePolicyRequirements,
  OpenLoopInstallationDefaults,
  ProjectClassificationConfig,
  ClassifyProjectInput,
  ConvertProjectTypeInput,
  ProjectClassificationReport,
  ProjectClassificationResult,
  TransitionProjectLifecycleInput,
  ProjectLifecycleTransitionResult,
  Tag,
  MemoryLink,
  ActivityLogEntry,
  VaultSettings,
  VaultTask,
  TaskProviderAttemptError,
  TaskResultMetadata,
  CreateTaskInput,
  FindTaskQuery,
  TaskQueueStats,
  DuplicateMatch,
  DuplicateDetectionResult,
  AgentDutyScheduleTask,
  AgentDutyScheduleResult,
  MergeMemoryItemsResult,
  AgentDutyMaintenanceResult,
  StaleArchivalOptions,
  ProjectBriefing,
  ProjectRelationship,
  AddProjectRelationshipInput,
  ProjectProposal,
  ProjectProposalPayload,
  CreateProjectProposalInput,
  DecideProjectProposalInput,
  DecideProjectProposalResult,
  FindProjectProposalsQuery,
  MergeProjectInput,
  MergeProjectResult,
  ProjectMergePlan,
  MemoryDeletionPlan,
  DeleteMemoriesInput,
  DeleteMemoriesResult,
  PendingSnoozeRequest,
  GateBypassPreview,
  ProjectReviewOptions,
  ProjectReviewResult,
  ProjectReviewSkipReason,
  ModelRouteConfig,
  ModelRoutingTable,
  OpenLoop,
  OpenLoopBucket,
  OpenLoopKind,
  OpenLoopReason,
  MemoryOpenLoopReason,
  ResolveLoopInput,
  ListOpenLoopsInput,
  OpenLoopListItem,
  ListOpenLoopsResult,
  CountOpenLoopsInput,
  CountOpenLoopsResult,
  ResolveLoopBatchItemInput,
  ResolveLoopBatchInput,
  ResolveLoopBatchFailure,
  ResolveLoopBatchFailureReason,
  ResolveLoopBatchResult,
  DedicatedOpenLoop,
  LoopEvidenceReference,
  AddLoopEvidenceReferenceInput,
  CreateOpenLoopInput,
  CreateOpenLoopResult,
  OpenLoopMutationResult,
  ListDedicatedOpenLoopsInput,
  ListDedicatedOpenLoopsResult,
  CountDedicatedOpenLoopsInput,
  CountDedicatedOpenLoopsResult,
  TransitionOpenLoopInput,
  AddLoopEvidenceInput,
  ResolveOpenLoopInput,
  ResolveOpenLoopResult,
  RecoverOpenLoopInput,
  RequestLoopSnoozeInput,
  DecideLoopSnoozeInput,
  RequestLoopSnoozeResult,
  ApprovalRequest,
  ApprovalRecord,
  SnoozeDecisionResult,
  ProjectGateReasonCode,
  EvaluateProjectGateInput,
  ProjectGateResult,
  LegacyLoopCandidate,
  LegacyLoopCandidateReport,
  OpenLoopShadowTelemetry,
} from './types/index.js';

export {
  OPEN_LOOP_REASON_CODES,
  OpenLoopServiceError,
  isOpenLoopServiceError,
} from './services/open-loop-errors.js';
export type { OpenLoopReasonCode } from './services/open-loop-errors.js';

export { isDiscarded } from './services/discarded.js';
export { describeFileCheck } from './services/memory-file-check.service.js';
export { describeProjectMerge } from './services/project-merge-summary.js';
export { quote } from './utils/quote.js';
export { closestProjectNames } from './services/project-lookup.service.js';
export { closestMatches } from './utils/closest-match.js';
export { InvalidDateError } from './utils/date-input.js';

export {
  assertAuthorized,
  authorizeProjectAction,
  createAuthorizationPolicy,
  evaluateAuthorizationPolicy,
  isActorEligible,
  recordExternalApprovalDecision,
} from './services/authorization.service.js';
export type {
  AuthorizationEvaluation,
  CreateAuthorizationPolicyInput,
  RecordExternalApprovalDecisionInput,
} from './services/authorization.service.js';

export {
  buildProjectClassificationDryRun,
  classifyProject,
  convertProjectType,
} from './services/project-classification.service.js';

export {
  addLoopEvidence,
  countDedicatedOpenLoops,
  createOpenLoop,
  expireDueSnoozes,
  getOpenLoop,
  listDedicatedOpenLoops,
  recoverOpenLoop,
  resolveOpenLoop,
  resumeDependencySnooze,
  transitionOpenLoop,
} from './services/open-loop.service.js';
export type { OpenLoopMutationHooks } from './services/open-loop.service.js';

export {
  decideLoopSnooze,
  requestLoopSnooze,
} from './services/loop-snooze.service.js';

export {
  evaluateProjectGate,
  evaluateProjectGateSnapshot,
} from './services/project-gate.service.js';

export { transitionProjectLifecycle } from './services/project-lifecycle.service.js';

export {
  getOpenLoopShadowTelemetry,
  inventoryLegacyLoopCandidates,
} from './services/open-loop-migration.service.js';

// Controlled values
export {
  MEMORY_TYPES,
  ROUTINE_TYPES,
  STATUS_VALUES,
  STATUS_INPUT_VALUES,
  PRIORITY_VALUES,
  SOURCE_APPS,
  LINK_TYPES,
  PROJECT_LINK_TYPES,
  PROPOSAL_TYPES,
  PROPOSAL_STATUSES,
  ACTION_TYPES,
  MEMORY_TYPE_PRIORITY,
  PRIORITY_BOOST,
  TASK_TYPES,
  TASK_STATUSES,
  TASK_PRIORITIES,
  OUTCOME_VALUES,
  PROJECT_TYPES,
  PROJECT_LIFECYCLE_STATES,
  AUTHORIZATION_POLICY_MODES,
  AUTHORIZATION_ACTIONS,
  ACTOR_KINDS,
  LOOP_STATES,
  NONTERMINAL_LOOP_STATES,
  LOOP_OUTCOMES,
  LOOP_PRIORITIES,
  LOOP_BLOCKING_SCOPES,
  LOOP_TRIGGER_KINDS,
  LOOP_EVENT_TYPES,
  WORK_INTENTS,
  EVIDENCE_KINDS,
  APPROVAL_DECISIONS,
} from './rules/controlled-values.js';

export {
  GRAPHIFY_BUILD_MODES,
  GRAPHIFY_FRESHNESS_STATES,
  GRAPHIFY_IGNORE_FILENAME,
  GRAPHIFY_INSTALL_PROFILES,
  GRAPHIFY_RUNTIME_MODES,
  createGraphifySourceFilter,
  GraphifyBuildModeSchema,
  GraphifyFreshnessStateSchema,
  GraphifyInstallProfileSchema,
  GraphifyRuntimeModeSchema,
} from './rules/graphify.js';

export {
  VAULT_COLLAB_RUNTIME_MODES,
  VaultCollabRuntimeModeSchema,
} from './rules/vault-collab.js';

export type {
  MemoryType,
  RoutineType,
  StatusValue,
  StatusInput,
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
} from './rules/controlled-values.js';

export type {
  GraphifyBuildMode,
  GraphifyFreshnessState,
  GraphifyInstallProfile,
  GraphifyRuntimeMode,
} from './rules/graphify.js';

export type {
  VaultCollabRuntimeMode,
} from './rules/vault-collab.js';

export type {
  GraphifyArtifactDiscoveryResult,
  GraphifyArtifactPaths,
  GraphifyArtifactJsonReadResult,
  GraphifyArtifactReadAvailable,
  GraphifyArtifactReadFallback,
  GraphifyArtifactReadStatus,
  GraphifyArtifactReportReadResult,
  GraphifyArtifactTextReadAvailable,
  GraphifyBuildRecord,
  GraphifyBuildBlockedReason,
  GraphifyCorpusExportResult,
  GraphifyDebounceConfig,
  GraphifyGraphContextBase,
  GraphifyGraphContextStatus,
  GraphifyGraphEdgeContext,
  GraphifyGraphFallbackReason,
  GraphifyGraphImpactInput,
  GraphifyGraphImpactResult,
  GraphifyGraphNeighborsInput,
  GraphifyGraphNeighborsResult,
  GraphifyGraphNodeContext,
  GraphifyGraphNodeInput,
  GraphifyGraphNodeResult,
  GraphifyGraphQueryInput,
  GraphifyGraphQueryResult,
  GraphifyGraphShortestPathInput,
  GraphifyGraphShortestPathResult,
  GraphifyGraphStats,
  GraphifyHtmlArtifactAvailable,
  GraphifyHtmlArtifactMissing,
  GraphifyHtmlArtifactResult,
  GraphifyImpactFileContext,
  GraphifyMemoryExportEntry,
  GraphifyMemoryExportOpenLoopState,
  GraphifyProjectStatus,
  GraphifyProjectState,
  GraphifyProjectUiState,
  GraphifyRecallBudget,
  GraphifyRecallContextInput,
  GraphifyRecallContextResult,
  GraphifyRecallGraphContext,
  GraphifyRecallTelemetry,
  GraphifyReportSnippet,
  GraphifyRuntimeConfig,
  GraphifyScheduledFullRebuildPlan,
  GraphifyScheduledFullRebuildReason,
  GraphifySemanticConfig,
  GraphifySemanticModeStatus,
  GraphifyShortestPathContext,
  GraphifySourceRootCandidate,
  GraphifySourceManifest,
  ExportGraphifyCorpusInput,
  PlanGraphifyScheduledFullRebuildInput,
  RecordGraphifyBuildInput,
  SaveGraphifyRuntimeConfigInput,
  UpsertGraphifyProjectStateInput,
} from './types/graphify.js';

export type {
  SaveVaultCollabRuntimeConfigInput,
  VaultCollabAgentRequestInput,
  VaultCollabAgentRequestProvider,
  VaultCollabClientType,
  VaultCollabDashboardCounts,
  VaultCollabDashboardOptions,
  VaultCollabDashboardSnapshot,
  VaultCollabDashboardActionInput,
  VaultCollabDashboardActor,
  VaultCollabDeliveryAttemptSnapshot,
  VaultCollabDeliveryAttemptStatus,
  VaultCollabEventTypeSnapshot,
  VaultCollabEventSnapshot,
  VaultCollabHandoffPriority,
  VaultCollabHandoffActionAffordance,
  VaultCollabHandoffActionKind,
  VaultCollabHandoffActionSet,
  VaultCollabHandoffSnapshot,
  VaultCollabHandoffStatus,
  VaultCollabJsonRecord,
  VaultCollabLaunchCommand,
  VaultCollabLaunchRequestSnapshot,
  VaultCollabLaunchRequestStatus,
  VaultCollabPolicyPackActionInput,
  VaultCollabPolicyPackSnapshot,
  VaultCollabRoleProfileAliasSnapshot,
  VaultCollabRoleProfileSkillsSnapshot,
  VaultCollabRoleProfileSnapshot,
  VaultCollabRuntimeConfig,
  VaultCollabSessionAdapterType,
  VaultCollabSessionConnectionState,
  VaultCollabSessionSnapshot,
  VaultCollabSessionSnapshotV1,
  VaultCollabSessionStatus,
  VaultCollabSnapshotRiskLevel,
  VaultCollabSnapshotState,
  VaultCollabActionInvocation,
  VaultCollabActionResult,
} from './types/vault-collab.js';

export {
  getGraphifyExtensionPaths,
  getGraphifyProjectPaths,
} from './services/graphify-paths.service.js';

export {
  getVaultCollabExtensionPaths,
} from './services/vault-collab-paths.service.js';

export type {
  GraphifyExtensionPaths,
  GraphifyProjectPaths,
} from './services/graphify-paths.service.js';

export type {
  VaultCollabExtensionPaths,
} from './services/vault-collab-paths.service.js';

export {
  getDefaultGraphifyRuntimeConfig,
  getGraphifyRuntimeConfig,
  resetGraphifyRuntimeConfig,
  saveGraphifyRuntimeConfig,
} from './services/graphify-config.service.js';

export {
  getDefaultVaultCollabRuntimeConfig,
  getVaultCollabRuntimeConfig,
  resetVaultCollabRuntimeConfig,
  saveVaultCollabRuntimeConfig,
} from './services/vault-collab-config.service.js';

export {
  getGraphifyBuildHistory,
  getGraphifyProjectStatus,
  getGraphifyProjectState,
  recordGraphifyBuild,
  setGraphifyProjectEnabled,
  setGraphifyProjectSourceRoot,
  upsertGraphifyProjectState,
} from './services/graphify-project.service.js';

export {
  checkGraphifyUpdate,
  compareGraphifyVersions,
  detectGraphifyRuntime,
  fetchLatestGraphifyVersion,
  parseGraphifyVersionOutput,
  planGraphifyInstall,
  planGraphifyUpdate,
  resolveGraphifyCommandForRuntimeConfig,
} from './services/graphify-runtime.service.js';

export {
  VAULT_COLLAB_PACKAGE_SPEC,
  VAULT_COLLAB_REPOSITORY_URL,
  detectVaultCollabRuntime,
  planVaultCollabInstall,
  resolveVaultCollabCliPath,
  resolveVaultCollabMcpServerPath,
} from './services/vault-collab-runtime.service.js';

export {
  getVaultCollabDashboardSnapshot,
} from './services/vault-collab-dashboard.service.js';

export {
  approveVaultCollabLaunchRequest,
  buildVaultCollabLaunchCommand,
  buildVaultCollabDashboardSessionInvocation,
  buildVaultCollabActionInvocation,
  buildVaultCollabHandoffActionsInvocation,
  executeVaultCollabAction,
  executeVaultCollabDashboardSessionRegistration,
  executeVaultCollabHandoffActions,
  redactVaultCollabActionInvocation,
} from './services/vault-collab-actions.service.js';

export type {
  VaultCollabActionRunner,
  VaultCollabActionRunnerResult,
  VaultCollabDashboardSessionInput,
  VaultCollabDashboardSessionRegistrationResult,
  VaultCollabLaunchApprovalResult,
} from './services/vault-collab-actions.service.js';

export type {
  VaultCollabDetectedPath,
  VaultCollabInstallPlan,
  VaultCollabPackageInfo,
  VaultCollabRuntimeStatus,
} from './services/vault-collab-runtime.service.js';

export {
  exportGraphifyProjectCorpus,
} from './services/graphify-corpus.service.js';

export {
  buildGraphifyProjectGraph,
  hasActiveGraphifyBuilds,
  isGraphifyBuildActive,
} from './services/graphify-build.service.js';

export type {
  BuildGraphifyProjectGraphInput,
  GraphifyBuildProcessOptions,
  GraphifyBuildProcessResult,
  GraphifyBuildProcessRunner,
  GraphifyProjectBuildResult,
} from './services/graphify-build.service.js';

export {
  GraphifyBuildQueue,
  markGraphifyProjectStale,
  markGraphifyProjectStaleForMemoryChange,
  shouldMarkGraphifyStaleForMemoryChange,
  shouldTriggerGraphifyBuildForWatchEvent,
} from './services/graphify-build-queue.service.js';

export type {
  GraphifyBuildQueueClock,
  GraphifyBuildQueueOptions,
  GraphifyBuildQueueProjectRuntimeState,
  GraphifyBuildQueueProjectStore,
  GraphifyBuildQueueReason,
  GraphifyBuildQueueStaleResult,
  GraphifyBuildQueueTimers,
  GraphifyBuildQueueTrigger,
  GraphifyBuildQueueTriggerResult,
  GraphifyBuildQueueTriggerStatus,
  GraphifyQueuedBuildExecutor,
  GraphifyQueuedBuildRequest,
} from './services/graphify-build-queue.service.js';

export {
  discoverGraphifyArtifacts,
  getGraphifyHtmlArtifact,
  readGraphifyArtifactJson,
  readGraphifyArtifactReport,
  readGraphStatsFromGraphJson,
  resolveGraphifyArtifactPath,
} from './services/graphify-artifact.service.js';

export type {
  GraphifyArtifactReadOptions,
} from './services/graphify-artifact.service.js';

export {
  explainGraphifyImpact,
  getGraphifyNeighborsContext,
  getGraphifyNodeContext,
  getGraphifyShortestPathContext,
  queryGraphifyProjectGraph,
} from './services/graphify-query.service.js';

export {
  assertGraphifySemanticBuildAllowed,
  getGraphifySemanticModeStatus,
  planGraphifyScheduledFullRebuild,
} from './services/graphify-quality.service.js';

export {
  buildRecallWithGraphContext,
} from './services/graphify-recall.service.js';

export type {
  RecallWithGraphContextSource,
} from './services/graphify-recall.service.js';

export {
  buildGraphifyRecallTelemetry,
  toGraphifyTelemetryLogMetadata,
} from './services/graphify-telemetry.service.js';

export type {
  BuildGraphifyRecallTelemetryInput,
} from './services/graphify-telemetry.service.js';

export {
  DEFAULT_GRAPHIFY_INSTRUCTION_BODY,
  GRAPHIFY_INSTRUCTION_END_MARKER,
  GRAPHIFY_INSTRUCTION_START_MARKER,
  applyGraphifyInstructionSync,
  buildGraphifyInstructionSection,
  buildGraphifyInstructionSyncPreview,
  previewGraphifyInstructionSync,
  removeGraphifyInstructionSection,
  upsertGraphifyInstructionSection,
} from './services/graphify-instruction-sync.service.js';

export type {
  BuildGraphifyInstructionSyncPreviewInput,
  GraphifyInstructionSyncInput,
  GraphifyInstructionSyncOperation,
  GraphifyInstructionSyncPreview,
  GraphifyInstructionTarget,
} from './services/graphify-instruction-sync.service.js';

export type {
  CheckGraphifyUpdateInput,
  DetectGraphifyRuntimeInput,
  FetchLatestGraphifyVersionInput,
  GraphifyAvailableTools,
  GraphifyCommandResult,
  GraphifyCommandRunner,
  GraphifyDetectedCli,
  GraphifyDetectedTool,
  GraphifyFetchLike,
  GraphifyInstallCommandPreview,
  GraphifyInstallPlan,
  GraphifyInstaller,
  GraphifyLatestVersionResult,
  GraphifyRuntimeStatus,
  GraphifyUpdateCheck,
  GraphifyUpdatePlan,
  PlanGraphifyInstallInput,
  PlanGraphifyUpdateInput,
} from './services/graphify-runtime.service.js';

// Validation schemas (useful for MCP server)
export {
  MEMORY_CONTENT_MAX_CHARS,
  SaveMemoryInputSchema,
  FindMemoryQuerySchema,
  RecallQuerySchema,
  UpdateMemoryInputSchema,
  CreateTaskInputSchema,
  FindTaskQuerySchema,
  ResolveLoopInputSchema,
  ActorContextSchema,
  CreateProjectInputSchema,
  ProjectClassificationConfigSchema,
  ClassifyProjectInputSchema,
  ConvertProjectTypeInputSchema,
  CreateOpenLoopInputSchema,
  ListDedicatedOpenLoopsInputSchema,
  CountDedicatedOpenLoopsInputSchema,
  TransitionOpenLoopInputSchema,
  AddLoopEvidenceReferenceInputSchema,
  AddLoopEvidenceInputSchema,
  ResolveOpenLoopInputSchema,
  RecoverOpenLoopInputSchema,
  RequestLoopSnoozeInputSchema,
  DecideLoopSnoozeInputSchema,
  EvaluateProjectGateInputSchema,
} from './rules/validation.js';

export {
  DEFAULT_AUTHORIZATION_POLICY_UID,
  DEFAULT_EVIDENCE_POLICY_UID,
  getAuthorizationPolicy,
  getEvidencePolicy,
  getOpenLoopInstallationDefaults,
  seedOpenLoopPolicies,
} from './services/open-loop-policy.service.js';

// Model routing
export {
  DEFAULT_MODEL_ROUTING,
  resolveModelRoute,
  mergeRoutingTable,
} from './rules/model-routing.js';

// Naming helpers
export { slugify } from './rules/naming.js';

// Config
export { DEFAULT_VAULT_ROOT } from './config/vault-root.js';

// Enrichment
export { detectDuplicates } from './services/enrichment.service.js';
export {
  OpenRouterClient,
  OpenAICompatibleClient,
  FailoverEnrichmentClient,
  EnrichmentError,
  createProviderClient,
  normalizeProviderBaseUrl,
  isProviderConfigUsable,
  AI_PROVIDER_IDS,
} from './services/openrouter-client.js';
export type {
  AiProviderId,
  AiProviderConfig,
  AiProviderChain,
  OpenAICompatibleClientOptions,
  ProviderModelSummary,
} from './services/openrouter-client.js';
export {
  getAiProviderDisplayName,
  getPrimaryProviderId,
  getFallbackProviderId,
  getEnrichmentModelKey,
  getRoutingTableKey,
  resolveAiProviderSettings,
} from './config/settings.js';
export type {
  EnrichmentModelSettingKey,
  ResolvedAiProviderSettings,
} from './config/settings.js';
export { TaskExecutor } from './services/task-executor.js';
export type { TaskRunnerClaim } from './services/task-runner.service.js';
export type {
  TaskExecutorEvent,
  TaskExecutorEventType,
  TaskExecutorOptions,
  TaskExecutorStatus,
} from './services/task-executor.js';
export type { StaleTaskRecoveryResult } from './services/task.service.js';
export { applyDutyTaskResult, parseDutySuggestion } from './services/duty-apply.service.js';
export type { DutyApplyResult } from './services/duty-apply.service.js';
export type {
  EnrichmentClient,
  CompletionParams,
  CompletionResult,
  ImageGenerationParams,
  GeneratedImage,
  ImageGenerationResult,
} from './services/openrouter-client.js';

// Portable crypto (shared secret access between desktop + MCP server)
export { portableEncrypt, portableDecrypt } from './utils/portable-crypto.js';
export type { PortableEncryptedValue } from './utils/portable-crypto.js';
