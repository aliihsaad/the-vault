// ============================================================================
// Vault — Promotion Tools Tests
// Runs the real server over stdio, as a client would.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const serverEntry = join(dirname(fileURLToPath(import.meta.url)), 'index.ts');
const require = createRequire(import.meta.url);
const tsxLoader = pathToFileURL(require.resolve('tsx')).href;
// Core owns the database driver.
const Database = createRequire(new URL('../../core/package.json', import.meta.url))('better-sqlite3');

describe('promotion through the MCP tools', () => {
  let home: string;
  let client: Client;

  beforeEach(async () => {
    home = mkdtempSync(join(tmpdir(), 'vault-mcp-promotion-'));
    await connect();
    await call('vault_create_project', {
      name: 'Shop',
      description: 'A web shop used by these tests.',
      project_type: 'work_project',
      canonical_root: home,
      owner_role: 'maintainer',
    });
  });

  afterEach(async () => {
    await client.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  async function connect(): Promise<void> {
    client = new Client({ name: 'promotion-test', version: '1.0.0' });
    await client.connect(new StdioClientTransport({
      command: process.execPath,
      args: ['--import', tsxLoader, serverEntry],
      env: {
        ...process.env as Record<string, string>,
        HOME: home,
        USERPROFILE: home,
        VAULT_AUTO_START_TASK_EXECUTOR: 'false',
      },
      stderr: 'ignore',
    }));
  }

  async function call(name: string, args: Record<string, unknown> = {}): Promise<any> {
    const result = await client.callTool({ name, arguments: args });
    const { text } = (result.content as Array<{ text: string }>)[0];
    if (result.isError) throw new Error(text);
    return JSON.parse(text);
  }

  async function saveLoop(extra: Record<string, unknown> = {}): Promise<string> {
    const saved = await call('vault_save_memory', {
      title: 'Login fix',
      project: 'Shop',
      memory_type: 'handoff',
      subject: 'login',
      summary: 'Finish the login fix.',
      next_steps: ['Deploy the fix'],
      ...extra,
    });
    return saved.item_uid;
  }

  async function openLoopUids(): Promise<string[]> {
    return (await call('vault_list_open_loops', { project: 'Shop' })).items.map((item: any) => item.item_uid);
  }

  function editDatabase(sql: string, ...values: unknown[]): void {
    const db = new Database(join(home, 'Vault', 'registry', 'vault.db'));
    try {
      db.prepare(sql).run(...values);
    } finally {
      db.close();
    }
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
      editDatabase(`
        INSERT INTO project_proposals
          (proposal_uid, project, proposal_type, payload_json, rationale, created_by, created_at, updated_at)
        VALUES (?, 'Shop', 'promotion', ?, 'Used 14 times.', 'system', ?, ?)
      `, `proposal_${uid}`, JSON.stringify({ type: 'promotion', itemUid: uid, title: 'A fix', useCount: 14, referenceCount: 0 }),
      new Date().toISOString(), new Date().toISOString());
    }

    const { proposals } = await call('vault_list_project_proposals', { proposal_type: 'promotion' });
    expect(proposals).toHaveLength(2);
    expect(proposals[0]).toMatchObject({ rationale: 'Used 14 times.', payload: { useCount: 14 } });

    expect(await call('vault_decide_project_proposal', { proposal_uid: `proposal_${accepted}`, decision: 'accept' }))
      .toMatchObject({ applied: true });
    await call('vault_decide_project_proposal', { proposal_uid: `proposal_${rejected}`, decision: 'reject' });

    expect(await call('vault_get_memory_detail', { item_uid: accepted })).toMatchObject({ promoted: true, status: 'active' });
    expect(await call('vault_get_memory_detail', { item_uid: rejected })).toMatchObject({ promoted: false, status: 'active' });
  }, 30_000);

  it('repairs an old vault on the first call after the upgrade', async () => {
    const uid = await saveLoop();
    await client.close();
    editDatabase("UPDATE memory_items SET status = 'promoted', promoted = 1 WHERE item_uid = ?", uid);

    await connect();

    expect(await openLoopUids()).toEqual([uid]);
  }, 30_000);

  it('tells agents that promoting and accepting is up to the user', async () => {
    const { tools } = await client.listTools();
    const describe = (name: string) => tools.find((tool) => tool.name === name)!.description!;

    expect(describe('vault_promote_memory')).toMatch(/only when the user/i);
    expect(describe('vault_decide_project_proposal')).toMatch(/only when the user/i);
    expect(describe('vault_list_project_proposals')).toContain('promotion');
  }, 30_000);
});
