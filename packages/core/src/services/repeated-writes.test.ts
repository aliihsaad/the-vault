// ============================================================================
// Vault — Repeated Write Tests
// An agent that isn't sure its call arrived sends it again. That must be safe.
// ============================================================================

import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import type { SaveMemoryInput } from '../types/index.js';

const INPUT: SaveMemoryInput = {
  title: 'Use Postgres',
  project: 'Shop',
  memoryType: 'decision',
  subject: 'Database',
  summary: 'We use Postgres.',
  content: 'It fits better.',
  nextSteps: ['Move the data', 'Tell the team'],
  tags: ['database'],
  keywords: ['postgres'],
  relatedFiles: ['src/db.ts'],
  priority: 'high',
  openLoop: true,
};

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-repeat-'));
  vault = new Vault(root);
  vault.initialize();
  for (const name of ['Shop', 'Blog']) {
    vault.createProject({ name, projectType: 'work_project', description: name, canonicalRoot: root });
  }
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const save = (changes: Partial<SaveMemoryInput> = {}) => vault.saveMemory({ ...INPUT, ...changes });
const rows = (table: string) => getRawDatabase()!.prepare(`SELECT * FROM ${table}`).all();
const read = (itemUid: string) => vault.getMemoryDetail(itemUid, { countUse: false })!;

describe('saving the same memory again', () => {
  it('returns the one that is there and changes nothing', () => {
    const first = save();
    expect(first).toMatchObject({ alreadySaved: false, notApplied: [] });
    const before = [rows('memory_items'), rows('memory_versions'), rows('activity_logs'), rows('tasks')];

    const again = save();

    expect(again).toMatchObject({ success: true, alreadySaved: true, notApplied: [], item: { itemUid: first.item.itemUid } });
    expect(again.message).toContain('already saved');
    expect([rows('memory_items'), rows('memory_versions'), rows('activity_logs'), rows('tasks')]).toEqual(before);
  });

  it('sees through spaces, the casing of the project, and other ways to write a list', () => {
    const first = save();
    const again = save({ project: 'SHOP', title: ' Use Postgres ', nextSteps: [' Move the data', 'Tell the team '], tags: ['Database'] });
    expect(again).toMatchObject({ alreadySaved: true, notApplied: [], item: { itemUid: first.item.itemUid } });
  });

  it.each<[string, Partial<SaveMemoryInput>]>([
    ['project', { project: 'Blog' }],
    ['type', { memoryType: 'reference' }],
    ['title', { title: 'Use SQLite' }],
    ['subject', { subject: 'Storage' }],
    ['summary', { summary: 'We use SQLite.' }],
    ['full text', { content: 'It is smaller.' }],
    ['missing full text', { content: undefined }],
    ['next steps', { nextSteps: ['Move the data'] }],
    ['order of the next steps', { nextSteps: ['Tell the team', 'Move the data'] }],
    ['status', { status: 'resolved', openLoop: false }],
  ])('saves a new one with another %s', (_, change) => {
    const first = save();
    const second = save(change);
    expect(second).toMatchObject({ alreadySaved: false });
    expect(second.item.itemUid).not.toBe(first.item.itemUid);
  });

  it.each<[string, (itemUid: string) => unknown]>([
    ['changed', (itemUid) => vault.updateMemory(itemUid, { summary: 'We use SQLite.' })],
    ['closed', (itemUid) => vault.resolveLoop({ itemUid, outcome: 'fixed' })],
    ['archived', (itemUid) => vault.archiveMemory(itemUid)],
  ])('saves a new one when the first was %s since', (_, change) => {
    const first = save();
    change(first.item.itemUid);
    expect(save()).toMatchObject({ alreadySaved: false });
  });

  it.each<[string, Partial<SaveMemoryInput>]>([
    ['tags', { tags: ['database', 'backend'] }],
    ['keywords', { keywords: ['sql'] }],
    ['relatedFiles', { relatedFiles: ['src/schema.ts'] }],
    ['relatedItemIds', { relatedItemIds: ['vm_other'] }],
    ['priority', { priority: 'low' }],
    ['routineType', { routineType: 'planning' }],
    ['status', { status: 'promoted' }],
    ['openLoop', { openLoop: true }],
  ])('names %s that the first one lacks', (field, change) => {
    const first = save({ openLoop: false });
    const again = save({ openLoop: false, ...change });
    expect(again).toMatchObject({ alreadySaved: true, notApplied: [field], item: { itemUid: first.item.itemUid } });
    expect(read(first.item.itemUid)).toMatchObject({ tags: first.item.tags, priority: 'high', promoted: false, openLoop: false });
  });

  it('names nothing when the first one has more, such as tags from AI or a promotion', () => {
    const { itemUid } = save().item;
    vault.updateMemory(itemUid, { tags: ['database', 'from-ai'] });
    vault.promoteMemory(itemUid);
    expect(save({ priority: undefined, tags: undefined })).toMatchObject({ alreadySaved: true, notApplied: [] });
    expect(save({ status: 'promoted' })).toMatchObject({ alreadySaved: true, notApplied: [] });
  });

  it('tries the file again when that could not be written', () => {
    const folder = join(root, 'projects', 'shop', 'decisions');
    rmSync(folder, { recursive: true });
    writeFileSync(folder, 'in the way');
    expect(save()).toMatchObject({ alreadySaved: false, filePending: true });
    expect(save()).toMatchObject({ alreadySaved: true, filePending: true });

    rmSync(folder);
    mkdirSync(folder);
    expect(save()).toMatchObject({ alreadySaved: true, filePending: false });
  });
});

