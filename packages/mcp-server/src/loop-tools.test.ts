// ============================================================================
// Vault — Loop Tools Tests
// Opening a loop on purpose, seeing it everywhere, and closing it. Runs the real server, as a client would.
// ============================================================================

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startShopServer, type ShopServer } from './test-support/shop.js';

let server: ShopServer;

beforeEach(async () => {
  server = await startShopServer();
}, 30_000);

afterEach(() => server.stop());

const LONG_AGO = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
const age = (itemUid: string) => server.sql('UPDATE memory_items SET created_at = ?, updated_at = ? WHERE item_uid = ?', LONG_AGO, LONG_AGO, itemUid);

describe('opening a loop', () => {
  it('happens only on purpose', async () => {
    expect(await server.save('Idea', { next_steps: ['Maybe a dark mode'] })).toMatchObject({ open_loop: false });
    expect(await server.save('Bug found', { routine_type: 'debugging' })).toMatchObject({ open_loop: false });
    expect((await server.call('vault_count_open_loops')).total).toBe(0);

    const saved = await server.save('Login fix', { next_steps: ['Ship it'], open_loop: true });
    expect(saved).toMatchObject({ open_loop: true });
    expect((await server.call('vault_list_open_loops')).items.map((loop: any) => loop.item_uid)).toEqual([saved.item_uid]);
  });

  it('needs a next step', async () => {
    const refusal = await server.refusal('vault_save_memory', {
      title: 'Login fix', project: 'Shop', memory_type: 'session', subject: 'Login', summary: 'Login.', open_loop: true,
    });
    expect(refusal).toContain('open_loop: an open loop needs a next step');
  });

  it('can be done later, and undone', async () => {
    const { item_uid } = await server.save('Idea', { next_steps: ['Add a dark mode'] });
    expect(await server.call('vault_update_memory', { item_uid, open_loop: true })).toMatchObject({ open_loop: true });
    expect((await server.call('vault_count_open_loops')).total).toBe(1);
    expect(await server.call('vault_update_memory', { item_uid, open_loop: false })).toMatchObject({ open_loop: false });
    expect((await server.call('vault_count_open_loops')).total).toBe(0);
  });
});

describe('open loops', () => {
  it('are in recall, list and count', async () => {
    const { item_uid } = await server.openLoop('Login fix', 'Ship the login fix');

    const list = await server.call('vault_list_open_loops', { project: 'shop' });
    expect(list).toMatchObject({ total: 1, snoozed: 0, quiet: 0 });
    expect(list.items).toEqual([{ item_uid, title: 'Login fix', next_steps: ['Ship the login fix'], created_at: expect.any(String) }]);

    expect(await server.call('vault_count_open_loops', { by_project: true })).toMatchObject({
      total: 1, snoozed: 0, quiet: 0, by_project: { Shop: 1 },
    });

    const recall = await server.call('vault_recall_context', { project: 'Shop' });
    expect(recall).toMatchObject({ open_loops_total: 1, open_loops_note: 'All open loops (1).', open_loops: [{ item_uid }] });
  });

  it('are listed 20 at a time, in short, and the list says that there are more', async () => {
    const steps = ['word '.repeat(90).trim(), 'Second', 'Third', 'Fourth', 'Fifth'];
    for (let index = 0; index < 21; index += 1) await server.save(`Fix ${index}`, { next_steps: steps, open_loop: true });
    const list = await server.call('vault_list_open_loops', { project: 'Shop' });
    expect(list).toMatchObject({ total: 21, has_more: true });
    expect(list.items).toHaveLength(20);
    const [loop] = list.items;
    expect(loop.next_steps).toEqual([expect.stringMatching(/^word .* … \[\d+ more characters\]$/), 'Second', 'Third', '… [2 more steps]']);
    for (const field of ['project', 'tags', 'snoozed_until', 'maybe_finished_by', 'last_accessed_at']) expect(loop).not.toHaveProperty(field);
  }, 30_000);

  it('leave the list when nobody touches them for a month, and can still be found', async () => {
    const { item_uid } = await server.openLoop('Login fix');
    age(item_uid);

    expect(await server.call('vault_list_open_loops')).toMatchObject({ total: 0, quiet: 1, items: [] });
    expect(await server.call('vault_count_open_loops')).toMatchObject({ total: 0, quiet: 1 });
    const recall = await server.call('vault_recall_context', { project: 'Shop' });
    expect(recall).toMatchObject({ open_loops: [], open_loops_total: 0, quiet_loops: 1 });
    expect(recall.open_loops_note).toBe('No open loops. 1 more untouched for 30 days: vault_list_open_loops with include_quiet shows them.');
    expect((await server.call('vault_list_open_loops', { include_quiet: true })).items).toMatchObject([{ item_uid }]);
  });

  it('say when a later memory may have finished them, and can be listed by that', async () => {
    const { item_uid } = await server.openLoop('Login fix');
    await server.openLoop('Refunds');
    const finisher = await server.save('Shipped', { related_item_ids: [item_uid] });

    const { items } = await server.call('vault_list_open_loops', { maybe_finished: true });
    expect(items).toMatchObject([{ item_uid, maybe_finished_by: { item_uid: finisher.item_uid, title: 'Shipped' } }]);
    expect((await server.call('vault_list_open_loops')).total).toBe(2);
    expect((await server.call('vault_count_open_loops', { maybe_finished: true })).total).toBe(1);
  });
});

