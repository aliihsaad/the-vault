import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Vault } from '@the-vault/core';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const cliEntry = fileURLToPath(new URL('./index.ts', import.meta.url));
const tsxLoader = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

// Each run starts the whole program, which takes a while on a busy computer.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });

let home: string;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), 'vault-cli-'));
  const vault = new Vault(join(home, 'Vault'));
  vault.initialize();
  for (const name of ['Shop', 'Blog', 'Garden', 'Museum']) {
    vault.createProject({ name, projectType: 'work_project', description: name, canonicalRoot: home });
  }
  vault.saveMemory({ title: 'Checkout', project: 'Shop', memoryType: 'session', subject: 'checkout', summary: 'Built the checkout.' });
  const { item } = vault.saveMemory({ title: 'Use MySQL', project: 'Shop', memoryType: 'decision', subject: 'database', summary: 'The host has it.' });
  vault.saveMemory({
    title: 'Use Postgres', project: 'Shop', memoryType: 'decision', subject: 'database', summary: 'For JSON.', supersedes: [item.itemUid],
  });
  vault.saveMemory({ title: 'Comments', project: 'Blog', memoryType: 'session', subject: 'comments', summary: 'Readers can answer.' });
  vault.transitionProjectLifecycle({
    project: 'Museum',
    nextState: 'gate_active',
    reason: 'Finish open work first.',
    evidence: [{ kind: 'test', reference: 'suite', description: 'Passed.' }],
    actor: vault.userActor('desktop'),
    expectedVersion: vault.getProject('Museum')!.version,
    idempotencyKey: 'gate-museum',
  });
  for (let day = 1; day <= 120; day += 1) {
    vault.saveMemory({ title: `Day ${day}`, project: 'Garden', memoryType: 'session', subject: `day ${day}`, summary: `Watered bed ${day}.` });
  }
  for (const queryText of ['comments', 'refunds', 'refunds for the comments of partners']) await vault.recallContext({ project: 'Blog', queryText });
  vault.close();
});

afterAll(() => rmSync(home, { recursive: true, force: true }));

function run(...args: string[]): Promise<{ exitCode: number; output: string }> {
  const env = { ...process.env, HOME: home, USERPROFILE: home, FORCE_COLOR: '0' };
  return new Promise((resolve) => {
    execFile(process.execPath, ['--import', tsxLoader, cliEntry, ...args], { env, encoding: 'utf8' }, (error, stdout, stderr) => {
      resolve({ exitCode: error ? Number(error.code ?? 1) : 0, output: error ? stdout + stderr : stdout });
    });
  });
}

it('finds a project however its name is typed', async () => {
  expect(await run('find', '-p', 'shop')).toMatchObject({ exitCode: 0, output: expect.stringContaining('Checkout') });
});

it('refuses an unknown project in one readable line', async () => {
  const { exitCode, output } = await run('find', '-p', 'Shoop');

  expect(exitCode).toBe(1);
  expect(output).toContain('Shop');
  expect(output).not.toMatch(/\n\s+at /);
});

it('says that a recall was for a project that does not exist', async () => {
  const { exitCode, output } = await run('recall', '-p', 'Shoop', '-q', 'checkout');

  expect(exitCode).toBe(0);
  expect(output).toContain('There is no project named "Shoop". Did you mean Shop?');
});

it('says how well a recall fits', async () => {
  const ask = async (question: string) => (await run('recall', '-p', 'Shop', '-q', question)).output;
  const [strong, weak, none] = await Promise.all([ask('checkout'), ask('refunds for the checkout of partners'), ask('refunds')]);
  expect(strong).toContain('strong match');
  expect(strong).not.toContain('Nothing saved');
  expect(weak).toContain('Nothing saved clearly answers this.');
  expect(none).toContain('No memory here has any of these words: refunds.');
});

it('shows the memory that counts now, and names the one it replaced', async () => {
  const [recall, find] = await Promise.all([run('recall', '-p', 'Shop', '-q', 'MySQL host'), run('find', '-p', 'Shop', '-s', 'database')]);
  expect(recall.output).toMatch(/Use Postgres.*\n.*replaces Use MySQL/);
  expect(find.output).toMatch(/Use MySQL\n(.*\n)*?.*Replaced by: Use Postgres/);
});

it('counts every memory, and shows the version of the program', async () => {
  const [status, version] = await Promise.all([run('status'), run('--version')]);

  expect(status).toMatchObject({ exitCode: 0, output: expect.stringMatching(/Total Memories:\s+124\n/) });
  expect(status.output).not.toMatch(/enrichment/i);
  expect(version.output.trim()).toBe(createRequire(import.meta.url)('../package.json').version);
});

it('says first that a project has a gate', async () => {
  const [museum, shop] = await Promise.all([run('recall', '-p', 'museum'), run('recall', '-p', 'Shop')]);
  expect(museum.output).toMatch(/^The gate of "Museum" is on/);
  expect(shop.output).not.toContain('gate');
});

it('asks the questions from the activity log again', async () => {
  const { exitCode, output } = await run('recall-check', '-p', 'blog');
  expect(exitCode).toBe(0);
  expect(output).toMatch(/3 different questions.*\n.*strong 1 \(33%\), weak 1 \(33%\), none 1 \(33%\)/);
  expect(output).toMatch(/\[weak\] Blog: refunds for the comments of partners\n.*Nothing saved clearly answers this/);
  expect(output).toMatch(/\[none\] Blog: refunds\n/);
  expect(output).not.toContain('Blog: comments');
});

it('says so when there is no question to ask again', async () => {
  const { exitCode, output } = await run('recall-check', '-p', 'Garden');
  expect(exitCode).toBe(0);
  expect(output).toContain('The activity log has no questions to ask again.');
});

it.each(['0', '-3', 'many'])('refuses to check %s questions', async (limit) => {
  const { exitCode, output } = await run('recall-check', '--limit', limit);
  expect(exitCode).toBe(1);
  expect(output).toContain('--limit has to be a whole number of at least 1');
});
