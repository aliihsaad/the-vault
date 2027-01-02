// ============================================================================
// Vault — Memory Replacement Tests
// Which decision counts now, whatever happens to the ones before and after it.
// ============================================================================

import { mkdtempSync, readFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import type { MemoryUpdates, SaveMemoryInput, SaveMemoryResult } from '../types/index.js';

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-replace-')).replace(/\\/g, '/');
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

const run = (sql: string, ...values: unknown[]) => getRawDatabase()!.prepare(sql).run(...values);
const countMemories = () => getRawDatabase()!.prepare('SELECT count(*) FROM memory_items').pluck().get();

function saveResult(title: string, changes: Partial<SaveMemoryInput> = {}): SaveMemoryResult {
  return vault.saveMemory({
    title, project: 'Shop', memoryType: 'decision', subject: title, summary: `Summary of ${title}.`, ...changes,
  });
}
const save = (title: string, changes?: Partial<SaveMemoryInput>) => saveResult(title, changes).item.itemUid;
const update = (itemUid: string, updates: MemoryUpdates) => vault.updateMemory(itemUid, updates, 'codex');
const detail = (itemUid: string) => vault.getMemoryDetail(itemUid, { countUse: false })!;
/** Which memory counts now in the place of this one, or null when it counts itself. */
const replacedBy = (itemUid: string) => detail(itemUid).replacedBy?.itemUid ?? null;
const supersedes = (itemUid: string) => detail(itemUid).supersedes.map((older) => older.itemUid);

/** Use MySQL ← Use Postgres ← Use SQLite */
function saveChain(): [oldest: string, middle: string, newest: string] {
  const oldest = save('Use MySQL');
  const middle = save('Use Postgres', { supersedes: [oldest] });
  return [oldest, middle, save('Use SQLite', { supersedes: [middle] })];
}

describe('saying what a memory replaces', () => {
  it('when it is saved, which changes nothing in the old one', () => {
    const old = save('Use MySQL');
    const before = detail(old);
    const file = readFileSync(before.vaultPath!, 'utf-8');

    const current = save('Use Postgres', { supersedes: [old] });

    expect(detail(old)).toEqual({
      ...before, replacedBy: { itemUid: current, title: 'Use Postgres', createdAt: expect.any(String) },
    });
    expect(detail(current)).toMatchObject({
      replacedBy: null, supersedes: [{ itemUid: old, title: 'Use MySQL', createdAt: before.createdAt }],
    });
    expect(readFileSync(before.vaultPath!, 'utf-8')).toBe(file);
  });

  it('later, which can be changed and undone', () => {
    const [mysql, postgres, sqlite] = [save('Use MySQL'), save('Use Postgres'), save('Use SQLite')];

    update(sqlite, { supersedes: [mysql] });
    expect([replacedBy(mysql), replacedBy(postgres)]).toEqual([sqlite, null]);
    expect(vault.getRecentLogs(1)[0]).toMatchObject({
      sourceClient: 'codex', targetItemId: sqlite, message: 'Updated: updatedAt, supersedes', metadata: { supersedes: [mysql] },
    });

    update(sqlite, { supersedes: [postgres, mysql] });
    expect([replacedBy(mysql), replacedBy(postgres)]).toEqual([sqlite, sqlite]);

    update(sqlite, { summary: 'Something else.' });
    expect(supersedes(sqlite).sort()).toEqual([mysql, postgres].sort());

    update(sqlite, { supersedes: [] });
    expect([replacedBy(mysql), replacedBy(postgres), supersedes(sqlite)]).toEqual([null, null, []]);
  });

  it('shows in a search and among the latest', () => {
    const [oldest, , newest] = saveChain();
    for (const found of [vault.findMemory({ project: 'Shop' }), vault.getLatest('Shop')]) {
      expect(found.map((item) => [item.itemUid, item.replacedBy?.itemUid]))
        .toEqual(expect.arrayContaining([[oldest, newest], [newest, undefined]]));
    }
  });

  it.each<[string, () => string[], RegExp]>([
    ['a memory that does not exist', () => ['vm_0000000000000000'], /vm_0000000000000000 does not exist/],
    ['a memory of another project', () => [save('Use Hugo', { project: 'Blog' })], /"Use Hugo".*is in "Blog"/],
  ])('refuses %s, and saves nothing', (_, older, reason) => {
    const uids = older();
    const before = countMemories();
    expect(() => save('Use Postgres', { supersedes: uids })).toThrow(reason);
    expect(countMemories()).toBe(before);

    const existing = save('Use Postgres');
    expect(() => update(existing, { title: 'Use SQLite', supersedes: uids })).toThrow(reason);
    expect(detail(existing)).toMatchObject({ title: 'Use Postgres', supersedes: [] });
  });

  it('refuses a memory itself, and a circle of any length', () => {
    const [oldest, middle, newest] = saveChain();
    expect(() => update(oldest, { supersedes: [oldest] })).toThrow(/can't replace itself/);
    expect(() => update(oldest, { supersedes: [middle] })).toThrow(/"Use Postgres".*already replaces "Use MySQL"/);
    expect(() => update(oldest, { supersedes: [newest] })).toThrow(/"Use SQLite".*already replaces "Use MySQL"/);
    expect(replacedBy(oldest)).toBe(newest);
  });
});

describe('what counts now', () => {
  it('is the last of a chain', () => {
    const [oldest, middle, newest] = saveChain();
    expect([oldest, middle, newest].map(replacedBy)).toEqual([newest, newest, null]);
  });

  it('is the latest of two that replace the same one, or the other when that is gone', () => {
    const old = save('Use MySQL');
    const first = save('Use Postgres', { supersedes: [old] });
    const second = save('Use SQLite', { supersedes: [old] });
    expect(replacedBy(old)).toBe(second);
    vault.archiveMemory(second);
    expect(replacedBy(old)).toBe(first);
  });

  it.each(['archived', 'pending_delete'])('is the old one again while the new one is %s', (status) => {
    const old = save('Use MySQL');
    const current = save('Use Postgres', { supersedes: [old] });
    run('UPDATE memory_items SET status = ? WHERE item_uid = ?', status, current);
    expect(replacedBy(old)).toBeNull();
    update(current, { status: 'active' });
    expect(replacedBy(old)).toBe(current);
  });

  it('stays the last one when the middle one is archived', () => {
    const [oldest, middle, newest] = saveChain();
    vault.archiveMemory(middle);
    expect(replacedBy(oldest)).toBe(newest);
    vault.archiveMemory(newest);
    expect(replacedBy(oldest)).toBeNull();
  });

  const remove = (...itemUids: string[]) => {
    itemUids.forEach((itemUid) => vault.archiveMemory(itemUid));
    vault.deleteMemories({ itemUids, actor: vault.userActor('claude-code') });
  };

  it('is the old one again when the new one is deleted', () => {
    const [oldest, middle, newest] = saveChain();
    remove(newest);
    expect([replacedBy(oldest), replacedBy(middle)]).toEqual([middle, null]);
  });

  it('stays the last one when the middle one is deleted, also in its file', () => {
    const [oldest, middle, newest] = saveChain();
    remove(middle);
    expect(replacedBy(oldest)).toBe(newest);
    expect(supersedes(newest)).toEqual([oldest]);
    expect(readFileSync(detail(newest).vaultPath!, 'utf-8')).toContain(`supersedes:\n  - ${oldest}\n`);
  });

  it('stays the last one when several in the middle are deleted at once', () => {
    const [first, second, third] = saveChain();
    const last = save('Use files', { supersedes: [third] });
    remove(second, third);
    expect(replacedBy(first)).toBe(last);
  });

  it('survives a merge of its project', () => {
    const old = save('Use Jekyll', { project: 'Blog' });
    const current = save('Use Hugo', { project: 'Blog', supersedes: [old] });
    vault.mergeProject({ sourceProject: 'Blog', targetProject: 'Shop', actor: vault.userActor('claude-code') });
    expect(detail(old)).toMatchObject({ project: 'Shop', replacedBy: { itemUid: current } });
  });

  it('is the kept one after two memories are merged', () => {
    const [oldest, middle, newest] = saveChain();
    vault.mergeMemoryItems(newest, middle);
    expect([oldest, middle].map(replacedBy)).toEqual([newest, newest]);
  });

  it('is the kept one, too, when the other had replaced it', () => {
    const old = save('Use MySQL');
    const current = save('Use Postgres', { supersedes: [old] });
    vault.mergeMemoryItems(old, current);
    expect([replacedBy(old), replacedBy(current)]).toEqual([null, old]);
    expect(supersedes(current)).toEqual([]);
  });

  it('is the newest word when an older Vault made two replace each other', () => {
    const [first, second] = [save('Use MySQL'), save('Use Postgres')];
    const link = (newer: string, older: string, createdAt: string) => run(
      "INSERT INTO memory_links (source_item_id, target_item_id, link_type, created_at) VALUES (?, ?, 'supersedes', ?)",
      newer, older, createdAt,
    );
    link(first, second, '2026-02-01');
    link(second, first, '2026-01-01');
    expect([first, second].map(replacedBy)).toEqual([null, first]);
  });

  it('ignores a link to a memory that is not there', () => {
    const uid = save('Use MySQL');
    run("INSERT INTO memory_links (source_item_id, target_item_id, link_type, created_at) VALUES ('vm_gone', ?, 'supersedes', '2026-01-01')", uid);
    run("INSERT INTO memory_links (source_item_id, target_item_id, link_type, created_at) VALUES (?, 'vm_gone', 'supersedes', '2026-01-01')", uid);
    expect(detail(uid)).toMatchObject({ replacedBy: null, supersedes: [] });
  });
});

describe('open work in a replaced memory', () => {
  it('stays in the list of open loops', () => {
    const old = save('Use MySQL', { nextSteps: ['Buy a server'], openLoop: true });
    save('Use Postgres', { supersedes: [old] });
    expect(vault.listOpenLoops({ project: 'Shop' }).items.map(({ itemUid }) => itemUid)).toEqual([old]);
  });
});

describe('the file of a memory', () => {
  /** As if an older database had been put back: the files know more. */
  async function checkAfter(lose: () => void, ...itemUids: string[]): Promise<void> {
    for (const { vaultPath } of itemUids.map(detail)) utimesSync(vaultPath!, new Date('2026-01-01'), new Date('2026-01-01'));
    lose();
    await vault.checkMemoryFiles();
  }

  it('brings back what a new memory replaced', async () => {
    const [oldest, middle, newest] = saveChain();
    await checkAfter(() => {
      run('DELETE FROM memory_links');
      run('DELETE FROM memory_items');
      run('DELETE FROM activity_logs');
    }, oldest, middle, newest);
    expect([oldest, middle, newest].map(replacedBy)).toEqual([newest, newest, null]);
  });

  it('brings back what was said later', async () => {
    const [old, current] = [save('Use MySQL'), save('Use Postgres')];
    const { updatedAt } = detail(current);
    await new Promise((resolve) => setTimeout(resolve, 5));
    update(current, { supersedes: [old] });
    await checkAfter(() => {
      run('DELETE FROM memory_links');
      run('UPDATE memory_items SET updated_at = ? WHERE item_uid = ?', updatedAt, current);
    });
    expect(replacedBy(old)).toBe(current);
  });

  it('is left alone by the check when nothing differs', async () => {
    saveChain();
    expect(await vault.checkMemoryFiles()).toMatchObject({ checked: 3, written: [], takenIn: [], added: [] });
  });
});

describe('noticing what a new memory may replace', () => {
  const mayReplace = (result: SaveMemoryResult) => result.mayReplace.map(({ itemUid }) => itemUid);

  beforeEach(() => {
    for (const title of ['Ship on Fridays', 'Keep photos in a bucket', 'Colours of the logo']) save(title);
  });

  it('names older decisions with a similar title and subject', () => {
    const old = save('Database: use MySQL', { subject: 'database choice' });
    save('Database: back it up daily', { subject: 'backups', project: 'Blog' });
    const result = saveResult('Database: use Postgres', { subject: 'database choice' });
    expect(result.mayReplace).toEqual([{ itemUid: old, title: 'Database: use MySQL', createdAt: expect.any(String) }]);
  });

  it('names an older decision with the same subject, whatever its title says', () => {
    const old = save('One server with containers, because that is cheap', { subject: 'Hosting' });
    save('One server for the photos', { subject: 'Photos' });
    expect(mayReplace(saveResult('Two machines in Amsterdam after the crash in February', { subject: 'hosting ' }))).toEqual([old]);
  });

  it.each([
    ['plan', 1], ['decision', 1], ['session', 0], ['artifact', 0], ['reference', 0],
  ] as const)('names an older %s with nearly the same title: %i', (memoryType, count) => {
    save('Move the shop to the new server', { memoryType, subject: 'Spring', summary: 'Stop the orders on Sunday, copy the data, start again.' });
    const result = saveResult('Move the shop to the new server, second version', {
      memoryType, subject: 'Summer', summary: 'Both run side by side for a week, so nobody has to wait.',
    });
    expect(result.mayReplace).toHaveLength(count);
  });

  it('names what its text says it replaces, whatever the words are', () => {
    const plan = { memoryType: 'plan', subject: 'Payments', summary: 'Card payments first.' } as const;
    const [inTitle, inText, onlyNamed] = [save('Stripe first', plan), save('Bank transfer later', plan), save('Vouchers', plan)];
    const elsewhere = save('Stripe for the blog', { ...plan, project: 'Blog' });
    const archived = save('Cash', plan);
    vault.archiveMemory(archived, 'codex');

    const result = saveResult(`Everything in one go (supersedes ${inTitle})`, {
      memoryType: 'handoff', subject: 'Checkout', summary: `Done. See ${onlyNamed} for the rest.`,
      content: `What changed:\n- Replaces the steps in \`${inText}\`.\n- Supersedes ${elsewhere}, replaces ${archived}, replaces vm_not_there.`,
    });
    expect(mayReplace(result)).toEqual([inTitle, inText]);
  });

  it('does not name a long memory that has all of its words somewhere', () => {
    const words = 'The footer of the shop fades into the photo without a visible edge.';
    save('START HERE: how we work on the shop', {
      memoryType: 'reference', subject: 'Overview', summary: `Read this first. ${words}`,
      content: `Footer, newsletter, menu, cart, photos, languages. ${words} Fade of the footer: approved.`,
    });
    expect(mayReplace(saveResult('Footer fades into the photo', { memoryType: 'session', subject: 'Footer', summary: words }))).toEqual([]);
  });

  it('does not name the step before in the same work', () => {
    save('Five fixes of the cart drawer verified in the editor', {
      memoryType: 'session', subject: 'Shop review', summary: 'All five fixes of the cart drawer are saved in the theme editor and the ZIP file. Checked in English and Arabic on a phone.',
    });
    const next = saveResult('Six fixes of the contact page verified in the editor', {
      memoryType: 'session', subject: 'Shop review', summary: 'All six fixes of the contact page are saved in the theme editor and the ZIP file. Opening hours and the map are right now.',
    });
    expect(mayReplace(next)).toEqual([]);
  });

  it('names at most three, the best first', () => {
    const subject = 'Databases';
    for (let index = 0; index < 2; index += 1) save(`Where the reports are kept ${index}`, { subject });
    const same = save('Database choice', { subject });
    for (let index = 2; index < 4; index += 1) save(`Where the reports are kept ${index}`, { subject });
    const named = mayReplace(saveResult('Database choice', { subject, summary: 'Another.' }));
    expect(named).toHaveLength(3);
    expect(named[0]).toBe(same);
  });

  it('leaves out what is replaced already, or by this one', () => {
    const [oldest, middle] = [save('Database choice: MySQL'), save('Database choice: Postgres')];
    update(middle, { supersedes: [oldest] });
    expect(mayReplace(saveResult('Database choice: SQLite'))).toEqual([middle]);
    expect(mayReplace(saveResult('Database choice: files', { supersedes: [middle] }))).not.toContain(middle);
  });

  const TOKEN = {
    subject: 'Auth session', memoryType: 'summary',
    summary: 'Users were logged out in the middle of an order, because the refresh token expired after 15 minutes.',
  } as const;
  const AGAIN = {
    subject: 'Sessions', summary: 'The refresh token expired after 15 minutes, so users got logged out during an order.',
  };

  it.each(['summary', 'reference', 'decision', 'session'] as const)('names a memory that says nearly the same, saved as a %s', (memoryType) => {
    const old = save('Refresh token expiry', TOKEN);
    expect(mayReplace(saveResult('Logged out too early', { ...AGAIN, memoryType }))).toEqual([old]);
  });

  it('names no copy that is archived, replaced, newer or in another project', () => {
    vault.archiveMemory(save('Refresh token expiry', TOKEN), 'codex');
    save('Refresh token expiry', { ...TOKEN, project: 'Blog' });
    const replaced = save('Token expiry', { ...TOKEN, content: 'First version.' });
    save('Shorter sessions', { subject: 'Cookies', summary: 'Cookies are kept for one day.', supersedes: [replaced] });
    const first = saveResult('Logged out too early', { ...AGAIN, memoryType: 'summary' });
    expect(mayReplace(first)).toEqual([]);

    save('Refresh token expiry, once more', TOKEN);
    expect(mayReplace(saveResult('Logged out too early', { ...AGAIN, memoryType: 'summary' }))).toEqual([]);
  });

  it.each([['decision', 1], ['summary', 0]] as const)('names one with the same subject that says something else for a %s: %i', (memoryType, count) => {
    save('Database choice', { subject: 'database choice', summary: 'MySQL, because the host has it installed already.' });
    const text = { subject: 'database choice', summary: 'Went well. Nine tables, two hours of downtime, nobody complained afterwards.' };
    expect(mayReplace(saveResult('Migration', { ...text, memoryType }))).toHaveLength(count);
  });

  it('happens again when the save is repeated, which also says what is missing', () => {
    const old = save('Database choice: MySQL');
    const first = saveResult('Database choice: Postgres');
    const again = saveResult('Database choice: Postgres', { supersedes: [old] });
    expect(mayReplace(first)).toEqual([old]);
    expect(again).toMatchObject({ alreadySaved: true, notApplied: ['supersedes'] });
    expect(mayReplace(again)).toEqual([old]);

    update(first.item.itemUid, { supersedes: [old] });
    expect(saveResult('Database choice: Postgres', { supersedes: [old] })).toMatchObject({ notApplied: [], mayReplace: [] });
  });
});

describe('comparing a draft with what is there', () => {
  const draft = { title: 'Refresh token', subject: 'Session', summary: 'The refresh token expired after 15 minutes.' };
  const titles = (project?: string) => vault.findSimilarMemories({ ...draft, project }).map(({ item }) => item.title);

  beforeEach(() => {
    save('Token expiry', { summary: 'People were logged out: the refresh token expired after 15 minutes.' });
    save('Session cookies', { summary: 'Kept for a day.' });
    save('Blog token', { project: 'Blog', summary: 'The refresh token expired after 15 minutes.' });
  });

  it('finds what says most of it, in the project in any casing, or everywhere', () => {
    expect(titles('shop')).toEqual(['Token expiry']);
    expect(titles().sort()).toEqual(['Blog token', 'Token expiry']);
    expect(vault.findSimilarMemories({ ...draft, project: 'Shop' })[0]!.similarity).toBeGreaterThan(0.4);
    expect(vault.findSimilarMemories(draft, 1)).toHaveLength(1);
  });

  it('finds nothing in a project that does not exist yet, for an empty draft, and nothing archived', () => {
    expect(titles('Brand new')).toEqual([]);
    expect(vault.findSimilarMemories({ project: 'Shop' })).toEqual([]);
    vault.archiveMemory(vault.findMemory({ subject: 'Token expiry' })[0]!.itemUid, 'codex');
    expect(titles('Shop')).toEqual([]);
  });
});

describe('the briefing', () => {
  it('leaves replaced memories out of every list, and says how many', () => {
    const [oldest, middle, newest] = saveChain();
    const plan = save('Move the data', { memoryType: 'plan' });
    const newPlan = save('Move the data slowly', { memoryType: 'plan', supersedes: [plan] });
    [oldest, middle, newest].forEach((uid) => vault.promoteMemory(uid));

    const briefing = vault.getProjectBriefing('Shop', ['mysql']);

    expect(briefing.replacedLeftOut).toBe(3);
    expect(briefing.totals).toMatchObject({ keyKnowledge: 1, promotedDecisions: 1, activePlans: 1 });
    const { keyKnowledge, promotedDecisions, activePlans, promotedItems, proactiveContext } = briefing;
    for (const list of [keyKnowledge, promotedDecisions, promotedItems]) {
      expect(list.map(({ itemUid }) => itemUid)).toEqual([newest]);
    }
    expect(activePlans.map(({ itemUid }) => itemUid)).toEqual([newPlan]);
    expect(proactiveContext.map(({ itemUid }) => itemUid).sort()).toEqual([newest, newPlan].sort());
  });
});
