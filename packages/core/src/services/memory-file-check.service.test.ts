// ============================================================================
// Vault — Memory File Check Tests
// Files that are missing, misplaced, behind, changed or ahead of the database.
// ============================================================================

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDatabase, getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import { renderMemoryFile } from './file.service.js';
import { claimFileCheck, finishFileCheck } from './memory-file-check.service.js';
import { getMemoryVersion, listMemoryVersions } from './memory-history.service.js';
import type { FileCheckResult, MemoryItem, SaveMemoryInput } from '../types/index.js';

const NOTHING = { found: [], written: [], setAside: [], takenIn: [], added: [], left: [], waiting: [], searchRepaired: false };
const DAY_MS = 24 * 60 * 60 * 1000;

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-check-')).replace(/\\/g, '/');
  open();
  for (const name of ['Shop', 'Storefront']) {
    vault.createProject({ name, projectType: 'work_project', description: name, canonicalRoot: root });
  }
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

function open(): void {
  vault = new Vault(root);
  vault.initialize();
}

function save(title = 'Zebra migration', changes: Partial<SaveMemoryInput> = {}): MemoryItem {
  return vault.saveMemory({
    title, project: 'Shop', memoryType: 'decision', subject: title, summary: 'Summary.', content: 'Details.', ...changes,
  }).item;
}

const db = () => getDatabase(join(root, 'registry', 'vault.db'));
const read = (itemUid: string) => vault.getMemoryDetail(itemUid, { countUse: false })!;
const textOf = (path: string) => readFileSync(path, 'utf-8');
const replacedFiles = () => {
  const folder = join(root, 'backups', 'replaced-files');
  return existsSync(folder) ? readdirSync(folder).map((name) => textOf(join(folder, name))) : [];
};
const run = (sql: string, ...values: unknown[]) => getRawDatabase()!.prepare(sql).run(...values);

/** Writes a file that is old enough to be looked at. */
function place(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  const earlier = new Date(Date.now() - DAY_MS);
  utimesSync(path, earlier, earlier);
  return path;
}

/** What the checks logged, newest first. */
const checkLogs = () => vault.getRecentLogs(200, { sourceClient: 'system' })
  .filter(({ message }) => message?.startsWith('Checked the files'));

/** Runs the check, and sees that it leaves everything in order. */
async function check(): Promise<FileCheckResult> {
  const result = await vault.checkMemoryFiles();
  const logged = checkLogs();

  const { left, ...again } = await vault.checkMemoryFiles();
  const { left: nothingLeft, ...nothing } = NOTHING;
  expect(again).toMatchObject(nothing);
  expect(nothingLeft).toEqual([]);
  expect(left).toEqual(result.left);
  expect(checkLogs()).toEqual(logged);
  return result;
}

