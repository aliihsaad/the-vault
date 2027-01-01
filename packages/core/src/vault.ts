// ============================================================================
// Vault — Main Vault Class
// The primary entry point that ties all services together.
// ============================================================================

import { getDatabase, initializeSchema, closeDatabase, resetConnection, type VaultDB } from './database/connection.js';
import {
  getOpenLoopInstallationDefaults,
  seedOpenLoopPolicies,
} from './services/open-loop-policy.service.js';
import {
  createAuthorizationPolicy,
  recordExternalApprovalDecision as recordExternalApprovalDecisionService,
  type CreateAuthorizationPolicyInput,
  type RecordExternalApprovalDecisionInput,
} from './services/authorization.service.js';
import {
  buildProjectClassificationDryRun,
  classifyProject,
  convertProjectType,
} from './services/project-classification.service.js';
import {
  addLoopEvidence,
  countDedicatedOpenLoops,
  createOpenLoop,
  expireDueSnoozes,
  getOpenLoop as getDedicatedOpenLoop,
  listDedicatedOpenLoops,
  recoverOpenLoop,
  resolveOpenLoop,
  resumeDependencySnooze,
  transitionOpenLoop,
} from './services/open-loop.service.js';
import { countOpenLoops, listOpenLoops, rankOpenLoops } from './services/open-loop-reader.service.js';
import { closestProjectNames, requireProjectRow } from './services/project-lookup.service.js';
import { agentActor, userActor } from './services/actor.service.js';
import { decideLoopSnooze, listSnoozeRequests, requestLoopSnooze } from './services/loop-snooze.service.js';
import { evaluateProjectGate, previewGateBypass } from './services/project-gate.service.js';
import { transitionProjectLifecycle } from './services/project-lifecycle.service.js';
import {
  getOpenLoopShadowTelemetry,
  inventoryLegacyLoopCandidates,
} from './services/open-loop-migration.service.js';
import {
  initializeVaultRoot,
  getDatabasePath,
  getLogsPath,
  DEFAULT_VAULT_ROOT,
} from './config/vault-root.js';
import {
  seedDefaultSettings,
  getSetting,
  setSetting,
  getAllSettings,
  isProjectHeldBack,
  getPrimaryProviderId,
  getFallbackProviderId,
  getRoutingTableKey,
} from './config/settings.js';
import { saveMemory } from './services/save.service.js';
import { findMemory, recallContext, getLatest, getMemoryDetail } from './services/retrieve.service.js';
import { checkRecall } from './services/recall-check.service.js';
import {
  updateMemory,
  archiveMemory,
  markMemoryStale,
  markMemoryPendingDelete,
  restoreMemoryVersion,
} from './services/memory-update.service.js';
import { getMemoryHistory, getMemoryVersion } from './services/memory-history.service.js';
import { resolveLoop, resolveLoopBatch } from './services/loop-resolution.service.js';
import { getRecentLogs, isBehindLogFile, logActivity } from './services/log.service.js';
import { backupDatabaseIfDue } from './services/backup.service.js';
import { promoteMemory } from './services/promotion.service.js';
import { suggestPromotions } from './services/promotion-suggestion.service.js';
import { listFileJobs, runFileQueue } from './services/memory-file-queue.service.js';
import {
  checkMemoryFiles,
  claimFileCheck,
  describeFileCheck,
  finishFileCheck,
  requestFileCheck,
} from './services/memory-file-check.service.js';
import { deleteMemories, planMemoryDeletion } from './services/memory-deletion.service.js';
import { getProjectContents, removeEmptyProject } from './services/project-removal.service.js';
import { mergeProject, planProjectMerge } from './services/project-merge.service.js';
import { repairPromotions } from './services/promotion-repair.service.js';
import { claimMemoryCleanUp, claimTaskRunner, releaseTaskRunner, type TaskRunnerClaim } from './services/task-runner.service.js';
import {
  createTask as createTaskService,
  findTasks as findTasksService,
  getTask as getTaskService,
  claimNextTask as claimNextTaskService,
  completeTask as completeTaskService,
  failTask as failTaskService,
  cancelTask as cancelTaskService,
  retryTask as retryTaskService,
  recoverStaleRunningTasks as recoverStaleRunningTasksService,
  getTaskQueueStats as getTaskQueueStatsService,
  type StaleTaskRecoveryResult,
} from './services/task.service.js';
import {
  applyDutyTaskResult as applyDutyTaskResultService,
  type DutyApplyResult,
} from './services/duty-apply.service.js';
import {
  schedulePostSaveDuties as schedulePostSaveDutiesService,
  executeDuplicateDetection as executeDuplicateDetectionService,
  mergeMemoryItems as mergeMemoryItemsService,
  executeStaleArchival as executeStaleArchivalService,
  executeProjectReview as executeProjectReviewService,
  getMemoryItemSnapshot,
  buildProjectBriefing as buildProjectBriefingService,
  requestClusterSummary as requestClusterSummaryService,
} from './services/agent-duties.service.js';
import {
  listProjects,
  createProject,
  getProject,
  requireProject,
  getProjectsMomentum,
  updateProjectDescription,
  listProjectRelationships,
  addProjectRelationship,
  removeProjectRelationship,
} from './services/project.service.js';
import {
  createProjectProposal,
  listProjectProposals,
  getProjectProposal,
  decideProjectProposal,
} from './services/proposal.service.js';
import {
  getProjectWorkspace,
  listProjectWorkspaces,
  removeProjectWorkspace,
  setProjectWorkspace,
  validateWorkspacePath,
} from './services/workspace-registry.service.js';
import { buildProjectContextPack } from './services/project-context-pack.service.js';
import {
  getGraphifyRuntimeConfig,
  resetGraphifyRuntimeConfig,
  saveGraphifyRuntimeConfig,
} from './services/graphify-config.service.js';
import {
  getVaultCollabRuntimeConfig,
  resetVaultCollabRuntimeConfig,
  saveVaultCollabRuntimeConfig,
} from './services/vault-collab-config.service.js';
import {
  getGraphifyBuildHistory,
  getGraphifyProjectStatus,
  getGraphifyProjectState,
  recordGraphifyBuild,
  setGraphifyProjectEnabled,
  setGraphifyProjectSourceRoot,
  upsertGraphifyProjectState,
} from './services/graphify-project.service.js';
import {
  checkGraphifyUpdate,
  detectGraphifyRuntime,
  planGraphifyInstall,
  planGraphifyUpdate,
} from './services/graphify-runtime.service.js';
import {
  detectVaultCollabRuntime,
  planVaultCollabInstall,
} from './services/vault-collab-runtime.service.js';
import { getVaultCollabDashboardSnapshot } from './services/vault-collab-dashboard.service.js';
import { exportGraphifyProjectCorpus } from './services/graphify-corpus.service.js';
import {
  buildGraphifyProjectGraph,
  hasActiveGraphifyBuilds,
  isGraphifyBuildActive,
} from './services/graphify-build.service.js';
import {
  discoverGraphifyArtifacts,
  getGraphifyHtmlArtifact,
  readGraphifyArtifactJson,
  readGraphifyArtifactReport,
  resolveGraphifyArtifactPath,
} from './services/graphify-artifact.service.js';
import {
  explainGraphifyImpact,
  getGraphifyNeighborsContext,
  getGraphifyNodeContext,
  getGraphifyShortestPathContext,
  queryGraphifyProjectGraph,
} from './services/graphify-query.service.js';
import {
  getGraphifySemanticModeStatus as getGraphifySemanticModeStatusForConfig,
  planGraphifyScheduledFullRebuild as planGraphifyScheduledFullRebuildForProject,
} from './services/graphify-quality.service.js';
import { buildRecallWithGraphContext } from './services/graphify-recall.service.js';
import { toGraphifyTelemetryLogMetadata } from './services/graphify-telemetry.service.js';
import { markGraphifyProjectStaleForMemoryChange } from './services/graphify-build-queue.service.js';
import {
  setEnrichmentClient as setGlobalEnrichmentClient,
  isEnrichmentAvailable as checkEnrichmentAvailable,
} from './services/enrichment.service.js';
import { generateVaultPath, slugify } from './rules/naming.js';
import {
  DEFAULT_MODEL_ROUTING,
  resolveModelRoute,
  mergeRoutingTable,
} from './rules/model-routing.js';
import type { AiProviderId, EnrichmentClient } from './services/openrouter-client.js';
import type { TaskType } from './rules/controlled-values.js';
import type {
  SaveMemoryInput,
  SaveMemoryResult,
  FindMemoryQuery,
  RecallCheck,
  RecallCheckOptions,
  RecallQuery,
  MemoryItem,
  MemoryUpdates,
  WrittenMemory,
  FileCheckResult,
  MemoryHistory,
  MemoryVersion,
  RestoredMemory,
  ListedMemory,
  MemoryItemDetail,
  MemoryPack,
  OpenLoop,
  Project,
  CreateProjectInput,
  OpenLoopInstallationDefaults,
  ClassifyProjectInput,
  ConvertProjectTypeInput,
  ProjectClassificationReport,
  ProjectClassificationResult,
  TransitionProjectLifecycleInput,
  ProjectLifecycleTransitionResult,
  CreateOpenLoopInput,
  CreateOpenLoopResult,
  DedicatedOpenLoop,
  ListDedicatedOpenLoopsInput,
  ListDedicatedOpenLoopsResult,
  CountDedicatedOpenLoopsInput,
  CountDedicatedOpenLoopsResult,
  TransitionOpenLoopInput,
  AddLoopEvidenceInput,
  OpenLoopMutationResult,
  ResolveOpenLoopInput,
  ResolveOpenLoopResult,
  RecoverOpenLoopInput,
  RequestLoopSnoozeInput,
  RequestLoopSnoozeResult,
  DecideLoopSnoozeInput,
  SnoozeDecisionResult,
  PendingSnoozeRequest,
  ActorContext,
  EvaluateProjectGateInput,
  GateBypassPreview,
  ProjectGateResult,
  LegacyLoopCandidateReport,
  OpenLoopShadowTelemetry,
  ProjectMomentum,
  ProjectWorkspaceConfig,
  ProjectWorkspaceRegistry,
  ProjectContextPack,
  ProjectContextPackInput,
  SetProjectWorkspaceInput,
  WorkspaceValidationResult,
  ActivityLogEntry,
  CreateTaskInput,
  FindTaskQuery,
  VaultTask,
  TaskQueueStats,
  AgentDutyScheduleResult,
  DuplicateDetectionResult,
  MergeMemoryItemsResult,
  AgentDutyMaintenanceResult,
  StaleArchivalOptions,
  ProjectBriefing,
  ProjectRelationship,
  AddProjectRelationshipInput,
  ProjectProposal,
  CreateProjectProposalInput,
  DecideProjectProposalInput,
  DecideProjectProposalResult,
  FindProjectProposalsQuery,
  ClusterSummaryInput,
  DeleteMemoriesInput,
  DeleteMemoriesResult,
  MemoryDeletionPlan,
  MergeProjectInput,
  MergeProjectResult,
  ProjectMergePlan,
  ProjectReviewOptions,
  ProjectReviewResult,
  ModelRoutingTable,
  ModelRouteConfig,
  ResolveLoopInput,
  ListOpenLoopsInput,
  ListOpenLoopsResult,
  CountOpenLoopsInput,
  CountOpenLoopsResult,
  ResolveLoopBatchInput,
  ResolveLoopBatchResult,
} from './types/index.js';
import type {
  GraphifyArtifactDiscoveryResult,
  GraphifyArtifactJsonReadResult,
  GraphifyArtifactReportReadResult,
  GraphifyBuildRecord,
  GraphifyCorpusExportResult,
  GraphifyGraphImpactInput,
  GraphifyGraphImpactResult,
  GraphifyGraphNeighborsInput,
  GraphifyGraphNeighborsResult,
  GraphifyGraphNodeInput,
  GraphifyGraphNodeResult,
  GraphifyGraphQueryInput,
  GraphifyGraphQueryResult,
  GraphifyGraphShortestPathInput,
  GraphifyGraphShortestPathResult,
  GraphifyHtmlArtifactResult,
  GraphifyRecallContextInput,
  GraphifyRecallContextResult,
  GraphifyProjectStatus,
  GraphifyProjectState,
  GraphifyRuntimeConfig,
  GraphifyScheduledFullRebuildPlan,
  GraphifySemanticModeStatus,
  ExportGraphifyCorpusInput,
  PlanGraphifyScheduledFullRebuildInput,
  RecordGraphifyBuildInput,
  SaveGraphifyRuntimeConfigInput,
  UpsertGraphifyProjectStateInput,
} from './types/graphify.js';
import type {
  SaveVaultCollabRuntimeConfigInput,
  VaultCollabDashboardOptions,
  VaultCollabDashboardSnapshot,
  VaultCollabRuntimeConfig,
} from './types/vault-collab.js';
import type {
  CheckGraphifyUpdateInput,
  DetectGraphifyRuntimeInput,
  GraphifyInstallPlan,
  GraphifyRuntimeStatus,
  GraphifyUpdateCheck,
  GraphifyUpdatePlan,
  PlanGraphifyInstallInput,
  PlanGraphifyUpdateInput,
} from './services/graphify-runtime.service.js';
import type {
  VaultCollabInstallPlan,
  VaultCollabRuntimeStatus,
} from './services/vault-collab-runtime.service.js';
import type {
  BuildGraphifyProjectGraphInput,
  GraphifyProjectBuildResult,
} from './services/graphify-build.service.js';
import type { GraphifyArtifactReadOptions } from './services/graphify-artifact.service.js';

