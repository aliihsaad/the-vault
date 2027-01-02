// ============================================================================
// Vault — Memory Tools Tests
// Saving, finding and briefing say what really happened. Runs the real server, as a client would.
// ============================================================================

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startShopServer, type ShopServer } from './test-support/shop.js';

let server: ShopServer;

beforeEach(async () => {
  server = await startShopServer();
}, 30_000);

afterEach(() => server.stop());

describe('saving', () => {
  it('says when the memory became an open loop, and how it ends', async () => {
    const steps = await server.save('Login fix', { next_steps: ['Ship it'] });
    expect(steps).toMatchObject({ open_loop: 'next_steps' });
    expect(steps.open_loop_note).toContain('vault_resolve_loop');

    const bug = await server.save('Bug found', { routine_type: 'debugging' });
    expect(bug).toMatchObject({ open_loop: 'debugging' });
    expect(bug.open_loop_note).toContain('vault_resolve_loop');
    expect(bug.open_loop_note).toContain('status: "resolved"');

    expect(await server.save('Bug fixed', { routine_type: 'debugging', status: 'resolved' })).toMatchObject({ open_loop: null });
  });

  it("says that next steps don't hold a gate", async () => {
    await server.activateGate();
    const saved = await server.save('Login fix', { next_steps: ['Ship it'] });
    expect(saved.open_loop_note).toContain('The project gate is on, but it only asks for dedicated loops');
    expect(saved.open_loop_note).toContain('vault_create_open_loop');
  });
});

it('finds memories by date and page', async () => {
  for (const title of ['A', 'B', 'C']) await server.save(title);
  const today = new Date();
  const day = [today.getFullYear(), today.getMonth() + 1, today.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
  expect((await server.call('vault_find_memory', { created_from: day, created_to: day })).count).toBe(3);
  expect((await server.call('vault_find_memory', { created_to: '2020-01-01' })).count).toBe(0);
  expect((await server.call('vault_find_memory', { limit: 2, offset: 2 })).count).toBe(1);
});

it('lists memories in short, and says what it shortened', async () => {
  await server.save('Long story', { summary: 'word '.repeat(200).trim(), tags: ['x'] });
  for (const [tool, args] of [['vault_find_memory', { project: 'Shop' }], ['vault_get_latest', { project: 'Shop' }]] as const) {
    const [item] = (await server.call(tool, args)).items;
    expect(item, tool).toMatchObject({ title: 'Long story', memory_type: 'session', summary: expect.stringMatching(/ … \[\d+ more characters\]$/) });
    for (const field of ['project', 'status', 'priority', 'promoted']) expect(item, tool).not.toHaveProperty(field);
  }
  expect((await server.call('vault_get_latest', {})).items[0]).toMatchObject({ project: 'Shop' });
});

it('briefs on each memory once. Other sections only name it', async () => {
  const { item_uid } = await server.save('Use Postgres', { memory_type: 'decision', summary: 'For its JSON support.' });
  await server.call('vault_promote_memory', { item_uid });
  const briefing = await server.call('vault_get_project_briefing', { project: 'Shop' });
  expect(briefing.key_knowledge).toMatchObject([{ item_uid, summary: 'For its JSON support.' }]);
  expect(briefing.promoted_decisions).toEqual([{ item_uid, title: 'Use Postgres' }]);
  expect(JSON.stringify(briefing).split('For its JSON support.')).toHaveLength(2);
});

it('briefs a brain on its canonical memory and says what was cut', async () => {
  await server.call('vault_create_project', {
    name: 'claude-code-brain', project_type: 'brain_context', memory_purpose: 'Lessons.',
  });
  const brain = { project: 'claude-code-brain', memory_type: 'reference' };
  await server.save('Operating rules', { ...brain, priority: 'canonical' });
  await server.save('Lesson 1', brain);
  await server.save('Lesson 2', brain);

  const briefing = await server.call('vault_get_project_briefing', { project: 'claude-code-brain', limit: 2 });
  expect(briefing.key_knowledge[0].title).toBe('Operating rules');
  expect(briefing.key_knowledge).toHaveLength(2);
  expect(briefing.totals.key_knowledge).toBe(3);
});
