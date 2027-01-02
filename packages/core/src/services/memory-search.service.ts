// ============================================================================
// Vault — Memory Search
// Finds the memories that have the words of a question, best first, and says
// how much of the question each one has. The index is a full-text table that
// the database keeps itself, see database/search-index.ts.
// ============================================================================

import { and, count, eq, inArray, lt, ne, sql, type SQL } from 'drizzle-orm';
import { getRawDatabase } from '../database/connection.js';
import { memoryItems } from '../database/schema.js';
import { withSearchIndex } from '../database/search-index.js';
import { isCommonWord } from '../utils/common-words.js';
import { MEMORY_UID_PATTERN } from '../utils/memory-uid.js';
import { NOT_DISCARDED } from './discarded.js';
import type { MemoryType } from '../rules/controlled-values.js';
import type { VaultDB } from '../database/connection.js';

/**
 * From this share of a memory's own words on, another one is about the same thing.
 * Whether a memory answers a question is a stricter rule, see passage.service.ts.
 * This and the numbers below come from the question set in tests/search-quality,
 * which fails when a change makes search worse.
 */
export const CLEAR_MATCH = 0.4;

/** A memory with this many words of a long question has all that can be expected. */
const EXPECTED_WORDS = 8;
/** Enough for any question. More would be a document, and each word costs a search. */
const MAX_WORDS = 100;
/** Title, subject, keywords, tags, summary, full text, next steps, related files. */
const COLUMN_WEIGHTS = sql.raw('4, 3, 3, 2, 2, 1, 1, 2');
/** Small, so that it only decides between memories that fit alike. */
const PROMOTED_BONUS = 0.1;
const NEW_BONUS = 0.1;
const NEW_FOR_DAYS = 365;
/** A few memories don't show how rare a word is, so a small vault counts as one of this size. */
const MIN_VAULT_SIZE = 50;
const DAY_MS = 24 * 60 * 60 * 1000;

const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/gu;

export interface SearchScope {
  project?: string;
  notProject?: string;
  memoryType?: MemoryType;
  /** Only memories created before this moment. */
  before?: string;
}

export interface Match {
  /** How much of the question the memory has, from 0 to 1. Rare words count more. */
  share: number;
  /** The same for a whole text: of a long one, `share` expects only some of the words. */
  coverage: number;
  matchedWords: string[];
}

export interface SearchHit extends Match {
  itemUid: string;
  /** For the order only. It can't be compared between questions. */
  rank: number;
}

/** What to search for: each word once, without the common ones and without memory IDs. */
export function toSearchWords(...texts: Array<string | string[] | undefined>): string[] {
  const text = texts.flat().filter(Boolean).join(' ').replace(MEMORY_UID_PATTERN, ' ');
  const words = text.normalize('NFC').toLowerCase().match(WORD) ?? [];
  return [...new Set(words)].filter((word) => !isCommonWord(word)).slice(0, MAX_WORDS);
}

/** The memories with any of the words, best first. What was discarded is never among them. */
export function searchMemories(db: VaultDB, words: string[], scope: SearchScope, limit = 30): SearchHit[] {
  if (words.length === 0) return [];
  const rows = query<{ itemUid: string; promoted: number; createdAt: string; relevance: number }>(db, sql`
    SELECT ${memoryItems.itemUid} AS itemUid, ${memoryItems.promoted} AS promoted, ${memoryItems.createdAt} AS createdAt,
      -bm25(memory_search, ${COLUMN_WEIGHTS}) AS relevance
    ${withAnyOf(words)} AND ${inScope(scope)}
    ORDER BY relevance DESC, ${memoryItems.id} DESC
    LIMIT ${limit}
  `);

  const matches = measureMatch(db, words, rows.map(({ itemUid }) => itemUid));
  return rows
    .map(({ itemUid, promoted, createdAt, relevance }) => ({
      itemUid,
      rank: relevance * (1 + PROMOTED_BONUS * promoted + NEW_BONUS * newness(createdAt)),
      ...matches.get(itemUid)!,
    }))
    .sort((left, right) => right.rank - left.rank);
}

