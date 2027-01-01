// ============================================================================
// Vault — Enrichment Service
// What AI adds to saving and recalling. Every function here throws when the
// model fails. Callers go on without it, and say so.
// ============================================================================

import type { EnrichmentClient } from './openrouter-client.js';
import type { MemoryItem, RecallMatch } from '../types/index.js';

// ---------------------------------------------------------------------------
// Client injection (dependency injection at module level)
// ---------------------------------------------------------------------------

let client: EnrichmentClient | null = null;
let isSwitchedOn: () => boolean = () => true;

/** `switchedOn` is asked before every use, so turning AI off applies at once. */
export function setEnrichmentClient(c: EnrichmentClient | null, switchedOn: () => boolean = () => true): void {
  client = c;
  isSwitchedOn = switchedOn;
}

export function getEnrichmentClient(): EnrichmentClient | null {
  return client;
}

export function isEnrichmentAvailable(): boolean {
  return client !== null && client.isAvailable() && isSwitchedOn();
}

/** One line. Providers can send whole pages. */
export function describeAiError(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').trim().slice(0, 300);
}

// ---------------------------------------------------------------------------
// Save-time enrichment functions
//
// The author's summary is the source of truth and is never rewritten here.
// An earlier AI "polish" step overwrote summaries with model output that was
// cut off at max_tokens, permanently losing the original text.
// ---------------------------------------------------------------------------

/** Tags the memory doesn't have yet. */
async function suggestTags(text: string, existingTags: string[]): Promise<string[]> {
  if (text.length < 50) return [];

  const result = await client!.complete({
    systemPrompt: 'Suggest 3-6 lowercase classification tags for the following memory item. Return ONLY a JSON array of strings, e.g. ["tag1", "tag2"]. Do not include tags that are already listed.',
    userPrompt: `Existing tags: ${JSON.stringify(existingTags)}\n\nContent:\n${text}`,
    maxTokens: 100,
    temperature: 0.3,
    timeoutMs: 5000,
  });

  return parseList(result.text)
    .filter((tag): tag is string => typeof tag === 'string')
    .map((tag) => tag.toLowerCase().trim())
    .filter((tag) => tag.length > 0 && !existingTags.includes(tag));
}

/** Models often put a list in a code block, although they are told not to. */
function parseList(reply: string): unknown[] {
  const list: unknown = JSON.parse(reply.trim().replace(/^```\w*\s*|\s*```$/g, ''));
  if (!Array.isArray(list)) throw new Error('The model did not reply with a list.');
  return list;
}

// ---------------------------------------------------------------------------
// Recall-time enrichment functions
// ---------------------------------------------------------------------------

/**
 * Re-rank recall candidates using LLM scoring, with blended scores (60%
 * deterministic, 40% LLM). Returns null when there is nothing to ask.
 */
export async function reRankWithLLM(
  query: { project?: string; subject?: string; queryText?: string; keywords?: string[] },
  candidates: RecallMatch[],
): Promise<RecallMatch[] | null> {
  const queryDescription = [
    query.queryText,
    query.subject,
    query.keywords?.join(', '),
  ].filter(Boolean).join(' | ');
  if (!queryDescription || candidates.length < 3 || candidates.length > 15) return null;

  const candidateList = candidates.map((c, i) => ({
    idx: i,
    title: c.item.title,
    subject: c.item.subject,
    summary: c.item.summary.slice(0, 200),
    type: c.item.memoryType,
  }));

  const result = await client!.complete({
    systemPrompt: 'Rate the relevance of each memory item to the query. Return ONLY a JSON array of objects: [{"idx": 0, "score": 85}, ...]. Score 0-100 where 100 is perfect match. Consider semantic relevance, not just keyword overlap.',
    userPrompt: `Query: ${queryDescription}\n\nCandidates:\n${JSON.stringify(candidateList, null, 1)}`,
    maxTokens: 300,
    temperature: 0.1,
    timeoutMs: 3000,
  });

  const scores = new Map<number, number>();
  for (const entry of parseList(result.text) as Array<{ idx?: unknown; score?: unknown } | null>) {
    if (typeof entry?.idx === 'number' && typeof entry.score === 'number') {
      scores.set(entry.idx, Math.max(0, Math.min(100, entry.score)));
    }
  }
  if (scores.size === 0) throw new Error('The model replied without scores.');

  // Blend: 60% deterministic + 40% LLM (normalized to same scale)
  const maxDeterministic = Math.max(...candidates.map((c) => c.score), 1);

  return candidates
    .map((c, i) => {
      const llmScore = scores.get(i);
      if (llmScore === undefined) return c;
      const normalizedDeterministic = (c.score / maxDeterministic) * 100;
      return { ...c, score: (normalizedDeterministic * 0.6) + (llmScore * 0.4) };
    })
    .sort((a, b) => b.score - a.score);
}

/**
 * Generate a 2-3 sentence summary of recalled context, grounded strictly in the
 * given items. Callers pass only strong matches. Returns null when the model
 * finds nothing relevant.
 */
