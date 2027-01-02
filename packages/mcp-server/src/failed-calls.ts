// ============================================================================
// Vault — Failed Calls
// Sees every tool call that ends with an error. Also those that end before a
// tool runs, because of a wrong field or a tool that doesn't exist.
// ============================================================================

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { describeError } from './tool-errors.js';

/** What the SDK puts in front of a refusal. The tool is known anyway. */
const SDK_PREFIX = /^MCP error -?\d+: (Input validation error: )?(Invalid arguments for tool \S+: )?/;
const LONGEST_TOOL_NAME = 100;

type AnswerCall = (request: { params: { name: string } }, extra: unknown) => unknown;

/**
 * Call `record` for each failed call, after the agent has its reply. Has to
 * come before the first tool, because the SDK then starts to answer calls.
 */
export function watchFailedCalls(server: McpServer, record: (tool: string, error: string) => void, report: (line: string) => void): void {
  const setRequestHandler = server.server.setRequestHandler.bind(server.server) as (schema: unknown, answer: AnswerCall) => void;

  const watched = (schema: unknown, answer: AnswerCall) => {
    if (schema !== CallToolRequestSchema) return setRequestHandler(schema, answer);
    setRequestHandler(schema, async (request, extra) => {
      const reply = await answer(request, extra);
      const error = readError(reply);
      if (error !== null) {
        setImmediate(() => {
          try {
            record(request.params.name.slice(0, LONGEST_TOOL_NAME), error);
          } catch (cause) {
            report(`a failed call could not be recorded: ${describeError(cause)}`);
          }
        });
      }
      return reply;
    });
  };
  server.server.setRequestHandler = watched as typeof server.server.setRequestHandler;
}

/** What the agent was told, or null when the call went well. */
function readError(reply: unknown): string | null {
  const { isError, content = [] } = reply as { isError?: boolean; content?: Array<{ type: string; text?: string }> };
  if (!isError) return null;
  const text = content.map((part) => part.text ?? '').join('\n');
  return (readJsonError(text) ?? text).replace(SDK_PREFIX, '').replace(/^Error: /, '');
}

/** Some tools refuse with `{ error, reason_code, ... }`. */
function readJsonError(text: string): string | null {
  try {
    const { error } = JSON.parse(text) as { error?: unknown };
    return typeof error === 'string' ? error : null;
  } catch {
    return null;
  }
}
