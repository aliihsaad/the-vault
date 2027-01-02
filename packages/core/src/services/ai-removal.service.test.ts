// ============================================================================
// Vault — AI Removal Tests
// Vaults written by v0.7 and older, which had a task list, API keys and models
// that rewrote summaries. `old` writes what those versions wrote.
// ============================================================================

import Database from 'better-sqlite3';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import type { MemoryItem, SaveMemoryInput } from '../types/index.js';

const LONG_AGO = '2026-08-01T10:00:00.000Z';
const KEY = 'sk-made-up-'.repeat(6);

let root: string;
let dbPath: string;
let backupPath: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-without-ai-'));
  dbPath = join(root, 'registry', 'vault.db');
  backupPath = `${dbPath}.without-ai.pre-migration.bak`;
  vault = new Vault(root);
  vault.initialize();
  for (const name of ['Shop', 'Blog']) {
    vault.createProject({ name, projectType: 'work_project', description: name, canonicalRoot: join(root, name) });
  }
  vault.createProject({ name: 'brain', projectType: 'brain_context', description: 'Lessons.', memoryPurpose: 'Lessons.' });
});

afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const run = (sql: string, ...values: unknown[]) => getRawDatabase()!.prepare(sql).run(...values);
const read = (sql: string, ...values: unknown[]) => getRawDatabase()!.prepare(sql).pluck().get(...values);
const memory = (itemUid: string): MemoryItem => vault.getMemoryDetail(itemUid, { countUse: false })!;
const countTasks = () => read('SELECT count(*) FROM tasks');
const exported = () => (existsSync(join(root, 'exports')) ? readdirSync(join(root, 'exports')).sort() : []);
const readExport = (name = exported()[0]!) => readFileSync(join(root, 'exports', name), 'utf-8');
const loops = () => vault.listOpenLoops().items;
const removalLogs = () => vault.getRecentLogs(50, { actionType: 'update' })
  .filter(({ message }) => message?.startsWith('Took AI out of Vault'));
const errors = () => vault.getRecentLogs(50, { actionType: 'error' }).map(({ message }) => message);

function restart(): void {
  vault.close();
  vault = new Vault(root);
  vault.initialize();
}

interface OldTask {
  status?: string;
  taskType?: string;
  project?: string | null;
  prompt?: string;
  context?: Record<string, unknown>;
  result?: string;
  resultMetadata?: Record<string, unknown>;
  error?: string;
  createdBy?: string;
}

let tasks = 0;
const old = {
  addTask(title: string, task: OldTask = {}): string {
    const taskUid = `vt_${tasks += 1}`;
    run(
      `INSERT INTO tasks (task_uid, title, task_type, status, project, prompt, context_json, result_text,
        result_metadata_json, error_message, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      taskUid, title, task.taskType ?? 'research', task.status ?? 'pending', task.project === undefined ? 'Shop' : task.project,
      task.prompt ?? `Question of ${title}`, JSON.stringify(task.context ?? {}), task.result ?? null,
      task.resultMetadata ? JSON.stringify(task.resultMetadata) : null, task.error ?? null, task.createdBy ?? 'claude', LONG_AGO, LONG_AGO,
    );
    return taskUid;
  },
  /** What v0.7 did with a short summary: a task, its result, the new summary and a log entry. */
  rewriteSummary(itemUid: string, summary: string, executorNote = ''): void {
    const previousSummary = memory(itemUid).summary;
    const taskUid = old.addTask(`Enrich ${itemUid}`, {
      taskType: 'enrich', status: 'completed', createdBy: 'system', context: { dutyType: 'post_save_enrich' },
      result: `${executorNote}Here it is:\n\`\`\`json\n${JSON.stringify({ summary: ` ${summary} `, tags: ['ai'] })}\n\`\`\``,
    });
    run('UPDATE memory_items SET summary = ? WHERE item_uid = ?', summary, itemUid);
    old.logEnrich(itemUid, { dutyType: 'post_save_enrich', taskUid, appliedFields: ['tags', 'summary'], addedTags: ['ai'], previousSummary });
  },
  logEnrich(itemUid: string, metadata: unknown): void {
    run(
      `INSERT INTO activity_logs (timestamp, source_client, action_type, target_item_id, status, message, metadata_json)
       VALUES (?, 'system', 'enrich', ?, 'success', 'Applied post_save_enrich suggestions', ?)`,
      LONG_AGO, itemUid, JSON.stringify(metadata),
    );
  },
  set(key: string, value: unknown): void {
    run('INSERT OR REPLACE INTO settings (key, value_json, updated_at) VALUES (?, ?, ?)', key, JSON.stringify(value), LONG_AGO);
  },
};

