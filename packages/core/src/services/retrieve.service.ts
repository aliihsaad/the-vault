// ============================================================================
// Vault — Retrieve Service
// Find, filter, recall, and get memory items.
// ============================================================================

import { eq, ne, and, like, desc, gte, lte, sql, or, inArray } from 'drizzle-orm';
import { memoryItems } from '../database/schema.js';
import {
  FindMemoryQuerySchema,
  RecallQuerySchema,
} from '../rules/validation.js';
import {
  phraseRelevanceScore,
  queryHasRelevanceInputs,
  rankCandidates,
  relevanceScore,
} from './ranking.service.js';
import { countMemoryVersions } from './memory-history.service.js';
import { mapMemoryRow } from './memory-record.js';
import { NOT_DISCARDED } from './discarded.js';
import { recordUse } from './promotion.service.js';
import { logActivity } from './log.service.js';
import { rankOpenLoops } from './open-loop-reader.service.js';
import { closestProjectNames, findProjectRow } from './project-lookup.service.js';
import { resolveCanonicalProjectName } from './project.service.js';
import { describeAiError, isEnrichmentAvailable, reRankWithLLM, generateContextSummary } from './enrichment.service.js';
import { expandRecallWithRelated, surfaceProactiveContext } from './agent-duties.service.js';
import { extractMemoryUidTokens, pickMentionedUids } from '../utils/memory-uid.js';
import type {
  MemoryItem,
  MemoryItemDetail,
  RecallMatch,
  MemoryPack,
  FindMemoryQuery,
  RecallQuery,
} from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

function toRecallReasons(signals: Record<string, number>): string[] {
  const reasonMap: Array<[key: string, label: string]> = [
    ['projectMatch', 'same project'],
    ['titleExact', 'exact title match'],
    ['titlePartial', 'partial title match'],
    ['subjectExact', 'exact subject match'],
    ['subjectPartial', 'partial subject match'],
    ['keywordOverlap', 'keyword overlap'],
    ['tagOverlap', 'tag overlap'],
    ['promoted', 'promoted memory'],
    ['promotedDecision', 'promoted decision'],
    ['canonicalPromoted', 'canonical memory'],
    ['typePriority', 'high-value memory type'],
    ['priorityBoost', 'priority boost'],
    ['recency7d', 'recent within 7 days'],
    ['recency30d', 'recent within 30 days'],
    ['highAccess', 'frequently accessed'],
    ['memoryUidExact', 'exact memory UID match'],
    ['relatedToTopMatch', 'related to top match'],
    ['proactiveContext', 'proactive context'],
    ['queryTextTitle', 'query matched title'],
    ['queryTextSubject', 'query matched subject'],
    ['queryTextSummary', 'query matched summary'],
    ['queryTextTag', 'query matched tags'],
    ['queryTextKeyword', 'query matched keywords'],
    ['queryTextWordTitle', 'query words matched title'],
    ['queryTextWordSubject', 'query words matched subject'],
    ['queryTextWordSummary', 'query words matched summary'],
  ];

  return reasonMap
    .filter(([key]) => (signals[key] || 0) > 0)
    .sort((left, right) => (signals[right[0]] || 0) - (signals[left[0]] || 0))
    .slice(0, 4)
    .map(([, label]) => label);
}

function toRecallMatch(score: number, signals: Record<string, number>, item: MemoryItem): RecallMatch {
  return {
    item,
    score,
    signals,
    reasons: toRecallReasons(signals),
  };
}

