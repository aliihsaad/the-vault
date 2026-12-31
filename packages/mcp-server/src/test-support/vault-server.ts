// ============================================================================
// Vault — Test Support
// Runs the real MCP server over stdio against a throwaway home folder.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const serverEntry = join(dirname(fileURLToPath(import.meta.url)), '..', 'index.ts');
const require = createRequire(import.meta.url);
const tsxLoader = pathToFileURL(require.resolve('tsx')).href;
// Core owns the database driver.
const Database = createRequire(new URL('../../../core/package.json', import.meta.url))('better-sqlite3');

export interface ToolReply {
  isError: boolean;
  text: string;
  /** The reply as JSON, or null when it is plain text. */
  json: any;
}

export interface VaultServer {
  client: Client;
  home: string;
  /** Call a tool and return whatever it answers. */
  ask(name: string, args?: Record<string, unknown>): Promise<ToolReply>;
  /** Call a tool that has to succeed. */
  call(name: string, args?: Record<string, unknown>): Promise<any>;
  /** Call a tool that has to refuse, and return what it says. */
  refusal(name: string, args?: Record<string, unknown>): Promise<string>;
  /** Change the database directly, for states no tool can produce any more. */
  sql(statement: string, ...values: unknown[]): void;
  stop(): Promise<void>;
}

export async function startVaultServer(): Promise<VaultServer> {
  const home = mkdtempSync(join(tmpdir(), 'vault-mcp-'));
  const client = new Client({ name: 'claude-code', version: '1.0.0' });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ['--import', tsxLoader, serverEntry],
    env: {
      ...process.env as Record<string, string>,
      HOME: home,
      USERPROFILE: home,
      VAULT_AUTO_START_TASK_EXECUTOR: 'false',
    },
    stderr: 'ignore',
  }));

  async function ask(name: string, args: Record<string, unknown> = {}): Promise<ToolReply> {
    const result = await client.callTool({ name, arguments: args });
    const { text } = (result.content as Array<{ text: string }>)[0]!;
    return { isError: result.isError === true, text, json: parseJson(text) };
  }

  return {
    client,
    home,
    ask,
    async call(name, args) {
      const reply = await ask(name, args);
      if (reply.isError) throw new Error(`${name} failed: ${reply.text}`);
      return reply.json;
    },
    async refusal(name, args) {
      const reply = await ask(name, args);
      if (!reply.isError) throw new Error(`${name} should have refused: ${reply.text}`);
      return reply.json?.error ?? reply.text;
    },
    sql(statement, ...values) {
      const db = new Database(join(home, 'Vault', 'registry', 'vault.db'));
      try {
        db.prepare(statement).run(...values);
      } finally {
        db.close();
      }
    },
    async stop() {
      await client.close();
      rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    },
  };
}

function parseJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
