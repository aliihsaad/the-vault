// ============================================================================
// Vault — Memory Search Tests
// What a question finds, how much of it a memory has, and that the index stays
// right whoever writes to the vault.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDatabase, getRawDatabase, openSqlite } from '../database/connection.js';
import { repairSearchIndex } from '../database/search-index.js';
import { Vault } from '../vault.js';
import { backupDatabaseIfDue } from './backup.service.js';
import {
  CLEAR_MATCH, countMatches, findUnknownWords, measureMatch, searchMemories, toSearchWords,
} from './memory-search.service.js';
import type { SaveMemoryInput } from '../types/index.js';

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-search-'));
  vault = new Vault(root);
  vault.initialize();
  for (const name of ['Shop', 'Blog']) {
    vault.createProject({ name, projectType: 'work_project', description: name, canonicalRoot: root });
  }
});

afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const db = () => getDatabase(join(root, 'registry', 'vault.db'));
const run = (sql: string, ...values: unknown[]) => getRawDatabase()!.prepare(sql).run(...values);

function save(title: string, changes: Partial<SaveMemoryInput> = {}): string {
  return vault.saveMemory({
    title, project: 'Shop', memoryType: 'summary', subject: 'note', summary: 'Nothing special.', ...changes,
  }).item.itemUid;
}

const search = (question: string, scope: Parameters<typeof searchMemories>[2] = {}) =>
  searchMemories(db(), toSearchWords(question), scope);
const find = (question: string, scope?: Parameters<typeof searchMemories>[2]) =>
  search(question, scope).map(({ itemUid }) => itemUid);

describe('the words of a question', () => {
  it.each([
    ['How do I keep the session cookie?', ['session', 'cookie']],
    ['Session session SESSION', ['session']],
    ['Café déjà VU', ['café', 'déjà', 'vu']],
    ['C:\\Users\\Mini/src/main.ts', ['c', 'users', 'mini', 'src', 'main', 'ts']],
    ['"quoted" AND foo* NEAR(bar) -baz', ['quoted', 'foo', 'near', 'bar', 'baz']],
    ['что было с оплатой', ['что', 'было', 'с', 'оплатой']],
    ['مشكلة الدفع', ['مشكلة', 'الدفع']],
    ["what's it, and why doesn't that work", ['work']],
    ['what did we do about that', []],
    ['?! … 🎉', []],
    ['', []],
  ])('of %j are %j', (question, words) => {
    expect(toSearchWords(question)).toEqual(words);
  });

  it('leave out the memory it names, and take lists and gaps', () => {
    expect(toSearchWords(undefined, ['login page', 'redirect'], 'recall vm_abcDEF0123456789 login'))
      .toEqual(['login', 'page', 'redirect', 'recall']);
  });

  it('are at most 100, the first ones', () => {
    const document = Array.from({ length: 5000 }, (_, index) => `word${index}`).join(' ');
    const words = toSearchWords(['cookie'], document);
    expect(words).toHaveLength(100);
    expect(words[0]).toBe('cookie');
  });
});

