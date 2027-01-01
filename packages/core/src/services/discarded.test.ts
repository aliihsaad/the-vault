// ============================================================================
// Vault — Discarded Memory Tests
// What is archived or waiting for deletion shows up only where it is asked for.
// ============================================================================

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { STATUS_VALUES } from '../rules/controlled-values.js';
import type { SaveMemoryInput } from '../types/index.js';
import { Vault } from '../vault.js';
import { isDiscarded } from './discarded.js';

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-discarded-'));
  vault = new Vault(root);
  vault.initialize();
  vault.createProject({ name: 'Shop', projectType: 'work_project', description: 'Shop.', canonicalRoot: join(root, 'shop') });
  vault.createProject({ name: 'Blog', projectType: 'work_project', description: 'Blog.', canonicalRoot: join(root, 'blog') });
});

afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

function save(title: string, overrides: Partial<SaveMemoryInput> = {}): string {
  return vault.saveMemory({
    title, project: 'Shop', memoryType: 'decision', subject: title, summary: `${title} summary`, ...overrides,
  }).item.itemUid;
}

function setStatus(uid: string, status: string): void {
  getRawDatabase()!.prepare('UPDATE memory_items SET status = ? WHERE item_uid = ?').run(status, uid);
}

it('means archived or waiting for deletion', () => {
  expect(STATUS_VALUES.filter((status) => isDiscarded({ status }))).toEqual(['archived', 'pending_delete']);
});

describe.each(['archived', 'pending_delete'])('a memory that is %s', (status) => {
  let discarded: string;
  let kept: string;

  beforeEach(() => {
    discarded = save('Zebra migration', { summary: 'Moves the stripes to the new database.' });
    kept = save('Zebra crossing', { relatedItemIds: [discarded] });
    setStatus(discarded, status);
  });

  const question = 'Zebra migration of the stripes database';
  const titles = async (project: string) => {
    const pack = await vault.recallContext({ project, queryText: question });
    return [...pack.topMatches, ...pack.crossProject ?? []].map(({ item }) => item.title);
  };

  it('was recalled before, also from another project', async () => {
    setStatus(discarded, 'active');
    expect(await titles('Shop')).toEqual(['Zebra migration', 'Zebra crossing']);
    expect(await titles('Blog')).toEqual(['Zebra migration']);
  });

  it('is not recalled, neither directly nor as a related memory', async () => {
    const pack = await vault.recallContext({ project: 'Shop', queryText: question });
    expect(pack.topMatches.map(({ item }) => item.itemUid)).toEqual([kept]);
    expect(pack.related).toEqual([]);
    expect(await titles('Blog')).toEqual([]);
  });

  it('is not recalled when it is promoted, either', async () => {
    getRawDatabase()!.prepare('UPDATE memory_items SET promoted = 1 WHERE item_uid = ?').run(discarded);
    expect(await titles('Shop')).toEqual(['Zebra crossing']);
    expect(await titles('Blog')).toEqual([]);
  });

  it('is recalled when someone names it', async () => {
    const pack = await vault.recallContext({ project: 'Shop', queryText: `What was ${discarded} about?` });
    expect(pack.topMatches[0]!.item.itemUid).toBe(discarded);
  });

  it('is not among the latest, which are still as many as asked for', () => {
    const older = save('Older');
    getRawDatabase()!.prepare("UPDATE memory_items SET created_at = '2026-01-01' WHERE item_uid = ?").run(older);
    expect(vault.getLatest('Shop', 2).map(({ itemUid }) => itemUid)).toEqual([kept, older]);
    expect(vault.getLatest(undefined, 2).map(({ itemUid }) => itemUid)).toEqual([kept, older]);
  });

  it('is not a duplicate of anything', async () => {
    const again = save('Zebra migration');
    expect((await vault.executeDuplicateDetection(again)).matches.map(({ itemUid }) => itemUid)).not.toContain(discarded);
  });

  it('does not count in a project review', async () => {
    save('Third');
    setStatus(kept, status);
    vault.setSetting('agent.project_maintenance.enabled', true);
    vault.setSetting('agent.project_maintenance.min_items_for_review', 2);
    expect((await vault.executeProjectReview('Shop')).skipReason).toBe('below_item_threshold');
  });

  it('is still found by a search, with its status', () => {
    expect(vault.findMemory({ project: 'Shop', subject: 'Zebra migration' }))
      .toMatchObject([{ itemUid: discarded, status }]);
  });
});

describe('the clean-up', () => {
  it.each([
    ['stale', (uid: string) => vault.markMemoryStale(uid)],
    ['pending_delete', (uid: string) => vault.markMemoryPendingDelete(uid)],
  ] as const)('writes %s to the file as well', (status, mark) => {
    const uid = save('Forgotten', { content: 'Body stays.' });
    expect(mark(uid)).toMatchObject({ status });

    const file = readFileSync(vault.getMemoryDetail(uid)!.vaultPath!, 'utf-8');
    expect(file).toContain(`status: ${status}`);
    expect(file).toContain('Body stays.');
  });
});