describe('a memory and its file', () => {
  it('are left alone when they agree, and nothing is logged', async () => {
    save();
    save('Yak');
    expect(await check()).toEqual({ ...NOTHING, checked: 2 });
    expect(checkLogs()).toEqual([]);
  });

  it('come together again when the file is somewhere else in the vault', async () => {
    const { itemUid, vaultPath } = save();
    // What a merge that was refused left behind in v0.7.0.
    const misplaced = vaultPath!.replace('/shop/', '/storefront/');
    mkdirSync(dirname(misplaced), { recursive: true });
    renameSync(vaultPath!, misplaced);

    expect(await check()).toMatchObject({ ...NOTHING, found: [itemUid] });

    expect(read(itemUid).vaultPath).toBe(vaultPath);
    expect(textOf(vaultPath!)).toContain('# Zebra migration');
    expect(existsSync(misplaced)).toBe(false);
  });

  it.each<[string, (path: string) => void]>([
    ['gone', (path) => rmSync(path)],
    ['empty', (path) => writeFileSync(path, '')],
    ['behind its memory', (path) => writeFileSync(path, textOf(path).replace('Summary.', 'First summary.'))],
    ['the same except for its header', (path) => writeFileSync(path, textOf(path).replace('priority: normal', 'priority: low'))],
    ['the same except for its line ends', (path) => writeFileSync(path, textOf(path).replace(/\n/g, '\r\n'))],
  ])('agree again when the file is %s, with nothing to set aside', async (_, change) => {
    const { itemUid, vaultPath } = save('Zebra migration', { summary: 'First summary.' });
    vault.updateMemory(itemUid, { summary: 'Summary.' });
    change(vaultPath!);

    expect(await check()).toMatchObject({ ...NOTHING, written: [itemUid] });
    expect(textOf(vaultPath!)).toBe(renderMemoryFile(read(itemUid)));
    expect(replacedFiles()).toEqual([]);
  });

  it('agree again when someone changed the file, whose text is kept', async () => {
    const { itemUid, vaultPath } = save();
    const changed = textOf(vaultPath!).replace('Details.', 'My own details.');
    writeFileSync(vaultPath!, changed);

    const result = await check();

    expect(result).toMatchObject({ written: [itemUid], setAside: [expect.stringContaining('/backups/replaced-files/')] });
    expect(textOf(result.setAside[0]!)).toBe(changed);
    expect(textOf(vaultPath!)).toBe(renderMemoryFile(read(itemUid)));
  });

  it('each get a file of their own when two records name the same one', async () => {
    const [mine, other] = [save(), save('Yak')];
    run('UPDATE memory_items SET vault_path = ? WHERE item_uid = ?', mine.vaultPath, other.itemUid);
    rmSync(other.vaultPath!);

    expect(await check()).toMatchObject({ written: [other.itemUid], setAside: [] });

    expect(textOf(read(mine.itemUid).vaultPath!)).toContain('# Zebra migration');
    expect(textOf(read(other.itemUid).vaultPath!)).toContain('# Yak');
  });

  it('do not stop the check when the file can not be read', async () => {
    const [broken, gone] = [save(), save('Yak')];
    rmSync(broken.vaultPath!);
    mkdirSync(broken.vaultPath!);
    rmSync(gone.vaultPath!);

    expect(await check()).toMatchObject({
      checked: 2,
      written: [gone.itemUid],
      left: [{ path: broken.vaultPath, reason: expect.stringContaining('read') }],
    });
  });

  it('are tried again later when the file can not be written', async () => {
    const { itemUid, vaultPath } = save();
    rmSync(dirname(vaultPath!), { recursive: true });
    writeFileSync(dirname(vaultPath!), 'in the way');

    expect(await vault.checkMemoryFiles()).toMatchObject({ written: [], waiting: [vaultPath] });

    rmSync(dirname(vaultPath!));
    expect(await check()).toMatchObject({ written: [itemUid], waiting: [] });
  });
});

