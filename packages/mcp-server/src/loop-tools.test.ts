// ============================================================================
// Vault — Loop Tools Tests
// One list for both kinds of loops, and closing and snoozing that work. Runs the real server, as a client would.
// ============================================================================

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startShopServer, type ShopServer } from './test-support/shop.js';

let server: ShopServer;

beforeEach(async () => {
  server = await startShopServer();
}, 30_000);

afterEach(() => server.stop());

describe('open loops', () => {
  it('shows both kinds in recall, list and count, and says how to close each', async () => {
    const memory = await server.save('Login fix', { next_steps: ['Ship the login fix'] });
    await server.save('Flaky test', { routine_type: 'debugging' });
    const dedicated = await server.createDedicatedLoop();

    const list = await server.call('vault_list_open_loops', { project: 'shop' });
    expect(list).toMatchObject({ source: 'open_loops', total: 3, snoozed: 0 });
    const byId = Object.fromEntries(list.items.map((loop: any) => [loop.item_uid, loop]));
    expect(byId[memory.item_uid]).toMatchObject({
      kind: 'memory', reason: 'next_steps', next_steps: ['Ship the login fix'], close_with: 'vault_resolve_loop',
    });
    expect(byId[dedicated.loopUid]).toMatchObject({
      kind: 'dedicated', state: 'open', version: 1, next_steps: ['Ask for the keys'], close_with: 'vault_resolve_open_loop',
    });
    expect(list.items.map((loop: any) => loop.reason)).toContain('debugging');

    expect(await server.call('vault_count_open_loops', { by_project: true })).toMatchObject({
      total: 3, snoozed: 0, by_kind: { memory: 2, dedicated: 1 }, by_project: { Shop: 3 },
    });

    const recall = await server.call('vault_recall_context', { project: 'Shop' });
    expect(recall).toMatchObject({ open_loops_total: 3, snoozed_loops: 0 });
    expect(recall.open_loops.map((loop: any) => loop.item_uid)).toContain(dedicated.loopUid);
    expect(recall.open_loops.find((loop: any) => loop.item_uid === dedicated.loopUid)).toMatchObject({
      kind: 'dedicated', close_with: 'vault_resolve_open_loop',
    });
    expect(recall.open_loops_note).toBe('All open loops (3).');
  });

  it('lists 20 at a time, in short, and says that there are more', async () => {
    const steps = ['word '.repeat(90).trim(), 'Second', 'Third', 'Fourth', 'Fifth'];
    for (let index = 0; index < 21; index += 1) await server.save(`Fix ${index}`, { next_steps: steps });
    const list = await server.call('vault_list_open_loops', { project: 'Shop' });
    expect(list).toMatchObject({ total: 21, has_more: true });
    expect(list.items).toHaveLength(20);
    const [loop] = list.items;
    expect(loop.next_steps).toEqual([expect.stringMatching(/^word .* … \[\d+ more characters\]$/), 'Second', 'Third', '… [2 more steps]']);
    for (const field of ['project', 'tags', 'snoozed_until', 'last_accessed_at']) expect(loop).not.toHaveProperty(field);
  }, 30_000);

  it('refuses to close a dedicated loop like a memory, with steps that work', async () => {
    const { loopUid } = await server.createDedicatedLoop();
    const refusal = await server.refusal('vault_resolve_loop', { item_uid: loopUid, outcome: 'fixed' });
    expect(refusal).toContain('is a dedicated loop');
    expect(refusal).toContain('state open, version 1');
    expect(refusal).toContain('vault_add_loop_evidence');
    expect(refusal).toContain('vault_resolve_open_loop');

    const added = await server.call('vault_add_loop_evidence', {
      loop_uid: loopUid,
      evidence: [{ kind: 'test', reference: 'order 42', description: 'Paid test order.' }],
      current_evidence_summary: 'Paid.',
      expected_version: 1,
      transition_to_verification: true,
      idempotency_key: 'evidence',
    });
    const version = added.version ?? added.loop?.version ?? added.item?.version;
    await server.call('vault_resolve_open_loop', {
      loop_uid: loopUid, outcome: 'fixed', resolution_note: 'Live.', expected_version: version, idempotency_key: 'close',
    });
    expect((await server.call('vault_count_open_loops', {})).total).toBe(0);
  });

  it('reports a dedicated loop inside a batch the same way, and closes the rest', async () => {
    const { loopUid } = await server.createDedicatedLoop();
    const { item_uid } = await server.save('Login fix', { next_steps: ['Ship it'] });
    const result = await server.call('vault_resolve_loop_batch', {
      items: [{ item_uid: loopUid, outcome: 'obsolete' }, { item_uid, outcome: 'fixed' }],
    });
    expect(result.resolved).toEqual([item_uid]);
    expect(result.failed[0]).toMatchObject({ item_uid: loopUid, reason: 'dedicated_loop' });
    expect(result.failed[0].steps[0]).toContain('vault_add_loop_evidence');
  });

  it('points other memory tools at the dedicated ones, too', async () => {
    const { loopUid } = await server.createDedicatedLoop();
    expect(await server.refusal('vault_get_memory_detail', { item_uid: loopUid })).toContain('vault_get_open_loop');
    expect(await server.refusal('vault_update_memory', { item_uid: loopUid, snoozed_until: '2090-01-01' }))
      .toContain('vault_request_loop_snooze');
  });
});

describe('snoozing', () => {
  it('hides a loop until its date, says so, and can be ended', async () => {
    const { item_uid } = await server.save('Login fix', { next_steps: ['Ship it'] });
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
    const { item_uid } = await server.save('Login fix', { next_steps: ['Ship it'] });
    expect(await server.refusal('vault_update_memory', { item_uid, snoozed_until })).toContain(`snoozed_until: "${snoozed_until}"`);
  });

  it('reads the date for a dedicated loop the same way', async () => {
    const { loopUid } = await server.createDedicatedLoop();
    const request = (snoozed_until: string, idempotency_key: string) => ({
      loop_uid: loopUid, reason: 'Waiting.', snoozed_until, expected_version: 1, idempotency_key,
    });

    // Late in the day in +14:00 is still the day before in UTC, and long past.
    const overForHours = new Date(Date.now() - 3_600_000 + 14 * 3_600_000).toISOString().replace('Z', '+14:00');
    expect(await server.refusal('vault_request_loop_snooze', request('next week', 'words'))).toContain('"next week"');
    for (const past of ['2020-01-01', overForHours]) {
      expect(await server.refusal('vault_request_loop_snooze', request(past, past))).toContain('in the future');
    }

    server.answer('Yes, snooze it');
    const { loop } = await server.call('vault_request_loop_snooze', request('2090-01-01T12:00:00+05:00', 'later'));
    expect(loop.snoozedUntil).toBe('2090-01-01T07:00:00.000Z');
  });
});
