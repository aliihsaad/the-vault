// ============================================================================
// Vault — Asking the User
// The only place that puts a question to the user. It goes to the client the
// agent runs in, which shows it itself, so the agent can neither see nor
// answer it. What the answer means is up to the tool.
// ============================================================================

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import { ErrorCode, McpError, type ServerNotification, type ServerRequest } from '@modelcontextprotocol/sdk/types.js';

/** What the SDK tells a tool about the call it is answering. */
export type CallContext = RequestHandlerExtra<ServerRequest, ServerNotification>;

export interface Question {
  message: string;
  options: string[];
}

export type Answer =
  | { kind: 'picked'; option: string }
  | { kind: 'no_answer'; how: 'declined' | 'closed' | 'empty' | 'cancelled' | 'failed'; detail?: string }
  | { kind: 'cannot_ask' };

/** The user may be away. The client can end the call sooner, and then the question goes too. */
const LONGEST_WAIT_MS = 24 * 60 * 60 * 1000;

/**
 * Only an option the user picked counts. Codex in full-access mode accepts a
 * question without fields by itself, so there is always one to fill in, and
 * none of the options is filled in beforehand.
 */
export async function askUser(server: McpServer, call: CallContext, { message, options }: Question): Promise<Answer> {
  if (!server.server.getClientCapabilities()?.elicitation?.form) return { kind: 'cannot_ask' };

  try {
    const reply = await server.server.elicitInput({
      mode: 'form',
      message,
      requestedSchema: {
        type: 'object',
        properties: { answer: { type: 'string', title: 'Your answer', enum: options } },
        required: ['answer'],
      },
    }, { timeout: LONGEST_WAIT_MS, signal: call.signal, relatedRequestId: call.requestId });

    if (call.signal.aborted) return { kind: 'no_answer', how: 'cancelled' };
    if (reply.action === 'decline') return { kind: 'no_answer', how: 'declined' };
    if (reply.action === 'cancel') return { kind: 'no_answer', how: 'closed' };
    const option = options.find((candidate) => candidate === reply.content?.answer);
    return option ? { kind: 'picked', option } : { kind: 'no_answer', how: 'empty' };
  } catch (error) {
    if (call.signal.aborted) return { kind: 'no_answer', how: 'cancelled' };
    // The SDK's own check of the answer against the options.
    if (error instanceof McpError && error.code === ErrorCode.InvalidParams) return { kind: 'no_answer', how: 'empty' };
    return { kind: 'no_answer', how: 'failed', detail: error instanceof Error ? error.message : String(error) };
  }
}
