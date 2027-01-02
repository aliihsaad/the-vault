import type { SourceApp } from '@the-vault/core';

// Client names used by the Claude desktop app: Code-tab/agent-mode sessions send
// "local-agent-mode-<server>" (verified live), and its custom-server host uses
// "custom3p-main". Neither contains "claude". Its chat is "claude-ai".
const CLAUDE_DESKTOP_CLIENT_PREFIXES = ['claude-ai', 'local-agent-mode', 'custom3p'];

/** Whether a client's own name, in lower case, is one of the Claude desktop app's. */
export function isClaudeDesktop(name: string): boolean {
  return CLAUDE_DESKTOP_CLIENT_PREFIXES.some((prefix) => name.startsWith(prefix));
}

/**
 * Map the MCP client name from the initialize handshake (e.g. "claude-code",
 * "claude-ai", "codex-mcp-client") to a Vault source app. Agent writes always
 * come from some MCP client, so unknown clients are "other" rather than
 * "manual", which is reserved for writes a person makes in the desktop UI.
 */
export function detectSourceApp(clientName: string | undefined): SourceApp {
  const name = (clientName ?? '').toLowerCase();
  if (name.includes('claude') || isClaudeDesktop(name)) {
    return 'claude';
  }
  if (name.includes('codex')) return 'codex';
  if (name.includes('openclaw')) return 'openclaw';
  return 'other';
}
