// ============================================================================
// Vault — Memory File Queue Tests
// A file follows its record, and only what belongs to Vault changes in it.
// ============================================================================

import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDatabase, getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import { updateMemoryFileHeader } from './file.service.js';
import { listFileJobs, queueFiles, runFileQueue, type FileJob } from './memory-file-queue.service.js';

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-files-'));
  vault = new Vault(root);
  vault.initialize();
  for (const name of ['Shop', 'Storefront']) {
    vault.createProject({ name, projectType: 'work_project', description: name, canonicalRoot: root });
  }
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const db = () => getDatabase(join(root, 'registry', 'vault.db'));

function save(title = 'Zebra migration') {
  return vault.saveMemory({
    title, project: 'Shop', memoryType: 'decision', subject: title, summary: 'Summary', content: 'Details.',
  }).item;
}

function run(jobs: FileJob[]) {
  queueFiles(db(), jobs);
  return runFileQueue(db(), jobs);
}

/** Moves the record only, as a merge does before the files follow. */
function moveRecord(itemUid: string): void {
  getRawDatabase()!.prepare("UPDATE memory_items SET project = 'Storefront' WHERE item_uid = ?").run(itemUid);
}

const pathOf = (itemUid: string) => vault.getMemoryDetail(itemUid, { countUse: false })!.vaultPath!;

describe('an ID with dashes in a file name', () => {
  const IDS = ['a-b-c-d-', '-abcdefg', 'abcd--ef'];

  function saveAs(id: string) {
    const item = save();
    const path = item.vaultPath!.replace(/.{8}\.md$/, `${id}.md`);
    renameSync(item.vaultPath!, path);
    getRawDatabase()!.prepare('UPDATE memory_items SET vault_path = ? WHERE item_uid = ?').run(path, item.itemUid);
    return { itemUid: item.itemUid, path };
  }

  it.each(IDS)('stays whole when the memory gets a new title: %s', (id) => {
    const { itemUid, path } = saveAs(id);
    vault.updateMemory(itemUid, { title: 'Yak' });
    expect(pathOf(itemUid)).toBe(path.replace('zebra-migration', 'yak'));
  });

  it.each(IDS)('stays whole when the file needs a free name: %s', (id) => {
    const { itemUid, path } = saveAs(id);
    const taken = path.replace('/shop/', '/storefront/');
    mkdirSync(dirname(taken), { recursive: true });
    writeFileSync(taken, 'Something else.');
    moveRecord(itemUid);

    run([{ kind: 'follow', itemUid }]);

    expect(pathOf(itemUid)).toBe(taken.replace(`migration-${id}`, `migration-2-${id}`));
  });
});

describe('the header of a file', () => {
  it('changes without touching anything else', () => {
    const { vaultPath } = save();
    const before = readFileSync(vaultPath!, 'utf-8');
    writeFileSync(vaultPath!, `${before.replace('---\n', '---\nmy_field: mine\n')}\n\n   My own note.\n\n\n`);

    updateMemoryFileHeader(vaultPath!, { project: 'Storefront' });

    expect(readFileSync(vaultPath!, 'utf-8')).toBe(
      `${before.replace('---\n', '---\nmy_field: mine\n').replace('project: Shop', 'project: Storefront')}\n\n   My own note.\n\n\n`,
    );
  });

  it('stays the same when repeated', () => {
    const { vaultPath } = save();
    updateMemoryFileHeader(vaultPath!, { project: 'Storefront' });
    const once = readFileSync(vaultPath!, 'utf-8');
    updateMemoryFileHeader(vaultPath!, { project: 'Storefront' });
    expect(readFileSync(vaultPath!, 'utf-8')).toBe(once);
  });

  it.each(['No header here.\n', '---\n: [broken\n---\nText\n'])('is left alone when it can not be read: %j', (text) => {
    const { vaultPath } = save();
    writeFileSync(vaultPath!, text);
    updateMemoryFileHeader(vaultPath!, { project: 'Storefront' });
    expect(readFileSync(vaultPath!, 'utf-8')).toBe(text);
  });
});

