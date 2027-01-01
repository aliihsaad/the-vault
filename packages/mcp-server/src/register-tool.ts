// ============================================================================
// Vault — MCP Tool Registration
// The one place every tool passes through. It closes the tool's input, so a
// field the tool doesn't have is refused instead of silently dropped, and it
// runs the server's preparation before each call.
// ============================================================================

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { closestMatches } from '@the-vault/core';
import { z } from 'zod';
import type { CallContext } from './ask-user.js';

type Handler = (args: Record<string, unknown>, call: CallContext) => unknown;

/** Per tool, the fields it no longer has and what to do instead. */
export type RetiredFields = Record<string, Record<string, string>>;

/**
 * Make every tool registered on the server from now on strict, and run
 * `prepare` before it. If `prepare` throws, the SDK reports the error as that
 * call's result and stays connected.
 */
export function registerStrictly(server: McpServer, prepare: () => void, retired: RetiredFields = {}): void {
  const register = (name: string, description: string, shape: z.ZodRawShape, handler: Handler) => {
    const inputSchema = closed(z.object(shape), retired[name]);
    return server.registerTool(name, { description, inputSchema }, async (args: Record<string, unknown>, call: CallContext) => {
      prepare();
      return await handler(args, call) as never;
    });
  };
  server.tool = register as unknown as McpServer['tool'];
}

/**
 * The same schema, with every object that lists its fields refusing others.
 * Free-form records stay free.
 */
function closed<Schema extends z.core.$ZodType>(schema: Schema, retired: Record<string, string> = {}): Schema {
  const { def } = schema._zod as unknown as { def: z.core.$ZodTypes['_zod']['def'] };
  const rebuilt = (changes: object) => (
    z.core.clone(schema, { ...def, ...changes } as Schema['_zod']['def'], { parent: true })
  );

  switch (def.type) {
    case 'object': {
      const fields = Object.keys(def.shape);
      return rebuilt({
        shape: Object.fromEntries(Object.entries(def.shape).map(([name, field]) => [name, closed(field)])),
        catchall: z.never(),
        error: (issue: z.core.$ZodRawIssue) => (
          issue.code === 'unrecognized_keys' ? describeUnknownFields(issue.keys as string[], fields, retired) : undefined
        ),
      });
    }
    case 'array':
      return rebuilt({ element: closed(def.element) });
    case 'optional':
    case 'nullable':
      return rebuilt({ innerType: closed(def.innerType) });
    default:
      return schema;
  }
}

function describeUnknownFields(unknown: string[], fields: string[], retired: Record<string, string>): string {
  const problems = unknown.map((name) => {
    if (Object.hasOwn(retired, name)) return `\`${name}\` is gone. ${retired[name]}`;
    const [meant] = closestMatches(name, fields, 1);
    return `Unknown field \`${name}\`.${meant ? ` Did you mean \`${meant}\`?` : ''}`;
  });
  const valid = fields.length > 0
    ? `Valid fields: ${fields.map((name) => `\`${name}\``).join(', ')}.`
    : 'This tool takes no fields.';
  return [...problems, valid].join(' ');
}