// ---------------------------------------------------------------------------
// findMemory — Structured filter/search
// ---------------------------------------------------------------------------
export function findMemory(db: DB, query: FindMemoryQuery): MemoryItem[] {
  const validated = FindMemoryQuerySchema.parse(query);
  const conditions = [];

  if (validated.project) {
    conditions.push(eq(memoryItems.project, resolveCanonicalProjectName(db, validated.project)));
  }
  if (validated.memoryType) {
    conditions.push(eq(memoryItems.memoryType, validated.memoryType));
  }
  if (validated.subject) {
    conditions.push(like(memoryItems.subject, `%${validated.subject}%`));
  }
  if (validated.status === 'promoted') {
    conditions.push(eq(memoryItems.promoted, true));
  } else if (validated.status) {
    conditions.push(eq(memoryItems.status, validated.status));
  }
  if (validated.priority) {
    conditions.push(eq(memoryItems.priority, validated.priority));
  }
  if (validated.promoted !== undefined) {
    conditions.push(eq(memoryItems.promoted, validated.promoted));
  }
  if (validated.sourceApp) {
    conditions.push(eq(memoryItems.sourceApp, validated.sourceApp));
  }
  if (validated.dateFrom) {
    conditions.push(gte(memoryItems.createdAt, validated.dateFrom));
  }
  if (validated.dateTo) {
    conditions.push(lte(memoryItems.createdAt, validated.dateTo));
  }

  // Keyword filter: an item matches if ANY keyword appears as a substring of its
  // keywords, title, subject, summary or content (SQLite LIKE is case-insensitive).
  const keywordTerms = (validated.keywords ?? []).map((kw) => kw.trim()).filter(Boolean);
  if (keywordTerms.length > 0) {
    conditions.push(or(...keywordTerms.map((kw) => {
      const pattern = `%${kw}%`;
      return or(
        like(memoryItems.keywordsJson, pattern),
        like(memoryItems.title, pattern),
        like(memoryItems.subject, pattern),
        like(memoryItems.summary, pattern),
        like(memoryItems.content, pattern),
      );
    })));
  }

  // Tag filter: every listed tag must appear in the JSON array
  if (validated.tags && validated.tags.length > 0) {
    for (const tag of validated.tags) {
      conditions.push(like(memoryItems.tagsJson, `%${tag.toLowerCase()}%`));
    }
  }

  const rows =
    conditions.length > 0
      ? db
          .select()
          .from(memoryItems)
          .where(and(...conditions))
          .orderBy(desc(memoryItems.createdAt))
          .limit(validated.limit || 20)
          .offset(validated.offset || 0)
          .all()
      : db
          .select()
          .from(memoryItems)
          .orderBy(desc(memoryItems.createdAt))
          .limit(validated.limit || 20)
          .offset(validated.offset || 0)
          .all();

  return rows.map(mapMemoryRow);
}

// Query-relevance points at which an item really matches the question, e.g. a
// partial subject match, two keyword hits, or the phrase in its summary. Only
// such items feed the context summary and count as used. See decision
// vm_ycp9qL_0Vui9Fh9X.
const REAL_MATCH_MIN_RELEVANCE = 20;

// Cross-project matches need a phrase-level hit (at least the whole query phrase
// in a summary) and are capped, so other projects never flood a scoped recall.
const CROSS_PROJECT_MIN_PHRASE_RELEVANCE = 15;
const CROSS_PROJECT_CAP = 3;

function isRealMatch({ signals }: { signals: Record<string, number> }): boolean {
  return relevanceScore(signals) >= REAL_MATCH_MIN_RELEVANCE;
}

/** The existing memories a query names by UID, in whatever case it writes them. */
function findRequestedItemUids(db: DB, query: RecallQuery): string[] {
  const texts = [query.queryText, query.subject, query.keywords, query.tags];
  const tokens = extractMemoryUidTokens(...texts).map((uid) => uid.toLowerCase());
  if (tokens.length === 0) return [];

  const existing = db
    .select({ itemUid: memoryItems.itemUid })
    .from(memoryItems)
    .where(inArray(sql`lower(${memoryItems.itemUid})`, tokens))
    .all();
  return pickMentionedUids(existing.map((row) => row.itemUid), ...texts);
}

