// ============================================================================
// Vault — Question Set: The Vault
// Builds a vault with the test memories, asks it every question the way an
// agent would, and counts how often the right memory came back.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getRawDatabase } from '../../packages/core/src/database/connection.js';
import { Vault } from '../../packages/core/src/vault.js';
import { MEMORIES, type TestMemory } from './memories.js';
import { makeNoise, type NoiseMemory } from './noise.js';
import { QUESTIONS, type TestQuestion } from './questions.js';

const PROJECTS = [...new Set(MEMORIES.map(({ project }) => project))];
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

export interface Score {
  /** Of the questions with an answer: how often it came first, and among the first three. */
  first: number;
  top3: number;
  /** Of the questions about something that was never saved: how often Vault said so. */
  neverSaved: number;
  /** What a strong match counted as used: right answers, and wrong ones. */
  usedRight: number;
  usedWrong: number;
  /** Asked from another project: how often the answer came up, and how often something for what was never saved. */
  elsewhere: number;
  elsewhereWrong: number;
}

export interface QuestionVault {
  vault: Vault;
  size: number;
  ask(words: (question: TestQuestion) => string[]): Promise<Score>;
  keyOf(itemUid: string): string | undefined;
  uidOf(key: string): string;
  close(): void;
}

/**
 * `noise` is how many unrelated memories each project gets. Without `isLinked`
 * nobody has said yet which memory replaced which.
 */
export function buildQuestionVault({ noise = 0, isLong = false, isLinked = true } = {}): QuestionVault {
  const root = mkdtempSync(join(tmpdir(), 'vault-questions-'));
  const vault = new Vault(root);
  vault.initialize();
  for (const name of PROJECTS) {
    vault.createProject(name.endsWith('-brain')
      ? { name, projectType: 'brain_context', description: name, memoryPurpose: 'How to work.' }
      : { name, projectType: 'work_project', description: name, canonicalRoot: root });
  }

  const uids = new Map<string, string>();
  for (const { key, daysAgo: age, promoted, supersedes, ...memory } of MEMORIES) {
    const { item } = vault.saveMemory({ ...memory, supersedes: supersedes && isLinked ? [uids.get(supersedes)!] : undefined });
    uids.set(key, item.itemUid);
    getRawDatabase()!.prepare('UPDATE memory_items SET created_at = ?, updated_at = ?, promoted = ? WHERE item_uid = ?')
      .run(daysAgo(age), daysAgo(age), promoted ? 1 : 0, item.itemUid);
  }
  addNoise([...makeNoise(noise * PROJECTS.length, { isLong })]);

  const keys = new Map([...uids].map(([key, itemUid]) => [itemUid, key]));
  const keyOf = (itemUid: string) => keys.get(itemUid);
  return {
    vault,
    size: MEMORIES.length + noise * PROJECTS.length,
    ask: (words) => ask(vault, words, keyOf),
    keyOf,
    uidOf: (key) => uids.get(key)!,
    close() {
      vault.reset();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

/** Straight into the table: thousands of saves with their files would take minutes. */
function addNoise(memories: NoiseMemory[]): void {
  const raw = getRawDatabase()!;
  const insert = raw.prepare(`
    INSERT INTO memory_items (item_uid, title, project, source_app, memory_type, subject, summary, content, keywords_json,
      tags_json, next_steps_json, related_item_ids_json, related_files_json, status, priority, promoted, created_at, updated_at)
    VALUES (?, ?, ?, 'manual', ?, ?, ?, ?, ?, '[]', '[]', '[]', '[]', 'active', 'normal', ?, ?, ?)
  `);
  raw.transaction(() => memories.forEach((memory, index) => insert.run(
    `vm_noise${String(index).padStart(11, '0')}`, memory.title, PROJECTS[index % PROJECTS.length], memory.memoryType, memory.subject,
    memory.summary, memory.content, JSON.stringify(memory.keywords), memory.promoted ? 1 : 0, daysAgo(memory.daysAgo), daysAgo(memory.daysAgo),
  )))();
}

async function ask(vault: Vault, words: (question: TestQuestion) => string[], keyOf: QuestionVault['keyOf']): Promise<Score> {
  const score: Score = { first: 0, top3: 0, neverSaved: 0, usedRight: 0, usedWrong: 0, elsewhere: 0, elsewhereWrong: 0 };
  for (const test of QUESTIONS) {
    const isAnswer = ({ item }: { item: { itemUid: string } }) => test.answers.includes(keyOf(item.itemUid) ?? '');
    const recall = (project: TestMemory['project']) =>
      vault.recallContext({ project, queryText: test.question, keywords: words(test) });

    const { topMatches, match } = await recall(test.project);
    const { crossProject = [] } = await recall(test.project === 'the-vault' ? 'flower-shop' : 'the-vault');
    const isRight = topMatches.slice(0, 1).some(isAnswer);

    if (match === 'strong') score[isRight ? 'usedRight' : 'usedWrong'] += 1;
    if (test.kind === 'never') {
      if (match !== 'strong') score.neverSaved += 1;
      if (crossProject.length > 0) score.elsewhereWrong += 1;
    } else {
      if (isRight) score.first += 1;
      if (topMatches.slice(0, 3).some(isAnswer)) score.top3 += 1;
      if (crossProject.some(isAnswer)) score.elsewhere += 1;
    }
  }
  return score;
}
