// ============================================================================
// Vault — AI Failure Tests
// Recall and saving work without AI. When AI is on and fails, Vault says so.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Vault } from '../vault.js';
import { setEnrichmentClient } from './enrichment.service.js';
import type { CompletionParams, CompletionResult, EnrichmentClient } from './openrouter-client.js';

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-ai-'));
  vault = new Vault(root);
  vault.initialize();
  vault.createProject({ name: 'Shop', projectType: 'work_project', description: 'Shop', canonicalRoot: root });
  for (const title of ['Checkout design', 'Checkout tests', 'Checkout release']) save(title);
});

afterEach(() => {
  setEnrichmentClient(null);
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const save = (title: string) => vault.saveMemory({
  title, project: 'Shop', memoryType: 'decision', subject: title, summary: `How the checkout works: ${title}, in enough words.`,
}).item;

type Reply = (params: CompletionParams) => string;

/** What the model says to each kind of question. An answer that throws is a provider that fails. */
function useModel({ scores, summary, tags }: { scores?: Reply; summary?: Reply; tags?: Reply }, finishReason = 'stop'): string[] {
  const asked: string[] = [];
  const answer = (params: CompletionParams): string => {
    const [what, reply] = params.systemPrompt.startsWith('Rate') ? ['scores', scores] as const
      : params.systemPrompt.startsWith('Summarize') ? ['summary', summary] as const
        : ['tags', tags] as const;
    asked.push(what);
    return reply ? reply(params) : '[]';
  };
  setEnrichmentClient({
    isAvailable: () => true,
    complete: async (params): Promise<CompletionResult> => ({
      text: answer(params), model: 'mock', finishReason, usage: { promptTokens: 0, completionTokens: 0 },
    }),
  } as EnrichmentClient);
  return asked;
}

const fail: Reply = () => { throw new Error('API error (401): no credits left'); };
const SCORES: Reply = () => '[{"idx": 0, "score": 1}, {"idx": 1, "score": 1}, {"idx": 2, "score": 100}]';
const recall = (queryText = 'checkout') => vault.recallContext({ project: 'Shop', queryText });
const titles = async () => (await recall()).topMatches.map(({ item }) => item.title);
const lastRecall = () => vault.getRecentLogs(1, { actionType: 'recall' })[0]!;

describe('recall', () => {
  it('says nothing about AI that is off', async () => {
    expect((await recall()).aiNote).toBeUndefined();
    expect(lastRecall()).toMatchObject({ aiUsed: false, metadata: { enriched: false } });
  });

  it('says nothing when AI did its work', async () => {
    const ownOrder = await titles();
    useModel({ scores: SCORES, summary: () => 'The checkout has a design.' });

    const pack = await recall();

    expect(pack).toMatchObject({ contextSummary: 'The checkout has a design.' });
    expect(pack.aiNote).toBeUndefined();
    expect(pack.topMatches[0]!.item.title).toBe(ownOrder[2]);
    expect(lastRecall()).toMatchObject({ aiUsed: true, metadata: { enriched: true } });
  });

  it.each<[string, Parameters<typeof useModel>[0], RegExp, boolean]>([
    ['both', { scores: fail, summary: fail }, /re-rank.*summar.*own order/, false],
    ['the order', { scores: fail, summary: () => 'A summary.' }, /^AI could not re-rank.*own order/, true],
    ['the order, with a reply that is no list', { scores: () => 'Sure! Here are', summary: () => 'A summary.' }, /re-rank/, true],
    ['the order, with a list without scores', { scores: () => '[{"idx": 0}]', summary: () => 'A summary.' }, /re-rank/, true],
    ['the summary', { scores: SCORES, summary: fail }, /^AI could not summarize/, true],
  ])('says so in one line when AI fails at %s', async (_, replies, note, isUsed) => {
    const ownOrder = await titles();
    useModel(replies);

    const pack = await recall();

    expect(pack.aiNote).toMatch(note);
    expect(pack.aiNote).not.toContain('\n');
    if (replies.scores !== SCORES) expect(pack.topMatches.map(({ item }) => item.title)).toEqual(ownOrder);
    expect(lastRecall()).toMatchObject({ aiUsed: isUsed, metadata: { enriched: isUsed } });
    expect(lastRecall().metadata!.aiErrors).toHaveLength(isUsed ? 1 : 2);
  });

  it('gives each reason once, and keeps a long one short', async () => {
    useModel({ scores: fail, summary: fail });
    expect((await recall()).aiNote!.split('API error (401): no credits left')).toHaveLength(2);

    const page: Reply = () => { throw new Error(`Bad gateway\n<html>\n${'x'.repeat(5000)}`); };
    useModel({ scores: page, summary: () => 'A summary.' });
    const { aiNote } = await recall();
    expect(aiNote).toContain('Bad gateway <html>');
    expect(aiNote).not.toContain('\n');
    expect(aiNote!.length).toBeLessThan(450);
  });

  it('drops a summary that was cut off, and says so', async () => {
    useModel({ scores: SCORES, summary: () => 'The checkout has' }, 'length');
    const pack = await recall();
    expect(pack.contextSummary).toBeUndefined();
    expect(pack.aiNote).toMatch(/summarize/);
  });

  it('is fine with a model that finds nothing to summarize', async () => {
    useModel({ scores: SCORES, summary: () => 'NONE' });
    const pack = await recall();
    expect(pack.contextSummary).toBeUndefined();
    expect(pack.aiNote).toBeUndefined();
  });

  it('reads a list in a code block, which many models send', async () => {
    const ownOrder = await titles();
    useModel({ scores: (params) => `\`\`\`json\n${SCORES(params)}\n\`\`\``, summary: () => 'NONE' });
    const pack = await recall();
    expect(pack.aiNote).toBeUndefined();
    expect(pack.topMatches[0]!.item.title).toBe(ownOrder[2]);
  });
});

describe('saving', () => {
  it('logs that AI could not suggest tags, and the save stands', async () => {
    useModel({ tags: fail });
    const { itemUid } = save('Checkout budget');
    await vi.waitFor(() => expect(vault.getRecentLogs(1, { actionType: 'enrich' })).toMatchObject([{
      targetItemId: itemUid, project: 'Shop', status: 'error', aiUsed: false,
      message: expect.stringContaining('tags'), metadata: { error: expect.stringContaining('401') },
    }]));
    expect(vault.getMemoryDetail(itemUid)).toMatchObject({ title: 'Checkout budget', tags: [] });
  });

  it('asks the model only for what it uses', async () => {
    const asked = useModel({ tags: () => '["money"]' });
    const { itemUid } = save('Checkout budget');
    await vi.waitFor(() => expect(vault.getMemoryDetail(itemUid)!.tags).toEqual(['money']));
    expect(asked).toEqual(['tags']);
  });
});