describe('a file that is newer than its memory', () => {
  /** Puts an older database back, as the README tells to do. */
  function restoreAfter(changes: () => void): void {
    const file = join(root, 'registry', 'vault.db');
    vault.close();
    copyFileSync(file, join(root, 'backup.db'));
    open();
    changes();
    vault.close();
    copyFileSync(join(root, 'backup.db'), file);
    open();
  }

  /** What a file can bring back. */
  const essence = ({ id, accessCount, useCount, lastAccessedAt, ...item }: MemoryItem) => ({ ...item });

  it('brings back everything after a backup was restored', async () => {
    const [edited, closed, archived, deleted, untouched] = ['Edited', 'Closed', 'Archived', 'Deleted', 'Untouched']
      .map((title) => save(title, { nextSteps: ['Ship it'] }).itemUid) as [string, string, string, string, string];
    let added = '';
    const before: Array<ReturnType<typeof essence>> = [];
    await new Promise((resolve) => setTimeout(resolve, 5));

    restoreAfter(() => {
      vault.updateMemory(edited, {
        title: 'Edited twice', summary: 'New summary.', content: null as never, tags: ['a', 'b'], priority: 'high', routineType: 'testing',
      });
      vault.promoteMemory(edited);
      vault.updateMemory(untouched, { snoozedUntil: '2099-01-01' });
      vault.resolveLoop({ itemUid: closed, outcome: 'wont_fix', resolutionNote: 'Not now.' });
      vault.archiveMemory(archived);
      vault.archiveMemory(deleted);
      vault.deleteMemories({ itemUids: [deleted], actor: vault.userActor('test') });
      added = save('Added', { relatedItemIds: [edited], relatedFiles: ['src/a.ts'], sourceSessionId: 's1' }).itemUid;
      before.push(...[edited, closed, archived, untouched, added].map((uid) => essence(read(uid))));
      place(read(added).vaultPath!, textOf(read(added).vaultPath!));
    });
    expect(vault.getMemoryDetail(added)).toBeNull();

    const result = await check();

    expect(result).toMatchObject({ written: [deleted], added: [added], setAside: [], left: [], waiting: [] });
    expect([...result.found].sort()).toEqual([edited, archived].sort());
    expect([...result.takenIn].sort()).toEqual([edited, closed, archived, untouched].sort());
    expect([edited, closed, archived, untouched, added].map((uid) => essence(read(uid)))).toEqual(before);

    const [version] = listMemoryVersions(db(), edited);
    expect(getMemoryVersion(db(), edited, version!.versionId)!.text).toMatchObject({ title: 'Edited', content: 'Details.' });
  });

  it('is not trusted when its text does not match its header', async () => {
    const { itemUid, vaultPath } = save();
    const changed = textOf(vaultPath!)
      .replace(/^updated_at: .*$/m, "updated_at: '2099-01-01T00:00:00.000Z'")
      .replace('# Zebra migration', '# Something else');
    writeFileSync(vaultPath!, changed);

    expect(await check()).toMatchObject({ takenIn: [], written: [itemUid], setAside: [expect.any(String)] });
    expect(read(itemUid).title).toBe('Zebra migration');
    expect(replacedFiles()).toEqual([changed]);
  });
});

