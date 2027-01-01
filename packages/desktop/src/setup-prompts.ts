// ============================================================================
// Vault Desktop — Setup prompts
// The guides and prompts a user copies into another client. Every tool call in
// them is checked against the real server by tests/skills-contract.test.ts.
// ============================================================================

export type SkillEntry = {
  id: string;
  title: string;
  path: string;
  summary: string;
  snippet: string;
  assistantPrompt: string;
};

export const SKILL_ENTRIES: SkillEntry[] = [
  {
    id: 'codex-skill',
    title: 'Codex skill',
    path: 'skills/codex-vault-skill.md',
    summary: 'Install this when Codex should recall prior work, bootstrap Codex-brain if needed, and save structured handoffs consistently.',
    snippet: [
      'Best practice:',
      '- Install the full Markdown file, not just the short notes.',
      '- Keep it close to Codex project instructions or workspace guidance.',
      '- Use it with Vault MCP tools so Codex can recall and save directly.',
      '- Let Codex verify Codex-brain with vault_list_projects before it saves durable assistant lessons.',
      '- Use Vault Collab MCP tools only when the optional live inbox server is attached.',
    ].join('\n'),
    assistantPrompt: [
      'Use the file skills/codex-vault-skill.md as the operating guide for Codex.',
      'Tell me where Codex project instructions should store it, how to reference it, how to bootstrap Codex-brain if missing, and how to verify Vault recall/save plus Vault Collab MCP behavior after installation.',
    ].join('\n'),
  },
  {
    id: 'claude-skill',
    title: 'Claude skill',
    path: 'skills/claude-vault-skill.md',
    summary: 'Install this when Claude should recall continuity, bootstrap claude-code-brain or claude-desktop-brain, and save higher-signal decisions.',
    snippet: [
      'Best practice:',
      '- Install the full Markdown file into Claude instructions or project guidance.',
      '- Keep the file path stable so later setup prompts can reference it directly.',
      '- Use it alongside the Vault MCP server config, not instead of it.',
      '- Let Claude verify claude-code-brain or claude-desktop-brain with vault_list_projects before it saves durable operating lessons.',
      '- Use Vault Collab MCP tools only when the optional live inbox server is attached.',
    ].join('\n'),
    assistantPrompt: [
      'Use the file skills/claude-vault-skill.md as the operating guide for Claude.',
      'Tell me where Claude instructions should store it, how to connect Vault MCP beside it, how to bootstrap claude-code-brain or claude-desktop-brain if missing, and how to verify recall/save plus Vault Collab MCP flows afterwards.',
    ].join('\n'),
  },
  {
    id: 'codex-collab-skill',
    title: 'Codex Collab skill',
    path: 'skills/codex-vault-collab-skill.md',
    summary: 'Install this when Codex joins the Vault Collab coordination layer — registering sessions, draining attention, and claiming/updating/resolving handoffs. Separate from the memory skill.',
    snippet: [
      'Best practice:',
      '- Install alongside the Codex memory skill, not instead of it.',
      '- Only needed when the optional Vault Collab MCP server is attached.',
      '- Have Codex read vault_collab_get_agent_guide as the authoritative live loop.',
      '- Keep session tokens private; never claim work owned by another active session.',
    ].join('\n'),
    assistantPrompt: [
      'Use the file skills/codex-vault-collab-skill.md as the Vault Collab operating guide for Codex.',
      'Tell me how Codex should register a session, drain attention, claim and update handoffs, and resolve only after verification.',
    ].join('\n'),
  },
  {
    id: 'claude-collab-skill',
    title: 'Claude Collab skill',
    path: 'skills/claude-vault-collab-skill.md',
    summary: 'Install this when Claude joins the Vault Collab coordination layer — registering sessions, draining attention, and claiming/updating/resolving handoffs. Separate from the memory skill.',
    snippet: [
      'Best practice:',
      '- Install alongside the Claude memory skill, not instead of it.',
      '- Only needed when the optional Vault Collab MCP server is attached.',
      '- Have Claude read vault_collab_get_agent_guide as the authoritative live loop.',
      '- Keep session tokens private; never claim work owned by another active session.',
    ].join('\n'),
    assistantPrompt: [
      'Use the file skills/claude-vault-collab-skill.md as the Vault Collab operating guide for Claude.',
      'Tell me how Claude should register a session, drain attention, claim and update handoffs, and resolve only after verification.',
    ].join('\n'),
  },
];

