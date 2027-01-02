// ============================================================================
// Vault — Loop Upgrade Tests
// What was an open loop in v0.7 stays one, nothing else becomes one, and a
// dedicated loop loses none of its text.
// ============================================================================

import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { addOldLoop, forgetLoopMarks, turnOldGateOn } from '../test-support/old-loops.js';
import type { SaveMemoryInput } from '../types/index.js';
import { Vault } from '../vault.js';

const LONG_AGO = '2026-08-01T10:00:00.000Z';
const TOMORROW = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

let root: string;
let backupPath: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-loop-upgrade-'));
  backupPath = join(root, 'registry', 'vault.db.simple-loops.pre-migration.bak');
  vault = new Vault(root);
  vault.initialize();
  for (const name of ['Shop', 'Blog']) {
    vault.createProject({ name, projectType: 'work_project', description: name, canonicalRoot: join(root, name) });
  }
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const run = (sql: string, ...values: unknown[]) => getRawDatabase()!.prepare(sql).run(...values);
const read = (sql: string, ...values: unknown[]) => getRawDatabase()!.prepare(sql).pluck().get(...values);
const memory = (itemUid: string) => vault.getMemoryDetail(itemUid, { countUse: false })!;
const loops = () => vault.listOpenLoops({ includeQuiet: true, includeSnoozed: true }).items;
const loopUids = () => loops().map(({ itemUid }) => itemUid).sort();
const messages = (actionType: 'update' | 'error') => vault.getRecentLogs(50, { actionType }).map(({ message }) => message ?? '');

function restart(): void {
  vault.close();
  vault = new Vault(root);
  vault.initialize();
}

function save(title: string, overrides: Partial<SaveMemoryInput> = {}): string {
  return vault.saveMemory({
    title, project: 'Shop', memoryType: 'session', subject: title, summary: `${title} summary`, nextSteps: ['Finish it'], ...overrides,
  }).item.itemUid;
}

