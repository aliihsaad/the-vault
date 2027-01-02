// ============================================================================
// Vault — Promotion Tools Tests
// Runs the real server over stdio, as a client would.
// ============================================================================

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startShopServer, type ShopServer } from './test-support/shop.js';
import { startVaultServer } from './test-support/vault-server.js';

describe('promotion through the MCP tools', () => {
  let server: ShopServer;
  const call = (name: string, args?: Record<string, unknown>) => server.call(name, args);

  beforeEach(async () => {
    server = await startShopServer();
  }, 30_000);

  afterEach(() => server.stop());

  async function saveLoop(extra: Record<string, unknown> = {}): Promise<string> {
    const saved = await call('vault_save_memory', {
      title: 'Login fix',
      project: 'Shop',
      memory_type: 'handoff',
      subject: 'login',
      summary: 'Finish the login fix.',
      next_steps: ['Deploy the fix'],
      open_loop: true,
      ...extra,
    });
    return saved.item_uid;
  }

  async function openLoopUids(): Promise<string[]> {
    return (await call('vault_list_open_loops', { project: 'Shop' })).items.map((item: any) => item.item_uid);
  }

  it('promotes, shows the loop as still open, and undoes it', async () => {
    const uid = await saveLoop();

    expect(await call('vault_promote_memory', { item_uid: uid }))
      .toMatchObject({ success: true, promoted: true, status: 'active' });
    expect(await openLoopUids()).toEqual([uid]);

    expect(await call('vault_update_memory', { item_uid: uid, promoted: false }))
      .toMatchObject({ success: true, promoted: false, status: 'active' });
    expect((await call('vault_find_memory', { promoted: true })).items ?? []).toEqual([]);
  }, 30_000);

  it('still takes "promoted" as a status in save, update and find', async () => {
    const saved = await saveLoop({ status: 'promoted' });
    const updated = await saveLoop({ title: 'Payment fix' });

    expect(await call('vault_update_memory', { item_uid: updated, status: 'promoted' }))
      .toMatchObject({ promoted: true, status: 'active' });

    const found = JSON.stringify(await call('vault_find_memory', { status: 'promoted' }));
    expect(found).toContain(saved);
    expect(found).toContain(updated);
    expect((await openLoopUids()).sort()).toEqual([saved, updated].sort());
  }, 30_000);

  it('counts opening a memory as using it', async () => {
    const uid = await saveLoop();

    await call('vault_get_memory_detail', { item_uid: uid });

    expect(await call('vault_get_memory_detail', { item_uid: uid })).toMatchObject({ useCount: 2 });
  }, 30_000);

  it('lists suggestions, which promote only when accepted', async () => {
    const [accepted, rejected] = [await saveLoop(), await saveLoop({ title: 'Payment fix' })];
    for (const uid of [accepted, rejected]) {
      server.sql(`
        INSERT INTO project_proposals
          (proposal_uid, project, proposal_type, payload_json, rationale, created_by, created_at, updated_at)
        VALUES (?, 'Shop', 'promotion', ?, 'Used 14 times.', 'system', ?, ?)
      `, `proposal_${uid}`, JSON.stringify({ type: 'promotion', itemUid: uid, title: 'A fix', useCount: 14, referenceCount: 0 }),
      new Date().toISOString(), new Date().toISOString());
    }

    const { proposals } = await call('vault_list_project_proposals', { proposal_type: 'promotion' });
    expect(proposals).toHaveLength(2);
    expect(proposals[0]).toMatchObject({ rationale: 'Used 14 times.', payload: { useCount: 14 } });

    server.answer('Accept it');
    expect(await call('vault_decide_project_proposal', { proposal_uid: `proposal_${accepted}` }))
      .toMatchObject({ success: true, applied: true, proposal: { status: 'accepted', decided_by: 'user' } });
    server.answer('Reject it');
    expect(await call('vault_decide_project_proposal', { proposal_uid: `proposal_${rejected}` }))
      .toMatchObject({ success: true, applied: false, proposal: { status: 'rejected', decided_by: 'user' } });
    expect(server.questions[0]!.message).toContain('Promote "Login fix" in "Shop"');

    expect(await call('vault_get_memory_detail', { item_uid: accepted })).toMatchObject({ promoted: true, status: 'active' });
    expect(await call('vault_get_memory_detail', { item_uid: rejected })).toMatchObject({ promoted: false, status: 'active' });
  }, 30_000);

  it('repairs an old vault on the first call after the upgrade', async () => {
    const uid = await saveLoop();
    await server.client.close();
    server.sql("UPDATE memory_items SET status = 'promoted', promoted = 1 WHERE item_uid = ?", uid);

    const upgraded = await startVaultServer({ home: server.home });
    const { items } = await upgraded.call('vault_list_open_loops', { project: 'Shop' });
    await upgraded.stop();

    expect(items.map((item: { item_uid: string }) => item.item_uid)).toEqual([uid]);
  }, 30_000);

  it('tells agents that promoting and accepting is up to the user', async () => {
    const { tools } = await server.client.listTools();
    const describe = (name: string) => tools.find((tool) => tool.name === name)!.description!;

    expect(describe('vault_promote_memory')).toMatch(/only when the user/i);
    expect(describe('vault_decide_project_proposal')).toMatch(/you can't answer for them/i);
    expect(describe('vault_list_project_proposals')).toContain('promotion');
  }, 30_000);
});
