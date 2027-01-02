// ============================================================================
// Vault — Memory Record Tests
// One damaged memory may cost its own lists, but never another memory.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import type { SaveMemoryInput } from '../types/index.js';

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-record-'));
  vault = new Vault(root);
  vault.initialize();
  vault.createProject({ name: 'Shop', projectType: 'work_project', description: 'A shop.', canonicalRoot: root });
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const CHECKOUT = {
  title: 'Checkout retries failed payments',
  subject: 'checkout retries',
  summary: 'The checkout retries a failed payment twice before it gives up.',
};
const save = (changes: Partial<SaveMemoryInput> = {}) =>
  vault.saveMemory({ ...CHECKOUT, project: 'Shop', memoryType: 'summary', ...changes });

/** Writes a list as a very old or damaged vault may have it. */
function store(column: string, itemUid: string, value: string): void {
  getRawDatabase()!.prepare(`UPDATE memory_items SET ${column} = ? WHERE item_uid = ?`).run(value, itemUid);
}

describe('a memory whose lists are not JSON', () => {
  let itemUid: string;

  beforeEach(() => {
    itemUid = save({ nextSteps: ['x'], keywords: ['x'] }).item.itemUid;
    store('next_steps_json', itemUid, 'Call the bank');
    store('keywords_json', itemUid, '["payments"');
  });

  it('opens, with plain text as its next step', () => {
    expect(vault.getMemoryDetail(itemUid)).toMatchObject({ ...CHECKOUT, nextSteps: ['Call the bank'], keywords: [] });
  });

  it('does not stop a recall', async () => {
    const pack = await vault.recallContext({ project: 'Shop', queryText: 'checkout retries payment' });
    expect(pack.topMatches.map(({ item }) => item.itemUid)).toEqual([itemUid]);
  });

  it('does not stop a similar memory from being saved', () => {
    const { success, mayReplace } = save({ summary: `${CHECKOUT.summary} The customer gets a mail.` });
    expect(success).toBe(true);
    expect(mayReplace.map((older) => older.itemUid)).toEqual([itemUid]);
  });
});
