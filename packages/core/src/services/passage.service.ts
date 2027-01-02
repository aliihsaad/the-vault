// ============================================================================
// Vault — Passages
// Looks at where the words of a question stand in a memory. Close together they
// most likely answer it, spread over a long text they don't. The part of the
// full text that has them is what an agent would otherwise open the memory for.
// The idea to score short passages instead of whole texts is Lucene's.
// ============================================================================

import { inArray, sql } from 'drizzle-orm';
import { memoryItems } from '../database/schema.js';
import { query, shareOf, weighWords, withAnyOf } from './memory-search.service.js';
import type { VaultDB } from '../database/connection.js';

/**
 * So much of the question has to stand together. With the other words an agent adds,
 * less is enough, because no memory has all of them. Both numbers come from the
 * question set in tests/search-quality and from the questions of a real vault.
 */
const ASKED_TOGETHER = 0.6;
const ALL_TOGETHER = 0.4;
/** One word of a longer question is a coincidence. */
const WORDS_TOGETHER = 2;
/** Words within this many characters stand together. It is also about how long a passage gets. */
const PASSAGE_LENGTH = 500;
/** A passage is this much longer, if it can start and end with a sentence or a line then. */
const REACH = 120;
/** Unicode sets these two aside for a program's own use, so no text has them. */
const OPEN = '\uFDD0';
const CLOSE = '\uFDD1';
const MARKED = new RegExp(`${OPEN}([^${CLOSE}]*)${CLOSE}`, 'g');
const END_OF_SENTENCE = /\n|[.!?]\s/g;

export interface Question {
  /** The words of the question itself. */
  asked: string[];
  /** Those, and the other words for the same thing. */
  all: string[];
}

export interface Passage {
  /** Whether enough of the question stands together. */
  isClear: boolean;
  /** Part of the full text, word for word. Only when it has words that the title, the labels and the summary don't have. */
  text?: string;
}

/** A word of the question in a text. Two words with the same stem are found at the same place. */
interface Spot {
  words: string[];
  start: number;
  end: number;
}

/** What each of these memories says about the question in one place. */
export function readPassages(db: VaultDB, { asked, all }: Question, itemUids: string[]): Map<string, Passage> {
  if (all.length === 0 || itemUids.length === 0) return new Map();
  const weights = weighWords(db, all);
  const has = (found: Set<string>, words: string[], atLeast: number) =>
    words.filter((word) => found.has(word)).length >= Math.min(WORDS_TOGETHER, words.length)
    && shareOf(words, found, weights) >= atLeast;
  const isEnough = (found: Set<string>) =>
    has(found, asked, ASKED_TOGETHER) || (all.length > asked.length && has(found, all, ALL_TOGETHER));

  return new Map(readMarked(db, all, itemUids).map(({ itemUid, head, summary, content, nextSteps, relatedFiles }) => {
    const find = createFinder(all);
    const labels = wordsOf(find(head));
    const text = content.replaceAll(OPEN, '').replaceAll(CLOSE, '');
    const groups = groupSpots(find(content));
    const places = [summary, nextSteps, relatedFiles].map((part) => wordsOf(find(part))).concat(groups.map(wordsOf));
    return [itemUid, {
      isClear: places.some((words) => isEnough(new Set([...labels, ...words]))),
      text: pickPassage(text, groups, new Set([...labels, ...places[0]!]), weights),
    }];
  }));
}

// ---------------------------------------------------------------------------
// Where the words are
// ---------------------------------------------------------------------------

interface MarkedMemory {
  itemUid: string;
  head: string;
  summary: string;
  content: string;
  nextSteps: string;
  relatedFiles: string;
}

