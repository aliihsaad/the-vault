// ============================================================================
// Vault — Retrieve Service
// Find, filter, recall, and get memory items.
// ============================================================================

import { eq, and, like, desc, gte, lte, sql, or } from 'drizzle-orm';
import { memoryItems } from '../database/schema.js';
import {
  FindMemoryQuerySchema,
  RecallQuerySchema,
} from '../rules/validation.js';
import { countMemoryVersions } from './memory-history.service.js';
import { mapMemoryRow, type MemoryRow } from './memory-record.js';
import { readReplacements } from './memory-replacement.service.js';
import { NOT_DISCARDED } from './discarded.js';
import { recordUse } from './promotion.service.js';
import { logActivity } from './log.service.js';
import { rankOpenLoops } from './open-loop-reader.service.js';
import { closestProjectNames, findProjectRow } from './project-lookup.service.js';
import { resolveCanonicalProjectName } from './project.service.js';
import { describeAiError, isEnrichmentAvailable, reRankWithLLM, generateContextSummary } from './enrichment.service.js';
import { surfaceProactiveContext } from './agent-duties.service.js';
import { normalizeTagLikeValues } from './file.service.js';
import { BEST_MATCHES, findAnswers, findLinked, pickRelevant } from './recall-answer.service.js';
import type {
  ListedMemory,
  MemoryItemDetail,
  MemoryPack,
  FindMemoryQuery,
  RecallQuery,
} from '../types/index.js';
import type { MemoryType } from '../rules/controlled-values.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

// ---------------------------------------------------------------------------
// findMemory — Structured filter/search
// ---------------------------------------------------------------------------
export function findMemory(db: DB, query: FindMemoryQuery): ListedMemory[] {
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

  // Every listed tag, as a whole: "auth" is not "author". One unreadable list must not fail the search.
  const readableTags = sql`CASE WHEN json_valid(${memoryItems.tagsJson}) THEN ${memoryItems.tagsJson} ELSE '[]' END`;
  for (const tag of normalizeTagLikeValues(validated.tags ?? [])) {
    conditions.push(sql`EXISTS (SELECT 1 FROM json_each(${readableTags}) WHERE value = ${tag})`);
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

  return listMemories(db, rows);
}

function listMemories(db: DB, rows: MemoryRow[]): ListedMemory[] {
  const replacements = readReplacements(db);
  return rows.map((row) => ({ ...mapMemoryRow(row), replacedBy: replacements.currentOf(row.itemUid) }));
}

// ---------------------------------------------------------------------------
// recallContext — What an agent needs to know: answers, linked memories, loops
// ---------------------------------------------------------------------------

const DEFAULT_LIMIT = 10;
const PROACTIVE_LIMIT = 5;
/** Recall names the most urgent loops. vault_list_open_loops has them all. */
const OPEN_LOOPS_SHOWN = 5;

export async function recallContext(
  db: DB,
  logsPath: string,
  query: RecallQuery,
): Promise<MemoryPack> {
  const startTime = Date.now();
  const validated = RecallQuerySchema.parse(query);

  // A project that doesn't exist yet is how a new one starts, so recall answers and says so.
  const knownProject = validated.project ? findProjectRow(db, validated.project) : null;
  const project = knownProject?.name ?? (validated.project || undefined);
  const answer = findAnswers(db, { ...validated, project });
  const { named, found, crossProject, match, matchNote, total } = answer;

  const ai = new AiHelp();
  const ordered = match === undefined ? found : [
    ...await ai.try('re-rank', () => reRankWithLLM(validated, found.slice(0, BEST_MATCHES))) ?? found.slice(0, BEST_MATCHES),
    ...found.slice(BEST_MATCHES),
  ];
  // All that were asked for by ID, whatever the limit.
  const shown = [...named, ...ordered].slice(0, Math.max(validated.limit || DEFAULT_LIMIT, named.length));
  const linked = findLinked(db, answer, shown);
  const topMatches = [...shown, ...linked];

  const shownUids = new Set(topMatches.map(({ item }) => item.itemUid));
  const proactive = project === undefined ? [] : surfaceProactiveContext(db, project, [], PROACTIVE_LIMIT)
    .filter(({ itemUid }) => !shownUids.has(itemUid));
  const openLoops = rankOpenLoops(db, project);

  // Only from what has to do with the question: the model would fill a gap with general knowledge.
  const relevant = pickRelevant(answer, shown);
  const contextSummary = relevant.length === 0 ? undefined : await ai.try('summarize', () =>
    generateContextSummary(validated, relevant.map(({ item }) => item))) ?? undefined;

  const items = topMatches.map(({ item }) => item);
  const ofType = (...types: MemoryType[]) => items.filter(({ memoryType }) => types.includes(memoryType));
  const pack: MemoryPack = {
    summaries: ofType('summary', 'session'),
    decisions: ofType('decision'),
    plans: ofType('plan'),
    other: items.filter(({ memoryType }) => !['summary', 'session', 'decision', 'plan'].includes(memoryType)),
    related: linked.map(({ item }) => item),
    proactive,
    topMatches,
    match,
    matchNote,
    totalCandidates: total,
    topScore: topMatches[0]?.score ?? 0,
    contextSummary,
    aiNote: ai.describeFailures(),
    crossProject,
    openLoops: openLoops.loops.slice(0, OPEN_LOOPS_SHOWN),
    openLoopTotal: openLoops.loops.length,
    snoozedLoops: openLoops.snoozed,
    ...(project && !knownProject
      ? { unknownProject: { name: project, closest: closestProjectNames(db, project) } }
      : {}),
  };

  // The first result of a strong match was most likely what the agent needed. The others are a guess.
  if (match === 'strong' && relevant[0] === shown[0]) recordUse(db, [shown[0]!.item.itemUid]);

  logActivity(db, logsPath, {
    sourceClient: 'system',
    project: validated.project,
    actionType: 'recall',
    status: 'success',
    latencyMs: Date.now() - startTime,
    aiUsed: ai.wasUsed,
    message: `Recalled ${topMatches.length} items from ${total} candidates`,
    metadata: {
      query: validated,
      ...(match ? { match } : {}),
      totalCandidates: total,
      topScore: pack.topScore,
      resultCount: topMatches.length,
      enriched: ai.wasUsed,
      ...(ai.errors.length > 0 ? { aiErrors: ai.errors } : {}),
      relatedCount: linked.length,
      proactiveCount: proactive.length,
      topMatches: topMatches.map(({ item, score, reasons }) => ({ itemUid: item.itemUid, score, reasons })),
    },
  });

  return pack;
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
): ListedMemory[] {
  const inProject = project ? eq(memoryItems.project, resolveCanonicalProjectName(db, project)) : undefined;
  return listMemories(db, db
    .select()
    .from(memoryItems)
    .where(and(NOT_DISCARDED, inProject))
    .orderBy(desc(memoryItems.createdAt))
    .limit(limit)
    .all());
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

  const replacements = readReplacements(db);
  return {
    ...mapMemoryRow(row),
    olderVersions: countMemoryVersions(db, itemUid),
    supersedes: replacements.olderOf(itemUid),
    replacedBy: replacements.currentOf(itemUid),
  };
}
