// ============================================================================
// Vault — Opening, Closing and Snoozing Tests
// A loop opens only on purpose, and leaves the list only when someone really
// closed or snoozed it.
// ============================================================================

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import type { SaveMemoryInput } from '../types/index.js';
import { Vault } from '../vault.js';

const HOUR_MS = 60 * 60 * 1000;

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-loop-closing-'));
  vault = new Vault(root);
  vault.initialize();
  vault.createProject({ name: 'Shop', projectType: 'work_project', description: 'Online shop.', canonicalRoot: root });
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

function save(title: string, overrides: Partial<SaveMemoryInput> = {}) {
  return vault.saveMemory({
    title,
    project: 'Shop',
    memoryType: 'session',
    subject: title,
    summary: `${title} summary`,
    nextSteps: ['Finish it'],
    ...overrides,
  });
}

const saveLoop = (title: string, overrides: Partial<SaveMemoryInput> = {}) =>
  save(title, { openLoop: true, ...overrides }).item.itemUid;
const openLoops = () => vault.listOpenLoops({ project: 'Shop' }).items.map((item) => item.itemUid);

/** A clock 14 hours ahead of UTC, so the text looks later than it is. */
function inKiritimati(moment: Date): string {
  return new Date(moment.getTime() + 14 * HOUR_MS).toISOString().replace('Z', '+14:00');
}

describe('opening a loop', () => {
  it('takes the mark, when saving or later', () => {
    const later = save('Idea').item.itemUid;
    const marked = saveLoop('Promise');
    expect(openLoops()).toEqual([marked]);

    expect(vault.updateMemory(later, { openLoop: true })?.openLoop).toBe(true);
    expect(openLoops().sort()).toEqual([marked, later].sort());
    vault.updateMemory(later, { openLoop: false });
    expect(openLoops()).toEqual([marked]);
    expect(vault.getMemoryDetail(later)).toMatchObject({ status: 'active', nextSteps: ['Finish it'] });
  });

  it('needs a next step that says what is left', () => {
    expect(() => saveLoop('Empty', { nextSteps: [] })).toThrow(/open_loop.*next step/);
    expect(() => saveLoop('Blank', { nextSteps: ['  '] })).toThrow(/next step/);
    const marked = saveLoop('Promise');
    expect(() => vault.updateMemory(marked, { nextSteps: [] })).toThrow(/next step/);
    expect(openLoops()).toEqual([marked]);
    expect(vault.updateMemory(marked, { nextSteps: [], openLoop: false })?.nextSteps).toEqual([]);
  });

  it('needs a memory that is still going on', () => {
    expect(() => saveLoop('Finished', { status: 'resolved' })).toThrow(/open_loop.*active/);
    const closed = save('Closed').item.itemUid;
    vault.resolveLoop({ itemUid: closed, outcome: 'fixed' });
    expect(() => vault.updateMemory(closed, { openLoop: true })).toThrow(/open_loop.*active/);
    expect(vault.updateMemory(closed, { openLoop: true, status: 'active' })).toMatchObject({ openLoop: true, outcome: null });
  });

  it('is kept in the Markdown file, and only there when it is a loop', () => {
    const read = (itemUid: string) => readFileSync(vault.getMemoryDetail(itemUid)!.vaultPath!, 'utf8');
    expect(read(saveLoop('Promise'))).toContain('\nopen_loop: true\n');
    expect(read(save('Idea').item.itemUid)).not.toContain('open_loop');
  });

  it('is said when the same memory is saved again with the mark', () => {
    const { item } = save('Promise');
    const again = save('Promise', { openLoop: true });
    expect(again).toMatchObject({ alreadySaved: true, item: { itemUid: item.itemUid, openLoop: false } });
    expect(again.notApplied).toEqual(['openLoop']);
  });

  it('passes on to the memory that is kept in a merge', () => {
    const kept = save('Checkout').item.itemUid;
    const merged = saveLoop('Checkout again');
    vault.mergeMemoryItems(kept, merged);
    expect(openLoops()).toEqual([kept]);
  });

  it('refuses to reopen next steps in a brain, by status or by promoting', () => {
    const { itemUid, vaultPath } = save('Early note', { project: 'old-brain' }).item;
    vault.archiveMemory(itemUid);
    vault.classifyProject({
      project: 'old-brain',
      targetType: 'brain_context',
      config: { memoryPurpose: 'Lessons.' },
      actor: vault.userActor('desktop'),
      expectedVersion: 0,
      idempotencyKey: 'classify',
    });

    expect(() => vault.updateMemory(itemUid, { status: 'active' })).toThrow(/old-brain.*next steps/);
    expect(() => vault.promoteMemory(itemUid)).toThrow(/old-brain.*next steps/);
    expect(vault.getMemoryDetail(itemUid)).toMatchObject({ status: 'archived', promoted: false });
    expect(vault.updateMemory(itemUid, { status: 'active', nextSteps: [] })?.status).toBe('active');
    expect(vaultPath && readFileSync(vault.getMemoryDetail(itemUid)!.vaultPath!, 'utf8')).toContain('status: active');
  });
});

