// ============================================================================
// Vault — MCP Server Startup Helpers
// Keeps slow vault work out of the connection handshake and leaves a trace of
// every start and exit.
// ============================================================================

import type { EventEmitter } from 'node:events';
import { writeSync } from 'node:fs';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

type Log = (line: string) => void;

/**
 * Write one diagnostic line. stdout carries the MCP protocol, so this goes to
 * stderr, which MCP clients keep in their server log. The write is synchronous
 * so that lines written while exiting are not lost.
 */
export function logToStderr(line: string): void {
  try {
    writeSync(2, `[vault-mcp ${process.pid}] ${line}\n`);
  } catch {
    // The client may already have closed the pipe; logging must never crash us.
  }
}

/**
 * Run `prepare` before every tool registered on the server from now on. If it
 * throws, the SDK reports the error as that call's result and stays connected.
 */
export function runBeforeEveryTool(server: McpServer, prepare: () => void): void {
  const register = server.tool.bind(server) as (...args: unknown[]) => unknown;

  server.tool = ((...args: unknown[]) => {
    const handler = args.pop() as (...handlerArgs: unknown[]) => unknown;
    return register(...args, (...handlerArgs: unknown[]) => {
      prepare();
      return handler(...handlerArgs);
    });
  }) as McpServer['tool'];
}

/**
 * Log crashes and exits without changing how the process ends. A start with no
 * matching exit line means the process was killed or crashed in native code.
 */
export function logProcessExit(proc: EventEmitter, log: Log): void {
  proc.on('uncaughtExceptionMonitor', (error: unknown, origin: string) => {
    log(`${origin}: ${error instanceof Error ? error.stack ?? error.message : String(error)}`);
  });
  proc.on('exit', (code: number) => log(`exiting with code ${code}`));
}
