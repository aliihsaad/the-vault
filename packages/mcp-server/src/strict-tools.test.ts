// ============================================================================
// Vault — Strict Tools Tests
// A tool refuses what it doesn't understand, whichever tool it is.
// ============================================================================

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startVaultServer, type VaultServer } from './test-support/vault-server.js';

let server: VaultServer;
let tools: Array<{ name: string; inputSchema: any }>;

beforeAll(async () => {
  server = await startVaultServer();
  tools = (await server.client.listTools()).tools;
}, 30_000);

afterAll(() => server.stop());

/** Every object in a schema that lists its fields, with where it is. */
function describedObjects(schema: any, path = ''): Array<{ path: string; schema: any }> {
  if (!schema || typeof schema !== 'object') return [];
  const here = schema.properties ? [{ path: path || '(top)', schema }] : [];
  return [
    ...here,
    ...Object.entries(schema.properties ?? {}).flatMap(([name, child]) => describedObjects(child, `${path}.${name}`)),
    ...describedObjects(schema.items, `${path}[]`),
    ...(schema.anyOf ?? []).flatMap((child: any) => describedObjects(child, path)),
  ];
}

it('publishes 47 tools that all say they take no other fields', () => {
  expect(tools).toHaveLength(47);
  const open = tools.flatMap((tool) => describedObjects(tool.inputSchema)
    .filter(({ schema }) => schema.additionalProperties !== false)
    .map(({ path }) => `${tool.name} ${path}`));
  expect(open).toEqual([]);
});

it('refuses an unknown field in every tool', async () => {
  const accepted: string[] = [];
  for (const { name } of tools) {
    const reply = await server.ask(name, { not_a_real_field: 1 });
    if (!reply.isError || !reply.text.includes('Unknown field `not_a_real_field`')) accepted.push(name);
  }
  expect(accepted).toEqual([]);
}, 30_000);

describe('the refusal', () => {
  it('names the field that was meant, and all valid ones', async () => {
    const text = await server.refusal('vault_update_memory', { item_uid: 'vm_x', snoozedUntil: '2030-01-01' });
    expect(text).toContain('Unknown field `snoozedUntil`. Did you mean `snoozed_until`?');
    expect(text).toMatch(/Valid fields: .*`item_uid`.*`next_steps`/);
  });

  it.each([
    ['vault_confirm_delete', 'item_uid', 'Pass `item_uids`'],
    ['vault_merge_project', 'relocate_files', 'always move'],
    ['vault_merge_project', 'decided_by', 'Vault records who did it'],
    ['vault_decide_project_proposal', 'decision', 'Vault asks the user itself now'],
    ['vault_decide_project_proposal', 'decided_by', 'Vault records who did it'],
    ['vault_decide_loop_snooze', 'decision', 'Vault asks the user itself now'],
    ['vault_add_project_relationship', 'created_by', 'Vault records who did it'],
    ['vault_graphify_build_project_graph', 'graphify_command', 'desktop app'],
    ['vault_create_open_loop', 'source_task_uid', 'no task list'],
  ])('tells an old skill what became of %s %s', async (tool, field, hint) => {
    const text = await server.refusal(tool, { [field]: 'x' });
    expect(text).toContain(`\`${field}\` is gone.`);
    expect(text).toContain(hint);
  });

  it('covers fields inside lists and objects', async () => {
    expect(await server.refusal('vault_resolve_loop_batch', {
      items: [{ item_uid: 'vm_x', outcome: 'fixed', resolutionNote: 'Done' }],
    })).toMatch(/Unknown field `resolutionNote`\. Did you mean `resolution_note`\?.* at items\[0\]/s);

    expect(await server.refusal('vault_classify_project', {
      project: 'Shop',
      target_type: 'work_project',
      config: { canonicalRoot: '/shop' },
      expected_version: 1,
      idempotency_key: 'k',
    })).toContain('Did you mean `canonical_root`?');
  });

  it('says a tool takes no fields when it takes none', async () => {
    expect(await server.refusal('vault_list_projects', { project: 'Shop' }))
      .toContain('Unknown field `project`. This tool takes no fields.');
  });

  it('leaves free-form objects free', async () => {
    const reply = await server.ask('vault_create_project', {
      name: 'Free',
      project_type: 'brain_context',
      memory_purpose: 'Test free-form configuration.',
      type_config: { anythingGoes: true },
    });
    expect(reply.isError).toBe(false);
  });
});

it("uses the tool's own field names in every other error", async () => {
  const missing = await server.refusal('vault_create_project', { name: 'Shop', project_type: 'work_project' });
  expect(missing).toContain('canonical_root: Work projects require a canonical source or artifact root');
  expect(missing).not.toMatch(/canonicalRoot|invalid|\[|\{/);

  expect(await server.refusal('vault_classify_project', {
    project: 'Free', target_type: 'brain_context', config: {}, expected_version: 1, idempotency_key: 'k',
  })).toContain('config.memory_purpose: Brain contexts require a memory purpose');

  expect(await server.refusal('vault_find_memory', { created_from: 'yesterday' }))
    .toMatch(/created_from: "yesterday" is not a date/);
});