export const PROMPT_SNIPPETS = [
  {
    id: 'recall-prompt',
    title: 'Recall for a task',
    description: 'Use this before continuing prior project work or debugging an existing feature.',
    snippet: JSON.stringify(
      {
        tool: 'vault_recall_context',
        args: {
          project: 'the-vault',
          query_text: 'How do the desktop settings connect MCP clients?',
          keywords: ['electron', 'client setup', 'codex', 'claude'],
        },
      },
      null,
      2,
    ),
  },
  {
    id: 'save-prompt',
    title: 'Implementation save',
    description: 'Use this after a substantial fix, decision, or handoff worth preserving.',
    snippet: JSON.stringify(
      {
        tool: 'vault_save_memory',
        args: {
          title: 'Desktop settings UI update',
          project: 'the-vault',
          memory_type: 'session',
          subject: 'Desktop MCP and prompt settings UI',
          summary: 'Added MCP connection snippets, skill references, and reusable prompt templates to the desktop settings screen.',
          keywords: ['desktop', 'settings', 'mcp', 'skills', 'prompts'],
          tags: ['ui', 'desktop', 'implementation'],
          routine_type: 'implementation',
          source_app: 'codex',
          related_files: ['packages/desktop/src/components/SettingsView.tsx', 'packages/desktop/src/app.css'],
          next_steps: ['Validate the renderer on Windows and confirm copy-to-clipboard behavior.'],
        },
      },
      null,
      2,
    ),
  },
  {
    id: 'protocol-rules',
    title: 'Protocol reminder',
    description: 'Short rules pulled from the protocol and skill guidance.',
    snippet: [
      'Recall before continuing prior project work.',
      'Save only significant outcomes, decisions, handoffs, or reusable summaries.',
      'Keep the subject specific and the next_steps explicit.',
      'Recall looks for words: put 3 to 6 other words for the same thing in keywords.',
      'A weak match is not an answer. Ask once more with other words, or treat it as not saved.',
      'When a decision changes, save the new one with supersedes.',
      'Use real file names, function names, and module names in keywords.',
    ].join('\n'),
  },
  {
    id: 'brain-collab-prompt',
    title: 'Brain + Collab setup',
    description: 'Use this after MCP is connected so the client creates its brain and registers with the live inbox.',
    snippet: [
      'Use the installed Vault guide as your operating protocol.',
      'Your brain project is Codex-brain for Codex, claude-code-brain for Claude Code, or claude-desktop-brain for Claude Desktop. First run vault_list_projects().',
      'If your brain is missing, create the project first: vault_create_project({ name: "<your brain project>", project_type: "brain_context", memory_purpose: "Durable operating lessons, user preferences and verified workflows." })',
      'Then save one bootstrap brain memory in it: vault_save_memory({ title: "Durable operating memory", project: "<your brain project>", memory_type: "reference", subject: "Durable operating memory", summary: "This project stores durable operating lessons, user preferences and verified workflows.", priority: "canonical" })',
      'Load your brain with vault_get_project_briefing({ project: "<your brain project>" }), then recall the current project for task context.',
      'If Vault Collab MCP tools are attached, ask once whether to use it for this session. Shortcut: /vault-collab means opt in, register with vault_collab_register_session and a short display_name, show current state, and list available work with vault_collab_list_inbox.',
      'Call vault_collab_claim_handoff only after user approval or when the session is clearly idle.',
    ].join('\n'),
  },
] as const;
