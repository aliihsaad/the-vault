// ============================================================================
// Vault — The Connected Client
// The name agents act under. It comes from the client, not from the agent.
// ============================================================================

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { isClaudeDesktop } from './source-app.js';

/** Names in Vault's records that stand for someone other than an agent. */
const NOT_A_CLIENT = ['user', 'owner', 'system', 'agent', 'desktop'];
const LONGEST_NAME = 50;

export function clientName(server: McpServer): string {
  return nameClient(server.server.getClientVersion()?.name);
}

export function nameClient(reported: string | undefined): string {
  const name = (reported ?? '').toLowerCase();
  if (name.includes('codex')) return 'codex';
  if (isClaudeDesktop(name)) return 'claude-desktop';
  const slug = name.replace(/[^a-z0-9]+/g, '-').slice(0, LONGEST_NAME).replace(/^-+|-+$/g, '');
  if (!slug) return 'unknown-client';
  return NOT_A_CLIENT.includes(slug) ? `${slug}-client` : slug;
}
