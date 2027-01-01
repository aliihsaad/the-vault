// ============================================================================
// Vault — Save Service Tests
// A save adds one memory and changes nothing else.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import type { SaveMemoryInput } from '../types/index.js';

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-save-'));
  vault = new Vault(root);
  vault.initialize();
  vault.createProject({ name: 'Shop', projectType: 'work_project', description: 'Shop', canonicalRoot: root });
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const save = (input: Partial<SaveMemoryInput> = {}) => vault.saveMemory({
  title: 'Refresh token expiry', project: 'Shop', memoryType: 'summary', subject: 'Auth session',
  summary: 'Users were logged out in the middle of an order, because the refresh token expired after 15 minutes.',
  ...input,
}).item;

/** What runs in the background after a save has done its work by then. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

const everythingAbout = (itemUid: string) => {
  const raw = getRawDatabase()!;
  return {
    record: raw.prepare('SELECT * FROM memory_items WHERE item_uid = ?').get(itemUid),
    versions: raw.prepare('SELECT count(*) FROM memory_versions WHERE item_uid = ?').pluck().get(itemUid),
    log: raw.prepare('SELECT action_type, message FROM activity_logs WHERE target_item_id = ?').all(itemUid),
    links: raw.prepare('SELECT * FROM memory_links WHERE ? IN (source_item_id, target_item_id)').all(itemUid),
  };
};

it('leaves a memory alone when a later one says nearly the same', async () => {
  const older = save();
  await settle();
  const before = everythingAbout(older.itemUid);

  const newer = save({ title: 'Refresh token expiry fixed', summary: `${older.summary} It now lives for 30 days.` });
  await settle();

  expect(everythingAbout(older.itemUid)).toEqual(before);
  expect(vault.getMemoryDetail(newer.itemUid)!.relatedItemIds).toEqual([]);
  expect(everythingAbout(newer.itemUid).links).toEqual([]);
});

it('queues no work, however short the summary', async () => {
  for (const title of ['One', 'Two', 'Three']) save({ title, subject: title, summary: `${title} is short.` });
  await settle();
  expect(getRawDatabase()!.prepare('SELECT count(*) FROM tasks').pluck().get()).toBe(0);
});
