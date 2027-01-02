import { compareSkill } from './skill-guides.js';

export type McpLaunchConfig = {
  command: string;
  args: string[];
};

type AutoConnectJsonMcpInput = {
  currentConfig: Record<string, any> | null;
  legacyConfig?: Record<string, any> | null;
  launchConfig: McpLaunchConfig;
};

type AutoInstallClaudeSkillInput = {
  bundledSkillContent: string | null;
  installedSkillContent: string | null;
  claudeInstructionsContent: string | null;
};

export function mcpEntriesMatch(entry: any, launchConfig: McpLaunchConfig): boolean {
  return !!entry
    && entry.command === launchConfig.command
    && Array.isArray(entry.args)
    && JSON.stringify(entry.args) === JSON.stringify(launchConfig.args);
}

export function hasAnyMcpEntry(config: Record<string, any> | null | undefined): boolean {
  return !!config?.mcpServers?.['vault-memory'];
}

export function shouldAutoConnectJsonMcp({
  currentConfig,
  legacyConfig,
  launchConfig,
}: AutoConnectJsonMcpInput): boolean {
  const currentEntry = currentConfig?.mcpServers?.['vault-memory'];
  if (mcpEntriesMatch(currentEntry, launchConfig)) {
    return false;
  }

  return !!currentEntry || hasAnyMcpEntry(legacyConfig);
}

export function hasLegacyClaudeSkillReference(content: string | null | undefined): boolean {
  return !!content && (content.includes('claude-vault-skill') || content.includes('## Vault Memory Skill'));
}

export function shouldAutoInstallClaudeSkill({
  bundledSkillContent,
  installedSkillContent,
  claudeInstructionsContent,
}: AutoInstallClaudeSkillInput): boolean {
  if (!bundledSkillContent) {
    return false;
  }

  if (installedSkillContent !== null) {
    return compareSkill(installedSkillContent, bundledSkillContent) === 'outdated';
  }

  return hasLegacyClaudeSkillReference(claudeInstructionsContent);
}

// Codex's config.toml may use Windows or Unix line endings. The functions below
// compare with "\n" and give the content back in the endings it came with.
function toUnixLines(content: string): string {
  return content.replace(/\r\n/g, '\n');
}

function withLineEndingsOf(original: string, content: string): string {
  return original.includes('\r\n') ? toUnixLines(content).replace(/\n/g, '\r\n') : content;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function hasCodexMcpEntry(content: string, serverName: string): boolean {
  const escaped = escapeRegExp(serverName);
  return new RegExp(`\\[mcp_servers(?:\\."${escaped}"|\\.${escaped})\\]`).test(content);
}

export function removeCodexMcpEntry(content: string, serverName: string): string {
  const escaped = escapeRegExp(serverName);
  const cleaned = toUnixLines(content)
    .replace(new RegExp(`\\n*\\[mcp_servers(?:\\."${escaped}"|\\.${escaped})\\]\\n[\\s\\S]*?(?=\\n\\[|$)`, 'g'), '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();
  return withLineEndingsOf(content, cleaned);
}

export function setCodexMcpEntry(content: string, serverName: string, launchConfig: McpLaunchConfig): string {
  const cleaned = removeCodexMcpEntry(content, serverName);
  return withLineEndingsOf(
    content,
    `${cleaned}${cleaned.trim() ? '\n\n' : ''}${buildCodexMcpEntry(serverName, launchConfig)}`,
  );
}

export function hasCurrentCodexMcpEntry(content: string, serverName: string, launchConfig: McpLaunchConfig): boolean {
  return toUnixLines(content).includes(buildCodexMcpEntry(serverName, launchConfig).trim());
}

export function buildCodexMcpEntry(serverName: string, launchConfig: McpLaunchConfig): string {
  return [
    `[mcp_servers.${serverName}]`,
    `command = ${JSON.stringify(launchConfig.command)}`,
    `args = [${launchConfig.args.map((arg) => JSON.stringify(arg)).join(', ')}]`,
    '',
  ].join('\n');
}
