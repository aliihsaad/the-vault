export const MEMORY_TYPE_ORDER: VaultMemoryType[] = [
  'session',
  'summary',
  'decision',
  'plan',
  'artifact',
  'handoff',
  'reference',
];

export const DEFAULT_RECALL_PACKING = {
  topMatchLimit: 4,
  detailExpansionLimit: 2,
};

export const RECALL_ANALYTICS_DAYS = 14;
export const RECALL_ANALYTICS_LOG_LIMIT = 5000;
export const OVERVIEW_TELEMETRY_DAYS = 7;
export const OVERVIEW_TELEMETRY_LOG_LIMIT = RECALL_ANALYTICS_LOG_LIMIT;
export const OPERATIONAL_ANALYTICS_DAYS = 14;
export const OPERATIONAL_ANALYTICS_LOG_LIMIT = RECALL_ANALYTICS_LOG_LIMIT;

const ESTIMATED_FULL_CANDIDATE_TOKENS = 120;
const ESTIMATED_COMPACT_MATCH_TOKENS = 28;
const ESTIMATED_DETAIL_EXPANSION_TOKENS = 90;

export type RecallPackingSettings = {
  topMatchLimit: number;
  detailExpansionLimit: number;
};

export type RecallDayMetric = {
  key: string;
  label: string;
  isoDate: string;
  recallCount: number;
  candidates: number;
  returned: number;
  tokensSaved: number;
  reductionRatio: number;
};

export type RecallSummaryMetric = {
  recallCount: number;
  todayRecallCount: number;
  totalCandidates: number;
  totalReturned: number;
  tokensSaved14d: number;
  candidateReductionRatio: number;
  averageTopScore: number;
  latestTimestamp: string | null;
};

export type GraphifyTelemetrySummaryMetric = {
  graphContextRecallCount: number;
  graphQueryCount: number;
  fallbackCount: number;
  filesAvoided: number;
  estimatedTokensSaved: number;
  latestTimestamp: string | null;
  freshnessMix: Record<string, number>;
  fallbackReasons: Array<{ reason: string; count: number }>;
};

export type MemoryTypeMetric = {
  type: VaultMemoryType;
  count: number;
};

export type StatusMetric = {
  status: VaultStatusValue;
  count: number;
};

export type MemoryWorkspaceSummary = {
  total: number;
  promotedCount: number;
  withNextSteps: number;
  projectCount: number;
  activeCount: number;
  resolvedCount: number;
  highPriorityCount: number;
  recentCount: number;
  latestTimestamp: string | null;
};

export type ProjectCockpitRow = {
  name: string;
  slug: string;
  projectType: 'work_project' | 'brain_context' | 'unclassified';
  lifecycleState: 'unclassified' | 'legacy_cleanup' | 'shadow' | 'gate_ready' | 'gate_active' | 'suspended' | null;
  description: string | null;
  createdAt: string;
  memoryCount: number;
  last7dCount: number;
  prior7dCount: number;
  delta: number;
  direction: VaultProjectMomentumDirection;
  lastActivityAt: string | null;
  openLoopCount: number;
  workspacePath: string | null;
  workspaceTrusted: boolean;
  logCount: number;
  version: number;
  canonicalRoot: string | null;
};

export type RelationshipGraphNode = {
  id: string;
  label: string;
  kind: 'memory' | 'project' | 'file';
  group: string;
  memoryType?: VaultMemoryType;
};

export type RelationshipGraphLink = {
  source: string;
  target: string;
  kind: 'project' | 'related-memory' | 'related-file';
};

export type RelationshipGraphPreview = {
  nodes: RelationshipGraphNode[];
  links: RelationshipGraphLink[];
  typeCounts: MemoryTypeMetric[];
  linkedMemoryCount: number;
  linkedFileCount: number;
};

export function extractTotalCandidates(log: VaultLogEntry): number {
  const value = log.metadata?.totalCandidates;
  if (typeof value === 'number') {
    return value;
  }

  const parsed = parseRecallMessageCounts(log.message);
  return parsed?.totalCandidates ?? 0;
}

export function extractResultCount(log: VaultLogEntry): number {
  const value = log.metadata?.resultCount;
  if (typeof value === 'number') {
    return value;
  }

  const parsed = parseRecallMessageCounts(log.message);
  return parsed?.returned ?? 0;
}

