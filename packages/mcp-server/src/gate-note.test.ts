// ============================================================================
// Vault — Gate Note Tool Tests
// An agent hears about a gate at the start, whichever tool it starts with.
// ============================================================================

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startShopServer, type ShopServer } from './test-support/shop.js';

vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

let server: ShopServer;
beforeEach(async () => {
  server = await startShopServer();
});
afterEach(async () => {
  await server.stop();
});

const startingCalls = (): Array<Promise<Record<string, unknown>>> => [
  server.call('vault_recall_context', { project: 'Shop', query_text: 'checkout' }),
  server.call('vault_recall_context', { project: 'Shop' }),
  server.call('vault_recall_with_graph_context', { project: 'Shop', query_text: 'checkout' }),
  server.call('vault_get_project_briefing', { project: 'Shop' }),
];

it('starts every way to begin a session with the note, and only while the gate is on', async () => {
  const { loopUid } = await server.createDedicatedLoop();
  for (const reply of await Promise.all(startingCalls())) expect(reply).not.toHaveProperty('gate_note');

  await server.activateGate();
  for (const reply of await Promise.all(startingCalls())) {
    expect(Object.keys(reply)[0]).toBe('gate_note');
    expect(reply.gate_note).toContain(`"Ship checkout" (${loopUid})`);
  }
});

it('says that an active gate has nothing to finish', async () => {
  await server.activateGate();
  for (const reply of await Promise.all(startingCalls())) expect(reply.gate_note).toContain('nothing to finish first');
});