/** The index knows which words have the same stem, so it marks what it found. */
function readMarked(db: VaultDB, words: string[], itemUids: string[]): MarkedMemory[] {
  const [title, subject, keywords, tags, summary, content, nextSteps, relatedFiles] = [0, 1, 2, 3, 4, 5, 6, 7]
    .map((column) => sql`coalesce(highlight(memory_search, ${sql.raw(String(column))}, ${OPEN}, ${CLOSE}), '')`);
  return query<MarkedMemory>(db, sql`
    SELECT ${memoryItems.itemUid} AS itemUid, ${title} || ' ' || ${subject} || ' ' || ${keywords} || ' ' || ${tags} AS head,
      ${summary} AS summary, ${content} AS content, ${nextSteps} AS nextSteps, ${relatedFiles} AS relatedFiles
    ${withAnyOf(words)} AND ${inArray(memoryItems.itemUid, itemUids)}
  `);
}

/** Reads the marks of a text. A place belongs to the words it has the longest beginning in common with. */
function createFinder(words: string[]): (marked: string) => Spot[] {
  const plainWords = words.map(toPlain);
  const known = new Map<string, string[]>();
  const wordsAt = (found: string) => {
    const plain = toPlain(found);
    if (!known.has(plain)) {
      const common = plainWords.map((word) => commonBeginning(word, plain));
      const longest = Math.max(1, ...common);
      known.set(plain, words.filter((_, index) => common[index] === longest));
    }
    return known.get(plain)!;
  };
  return (marked) => [...marked.matchAll(MARKED)].map(({ 1: found = '', index }, before) => {
    const start = index - before * (OPEN.length + CLOSE.length);
    return { words: wordsAt(found), start, end: start + found.length };
  });
}

function toPlain(word: string): string {
  return word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function commonBeginning(left: string, right: string): number {
  let length = 0;
  while (length < left.length && left[length] === right[length]) length += 1;
  return length;
}

/** From each place on, all that stand together with it. */
function groupSpots(spots: Spot[]): Spot[][] {
  return spots.map(({ start }, first) => {
    let last = first;
    while (last + 1 < spots.length && spots[last + 1]!.end - start <= PASSAGE_LENGTH) last += 1;
    return spots.slice(first, last + 1);
  });
}

function wordsOf(spots: Spot[]): Set<string> {
  return new Set(spots.flatMap(({ words }) => words));
}

// ---------------------------------------------------------------------------
// What to show
// ---------------------------------------------------------------------------

/** The part that adds the most to what the reader already has. Nothing when none adds a word. */
function pickPassage(text: string, groups: Spot[][], known: Set<string>, weights: Map<string, number>): string | undefined {
  const weigh = (words: string[]) => words.reduce((sum, word) => sum + weights.get(word)!, 0);
  let best: { group: Spot[]; adds: number; has: number } | undefined;
  for (const group of groups) {
    const words = [...wordsOf(group)];
    const [adds, has] = [weigh(words.filter((word) => !known.has(word))), weigh(words)];
    if (adds > 0 && (!best || adds > best.adds || (adds === best.adds && has > best.has))) best = { group, adds, has };
  }
  return best && cutPassage(text, best.group[0]!.start, best.group.at(-1)!.end);
}

/** The text around these places, from a whole sentence or line to another where there is one. */
function cutPassage(text: string, from: number, to: number): string {
  const start = text.length <= PASSAGE_LENGTH ? 0 : findStart(text, from);
  const end = findEnd(text, start, to);
  return [
    text.slice(0, start).trim() ? '… ' : '',
    text.slice(start, end).trim(),
    text.slice(end).trim() ? ' …' : '',
  ].join('');
}

function findStart(text: string, from: number): number {
  const earliest = Math.max(0, from - REACH);
  const ends = [...text.slice(earliest, from).matchAll(END_OF_SENTENCE)];
  const last = ends.at(-1);
  if (last) return earliest + last.index + last[0].length;
  return earliest === 0 ? 0 : from;
}

function findEnd(text: string, start: number, to: number): number {
  const full = Math.max(to, start + PASSAGE_LENGTH);
  if (text.length <= full) return text.length;
  const ends = [...text.slice(to, full + REACH).matchAll(END_OF_SENTENCE)].map(({ 0: found, index }) => to + index + found.length);
  const lastSpace = text.slice(to, full).search(/\s\S*$/);
  return ends.filter((end) => end <= full).at(-1) ?? ends[0] ?? (lastSpace < 0 ? to : to + lastSpace);
}