describe('closing the same loop again', () => {
  const close = (itemUid: string, resolutionNote?: string, outcome: 'fixed' | 'obsolete' = 'fixed') =>
    vault.resolveLoop({ itemUid, outcome, resolutionNote })!;

  it.each([['with a note', 'Moved on Friday.\nAll is well.'], ['without a note', undefined]])('changes nothing %s', (_, note) => {
    const { itemUid } = save().item;
    const first = close(itemUid, note);
    const before = [rows('memory_items'), rows('memory_versions'), rows('activity_logs')];

    expect(close(itemUid, note)).toEqual(first);
    expect(close(itemUid)).toEqual(first);
    expect([rows('memory_items'), rows('memory_versions'), rows('activity_logs')]).toEqual(before);
  });

  it('adds another note', () => {
    const { itemUid } = save().item;
    close(itemUid, 'Moved on Friday.');
    close(itemUid, 'Moved');
    expect(read(itemUid).content).toMatch(/Moved on Friday\.[^]*Moved$/);
  });

  it('changes the outcome when that is another one', () => {
    const { itemUid } = save().item;
    close(itemUid, 'Moved on Friday.');
    expect(close(itemUid, 'Moved on Friday.', 'obsolete').outcome).toBe('obsolete');
  });

  it('closes a loop that was opened again since', () => {
    const { itemUid } = save().item;
    close(itemUid, 'Moved on Friday.');
    vault.updateMemory(itemUid, { status: 'active' });
    expect(close(itemUid, 'Moved on Friday.').status).toBe('resolved');
  });

  it('counts as closed in a batch, unless something else is asked for', () => {
    const [done, other] = [save().item.itemUid, save({ title: 'Other' }).item.itemUid];
    const items = [done, other].map((itemUid) => ({ itemUid, outcome: 'fixed' as const, resolutionNote: 'Moved.' }));
    vault.resolveLoopBatch({ items: [items[0]!] });
    const before = read(done);

    expect(vault.resolveLoopBatch({ items })).toMatchObject({ resolved: [done, other], failed: [] });
    expect(read(done)).toEqual(before);
    expect(vault.resolveLoopBatch({ items: [{ itemUid: done, outcome: 'obsolete' }] }).failed)
      .toMatchObject([{ itemUid: done, reason: 'not_open_loop' }]);
  });
});