const FILES_PER_BATCH = 25;
const FILE_BATCH_PAUSE_MS = 50;

export class Vault {
  private db!: VaultDB;
  private vaultRoot: string;
  private dbPath: string;
  private logsPath: string;
  private initialized = false;
  private maintenanceTimers: NodeJS.Timeout[] = [];
  private readonly fileTimers = new Set<NodeJS.Timeout>();

  constructor(rootPath?: string) {
    this.vaultRoot = rootPath || DEFAULT_VAULT_ROOT;
    this.dbPath = getDatabasePath(this.vaultRoot);
    this.logsPath = getLogsPath(this.vaultRoot);
  }

  /**
   * Initialize Vault: create directories, open database, run migrations, seed settings.
   * Must be called before any other method.
   */
  initialize(): void {
    if (this.initialized) return;

    // 1. Create directory structure
    initializeVaultRoot(this.vaultRoot);

    // 2. Open database and create schema
    initializeSchema(this.dbPath);
    this.db = getDatabase(this.dbPath);

    // 3. Seed default settings
    seedDefaultSettings(this.db);
    seedOpenLoopPolicies(this.db);

    // 4. See whether an older database was put back, before anything is logged
    if (isBehindLogFile(this.db, this.logsPath)) requestFileCheck(this.db);

    // 5. Repair what older versions promoted, and then write the files that are
    // behind, such as those of the repaired memories
    this.repairPromotions();
    this.finishFileJobs();

    this.initialized = true;
  }