function save(title: string, summary: string, input: Partial<SaveMemoryInput> = {}): string {
  const { itemUid } = vault.saveMemory({ title, project: 'Shop', memoryType: 'decision', subject: title, summary, ...input }).item;
  run('UPDATE memory_items SET created_at = ?, updated_at = ? WHERE item_uid = ?', LONG_AGO, LONG_AGO, itemUid);
  return itemUid;
}

describe('summaries that AI rewrote', () => {
  it('are their author\'s again, and the text of the model is an older version', () => {
    const itemUid = save('Use MySQL', 'MySQL for the shop.', { tags: ['database'] });
    old.rewriteSummary(itemUid, 'MySQL was chosen for the shop because it scales to millions of orders.');
    restart();

    expect(memory(itemUid)).toMatchObject({ summary: 'MySQL for the shop.', updatedAt: LONG_AGO });
    expect(vault.getMemoryHistory(itemUid)!.versions[0]).toMatchObject({ replacedBy: 'system', changed: ['summary'] });
    const [log] = vault.getRecentLogs(10, { actionType: 'update', project: 'Shop' });
    expect(log).toMatchObject({ targetItemId: itemUid, message: 'Put back the summary its author wrote: Use MySQL' });
    expect(removalLogs()[0]!.message).toContain('1 summary is its author\'s again');
  });

  it('are found behind a note that the executor put on top', () => {
    const itemUid = save('Use MySQL', 'MySQL.');
    old.rewriteSummary(itemUid, 'MySQL was chosen for the shop.', 'Executor note: the fallback model answered.\n\n');
    restart();
    expect(memory(itemUid).summary).toBe('MySQL.');
  });

  it('stay when someone changed them since, or when nothing tells what the model wrote', () => {
    const edited = save('Edited', 'Short one.');
    old.rewriteSummary(edited, 'A longer text from the model.');
    vault.updateMemory(edited, { summary: 'Written by an agent later.' }, 'codex');
    const unknown = save('Unknown', 'Now a longer text.');
    old.logEnrich(unknown, { dutyType: 'post_save_enrich', taskUid: 'vt_gone', appliedFields: ['summary'], previousSummary: 'Before.' });
    const tagged = save('Tagged', 'Only got tags.');
    old.logEnrich(tagged, { dutyType: 'post_save_organize', taskUid: old.addTask('Organize', { context: { dutyType: 'post_save_organize' } }), appliedFields: ['tags'] });
    restart();

    expect([edited, unknown, tagged].map((itemUid) => memory(itemUid).summary))
      .toEqual(['Written by an agent later.', 'Now a longer text.', 'Only got tags.']);
  });

  it('go back to the first text when the model rewrote its own', () => {
    const itemUid = save('Use MySQL', 'MySQL.');
    old.rewriteSummary(itemUid, 'MySQL for the shop.');
    old.rewriteSummary(itemUid, 'MySQL for the shop, because it scales.');
    const between = save('Use Redis', 'Redis.');
    old.rewriteSummary(between, 'Redis for the cart.');
    vault.updateMemory(between, { summary: 'Redis, by an agent.' }, 'codex');
    old.rewriteSummary(between, 'Redis by an agent for the cart.');
    restart();
    expect([memory(itemUid).summary, memory(between).summary]).toEqual(['MySQL.', 'Redis, by an agent.']);
  });

  it('go back in an archived memory too, and a deleted one is no problem', () => {
    const [archived, deleted] = [save('Archived', 'Old one.'), save('Deleted', 'Gone one.')];
    old.rewriteSummary(archived, 'A longer text about the old one.');
    old.rewriteSummary(deleted, 'A longer text about the gone one.');
    for (const itemUid of [archived, deleted]) vault.archiveMemory(itemUid, 'codex');
    vault.deleteMemories({ itemUids: [deleted], actor: vault.userActor('desktop') });
    restart();
    expect(memory(archived)).toMatchObject({ summary: 'Old one.', status: 'archived' });
    expect(errors()).toEqual([]);
  });

  it('are in the file as well, after the start', async () => {
    const itemUid = save('Use MySQL', 'MySQL for the shop.');
    old.rewriteSummary(itemUid, 'A longer text from the model.');
    restart();
    await expect.poll(() => readFileSync(memory(itemUid).vaultPath!, 'utf-8')).toContain('MySQL for the shop.');
  });
});

