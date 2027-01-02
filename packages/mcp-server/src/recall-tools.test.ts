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
/** Long enough that a passage is only a part of the text. */
const FILLER = Array.from({ length: 40 }, (_, index) => `Line ${index} is about something else.`).join('\n');
const titles = (matches: Array<{ title: string }>) => matches.map(({ title }) => title);

describe('a recall', () => {
  it('says how well the best result fits, and what it matched', async () => {
    expect(await recall({ query_text: 'where do product photos live' })).toMatchObject({
      match: 'strong',
      top_matches: [{
        title: 'Photo storage', score: 100, matched_words: ['product', 'photos', 'live'], summary: 'Product photos live in a bucket.',
      }],
    });
  });

  it.each([['vault_recall_context', recall], ['vault_recall_with_graph_context', recallWithGraph]])(
    'sends what only the full text says, and where to look next: %s', async (_, ask) => {
      await server.save('Session fix', {
        content: `${FILLER}\nThe clock may differ by 90 seconds.\n${FILLER}`, related_files: ['src/auth.ts'], next_steps: ['Test it on Safari'],
      });
      const [answer] = (await ask({ query_text: 'how much may the clock differ' })).top_matches;
      expect(answer).toMatchObject({
        title: 'Session fix', summary: 'Session fix summary', related_files: ['src/auth.ts'], next_steps: ['Test it on Safari'],
        full_text_chars: 2 * FILLER.length + 37,
      });
      expect(answer.passage).toMatch(/^… .*The clock may differ by 90 seconds\..* …$/s);
    });

  it('sends the best answer in full, excerpts of the next two, and one line for each of the others', async () => {
    for (let index = 0; index < 6; index += 1) await server.save(`Zebra ${index}`, { summary: `The zebra number ${index}.` });
    const { top_matches: matches } = await recall({ query_text: 'zebra' });
    expect(matches.map((match: object) => ['summary', 'excerpt'].filter((field) => field in match)))
      .toEqual([['summary'], ['excerpt'], ['excerpt'], [], [], []]);
    expect(Object.keys(matches[5])).toEqual(['item_uid', 'title', 'memory_type', 'created_at', 'score']);
  });

  it('leaves out what has next to nothing of the question, and says how many', async () => {
    for (let index = 0; index < 6; index += 1) await server.save(`Zebra ${index}`);
    const weak = await recall({ query_text: 'zebra enclosure feeding schedule weekends holidays visitors tickets' });
    expect(weak).toMatchObject({ match: 'weak', left_out: 3 });
    expect(weak.top_matches).toHaveLength(3);
    expect(await recall({ query_text: 'zebra' })).not.toHaveProperty('left_out');
  });

  it('sends every memory in full that the question names by its ID', async () => {
    const named = [await server.save('Zebra'), await server.save('Horse')].map(({ item_uid }) => item_uid);
    const { top_matches: matches } = await recall({ query_text: `compare ${named.join(' with ')}` });
    expect(matches).toMatchObject([{ item_uid: named[0], summary: 'Zebra summary' }, { item_uid: named[1], summary: 'Horse summary' }]);
  });

  it('shows the words it found in an excerpt, however late they come', async () => {
    await server.save('Zebra'); // The best result.
    await server.save('Receipts', { content: `${FILLER}\n${'Long before. '.repeat(20)}And then the zebra.\n${FILLER}` });
    const [, other] = (await recall({ query_text: 'zebra' })).top_matches;
    expect(other.excerpt).toContain('And then the zebra.');
  });

  it('says how much is missing where it shortens a text', async () => {
    await server.save('Zebra', { summary: 'word '.repeat(600).trim() });
    const [answer] = (await recall({ query_text: 'zebra' })).top_matches;
    const [, shown, left] = answer.summary.match(/^(.*) … \[(\d+) more characters\]$/s);
    expect(shown.length).toBeLessThanOrEqual(1500);
    expect(shown.length + Number(left)).toBe(2999);
  });

  it('names what is not ordinary, and leaves out what is', async () => {
    await server.save('Zebra', { priority: 'high', status: 'resolved' });
    expect((await recall({ query_text: 'zebra' })).top_matches[0]).toMatchObject({ priority: 'high', status: 'resolved' });
    const [ordinary] = (await recall({ query_text: 'photos' })).top_matches;
    for (const field of ['priority', 'status', 'promoted', 'project']) expect(ordinary).not.toHaveProperty(field);
  });

  it('names the project of a result from another one', async () => {
    await server.call('vault_create_project', { name: 'Blog', project_type: 'work_project', description: 'Blog.', canonical_root: server.home });
    const reply = await server.call('vault_recall_context', { project: 'Blog', query_text: 'product photos' });
    expect(reply.cross_project_matches).toMatchObject([{ title: 'Photo storage', project: 'Shop', summary: 'Product photos live in a bucket.' }]);
  });

  it.each([['vault_recall_context', recall], ['vault_recall_with_graph_context', recallWithGraph]])(
    'keeps weak results and adds a note: %s', async (_, ask) => {
      const weak = await ask({ query_text: 'how do we handle refunds for broken photos' });
      expect(weak).toMatchObject({
        match: 'weak', top_matches: [{ title: 'Photo storage', matched_words: ['photos'], excerpt: 'Product photos live in a bucket.' }],
      });
      // A summary would look like the answer.
      expect(weak.top_matches[0]).not.toHaveProperty('summary');
      expect(weak.match_note).toContain('In no memory here: handle, refunds, broken.');

      const none = await ask({ query_text: 'refunds' });
      expect(none).toMatchObject({ match: 'none', top_matches: [] });
      expect(none.match_note).toContain('treat it as not saved');
    });

  it('has neither label nor note without a question, or a note when the match is strong', async () => {
    await server.save('Long story', { summary: 'word '.repeat(200).trim() });
    const start = await recall({});
    expect(titles(start.top_matches)).toContain('Long story');
    for (const { summary } of start.top_matches) expect(summary.length).toBeLessThan(300);
    expect(JSON.stringify(start)).toMatch(/ … \[\d+ more characters\]/);
    expect(start).not.toHaveProperty('match');
    expect(start).not.toHaveProperty('match_note');
    expect(start.top_matches).toHaveLength(3);
    expect(start.top_matches[0]).not.toHaveProperty('matched_words');
    expect(await recall({ query_text: 'photos' })).not.toHaveProperty('match_note');
  });

  it('sends every memory once, and says what a linked one is related to', async () => {
    const paper = await server.save('Paper sizes', { summary: 'A6 or A7.' });
    await server.save('Label printer', { memory_type: 'plan', related_item_ids: [paper.item_uid] });

    for (const reply of [await recall({ query_text: 'label printer' }), await recallWithGraph({ query_text: 'label printer' })]) {
      expect(reply.top_matches).toMatchObject([
        { title: 'Label printer', memory_type: 'plan' },
        { title: 'Paper sizes', reason: 'related to Label printer' },
      ]);
      expect(JSON.stringify(reply).split(paper.item_uid)).toHaveLength(2);
    }
  });

  it('names the open loops at the start of a session, and only counts them next to an answer', async () => {
    const { item_uid } = await server.save('Login fix', { next_steps: ['Ship it'] });
    expect(await recall({})).toMatchObject({ open_loops_total: 1, open_loops: [{ item_uid, title: 'Login fix', next_steps: ['Ship it'] }] });
    const answer = await recall({ query_text: 'photos' });
    expect(answer).toMatchObject({ open_loops_total: 1 });
    expect(answer).not.toHaveProperty('open_loops');
    expect(answer.open_loops_note).toContain('vault_list_open_loops');
  });

  it('stays small, however much there is', async () => {
    for (let index = 0; index < 15; index += 1) {
      await server.save(`Zebra ${index}`, { summary: `Zebra ${'and more '.repeat(80)}`, content: FILLER, next_steps: ['Feed the zebra'], tags: ['a', 'b', 'c'] });
    }
    expect(JSON.stringify(await recall({ query_text: 'zebra' })).length).toBeLessThan(5_000);
    expect(JSON.stringify(await recall({})).length).toBeLessThan(8_000);
    expect(JSON.stringify(await recall({ query_text: 'zebra unknown words everywhere today' })).length).toBeLessThan(4_000);
  }, 30_000);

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
      .toMatchObject([{ item_uid: saved.item_uid, replaces: [reference()] }]);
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
