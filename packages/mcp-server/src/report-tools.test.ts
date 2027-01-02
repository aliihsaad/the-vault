// ============================================================================
// Vault — Report Tests
// What went wrong for an agent is there for the user, whether the agent says
// it or not.
// ============================================================================

import { afterEach, beforeEach, expect, describe, it } from 'vitest';
import { startShopServer, type ShopServer } from './test-support/shop.js';
import { startVaultServer } from './test-support/vault-server.js';

let server: ShopServer;

beforeEach(async () => {
  server = await startShopServer({ clientName: 'codex-mcp-client' });
}, 60_000);

afterEach(() => server.stop());

const reports = () => server.rows('SELECT * FROM agent_reports ORDER BY id');
const decide = (status: string) => server.sql("UPDATE agent_reports SET status = ?, decided_at = '2026-12-31T00:00:00.000Z'", status);
/** Recording comes after the reply, so one more call makes sure that it is done. */
const failedCalls = async () => {
  await server.call('vault_list_projects');
  return reports();
};

describe('vault_report', () => {
  it('keeps what the agent says, for the user', async () => {
    const { item_uid } = await server.save('Use Postgres');
    const reply = await server.call('vault_report', {
      kind: 'wrong_answer', what_happened: 'The old decision came first.', expected: 'The new one.',
      tool: 'vault_recall_context', project: 'shop', question: 'which database', right_item_uid: item_uid,
    });
    expect(reply).toEqual({ success: true, report_uid: expect.stringMatching(/^vr_/), message: expect.stringMatching(/user.*Reviews/) });
    expect(reports()).toMatchObject([{
      report_uid: reply.report_uid, is_automatic: 0, kind: 'wrong_answer', what_happened: 'The old decision came first.',
      expected: 'The new one.', tool: 'vault_recall_context', project: 'Shop', question: 'which database',
      right_item_uid: item_uid, client: 'codex', vault_version: '0.7.0', status: 'new',
    }]);
  });

  it('says what became of it when it was reported before', async () => {
    const idea = { kind: 'idea', what_happened: 'Tags could have colors.' };
    await server.call('vault_report', idea);
    expect((await server.call('vault_report', idea)).message).toMatch(/known.*2 times/i);
    decide('accepted');
    expect((await server.call('vault_report', idea)).message).toMatch(/user accepted it/);
    decide('declined');
    expect((await server.call('vault_report', idea)).message).toMatch(/user declined it/);
    decide('fixed');
    expect((await server.call('vault_report', idea)).message).toMatch(/done.*new again/);
  });

  it('names its own fields when it refuses', async () => {
    expect(await server.refusal('vault_report', { kind: 'idea', what_happened: ' ' })).toMatch(/what_happened/);
    expect(await server.refusal('vault_report', { kind: 'wrong_answer', what_happened: 'x', right_item_uid: 'vm_nothing' }))
      .toMatch(/right_item_uid.*vm_nothing/);
  });
});

describe('a failed call', () => {
  it('is recorded, with the error and without what was sent', async () => {
    const secret = 'The safe is behind the painting';
    await server.refusal('vault_save_memory', {
      title: secret, project: 'Shpo', memory_type: 'session', subject: secret, summary: secret,
    });
    await server.refusal('vault_get_memory_detail', { item_uid: 'vm_nothing' });
    const recorded = await failedCalls();
    expect(recorded).toMatchObject([
      { tool: 'vault_save_memory', is_automatic: 1, kind: 'error', client: 'codex', vault_version: '0.7.0', times: 1 },
      { tool: 'vault_get_memory_detail', what_happened: expect.stringContaining('vm_nothing') },
    ]);
    expect(recorded[0].what_happened).toMatch(/^[^{]*Shpo/);
    expect(JSON.stringify(recorded)).not.toContain(secret);
  });

  it('is recorded when a field is wrong, and when there is no such tool', async () => {
    await server.refusal('vault_find_memory', { projekt: 'Shop' });
    await server.refusal('vault_find_memory', { limit: 'ten' });
    await server.refusal('vault_get_memory_detail', {});
    await server.refusal('vault_get_memory', {});
    const recorded = await failedCalls();
    expect(recorded.map(({ tool }) => tool))
      .toEqual(['vault_find_memory', 'vault_find_memory', 'vault_get_memory_detail', 'vault_get_memory']);
    expect(recorded[0].what_happened).toMatch(/^Unknown field `projekt`/);
    expect(recorded[1].what_happened).toMatch(/ at limit$/);
    expect(recorded[2].what_happened).toMatch(/ at item_uid$/);
  });

  it('is counted when it happens again', async () => {
    await server.refusal('vault_get_memory_detail', { item_uid: 'vm_aaaaaaaaaaaaaaaa' });
    await server.refusal('vault_get_memory_detail', { item_uid: 'vm_bbbbbbbbbbbbbbbb' });
    expect(await failedCalls()).toMatchObject([{ times: 2 }]);
  });

  it('is recorded when it is the first call of a session', async () => {
    const session = await startVaultServer({ home: server.home });
    try {
      await session.refusal('vault_find_memory', { projekt: 'Shop' });
      await session.call('vault_list_projects');
      expect(reports()).toMatchObject([{ tool: 'vault_find_memory', client: 'claude-code' }]);
    } finally {
      await session.stop();
    }
  }, 60_000);

  it('answers the same when it can\'t be recorded', async () => {
    const before = await server.refusal('vault_get_memory_detail', { item_uid: 'vm_nothing' });
    await failedCalls();
    server.sql('DROP TABLE agent_reports');
    expect(await server.refusal('vault_get_memory_detail', { item_uid: 'vm_nothing' })).toBe(before);
    await server.save('Still works');
  });
});

it('leaves nothing for calls that went well, or that the user said no to', async () => {
  const { item_uid } = await server.save('Use Postgres');
  await server.call('vault_archive_memory', { item_uid });
  server.answer({ action: 'decline' });
  await server.call('vault_confirm_delete', { item_uids: [item_uid] });
  expect(await failedCalls()).toEqual([]);
});