describe('the task list', () => {
  it('goes into one file with every question and result, without the tasks Vault gave itself', () => {
    old.addTask('Research shipping', { status: 'completed', result: '# Shipping\n\n```\nPostNL\n```', resultMetadata: { savedMemoryUid: 'vm_1' } });
    old.addTask('Logo', { taskType: 'image', status: 'completed', result: 'A logo', resultMetadata: { primaryAssetPath: 'C:/Vault/logo.png' } });
    old.addTask('Broken', { status: 'failed', error: 'No key' });
    old.addTask('Stopped', { status: 'cancelled' });
    old.addTask('From before v0.6.3', { status: 'completed', project: null, result: 'RESULT without project' });
    old.addTask('Enrich memory', { context: { dutyType: 'post_save_enrich' }, prompt: 'TEXT OF A DELETED MEMORY' });
    old.addTask('Organize memory', { context: { dutyType: 'post_save_organize' }, status: 'failed' });
    restart();

    expect(exported()).toEqual([expect.stringMatching(/^tasks-\d{4}-\d{2}-\d{2}\.md$/)]);
    const text = readExport();
    for (const part of [
      '### Research shipping', 'Question of Research shipping', '````\n# Shipping\n\n```\nPostNL\n```\n````', 'vm_1',
      '### Logo', 'C:/Vault/logo.png', 'Failed: No key', 'Cancelled', 'RESULT without project', 'asked by claude on 2026-08-01',
    ]) expect(text).toContain(part);
    expect(text).not.toContain('DELETED');
    expect(text).not.toContain('Organize memory');
    expect(countTasks()).toBe(0);
    expect(loops()).toEqual([]);
    expect(removalLogs()[0]!.message).toContain(`5 tasks are in exports/${exported()[0]}`);
    expect(readdirSync(join(root, 'exports')).some((name) => name.endsWith('.partial'))).toBe(false);
  });

  it('leaves one open loop for each project with waiting tasks', () => {
    old.addTask('Research shipping', { prompt: 'Which carrier is cheapest?' });
    old.addTask('Compare hosts', { status: 'running', project: 'shop' });
    old.addTask('Write a post', { project: 'Blog' });
    old.addTask('Done already', { status: 'completed', project: 'Blog' });
    restart();

    expect(loops().map(({ project, nextSteps }) => [project, nextSteps]).sort()).toEqual([
      ['Blog', ['Write a post']], ['Shop', ['Research shipping', 'Compare hosts']],
    ]);
    const shop = memory(loops().find(({ project }) => project === 'Shop')!.itemUid);
    expect(shop.content).toContain('Which carrier is cheapest?');
    expect(shop.summary).toContain(`exports/${exported()[0]}`);
    expect(removalLogs()[0]!.message).toContain('3 of them were still waiting');
  });

  it('puts waiting tasks that no open loop can hold at the top of the file', () => {
    old.addTask('Research shipping');
    old.addTask('No project', { project: null });
    old.addTask('Project is gone', { project: 'Old shop' });
    old.addTask('In a brain', { project: 'brain', context: { $vaultLifecycle: { workIntent: 'memory_maintenance' } } });
    restart();

    expect(loops()).toHaveLength(1);
    const text = readExport();
    const top = text.slice(text.indexOf('## Still waiting'), text.indexOf('## Shop'));
    for (const title of ['No project', 'Project is gone', 'In a brain']) expect(top).toContain(`### ${title}`);
    expect(top).not.toContain('Research shipping');
    expect(removalLogs()[0]!.message).toContain('3 waiting ones are only at the top of that file');
  });

  it('keeps an open loop within what a memory can hold', () => {
    for (let index = 1; index <= 25; index += 1) old.addTask(`${index} ${'x'.repeat(600)}`);
    restart();
    const [loop] = loops();
    expect(loop!.nextSteps).toHaveLength(20);
    expect(loop!.nextSteps.every((step) => step.length <= 500)).toBe(true);
    expect(loop!.nextSteps[19]).toContain('6 more');
    expect(readExport()).toContain(`### 25 ${'x'.repeat(600)}`);
  });

  it('can take tasks that an old process added later, and leaves the first file alone', () => {
    old.addTask('First');
    restart();
    const [first] = exported();
    const text = readExport(first);
    old.addTask('Second');
    restart();

    expect(exported()).toHaveLength(2);
    expect(readExport(first)).toBe(text);
    expect(exported().map((name) => readExport(name)).filter((file) => file.includes('### Second'))).toHaveLength(1);
    expect(loops()).toHaveLength(2);
    for (const { message } of removalLogs()) expect(message).toContain('.md. It was still waiting and is in an open loop now.');
  });

  it('copes with a task that has damaged details', () => {
    const taskUid = old.addTask('Damaged', { status: 'completed', result: 'Still readable' });
    run("UPDATE tasks SET result_metadata_json = '{oops' WHERE task_uid = ?", taskUid);
    restart();
    expect(readExport()).toContain('Still readable');
  });
});

