import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '@the-vault/core';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { similarMemoryCandidates } from '../electron/similar-memories.js';

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-similar-'));
  vault = new Vault(root);
  vault.initialize();
  vault.saveMemory({ title: 'Shop note', project: 'Shop', memoryType: 'session', subject: 'note', summary: 'A note.' });
});

afterEach(() => {
  vault.close();
  rmSync(root, { recursive: true, force: true });
});

it('compares a new memory with its own project, however the name is typed', () => {
  expect(similarMemoryCandidates(vault, 'shop', 10).map((item) => item.title)).toEqual(['Shop note']);
});

it('finds nothing similar in a project that does not exist yet, instead of failing', () => {
  expect(similarMemoryCandidates(vault, 'Brand new', 10)).toEqual([]);
});

it('compares with every project when none is named', () => {
  expect(similarMemoryCandidates(vault, '', 10)).toHaveLength(1);
});

it.each(['archived', 'pending_delete'] as const)('leaves out a memory that is %s', (status) => {
  const [note] = vault.findMemory({ project: 'Shop' });
  vault.updateMemory(note!.itemUid, { status });
  expect(similarMemoryCandidates(vault, 'Shop', 10)).toEqual([]);
});