describe('closing a loop', () => {
  it('keeps the mark, so that opening it again brings it back', () => {
    const itemUid = saveLoop('Promise');
    expect(vault.resolveLoop({ itemUid, outcome: 'fixed' })).toMatchObject({ status: 'resolved', outcome: 'fixed' });
    expect(openLoops()).toEqual([]);
    vault.updateMemory(itemUid, { status: 'active' });
    expect(openLoops()).toEqual([itemUid]);
  });

  it('closes several at once, and names those that are not open loops', () => {
    const loop = saveLoop('Promise');
    const stale = saveLoop('Old promise');
    getRawDatabase()!.prepare("UPDATE memory_items SET status = 'stale' WHERE item_uid = ?").run(stale);
    const idea = save('Idea').item.itemUid;

    const result = vault.resolveLoopBatch({
      items: [loop, stale, idea].map((itemUid) => ({ itemUid, outcome: 'fixed' as const })),
    });
    expect(result.resolved).toEqual([loop, stale]);
    expect(result.failed).toEqual([expect.objectContaining({ itemUid: idea, reason: 'not_open_loop' })]);
  });
});

describe('what a new memory may have finished', () => {
  const mayClose = (title: string, overrides: Partial<SaveMemoryInput> = {}) =>
    save(title, { nextSteps: [], ...overrides }).mayClose.map(({ itemUid }) => itemUid);

  it('names the open loops it links to or replaces', () => {
    const [linked, replaced] = [saveLoop('Order emails'), saveLoop('Card payment fails')];
    expect(mayClose('Mail templates done', { relatedItemIds: [linked] })).toEqual([linked]);
    expect(mayClose('Payment provider changed', { supersedes: [replaced] })).toEqual([replaced]);
  });

  it('does not guess from the words: work on the same thing is mostly not the end of it', () => {
    const subject = 'Checkout card payment';
    saveLoop('Card payment fails at checkout', { subject });
    expect(mayClose('Card payment at checkout fails in Safari too', { subject })).toEqual([]);
  });

  it('leaves out closed loops, other projects and text without the mark', () => {
    const closed = saveLoop('Order emails');
    vault.resolveLoop({ itemUid: closed, outcome: 'fixed' });
    const elsewhere = saveLoop('Blog emails', { project: 'Blog' });
    const idea = save('Emails could have pictures').item.itemUid;
    expect(mayClose('Mail templates done', { relatedItemIds: [closed, elsewhere, idea] })).toEqual([]);
  });

  it('finds a loop that has gone quiet or is snoozed', () => {
    const [quiet, snoozed] = [saveLoop('Order emails'), saveLoop('Order texts')];
    getRawDatabase()!.prepare("UPDATE memory_items SET updated_at = '2026-01-01T00:00:00.000Z' WHERE item_uid = ?").run(quiet);
    vault.updateMemory(snoozed, { snoozedUntil: new Date(Date.now() + 24 * HOUR_MS).toISOString() });
    expect(mayClose('All messages done', { relatedItemIds: [quiet, snoozed] })).toEqual([quiet, snoozed]);
  });
});

describe('snoozing', () => {
  it('stores any time zone as UTC', () => {
    const moment = new Date(Date.now() + HOUR_MS);
    const itemUid = saveLoop('Promise');
    expect(vault.updateMemory(itemUid, { snoozedUntil: inKiritimati(moment) })?.snoozedUntil).toBe(moment.toISOString());
    expect(vault.listOpenLoops({ project: 'Shop' })).toMatchObject({ total: 0, snoozed: 1 });
  });

  it('refuses a moment that has passed, whatever its time zone', () => {
    const itemUid = saveLoop('Promise');
    const past = inKiritimati(new Date(Date.now() - HOUR_MS));
    expect(() => vault.updateMemory(itemUid, { snoozedUntil: past })).toThrow(/not in the future/);
    expect(() => vault.updateMemory(itemUid, { snoozedUntil: 'next week' })).toThrow(/YYYY-MM-DD/);
    expect(vault.getMemoryDetail(itemUid)?.snoozedUntil).toBeNull();
  });

  it('ends when it is cleared, or when the loop is closed and opened again', () => {
    const itemUid = saveLoop('Promise');
    const tomorrow = new Date(Date.now() + 24 * HOUR_MS).toISOString();
    vault.updateMemory(itemUid, { snoozedUntil: tomorrow });
    expect(vault.updateMemory(itemUid, { snoozedUntil: null })?.snoozedUntil).toBeNull();
    expect(openLoops()).toEqual([itemUid]);

    vault.updateMemory(itemUid, { snoozedUntil: tomorrow });
    vault.resolveLoop({ itemUid, outcome: 'fixed' });
    vault.updateMemory(itemUid, { status: 'active' });
    expect(vault.listOpenLoops({ project: 'Shop' })).toMatchObject({ total: 1, snoozed: 0 });
  });
});