// ---------------------------------------------------------------------------
// recallContext — Smart recall with ranking
// ---------------------------------------------------------------------------
export async function recallContext(
  db: DB,
  logsPath: string,
  query: RecallQuery,
): Promise<MemoryPack> {
  const startTime = Date.now();
  const validated = RecallQuerySchema.parse(query);
  const requestedItemUids = findRequestedItemUids(db, validated);

  // Step 1: Get broad candidate set. Resolve the project through the registry
  // so slug/casing variants ("vault-collab", "VAULT COLLAB") reach the
  // canonical stored name instead of silently matching nothing. A project that
  // doesn't exist yet is how a new one starts, so recall answers and says so.
  const knownProject = validated.project ? findProjectRow(db, validated.project) : null;
  const projectName = knownProject?.name ?? validated.project;
  const conditions = [];
  if (projectName) {
    conditions.push(requestedItemUids.length > 0
      ? or(eq(memoryItems.project, projectName), inArray(memoryItems.itemUid, requestedItemUids))
      : eq(memoryItems.project, projectName));
  }
  // Stale items still surface: they're a soft warning, not removal.
  conditions.push(requestedItemUids.length > 0
    ? or(NOT_DISCARDED, inArray(memoryItems.itemUid, requestedItemUids))
    : NOT_DISCARDED);

  const candidates =
    conditions.length > 0
      ? db
          .select()
          .from(memoryItems)
          .where(and(...conditions))
          .all()
      : db.select().from(memoryItems).all();

  const items = candidates.map(mapMemoryRow);

  // Step 2: Rank candidates (against the resolved project name so the
  // same-project signal fires consistently for slug/casing queries)
  const ranked = rankCandidates(items, { ...validated, project: projectName }, requestedItemUids);

  // Step 3: Take top N
  const limit = validated.limit || 10;
  const topCandidates = ranked.slice(0, limit);

  // Step 4: Build initial matches
  let topMatches = topCandidates.map(({ item, score, signals }) =>
    toRecallMatch(score, signals, item),
  );

  // Step 4b: AI re-ranking. Without it, Vault's own order stays.
  const ai = new AiHelp();
  topMatches = await ai.try('re-rank', () => reRankWithLLM(validated, topMatches)) ?? topMatches;

  // Step 5: Build memory pack
  const pack: MemoryPack = {
    summaries: [],
    decisions: [],
    plans: [],
    other: [],
    related: [],
    proactive: [],
    topMatches,
    totalCandidates: candidates.length,
    topScore: topMatches.length > 0 ? topMatches[0].score : 0,
    openLoops: [],
    openLoopTotal: 0,
    snoozedLoops: 0,
    ...(projectName && !knownProject
      ? { unknownProject: { name: projectName, closest: closestProjectNames(db, projectName) } }
      : {}),
  };

  const expandedPack = expandRecallWithRelated(db, pack, topMatches);
  let proactive: MemoryItem[] = [];
  if (projectName) {
    const sessionKeywords = [
      ...(validated.keywords || []),
      ...(validated.tags || []),
      ...(validated.queryText ? validated.queryText.split(/\s+/) : []),
    ].filter((value) => value && value.length > 2);

    proactive = surfaceProactiveContext(db, projectName, sessionKeywords, 5)
      .filter((item) => !expandedPack.topMatches.some((match) => match.item.itemUid === item.itemUid));
  }

  expandedPack.proactive = proactive;
  expandedPack.topScore = expandedPack.topMatches.length > 0 ? expandedPack.topMatches[0].score : 0;

  // Step 5-cross: a scoped recall still shows the few strongest query matches
  // from other projects (e.g. a rule saved under a work project while recalling a
  // brain), ranked by phrase-level relevance only, in their own section.
  expandedPack.crossProject = [];
  if (projectName && queryHasRelevanceInputs(validated)) {
    const shownUids = new Set(expandedPack.topMatches.map((match) => match.item.itemUid));
    const foreignItems = db
      .select()
      .from(memoryItems)
      .where(and(ne(memoryItems.project, projectName), NOT_DISCARDED))
      .all()
      .map(mapMemoryRow)
      .filter((item) => !shownUids.has(item.itemUid));
    expandedPack.crossProject = rankCandidates(foreignItems, { ...validated, project: undefined }, requestedItemUids)
      .map((candidate) => ({
        candidate,
        phrase: phraseRelevanceScore(candidate.signals),
        relevance: relevanceScore(candidate.signals),
      }))
      .filter(({ phrase }) => phrase >= CROSS_PROJECT_MIN_PHRASE_RELEVANCE)
      .sort((left, right) => right.phrase - left.phrase || right.relevance - left.relevance)
      .slice(0, CROSS_PROJECT_CAP)
      .map(({ candidate }) => toRecallMatch(candidate.score, candidate.signals, candidate.item));
  }

  // Step 5a: Surface open loops scoped to the recall query so skills can
  // close-the-loop on every recall. See plan vm_-wkwx67j33XDx2aE Step 3.
  // Cap to avoid swamping recall responses; skills only need the most
  // urgent few. expandRecallWithRelated may have widened the result set
  // beyond the original limit, so the cap is independent.
  const OPEN_LOOPS_RECALL_CAP = 5;
  const openLoops = rankOpenLoops(db, projectName);
  expandedPack.openLoops = openLoops.loops.slice(0, OPEN_LOOPS_RECALL_CAP);
  expandedPack.openLoopTotal = openLoops.loops.length;
  expandedPack.snoozedLoops = openLoops.snoozed;

  for (const match of expandedPack.topMatches) {
    const { item } = match;
    switch (item.memoryType) {
      case 'summary':
      case 'session':
        expandedPack.summaries.push(item);
        break;
      case 'decision':
        expandedPack.decisions.push(item);
        break;
      case 'plan':
        expandedPack.plans.push(item);
        break;
      default:
        expandedPack.other.push(item);
    }
  }

  // Step 5b: AI context summary, grounded only in items that actually match the
  // query. Gates on query-relevance signals (not project/promoted/recency boosts)
  // from before LLM re-ranking, which rescales scores so the top item always looks
  // strong. With no real match the model would fill the gap with general
  // knowledge, so no summary is produced. Project-only recall summarizes the top items.
  const realMatches = topCandidates.filter(isRealMatch);
  const groundingCandidates = queryHasRelevanceInputs(validated) ? realMatches : topCandidates;
  const strongUids = new Set(groundingCandidates.map((candidate) => candidate.item.itemUid));
  const groundingItems = expandedPack.topMatches
    .map((match) => match.item)
    .filter((item) => strongUids.has(item.itemUid));
  if (groundingItems.length > 0) {
    expandedPack.contextSummary = await ai.try('summarize', () =>
      generateContextSummary(validated, groundingItems)) ?? undefined;
  }
  expandedPack.aiNote = ai.describeFailures();

  // Step 5c: Count the real matches as used. Being in the same project, promoted,
  // recent, or linked to a match says nothing about the question.
  recordUse(db, [...realMatches, ...expandedPack.crossProject.filter(isRealMatch)]
    .map((match) => match.item.itemUid));

  // Step 6: Log the recall
  const latencyMs = Date.now() - startTime;
  logActivity(db, logsPath, {
    sourceClient: 'system',
    project: validated.project,
    actionType: 'recall',
    status: 'success',
    latencyMs,
    aiUsed: ai.wasUsed,
    message: `Recalled ${expandedPack.topMatches.length} items from ${candidates.length} candidates`,
    metadata: {
      query: validated,
      totalCandidates: candidates.length,
      topScore: expandedPack.topScore,
      resultCount: expandedPack.topMatches.length,
      enriched: ai.wasUsed,
      ...(ai.errors.length > 0 ? { aiErrors: ai.errors } : {}),
      relatedCount: expandedPack.related.length,
      proactiveCount: expandedPack.proactive.length,
      topMatches: expandedPack.topMatches.map((match) => ({
        itemUid: match.item.itemUid,
        score: match.score,
        reasons: match.reasons,
      })),
    },
  });

  return expandedPack;
}

