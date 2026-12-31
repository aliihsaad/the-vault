import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Vault } from '@the-vault/core';
import { afterAll, beforeAll, expect, it } from 'vitest';

const cliEntry = fileURLToPath(new URL('./index.ts', import.meta.url));
const tsxLoader = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

let home: string;

beforeAll(() => {
  home = mkdtempSync(join(tmpdir(), 'vault-cli-'));
  const vault = new Vault(join(home, 'Vault'));
  vault.initialize();
  vault.createProject({ name: 'Shop', projectType: 'work_project', description: 'A shop', canonicalRoot: home });
  vault.saveMemory({ title: 'Checkout', project: 'Shop', memoryType: 'session', subject: 'checkout', summary: 'Built the checkout.' });
  vault.close();
});

afterAll(() => rmSync(home, { recursive: true, force: true }));

function run(...args: string[]): { exitCode: number; output: string } {
  const env = { ...process.env, HOME: home, USERPROFILE: home, FORCE_COLOR: '0' };
  try {
    const output = execFileSync(process.execPath, ['--import', tsxLoader, cliEntry, ...args], { env, encoding: 'utf8', stdio: 'pipe' });
    return { exitCode: 0, output };
  } catch (error) {
    const { status, stdout, stderr } = error as { status: number; stdout: string; stderr: string };
    return { exitCode: status, output: stdout + stderr };
  }
}

it('finds a project however its name is typed', () => {
  expect(run('find', '-p', 'shop')).toMatchObject({ exitCode: 0, output: expect.stringContaining('Checkout') });
});

it('refuses an unknown project in one readable line', () => {
  const { exitCode, output } = run('find', '-p', 'Shoop');

  expect(exitCode).toBe(1);
  expect(output).toContain('Shop');
  expect(output).not.toMatch(/\n\s+at /);
});

it('says that a recall was for a project that does not exist', () => {
  const { exitCode, output } = run('recall', '-p', 'Shoop', '-q', 'checkout');

  expect(exitCode).toBe(0);
  expect(output).toContain('There is no project named "Shoop". Did you mean Shop?');
});
