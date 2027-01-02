// ============================================================================
// Vault — Recall Check Tests
// The questions that were really asked, asked again. It only reads.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import type { RecallCheck, RecallQuery } from '../types/index.js';

let root: string;
let vault: Vault;
let printer: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-check-')).replace(/\\/g, '/');
  vault = new Vault(root);
  vault.initialize();
  for (const name of ['Shop', 'Blog']) {
    vault.createProject({ name, projectType: 'work_project', description: name, canonicalRoot: `${root}/${name}` });
  }
  printer = vault.saveMemory({
    title: 'Label printer', project: 'Shop', memoryType: 'reference', subject: 'Zebra printer', summary: 'Prints labels for parcels.',
  }).item.itemUid;
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const ask = (queryText: string, query: RecallQuery = {}) => vault.recallContext({ project: 'Shop', queryText, ...query });
const count = ({ questions, strong, weak, none }: RecallCheck) => [questions, strong, weak, none];

/** A row as v0.7.0 wrote it. */
function logAsBefore(query: unknown, timestamp = '2026-10-01T08:00:00.000Z'): void {
  getRawDatabase()!.prepare(`
    INSERT INTO activity_logs (timestamp, source_client, project, action_type, status, latency_ms, ai_used, message, metadata_json)
    VALUES (?, 'system', 'Shop', 'recall', 'success', 12, 0, 'Recalled 1 items from 1 candidates', ?)
  `).run(timestamp, typeof query === 'string' ? query : JSON.stringify({
    query, totalCandidates: 1, topScore: 61.5, resultCount: 1, enriched: false, relatedCount: 0, proactiveCount: 1,
    topMatches: [{ itemUid: printer, score: 61.5, reasons: ['same project'] }],
  }));
}

describe('checking recall with the questions from the activity log', () => {
  it('counts how well each one is answered, and names those without a clear answer', async () => {
    await ask('zebra printer');
    await ask('refunds for wholesale customers of the printer', { keywords: ['money back'] });
    await ask('bluetooth');

    const check = vault.checkRecall();
    expect(count(check)).toEqual([3, 1, 1, 1]);
    expect(check.unclear).toEqual([
      { project: 'Shop', question: 'bluetooth', keywords: [], match: 'none', note: expect.stringContaining('bluetooth') },
      {
        project: 'Shop', question: 'refunds for wholesale customers of the printer', keywords: ['money back'],
        match: 'weak', note: expect.stringContaining('Nothing saved clearly answers this.'),
      },
    ]);
  });

  it('asks the vault as it is now', async () => {
    await ask('bluetooth');
    vault.saveMemory({ title: 'Bluetooth scanner', project: 'Shop', memoryType: 'reference', subject: 'Scanner', summary: 'Pairs by itself.' });
    expect(count(vault.checkRecall())).toEqual([1, 1, 0, 0]);
  });

  it('asks the same words only once in a project', async () => {
    await ask('zebra printer');
    await ask('Printer: Zebra?');
    await ask('zebra', { project: 'shop', keywords: ['printer'] });
    await ask('zebra printer', { project: 'Blog' });
    await ask('zebra printer', { project: undefined });
    expect(count(vault.checkRecall())).toEqual([3, 2, 0, 1]);
  });

  it('knows the log of v0.7.0', () => {
    logAsBefore({ project: 'Shop', keywords: ['zebra'], queryText: 'printer', limit: 10 });
    logAsBefore({ project: 'Shop', subject: 'parcels', limit: 100 });
    expect(count(vault.checkRecall())).toEqual([2, 2, 0, 0]);
  });

  it('leaves out what says nothing about the search', async () => {
    await ask('');
    await ask('what did we do');
    await ask(`open ${printer}`);
    await ask('printer', { project: 'Gone' });
    logAsBefore('not JSON');
    logAsBefore('{}');
    logAsBefore({ project: 7, queryText: ['printer'] });
    expect(vault.checkRecall()).toEqual({ questions: 0, strong: 0, weak: 0, none: 0, unclear: [], reported: { right: 0, wrong: [] } });
  });

  it('checks one project, in any casing, and refuses an unknown one', async () => {
    await ask('zebra');
    await ask('printer', { project: 'Blog' });
    expect(count(vault.checkRecall({ project: 'shop' }))).toEqual([1, 1, 0, 0]);
    expect(() => vault.checkRecall({ project: 'Shoop' })).toThrow('Did you mean "Shop"?');
  });

  it('takes the latest questions when there are more than asked for', () => {
    logAsBefore({ project: 'Shop', queryText: 'older' }, '2026-10-01T08:00:00.000Z');
    logAsBefore({ project: 'Shop', queryText: 'newest' }, '2026-10-03T08:00:00.000Z');
    logAsBefore({ project: 'Shop', queryText: 'newest' }, '2026-10-02T09:00:00.000Z');
    logAsBefore({ project: 'Shop', queryText: 'newer' }, '2026-10-02T08:00:00.000Z');
    expect(vault.checkRecall({ limit: 2 }).unclear.map(({ question }) => question)).toEqual(['newest', 'newer']);
  });

  it('changes nothing', async () => {
    await ask('zebra printer');
    await ask('bluetooth');
    const changes = () => getRawDatabase()!.prepare('SELECT total_changes()').pluck().get();
    const before = changes();
    vault.checkRecall();
    expect(changes()).toBe(before);
  });
});
