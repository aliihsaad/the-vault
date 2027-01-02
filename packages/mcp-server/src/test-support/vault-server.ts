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
import { ElicitRequestSchema, type ElicitRequestFormParams, type ElicitResult } from '@modelcontextprotocol/sdk/types.js';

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

export interface AskedQuestion {
  message: string;
  options: string[];
}

/** The option the user picks, or anything else their client can send back. */
export type UserAnswer = string | ElicitResult | ((question: AskedQuestion) => Promise<string | ElicitResult>);

export interface VaultServerOptions {
  clientName?: string;
  /** Whether the client can show the user a question. */
  canAsk?: boolean;
  /** Connect to the vault of another server instead of a new one. */
  home?: string;
  env?: Record<string, string>;
}

export interface VaultServer {
  client: Client;
  home: string;
  /** The process running the server. */
  pid: number;
  /** What Vault asked the user, oldest first. */
  questions: AskedQuestion[];
  /** How the user answers from now on. Without this they close every question. */
  answer(answer: UserAnswer): void;
  /** Call a tool and return whatever it answers. */
  ask(name: string, args?: Record<string, unknown>): Promise<ToolReply>;
  /** Call a tool that has to succeed. */
  call(name: string, args?: Record<string, unknown>): Promise<any>;
  /** Call a tool that has to refuse, and return what it says. */
  refusal(name: string, args?: Record<string, unknown>): Promise<string>;
  /** Change the database directly, for states no tool can produce any more. */
  sql(statement: string, ...values: unknown[]): void;
  /** Read the database directly, for what no tool shows. */
  rows(query: string, ...values: unknown[]): any[];
  stop(): Promise<void>;
}

export async function startVaultServer(options: VaultServerOptions = {}): Promise<VaultServer> {
  const { clientName = 'claude-code', canAsk = true } = options;
  const home = options.home ?? mkdtempSync(join(tmpdir(), 'vault-mcp-'));
  const client = new Client({ name: clientName, version: '1.0.0' }, { capabilities: canAsk ? { elicitation: {} } : {} });
  const questions: AskedQuestion[] = [];
  let userAnswer: UserAnswer = { action: 'cancel' };
  if (canAsk) {
    client.setRequestHandler(ElicitRequestSchema, async ({ params }) => {
      const { answer: field } = (params as ElicitRequestFormParams).requestedSchema.properties;
      const question = { message: params.message, options: (field as { enum: string[] }).enum };
      questions.push(question);
      const answer = typeof userAnswer === 'function' ? await userAnswer(question) : userAnswer;
      return typeof answer === 'string' ? { action: 'accept', content: { answer } } : answer;
    });
  }
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', tsxLoader, serverEntry],
    env: {
      ...process.env as Record<string, string>,
      HOME: home,
      USERPROFILE: home,
      ...options.env,
    },
    stderr: 'ignore',
  });
  await client.connect(transport);

  function withDatabase<T>(use: (db: any) => T): T {
    const db = new Database(join(home, 'Vault', 'registry', 'vault.db'));
    try {
      return use(db);
    } finally {
      db.close();
    }
  }

  async function ask(name: string, args: Record<string, unknown> = {}): Promise<ToolReply> {
    const result = await client.callTool({ name, arguments: args });
    const { text } = (result.content as Array<{ text: string }>)[0]!;
    return { isError: result.isError === true, text, json: parseJson(text) };
  }

  return {
    client,
    home,
    pid: transport.pid!,
    questions,
    answer(answer) {
      userAnswer = answer;
    },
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
      withDatabase((db) => db.prepare(statement).run(...values));
    },
    rows(query, ...values) {
      return withDatabase((db) => db.prepare(query).all(...values));
    },
    async stop() {
      await client.close();
      if (options.home) return;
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