export async function generateContextSummary(
  query: { project?: string; subject?: string; queryText?: string },
  topItems: MemoryItem[],
): Promise<string | null> {
  const queryDescription = [query.queryText, query.subject].filter(Boolean).join(' — ');
  const itemSummaries = topItems
    .slice(0, 5)
    .map((item) => `[${item.memoryType}] ${item.title}: ${item.summary.slice(0, 400)}`)
    .join('\n');

  const result = await client!.complete({
    systemPrompt: 'Summarize the recalled memory items in 2-3 concise sentences, focusing on what answers the query. '
      + 'Use ONLY facts stated in the items. Do not add advice, commands, or general knowledge that the items do not contain. '
      + 'If none of the items are relevant to the query, reply with exactly NONE.',
    userPrompt: `Query: ${queryDescription || 'general recall'}\n\nRecalled items:\n${itemSummaries}`,
    maxTokens: 200,
    temperature: 0,
    timeoutMs: 3000,
  });

  if (result.finishReason === 'length') throw new Error('The summary was cut off.');
  const text = result.text.trim();
  return text && text !== 'NONE' ? text : null;
}

// ---------------------------------------------------------------------------
// Orchestrator: post-save enrichment
// ---------------------------------------------------------------------------

export interface EnrichmentUpdateFn {
  /** `updates` is asked for when the change is made, with the tags the memory has by then. */
  (itemUid: string, updates: (current: { tagsJson: string }) => Pick<MemoryItem, 'tags'>): MemoryItem | null;
}

/** Add tags that the model suggests. The author's text and type stay as they are. */
export async function enrichAfterSave(
  item: MemoryItem,
  updateFn: EnrichmentUpdateFn,
): Promise<void> {
  const fullText = [item.title, item.subject, item.summary, item.content].filter(Boolean).join('\n');
  const aiTags = await suggestTags(fullText, item.tags);

  // The memory may have been edited while the model was thinking.
  if (aiTags.length > 0) {
    updateFn(item.itemUid, ({ tagsJson }) => ({ tags: [...JSON.parse(tagsJson) as string[], ...aiTags] }));
  }
}

// ---------------------------------------------------------------------------
// Duplicate detection (unchanged — deterministic, no AI needed)
// ---------------------------------------------------------------------------

export async function detectDuplicates(
  summary: string,
  candidates: { itemUid: string; summary: string }[],
): Promise<{ itemUid: string; similarity: number }[]> {
  const normalizedSummary = normalizeText(summary);
  if (!normalizedSummary) {
    return [];
  }

  return candidates
    .map((candidate) => ({
      itemUid: candidate.itemUid,
      similarity: calculateSimilarity(normalizedSummary, normalizeText(candidate.summary)),
    }))
    .filter((candidate) => candidate.similarity >= 0.35)
    .sort((left, right) => right.similarity - left.similarity)
    .slice(0, 8);
}

// ---------------------------------------------------------------------------
// Text similarity helpers (unchanged)
// ---------------------------------------------------------------------------

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from',
  'how', 'in', 'is', 'it', 'of', 'on', 'or', 'that', 'the', 'this',
  'to', 'was', 'with',
]);

function normalizeText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenize(text: string): string[] {
  return text
    .split(' ')
    .map((token) => token.trim())
    .filter((token) => token.length > 2 && !STOP_WORDS.has(token));
}

function buildBigrams(tokens: string[]): string[] {
  const bigrams: string[] = [];
  for (let index = 0; index < tokens.length - 1; index += 1) {
    bigrams.push(`${tokens[index]} ${tokens[index + 1]}`);
  }
  return bigrams;
}

function jaccardScore(left: string[], right: string[]): number {
  if (left.length === 0 || right.length === 0) {
    return 0;
  }

  const leftSet = new Set(left);
  const rightSet = new Set(right);
  let overlap = 0;

  for (const value of leftSet) {
    if (rightSet.has(value)) {
      overlap += 1;
    }
  }

  const union = new Set([...leftSet, ...rightSet]).size;
  return union > 0 ? overlap / union : 0;
}

function calculateSimilarity(left: string, right: string): number {
  if (!left || !right) {
    return 0;
  }

  if (left === right) {
    return 1;
  }

  const leftTokens = tokenize(left);
  const rightTokens = tokenize(right);
  const tokenScore = jaccardScore(leftTokens, rightTokens);
  const bigramScore = jaccardScore(buildBigrams(leftTokens), buildBigrams(rightTokens));
  const containmentScore =
    left.includes(right) || right.includes(left)
      ? Math.min(left.length, right.length) / Math.max(left.length, right.length)
      : 0;
  const sharedTokenCount = leftTokens.filter((token) => rightTokens.includes(token)).length;

  let score = (tokenScore * 0.55) + (bigramScore * 0.25) + (containmentScore * 0.2);

  if (sharedTokenCount >= 4) {
    score += 0.08;
  } else if (sharedTokenCount <= 1) {
    score *= 0.7;
  }

  return Math.max(0, Math.min(1, Number(score.toFixed(3))));
}