/** Keeps track of what AI did for one recall, so that Vault can say when it didn't help. */
class AiHelp {
  wasUsed = false;
  readonly errors: string[] = [];
  private readonly failedTo: string[] = [];

  /** Returns null when AI is off, has nothing to say, or fails. */
  async try<T>(task: 're-rank' | 'summarize', work: () => Promise<T | null>): Promise<T | null> {
    if (!isEnrichmentAvailable()) return null;
    try {
      const answer = await work();
      // The order is the only thing that isn't always asked for.
      if (answer !== null || task === 'summarize') this.wasUsed = true;
      return answer;
    } catch (error) {
      this.failedTo.push(task);
      this.errors.push(describeAiError(error));
      return null;
    }
  }

  /** One line for whoever asked. */
  describeFailures(): string | undefined {
    if (this.failedTo.length === 0) return undefined;
    const order = this.failedTo.includes('re-rank') ? " They are in Vault's own order." : '';
    const reasons = [...new Set(this.errors)].join('; ');
    return `AI could not ${this.failedTo.join(' or ')} these results.${order} Reason: ${reasons}`;
  }
}

// ---------------------------------------------------------------------------
// getLatest — Most recent N items
// ---------------------------------------------------------------------------
export function getLatest(
  db: DB,
  project?: string,
  limit: number = 10,
): MemoryItem[] {
  const inProject = project ? eq(memoryItems.project, resolveCanonicalProjectName(db, project)) : undefined;
  return db
    .select()
    .from(memoryItems)
    .where(and(NOT_DISCARDED, inProject))
    .orderBy(desc(memoryItems.createdAt))
    .limit(limit)
    .all()
    .map(mapMemoryRow);
}

// ---------------------------------------------------------------------------
// getMemoryDetail — The full item. Opening a memory is using it.
// ---------------------------------------------------------------------------
export function getMemoryDetail(
  db: DB,
  itemUid: string,
  { countUse = true }: { countUse?: boolean } = {},
): MemoryItemDetail | null {
  if (countUse) recordUse(db, [itemUid]);

  const row = db
    .select()
    .from(memoryItems)
    .where(eq(memoryItems.itemUid, itemUid))
    .get();

  if (!row) return null;

  return { ...mapMemoryRow(row), olderVersions: countMemoryVersions(db, itemUid) };
}