describe('keys and settings', () => {
  const filesOfDatabase = () => ['', '-wal', '-shm'].map((end) => `${dbPath}${end}`).filter(existsSync);
  const isInFiles = (text: string) => filesOfDatabase().some((path) => readFileSync(path).includes(text));

  it('are gone, also from the database file, and so is a key that was replaced before', () => {
    old.set('openrouter_api_key', { encrypted: 'OLD-KEY-'.repeat(30) });
    for (let index = 0; index < 50; index += 1) old.set(`other_${index}`, 'x'.repeat(200));
    old.set('openrouter_api_key', KEY);
    old.set('llm_hub_api_key_portable', KEY);
    old.set('llm_hub_base_url', 'https://example.com');
    old.set('enrichment_model', 'some/model');
    getRawDatabase()!.pragma('wal_checkpoint(TRUNCATE)');
    expect([isInFiles(KEY), isInFiles('OLD-KEY-')]).toEqual([true, true]);
    restart();

    expect([isInFiles(KEY), isInFiles('OLD-KEY-')]).toEqual([false, false]);
    expect(readFileSync(backupPath).includes(KEY)).toBe(false);
    expect(read("SELECT group_concat(key) FROM settings WHERE key LIKE '%api_key%' OR key LIKE '%provider%' OR key LIKE '%model%' OR key LIKE 'llm_hub%'"))
      .toBeNull();
    expect(vault.getSetting('other_1')).toBe('x'.repeat(200));
    expect(removalLogs()[0]!.message).toContain('API keys are removed');
  });

  it('are in none of the copies that an upgrade makes', () => {
    const itemUid = save('Promoted by v0.7', 'It still has the old status.');
    run("UPDATE memory_items SET status = 'promoted', promoted = 1 WHERE item_uid = ?", itemUid);
    old.set('openrouter_api_key', KEY);
    restart();

    const copies = readdirSync(join(root, 'registry')).filter((name) => name.endsWith('.bak'));
    expect(copies).toHaveLength(2);
    for (const name of copies) expect(readFileSync(join(root, 'registry', name)).includes(KEY)).toBe(false);
  });

  it('keeps both switches of older versions off, whatever they were set to', () => {
    old.set('enrichment_enabled', true);
    old.set('background_tasks_enabled', true);
    restart();
    expect([vault.getSetting('enrichment_enabled'), vault.getSetting('background_tasks_enabled')]).toEqual([false, false]);
  });
});