describe('memories with next steps from v0.7', () => {
  it('stay open loops when v0.7 listed them, with their age and their files', async () => {
    const listed = save('Listed');
    run('UPDATE memory_items SET updated_at = ? WHERE item_uid = ?', LONG_AGO, listed);
    const text = {
      stale: save('Stale'), closed: save('Closed'), promoted: save('Promoted'),
      debugging: save('Debugging', { nextSteps: [], routineType: 'debugging' }),
      blank: save('Blank'),
    };
    vault.resolveLoop({ itemUid: text.closed, outcome: 'fixed' });
    run("UPDATE memory_items SET status = 'stale' WHERE item_uid = ?", text.stale);
    // Promoting hid a loop in v0.7.
    run("UPDATE memory_items SET status = 'promoted' WHERE item_uid = ?", text.promoted);
    run("UPDATE memory_items SET next_steps_json = '[\"  \"]' WHERE item_uid = ?", text.blank);
    forgetLoopMarks();
    restart();

    expect(loopUids()).toEqual([listed]);
    expect(memory(listed).updatedAt).toBe(LONG_AGO);
    expect(memory(text.promoted)).toMatchObject({ status: 'active', promoted: true, openLoop: false, nextSteps: ['Finish it'] });
    expect(messages('update').filter((message) => message.includes('open loop'))).toEqual([
      expect.stringMatching(/^1 memory with next steps is an open loop, as before\./),
    ]);
    await vi.waitFor(() => expect(readFileSync(memory(listed).vaultPath!, 'utf8')).toContain('open_loop: true'), 3000);
  });

  it('are only looked at once', () => {
    const listed = save('Listed');
    forgetLoopMarks();
    restart();
    vault.updateMemory(listed, { openLoop: false });
    save('Only an idea');
    restart();
    expect(loopUids()).toEqual([]);
  });

  it('do not become loops in a vault that is new', () => {
    save('Only an idea');
    restart();
    expect(loopUids()).toEqual([]);
  });

  it('are told apart even when the first try fails', () => {
    const listed = save('Listed');
    const promoted = save('Promoted');
    run("UPDATE memory_items SET status = 'promoted' WHERE item_uid = ?", promoted);
    forgetLoopMarks();
    run("CREATE TRIGGER disk_full BEFORE UPDATE OF open_loop ON memory_items BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    restart();
    expect(messages('error')).toEqual([expect.stringContaining('disk full')]);
    expect(read('SELECT status FROM memory_items WHERE item_uid = ?', promoted)).toBe('promoted');

    run('DROP TRIGGER disk_full');
    restart();
    expect(loopUids()).toEqual([listed]);
    expect(memory(promoted).status).toBe('active');
  });
});

describe('dedicated loops from v0.7', () => {
  it('become open loops with all their text', async () => {
    const source = save('Server offer', { nextSteps: [] });
    const loopUid = addOldLoop('Shop', {
      title: 'Move the shop',
      immediate_next_action: 'Ask for the contract.',
      source_memory_uid: source,
      source_session_uid: 'session-7',
      external_reference: 'https://example.com/ticket/7',
      source_context_json: '{"branch":"new-server"}',
      evidence_json: JSON.stringify([{
        evidenceUid: 've_1', kind: 'artifact', reference: 'offer.pdf', description: 'The signed offer.',
        immutableHash: 'abc12345', addedByActorUid: 'codex', addedByActorKind: 'agent', addedAt: LONG_AGO,
      }]),
    });
    restart();

    const [loop] = loops();
    const moved = memory(loop!.itemUid);
    expect(loops()).toHaveLength(1);
    expect(moved).toMatchObject({
      title: 'Move the shop', project: 'Shop', memoryType: 'handoff', status: 'active', openLoop: true, priority: 'high',
      summary: 'Move the shop to the new server.', nextSteps: ['Ask for the contract.'], relatedItemIds: [source],
      createdAt: LONG_AGO, updatedAt: LONG_AGO, snoozedUntil: null, outcome: null,
    });
    for (const text of [
      'The contract starts in October.', 'The shop answers from the new server.', '2026-10-01', 'codex', 'The offer is signed.',
      'offer.pdf', 'The signed offer.', 'abc12345', 'https://example.com/ticket/7', 'new-server', 'session-7', loopUid,
    ]) expect(moved.content).toContain(text);
    await vi.waitFor(() => expect(readFileSync(moved.vaultPath!, 'utf8')).toContain('The signed offer.'), 3000);
  });

  it('keep their outcome when they were finished', () => {
    addOldLoop('Shop', {
      title: 'Done', state: 'resolved', terminal_outcome: 'fixed', resolution_note: 'It answers.', resolved_at: '2026-09-01T10:00:00.000Z',
    });
    restart();
    expect(loops()).toEqual([]);
    const moved = memory(read("SELECT item_uid FROM memory_items WHERE title = 'Done'") as string);
    expect(moved).toMatchObject({ status: 'resolved', outcome: 'fixed', openLoop: true });
    expect(moved.content).toContain('## Resolution (fixed) — 2026-09-01T10:00:00.000Z\n\nIt answers.');
  });

  it('stay snoozed until a date, and say what else they wait for', () => {
    addOldLoop('Shop', { title: 'Until tomorrow', state: 'snoozed', snoozed_until: TOMORROW });
    addOldLoop('Shop', { title: 'Until it happens', state: 'snoozed', dependency_trigger: 'The bank answers' });
    restart();
    const [first, second] = loops().sort((left, right) => left.title.localeCompare(right.title));
    expect(first).toMatchObject({ title: 'Until it happens', snoozedUntil: null });
    expect(memory(first!.itemUid).content).toContain('The bank answers');
    expect(second).toMatchObject({ title: 'Until tomorrow', snoozedUntil: TOMORROW });
  });

  it('keep a long next action, which a next step has no room for', () => {
    const action = `${'Ask everyone again. '.repeat(50)}Then sign.`;
    addOldLoop('Shop', { immediate_next_action: action });
    restart();
    const moved = memory(loops()[0]!.itemUid);
    expect(moved.nextSteps[0]!.length).toBeLessThanOrEqual(500);
    expect(moved.content).toContain(action);
  });

  it('take their gates with them, after a copy of the database was made', () => {
    addOldLoop('Shop', { title: 'Move the shop' });
    turnOldGateOn('Shop');
    turnOldGateOn('Blog');
    restart();

    expect(read("SELECT count(*) FROM projects WHERE lifecycle_state = 'gate_active'")).toBe(0);
    for (const table of ['open_loops', 'loop_events', 'gate_events']) expect(read(`SELECT count(*) FROM ${table}`)).toBe(0);
    expect(messages('update').filter((message) => message.includes('dedicated'))).toEqual([
      '1 dedicated loop is a normal memory now, and it is still open. The gates of "Blog" and "Shop" are gone.',
    ]);
    const copy = new Database(backupPath, { readonly: true });
    expect(copy.prepare('SELECT count(*) FROM loop_events').pluck().get()).toBe(1);
    copy.close();
  });

  it('are moved again when a process of v0.7 is still open and adds one', () => {
    addOldLoop('Shop', { title: 'First' });
    restart();
    addOldLoop('Shop', { title: 'Second' });
    turnOldGateOn('Shop');
    restart();
    restart();
    expect(loops().map(({ title }) => title).sort()).toEqual(['First', 'Second']);
  });

  it('stay as they were when moving them fails, and move at the next start', () => {
    addOldLoop('Shop');
    turnOldGateOn('Shop');
    run("CREATE TRIGGER disk_full BEFORE UPDATE OF lifecycle_state ON projects BEGIN SELECT RAISE(ABORT, 'disk full'); END");
    restart();
    expect(messages('error')).toEqual([expect.stringContaining('disk full')]);
    expect(read('SELECT count(*) FROM open_loops')).toBe(1);
    expect(loops()).toEqual([]);

    run('DROP TRIGGER disk_full');
    restart();
    expect(loops()).toHaveLength(1);
  });

  it('do not get in the way of merging or removing a project', () => {
    const user = vault.userActor('desktop');
    addOldLoop('Blog', { title: 'Write more' });
    turnOldGateOn('Blog');
    const plan = vault.previewProjectMerge('Blog', 'Shop');
    expect(plan.memories).toBe(1);
    vault.mergeProject({ sourceProject: 'Blog', targetProject: 'Shop', actor: user, expected: plan.fingerprint });
    expect(loops()).toEqual([expect.objectContaining({ title: 'Write more', project: 'Shop' })]);

    vault.createProject({ name: 'Empty', projectType: 'work_project', description: 'x', canonicalRoot: root });
    turnOldGateOn('Empty');
    vault.removeEmptyProject('Empty', user);
    expect(vault.getProject('Empty')).toBeNull();
  });

  it('need no tables in a new vault, and nothing is copied there', () => {
    restart();
    expect(read("SELECT count(*) FROM sqlite_master WHERE name IN ('open_loops', 'loop_events', 'gate_events')")).toBe(0);
    expect(existsSync(backupPath)).toBe(false);
  });
});
