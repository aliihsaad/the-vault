// ============================================================================
// Vault — Database Connection Tests
// ============================================================================

import Database from 'better-sqlite3';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Vault } from '../vault.js';

describe('adding columns to an old vault', () => {
  let root: string;
  let dbPath: string;
  let vault: Vault;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vault-connection-'));
    dbPath = join(root, 'registry', 'vault.db');
    vault = new Vault(root);
    vault.initialize();
    vault.close();

    const db = new Database(dbPath);
    db.exec('ALTER TABLE memory_items DROP COLUMN use_count');
    db.close();
  });

  afterEach(() => {
    vault.reset();
    rmSync(root, { recursive: true, force: true });
  });

  function countColumns(): number {
    const db = new Database(dbPath, { readonly: true });
    try {
      return (db.pragma('table_info(memory_items)') as Array<{ name: string }>)
        .filter(({ name }) => name === 'use_count').length;
    } finally {
      db.close();
    }
  }

  it('opens while another process is adding the same column', async () => {
    const other = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      const db = new (require(workerData.driver))(workerData.dbPath);
      db.exec('BEGIN IMMEDIATE; ALTER TABLE memory_items ADD COLUMN use_count INTEGER NOT NULL DEFAULT 0');
      parentPort.postMessage('added, not committed');
      setTimeout(() => { db.exec('COMMIT'); db.close(); }, 300);
    `, {
      eval: true,
      workerData: { dbPath, driver: createRequire(import.meta.url).resolve('better-sqlite3') },
    });
    const closed = once(other, 'exit');
    await once(other, 'message');

    expect(() => vault.initialize()).not.toThrow();

    await closed;
    expect(countColumns()).toBe(1);
  });

  it('changes nothing when a later step of the upgrade fails', () => {
    const db = new Database(dbPath);
    // The last step adds triggers to this table, which a view can't have.
    db.exec('DROP TABLE migration_ledger; CREATE VIEW migration_ledger AS SELECT 1 AS id');
    db.close();

    expect(() => vault.initialize()).toThrow('migration_ledger');

    expect(countColumns()).toBe(0);
  });
});

describe('creating a new vault', () => {
  it('waits for another process that is creating it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'vault-connection-'));
    const dbPath = join(root, 'registry', 'vault.db');
    mkdirSync(join(root, 'registry'));
    const other = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      const db = new (require(workerData.driver))(workerData.dbPath);
      db.exec('BEGIN IMMEDIATE; CREATE TABLE first (id INTEGER)');
      parentPort.postMessage('writing, not committed');
      setTimeout(() => { db.exec('COMMIT'); db.close(); }, 300);
    `, { eval: true, workerData: { dbPath, driver: createRequire(import.meta.url).resolve('better-sqlite3') } });
    const closed = once(other, 'exit');
    await once(other, 'message');
    const vault = new Vault(root);

    expect(() => vault.initialize()).not.toThrow();

    await closed;
    vault.close();
    const db = new Database(dbPath, { readonly: true });
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    db.close();
    vault.reset();
    rmSync(root, { recursive: true, force: true });
  });
});

describe('building the search index of an old vault', () => {
  it('leaves it to one of the processes that start at once', async () => {
    const root = mkdtempSync(join(tmpdir(), 'vault-connection-'));
    const vault = new Vault(root);
    vault.initialize();
    vault.createProject({ name: 'Shop', projectType: 'work_project', description: 'Shop', canonicalRoot: root });
    vault.saveMemory({ title: 'The zebra', project: 'Shop', memoryType: 'summary', subject: 'zebra', summary: 'Stripes.' });
    vault.close();
    const dbPath = join(root, 'registry', 'vault.db');
    const db = new Database(dbPath);
    db.exec(`DROP TRIGGER memory_items_index_new; DROP TRIGGER memory_items_index_changed;
      DROP TRIGGER memory_items_index_deleted; DROP TABLE memory_search;`);

    // Another process is building it, and has not finished.
    const other = new Worker(`
      const { parentPort, workerData } = require('node:worker_threads');
      const db = new (require(workerData.driver))(workerData.dbPath);
      db.exec(\`BEGIN IMMEDIATE; CREATE VIRTUAL TABLE memory_search USING fts5(title, content='memory_items', content_rowid='id');\`);
      parentPort.postMessage('created, not committed');
      setTimeout(() => { db.exec('COMMIT'); db.close(); }, 300);
    `, { eval: true, workerData: { dbPath, driver: createRequire(import.meta.url).resolve('better-sqlite3') } });
    const closed = once(other, 'exit');
    await once(other, 'message');

    expect(() => vault.initialize()).not.toThrow();

    await closed;
    // What the other one made is still there, with the one column it had.
    expect(db.pragma('table_info(memory_search)')).toHaveLength(1);
    db.close();
    vault.reset();
    rmSync(root, { recursive: true, force: true });
  });
});