describe('searching', () => {
  it.each<[string, Partial<SaveMemoryInput> | string]>([
    ['title', 'The zebra'],
    ['subject', { subject: 'zebra' }],
    ['summary', { summary: 'About a zebra.' }],
    ['full text', { content: 'Only the full text has a zebra.' }],
    ['keywords', { keywords: ['zebra'] }],
    ['tags', { tags: ['zebra'] }],
    ['next steps', { nextSteps: ['Feed the zebra'] }],
    ['related files', { relatedFiles: ['src/zebra/index.ts'] }],
  ])('finds a word in the %s', (_, where) => {
    const uid = typeof where === 'string' ? save(where) : save('Note', where);
    save('Another note');
    expect(find('zebra')).toEqual([uid]);
  });

  it('finds other forms of a word, but not letters inside another one', () => {
    const promoting = save('Promoting memories');
    save('Checkout page');
    expect(find('promoted memory')).toEqual([promoting]);
    expect(find('the page is out of date, check')).not.toEqual([]);
    expect(find('out')).toEqual([]);
    expect(find('check')).toEqual([]);
  });

  it.each([
    '"unfinished zebra', 'zebra AND', 'zebra OR NOT', 'zebra*', 'NEAR(zebra', 'title:zebra', '{zebra}', '^zebra',
    "zebra'; DROP TABLE memory_items; --", 'zebra\0zebra', '+zebra -zebra', 'C:\\zebra\\', 'ZÉBRA',
  ])('takes %j as plain words', (question) => {
    const uid = save('The zebra');
    expect(find(question)).toEqual([uid]);
  });

  it.each([
    ['платежи', 'Платежи и возвраты'], ['перед оплатой', 'Сбой с оплатой'], ['الدفع', 'مشكلة الدفع'], ['हिन्दी', 'हिन्दी पाठ'],
    ['grosse', 'Gros, grosse'], ['cafe', 'Le café'], ['cafe\u0301', 'Le café'],
  ])(
    'finds %j in another language', (question, title) => {
      const uid = save(title);
      expect(find(question)).toEqual([uid]);
    },
  );

  it('puts a memory about it before one that mentions it', () => {
    const mentions = save('Release notes', { content: 'We also touched the login redirect, among many other things.' });
    const isAbout = save('Login redirect loop');
    expect(find('login redirect')).toEqual([isAbout, mentions]);
  });

  it('lets promoted and new decide only between memories that fit alike', () => {
    const old = save('Login redirect');
    const promoted = save('Login redirect, again');
    const other = save('Login page colours');
    run('UPDATE memory_items SET promoted = 1 WHERE item_uid IN (?, ?)', promoted, other);
    run("UPDATE memory_items SET title = 'Login redirect' WHERE item_uid = ?", promoted);
    run("UPDATE memory_items SET created_at = '2020-01-01T00:00:00.000Z' WHERE item_uid = ?", old);
    expect(find('login redirect')).toEqual([promoted, old, other]);
  });

  it('stays in its project, leaves one out, and never shows what was discarded', () => {
    const shop = save('The zebra');
    const blog = save('The zebra', { project: 'Blog' });
    const gone = save('The zebra, archived');
    vault.archiveMemory(gone);
    expect(find('zebra', { project: 'Shop' })).toEqual([shop]);
    expect(find('zebra', { notProject: 'Shop' })).toEqual([blog]);
    expect(find('zebra').sort()).toEqual([shop, blog].sort());
    expect(countMatches(db(), ['zebra'], { project: 'Shop' })).toBe(1);
  });

  it('gives no more than it is asked for, and can count them all', () => {
    for (let index = 0; index < 40; index += 1) save(`Zebra number ${index}`);
    expect(find('zebra')).toHaveLength(30);
    expect(searchMemories(db(), ['zebra'], {}, 5)).toHaveLength(5);
    expect(countMatches(db(), ['zebra', 'number'], {})).toBe(40);
  });

  it('finds nothing without words', () => {
    save('The zebra');
    expect(searchMemories(db(), [], {})).toEqual([]);
    expect(countMatches(db(), [], {})).toBe(0);
  });
});

describe('how much of the question a memory has', () => {
  const measure = (question: string, uid: string) => measureMatch(db(), toSearchWords(question), [uid]).get(uid)!;

  it('is all of it, a part, or nothing', () => {
    const uid = save('Login redirect loop');
    expect(measure('login redirect', uid)).toEqual({ share: 1, coverage: 1, matchedWords: ['login', 'redirect'] });
    expect(measure('login banana', uid).matchedWords).toEqual(['login']);
    expect(measure('login banana', uid).share).toBeLessThan(1);
    expect(measure('banana', uid)).toEqual({ share: 0, coverage: 0, matchedWords: [] });
  });

  it('counts rare words more', () => {
    const uid = save('Login redirect');
    for (let index = 0; index < 20; index += 1) save(`Login ${index}`);
    const common = measure('login banana', uid).share;
    const rare = measure('redirect banana', uid).share;
    expect(rare).toBeGreaterThan(common);
    expect(common).toBeLessThan(CLEAR_MATCH);
  });

  it('expects at most eight words, so that extra ones do no harm', () => {
    const uid = save('Session token expiry after login, renewal');
    for (let index = 0; index < 30; index += 1) save(`Filler ${index}`);
    const sixteen = `session token expiry login renewal ${Array.from({ length: 11 }, (_, index) => `extra${index}`).join(' ')}`;
    expect(measure(sixteen, uid).share).toBeGreaterThanOrEqual(CLEAR_MATCH);
    expect(measure(sixteen, uid).share).toBeLessThan(1);
    // A copy of a whole text has most of it, not only eight words.
    expect(measure(sixteen, uid).coverage).toBeLessThan(CLEAR_MATCH);
  });

  it('is enough with three words out of five, also in a vault with one memory', () => {
    const uid = save('Product photos in a bucket');
    expect(measure('product photos bucket pictures goods', uid).share).toBeGreaterThanOrEqual(CLEAR_MATCH);
    expect(measure('bucket pictures goods', uid).share).toBeLessThan(CLEAR_MATCH);
  });

  it('comes with each result', () => {
    const uid = save('Login redirect loop');
    expect(search('login redirect')).toEqual([
      { itemUid: uid, rank: expect.any(Number), share: 1, coverage: 1, matchedWords: ['login', 'redirect'] },
    ]);
  });

  it('says which words no memory of the project has', () => {
    save('Login redirect');
    save('Refunds', { project: 'Blog' });
    vault.archiveMemory(save('Vouchers'));
    const words = toSearchWords('login refunds vouchers');
    expect(findUnknownWords(db(), words, 'Shop')).toEqual(['refunds', 'vouchers']);
    expect(findUnknownWords(db(), words)).toEqual(['vouchers']);
  });
});