  /** A failed repair must not keep the vault from opening. The next start tries again. */
  private repairPromotions(): void {
    try {
      repairPromotions(this.db, this.dbPath, this.logsPath);
    } catch (error) {
      this.logError(`Repairing promotions failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Files that couldn't be written, moved or removed when their record changed. */
  private finishFileJobs(): void {
    this.inBackground('Writing memory files', () => listFileJobs(this.db), (jobs) => {
      runFileQueue(this.db, jobs);
    });
  }

  /**
   * Work through a saved list after the start, a few files at a time, so that a
   * large vault stays responsive. What fails stays on the list for the next start.
   */
  private inBackground<Job>(what: string, listJobs: () => Job[], run: (batch: Job[]) => void): void {
    const attempt = (work: () => void) => {
      try {
        work();
      } catch (error) {
        this.logError(`${what} failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    };
    const schedule = (jobs: Job[]) => {
      if (jobs.length === 0) return;
      const timer = setTimeout(() => {
        this.fileTimers.delete(timer);
        attempt(() => {
          run(jobs.slice(0, FILES_PER_BATCH));
          schedule(jobs.slice(FILES_PER_BATCH));
        });
      }, FILE_BATCH_PAUSE_MS).unref();
      this.fileTimers.add(timer);
    };
    attempt(() => schedule(listJobs()));
  }

  private stopFileTimers(): void {
    this.fileTimers.forEach((timer) => clearTimeout(timer));
    this.fileTimers.clear();
  }

  private logError(message: string): void {
    try {
      logActivity(this.db, this.logsPath, { sourceClient: 'system', actionType: 'error', status: 'error', message });
    } catch {
      // The database may be what is broken.
    }
  }

  /**
   * Close the Vault and release resources.
   */
  close(): void {
    this.stopMaintenance();
    this.stopFileTimers();
    closeDatabase();
    this.initialized = false;
  }

  /**
   * Reset the connection (for testing).
   */
  reset(): void {
    this.stopMaintenance();
    this.stopFileTimers();
    resetConnection();
    this.initialized = false;
  }

  /**
   * Once a day for as long as this process runs: back up the database, and then
   * check the memory files. Looks whether that is due shortly after start-up,
   * then hourly, because clients stay open for days.
   */
  startMaintenance(
    report: (line: string) => void,
    { firstCheckMs = 60_000, intervalMs = 60 * 60_000 } = {},
  ): void {
    this.stopMaintenance();
    const run = () => void this.runMaintenance(report);
    this.maintenanceTimers = [setTimeout(run, firstCheckMs), setInterval(run, intervalMs)];
    // A pending check must not keep a finished process alive.
    this.maintenanceTimers.forEach((timer) => timer.unref());
    report('automatic backups are on');
  }

  private stopMaintenance(): void {
    this.maintenanceTimers.forEach((timer) => clearTimeout(timer));
    this.maintenanceTimers = [];
  }

  private async runMaintenance(report: (line: string) => void): Promise<void> {
    await this.maintain('database backup', report, async () => {
      const path = await backupDatabaseIfDue(this.vaultRoot);
      if (path) report(`database backed up to ${path}`);
    });
    await this.maintain('memory file check', report, async () => {
      if (!this.initialized || !claimFileCheck(this.db)) return;
      const result = await checkMemoryFiles(this.db, this.logsPath, () => this.pauseWhileOpen());
      finishFileCheck(this.db);
      report(describeFileCheck(result));
    });
  }

  private async maintain(what: string, report: (line: string) => void, work: () => Promise<void>): Promise<void> {
    try {
      await work();
    } catch (error) {
      const message = `${what} failed: ${error instanceof Error ? error.message : String(error)}`;
      report(message);
      this.logError(message);
    }
  }

  /** Ends after a moment, or never when the vault is closed meanwhile, so that nothing goes on without it. */
  private pauseWhileOpen(): Promise<void> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.fileTimers.delete(timer);
        resolve();
      }, FILE_BATCH_PAUSE_MS).unref();
      this.fileTimers.add(timer);
    });
  }

  /**
   * Compare every memory with its Markdown file now, and bring the two together.
   * Happens once a day by itself, see startMaintenance.
   */
  async checkMemoryFiles(): Promise<FileCheckResult> {
    this.ensureInitialized();
    const result = await checkMemoryFiles(this.db, this.logsPath);
    finishFileCheck(this.db);
    return result;
  }

  // =========================================================================
  // Memory Operations
  // =========================================================================

  /**
   * Save a structured memory item.
   */
  saveMemory(input: SaveMemoryInput): SaveMemoryResult {
    this.ensureInitialized();
    const result = saveMemory(this.db, this.vaultRoot, this.logsPath, input);
    this.markGraphifyStaleAfterMemoryChange(result.item);
    return result;
  }

  /**
   * Search/filter memory items.
   */
  findMemory(query: FindMemoryQuery): ListedMemory[] {
    this.ensureInitialized();
    return findMemory(this.db, this.inKnownProject(query));
  }

  /**
   * Smart recall with ranking — returns a memory pack.
   * Now async to support AI re-ranking and context summary.
   */
  async recallContext(query: RecallQuery): Promise<MemoryPack> {
    this.ensureInitialized();
    return recallContext(this.db, this.logsPath, query);
  }

  /**
   * Asks the questions from the activity log again, and counts how well they are answered.
   */
  checkRecall(options?: RecallCheckOptions): RecallCheck {
    this.ensureInitialized();
    return checkRecall(this.db, options);
  }

  async buildProjectContextPack(input: ProjectContextPackInput): Promise<ProjectContextPack> {
    this.ensureInitialized();
    return buildProjectContextPack(this, input);
  }

  /**
   * Get the N most recent memory items.
   */
  getLatest(project?: string, limit?: number, options?: RetrievalActivityOptions): ListedMemory[] {
    this.ensureInitialized();
    const startTime = Date.now();
    const projectName = this.knownProjectName(project);
    const results = getLatest(this.db, projectName, limit);
    if (options?.logActivity) {
      logActivity(this.db, this.logsPath, {
        sourceClient: options.sourceClient ?? 'system',
        project: projectName,
        actionType: 'recall',
        status: 'success',
        latencyMs: Date.now() - startTime,
        message: projectName
          ? `Retrieved ${results.length} latest memory item(s) for ${projectName}`
          : `Retrieved ${results.length} latest memory item(s)`,
        metadata: {
          recallKind: 'latest',
          requestedLimit: limit ?? 10,
          resultCount: results.length,
          itemUids: results.map((item) => item.itemUid),
        },
      });
    }
    return results;
  }

  /**
   * Get full detail for a memory item.
   */
  getMemoryDetail(itemUid: string, options?: MemoryDetailOptions): MemoryItemDetail | null {
    this.ensureInitialized();
    const startTime = Date.now();
    const detail = getMemoryDetail(this.db, itemUid, options);
    if (detail && options?.logActivity) {
      logActivity(this.db, this.logsPath, {
        sourceClient: options.sourceClient ?? 'system',
        project: detail.project,
        actionType: 'recall',
        targetItemId: detail.itemUid,
        status: 'success',
        latencyMs: Date.now() - startTime,
        message: `Retrieved memory detail: ${detail.title}`,
        metadata: {
          recallKind: 'detail',
          itemUid: detail.itemUid,
          memoryType: detail.memoryType,
        },
      });
    }
    return detail;
  }

  /**
   * Change a memory item. `by` says who does it, for the log and the history.
   */
  updateMemory(itemUid: string, updates: MemoryUpdates, by?: string): WrittenMemory | null {
    this.ensureInitialized();
    const updated = updateMemory(this.db, this.logsPath, itemUid, updates, by);
    if (updated) {
      this.markGraphifyStaleAfterMemoryChange(updated, updates);
    }
    return updated;
  }

  /** What a memory said before, or null when there is no such memory. */
  getMemoryHistory(itemUid: string): MemoryHistory | null {
    this.ensureInitialized();
    return getMemoryHistory(this.db, itemUid);
  }

  /** One older version in full, or null when the memory has no such version. */
  getMemoryVersion(itemUid: string, versionId: number): MemoryVersion | null {
    this.ensureInitialized();
    return getMemoryVersion(this.db, itemUid, versionId);
  }

  /** Give a memory the text of an older version. That can be undone, because it is an edit like any other. */
  restoreMemoryVersion(itemUid: string, versionId: number, by?: string): RestoredMemory | null {
    this.ensureInitialized();
    const restored = restoreMemoryVersion(this.db, this.logsPath, itemUid, versionId, by);
    if (restored && restored.restored.length > 0) {
      this.markGraphifyStaleAfterMemoryChange(
        restored,
        Object.fromEntries(restored.restored.map((field) => [field, restored[field]])),
      );
    }
    return restored;
  }

  /**
   * Mark a memory item as important. Its status stays as it is.
   */
  promoteMemory(itemUid: string, by?: string): WrittenMemory | null {
    this.ensureInitialized();
    return promoteMemory(this.db, this.logsPath, itemUid, by);
  }

  /**
   * Archive a memory item.
   */
  archiveMemory(itemUid: string, by?: string): WrittenMemory | null {
    this.ensureInitialized();
    return archiveMemory(this.db, this.logsPath, itemUid, by);
  }

  /**
   * Mark a memory item as 'stale' (soft warning, still recallable). Returns
   * null if the item is missing or promoted.
   */
  markMemoryStale(itemUid: string): WrittenMemory | null {
    this.ensureInitialized();
    return markMemoryStale(this.db, this.logsPath, itemUid);
  }

  /**
   * Mark a memory item as 'pending_delete'. The agent flags candidates here;
   * only the user can delete it, with deleteMemories.
   */
  markMemoryPendingDelete(itemUid: string, by?: string): WrittenMemory | null {
    this.ensureInitialized();
    return markMemoryPendingDelete(this.db, this.logsPath, itemUid, by);
  }

  /** What deleting would remove, for asking the user. Throws when one of them can't be deleted. */
  previewMemoryDeletion(itemUids: string[]): MemoryDeletionPlan {
    this.ensureInitialized();
    return planMemoryDeletion(this.db, itemUids);
  }

  /** Delete archived or pending_delete memories for good, with their files and every reference to them. */
  deleteMemories(input: DeleteMemoriesInput): DeleteMemoriesResult {
    this.ensureInitialized();
    return deleteMemories(this.db, this.logsPath, input);
  }

  /** Open loops of both kinds, most urgent first. Leaves out snoozed ones. */
  getOpenLoops(project?: string): OpenLoop[] {
    this.ensureInitialized();
    return rankOpenLoops(this.db, this.knownProjectName(project)).loops;
  }

  /**
   * Every open loop of both kinds, oldest change first, in pages. Snoozed
   * ones are counted and left out unless asked for.
   */
  listOpenLoops(input?: ListOpenLoopsInput): ListOpenLoopsResult {
    this.ensureInitialized();
    return listOpenLoops(this.db, this.inKnownProject(input ?? {}));
  }

  /** Counts exactly what listOpenLoops lists. */
  countOpenLoops(input?: CountOpenLoopsInput): CountOpenLoopsResult {
    this.ensureInitialized();
    return countOpenLoops(this.db, this.inKnownProject(input ?? {}));
  }

  /**
   * Close an open loop with an outcome. Atomic — sets status='resolved',
   * stores the outcome enum, optionally appends a resolution note, and
   * logs a `resolve_loop` activity row so close-rate is observable.
   * See plan vm_-wkwx67j33XDx2aE Step 3.
   */
  resolveLoop(input: ResolveLoopInput, by?: string): WrittenMemory | null {
    this.ensureInitialized();
    const resolved = resolveLoop(this.db, this.logsPath, input, by);
    if (resolved) {
      this.markGraphifyStaleAfterMemoryChange(resolved, {
        status: resolved.status,
        outcome: resolved.outcome,
      });
    }
    return resolved;
  }

  /**
   * Resolve multiple explicit open loops with partial success. Each successful
   * item uses the same resolveLoop service path as the single-item API.
   */
  resolveLoopBatch(input: ResolveLoopBatchInput, by?: string): ResolveLoopBatchResult {
    this.ensureInitialized();
    const result = resolveLoopBatch(this.db, this.logsPath, input, by);
    for (const item of result.resolvedItems) {
      this.markGraphifyStaleAfterMemoryChange(item, {
        status: item.status,
        outcome: item.outcome,
      });
    }

    const { resolvedItems: _resolvedItems, ...publicResult } = result;
    return publicResult;
  }

  /**
   * Get a suggested save path for a memory item.
   */
  suggestSavePath(project: string, memoryType: string, title: string): string {
    this.ensureInitialized();
    return generateVaultPath(this.vaultRoot, requireProjectRow(this.db, project).name, memoryType, title);
  }

  // =========================================================================
  // Settings
  // =========================================================================

  getSetting(key: string): unknown {
    this.ensureInitialized();
    return getSetting(this.db, key);
  }

  setSetting(key: string, value: unknown): void {
    this.ensureInitialized();
    setSetting(this.db, key, value);
  }

  getAllSettings(): Record<string, unknown> {
    this.ensureInitialized();
    return getAllSettings(this.db);
  }

  listProjectWorkspaces(): ProjectWorkspaceConfig[] {
    this.ensureInitialized();
    return listProjectWorkspaces(this.getSetting('project_workspace_registry') as ProjectWorkspaceRegistry | undefined);
  }

  getProjectWorkspace(project: string): ProjectWorkspaceConfig | null {
    this.ensureInitialized();
    return getProjectWorkspace(
      this.getSetting('project_workspace_registry') as ProjectWorkspaceRegistry | undefined,
      project,
    );
  }

  validateWorkspacePath(workspacePath: string): WorkspaceValidationResult {
    this.ensureInitialized();
    return validateWorkspacePath(workspacePath);
  }

  setProjectWorkspace(input: SetProjectWorkspaceInput): ProjectWorkspaceConfig {
    this.ensureInitialized();
    const nextRegistry = setProjectWorkspace(
      this.getSetting('project_workspace_registry') as ProjectWorkspaceRegistry | undefined,
      input,
    );
    this.setSetting('project_workspace_registry', nextRegistry);
    const workspace = getProjectWorkspace(nextRegistry, input.project);
    if (!workspace) {
      throw new Error('Workspace was not stored.');
    }
    return workspace;
  }

  removeProjectWorkspace(project: string): ProjectWorkspaceConfig[] {
    this.ensureInitialized();
    const nextRegistry = removeProjectWorkspace(
      this.getSetting('project_workspace_registry') as ProjectWorkspaceRegistry | undefined,
      project,
    );
    this.setSetting('project_workspace_registry', nextRegistry);
    return listProjectWorkspaces(nextRegistry);
  }

  // =========================================================================
  // Graphify Extension Storage
  // =========================================================================

  getGraphifyRuntimeConfig(): GraphifyRuntimeConfig {
    this.ensureInitialized();
    return getGraphifyRuntimeConfig(this.vaultRoot);
  }

  saveGraphifyRuntimeConfig(input: SaveGraphifyRuntimeConfigInput): GraphifyRuntimeConfig {
    this.ensureInitialized();
    return saveGraphifyRuntimeConfig(this.vaultRoot, input);
  }

  resetGraphifyRuntimeConfig(): GraphifyRuntimeConfig {
    this.ensureInitialized();
    return resetGraphifyRuntimeConfig(this.vaultRoot);
  }

  getGraphifySemanticModeStatus(): GraphifySemanticModeStatus {
    this.ensureInitialized();
    return getGraphifySemanticModeStatusForConfig(this.getGraphifyRuntimeConfig());
  }

  planGraphifyScheduledFullRebuild(
    project: string,
    input?: PlanGraphifyScheduledFullRebuildInput,
  ): GraphifyScheduledFullRebuildPlan {
    this.ensureInitialized();
    return planGraphifyScheduledFullRebuildForProject(
      this.getGraphifyProjectStatus(project),
      this.getGraphifyRuntimeConfig(),
      input,
    );
  }

  getGraphifyProjectState(project: string): GraphifyProjectState | null {
    this.ensureInitialized();
    return getGraphifyProjectState(this.db, project);
  }

  getGraphifyProjectStatus(project: string): GraphifyProjectStatus {
    this.ensureInitialized();
    return getGraphifyProjectStatus(
      this.db,
      project,
      this.getSetting('project_workspace_registry') as ProjectWorkspaceRegistry | undefined,
      {
        vaultRoot: this.vaultRoot,
        isBuildActive: isGraphifyBuildActive,
      },
    );
  }

  upsertGraphifyProjectState(input: UpsertGraphifyProjectStateInput): GraphifyProjectState {
    this.ensureInitialized();
    return upsertGraphifyProjectState(this.db, input);
  }

  setGraphifyProjectSourceRoot(project: string, sourceRoot: string): GraphifyProjectState {
    this.ensureInitialized();
    return setGraphifyProjectSourceRoot(this.db, project, sourceRoot);
  }

  setGraphifyProjectEnabled(project: string, enabled: boolean): GraphifyProjectState {
    this.ensureInitialized();
    return setGraphifyProjectEnabled(this.db, project, enabled);
  }

  recordGraphifyBuild(input: RecordGraphifyBuildInput): GraphifyBuildRecord {
    this.ensureInitialized();
    return recordGraphifyBuild(this.db, input);
  }

  getGraphifyBuildHistory(project: string, limit?: number): GraphifyBuildRecord[] {
    this.ensureInitialized();
    return getGraphifyBuildHistory(this.db, project, limit);
  }

  detectGraphifyRuntime(input: DetectGraphifyRuntimeInput): Promise<GraphifyRuntimeStatus> {
    this.ensureInitialized();
    return detectGraphifyRuntime(input);
  }

  planGraphifyInstall(input: Omit<PlanGraphifyInstallInput, 'vaultRoot'>): GraphifyInstallPlan {
    this.ensureInitialized();
    return planGraphifyInstall({
      vaultRoot: this.vaultRoot,
      ...input,
    });
  }

  planGraphifyUpdate(input: Omit<PlanGraphifyUpdateInput, 'vaultRoot'>): GraphifyUpdatePlan {
    this.ensureInitialized();
    return planGraphifyUpdate({
      vaultRoot: this.vaultRoot,
      ...input,
    });
  }

  /**
   * Detect the installed Graphify version, compare it against the latest PyPI release,
   * persist the result (so MCP status can report runtime drift without network), and
   * return it.
   */
  async checkGraphifyUpdate(
    input: Omit<CheckGraphifyUpdateInput, 'config'> & { config?: CheckGraphifyUpdateInput['config'] },
  ): Promise<GraphifyUpdateCheck> {
    this.ensureInitialized();
    const check = await checkGraphifyUpdate({
      ...input,
      config: input.config ?? this.getGraphifyRuntimeConfig(),
    });
    this.setSetting('graphify_update_check', check);
    return check;
  }

  getGraphifyUpdateCheck(): GraphifyUpdateCheck | null {
    this.ensureInitialized();
    const stored = this.getSetting('graphify_update_check') as GraphifyUpdateCheck | null | undefined;
    return stored && typeof stored === 'object' && typeof stored.checkedAt === 'string'
      ? stored
      : null;
  }

  hasActiveGraphifyBuilds(): boolean {
    this.ensureInitialized();
    return hasActiveGraphifyBuilds();
  }

  // =========================================================================
  // Vault Collab Extension Storage
  // =========================================================================

  getVaultCollabRuntimeConfig(): VaultCollabRuntimeConfig {
    this.ensureInitialized();
    return getVaultCollabRuntimeConfig(this.vaultRoot);
  }

  saveVaultCollabRuntimeConfig(input: SaveVaultCollabRuntimeConfigInput): VaultCollabRuntimeConfig {
    this.ensureInitialized();
    return saveVaultCollabRuntimeConfig(this.vaultRoot, input);
  }

  resetVaultCollabRuntimeConfig(): VaultCollabRuntimeConfig {
    this.ensureInitialized();
    return resetVaultCollabRuntimeConfig(this.vaultRoot);
  }

  detectVaultCollabRuntime(): VaultCollabRuntimeStatus {
    this.ensureInitialized();
    return detectVaultCollabRuntime(this.getVaultCollabRuntimeConfig());
  }

  planVaultCollabInstall(): VaultCollabInstallPlan {
    this.ensureInitialized();
    return planVaultCollabInstall(this.getVaultCollabRuntimeConfig());
  }

  getVaultCollabDashboardSnapshot(options?: VaultCollabDashboardOptions): VaultCollabDashboardSnapshot {
    this.ensureInitialized();
    return getVaultCollabDashboardSnapshot(this.getVaultCollabRuntimeConfig(), options);
  }

  exportGraphifyProjectCorpus(
    project: string,
    input?: Omit<ExportGraphifyCorpusInput, 'project'>,
  ): Promise<GraphifyCorpusExportResult> {
    this.ensureInitialized();
    return exportGraphifyProjectCorpus(
      this.db,
      this.vaultRoot,
      {
        project,
        ...input,
      },
      this.getSetting('project_workspace_registry') as ProjectWorkspaceRegistry | undefined,
    );
  }

  buildGraphifyProjectGraph(
    project: string,
    input: Omit<BuildGraphifyProjectGraphInput, 'project'>,
  ): Promise<GraphifyProjectBuildResult> {
    this.ensureInitialized();
    return buildGraphifyProjectGraph(
      this.db,
      this.vaultRoot,
      {
        project,
        ...input,
      },
      this.getSetting('project_workspace_registry') as ProjectWorkspaceRegistry | undefined,
    );
  }

  getGraphifyArtifacts(project: string): GraphifyArtifactDiscoveryResult {
    this.ensureInitialized();
    return discoverGraphifyArtifacts(this.vaultRoot, project);
  }

  resolveGraphifyArtifactPath(project: string, artifactPath: string): string {
    this.ensureInitialized();
    return resolveGraphifyArtifactPath(this.vaultRoot, project, artifactPath);
  }

  readGraphifyArtifactJson(
    project: string,
    options?: GraphifyArtifactReadOptions,
  ): GraphifyArtifactJsonReadResult {
    this.ensureInitialized();
    return readGraphifyArtifactJson(this.vaultRoot, project, options);
  }

  readGraphifyArtifactReport(
    project: string,
    options?: GraphifyArtifactReadOptions,
  ): GraphifyArtifactReportReadResult {
    this.ensureInitialized();
    return readGraphifyArtifactReport(this.vaultRoot, project, options);
  }

  getGraphifyHtmlArtifact(project: string): GraphifyHtmlArtifactResult {
    this.ensureInitialized();
    return getGraphifyHtmlArtifact(this.vaultRoot, project);
  }

  queryGraphifyProjectGraph(
    project: string,
    input: GraphifyGraphQueryInput,
  ): GraphifyGraphQueryResult {
    this.ensureInitialized();
    return queryGraphifyProjectGraph(
      this.vaultRoot,
      project,
      this.getGraphifyProjectStatus(project),
      input,
    );
  }

  getGraphifyNode(
    project: string,
    input: GraphifyGraphNodeInput,
  ): GraphifyGraphNodeResult {
    this.ensureInitialized();
    return getGraphifyNodeContext(
      this.vaultRoot,
      project,
      this.getGraphifyProjectStatus(project),
      input,
    );
  }

  getGraphifyNeighbors(
    project: string,
    input: GraphifyGraphNeighborsInput,
  ): GraphifyGraphNeighborsResult {
    this.ensureInitialized();
    return getGraphifyNeighborsContext(
      this.vaultRoot,
      project,
      this.getGraphifyProjectStatus(project),
      input,
    );
  }

  getGraphifyShortestPath(
    project: string,
    input: GraphifyGraphShortestPathInput,
  ): GraphifyGraphShortestPathResult {
    this.ensureInitialized();
    return getGraphifyShortestPathContext(
      this.vaultRoot,
      project,
      this.getGraphifyProjectStatus(project),
      input,
    );
  }

  explainGraphifyImpact(
    project: string,
    input: GraphifyGraphImpactInput,
  ): GraphifyGraphImpactResult {
    this.ensureInitialized();
    return explainGraphifyImpact(
      this.vaultRoot,
      project,
      this.getGraphifyProjectStatus(project),
      input,
    );
  }

  async recallWithGraphContext(
    input: GraphifyRecallContextInput,
    options?: RetrievalActivityOptions,
  ): Promise<GraphifyRecallContextResult> {
    this.ensureInitialized();
    const startTime = Date.now();
    const result = await buildRecallWithGraphContext({
      recallContext: (query) => this.recallContext(query),
      getGraphifyProjectStatus: (project) => this.getGraphifyProjectStatus(project),
      queryGraphifyProjectGraph: (project, queryInput) => this.queryGraphifyProjectGraph(project, queryInput),
      explainGraphifyImpact: (project, impactInput) => this.explainGraphifyImpact(project, impactInput),
      getGraphifyShortestPath: (project, pathInput) => this.getGraphifyShortestPath(project, pathInput),
      readGraphifyArtifactReport: (project, options) => this.readGraphifyArtifactReport(project, options),
    }, input);

    if (options?.logActivity !== false) {
      logActivity(this.db, this.logsPath, {
        sourceClient: options?.sourceClient ?? 'system',
        project: input.project,
        actionType: 'recall',
        status: 'success',
        latencyMs: Date.now() - startTime,
        message: result.graph.used
          ? `Recalled context with Graphify graph for ${input.project}`
          : `Recalled Vault-only context for ${input.project}`,
        metadata: {
          recallKind: 'graph_context',
          graphifyTool: true,
          toolName: options?.toolName ?? 'vault_recall_with_graph_context',
          graphUsed: result.graph.used,
          graphStatus: result.graph.status,
          graphFallbackReason: result.graph.fallbackReason,
          graphFreshness: result.graph.freshness,
          suggestedFileReadCount: result.suggestedNextFileReads.length,
          estimatedTokens: result.budget.estimatedTokens,
          maxTokens: result.budget.maxTokens,
          ...toGraphifyTelemetryLogMetadata(result.telemetry),
        },
      });
    }

    return result;
  }

  recordGraphifyToolActivity(input: GraphifyToolActivityInput): void {
    this.ensureInitialized();
    logActivity(this.db, this.logsPath, {
      sourceClient: input.sourceClient ?? 'mcp',
      project: input.project,
      actionType: input.actionType ?? 'recall',
      status: input.status ?? 'success',
      latencyMs: input.latencyMs,
      message: input.message ?? `${input.toolName} completed`,
      metadata: {
        graphifyTool: true,
        toolName: input.toolName,
        ...compactActivityMetadata(input.metadata ?? {}),
      },
    });
  }

  // =========================================================================
  // Projects
  // =========================================================================

  listProjects(): Project[] {
    this.ensureInitialized();
    return listProjects(this.db);
  }

  /**
   * Per-project activity momentum (last 7d vs prior 7d memory counts plus
   * last activity timestamp). Read-only; powers the Overview Project radar.
   */
  getProjectsMomentum(): ProjectMomentum[] {
    this.ensureInitialized();
    return getProjectsMomentum(this.db);
  }

  createProject(input: CreateProjectInput): Project {
    this.ensureInitialized();
    return createProject(this.db, this.vaultRoot, input);
  }

  /**
   * The user, who has just answered in `answeredIn`, such as `codex` or
   * `desktop`. Only for code that really asked them.
   */
  userActor(answeredIn: string): ActorContext {
    this.ensureInitialized();
    return userActor(this.db, answeredIn);
  }

  /** An agent working for the user, named after its client. */
  agentActor(client: string): ActorContext {
    this.ensureInitialized();
    return agentActor(this.db, client);
  }

  getOpenLoopInstallationDefaults(): OpenLoopInstallationDefaults {
    this.ensureInitialized();
    return getOpenLoopInstallationDefaults(this.db);
  }

  createAuthorizationPolicy(input: CreateAuthorizationPolicyInput) {
    this.ensureInitialized();
    return createAuthorizationPolicy(this.db, input);
  }

  recordExternalApprovalDecision(
    input: RecordExternalApprovalDecisionInput,
  ): void {
    this.ensureInitialized();
    recordExternalApprovalDecisionService(this.db, input);
  }

  buildProjectClassificationDryRun(
    input: ClassifyProjectInput | ConvertProjectTypeInput,
  ): ProjectClassificationReport {
    this.ensureInitialized();
    return buildProjectClassificationDryRun(this.db, input);
  }

  classifyProject(input: ClassifyProjectInput): ProjectClassificationResult {
    this.ensureInitialized();
    return classifyProject(this.db, input);
  }

  convertProjectType(input: ConvertProjectTypeInput): ProjectClassificationResult {
    this.ensureInitialized();
    return convertProjectType(this.db, input);
  }

  transitionProjectLifecycle(
    input: TransitionProjectLifecycleInput,
  ): ProjectLifecycleTransitionResult {
    this.ensureInitialized();
    return transitionProjectLifecycle(this.db, input);
  }

  inventoryLegacyLoopCandidates(project?: string): LegacyLoopCandidateReport {
    this.ensureInitialized();
    return inventoryLegacyLoopCandidates(this.db, project);
  }

  getOpenLoopShadowTelemetry(project?: string): OpenLoopShadowTelemetry {
    this.ensureInitialized();
    return getOpenLoopShadowTelemetry(this.db, project);
  }

  createOpenLoop(input: CreateOpenLoopInput): CreateOpenLoopResult {
    this.ensureInitialized();
    return createOpenLoop(this.db, input);
  }

  getDedicatedOpenLoop(loopUid: string): DedicatedOpenLoop | null {
    this.ensureInitialized();
    return getDedicatedOpenLoop(this.db, loopUid);
  }

  listDedicatedOpenLoops(input?: ListDedicatedOpenLoopsInput): ListDedicatedOpenLoopsResult {
    this.ensureInitialized();
    return listDedicatedOpenLoops(this.db, input);
  }

  countDedicatedOpenLoops(input?: CountDedicatedOpenLoopsInput): CountDedicatedOpenLoopsResult {
    this.ensureInitialized();
    return countDedicatedOpenLoops(this.db, input);
  }

  transitionOpenLoop(input: TransitionOpenLoopInput): OpenLoopMutationResult {
    this.ensureInitialized();
    return transitionOpenLoop(this.db, input);
  }

  addLoopEvidence(input: AddLoopEvidenceInput): OpenLoopMutationResult {
    this.ensureInitialized();
    return addLoopEvidence(this.db, input);
  }

  evaluateProjectGate(input: EvaluateProjectGateInput): ProjectGateResult {
    this.ensureInitialized();
    return evaluateProjectGate(this.db, input);
  }

  /** What bypassing a project's gate for an urgent safety fix would skip. */
  previewGateBypass(projectUid: string): GateBypassPreview {
    this.ensureInitialized();
    return previewGateBypass(this.db, projectUid);
  }

  requestLoopSnooze(input: RequestLoopSnoozeInput): RequestLoopSnoozeResult {
    this.ensureInitialized();
    return requestLoopSnooze(this.db, input);
  }

  /** Snoozes of dedicated loops that wait for the user's answer. */
  listSnoozeRequests(): PendingSnoozeRequest[] {
    this.ensureInitialized();
    return listSnoozeRequests(this.db);
  }

  decideLoopSnooze(input: DecideLoopSnoozeInput): SnoozeDecisionResult {
    this.ensureInitialized();
    return decideLoopSnooze(this.db, input);
  }

  expireDueSnoozes(referenceTime?: string): number {
    this.ensureInitialized();
    return expireDueSnoozes(this.db, referenceTime);
  }

  resumeDependencySnooze(
    loopUid: string,
    dependencyTrigger: string,
    actorUid: string,
    idempotencyKey: string,
  ): OpenLoopMutationResult {
    this.ensureInitialized();
    return resumeDependencySnooze(this.db, loopUid, dependencyTrigger, actorUid, idempotencyKey);
  }

  resolveOpenLoop(input: ResolveOpenLoopInput): ResolveOpenLoopResult {
    this.ensureInitialized();
    return resolveOpenLoop(this.db, input);
  }

  recoverOpenLoop(input: RecoverOpenLoopInput): OpenLoopMutationResult {
    this.ensureInitialized();
    return recoverOpenLoop(this.db, input);
  }

  getProject(name: string): Project | null {
    this.ensureInitialized();
    return getProject(this.db, name);
  }

  /** The project a caller asked for. An unknown one is an error with the closest names. */
  requireProject(name: string): Project {
    this.ensureInitialized();
    return requireProject(this.db, name);
  }

  /** Projects a caller may have meant by a name that doesn't exist. */
  closestProjectNames(name: string): string[] {
    this.ensureInitialized();
    return closestProjectNames(this.db, name);
  }

  /**
   * Update a project's description. Slug-matched.
   */
  updateProjectDescription(name: string, description: string | null): Project | null {
    this.ensureInitialized();
    return updateProjectDescription(this.db, name, description);
  }

  /**
   * List relationships involving the given project (source or target).
   */
  listProjectRelationships(name: string): ProjectRelationship[] {
    this.ensureInitialized();
    return listProjectRelationships(this.db, name);
  }

  /**
   * Add a relationship between two projects (slug-resolved on both sides).
   * Idempotent on (source, target, link_type).
   */
  addProjectRelationship(input: AddProjectRelationshipInput): ProjectRelationship {
    this.ensureInitialized();
    return addProjectRelationship(this.db, input);
  }

  /**
   * Remove a project relationship by id. Returns true if a row was deleted.
   */
  removeProjectRelationship(id: number): boolean {
    this.ensureInitialized();
    return removeProjectRelationship(this.db, id);
  }

  /** What merging would do, for asking the user. Throws when it isn't possible. */
  previewProjectMerge(sourceProject: string, targetProject: string): ProjectMergePlan {
    this.ensureInitialized();
    return planProjectMerge(this.db, sourceProject, targetProject);
  }

  /** Move everything from one project into another and remove the first. */
  mergeProject(input: MergeProjectInput): MergeProjectResult {
    this.ensureInitialized();
    return mergeProject(this.db, this.vaultRoot, this.logsPath, input);
  }

  /** What keeps a project from being removed, such as "3 memories". Empty for an empty project. */
  getProjectContents(name: string): string[] {
    this.ensureInitialized();
    return getProjectContents(this.db, name);
  }

  /** Remove a project without memories, tasks and dedicated loops. */
  removeEmptyProject(name: string, actor: ActorContext): void {
    this.ensureInitialized();
    removeEmptyProject(this.db, this.vaultRoot, this.logsPath, name, actor);
  }

  // =========================================================================
  // Project Proposals (review surface for project_review duty)
  // =========================================================================

  /**
   * Create a project proposal. Idempotent per dedupe rules — see proposal.service.ts.
   */
  createProjectProposal(input: CreateProjectProposalInput): ProjectProposal {
    this.ensureInitialized();
    return createProjectProposal(this.db, this.logsPath, input);
  }

  /**
   * List project proposals matching the query (defaults: status=pending, newest first).
   */
  listProjectProposals(query?: FindProjectProposalsQuery): ProjectProposal[] {
    this.ensureInitialized();
    return listProjectProposals(this.db, this.inKnownProject(query ?? {}));
  }

  /**
   * Get a single proposal by UID.
   */
  getProjectProposal(proposalUid: string): ProjectProposal | null {
    this.ensureInitialized();
    return getProjectProposal(this.db, proposalUid);
  }

  /**
   * Record what the user decided about a proposal and apply it. One that can't
   * be applied keeps waiting, and `error` says why.
   */
  decideProjectProposal(input: DecideProjectProposalInput): DecideProjectProposalResult {
    this.ensureInitialized();
    return decideProjectProposal(this.db, this.vaultRoot, this.logsPath, input);
  }

  // =========================================================================
  // Logs
  // =========================================================================

  getRecentLogs(limit?: number, filters?: Record<string, string>): ActivityLogEntry[] {
    this.ensureInitialized();
    return getRecentLogs(this.db, limit, filters);
  }

  // =========================================================================
  // Tasks
  // =========================================================================

  /**
   * Create a new task in the queue.
   */
  createTask(input: CreateTaskInput): VaultTask {
    this.ensureInitialized();
    return createTaskService(this.db, this.logsPath, input);
  }

  /**
   * Search/filter tasks.
   */
  findTasks(query: FindTaskQuery): VaultTask[] {
    this.ensureInitialized();
    return findTasksService(this.db, this.inKnownProject(query));
  }

  /**
   * Get a single task by UID.
   */
  getTask(taskUid: string): VaultTask | null {
    this.ensureInitialized();
    return getTaskService(this.db, taskUid);
  }

  /**
   * Atomically claim the next pending task for execution.
   */
  claimNextTask(taskType?: TaskType): VaultTask | null {
    this.ensureInitialized();
    return claimNextTaskService(this.db, taskType);
  }

  /**
   * Mark a task as completed with its result.
   */
  completeTask(taskUid: string, resultText: string, resultMetadata?: Record<string, unknown>): VaultTask | null {
    this.ensureInitialized();
    return completeTaskService(this.db, this.vaultRoot, this.logsPath, taskUid, resultText, resultMetadata);
  }

  /**
   * Mark a task as failed.
   */
  failTask(taskUid: string, errorMessage: string): VaultTask | null {
    this.ensureInitialized();
    return failTaskService(this.db, this.logsPath, taskUid, errorMessage);
  }

  /**
   * Cancel a pending or running task.
   */
  cancelTask(taskUid: string): VaultTask | null {
    this.ensureInitialized();
    return cancelTaskService(this.db, this.logsPath, taskUid);
  }

  /**
   * Reset a failed/running task back to pending for retry.
   */
  retryTask(taskUid: string): VaultTask | null {
    this.ensureInitialized();
    return retryTaskService(this.db, taskUid);
  }

  /**
   * Apply the structured suggestions from a completed enrich/organize duty
   * task back to its source memory (validated, additive, never destructive).
   */
  applyDutyTaskResult(taskUid: string): DutyApplyResult {
    this.ensureInitialized();
    return applyDutyTaskResultService(this.db, this.logsPath, taskUid);
  }

  /**
   * Recover tasks orphaned in 'running' status by an interrupted executor.
   * Requeues recently abandoned tasks with retries left; fails the rest.
   */
  recoverStaleRunningTasks(options?: { staleAfterMs?: number; retryWindowMs?: number }): StaleTaskRecoveryResult {
    this.ensureInitialized();
    return recoverStaleRunningTasksService(this.db, this.logsPath, options);
  }

  /**
   * Get task queue statistics.
   */
  getTaskQueueStats(): TaskQueueStats {
    this.ensureInitialized();
    return getTaskQueueStatsService(this.db);
  }

  // =========================================================================
  // Agent Duties
  // =========================================================================

  async schedulePostSaveDuties(itemUid: string): Promise<AgentDutyScheduleResult | null> {
    this.ensureInitialized();
    const item = getMemoryItemSnapshot(this.db, itemUid);
    if (!item) {
      return null;
    }

    return schedulePostSaveDutiesService(this.db, this.logsPath, item, {
      vaultRoot: this.vaultRoot,
    });
  }

  /**
   * Run the project_review duty for a single project: inspects items and
   * proposes description / merge candidates via createProjectProposal.
   * Settings-gated and per-project cooldown — pass `force: true` to bypass.
   */
  async executeProjectReview(
    projectName: string,
    options?: ProjectReviewOptions,
  ): Promise<ProjectReviewResult> {
    this.ensureInitialized();
    return executeProjectReviewService(
      this.db,
      this.vaultRoot,
      this.logsPath,
      projectName,
      options,
    );
  }

  async executeDuplicateDetection(itemUid: string): Promise<DuplicateDetectionResult> {
    this.ensureInitialized();
    return executeDuplicateDetectionService(this.db, this.logsPath, itemUid);
  }

  mergeMemoryItems(keepUid: string, mergeUid: string): MergeMemoryItemsResult | null {
    this.ensureInitialized();
    return mergeMemoryItemsService(this.db, this.logsPath, keepUid, mergeUid);
  }

  /** Take, or keep, the role of the one process that runs background tasks. */
  claimTaskRunner(holder: string, nowMs?: number): TaskRunnerClaim {
    this.ensureInitialized();
    return claimTaskRunner(this.db, holder, nowMs);
  }

  releaseTaskRunner(holder: string): void {
    this.ensureInitialized();
    releaseTaskRunner(holder);
  }

  /** Whether the caller should run the hourly memory clean-up now. */
  claimMemoryCleanUp(): boolean {
    this.ensureInitialized();
    return claimMemoryCleanUp(this.db);
  }

  /** Whether background work must not send this project's content to an AI provider. */
  isProjectHeldBack(project: string): boolean {
    this.ensureInitialized();
    return isProjectHeldBack(this.db, project);
  }

  /** Without options, follows the lifecycle settings, including its on/off switch. */
  executeStaleArchival(
    optionsOrDays?: StaleArchivalOptions | number,
  ): AgentDutyMaintenanceResult {
    this.ensureInitialized();
    return executeStaleArchivalService(this.db, this.logsPath, optionsOrDays);
  }

  /** Propose promoting heavily used memories. Nothing is promoted until someone accepts. */
  suggestPromotions(): ProjectProposal[] {
    this.ensureInitialized();
    return suggestPromotions(this.db, this.logsPath);
  }

  getProjectBriefing(
    project: string,
    keywords?: string[],
    limit?: number,
    options?: RetrievalActivityOptions,
  ): ProjectBriefing {
    this.ensureInitialized();
    const startTime = Date.now();
    const { name } = requireProjectRow(this.db, project);
    const briefing = buildProjectBriefingService(this.db, name, keywords, limit);
    if (options?.logActivity) {
      const itemUids = [
        ...briefing.keyKnowledge,
        ...briefing.promotedDecisions,
        ...briefing.activePlans,
        ...briefing.recentSummaries,
        ...briefing.recentHandoffs,
        ...briefing.promotedItems,
        ...briefing.proactiveContext,
      ].map((item) => item.itemUid);

      logActivity(this.db, this.logsPath, {
        sourceClient: options.sourceClient ?? 'system',
        project: briefing.project,
        actionType: 'recall',
        status: 'success',
        latencyMs: Date.now() - startTime,
        message: `Retrieved project briefing for ${briefing.project}`,
        metadata: {
          recallKind: 'project_briefing',
          keywords: keywords ?? [],
          requestedLimit: limit ?? 5,
          resultCount: new Set(itemUids).size,
          keyKnowledgeCount: briefing.keyKnowledge.length,
          promotedDecisionCount: briefing.promotedDecisions.length,
          activePlanCount: briefing.activePlans.length,
          recentSummaryCount: briefing.recentSummaries.length,
          recentHandoffCount: briefing.recentHandoffs.length,
          promotedItemCount: briefing.promotedItems.length,
          proactiveContextCount: briefing.proactiveContext.length,
          itemUids: Array.from(new Set(itemUids)),
        },
      });
    }
    return briefing;
  }

  requestClusterSummary(input: ClusterSummaryInput): VaultTask | null {
    this.ensureInitialized();
    return requestClusterSummaryService(this.db, this.logsPath, this.inKnownProject(input));
  }

  // =========================================================================
  // Model Routing
  // =========================================================================

  /**
   * Get the effective model routing table (defaults merged with user overrides).
   */
  getModelRoutingTable(provider: AiProviderId = 'openrouter'): ModelRoutingTable {
    this.ensureInitialized();
    const userOverrides = this.getSetting(getRoutingTableKey(provider)) as Partial<ModelRoutingTable> | undefined;
    return mergeRoutingTable(DEFAULT_MODEL_ROUTING, userOverrides || null);
  }

  /**
   * Save user overrides for a provider's model routing table.
   */
  setModelRoutingTable(overrides: Partial<ModelRoutingTable>, provider: AiProviderId = 'openrouter'): void {
    this.ensureInitialized();
    this.setSetting(getRoutingTableKey(provider), overrides);
  }

  /**
   * Resolve which model would be used for a given task type on a provider.
   */
  resolveModelForTask(taskType: TaskType, provider?: AiProviderId): ModelRouteConfig {
    this.ensureInitialized();
    return resolveModelRoute(this.getModelRoutingTable(provider ?? this.getPrimaryProviderId()), taskType);
  }

  /**
   * The configured primary AI provider (legacy 'ai_provider' honored).
   */
  getPrimaryProviderId(): AiProviderId {
    this.ensureInitialized();
    return getPrimaryProviderId(this.db);
  }

  /**
   * The configured fallback AI provider, or null when none is set.
   */
  getFallbackProviderId(): AiProviderId | null {
    this.ensureInitialized();
    return getFallbackProviderId(this.db);
  }

  // =========================================================================
  // Info
  // =========================================================================

  getVaultRoot(): string {
    return this.vaultRoot;
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  // =========================================================================
  // Enrichment
  // =========================================================================

  /**
   * Inject an enrichment client for AI-powered enrichment.
   * Call after initialize(). Pass null to disable. It is not used while
   * `enrichment_enabled` is off, whichever process turned it off.
   */
  setEnrichmentClient(client: EnrichmentClient | null): void {
    setGlobalEnrichmentClient(client, () => this.initialized && this.getSetting('enrichment_enabled') !== false);
  }

  /**
   * Check if AI enrichment is currently available.
   */
  isEnrichmentAvailable(): boolean {
    return checkEnrichmentAvailable();
  }

  // =========================================================================
  // Internal
  // =========================================================================

  private ensureInitialized(): void {
    if (!this.initialized) {
      throw new Error(
        'Vault not initialized. Call vault.initialize() first.',
      );
    }
  }

  /** The stored name of a project a caller asked for. An unknown one is an error. */
  private knownProjectName(project: string | undefined): string | undefined {
    return project ? requireProjectRow(this.db, project).name : undefined;
  }

  private inKnownProject<Query extends { project?: string }>(query: Query): Query {
    return query.project ? { ...query, project: this.knownProjectName(query.project) } : query;
  }

  private markGraphifyStaleAfterMemoryChange(
    item: MemoryItem,
    updates?: MemoryUpdates,
  ): void {
    try {
      markGraphifyProjectStaleForMemoryChange({
        getProjectStatus: (project) => getGraphifyProjectStatus(
          this.db,
          project,
          this.getSetting('project_workspace_registry') as ProjectWorkspaceRegistry | undefined,
        ),
        getProjectState: (project) => getGraphifyProjectState(this.db, project),
        upsertProjectState: (input) => upsertGraphifyProjectState(this.db, input),
      }, item, updates);
    } catch {
      // Graphify is optional; stale marking must never block memory operations.
    }
  }
}

interface RetrievalActivityOptions {
  logActivity?: boolean;
  sourceClient?: string;
  toolName?: string;
}

interface MemoryDetailOptions extends RetrievalActivityOptions {
  /** False for loads that nobody asked for, such as a preselected memory. */
  countUse?: boolean;
}

interface GraphifyToolActivityInput {
  sourceClient?: string;
  project?: string;
  toolName: string;
  actionType?: ActivityLogEntry['actionType'];
  status?: string;
  latencyMs?: number;
  message?: string;
  metadata?: Record<string, unknown>;
}

function compactActivityMetadata(metadata: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(metadata).map(([key, value]) => [key, compactActivityValue(value)]),
  );
}

function compactActivityValue(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    return value.length > 64 ? `${value.slice(0, 61)}...` : value;
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return value;
  }
  if (Array.isArray(value)) {
    return depth >= 2 ? `[${value.length} item(s)]` : value.slice(0, 10).map((item) => compactActivityValue(item, depth + 1));
  }
  if (value && typeof value === 'object') {
    if (depth >= 2) {
      return '[object]';
    }
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .slice(0, 20)
        .map(([key, nested]) => [key, compactActivityValue(nested, depth + 1)]),
    );
  }
  return undefined;
}
