// ============================================================================
// Vault — History Tools Tests
// An agent can see what a memory said before, and put it back. Runs the real
// server, as a client would.
// ============================================================================

import { rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startShopServer, type ShopServer } from './test-support/shop.js';

let server: ShopServer;

beforeEach(async () => {
  server = await startShopServer({ clientName: 'codex-mcp-client' });
}, 30_000);

afterEach(() => server.stop());

const detail = (item_uid: string) => server.call('vault_get_memory_detail', { item_uid });
const history = (item_uid: string) => server.call('vault_get_memory_history', { item_uid });
const update = (item_uid: string, changes: Record<string, unknown>) =>
  server.call('vault_update_memory', { item_uid, ...changes });

describe('the history', () => {
  it('lists what was replaced, when and by whom, and shows one version in full', async () => {
    const { item_uid } = await server.save('Login fix', { content: 'The long story.', next_steps: ['Ship it'] });
    expect(await update(item_uid, { summary: 'Shipped.', next_steps: [] })).toMatchObject({ older_versions: 1 });

    const { versions, ...memory } = await history(item_uid);
    expect(memory).toMatchObject({ item_uid, title: 'Login fix', older_versions: 1 });
    expect(versions).toEqual([{
      version_id: expect.any(Number), replaced_at: expect.any(String), replaced_by: 'codex',
      changed: ['summary', 'next_steps'],
    }]);

    const old = await server.call('vault_get_memory_history', { item_uid, version_id: versions[0].version_id });
    expect(old).toMatchObject({
      item_uid, version_id: versions[0].version_id, replaced_by: 'codex',
      text: {
        title: 'Login fix', subject: 'Login fix', summary: 'Login fix summary', content: 'The long story.',
        next_steps: ['Ship it'], keywords: [], tags: [], related_files: [],
      },
    });
  });

  it('puts a version back, and that can be undone', async () => {
    const { item_uid } = await server.save('Login fix');
    await update(item_uid, { summary: 'Wrong.' });
    const [{ version_id }] = (await history(item_uid)).versions;

    expect(await server.call('vault_restore_memory_version', { item_uid, version_id })).toMatchObject({
      success: true, item_uid, restored_fields: ['summary'], older_versions: 2,
      message: expect.stringContaining('Login fix'),
    });
    expect((await detail(item_uid)).summary).toBe('Login fix summary');

    const [undone] = (await history(item_uid)).versions;
    await server.call('vault_restore_memory_version', { item_uid, version_id: undone.version_id });
    expect((await detail(item_uid)).summary).toBe('Wrong.');
  });

  it('says so when there is nothing to put back', async () => {
    const { item_uid } = await server.save('Login fix');
    await update(item_uid, { summary: 'Wrong.' });
    const [{ version_id }] = (await history(item_uid)).versions;
    await server.call('vault_restore_memory_version', { item_uid, version_id });
    expect(await server.call('vault_restore_memory_version', { item_uid, version_id })).toMatchObject({
      restored_fields: [], message: expect.stringContaining('already'),
    });
  });

  it('says what is wrong with an ID', async () => {
    const { item_uid } = await server.save('Login fix');
    await update(item_uid, { summary: 'Wrong.' });
    for (const tool of ['vault_get_memory_history', 'vault_restore_memory_version']) {
      expect(await server.refusal(tool, { item_uid, version_id: 9999 })).toContain('no version 9999');
      expect(await server.refusal(tool, { item_uid: 'vm_none', version_id: 1 })).toContain('vm_none');
    }
  });
});

describe('updating', () => {
  it('changes the full text, and null removes it', async () => {
    const { item_uid } = await server.save('Login fix', { content: 'The long story.' });
    await update(item_uid, { content: 'The longer story.' });
    expect((await detail(item_uid)).content).toBe('The longer story.');
    expect(await update(item_uid, { content: null })).toMatchObject({ older_versions: 2 });
    expect((await detail(item_uid)).content).toBeNull();
  });

  it.each(['title', 'subject', 'summary', 'content'])('refuses an empty %s, which some clients send for nothing', async (field) => {
    const { item_uid } = await server.save('Login fix', { content: 'The long story.' });
    const before = await detail(item_uid);
    expect(await server.refusal('vault_update_memory', { item_uid, priority: 'high', [field]: '' })).toContain(field);
    expect(await detail(item_uid)).toMatchObject({ [field]: before[field], priority: 'normal' });
  });
});

describe('saving again', () => {
  it('returns the memory that is there, and says what it does not have', async () => {
    const first = await server.save('Login fix', { tags: ['auth'] });
    expect(first).not.toHaveProperty('already_saved');

    const again = await server.save('Login fix', { tags: ['auth', 'web'], related_files: ['src/login.ts'] });

    expect(again).toMatchObject({
      success: true, item_uid: first.item_uid, already_saved: true, not_applied: ['tags', 'related_files'],
    });
    expect(again.not_applied_note).toContain('vault_update_memory');
    expect((await server.call('vault_find_memory', { project: 'Shop' })).count).toBe(1);
  });

  it('names the client as it introduced itself', async () => {
    expect(await server.save('Login fix')).toMatchObject({ source_app: 'codex', mcp_client: 'codex-mcp-client' });
  });
});

it('shows the text of a memory once', async () => {
  const { item_uid } = await server.save('Login fix', { content: 'The long story.' });
  const shown = await detail(item_uid);
  expect(shown).toMatchObject({ content: 'The long story.', olderVersions: 0 });
  expect(shown).not.toHaveProperty('fileContent');
});

it('logs every change under the name of the client', async () => {
  const uids: string[] = [];
  for (const title of ['A', 'B', 'C', 'D', 'E']) uids.push((await server.save(title, { next_steps: ['Ship it'] })).item_uid);
  const [a, b, c, d, e] = uids;
  await update(a!, { priority: 'high' });
  await server.call('vault_promote_memory', { item_uid: b });
  await server.call('vault_archive_memory', { item_uid: c });
  await server.call('vault_resolve_loop', { item_uid: d, outcome: 'fixed' });
  await server.call('vault_resolve_loop_batch', { items: [{ item_uid: e, outcome: 'fixed' }] });

  // Vault itself also logs, such as the links it adds between memories.
  const logged = server.rows(
    "SELECT target_item_id AS uid, action_type AS action, source_client AS client FROM activity_logs WHERE source_client != 'system' AND action_type != 'save' ORDER BY id",
  );
  expect(logged).toEqual([[a, 'update'], [b, 'promote'], [c, 'archive'], [d, 'resolve_loop'], [e, 'resolve_loop']]
    .map(([uid, action]) => ({ uid, action, client: 'codex' })));
});

it('says when the file could not be written, and that the change is saved', async () => {
  const { item_uid, vault_path } = await server.save('Login fix', { next_steps: ['Ship it'] });
  const folder = dirname(vault_path);
  // A file in place of the folder stops every write, also on Windows and for root.
  rmSync(folder, { recursive: true });
  writeFileSync(folder, '');
  try {
    for (const [tool, extra] of [
      ['vault_update_memory', { priority: 'high' }],
      ['vault_promote_memory', {}],
      ['vault_resolve_loop', { outcome: 'fixed' }],
    ] as const) {
      const reply = await server.call(tool, { item_uid, ...extra });
      expect(reply, tool).toMatchObject({ success: true, file_pending: true });
      expect(reply.file_note, tool).toContain("Don't");
    }
  } finally {
    rmSync(folder);
  }
  expect(await server.call('vault_archive_memory', { item_uid })).not.toHaveProperty('file_pending');
});
