/** The `/vault-collab` command this app installs for Claude Code. */
export function buildVaultCollabCommandContent(): string {
  return [
    '---',
    'description: Register this session with Vault Collab, show active inbox state, and ask before claiming handoffs.',
    '---',
    '',
    '# Vault Collab',
    '',
    'Use Vault Collab MCP for this session.',
    '',
    '1. If `vault_collab_register_session` is unavailable, say that Vault Collab MCP is not connected and tell the user to run Vault Settings -> Client setup -> Connect Vault Collab MCP.',
    '2. If this session is not registered, register it: `vault_collab_register_session({ display_name: "<short name for this session>", client_type: "claude-code", project: "<project name>", workspace_path: "<absolute folder path>", capabilities: ["<what you can do>"] })`.',
    '3. Report the current registered session state.',
    '4. List the inbox: `vault_collab_list_inbox({ target_project: "<project name>" })`.',
    '5. Show available handoffs briefly and ask before calling `vault_collab_claim_handoff`.',
    '6. Do not claim, resolve, reopen, or execute risky work without user approval.',
    '',
  ].join('\n');
}
