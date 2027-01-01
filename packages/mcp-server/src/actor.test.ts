import { describe, expect, it } from 'vitest';
import { nameClient } from './actor.js';

describe('nameClient', () => {
  it.each([
    ['claude-code', 'claude-code'],
    ['codex-mcp-client', 'codex'],
    ['claude-ai', 'claude-desktop'],
    ['local-agent-mode-vault-memory', 'claude-desktop'],
    ['custom3p-main', 'claude-desktop'],
    ['Cursor (VS Code)', 'cursor-vs-code'],
    ['x'.repeat(90), 'x'.repeat(50)],
  ])('calls %s %s', (reported, name) => {
    expect(nameClient(reported)).toBe(name);
  });

  it.each([undefined, '', '  ', '日本'])('has a name for a client that gives none: %j', (reported) => {
    expect(nameClient(reported)).toBe('unknown-client');
  });

  it.each(['user', 'User', 'system', 'agent', 'desktop', ' owner '])('lets no client pass for someone else: %s', (reported) => {
    expect(nameClient(reported)).toBe(`${reported.trim().toLowerCase()}-client`);
  });
});