describe('a vault without AI', () => {
  it('is not copied, changed or written about', () => {
    save('Use MySQL', 'MySQL for the shop.');
    const logs = read('SELECT count(*) FROM activity_logs');
    restart();
    expect([existsSync(backupPath), exported(), read('SELECT count(*) FROM activity_logs')]).toEqual([false, [], logs]);
  });

  it('is changed only once', () => {
    const itemUid = save('Use MySQL', 'MySQL.');
    old.rewriteSummary(itemUid, 'MySQL for the shop.');
    old.addTask('Waiting');
    restart();
    const after = [read('SELECT count(*) FROM activity_logs'), vault.getMemoryHistory(itemUid)!.versions.length, exported(), loops().length];
    restart();
    expect([read('SELECT count(*) FROM activity_logs'), vault.getMemoryHistory(itemUid)!.versions.length, exported(), loops().length]).toEqual(after);
  });
});

describe('when something goes wrong', () => {
  let itemUid: string;
  const aiText = 'MySQL for the shop, by a model.';

  beforeEach(() => {
    itemUid = save('Use MySQL', 'MySQL.');
    old.rewriteSummary(itemUid, aiText);
    old.addTask('Waiting');
    old.set('openrouter_api_key', KEY);
  });

  const expectNothingChanged = (reason: RegExp) => {
    expect(errors()[0]).toMatch(reason);
    expect([memory(itemUid).summary, countTasks(), vault.getSetting('openrouter_api_key'), exported(), loops()])
      .toEqual([aiText, 2, KEY, [], []]);
  };
  const expectDoneOnce = () => {
    expect([memory(itemUid).summary, countTasks(), vault.getSetting('openrouter_api_key'), exported().length, loops().length])
      .toEqual(['MySQL.', 0, undefined, 1, 1]);
    expect(removalLogs()).toHaveLength(1);
  };

  it('changes nothing when the database can\'t be copied, and does it all at the next start', () => {
    mkdirSync(join(`${backupPath}.${process.pid}.partial`, 'x'), { recursive: true });
    restart();
    expectNothingChanged(/Taking AI out failed/);
    rmSync(`${backupPath}.${process.pid}.partial`, { recursive: true });
    restart();
    expectDoneOnce();
  });

  it('changes nothing when the file can\'t be written', () => {
    writeFileSync(join(root, 'exports'), 'a file in the way');
    restart();
    expect(errors()[0]).toMatch(/Taking AI out failed/);
    expect([memory(itemUid).summary, countTasks(), loops()]).toEqual([aiText, 2, []]);
    rmSync(join(root, 'exports'));
    restart();
    expectDoneOnce();
  });

  it.each([
    ['saving the loop', 'BEFORE INSERT ON memory_items'],
    ['emptying the list', 'BEFORE DELETE ON tasks'],
    ['removing the keys', 'BEFORE DELETE ON settings'],
  ])('changes nothing when %s fails', (_step, when) => {
    run(`CREATE TRIGGER in_the_way ${when} BEGIN SELECT RAISE(ABORT, 'in the way'); END`);
    restart();
    expectNothingChanged(/Taking AI out failed: in the way/);
    run('DROP TRIGGER in_the_way');
    restart();
    expectDoneOnce();
  });

  it('uses the file that is there after a stop just before the end', () => {
    restart();
    const [name] = exported();
    const before = new Database(backupPath, { readonly: true });
    const rows = before.prepare('SELECT * FROM tasks').all() as Array<Record<string, unknown>>;
    before.close();
    for (const row of rows) {
      const columns = Object.keys(row);
      run(`INSERT INTO tasks (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, ...Object.values(row));
    }
    restart();
    expect(exported()).toEqual([name]);
  });

  it('is done once by two processes that start at the same time', async () => {
    vault.close();
    const loader = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
    const entry = pathToFileURL(fileURLToPath(new URL('../vault.ts', import.meta.url))).href;
    const start = () => new Promise<void>((resolve, reject) => {
      const script = `const { Vault } = await import(${JSON.stringify(entry)}); const v = new Vault(${JSON.stringify(root)}); v.initialize(); v.close();`;
      execFile(process.execPath, ['--import', loader, '--input-type=module', '-e', script], (error) => (error ? reject(error) : resolve()));
    });
    await Promise.all([start(), start()]);
    vault.initialize();
    expect(errors()).toEqual([]);
    expectDoneOnce();
  }, 30_000);
});