describe('closing', () => {
  it('is suggested when a memory links to a loop, and nothing closes by itself', async () => {
    const { item_uid } = await server.openLoop('Login fix');
    const saved = await server.save('Shipped', { related_item_ids: [item_uid] });

    expect(saved.may_close).toEqual([{ item_uid, title: 'Login fix', created_at: expect.any(String) }]);
    expect(saved.may_close_note).toContain('vault_resolve_loop');
    expect(saved.may_close_note).toContain('user');
    expect((await server.call('vault_count_open_loops')).total).toBe(1);
    expect(await server.save('Opening hours')).not.toHaveProperty('may_close');
  });

  it('works alone and in a batch, and says what it could not close', async () => {
    const [alone, first] = [await server.openLoop('Login fix'), await server.openLoop('Refunds')];
    const idea = await server.save('Idea', { next_steps: ['Dark mode'] });

    expect(await server.call('vault_resolve_loop', { item_uid: alone.item_uid, outcome: 'fixed', resolution_note: 'Live.' }))
      .toMatchObject({ success: true, status: 'resolved', outcome: 'fixed' });
    const batch = await server.call('vault_resolve_loop_batch', {
      items: [{ item_uid: first.item_uid, outcome: 'obsolete' }, { item_uid: idea.item_uid, outcome: 'fixed' }],
    });
    expect(batch).toMatchObject({ resolved: [first.item_uid], failed: [{ item_uid: idea.item_uid, reason: 'not_open_loop' }] });
    expect((await server.call('vault_count_open_loops')).total).toBe(0);
  });
});

it('says where a dedicated loop of v0.7 is now', async () => {
  const { item_uid } = await server.openLoop('Move the shop');
  server.sql("UPDATE memory_items SET item_uid = 'vm_was_dedicated' WHERE item_uid = ?", item_uid);
  for (const [tool, args] of [['vault_get_memory_detail', {}], ['vault_resolve_loop', { outcome: 'fixed' }]] as const) {
    expect(await server.refusal(tool, { item_uid: 'vl_was_dedicated', ...args }), tool).toContain('It is a normal memory now: vm_was_dedicated');
  }
  expect(await server.refusal('vault_get_memory_detail', { item_uid: 'vl_other' })).toContain('not found: vl_other');
});

describe('snoozing', () => {
  it('hides a loop until its date, says so, and can be ended', async () => {
    const { item_uid } = await server.openLoop('Login fix');
    const snoozed = await server.call('vault_update_memory', { item_uid, snoozed_until: '2090-01-01T12:00:00+05:00' });
    expect(snoozed.snoozed_until).toBe('2090-01-01T07:00:00.000Z');

    expect(await server.call('vault_list_open_loops')).toMatchObject({ total: 0, snoozed: 1, items: [] });
    expect(await server.call('vault_count_open_loops')).toMatchObject({ total: 0, snoozed: 1 });
    expect(await server.call('vault_recall_context', { project: 'Shop' }))
      .toMatchObject({ open_loops: [], open_loops_total: 0, snoozed_loops: 1 });
    expect((await server.call('vault_list_open_loops', { include_snoozed: true })).items[0])
      .toMatchObject({ item_uid, snoozed_until: '2090-01-01T07:00:00.000Z' });

    expect((await server.call('vault_update_memory', { item_uid, snoozed_until: null })).snoozed_until).toBeNull();
    expect((await server.call('vault_count_open_loops')).total).toBe(1);
  });

  it.each(['2020-01-01', 'next week', ''])('refuses "%s"', async (snoozed_until) => {
    const { item_uid } = await server.openLoop('Login fix');
    expect(await server.refusal('vault_update_memory', { item_uid, snoozed_until })).toContain(`snoozed_until: "${snoozed_until}"`);
  });
});