export function extractTopScore(log: VaultLogEntry): number {
  const value = log.metadata?.topScore;
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

export function parseRecallMessageCounts(message: string | undefined): {
  returned: number;
  totalCandidates: number;
} | null {
  if (!message) {
    return null;
  }

  const match = message.match(/Recalled\s+(\d+)\s+items?\s+from\s+(\d+)\s+candidates?/i);
  if (!match) {
    return null;
  }

  return {
    returned: Number(match[1]) || 0,
    totalCandidates: Number(match[2]) || 0,
  };
}

export function estimateTokensSaved(
  totalCandidates: number,
  returned: number,
  recallPacking: RecallPackingSettings = DEFAULT_RECALL_PACKING,
): number {
  const baseline = Math.max(totalCandidates, 0) * ESTIMATED_FULL_CANDIDATE_TOKENS;
  const compactMatches = Math.min(Math.max(returned, 0), recallPacking.topMatchLimit);
  const compactCost = compactMatches * ESTIMATED_COMPACT_MATCH_TOKENS;
  const detailCost = Math.min(compactMatches, recallPacking.detailExpansionLimit) * ESTIMATED_DETAIL_EXPANSION_TOKENS;
  return Math.max(Math.round(baseline - compactCost - detailCost), 0);
}

export function getRecallPackingSettings(settings: VaultSettings | null): RecallPackingSettings {
  return {
    topMatchLimit: clampNumber(settings?.recall_top_match_limit, DEFAULT_RECALL_PACKING.topMatchLimit, 1, 8),
    detailExpansionLimit: clampNumber(
      settings?.recall_detail_expansion_limit,
      DEFAULT_RECALL_PACKING.detailExpansionLimit,
      0,
      4,
    ),
  };
}

export function getRecallAnalyticsDateFrom(
  referenceDate: Date = new Date(),
  days: number = RECALL_ANALYTICS_DAYS,
): string {
  const start = new Date(referenceDate);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - Math.max(days - 1, 0));
  return start.toISOString();
}

export function getOverviewTelemetryDateFrom(
  referenceDate: Date = new Date(),
  days: number = OVERVIEW_TELEMETRY_DAYS,
): string {
  return getRecallAnalyticsDateFrom(referenceDate, days);
}

export function getOperationalAnalyticsDateFrom(
  referenceDate: Date = new Date(),
  days: number = OPERATIONAL_ANALYTICS_DAYS,
): string {
  return getRecallAnalyticsDateFrom(referenceDate, days);
}

export function buildRecallTrend(
  logs: VaultLogEntry[],
  days: number,
  recallPacking: RecallPackingSettings = DEFAULT_RECALL_PACKING,
  referenceDate: Date = new Date(),
): RecallDayMetric[] {
  const recallLogs = logs.filter((log) => log.actionType === 'recall');
  const trend: RecallDayMetric[] = [];

  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date(referenceDate);
    date.setHours(0, 0, 0, 0);
    date.setDate(referenceDate.getDate() - offset);

    const dayLogs = recallLogs.filter((log) => isSameLocalDay(log.timestamp, date));
    const candidates = dayLogs.reduce((sum, log) => sum + extractTotalCandidates(log), 0);
    const returned = dayLogs.reduce((sum, log) => sum + extractResultCount(log), 0);
    const reductionRatio = candidates > 0 ? 1 - returned / candidates : 0;

    const isoDate = toLocalDateKey(date);

    trend.push({
      key: isoDate,
      isoDate,
      label: date.toLocaleDateString(undefined, { weekday: 'short' }),
      recallCount: dayLogs.length,
      candidates,
      returned,
      tokensSaved: estimateTokensSaved(candidates, returned, recallPacking),
      reductionRatio: clampRatio(reductionRatio),
    });
  }

  return trend;
}

export function buildRecallSummary(
  logs: VaultLogEntry[],
  recallPacking: RecallPackingSettings = DEFAULT_RECALL_PACKING,
  referenceDate: Date = new Date(),
): RecallSummaryMetric {
  const recallLogs = logs.filter((log) => log.actionType === 'recall');
  const totalCandidates = recallLogs.reduce((sum, log) => sum + extractTotalCandidates(log), 0);
  const totalReturned = recallLogs.reduce((sum, log) => sum + extractResultCount(log), 0);
  const tokensSaved14d = buildRecallTrend(recallLogs, 14, recallPacking, referenceDate)
    .reduce((sum, day) => sum + day.tokensSaved, 0);
  const latestTimestamp = recallLogs.reduce<string | null>((latest, log) => {
    if (!log.timestamp) {
      return latest;
    }
    if (!latest || new Date(log.timestamp).getTime() > new Date(latest).getTime()) {
      return log.timestamp;
    }
    return latest;
  }, null);

  return {
    recallCount: recallLogs.length,
    todayRecallCount: recallLogs.filter((log) => isSameLocalDay(log.timestamp, referenceDate)).length,
    totalCandidates,
    totalReturned,
    tokensSaved14d,
    candidateReductionRatio: totalCandidates > 0 ? clampRatio(1 - totalReturned / totalCandidates) : 0,
    averageTopScore: recallLogs.length > 0
      ? recallLogs.reduce((sum, log) => sum + extractTopScore(log), 0) / recallLogs.length
      : 0,
    latestTimestamp,
  };
}

