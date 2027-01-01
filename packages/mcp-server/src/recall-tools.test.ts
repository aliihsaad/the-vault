// ============================================================================
// Vault — Recall Tools Tests
// What an agent gets back: how well the best result fits, which memory counts
// now, and every memory only once. Runs the real server, as a client would.
// ============================================================================

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startShopServer, type ShopServer } from './test-support/shop.js';

let server: ShopServer;

beforeEach(async () => {
  server = await startShopServer();
  await server.save('Photo storage', { summary: 'Product photos live in a bucket.', memory_type: 'decision' });
  await server.save('Invoice layout', { summary: 'Invoices print on one page.' });
}, 30_000);

afterEach(() => server.stop());

const recall = (args: Record<string, unknown>) => server.call('vault_recall_context', { project: 'Shop', ...args });
const recallWithGraph = async (args: Record<string, unknown>) =>
  (await server.call('vault_recall_with_graph_context', { project: 'Shop', ...args })).recall;
const titles = (matches: Array<{ title: string }>) => matches.map(({ title }) => title);

describe('a recall', () => {
  it('says how well the best result fits, and what it matched', async () => {
    expect(await recall({ query_text: 'where do product photos live' })).toMatchObject({
      match: 'strong',
      top_score: 100,
      top_matches: [{ title: 'Photo storage', score: 100, matched_words: ['product', 'photos', 'live'] }],
    });
  });

  it.each([['vault_recall_context', recall], ['vault_recall_with_graph_context', recallWithGraph]])(
    'keeps weak results and adds a note: %s', async (_, ask) => {
      const weak = await ask({ query_text: 'how do we handle refunds for broken photos' });
      expect(weak).toMatchObject({ match: 'weak', top_matches: [{ title: 'Photo storage', matched_words: ['photos'] }] });
      expect(weak.match_note).toContain('In no memory here: handle, refunds, broken.');

      const none = await ask({ query_text: 'refunds' });
      expect(none).toMatchObject({ match: 'none', top_matches: [] });
      expect(none.match_note).toContain('treat it as not saved');
    });

  it('has neither label nor note without a question, or a note when the match is strong', async () => {
    const start = await recall({});
    expect(start).not.toHaveProperty('match');
    expect(start).not.toHaveProperty('match_note');
    expect(start.top_matches).toHaveLength(2);
    expect(start.top_matches[0]).not.toHaveProperty('matched_words');
    expect(await recall({ query_text: 'photos' })).not.toHaveProperty('match_note');
  });

  it('sends every memory once. The groups name them by ID', async () => {
    const paper = await server.save('Paper sizes', { summary: 'A6 or A7.' });
    const { item_uid } = await server.save('Label printer', { memory_type: 'plan', related_item_ids: [paper.item_uid] });

    const reply = await recall({ query_text: 'label printer' });

    expect(titles(reply.top_matches)).toEqual(['Label printer', 'Paper sizes']);
    expect(reply).toMatchObject({
      plans: [item_uid], summaries: [paper.item_uid], related: [paper.item_uid], decisions: [], other: [],
    });
    expect(JSON.stringify(reply).split('A6 or A7.')).toHaveLength(2);
    expect((await recallWithGraph({ query_text: 'label printer' })).plans).toEqual([item_uid]);
  });

  it('finds words an agent adds', async () => {
    expect((await recall({ query_text: 'pictures of goods' })).match).toBe('none');
    expect((await recall({ query_text: 'pictures of goods', keywords: ['photos', 'product', 'bucket'] })).match).toBe('strong');
  });
});

describe('a memory that replaces another', () => {
  let old: string;
  const useMysql = { memory_type: 'decision', subject: 'database choice', summary: 'MySQL, because the host has it.' };
  const usePostgres = { memory_type: 'decision', subject: 'database choice', summary: 'For its JSON support.' };
  const reference = () => ({ item_uid: old, title: 'Use MySQL', created_at: expect.any(String) });

  beforeEach(async () => {
    old = (await server.save('Use MySQL', useMysql)).item_uid;
  });

  it('is noticed when it is saved, and recorded when the agent says so', async () => {
    const saved = await server.save('Use Postgres', usePostgres);
    expect(saved.may_replace).toEqual([reference()]);
    expect(saved.may_replace_note).toContain('supersedes');

    await server.call('vault_update_memory', { item_uid: saved.item_uid, supersedes: [old] });
    expect((await recall({ query_text: 'why MySQL on this host' })).top_matches)
      .toMatchObject([{ title: 'Use Postgres', replaces: [reference()] }]);
    expect((await recallWithGraph({ query_text: 'why MySQL on this host' })).top_matches)
      .toMatchObject([{ uid: saved.item_uid, replaces: [reference()] }]);
  });

  it('is noticed for every kind of memory when it says nearly the same', async () => {
    const text = { memory_type: 'session', subject: 'Checkout', summary: 'Customers were charged twice, because Stripe repeats an event when we answer late.' };
    const { item_uid } = await server.save('Charged twice', text);
    const again = await server.save('Double charges', { ...text, memory_type: 'summary', summary: 'Stripe repeats its event when our answer is late, so customers were charged twice.' });
    expect(again.may_replace).toMatchObject([{ item_uid }]);
    expect(again.may_replace_note).toMatch(/same|similar/);
  });

  it('can say so at once, and then nothing is suggested', async () => {
    const saved = await server.save('Use Postgres', { ...usePostgres, supersedes: [old] });
    expect(saved).not.toHaveProperty('may_replace');
    const current = { item_uid: saved.item_uid, title: 'Use Postgres', created_at: expect.any(String) };

    const { items } = await server.call('vault_find_memory', { project: 'Shop', subject: 'database choice' });
    expect(items).toEqual([
      expect.not.objectContaining({ replaced_by: expect.anything() }),
      expect.objectContaining({ title: 'Use MySQL', replaced_by: current }),
    ]);
    expect(await server.call('vault_get_memory_detail', { item_uid: old })).toMatchObject({
      status: 'active', replacedBy: { itemUid: saved.item_uid, title: 'Use Postgres' },
    });
  });

  it('can be undone', async () => {
    const { item_uid } = await server.save('Use Postgres', { ...usePostgres, supersedes: [old] });
    await server.call('vault_update_memory', { item_uid, supersedes: [] });
    expect(titles((await recall({ query_text: 'why MySQL on this host' })).top_matches)).toEqual(['Use MySQL']);
  });

  it('takes its place in the briefing, which says how many it left out', async () => {
    const { item_uid } = await server.save('Use Postgres', { ...usePostgres, supersedes: [old] });
    for (const uid of [old, item_uid]) await server.call('vault_promote_memory', { item_uid: uid });
    const briefing = await server.call('vault_get_project_briefing', { project: 'Shop' });
    expect(titles(briefing.promoted_decisions)).toEqual(['Use Postgres']);
    expect(briefing).toMatchObject({ replaced_left_out: 1, totals: { promoted_decisions: 1 } });
  });

  it('is refused when it makes no sense, and nothing is saved', async () => {
    expect(await server.refusal('vault_save_memory', {
      title: 'Use Postgres', project: 'Shop', ...usePostgres, supersedes: ['vm_missing'],
    })).toContain('vm_missing');
    expect((await server.call('vault_find_memory', { project: 'Shop', subject: 'database choice' })).count).toBe(1);
  });
});

it('finds a tag as a whole word', async () => {
  await server.save('Login', { tags: ['auth'] });
  await server.save('Blog', { tags: ['author'] });
  expect(titles((await server.call('vault_find_memory', { project: 'Shop', tags: ['Auth'] })).items)).toEqual(['Login']);
});