/** How many memories have any of the words. */
export function countMatches(db: VaultDB, words: string[], scope: SearchScope): number {
  if (words.length === 0) return 0;
  return query<{ n: number }>(db, sql`SELECT count(*) AS n ${withAnyOf(words)} AND ${inScope(scope)}`)[0]!.n;
}

/** How well each of these memories fits the words. */
export function measureMatch(db: VaultDB, words: string[], itemUids: string[]): Map<string, Match> {
  const weights = weighWords(db, words);
  const matched = new Map<string, string[]>(itemUids.map((itemUid) => [itemUid, []]));
  for (const word of words) {
    for (const { itemUid } of query<{ itemUid: string }>(db, sql`
      SELECT ${memoryItems.itemUid} AS itemUid ${withAnyOf([word])} AND ${inArray(memoryItems.itemUid, itemUids)}
    `)) matched.get(itemUid)!.push(word);
  }
  return new Map([...matched].map(([itemUid, matchedWords]) =>
    [itemUid, {
      share: shareOf(words, new Set(matchedWords), weights),
      coverage: sumOf(matchedWords, weights) / sumOf(words, weights),
      matchedWords,
    }]));
}

/** What each word says about a memory that has it. */
export function weighWords(db: VaultDB, words: string[]): Map<string, number> {
  const total = Math.max(MIN_VAULT_SIZE, db.select({ n: count() }).from(memoryItems).get()!.n);
  return new Map(words.map((word) => [word, weigh(total, countWith(db, word))]));
}

/** How much of these words were found, from 0 to 1. Rare words count more, and of many only some are expected. */
export function shareOf(words: string[], found: Set<string>, weights: Map<string, number>): number {
  if (words.length === 0) return 0;
  const expected = sumOf(words, weights) * Math.min(1, EXPECTED_WORDS / words.length);
  return Math.min(1, sumOf(words.filter((word) => found.has(word)), weights) / expected);
}

function sumOf(words: string[], weights: Map<string, number>): number {
  return words.reduce((sum, word) => sum + weights.get(word)!, 0);
}

/** The words that no memory has, of a project or of the whole vault. Discarded memories don't count. */
export function findUnknownWords(db: VaultDB, words: string[], project?: string): string[] {
  return words.filter((word) => countMatches(db, [word], { project }) === 0);
}

export function query<T>(db: VaultDB, statement: SQL): T[] {
  return withSearchIndex(getRawDatabase()!, () => db.all<T>(statement));
}

export function withAnyOf(words: string[]): SQL {
  // In quotation marks nothing is an operator. The words themselves have none, see WORD.
  const expression = words.map((word) => `"${word}"`).join(' OR ');
  return sql`FROM memory_search JOIN ${memoryItems} ON ${memoryItems.id} = memory_search.rowid
    WHERE memory_search MATCH ${expression}`;
}

function inScope({ project, notProject, memoryType, before }: SearchScope): SQL {
  return and(
    NOT_DISCARDED,
    project === undefined ? undefined : eq(memoryItems.project, project),
    notProject === undefined ? undefined : ne(memoryItems.project, notProject),
    memoryType && eq(memoryItems.memoryType, memoryType),
    before === undefined ? undefined : lt(memoryItems.createdAt, before),
  )!;
}

function countWith(db: VaultDB, word: string): number {
  return query<{ n: number }>(db, sql`SELECT count(*) AS n FROM memory_search WHERE memory_search MATCH ${`"${word}"`}`)[0]!.n;
}

/** The fewer memories have a word, the more it says. */
function weigh(total: number, having: number): number {
  return Math.log(1 + (total - having + 0.5) / (having + 0.5));
}

/** 1 for a memory from today, 0 for one from a year ago or more. */
function newness(createdAt: string): number {
  return Math.max(0, 1 - (Date.now() - Date.parse(createdAt)) / DAY_MS / NEW_FOR_DAYS);
}
