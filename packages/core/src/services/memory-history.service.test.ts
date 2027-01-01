// ============================================================================
// Vault — Memory History Tests
// Text is never overwritten without a trace, whoever writes it.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDatabase, getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import { countMemoryVersions, getMemoryVersion, listMemoryVersions, signLatestVersion } from './memory-history.service.js';

let root: string;
let vault: Vault;
let uid: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-history-'));
  vault = new Vault(root);
  vault.initialize();
  vault.createProject({ name: 'Shop', projectType: 'work_project', description: 'Shop', canonicalRoot: root });
  uid = vault.saveMemory({
    title: 'Database choice', project: 'Shop', memoryType: 'decision', subject: 'database', summary: 'Use SQLite.',
    content: 'It needs no server.', keywords: ['sqlite'], tags: ['db'], nextSteps: ['Write the schema'],
    relatedFiles: ['src/db.ts'],
  }).item.itemUid;
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const db = () => getDatabase(join(root, 'registry', 'vault.db'));
const versions = () => listMemoryVersions(db(), uid);

/** As a Vault process from before the history would do it. */
function write(column: string, value: string | number | null): void {
  getRawDatabase()!.prepare(`UPDATE memory_items SET ${column} = ? WHERE item_uid = ?`).run(value, uid);
}

describe('an old version', () => {
  it.each([
    ['title', 'title', 'Storage choice'],
    ['subject', 'subject', 'storage'],
    ['summary', 'summary', 'Use Postgres.'],
    ['content', 'content', 'It scales.'],
    ['next_steps_json', 'nextSteps', '[]'],
    ['keywords_json', 'keywords', '["postgres"]'],
    ['tags_json', 'tags', '["storage"]'],
    ['related_files_json', 'relatedFiles', '[]'],
  ])('is kept when %s changes, by whatever program', (column, field, value) => {
    write(column, value);
    expect(versions()).toEqual([
      { versionId: expect.any(Number), replacedAt: expect.stringMatching(/^\d{4}-.*Z$/), replacedBy: null, changed: [field] },
    ]);
  });

  it.each([
    ['status', 'stale'], ['priority', 'high'], ['promoted', 1], ['use_count', 4], ['project', 'Shop'],
    ['summary', 'Use SQLite.'],
  ])('is not kept when only %s is written and no text changes', (column, value) => {
    write(column, value);
    expect(versions()).toEqual([]);
  });

  it('holds the whole text, also when later edits changed other parts', () => {
    write('summary', 'Use Postgres.');
    write('tags_json', '["storage"]');
    write('summary', 'Use DuckDB.');

    const [third, second, first] = versions();
    expect(first!.changed).toEqual(['summary']);
    expect(getMemoryVersion(db(), uid, first!.versionId)!.text).toEqual({
      title: 'Database choice', subject: 'database', summary: 'Use SQLite.', content: 'It needs no server.',
      nextSteps: ['Write the schema'], keywords: ['sqlite'], tags: ['db'], relatedFiles: ['src/db.ts'],
    });
    expect(getMemoryVersion(db(), uid, second!.versionId)!.text).toMatchObject({ summary: 'Use Postgres.', tags: ['db'] });
    expect(getMemoryVersion(db(), uid, third!.versionId)!.text).toMatchObject({ summary: 'Use Postgres.', tags: ['storage'] });
  });

  it('remembers that there was no full text', () => {
    write('content', null);
    write('content', 'Written later.');

    const [withoutContent, original] = versions();
    expect(withoutContent!.changed).toEqual(['content']);
    expect(getMemoryVersion(db(), uid, withoutContent!.versionId)!.text.content).toBeNull();
    expect(getMemoryVersion(db(), uid, original!.versionId)!.text.content).toBe('It needs no server.');
  });

  it('belongs to one memory only', () => {
    write('summary', 'Use Postgres.');
    expect(getMemoryVersion(db(), 'vm_other', versions()[0]!.versionId)).toBeNull();
    expect(getMemoryVersion(db(), uid, 999)).toBeNull();
    expect(countMemoryVersions(db(), uid)).toBe(1);
  });

  it('goes with its memory', () => {
    write('summary', 'Use Postgres.');
    getRawDatabase()!.prepare('DELETE FROM memory_items WHERE item_uid = ?').run(uid);
    expect(getRawDatabase()!.prepare('SELECT COUNT(*) AS n FROM memory_versions').get()).toEqual({ n: 0 });
  });
});

describe('who replaced it', () => {
  it('is added to the version of this change only', () => {
    write('summary', 'Use Postgres.'); // by an old process, which leaves no name
    const before = versions()[0]!.versionId;
    write('title', 'Storage choice');

    signLatestVersion(db(), uid, before, 'codex');
    expect(versions().map(({ replacedBy }) => replacedBy)).toEqual(['codex', null]);
  });

  it('is not put on an older version when the change left none', () => {
    write('summary', 'Use Postgres.');
    signLatestVersion(db(), uid, versions()[0]!.versionId, 'codex');
    expect(versions()[0]!.replacedBy).toBeNull();
  });
});

it('starts for a vault from before the history once it is opened', () => {
  getRawDatabase()!.exec(`
    DROP TRIGGER memory_items_keep_version;
    DROP TRIGGER memory_items_forget_versions;
    DROP TABLE memory_versions;
  `);
  vault.reset();
  vault = new Vault(root);
  vault.initialize();

  write('summary', 'Use Postgres.');
  expect(versions()).toHaveLength(1);
});