describe('a file that follows its record', () => {
  it('leaves the list once it moved', () => {
    const { itemUid } = save();
    moveRecord(itemUid);

    expect(run([{ kind: 'follow', itemUid }])).toEqual({ moved: 1, missing: 0, waiting: [] });
    expect(listFileJobs(db())).toEqual([]);
  });

  it("never takes a name another memory's record uses, even when that file is missing", () => {
    const [mine, other] = [save(), save()];
    const wanted = mine.vaultPath!.replace('/shop/', '/storefront/');
    getRawDatabase()!.prepare('UPDATE memory_items SET vault_path = ? WHERE item_uid = ?').run(wanted, other.itemUid);
    moveRecord(mine.itemUid);

    run([{ kind: 'follow', itemUid: mine.itemUid }]);

    expect(pathOf(mine.itemUid)).not.toBe(wanted);
    expect(existsSync(pathOf(mine.itemUid))).toBe(true);
  });

  it('is fine for a memory that is gone by now', () => {
    expect(run([{ kind: 'follow', itemUid: 'vm_gone' }])).toEqual({ moved: 0, missing: 0, waiting: [] });
  });

  it('stays where it is when it lives outside the project folders', () => {
    const { itemUid } = save();
    const elsewhere = join(root, 'notes.md');
    writeFileSync(elsewhere, readFileSync(pathOf(itemUid), 'utf-8'));
    getRawDatabase()!.prepare('UPDATE memory_items SET vault_path = ? WHERE item_uid = ?').run(elsewhere, itemUid);
    moveRecord(itemUid);

    run([{ kind: 'follow', itemUid }]);

    expect(pathOf(itemUid)).toBe(elsewhere);
    expect(readFileSync(elsewhere, 'utf-8')).toMatch(/^project: Storefront$/m);
  });

  it('works in a vault that itself lies in a folder called projects', () => {
    vault.reset();
    const nested = join(root, 'projects', 'shop', 'my-vault');
    mkdirSync(nested, { recursive: true });
    vault = new Vault(nested);
    vault.initialize();
    for (const name of ['Shop', 'Storefront']) {
      vault.createProject({ name, projectType: 'work_project', description: name, canonicalRoot: root });
    }
    const { itemUid, vaultPath } = save();
    moveRecord(itemUid);
    const nestedDb = getDatabase(join(nested, 'registry', 'vault.db'));
    queueFiles(nestedDb, [{ kind: 'follow', itemUid }]);
    runFileQueue(nestedDb, [{ kind: 'follow', itemUid }]);

    expect(pathOf(itemUid)).toBe(vaultPath!.replace('/my-vault/projects/shop/', '/my-vault/projects/storefront/'));
    expect(existsSync(pathOf(itemUid))).toBe(true);
  });
});

describe('a file that is removed', () => {
  it("stays when it is another memory's", () => {
    const [gone, other] = [save(), save()];

    run([{ kind: 'remove', itemUid: gone.itemUid, path: other.vaultPath! }]);

    expect(existsSync(other.vaultPath!)).toBe(true);
    expect(listFileJobs(db())).toEqual([]);
  });

  it('waits when it can not be removed, and is not asked for twice', () => {
    const path = join(root, 'projects', 'shop', 'decisions', 'folder.md');
    mkdirSync(join(path, 'inside'), { recursive: true });
    const job: FileJob = { kind: 'remove', itemUid: 'vm_gone', path };

    expect(run([job]).waiting).toEqual([path]);
    run([job]);
    expect(listFileJobs(db())).toEqual([job]);

    rmSync(path, { recursive: true });
    expect(run([job]).waiting).toEqual([]);
    expect(existsSync(dirname(path))).toBe(true);
  });
});