export function buildGraphifyTelemetrySummary(logs: VaultLogEntry[]): GraphifyTelemetrySummaryMetric {
  const graphLogs = logs.filter((log) => log.metadata?.recallKind === 'graph_context');
  const freshnessMix = countMetadataValues(graphLogs, 'graphFreshness');
  const fallbackReasonCounts = countMetadataValues(
    graphLogs.filter((log) => typeof log.metadata?.graphFallbackReason === 'string'),
    'graphFallbackReason',
  );
  const latestTimestamp = graphLogs.reduce<string | null>((latest, log) => {
    if (!log.timestamp) {
      return latest;
    }
    if (!latest || new Date(log.timestamp).getTime() > new Date(latest).getTime()) {
      return log.timestamp;
    }
    return latest;
  }, null);

  return {
    graphContextRecallCount: graphLogs.length,
    graphQueryCount: graphLogs.reduce((sum, log) => sum + metadataNumber(log, 'graphQueriesPerRecall'), 0),
    fallbackCount: graphLogs.filter((log) => typeof log.metadata?.graphFallbackReason === 'string').length,
    filesAvoided: graphLogs.reduce((sum, log) => sum + metadataNumber(log, 'graphFilesAvoidedEstimate'), 0),
    estimatedTokensSaved: graphLogs.reduce((sum, log) => sum + metadataNumber(log, 'graphEstimatedTokensSaved'), 0),
    latestTimestamp,
    freshnessMix,
    fallbackReasons: Object.entries(fallbackReasonCounts)
      .map(([reason, count]) => ({ reason, count }))
      .sort((left, right) => right.count - left.count || left.reason.localeCompare(right.reason)),
  };
}

export function buildMemoryTypeMetrics(memories: VaultMemory[]): MemoryTypeMetric[] {
  return MEMORY_TYPE_ORDER.map((type) => ({
    type,
    count: memories.filter((memory) => memory.memoryType === type).length,
  })).filter((entry) => entry.count > 0);
}

export function buildStatusMetrics(memories: VaultMemory[]): StatusMetric[] {
  const map = new Map<VaultStatusValue, number>();
  for (const memory of memories) {
    map.set(memory.status, (map.get(memory.status) || 0) + 1);
  }

  return Array.from(map.entries())
    .map(([status, count]) => ({ status, count }))
    .sort((left, right) => right.count - left.count || left.status.localeCompare(right.status));
}

/** Whether a memory belongs under a state filter, where "promoted" means the flag. */
export function matchesStatusFilter(
  memory: Pick<VaultMemory, 'status' | 'promoted'>,
  filter: VaultStatusFilter,
): boolean {
  if (filter === 'all') return true;
  return filter === 'promoted' ? memory.promoted : memory.status === filter;
}

export function buildMemoryWorkspaceSummary(
  memories: VaultMemory[],
  referenceDate: Date = new Date(),
): MemoryWorkspaceSummary {
  const recentCutoff = new Date(referenceDate);
  recentCutoff.setDate(referenceDate.getDate() - 7);

  const latestMemory = memories.reduce<VaultMemory | null>((latest, memory) => {
    const latestTime = latest ? getMemoryUpdatedTime(latest) : Number.NEGATIVE_INFINITY;
    return getMemoryUpdatedTime(memory) > latestTime ? memory : latest;
  }, null);

  return {
    total: memories.length,
    promotedCount: memories.filter((memory) => memory.promoted).length,
    withNextSteps: memories.filter((memory) => memory.nextSteps.length > 0).length,
    projectCount: new Set(memories.map((memory) => memory.project).filter(Boolean)).size,
    activeCount: memories.filter((memory) => memory.status === 'active').length,
    resolvedCount: memories.filter((memory) => memory.status === 'resolved').length,
    highPriorityCount: memories.filter((memory) => memory.priority === 'high' || memory.priority === 'critical').length,
    recentCount: memories.filter((memory) => {
      const updatedTime = getMemoryUpdatedTime(memory);
      return Number.isFinite(updatedTime)
        && updatedTime >= recentCutoff.getTime()
        && updatedTime <= referenceDate.getTime();
    }).length,
    latestTimestamp: latestMemory?.updatedAt || latestMemory?.createdAt || null,
  };
}

