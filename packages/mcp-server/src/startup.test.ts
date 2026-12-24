import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { logProcessExit } from './startup.js';

const serverEntry = join(dirname(fileURLToPath(import.meta.url)), 'index.ts');
const tsxLoader = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;

/** Runs the real server over stdio against a throwaway home folder. */
describe('MCP server startup', () => {
  let home: string;
  let dbPath: string;
  let client: Client;
  let stderr: string;

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'vault-mcp-startup-'));
    dbPath = join(home, 'Vault', 'registry', 'vault.db');
    stderr = '';
  });

  afterEach(async () => {
    await client.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  async function connect(env: Record<string, string> = {}): Promise<void> {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', tsxLoader, serverEntry],
      env: { ...process.env as Record<string, string>, HOME: home, USERPROFILE: home, ...env },
      stderr: 'pipe',
    });
    transport.stderr!.on('data', (chunk) => { stderr += String(chunk); });
    client = new Client({ name: 'startup-test', version: '1.0.0' });
    await client.connect(transport);
  }

  it('answers the handshake and lists its tools before opening the vault', async () => {
    await connect();
    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name)).toContain('vault_list_projects');
    expect(existsSync(dbPath)).toBe(false);

    const result = await client.callTool({ name: 'vault_list_projects', arguments: {} });
    expect(result.isError).toBeFalsy();
    expect(existsSync(dbPath)).toBe(true);
  }, 30_000);

  it('stays connected when the vault cannot be opened and recovers on a later call', async () => {
    mkdirSync(dbPath, { recursive: true }); // a folder where the database file belongs
    await connect();

    const failed = await client.callTool({ name: 'vault_list_projects', arguments: {} });
    expect(failed.isError).toBe(true);
    expect(JSON.stringify(failed.content)).toContain('Vault could not be opened');

    rmSync(dbPath, { recursive: true });
    const recovered = await client.callTool({ name: 'vault_list_projects', arguments: {} });
    expect(recovered.isError).toBeFalsy();
  }, 30_000);

  it('logs connection, vault opening and why it exited', async () => {
    await connect();
    await client.callTool({ name: 'vault_list_projects', arguments: {} });
    await client.close();

    await vi.waitFor(() => expect(stderr).toContain('exiting with code 0'), 5_000);
    expect(stderr).toMatch(/client startup-test connected \d+ ms after launch/);
    expect(stderr).toMatch(/vault opened in \d+ ms/);
    expect(stderr).toContain('automatic backups are on');
    expect(stderr).toContain('client closed the connection');
  }, 30_000);

  it('runs background tasks once the vault is in use and still exits when the client disconnects', async () => {
    await connect({ VAULT_TASK_EXECUTOR_POLL_MS: '20' });
    await client.callTool({ name: 'vault_list_projects', arguments: {} });
    await vi.waitFor(async () => {
      const result = await client.callTool({ name: 'vault_get_task_executor_status', arguments: {} });
      expect(JSON.parse((result.content as Array<{ text: string }>)[0].text).running).toBe(true);
    }, 5_000);
    await client.close();

    await vi.waitFor(() => expect(stderr).toContain('exiting with code 0'), 5_000);
  }, 30_000);

  it('turns background tasks off and on for good through its tools', async () => {
    const call = async (name: string) => {
      const result = await client.callTool({ name, arguments: {} });
      return JSON.parse((result.content as Array<{ text: string }>)[0].text);
    };
    await connect({ VAULT_TASK_EXECUTOR_POLL_MS: '20' });
    expect((await call('vault_stop_task_executor')).running).toBe(false);
    await client.close();

    await connect({ VAULT_TASK_EXECUTOR_POLL_MS: '20' });
    await call('vault_list_projects');
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(await call('vault_get_task_executor_status')).toMatchObject({ running: false, idleReason: expect.any(String) }); // Polling, but off.
    expect((await call('vault_start_task_executor')).running).toBe(true);
  }, 30_000);

  it('does not run background tasks when told not to', async () => {
    await connect({ VAULT_TASK_EXECUTOR_POLL_MS: '20', VAULT_AUTO_START_TASK_EXECUTOR: 'false' });
    await client.callTool({ name: 'vault_list_projects', arguments: {} });
    await new Promise((resolve) => setTimeout(resolve, 500));
    const result = await client.callTool({ name: 'vault_get_task_executor_status', arguments: {} });
    expect(JSON.parse((result.content as Array<{ text: string }>)[0].text).running).toBe(false);
  }, 30_000);
});

describe('logProcessExit', () => {
  it('records the error behind a crash', () => {
    const lines: string[] = [];
    const proc = new EventEmitter();
    logProcessExit(proc, (line) => lines.push(line));

    proc.emit('uncaughtExceptionMonitor', new Error('write EPIPE'), 'uncaughtException');
    proc.emit('exit', 1);

    expect(lines[0]).toContain('uncaughtException: Error: write EPIPE');
    expect(lines[1]).toContain('exiting with code 1');
  });
});
