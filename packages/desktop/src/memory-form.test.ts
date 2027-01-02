import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '@the-vault/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userActions } from '../electron/user-actions.js';
import { buildDraft, changedFields, type MemoryDraft } from './memory-form.js';

let root: string;
let vault: Vault;
let uid: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-memory-form-'));
  vault = new Vault(root);
  vault.initialize();
  vault.createProject({ name: 'Shop', description: 'A shop', projectType: 'work_project', canonicalRoot: root });
  uid = vault.saveMemory({
    title: 'Login fix', project: 'Shop', memoryType: 'decision', subject: 'login', summary: 'Use cookies.',
    content: 'The long story.', tags: ['auth'], keywords: ['login'], nextSteps: ['Ship it'],
    routineType: 'debugging', relatedItemIds: ['vm_other'], relatedFiles: ['src/a, b.ts', 'src/login.ts'],
  }).item.itemUid;
});

afterEach(() => {
  vault.close();
  rmSync(root, { recursive: true, force: true });
});

const memory = () => vault.getMemoryDetail(uid)!;
const fill = (changes: Partial<MemoryDraft>) => changedFields(memory(), { ...buildDraft(memory()), ...changes });

describe('what the form sends', () => {
  it('is nothing when nothing was changed, even for a path with a comma', () => {
    expect(fill({})).toEqual({});
    expect(fill({ title: ' Login fix ', tagsText: 'auth, ', nextStepsText: 'Ship it\n\n' })).toEqual({});
  });

  it.each<[Partial<MemoryDraft>, object]>([
    [{ title: 'Login' }, { title: 'Login' }],
    [{ subject: 'sessions' }, { subject: 'sessions' }],
    [{ summary: 'Use tokens.' }, { summary: 'Use tokens.' }],
    [{ content: '' }, { content: null }],
    [{ status: 'resolved' }, { status: 'resolved' }],
    [{ priority: 'high' }, { priority: 'high' }],
    [{ routineType: '' }, { routineType: null }],
    [{ tagsText: 'auth, web' }, { tags: ['auth', 'web'] }],
    [{ keywordsText: '' }, { keywords: [] }],
    [{ nextStepsText: 'Ship it\nTell Ana' }, { nextSteps: ['Ship it', 'Tell Ana'] }],
    [{ openLoop: true }, { openLoop: true }],
    [{ relatedItemIdsText: '' }, { relatedItemIds: [] }],
    [{ relatedFilesText: 'src/login.ts' }, { relatedFiles: ['src/login.ts'] }],
  ])('is only what was changed: %j', (changes, sent) => {
    expect(fill(changes)).toEqual(sent);
  });
});

it('keeps what an agent did while the form was open', () => {
  const before = memory();
  const form = buildDraft(before);
  vault.updateMemory(uid, { summary: 'Use tokens, because cookies failed.' }, 'codex');
  vault.resolveLoop({ itemUid: uid, outcome: 'fixed' }, 'codex');

  userActions(vault).updateMemory(uid, changedFields(before, { ...form, tagsText: 'auth, web' }));

  expect(memory()).toMatchObject({
    tags: ['auth', 'web'], summary: 'Use tokens, because cookies failed.', status: 'resolved', outcome: 'fixed',
  });
});