describe('the index', () => {
  const isRight = () => {
    run("INSERT INTO memory_search(memory_search, rank) VALUES ('integrity-check', 1)");
    return true;
  };

  it('follows every change, also one from other code', () => {
    const uid = save('The zebra');
    vault.updateMemory(uid, { title: 'The giraffe', content: 'Long neck.' });
    expect([find('zebra'), find('giraffe'), find('neck')]).toEqual([[], [uid], [uid]]);

    run("UPDATE memory_items SET summary = 'An ostrich' WHERE item_uid = ?", uid);
    expect(find('ostrich')).toEqual([uid]);

    run("UPDATE memory_items SET content = NULL WHERE item_uid = ?", uid);
    expect(find('neck')).toEqual([]);

    run('DELETE FROM memory_items WHERE item_uid = ?', uid);
    expect(find('ostrich')).toEqual([]);
    expect(isRight()).toBe(true);
  });

  /** As a vault was before this version. */
  function forgetIndex(): void {
    getRawDatabase()!.exec(`
      DROP TRIGGER memory_items_index_new; DROP TRIGGER memory_items_index_changed;
      DROP TRIGGER memory_items_index_deleted; DROP TABLE memory_search;
    `);
  }

  it('is made for a vault that had none', () => {
    const uid = save('The zebra');
    forgetIndex();
    vault.close();
    vault.initialize();
    expect(find('zebra')).toEqual([uid]);
    expect(isRight()).toBe(true);
  });

  it('is built again when it is wrong, and left alone when it is right', () => {
    const uid = save('The zebra');
    expect(repairSearchIndex(getRawDatabase()!)).toBe(false);

    run("INSERT INTO memory_search(memory_search) VALUES ('delete-all')");
    expect(find('zebra')).toEqual([]);
    expect(repairSearchIndex(getRawDatabase()!)).toBe(true);
    expect(find('zebra')).toEqual([uid]);
    expect(repairSearchIndex(getRawDatabase()!)).toBe(false);
  });

  it('is looked at by the daily check, which says so', async () => {
    const uid = save('The zebra');
    await vault.checkMemoryFiles();
    run("INSERT INTO memory_search(memory_search) VALUES ('delete-all')");

    expect(await vault.checkMemoryFiles()).toMatchObject({ searchRepaired: true });
    expect(find('zebra')).toEqual([uid]);
    expect(vault.getRecentLogs(5, { sourceClient: 'system' })[0]!.message).toContain('Built the search index again.');
    expect(await vault.checkMemoryFiles()).toMatchObject({ searchRepaired: false });
  });

  describe.each([
    ['is damaged', "UPDATE memory_search_data SET block = x'ffffffffffffffff' WHERE id = 10"],
    ['is empty', 'DELETE FROM memory_search_data'],
  ])('that %s', (_, damage) => {
    let uid: string;

    beforeEach(() => {
      uid = save('The zebra');
      getRawDatabase()!.unsafeMode(true).exec(damage);
      getRawDatabase()!.unsafeMode(false);
    });

    it.each<[string, () => unknown]>([
      ['a search', () => find('zebra')],
      ['a save', () => save('The giraffe')],
      ['an edit', () => vault.updateMemory(uid, { summary: 'An ostrich' })],
    ])('does not stop %s', (__, work) => {
      expect(work).not.toThrow();
      expect(find('zebra')).toEqual([uid]);
      expect(isRight()).toBe(true);
    });

    it('does not stop a deletion', () => {
      run("UPDATE memory_items SET status = 'archived' WHERE item_uid = ?", uid);
      expect(vault.deleteMemories({ itemUids: [uid], actor: vault.userActor('claude-code') }).deleted).toEqual([uid]);
      expect(isRight()).toBe(true);
    });

    it('does not stop the backup, which gets a good one', async () => {
      const path = await backupDatabaseIfDue(root, new Date('2026-12-24T10:00:00.000Z'));
      const copy = openSqlite(path!);
      expect(copy.pragma('quick_check(1)', { simple: true })).toBe('ok');
      expect(copy.prepare("SELECT count(*) FROM memory_search WHERE memory_search MATCH 'zebra'").pluck().get()).toBe(1);
      copy.close();
    });
  });
});