describe('a file that belongs to no memory', () => {
  /** The file of a memory whose record never made it into the database. */
  function orphan(title = 'Yak', changes: Partial<SaveMemoryInput> = {}): { itemUid: string; path: string } {
    const { itemUid, vaultPath } = save(title, changes);
    run('DELETE FROM memory_items WHERE item_uid = ?', itemUid);
    run('DELETE FROM activity_logs WHERE target_item_id = ?', itemUid);
    place(vaultPath!, textOf(vaultPath!));
    return { itemUid, path: vaultPath! };
  }

  it('becomes a memory again', async () => {
    const { itemUid, path } = orphan('Yak', { nextSteps: ['Ship it'], openLoop: true, tags: ['zoo'] });
    expect(await check()).toMatchObject({ ...NOTHING, added: [itemUid] });
    expect(read(itemUid)).toMatchObject({
      title: 'Yak', summary: 'Summary.', content: 'Details.', nextSteps: ['Ship it'], tags: ['zoo'], vaultPath: path,
    });
    expect(vault.countOpenLoops({}).total).toBe(1);
  });

  it('becomes a memory again when v0.7.0 wrote it for a promoted one', async () => {
    const { itemUid, path } = orphan();
    place(path, textOf(path).replace('status: active', 'status: promoted').replace('promoted: false', 'promoted: true'));
    expect(await check()).toMatchObject({ added: [itemUid] });
    expect(read(itemUid)).toMatchObject({ status: 'active', promoted: true });
  });

  it.each<[string, RegExp, () => string]>([
    ['it was never one', /isn't a memory/, () => place(`${root}/projects/shop/plans/notes.md`, 'My notes.\n')],
    ['its header is broken', /isn't a memory/, () => place(`${root}/projects/shop/plans/broken.md`, '---\n: [broken\n---\nText\n')],
    ['its header lacks something', /isn't a memory/, () => {
      const { path } = orphan();
      return place(path, textOf(path).replace(/^subject: .*\n/m, ''));
    }],
    ['its text does not match its header', /header/, () => {
      const { path } = orphan();
      return place(path, textOf(path).replace('# Yak', '# Something else'));
    }],
    ['its memory was deleted', /deleted/, () => {
      const { itemUid, vaultPath } = save('Yak');
      const text = textOf(vaultPath!);
      vault.archiveMemory(itemUid);
      vault.deleteMemories({ itemUids: [itemUid], actor: vault.userActor('test') });
      return place(vaultPath!, text);
    }],
    ['its project does not exist', /Zoo/, () => {
      const { path } = orphan();
      return place(path, textOf(path).replace('project: Shop', 'project: Zoo'));
    }],
    ['it is a copy', /copy/, () => {
      const { vaultPath } = save('Yak');
      return place(vaultPath!.replace('.md', ' (copy).md'), textOf(vaultPath!));
    }],
    ['the same memory was saved again', /same memory/, () => {
      const { path } = orphan();
      save('Yak');
      return path;
    }],
    ['the same memory was saved again and closed since', /same memory/, () => {
      const { path } = orphan('Yak', { nextSteps: ['Ship it'] });
      vault.resolveLoop({ itemUid: save('Yak', { nextSteps: ['Ship it'] }).itemUid, outcome: 'fixed', resolutionNote: 'Done.' });
      return path;
    }],
  ])('stays where it is when %s, and the log says so once', async (_, reason, make) => {
    const path = make();
    const text = textOf(path);

    const result = await check();

    expect(result).toMatchObject({ ...NOTHING, left: [{ path, reason: expect.stringMatching(reason) }] });
    expect(textOf(path)).toBe(text);
    expect(checkLogs()).toMatchObject([{ message: expect.stringContaining('Left 1 file alone.') }]);
  });

  it('waits while it is brand-new, because an older Vault may still be saving it', async () => {
    const { path, itemUid } = orphan();
    writeFileSync(path, textOf(path));
    expect(await vault.checkMemoryFiles()).toMatchObject({ added: [], left: [] });
    place(path, textOf(path));
    expect(await vault.checkMemoryFiles()).toMatchObject({ added: [itemUid] });
  });
});

describe('the daily run', () => {
  const now = Date.parse('2027-01-10T12:00:00.000Z');

  it('belongs to one process a day', () => {
    expect(claimFileCheck(db(), now)).toBe(true);
    finishFileCheck(db(), now);
    expect(claimFileCheck(db(), now + DAY_MS - 1)).toBe(false);
    expect(claimFileCheck(db(), now + DAY_MS)).toBe(true);
  });

  it('is taken over when the process that ran it ended too soon', () => {
    expect(claimFileCheck(db(), now)).toBe(true);
    expect(claimFileCheck(db(), now + 9 * 60_000)).toBe(false);
    expect(claimFileCheck(db(), now + 10 * 60_000)).toBe(true);
  });

  const maintain = () => vault.startMaintenance(() => {}, { firstCheckMs: 5, intervalMs: 60_000 });

  it('happens after the start, and not again at the next one', async () => {
    const { vaultPath } = save();
    rmSync(vaultPath!);
    maintain();
    await vi.waitFor(() => expect(existsSync(vaultPath!)).toBe(true));
    await vi.waitFor(() => expect(vault.getSetting('memory_file_check')).toMatchObject({ done: true }));

    vault.close();
    open();
    rmSync(vaultPath!);
    maintain();
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(existsSync(vaultPath!)).toBe(false);
  });

  it('happens right away after an older database was put back', async () => {
    finishFileCheck(db(), Date.now());
    const file = join(root, 'registry', 'vault.db');
    vault.close();
    copyFileSync(file, join(root, 'backup.db'));
    open();
    const { itemUid, vaultPath } = save();
    place(vaultPath!, textOf(vaultPath!));
    vault.close();
    copyFileSync(join(root, 'backup.db'), file);

    open();
    vault.getLatest(); // an agent is at work before the check begins
    vault.updateMemory(save('Yak').itemUid, { priority: 'high' });
    maintain();

    await vi.waitFor(() => expect(vault.getMemoryDetail(itemUid, { countUse: false })).not.toBeNull(), 5_000);
  });

  it('stops when the vault is closed', async () => {
    const { vaultPath } = save();
    rmSync(vaultPath!);
    maintain();
    vault.close();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(existsSync(vaultPath!)).toBe(false);
    open();
  });
});
