// ============================================================================
// Vault — Recall Answer Tests
// The memory that answers a question comes first, Vault says how well it fits,
// and what was replaced never comes before what counts now.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import { setEnrichmentClient } from './enrichment.service.js';
import type { CompletionParams, EnrichmentClient } from './openrouter-client.js';
import type { MemoryPack, RecallMatch, RecallQuery, SaveMemoryInput } from '../types/index.js';

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-answer-')).replace(/\\/g, '/');
  vault = new Vault(root);
  vault.initialize();
  for (const name of ['Shop', 'Blog']) {
    vault.createProject({ name, projectType: 'work_project', description: name, canonicalRoot: `${root}/${name}` });
  }
  for (const [title, summary] of [
    ['Invoice layout', 'Invoices use the new letterhead and print on one page.'],
    ['Photo storage', 'Product photos live in a bucket and are resized on upload.'],
    ['Opening hours', 'The footer reads the opening hours from the calendar.'],
  ]) save(title!, { summary });
});

afterEach(async () => {
  setEnrichmentClient(null);
  await new Promise((resolve) => setTimeout(resolve, 20));
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const save = (title: string, changes: Partial<SaveMemoryInput> = {}): string => vault.saveMemory({
  title, project: 'Shop', memoryType: 'summary', subject: title, summary: `About ${title}.`, ...changes,
}).item.itemUid;
const ask = (query: string | RecallQuery): Promise<MemoryPack> =>
  vault.recallContext({ project: 'Shop', ...(typeof query === 'string' ? { queryText: query } : query) });
const titlesOf = (matches: RecallMatch[] | undefined) => (matches ?? []).map(({ item }) => item.title);
const first = async (query: string | RecallQuery) => titlesOf((await ask(query)).topMatches)[0];
const useOf = (itemUid: string) => vault.getMemoryDetail(itemUid, { countUse: false })!.useCount;
const promote = (...itemUids: string[]) => itemUids.forEach((itemUid) => vault.promoteMemory(itemUid));

describe('what comes first', () => {
  it('is what answers the question, not what is important anyway', async () => {
    promote(save('Checkout is the heart of the shop', { memoryType: 'decision', priority: 'canonical' }));
    save('Session token expiry fix', { summary: 'People were logged out because the token expired after an hour.' });
    expect(await first('why do people get logged out')).toBe('Session token expiry fix');
  });

  it.each<[string, Partial<SaveMemoryInput>]>([
    ['the full text', { content: 'We chose the Zebra printer because its driver works offline.' }],
    ['a next step', { nextSteps: ['Order the zebra printer'] }],
    ['a file name', { relatedFiles: ['src/printing/zebra-driver.ts'] }],
    ['a tag', { tags: ['zebra'] }],
  ])('can be something that is only in %s', async (_, changes) => {
    save('Receipts', { summary: 'How receipts get on paper.', ...changes });
    expect(await first('zebra')).toBe('Receipts');
  });

  it('looks for the other words an agent adds', async () => {
    save('Session token expiry fix', { summary: 'The cookie now lives for a week.' });
    expect((await ask('why do people get logged out')).match).toBe('none');
    expect(await first({ queryText: 'why do people get logged out', keywords: ['session', 'expired', 'token'] }))
      .toBe('Session token expiry fix');
  });

  it('leaves out what has none of the words', async () => {
    expect(titlesOf((await ask('resized photos')).topMatches)).toEqual(['Photo storage']);
  });

  it('is a memory that is named by its ID, also from another project', async () => {
    const named = save('Use Hugo', { project: 'Blog' });
    save('Hugo and the shop');
    const pack = await ask(`compare ${named} with the shop`);
    expect(titlesOf(pack.topMatches)).toEqual(['Use Hugo', 'Hugo and the shop']);
    expect(pack).toMatchObject({ match: 'strong', topScore: 100 });
    expect(pack.topMatches[0]!.reasons).toEqual(['exact memory UID match']);
  });

  it('keeps to the limit', async () => {
    for (let index = 0; index < 12; index += 1) save(`Zebra ${index}`);
    const pack = await ask({ queryText: 'zebra', limit: 4 });
    expect(pack.topMatches).toHaveLength(4);
    expect(pack.totalCandidates).toBe(12);
  });
});

describe('how well it fits', () => {
  it('is strong when the best result has enough of the question', async () => {
    const pack = await ask('where do product photos live');
    expect(pack).toMatchObject({ match: 'strong', matchNote: undefined });
    expect(pack.topMatches[0]).toMatchObject({
      score: 100, matchedWords: ['product', 'photos', 'live'], reasons: ['has all 3 words'], replaces: [],
    });
  });

  it('is weak when it has little of it. The results are still there, with a note', async () => {
    const pack = await ask('how do we handle refunds for broken photos');
    expect(pack.match).toBe('weak');
    expect(titlesOf(pack.topMatches)).toEqual(['Photo storage']);
    expect(pack.topMatches[0]!.score).toBeLessThan(40);
    expect(pack.topMatches[0]!.reasons).toEqual(['has 1 of 4 words']);
    expect(pack.matchNote).toBe('Nothing saved clearly answers this. The best result only has: photos. '
      + 'In no memory here: handle, refunds, broken. Try other words, or treat it as not saved.');
  });

  it('is none when no memory has any of the words', async () => {
    const pack = await ask('refunds for broken plates');
    expect(pack).toMatchObject({ match: 'none', topMatches: [], totalCandidates: 0, topScore: 0 });
    expect(pack.matchNote)
      .toBe('No memory here has any of these words: refunds, broken, plates. Try other words, or treat it as not saved.');
  });

  it('does not repeat a whole document in the note', async () => {
    const text = Array.from({ length: 400 }, (_, index) => `qz${index}`).join(' ');
    expect((await ask(text)).matchNote!.length).toBeLessThan(250);
  });

  it('is not said without a question', async () => {
    const pack = await vault.recallContext({ project: 'Shop' });
    expect(pack).toMatchObject({ match: undefined, matchNote: undefined, totalCandidates: 3 });
    expect(pack.topMatches).toHaveLength(3);
  });

  it('is not said about a question of common words, which gets what a session starts with', async () => {
    const pack = await ask('what was that about?');
    expect(pack.match).toBeUndefined();
    expect(pack.matchNote).toBe('There is no word in this question that Vault can search for. '
      + 'These are the memories for the start of a session.');
    expect(pack.topMatches).toHaveLength(3);
  });

  it('is in the activity log', async () => {
    await ask('refunds for broken photos');
    expect(vault.getRecentLogs(1, { actionType: 'recall' })[0]!.metadata).toMatchObject({ match: 'weak' });
  });
});

describe('a replaced memory', () => {
  let old: string;
  let current: string;

  beforeEach(() => {
    old = save('Use MySQL', { memoryType: 'decision', summary: 'MySQL, because the host has it.' });
    current = save('Use Postgres', { memoryType: 'decision', summary: 'For its JSON support.', supersedes: [old] });
    getRawDatabase()!.prepare("UPDATE memory_items SET created_at = '2026-03-01T10:00:00.000Z' WHERE item_uid = ?").run(old);
  });
  const named = { itemUid: '', title: 'Use MySQL', createdAt: '2026-03-01T10:00:00.000Z' };

  it('gives its place to the current one, which names it', async () => {
    const pack = await ask('why MySQL on this host');
    expect(titlesOf(pack.topMatches)).toEqual(['Use Postgres']);
    expect(pack.match).toBe('strong');
    expect(pack.topMatches[0]).toMatchObject({ matchedWords: ['mysql', 'host'], replaces: [{ ...named, itemUid: old }] });
  });

  it('is not at the start of a session, either', async () => {
    promote(old, current);
    const pack = await vault.recallContext({ project: 'Shop' });
    expect(titlesOf(pack.topMatches)).toEqual(['Use Postgres', expect.any(String), expect.any(String), expect.any(String)]);
    expect(pack.topMatches[0]!.replaces).toEqual([{ ...named, itemUid: old }]);
    expect([...pack.proactive, ...pack.decisions].map(({ title }) => title)).not.toContain('Use MySQL');
  });

  it('is not shown from another project, or next to what links to it', async () => {
    const elsewhere = await vault.recallContext({ project: 'Blog', queryText: 'why MySQL on this host' });
    expect(elsewhere.crossProject).toMatchObject([{ item: { title: 'Use Postgres' }, replaces: [{ itemUid: old }] }]);

    save('Zebra report', { relatedItemIds: [old] });
    expect((await ask('zebra')).related.map(({ title }) => title)).toEqual(['Use Postgres']);
  });

  it('is shown when it is asked for by its ID, with the current one', async () => {
    expect(titlesOf((await ask(`What did ${old} say?`)).topMatches)).toEqual(['Use MySQL', 'Use Postgres']);
  });

  it('comes back when the current one is archived', async () => {
    vault.archiveMemory(current);
    expect((await ask('why MySQL on this host')).topMatches).toMatchObject([{ item: { title: 'Use MySQL' }, replaces: [] }]);
  });

  it('keeps its open loop in the list', async () => {
    vault.updateMemory(old, { nextSteps: ['Buy a server'] });
    expect((await ask('postgres')).openLoops.map(({ itemUid }) => itemUid)).toEqual([old]);
  });
});

describe('what counts as used', () => {
  it('is the first result of a strong match, and nothing else', async () => {
    const [best, second] = [save('Zebra printer'), save('Printer paper', { summary: 'For the zebra, too.' })];
    const pack = await ask('zebra printer');
    expect(titlesOf(pack.topMatches)).toEqual(['Zebra printer', 'Printer paper']);
    expect([best, second].map(useOf)).toEqual([1, 0]);
  });

  it('is nothing after a weak match', async () => {
    const pack = await ask('how do we handle refunds for broken photos');
    expect(useOf(pack.topMatches[0]!.item.itemUid)).toBe(0);
  });
});

describe('linked memories', () => {
  it('come along with a clear match only', async () => {
    const linked = save('Paper sizes', { summary: 'A6 for labels.' });
    save('Zebra printer', { relatedItemIds: [linked] });
    const clear = await ask('zebra printer');
    expect(titlesOf(clear.topMatches)).toEqual(['Zebra printer', 'Paper sizes']);
    expect(clear.topMatches[1]).toMatchObject({ score: 0, matchedWords: [], reasons: ['related to Zebra printer'] });

    const weak = await ask('zebra enclosure feeding schedule weekends');
    expect(weak.match).toBe('weak');
    expect(titlesOf(weak.topMatches)).toEqual(['Zebra printer']);
  });
});

describe('other projects', () => {
  it('show at most their three best clear matches', async () => {
    for (let index = 0; index < 5; index += 1) save(`Zebra enclosure ${index}`, { project: 'Blog' });
    const pack = await ask('zebra enclosure');
    expect(pack.crossProject).toHaveLength(3);
    expect(pack.match).toBe('none');
    expect(pack.matchNote).toBe('No memory here has any of these words: zebra, enclosure. Another project has a clear match.');
  });

  it('show nothing that fits only a little', async () => {
    save('Zebra enclosure', { project: 'Blog' });
    expect((await ask('zebra printer driver for receipts')).crossProject).toEqual([]);
  });
});

describe('AI ranking', () => {
  /** Answers the question about the order. Returns what it was asked. */
  function useModel(reply: string): CompletionParams[] {
    const asked: CompletionParams[] = [];
    setEnrichmentClient({
      isAvailable: () => true,
      complete: async (params) => {
        const isOrder = params.systemPrompt.startsWith('Rate');
        if (isOrder) asked.push(params);
        return { text: isOrder ? reply : 'NONE', model: 'mock', finishReason: 'stop', usage: { promptTokens: 0, completionTokens: 0 } };
      },
    } as EnrichmentClient);
    return asked;
  }

  it('picks from the best 30, and the rest keeps its order', async () => {
    for (let index = 0; index < 40; index += 1) save(`Zebra ${index}`);
    const own = titlesOf((await ask({ queryText: 'zebra', limit: 50 })).topMatches);
    const asked = useModel('[{"idx": 29, "score": 90}, {"idx": 20, "score": 80}]');

    const pack = await ask({ queryText: 'zebra', limit: 5 });

    expect(asked[0]!.userPrompt.match(/"idx"/g)).toHaveLength(30);
    // After these five come the memories they link to.
    expect(titlesOf(pack.topMatches).slice(0, 5)).toEqual([own[29], own[20], ...own.slice(0, 3)]);
  });

  it('can not change how well something fits', async () => {
    for (const title of ['Photo sizes', 'Photo colours']) save(title);
    const query = 'how do we handle refunds for broken photos';
    const { match, matchNote, topMatches } = await ask(query);
    useModel('[{"idx": 2, "score": 100}]');

    const pack = await ask(query);

    expect(pack).toMatchObject({ match, matchNote });
    expect(titlesOf(pack.topMatches)[0]).toBe(titlesOf(topMatches)[2]);
    expect(pack.topMatches[0]!.score).toBe(topMatches[2]!.score);
    expect(topMatches.map(({ item }) => useOf(item.itemUid))).toEqual([0, 0, 0]);
  });

  it('leaves a memory first that was named by its ID', async () => {
    const named = save('Anything');
    for (const title of ['Photo sizes', 'Photo colours']) save(title);
    useModel('[{"idx": 2, "score": 100}]');
    expect(await first(`photos and ${named}`)).toBe('Anything');
  });

  it('may say that nothing helps', async () => {
    for (const title of ['Photo sizes', 'Photo colours']) save(title);
    const own = titlesOf((await ask('photos')).topMatches);
    useModel('[]');
    const pack = await ask('photos');
    expect(titlesOf(pack.topMatches)).toEqual(own);
    expect(pack.aiNote).toBeUndefined();
  });
});
