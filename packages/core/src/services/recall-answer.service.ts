// ============================================================================
// Vault — Recall Answer
// Which memories answer a question, best first, and how well the best one fits.
// It only reads: no AI, no log entry, and nothing counts as used.
// ============================================================================

import { and, eq, inArray, sql } from 'drizzle-orm';
import { memoryItems } from '../database/schema.js';
import { extractMemoryUidTokens, pickMentionedUids } from '../utils/memory-uid.js';
import { isDiscarded, NOT_DISCARDED } from './discarded.js';
import { mapMemoryRow, readMemories } from './memory-record.js';
import { readReplacements, type Replacements } from './memory-replacement.service.js';
import {
  countMatches,
  findUnknownWords,
  measureMatch,
  searchMemories,
  toSearchWords,
  type Match,
  type SearchHit,
} from './memory-search.service.js';
import { readPassages, type Passage, type Question } from './passage.service.js';
import { rankForSessionStart } from './ranking.service.js';
import type { MatchStrength, MemoryItem, RecallMatch, RecallQuery } from '../types/index.js';
import type { VaultDB } from '../database/connection.js';

/** AI can pick from this many, however few are asked for. */
export const BEST_MATCHES = 30;
const MAX_FROM_OTHER_PROJECTS = 3;
const MAX_LINKED = 5;
/** Without a question, a linked memory gets this much of the points of the one that links to it. */
const LINKED_SCORE = 0.55;
const MAX_WORDS_IN_NOTE = 10;
/** A result with this much of the question that isn't clear has the words, but not together. */
const HAS_MOST = 60;
const NAMED = 'exact memory UID match';

export interface RecallAnswer {
  /** Memories that the question names by ID. They come before all others. */
  named: RecallMatch[];
  /** Best first. More than asked for when there are, so that AI can pick from them. */
  found: RecallMatch[];
  /** The best matches from other projects. Only clear ones. */
  crossProject: RecallMatch[];
  /** Not there without a question, or when nothing in it can be searched for. */
  match?: MatchStrength;
  /** What to tell whoever asked, unless the match is strong. */
  matchNote?: string;
  /** How many memories have any of the words. Without a question, how many could be shown. */
  total: number;
  /** What was searched for. */
  words: string[];
}

/** `query.project` has to be the name as the project has it. */
export function findAnswers(db: VaultDB, query: RecallQuery): RecallAnswer {
  const replacements = readReplacements(db);
  // What the agent chose comes first, in case the question is a whole document.
  const words = toSearchWords(query.keywords, query.subject, query.tags, query.queryText);
  const named = findNamed(db, query, replacements);
  if (words.length === 0 && named.length === 0) return startSession(db, query, replacements);

  const { project } = query;
  const namedUids = named.map(({ item }) => item.itemUid);
  const question = { asked: toSearchWords(query.queryText), all: words };
  const found = findCurrent(db, question, searchMemories(db, words, { project }, Math.max(BEST_MATCHES, query.limit ?? 0)), replacements)
    .filter(({ item }) => !namedUids.includes(item.itemUid));
  const crossProject = project === undefined ? [] : findCurrent(
    db, question, searchMemories(db, words, { notProject: project }, MAX_FROM_OTHER_PROJECTS), replacements,
  ).filter((match) => match.isClear && !namedUids.includes(match.item.itemUid));

  const best = [...named, ...found][0];
  const match = !best ? 'none' : best.isClear ? 'strong' : 'weak';
  return {
    named,
    found,
    crossProject,
    match,
    matchNote: match === 'strong' ? undefined : describeMatch(db, words, project, best, crossProject.length > 0),
    total: Math.max(countMatches(db, words, { project }), named.length),
    words,
  };
}

/** The results that have to do with the question. Without one that is all of them. */
export function pickRelevant({ match }: RecallAnswer, shown: RecallMatch[]): RecallMatch[] {
  if (match === undefined) return shown;
  return match === 'strong' ? shown.filter(({ isClear }) => isClear) : [];
}

// ---------------------------------------------------------------------------
// With a question
// ---------------------------------------------------------------------------

/** The results as they count now: what was replaced gives its place to what replaced it. */
function findCurrent(db: VaultDB, question: Question, hits: SearchHit[], replacements: Replacements): RecallMatch[] {
  const passages = readPassages(db, question, hits.map(({ itemUid }) => itemUid));
  const matches = new Map<string, Match & Passage>();
  for (const hit of hits) {
    const itemUid = replacements.currentOf(hit.itemUid)?.itemUid ?? hit.itemUid;
    const { isClear = false, text } = passages.get(hit.itemUid) ?? {};
    const other = matches.get(itemUid);
    if (other && (other.isClear !== isClear ? other.isClear : other.share >= hit.share)) continue;
    // What a replaced memory says doesn't count any more, so it is never shown as part of the current one.
    matches.set(itemUid, { ...hit, isClear, text: itemUid === hit.itemUid ? text : undefined });
  }
  return readMemories(db, [...matches.keys()])
    .map((item) => toMatch(item, question.all, matches.get(item.itemUid)!, replacements));
}