export function buildActivitySeries(
  logs: VaultLogEntry[],
  days: number,
  referenceDate: Date = new Date(),
): Array<{ key: string; label: string; save: number; recall: number; update: number; error: number; total: number }> {
  const series = [];

  for (let offset = days - 1; offset >= 0; offset -= 1) {
    const date = new Date(referenceDate);
    date.setHours(0, 0, 0, 0);
    date.setDate(referenceDate.getDate() - offset);

    const dayLogs = logs.filter((log) => isSameLocalDay(log.timestamp, date));
    const save = dayLogs.filter((log) => log.actionType === 'save').length;
    const recall = dayLogs.filter((log) => log.actionType === 'recall').length;
    const update = dayLogs.filter((log) => log.actionType === 'update' || log.actionType === 'promote').length;
    const error = dayLogs.filter((log) => log.actionType === 'error' || log.status === 'error').length;

    series.push({
      key: date.toISOString(),
      label: date.toLocaleDateString(undefined, { weekday: 'short' }),
      save,
      recall,
      update,
      error,
      total: dayLogs.length,
    });
  }

  return series;
}

export function buildProjectCockpitRows({
  projects,
  momentum,
  workspaces,
  memories,
  logs,
  openLoops,
}: {
  projects: VaultProject[];
  momentum: VaultProjectMomentum[];
  workspaces: ProjectWorkspaceConfig[];
  memories: VaultMemory[];
  logs: VaultLogEntry[];
  openLoops: VaultOpenLoop[];
}): ProjectCockpitRow[] {
  const momentumByName = new Map(momentum.map((entry) => [entry.name, entry]));
  const workspacesByName = new Map(workspaces.map((entry) => [entry.project, entry]));
  const logsByProject = countBy(logs.filter((log) => log.project), (log) => log.project || '');
  const loopsByProject = countBy(openLoops, (loop) => loop.project);
  const memoriesByProject = countBy(memories, (memory) => memory.project);

  return projects.map((project) => {
    const m = momentumByName.get(project.name);
    const workspace = workspacesByName.get(project.name) || null;
    const memoryCount = project.memoryCount || memoriesByProject.get(project.name) || 0;
    const openLoopCount = loopsByProject.get(project.name) || 0;
    const logCount = logsByProject.get(project.name) || 0;
    const last7dCount = m?.last7dCount || 0;
    const prior7dCount = m?.prior7dCount || 0;

    return {
      name: project.name,
      slug: project.slug,
      projectType: project.projectType || 'unclassified',
      lifecycleState: project.lifecycleState || null,
      description: project.description || null,
      createdAt: project.createdAt,
      memoryCount,
      last7dCount,
      prior7dCount,
      delta: m?.delta || 0,
      direction: m?.direction || 'inactive',
      lastActivityAt: m?.lastActivityAt || null,
      openLoopCount,
      workspacePath: workspace?.workspacePath || null,
      workspaceTrusted: Boolean(workspace?.trusted),
      logCount,
      version: project.version ?? 0,
      canonicalRoot: project.canonicalRoot ?? null,
    };
  }).sort((left, right) => {
    const activityDelta = right.last7dCount - left.last7dCount;
    if (activityDelta !== 0) {
      return activityDelta;
    }

    return right.memoryCount - left.memoryCount || left.name.localeCompare(right.name);
  });
}

/** Shown in place of a description. It is never the description itself. */
export const NO_PROJECT_DESCRIPTION = 'No description stored for this project.';

export function filterProjectCockpitRows(rows: ProjectCockpitRow[], search: string): ProjectCockpitRow[] {
  const query = search.trim().toLowerCase();
  if (!query) {
    return rows;
  }

  return rows.filter((row) => [
    row.name,
    row.slug,
    row.projectType,
    row.lifecycleState || '',
    row.description || '',
  ].join(' ').toLowerCase().includes(query));
}

export function partitionProjectCockpitRows(rows: ProjectCockpitRow[]): {
  workProjects: ProjectCockpitRow[];
  brains: ProjectCockpitRow[];
  unclassified: ProjectCockpitRow[];
} {
  const ofType = (type: ProjectCockpitRow['projectType']) => rows.filter((row) => row.projectType === type);

  return {
    workProjects: ofType('work_project'),
    brains: ofType('brain_context'),
    unclassified: ofType('unclassified'),
  };
}

