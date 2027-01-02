// ============================================================================
// Vault — Passage Tests
// An answer is clear when the words of the question stand together, and it
// comes with the part of the full text that has them, word for word.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Vault } from '../vault.js';
import type { RecallQuery, SaveMemoryInput } from '../types/index.js';

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-passage-')).replace(/\\/g, '/');
  vault = new Vault(root);
  vault.initialize();
  for (const name of ['Shop', 'Blog']) {
    vault.createProject({ name, projectType: 'work_project', description: name, canonicalRoot: `${root}/${name}` });
  }
});

afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const save = (title: string, changes: Partial<SaveMemoryInput> = {}): string => vault.saveMemory({
  title, project: 'Shop', memoryType: 'summary', subject: title, summary: `About ${title}.`, ...changes,
}).item.itemUid;
const recall = (query: string | RecallQuery) =>
  vault.recallContext({ project: 'Shop', ...(typeof query === 'string' ? { queryText: query } : query) });
const first = async (query: string | RecallQuery) => (await recall(query)).topMatches[0]!;

/** Lines that have nothing to do with any question here. */
const filler = (lines: number) => Array.from({ length: lines }, (_, index) => `Line ${index} is about something else.`).join('\n');

describe('a clear answer', () => {
  it('has the words of the question in one place', async () => {
    save('Receipts', { content: `${filler(40)}\nThe zebra driver needs firmware 7.\n${filler(40)}` });
    expect(await recall('zebra firmware')).toMatchObject({ match: 'strong', topMatches: [{ isClear: true }] });
  });

  it('does not have them spread over a long text, and the note says so', async () => {
    save('Receipts', { content: `The zebra stands in the office.\n${filler(40)}\nThe router got new firmware.` });
    const pack = await recall('zebra firmware');
    expect(pack).toMatchObject({ match: 'weak', topMatches: [{ isClear: false, matchedWords: ['zebra', 'firmware'] }] });
    expect(pack.matchNote).toContain('The best result has these words, but not together in one place: zebra, firmware.');
  });

  it('can have some of them in the title, and the rest in the text', async () => {
    save('Zebra printer', { content: `${filler(40)}\nIts firmware is version 7.` });
    expect((await recall('zebra firmware')).match).toBe('strong');
  });

  it.each<[string, Partial<SaveMemoryInput>]>([
    ['the next steps', { nextSteps: ['Update the zebra firmware'] }],
    ['the file names', { relatedFiles: ['src/zebra/firmware.ts'] }],
  ])('can have them in %s', async (_, changes) => {
    save('Receipts', changes);
    expect((await recall('zebra firmware')).match).toBe('strong');
  });

  it('needs more than one word of a longer question', async () => {
    for (let index = 0; index < 60; index += 1) save(`Driver ${index}`);
    save('Zebra');
    expect(await recall('zebra driver')).toMatchObject({ match: 'weak' });
    expect((await recall('zebra')).match).toBe('strong');
  });

  it('can have the other words an agent adds instead', async () => {
    save('Session token', { summary: 'It expired after an hour.' });
    expect((await recall({ queryText: 'why do people get logged out', keywords: ['session', 'token', 'expired'] })).match).toBe('strong');
    expect((await recall({ keywords: ['session', 'token', 'cookie'] })).match).toBe('strong');
  });

  it('from another project follows the same rule', async () => {
    save('Receipts', { project: 'Blog', content: `The zebra stands in the office.\n${filler(40)}\nThe router got new firmware.` });
    expect((await recall('zebra firmware')).crossProject).toEqual([]);
    save('Printer', { project: 'Blog', content: `${filler(40)}\nThe zebra firmware is version 7.` });
    expect((await recall('zebra firmware')).crossProject).toMatchObject([{ item: { title: 'Printer' }, passage: expect.stringContaining('version 7') }]);
  });
});

describe('the passage', () => {
  it('is the part of the full text that has the words, word for word, and shows where it was cut', async () => {
    const content = `${filler(40)}\nThe clock may differ by 90 seconds, see SKEW in auth.ts.\n${filler(40)}`;
    save('Session fix', { content });
    const { passage } = await first('how much may the clock differ');
    expect(passage).toMatch(/^… .* …$/s);
    expect(passage).toContain('The clock may differ by 90 seconds, see SKEW in auth.ts.');
    expect(content).toContain(passage!.slice(2, -2));
    expect(passage!.length).toBeLessThan(750);
  });

  it('is the whole text when that is short', async () => {
    save('Session fix', { content: 'The clock may differ by 90 seconds.\nSee SKEW in auth.ts.' });
    expect((await first('clock')).passage).toBe('The clock may differ by 90 seconds.\nSee SKEW in auth.ts.');
  });

  it('is left out when the summary already has the same words', async () => {
    save('Session fix', { summary: 'The clock may differ by 90 seconds.', content: 'Long ago the clock was exact.' });
    expect((await first('clock')).passage).toBeUndefined();
  });

  it('brings what the summary lacks, even when another part repeats the summary', async () => {
    save('Session fix', {
      summary: 'The clock of the server differs.',
      content: `The server clock differs, the server clock.\n${filler(40)}\nThe tolerance is 90 seconds.`,
    });
    expect((await first('server clock tolerance')).passage).toContain('The tolerance is 90 seconds.');
  });

  it('never comes from a memory that was replaced', async () => {
    const old = save('Use MySQL', { content: 'The host offers MySQL for 5 euros.' });
    save('Use Postgres', { summary: 'For its JSON support.', supersedes: [old] });
    const match = await first('what does the host offer');
    expect(match).toMatchObject({ item: { title: 'Use Postgres' }, isClear: true });
    expect(match.passage).toBeUndefined();
  });

  it('does not cut a word, also in a text without lines or sentences', async () => {
    const content = `${'lorem '.repeat(300)}zebra ${'ipsum '.repeat(300)}`.trim();
    save('Receipts', { content });
    const { passage } = await first('zebra');
    expect(passage).toContain('zebra');
    expect(passage!.replace(/…/g, '').trim().split(/\s+/).filter((word) => !['lorem', 'zebra', 'ipsum'].includes(word))).toEqual([]);
    expect(passage!.length).toBeLessThan(750);
  });

  it('is found whatever the accents and endings', async () => {
    save('Printer', { content: `${filler(40)}\nÜberprüfung der Drucker am Montag. Replies are printed twice.` });
    expect((await first('uberprufung')).passage).toContain('Überprüfung');
    expect((await first('reply')).passage).toContain('Replies');
  });
});
