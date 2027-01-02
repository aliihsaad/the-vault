// ============================================================================
// Vault — No AI Tests
// The real server, set up the way v0.7 needed it to call a model. A pretend
// provider on this computer counts what reaches it.
// ============================================================================

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startShopServer, type ShopServer } from './test-support/shop.js';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

let provider: Server;
let requests: string[];
let server: ShopServer;

beforeEach(async () => {
  requests = [];
  provider = createServer((request, response) => {
    requests.push(request.url!);
    response.setHeader('content-type', 'application/json');
    response.end(JSON.stringify({ model: 'pretend', choices: [{ message: { content: '["made-up"]' } }] }));
  });
  await new Promise<void>((resolve) => provider.listen(0, '127.0.0.1', resolve));
  const address = `http://127.0.0.1:${(provider.address() as AddressInfo).port}/v1`;
  server = await startShopServer({
    env: {
      VAULT_AI_PROVIDER: 'llm-hub',
      VAULT_LLM_HUB_BASE_URL: address,
      VAULT_LLM_HUB_API_KEY: 'made-up-key',
      VAULT_OPENROUTER_API_KEY: 'made-up-key',
      VAULT_ENRICHMENT_MODEL: 'pretend',
      VAULT_AUTO_START_TASK_EXECUTOR: 'true',
      VAULT_TASK_EXECUTOR_POLL_MS: '20',
    },
  });
});

afterEach(async () => {
  await server.stop();
  await new Promise((resolve) => provider.close(resolve));
});

it('sends nothing to a provider, whatever older versions were told', async () => {
  for (const title of ['Use MySQL', 'Ship with DHL', 'Prices in cents']) await server.save(title);
  await server.call('vault_recall_context', { project: 'Shop', query_text: 'which database do we use' });
  await server.call('vault_get_project_briefing', { project: 'Shop' });
  // What a v0.7 process that is still open can do.
  server.sql("UPDATE settings SET value_json = 'true' WHERE key IN ('enrichment_enabled', 'background_tasks_enabled')");
  server.sql(`INSERT INTO tasks (task_uid, title, task_type, status, project, prompt, created_by, created_at, updated_at)
    VALUES ('vt_1', 'Research', 'research', 'pending', 'Shop', 'Which carrier?', 'claude', '2026-08-01', '2026-08-01')`);
  await new Promise((resolve) => setTimeout(resolve, 1_500));

  expect(requests).toEqual([]);
  expect(server.rows('SELECT status FROM tasks')).toEqual([{ status: 'pending' }]);
});

it('offers no tools for work that Vault no longer does', async () => {
  const names = (await server.client.listTools()).tools.map(({ name }) => name);
  expect(names.filter((name) => /task|summary|provider|model|image/.test(name))).toEqual([]);
  expect(names).toHaveLength(35);
});
