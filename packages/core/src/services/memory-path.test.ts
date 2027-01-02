// ============================================================================
// Vault — Memory Path Tests
// A memory's file is in the vault that is open, whatever the record says.
// ============================================================================

import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';

let base: string;
let root: string;
let vault: Vault;

beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'vault-path-')).replace(/\\/g, '/');
  root = `${base}/first`;
  open();
  vault.createProject({ name: 'Shop', projectType: 'work_project', description: 'Shop', canonicalRoot: base });
});

afterEach(() => {
  vault.reset();
  rmSync(base, { recursive: true, force: true });
});

function open(): void {
  vault = new Vault(root);
  vault.initialize();
}

function save(title = 'Zebra migration') {
  return vault.saveMemory({
    title, project: 'Shop', memoryType: 'decision', subject: title, summary: 'Summary', content: 'Details.',
  }).item;
}

const pathOf = (itemUid: string) => vault.getMemoryDetail(itemUid, { countUse: false })!.vaultPath!;

function record(itemUid: string, path: string): void {
  getRawDatabase()!.prepare('UPDATE memory_items SET vault_path = ? WHERE item_uid = ?').run(path, itemUid);
}

/** The vault folder is now somewhere else, as after copying it to another computer. */
function moveVault(): void {
  vault.close();
  renameSync(root, `${base}/second`);
  root = `${base}/second`;
  open();
}

describe('a vault that moved', () => {
  it('finds, renames, closes, archives and deletes its files where they are now', () => {
    const { itemUid, vaultPath } = save();
    moveVault();
    expect(pathOf(itemUid)).toBe(vaultPath!.replace('/first/', '/second/'));

    const renamed = vault.updateMemory(itemUid, { title: 'Yak' })!;
    expect(renamed.vaultPath).toBe(vaultPath!.replace('/first/', '/second/').replace('zebra-migration', 'yak'));
    expect(readFileSync(renamed.vaultPath!, 'utf-8')).toContain('# Yak');

    const archived = vault.archiveMemory(itemUid)!;
    expect(archived.vaultPath).toContain('/second/projects/shop/archive/');
    expect(existsSync(archived.vaultPath!)).toBe(true);

    vault.deleteMemories({ itemUids: [itemUid], actor: vault.userActor('test') });
    expect(existsSync(archived.vaultPath!)).toBe(false);
    expect(existsSync(`${base}/first`)).toBe(false);
  });

  it('works on the copy when the old folder is still there', () => {
    const { itemUid, vaultPath } = save();
    vault.close();
    cpSync(root, `${base}/second`, { recursive: true });
    root = `${base}/second`;
    open();

    vault.updateMemory(itemUid, { summary: 'Changed in the copy.' });

    expect(readFileSync(vaultPath!, 'utf-8')).not.toContain('Changed in the copy.');
    expect(readFileSync(pathOf(itemUid), 'utf-8')).toContain('Changed in the copy.');
  });

  it.each(['C:/Users/Someone/Vault', 'C:\\Users\\Someone\\Vault'])('understands paths from Windows: %s', (windowsRoot) => {
    const { itemUid, vaultPath } = save();
    const separator = windowsRoot.includes('\\') ? '\\' : '/';
    record(itemUid, `${windowsRoot}${vaultPath!.slice(root.length)}`.replace(/\//g, separator));
    const here = readdirSync('.');

    expect(pathOf(itemUid)).toBe(vaultPath);
    expect(vault.updateMemory(itemUid, { summary: 'Changed here.' })!.vaultPath).toBe(vaultPath);
    expect(readFileSync(vaultPath!, 'utf-8')).toContain('Changed here.');
    expect(readdirSync('.')).toEqual(here);
  });

  it("never takes a name that another memory's old path stands for", () => {
    const [mine, other] = [save('Zebra'), save('Yak')];
    const wanted = mine.vaultPath!.replace('zebra', 'lion');
    record(other.itemUid, wanted.replace(root, 'C:/Vault'));

    expect(vault.updateMemory(mine.itemUid, { title: 'Lion' })!.vaultPath).toBe(wanted.replace('-lion-', '-lion-2-'));
  });
});

describe('the place of a file', () => {
  it('follows archiving and restoring', () => {
    const { itemUid, vaultPath } = save();
    expect(vault.archiveMemory(itemUid)!.vaultPath).toBe(vaultPath!.replace('/decisions/', '/archive/'));
    expect(vault.markMemoryPendingDelete(itemUid)!.vaultPath).toBe(vaultPath!.replace('/decisions/', '/archive/'));
    expect(vault.updateMemory(itemUid, { status: 'active' })!.vaultPath).toBe(vaultPath);
    expect(existsSync(vaultPath!)).toBe(true);
    expect(readdirSync(dirname(vaultPath!).replace('decisions', 'archive'))).toEqual([]);
  });

  it('is the archive, too, when the status is set by an update', () => {
    const { itemUid, vaultPath } = save();
    expect(vault.updateMemory(itemUid, { status: 'archived' })!.vaultPath).toBe(vaultPath!.replace('/decisions/', '/archive/'));
  });

  it('keeps a name that Vault did not make', () => {
    const { itemUid, vaultPath } = save();
    const own = join(dirname(vaultPath!), 'my-plan.md');
    renameSync(vaultPath!, own);
    record(itemUid, own);
    expect(vault.updateMemory(itemUid, { title: 'Yak' })!.vaultPath).toBe(own.replace(/\\/g, '/'));
  });

  it('is in the vault again when a file from elsewhere is gone', () => {
    const { itemUid } = save();
    record(itemUid, `${base}/elsewhere/notes.md`);
    const { vaultPath } = vault.updateMemory(itemUid, { summary: 'New.' })!;
    expect(vaultPath).toMatch(new RegExp(`^${root}/projects/shop/decisions/.*-zebra-migration-.{8}\\.md$`));
    expect(existsSync(vaultPath!)).toBe(true);
    expect(existsSync(`${base}/elsewhere`)).toBe(false);
  });

  it('stays outside the vault while the file is there', () => {
    const { itemUid } = save();
    const elsewhere = `${base}/elsewhere/notes.md`;
    mkdirSync(dirname(elsewhere));
    writeFileSync(elsewhere, '');
    record(itemUid, elsewhere);
    expect(vault.updateMemory(itemUid, { title: 'Yak' })!.vaultPath).toBe(elsewhere);
    expect(readFileSync(elsewhere, 'utf-8')).toContain('# Yak');
  });
});
