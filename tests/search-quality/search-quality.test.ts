// ============================================================================
// Vault — Question Set
// 75 questions with known answers, asked in vaults of 61 to 4,561 memories, and
// 15 memories that are saved a second time. The numbers below are what search
// reached when it was built: a change may improve them, but not make them worse.
// Raise them when it gets better. Once they were lowered on purpose: since "strong"
// needs the words in one place, up to 5 right answers of a bare question are only
// "weak", and 7, 6 and 6 wrong ones in the bigger vaults are no longer "strong".
// ============================================================================

import { afterEach, expect, it } from 'vitest';
import { toSearchWords } from '../../packages/core/src/services/memory-search.service.js';
import { suggestReplaced } from '../../packages/core/src/services/memory-replacement.service.js';
import { getDatabase } from '../../packages/core/src/database/connection.js';
import { COPIES, type TestCopy } from './copies.js';
import { MEMORIES } from './memories.js';
import { buildQuestionVault, type QuestionVault, type Score } from './question-vault.js';
import { QUESTIONS, type TestQuestion } from './questions.js';

const NO_WORDS = () => [];
const OTHER_WORDS = ({ otherWords }: TestQuestion) => otherWords;

/** What an agent needs to know, which only the full text says. */
const ONLY_IN_THE_FULL_TEXT: Record<string, string> = {
  'clock skew allowance': '90 seconds',
  pgloader: 'pgloader on a Sunday night',
  'Python version for node-gyp': 'Python 3.11',
  'webhook secret rotation days': 'every 90 days',
  'Mollie or Postmark for sending': 'sent by Postmark',
};

let questions: QuestionVault | undefined;
afterEach(() => questions?.close());

/** first, top3, neverSaved, usedRight and elsewhere at least; usedWrong and elsewhereWrong at most. */
type Limits = [first: number, top3: number, neverSaved: number, usedRight: number, usedWrong: number, elsewhere: number, elsewhereWrong: number];

function expectAtLeast(score: Score, [first, top3, neverSaved, usedRight, usedWrong, elsewhere, elsewhereWrong]: Limits): void {
  const worse = Object.entries({
    first: score.first < first,
    top3: score.top3 < top3,
    neverSaved: score.neverSaved < neverSaved,
    usedRight: score.usedRight < usedRight,
    usedWrong: score.usedWrong > usedWrong,
    elsewhere: score.elsewhere < elsewhere,
    elsewhereWrong: score.elsewhereWrong > elsewhereWrong,
  }).filter(([, isWorse]) => isWorse).map(([name]) => name);
  expect(worse, `${JSON.stringify(score)} is worse`).toEqual([]);
}

it.each<[number, { noise: number; isLong?: boolean }, Limits, Limits]>([
  [61, { noise: 0 }, [47, 53, 12, 35, 3, 36, 0], [61, 63, 12, 55, 0, 55, 0]],
  [511, { noise: 150 }, [44, 49, 11, 35, 5, 36, 1], [61, 63, 11, 53, 1, 53, 1]],
  [4561, { noise: 1500 }, [42, 46, 11, 33, 6, 34, 1], [60, 62, 11, 53, 3, 53, 1]],
  [4561, { noise: 1500, isLong: true }, [43, 48, 11, 33, 4, 34, 1], [58, 59, 11, 48, 3, 48, 1]],
])('finds the right memory among %i: %o', async (size, vault, questionOnly, withOtherWords) => {
  questions = buildQuestionVault(vault);
  expect(questions.size).toBe(size);
  expectAtLeast(await questions.ask(NO_WORDS), questionOnly);
  expectAtLeast(await questions.ask(OTHER_WORDS), withOtherWords);
}, 60_000);

it.each([0, 1500])('sends the answer that is only in the full text, with %i other memories in each project', async (noise) => {
  questions = buildQuestionVault({ noise });
  const missing: string[] = [];
  for (const [question, answer] of Object.entries(ONLY_IN_THE_FULL_TEXT)) {
    const { project, otherWords } = QUESTIONS.find((test) => test.question === question)!;
    const { topMatches } = await questions.vault.recallContext({ project, queryText: question, keywords: otherWords });
    const { item, passage = '' } = topMatches[0]!;
    if (!`${item.summary} ${passage}`.includes(answer)) missing.push(question);
  }
  expect(missing).toEqual([]);
}, 60_000);

it('notices a decision that was replaced when its subject stayed the same, without a wrong hint', () => {
  questions = buildQuestionVault({ noise: 150, isLinked: false });
  const db = getDatabase('');
  const hints = MEMORIES.map(({ key }) =>
    suggestReplaced(db, questions!.vault.getMemoryDetail(questions!.uidOf(key))!).map(({ itemUid }) => questions!.keyOf(itemUid)));

  const replacing = MEMORIES.flatMap(({ supersedes }, index) => (supersedes ? [hints[index]!.includes(supersedes)] : []));
  // One has another subject and another title. Nothing but its meaning shows it.
  expect(replacing).toEqual([true, false, true, true]);
  expect(hints.flat()).toHaveLength(3);
});

it.each([0, 150, 1500])('tells an agent that saves something a second time, with %i other memories in each project', (noise) => {
  questions = buildQuestionVault({ noise });
  const { vault, keyOf } = questions;
  const score = (copies: TestCopy[]) => {
    const named = copies.map(({ of, ...copy }) => {
      const { project, memoryType } = MEMORIES.find(({ key }) => key === of)!;
      return { of, keys: vault.saveMemory({ ...copy, project, memoryType }).mayReplace.map(({ itemUid }) => keyOf(itemUid)) };
    });
    const first = named.filter(({ of, keys }) => keys[0] === of).length;
    return { first, others: named.flatMap(({ keys }) => keys).length - first };
  };

  const [near, reworded, otherWords] = [score(COPIES.near), score(COPIES.reworded), score(COPIES.otherWords)];
  expect(near.first).toBe(5);
  // Told in other words, most stay unseen. In a real vault, memories with so few words in
  // common were nearly always the next step of the same work, at every tenth save.
  expect(reworded.first).toBeGreaterThanOrEqual(1);
  expect(near.others + reworded.others + otherWords.others).toBe(0);
}, 60_000);

it('asks about memories that exist, in words that can be searched for', () => {
  const keys = MEMORIES.map(({ key }) => key);
  expect(QUESTIONS).toHaveLength(75);
  expect(QUESTIONS.flatMap(({ answers }) => answers).filter((key) => !keys.includes(key))).toEqual([]);
  expect(QUESTIONS.filter(({ question }) => toSearchWords(question).length === 0)).toEqual([]);
  expect(QUESTIONS.filter(({ kind, answers }) => (kind === 'never') !== (answers.length === 0))).toEqual([]);
});