export function buildRelationshipGraphPreview(
  memories: VaultMemory[],
  projects: VaultProject[],
  limit = 24,
): RelationshipGraphPreview {
  const nodes = new Map<string, RelationshipGraphNode>();
  const links: RelationshipGraphLink[] = [];
  const knownProjectNames = new Set(projects.map((project) => project.name));
  const selectedMemories = memories
    .filter((memory) => memory.relatedItemIds.length > 0 || memory.relatedFiles.length > 0 || knownProjectNames.has(memory.project))
    .slice(0, limit);

  for (const memory of selectedMemories) {
    nodes.set(memory.itemUid, {
      id: memory.itemUid,
      label: memory.title,
      kind: 'memory',
      group: memory.project,
      memoryType: memory.memoryType,
    });

    const projectId = `project:${memory.project}`;
    nodes.set(projectId, {
      id: projectId,
      label: memory.project,
      kind: 'project',
      group: memory.project,
    });
    links.push({ source: projectId, target: memory.itemUid, kind: 'project' });

    for (const relatedId of memory.relatedItemIds.slice(0, 4)) {
      const relatedNodeId = `memory:${relatedId}`;
      if (!nodes.has(relatedNodeId) && !nodes.has(relatedId)) {
        nodes.set(relatedNodeId, {
          id: relatedNodeId,
          label: relatedId,
          kind: 'memory',
          group: memory.project,
        });
      }
      links.push({
        source: memory.itemUid,
        target: nodes.has(relatedId) ? relatedId : relatedNodeId,
        kind: 'related-memory',
      });
    }

    for (const filePath of memory.relatedFiles.slice(0, 3)) {
      const fileNodeId = `file:${filePath}`;
      nodes.set(fileNodeId, {
        id: fileNodeId,
        label: shortFileName(filePath),
        kind: 'file',
        group: memory.project,
      });
      links.push({ source: memory.itemUid, target: fileNodeId, kind: 'related-file' });
    }
  }

  const graphNodes = Array.from(nodes.values()).slice(0, limit + projects.length);
  const visibleNodeIds = new Set(graphNodes.map((node) => node.id));
  const graphLinks = links.filter((link) => visibleNodeIds.has(link.source) && visibleNodeIds.has(link.target));

  return {
    nodes: graphNodes,
    links: graphLinks,
    typeCounts: buildMemoryTypeMetrics(selectedMemories),
    linkedMemoryCount: selectedMemories.filter((memory) => memory.relatedItemIds.length > 0).length,
    linkedFileCount: selectedMemories.reduce((sum, memory) => sum + memory.relatedFiles.length, 0),
  };
}

export function isSameLocalDay(timestamp: string | undefined, referenceDate: Date): boolean {
  if (!timestamp) {
    return false;
  }

  const date = new Date(timestamp);
  return date.getFullYear() === referenceDate.getFullYear()
    && date.getMonth() === referenceDate.getMonth()
    && date.getDate() === referenceDate.getDate();
}

export function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}m`;
  }

  if (value >= 1000) {
    return `${(value / 1000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  }

  return String(value);
}

function toLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function clampNumber(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback;
  }

  return Math.max(min, Math.min(max, Math.floor(value)));
}

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.min(1, value));
}

function getMemoryUpdatedTime(memory: VaultMemory): number {
  const timestamp = memory.updatedAt || memory.createdAt;
  if (!timestamp) {
    return Number.NEGATIVE_INFINITY;
  }

  const time = new Date(timestamp).getTime();
  return Number.isNaN(time) ? Number.NEGATIVE_INFINITY : time;
}

function countBy<T>(items: T[], getKey: (item: T) => string): Map<string, number> {
  const map = new Map<string, number>();
  for (const item of items) {
    const key = getKey(item);
    if (!key) {
      continue;
    }
    map.set(key, (map.get(key) || 0) + 1);
  }
  return map;
}

function countMetadataValues(logs: VaultLogEntry[], key: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const log of logs) {
    const value = log.metadata?.[key];
    if (typeof value !== 'string' || value.length === 0) {
      continue;
    }
    counts[value] = (counts[value] || 0) + 1;
  }
  return counts;
}

function metadataNumber(log: VaultLogEntry, key: string): number {
  const value = log.metadata?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function shortFileName(filePath: string): string {
  const normalized = filePath.replace(/\\/g, '/');
  return normalized.split('/').filter(Boolean).pop() || filePath;
}
