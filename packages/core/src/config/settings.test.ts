// ============================================================================
// Vault — Settings Tests
// ============================================================================

import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { expect, it } from 'vitest';
import { getDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import { getSetting, setSetting } from './settings.js';

it('saves a setting that another process adds at the same moment', async () => {
  const root = mkdtempSync(join(tmpdir(), 'vault-settings-'));
  const dbPath = join(root, 'registry', 'vault.db');
  const vault = new Vault(root);
  vault.initialize();
  const db = getDatabase(dbPath);

  const other = new Worker(`
    const { parentPort, workerData } = require('node:worker_threads');
    const db = new (require(workerData.driver))(workerData.dbPath);
    db.exec(\`BEGIN IMMEDIATE; INSERT INTO settings (key, value_json, updated_at) VALUES ('shared', '"theirs"', '2027-01-01T00:00:00.000Z')\`);
    parentPort.postMessage('added, not committed');
    setTimeout(() => { db.exec('COMMIT'); db.close(); }, 300);
  `, { eval: true, workerData: { dbPath, driver: createRequire(import.meta.url).resolve('better-sqlite3') } });
  const closed = once(other, 'exit');
  await once(other, 'message');

  expect(() => setSetting(db, 'shared', 'ours')).not.toThrow();

  await closed;
  expect(getSetting(db, 'shared')).toBe('ours');
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});
