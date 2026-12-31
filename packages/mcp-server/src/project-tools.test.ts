// ============================================================================
// Vault — Project Tools Tests
// Project names, types and gates are what the tools say they are. Runs the real server, as a client would.
// ============================================================================

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startShopServer, type ShopServer } from './test-support/shop.js';

let server: ShopServer;

beforeEach(async () => {
  server = await startShopServer();
}, 30_000);

afterEach(() => server.stop());

describe('projects', () => {
  it('are found in any casing, and an unknown one is an error', async () => {
    await server.save('Login fix', { next_steps: ['Ship it'] });
    expect((await server.call('vault_find_memory', { project: 'SHOP' })).count).toBe(1);
    for (const tool of ['vault_find_memory', 'vault_get_latest', 'vault_list_open_loops', 'vault_count_open_loops',
      'vault_list_tasks', 'vault_get_project_briefing', 'vault_list_project_proposals', 'vault_list_pending_deletes']) {
      expect(await server.refusal(tool, { project: 'Shpo' }), tool).toContain('Did you mean "Shop"?');
    }
  });

  it('are found by the graph tools the same way', async () => {
    expect((await server.call('vault_graphify_status', { project: 'SHOP' })).project.project).toBe('Shop');
    for (const [tool, args] of [
      ['vault_graphify_status', {}],
      ['vault_graphify_build_project_graph', {}],
      ['vault_graphify_query', { query: 'checkout' }],
      ['vault_graphify_get_node', { node: 'checkout' }],
      ['vault_graphify_get_neighbors', { node_id: 'checkout' }],
      ['vault_graphify_shortest_path', { from: 'a', to: 'b' }],
      ['vault_graphify_explain_impact', { query: 'checkout' }],
    ] as const) {
      expect(await server.refusal(tool, { project: 'Shpo', ...args }), tool).toContain('Did you mean "Shop"?');
    }
    expect(await server.call('vault_recall_with_graph_context', { project: 'Shpo', query_text: 'checkout' }))
      .toMatchObject({ recall: { unknown_project: { closest: ['Shop'] } }, graph: { used: false } });
  });

  it('that are unknown still get a recall, with a note', async () => {
    const recall = await server.call('vault_recall_context', { project: 'Shpo' });
    expect(recall).toMatchObject({ top_matches: [], unknown_project: { name: 'Shpo', closest: ['Shop'] } });
    expect(recall.unknown_project.note).toContain('vault_create_project');
  });

  it('say their type, version, ID and gate state', async () => {
    const { projects } = await server.call('vault_list_projects');
    expect(projects[0]).toMatchObject({
      name: 'Shop', project_type: 'work_project', lifecycle_state: 'shadow', gate_active: false, version: 1,
    });
    expect(projects[0].project_uid).toMatch(/^vpr_/);
  });

  it('from before v0.6.4 can be classified by following the refusal', async () => {
    server.sql("UPDATE projects SET project_type = 'unclassified', version = 0 WHERE name = 'Shop'");
    const refusal = await server.refusal('vault_save_memory', {
      title: 'T', project: 'Shop', memory_type: 'session', subject: 'S', summary: 'S',
    });
    expect(refusal).toContain('vault_classify_project');
    expect(refusal).toContain('expected_version: 0');
    expect(refusal).toContain('Ask the user');
    expect(refusal).toMatch(/description.*canonical_root.*memory_purpose/s);

    await server.call('vault_classify_project', {
      project: 'Shop',
      target_type: 'work_project',
      config: { description: 'A shop.', canonical_root: server.home },
      expected_version: 0,
      idempotency_key: 'classify-shop',
    });
    expect((await server.save('Now it works')).success).toBe(true);
  });

  it('that are missing are refused on save with the closest name', async () => {
    const refusal = await server.refusal('vault_save_memory', {
      title: 'T', project: 'Shpo', memory_type: 'session', subject: 'S', summary: 'S',
    });
    expect(refusal).toContain('Did you mean "Shop"?');
    expect(refusal).toContain('vault_create_project');
  });
});

it('tells the truth about the project gate', async () => {
  await server.createDedicatedLoop();
  const telemetry = () => server.call('vault_get_open_loop_shadow_telemetry', { project: 'Shop' });
  expect((await telemetry()).gateEnforced).toBe(false);
  await server.activateGate();
  expect((await telemetry()).gateEnforced).toBe(true);
  expect(await server.refusal('vault_create_task', {
    title: 'New', task_type: 'general', prompt: 'Something new', project: 'Shop',
  })).toMatch(/loop/i);

  const { tools } = await server.client.listTools();
  const untrue = tools.filter((tool) => /does not enforce|always false|Phases? A|remains the legacy|Legacy compatibility/i.test(tool.description ?? ''));
  expect(untrue.map((tool) => tool.name)).toEqual([]);
});