function toMatch(
  item: MemoryItem,
  words: string[],
  { share, matchedWords, isClear, text }: Match & Passage,
  replacements: Replacements,
): RecallMatch {
  const has = matchedWords.length === words.length
    ? `has all ${words.length} words`
    : `has ${matchedWords.length} of ${words.length} words`;
  return {
    item,
    score: Math.round(share * 100),
    reasons: [words.length === 1 ? 'has the word' : has, ...(item.promoted ? ['promoted memory'] : [])],
    matchedWords,
    isClear,
    passage: text,
    replaces: replacements.replacedFor(item.itemUid),
  };
}

/** The memories that the question names by ID, in whatever case. Each is followed by what replaced it. */
function findNamed(db: VaultDB, query: RecallQuery, replacements: Replacements): RecallMatch[] {
  const texts = [query.queryText, query.subject, query.keywords, query.tags];
  const tokens = extractMemoryUidTokens(...texts).map((uid) => uid.toLowerCase());
  if (tokens.length === 0) return [];

  const existing = db
    .select({ itemUid: memoryItems.itemUid })
    .from(memoryItems)
    .where(inArray(sql`lower(${memoryItems.itemUid})`, tokens))
    .all();
  const itemUids = pickMentionedUids(existing.map(({ itemUid }) => itemUid), ...texts)
    .flatMap((itemUid) => [itemUid, replacements.currentOf(itemUid)?.itemUid ?? itemUid]);
  return readMemories(db, itemUids).map((item) => ({
    item, score: 100, reasons: [NAMED], matchedWords: [], isClear: true, replaces: replacements.replacedFor(item.itemUid),
  }));
}

function describeMatch(
  db: VaultDB,
  words: string[],
  project: string | undefined,
  best: RecallMatch | undefined,
  isElsewhere: boolean,
): string {
  const unknown = best ? findUnknownWords(db, words, project) : words;
  const isSpread = best && best.score >= HAS_MOST && best.matchedWords.length > 1;
  return [
    best
      ? `Nothing saved clearly answers this. The best result ${isSpread ? 'has these words, but not together in one place' : 'only has'}: ${list(best.matchedWords)}.`
      : `No memory here has any of these words: ${list(unknown)}.`,
    best && unknown.length > 0 ? `In no memory here: ${list(unknown)}.` : '',
    isElsewhere ? 'Another project has a clear match.' : 'Try other words, or treat it as not saved.',
  ].filter(Boolean).join(' ');
}

function list(words: string[]): string {
  const more = words.length - MAX_WORDS_IN_NOTE;
  return words.slice(0, MAX_WORDS_IN_NOTE).join(', ') + (more > 0 ? ` and ${more} more` : '');
}

// ---------------------------------------------------------------------------
// Linked memories
// ---------------------------------------------------------------------------

/** What the relevant ones of the shown memories link to, as it counts now. The best first. */
export function findLinked(db: VaultDB, answer: RecallAnswer, shown: RecallMatch[]): RecallMatch[] {
  const replacements = readReplacements(db);
  const anchorOf = new Map<string, RecallMatch>();
  for (const anchor of pickRelevant(answer, shown)) {
    for (const related of anchor.item.relatedItemIds) {
      const itemUid = replacements.currentOf(related)?.itemUid ?? related;
      const isShown = shown.some(({ item }) => item.itemUid === itemUid);
      if (!isShown && !anchorOf.has(itemUid)) anchorOf.set(itemUid, anchor);
    }
  }

  const items = readMemories(db, [...anchorOf.keys()]).filter((item) => !isDiscarded(item)).slice(0, MAX_LINKED);
  const matches = measureMatch(db, answer.words, items.map(({ itemUid }) => itemUid));
  return items
    .map((item) => {
      const anchor = anchorOf.get(item.itemUid)!;
      const { share, matchedWords } = matches.get(item.itemUid)!;
      return {
        item,
        score: answer.match === undefined ? Math.round(anchor.score * LINKED_SCORE) : Math.round(share * 100),
        reasons: [`related to ${anchor.item.title}`],
        matchedWords,
        isClear: false,
        replaces: replacements.replacedFor(item.itemUid),
      };
    })
    .sort((left, right) => right.score - left.score);
}

// ---------------------------------------------------------------------------
// Without a question
// ---------------------------------------------------------------------------

function startSession(db: VaultDB, query: RecallQuery, replacements: Replacements): RecallAnswer {
  const items = db
    .select()
    .from(memoryItems)
    .where(and(NOT_DISCARDED, query.project === undefined ? undefined : eq(memoryItems.project, query.project)))
    .all()
    .filter(({ itemUid }) => replacements.currentOf(itemUid) === null)
    .map(mapMemoryRow);
  const isQuestion = [query.queryText, query.subject, query.keywords, query.tags].flat().some((text) => text?.trim());
  return {
    named: [],
    found: rankForSessionStart(items, query.project).map(({ item, score, reasons }) => ({
      item, score, reasons, matchedWords: [], isClear: false, replaces: replacements.replacedFor(item.itemUid),
    })),
    crossProject: [],
    matchNote: isQuestion
      ? 'There is no word in this question that Vault can search for. These are the memories for the start of a session.'
      : undefined,
    total: items.length,
    words: [],
  };
}
