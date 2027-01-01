// ============================================================================
// Vault — Putting an Old Version Back
// A normal edit: what it replaces can be put back as well.
// ============================================================================

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import type { SaveMemoryInput } from '../types/index.js';

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-restore-'));
  vault = new Vault(root);
  vault.initialize();
  vault.createProject({ name: 'Shop', projectType: 'work_project', description: 'Shop', canonicalRoot: root });
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const save = (extra: Partial<SaveMemoryInput> = {}) => vault.saveMemory({
  title: 'Database choice', project: 'Shop', memoryType: 'decision', subject: 'database', summary: 'Use SQLite.',
  content: 'It needs no server.', keywords: ['sqlite'], tags: ['db'], relatedFiles: ['src/db.ts'], ...extra,
}).item.itemUid;
const detail = (uid: string) => vault.getMemoryDetail(uid)!;
const versionIds = (uid: string) => vault.getMemoryHistory(uid)!.versions.map(({ versionId }) => versionId);

it('brings back the whole text, in the record and in the file', () => {
  const uid = save();
  const { title, subject, summary, content, nextSteps, keywords, tags, relatedFiles } = detail(uid);
  vault.updateMemory(uid, {
    title: 'Storage', subject: 'storage', summary: 'Use Postgres.', content: null, nextSteps: ['Move'],
    keywords: [], tags: ['storage'], relatedFiles: [],
  });

  const restored = vault.restoreMemoryVersion(uid, versionIds(uid)[0]!, 'codex')!;

  const text = { title, subject, summary, content, nextSteps, keywords, tags, relatedFiles };
  expect(restored).toMatchObject({ ...text, filePending: false });
  expect([...restored.restored].sort()).toEqual(Object.keys(text).sort());
  expect(detail(uid)).toMatchObject(text);
  expect(readFileSync(detail(uid).vaultPath!, 'utf-8')).toContain('It needs no server.');
});

it('can be undone, and says who did it', () => {
  const uid = save();
  vault.updateMemory(uid, { summary: 'Use Postgres.' }, 'codex');
  const [first] = versionIds(uid);

  vault.restoreMemoryVersion(uid, first!, 'claude-code');

  const [undone] = vault.getMemoryHistory(uid)!.versions;
  expect(undone).toMatchObject({ replacedBy: 'claude-code', changed: ['summary'] });
  expect(vault.getMemoryVersion(uid, undone!.versionId)!.text.summary).toBe('Use Postgres.');
  expect(vault.getRecentLogs(1, { actionType: 'update' })[0]).toMatchObject({
    sourceClient: 'claude-code', targetItemId: uid, message: expect.stringContaining('Put back'),
    metadata: { versionId: first },
  });

  vault.restoreMemoryVersion(uid, undone!.versionId);
  expect(detail(uid).summary).toBe('Use Postgres.');
});

it('does not reopen a closed loop, or undo anything but text', () => {
  const uid = save({ nextSteps: ['Write the schema'] });
  vault.updateMemory(uid, { nextSteps: ['Write the schema', 'Ship it'], priority: 'high' });
  const [version] = versionIds(uid);
  vault.resolveLoop({ itemUid: uid, outcome: 'fixed', resolutionNote: 'Done in May.' });

  vault.restoreMemoryVersion(uid, version!);

  expect(detail(uid)).toMatchObject({
    nextSteps: ['Write the schema'], status: 'resolved', outcome: 'fixed', priority: 'high',
  });
  expect(vault.countOpenLoops().total).toBe(0);
});

it('changes nothing when the memory says that already', () => {
  const uid = save();
  vault.updateMemory(uid, { summary: 'Use Postgres.' });
  const [version] = versionIds(uid);
  vault.restoreMemoryVersion(uid, version!);
  const before = detail(uid);

  const again = vault.restoreMemoryVersion(uid, version!)!;

  expect(again.restored).toEqual([]);
  expect(again.updatedAt).toBe(before.updatedAt);
  expect(versionIds(uid)).toHaveLength(2);
});

describe('what it refuses', () => {
  it('a version the memory does not have, and says which it has', () => {
    const [uid, other] = [save(), save({ title: 'Other' })];
    vault.updateMemory(uid, { summary: 'Use Postgres.' });
    vault.updateMemory(other, { summary: 'Something else.' });
    const [own] = versionIds(uid);
    const [foreign] = versionIds(other);

    expect(() => vault.restoreMemoryVersion(uid, foreign!)).toThrow(new RegExp(`no version ${foreign}.*${own}`));
    expect(detail(uid).summary).toBe('Use Postgres.');
  });

  it('a memory that has never changed', () => {
    expect(() => vault.restoreMemoryVersion(save(), 1)).toThrow(/has never been changed/);
  });

  it('next steps in a brain, and nothing changes', () => {
    vault.createProject({ name: 'claude-code-brain', projectType: 'brain_context', memoryPurpose: 'Lessons.' });
    const uid = save({ nextSteps: ['Write the schema'] });
    vault.updateMemory(uid, { nextSteps: [], summary: 'Use Postgres.' });
    const [version] = versionIds(uid);
    moveToBrain(uid);

    expect(() => vault.restoreMemoryVersion(uid, version!)).toThrow(/next steps/i);
    expect(detail(uid).summary).toBe('Use Postgres.');
  });
});

it('knows no history of a memory that is not there', () => {
  expect(vault.getMemoryHistory('vm_none')).toBeNull();
  expect(vault.getMemoryVersion('vm_none', 1)).toBeNull();
  expect(vault.restoreMemoryVersion('vm_none', 1)).toBeNull();
});

it('says in the detail how many older versions there are', () => {
  const uid = save();
  expect(detail(uid)).toMatchObject({ olderVersions: 0 });
  vault.updateMemory(uid, { summary: 'Use Postgres.' });
  expect(detail(uid)).toMatchObject({ olderVersions: 1 });
  expect(detail(uid)).not.toHaveProperty('fileContent');
});

/** Converting a project is for the user, and refuses open loops. This is after it. */
function moveToBrain(uid: string): void {
  getRawDatabase()!.prepare("UPDATE memory_items SET project = 'claude-code-brain' WHERE item_uid = ?").run(uid);
}
