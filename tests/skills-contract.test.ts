// ============================================================================
// Vault — Skills Contract Tests
// The guides tell agents which tools to call. These tests compare every call in
// them with the tools the real server offers, and follow the main instructions
// word for word.
// ============================================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { VAULT_COLLAB_PACKAGE_SPEC } from '../packages/core/src/services/vault-collab-runtime.service.js';
import { buildVaultCollabCommandContent } from '../packages/desktop/electron/vault-collab-command.js';
import { PROMPT_SNIPPETS, SKILL_ENTRIES } from '../packages/desktop/src/setup-prompts.js';
import { startVaultServer, type VaultServer } from '../packages/mcp-server/src/test-support/vault-server.js';
import collab from './fixtures/vault-collab-tools.json' with { type: 'json' };
import { checkToolCall, fillIn, findToolCalls, findToolNames, sectionOf, type Tool, type ToolCall } from './support/tool-calls.js';

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\r\n/g, '\n');

const memorySkills = { claude: read('skills/claude-vault-skill.md'), codex: read('skills/codex-vault-skill.md') };
const collabTools = collab.tools as Tool[];

const guides: Record<string, string> = {
  'claude-vault-skill.md': memorySkills.claude,
  'codex-vault-skill.md': memorySkills.codex,
  'claude-vault-collab-skill.md': read('skills/claude-vault-collab-skill.md'),
  'codex-vault-collab-skill.md': read('skills/codex-vault-collab-skill.md'),
  'README.md': read('README.md'),
  'the /vault-collab command': buildVaultCollabCommandContent(),
  'the setup prompts': [...PROMPT_SNIPPETS, ...SKILL_ENTRIES].flatMap((entry) => Object.values(entry)).join('\n'),
};

/** Tools the memory skills leave out on purpose. */
const NOT_IN_SKILLS: Record<string, string> = {
  vault_list_dedicated_open_loops: 'vault_list_open_loops shows both kinds',
  vault_count_dedicated_open_loops: 'vault_count_open_loops counts both kinds',
  vault_evaluate_project_gate: 'Vault checks the gate itself when a task is created',
  vault_transition_project_lifecycle: 'only the user turns a project gate on or off',
  vault_convert_project_type: 'a rare repair that the user starts',
  vault_inventory_legacy_loop_candidates: 'only needed before turning a gate on',
  vault_get_open_loop_shadow_telemetry: 'measures the gate, for whoever develops Vault',
};

let server: VaultServer;
let tools: Tool[];

beforeAll(async () => {
  server = await startVaultServer();
  tools = (await server.client.listTools()).tools as Tool[];
}, 30_000);

afterAll(() => server.stop());

/** Calls in prose, plus prompts written as { tool, args }. */
function callsIn(name: string): ToolCall[] {
  const prompts = name === 'the setup prompts'
    ? PROMPT_SNIPPETS.map(({ snippet }) => snippet).filter((snippet) => snippet.startsWith('{'))
    : [];
  return [...findToolCalls(guides[name]!), ...prompts.map((prompt) => JSON.parse(prompt) as ToolCall)];
}

describe('every guide', () => {
  it.each(Object.keys(guides))('names only tools that exist: %s', (name) => {
    const known = new Set([...tools, ...collabTools].map((tool) => tool.name));
    expect(findToolNames(guides[name]!).filter((tool) => !known.has(tool))).toEqual([]);
  });

  it.each(Object.keys(guides))('writes calls the tools accept: %s', (name) => {
    expect(callsIn(name).flatMap((call) => checkToolCall(call, [...tools, ...collabTools]))).toEqual([]);
  });

  it.each(Object.keys(guides).filter((name) => name.endsWith('-skill.md')))('ties every example to its tool: %s', (name) => {
    expect(guides[name]!.match(/```json|vault_\w+\s+\{/g) ?? []).toEqual([]);
  });
});

describe.each(Object.entries(memorySkills))('the %s memory skill', (_client, skill) => {
  it('explains every tool, except those left out on purpose', () => {
    const named = findToolNames(skill);
    expect(tools.map((tool) => tool.name).filter((tool) => !named.includes(tool) && !NOT_IN_SKILLS[tool])).toEqual([]);
  });

  it('leaves Vault Collab to its own skill', () => {
    expect(findToolNames(skill).filter((tool) => tool.startsWith('vault_collab_'))).toEqual(['vault_collab_get_agent_guide']);
  });
});

it('leaves out only tools that exist', () => {
  expect(tools.map((tool) => tool.name)).toEqual(expect.arrayContaining(Object.keys(NOT_IN_SKILLS)));
});

it('checks Vault Collab calls against the version Vault installs', () => {
  // After changing the version: start it, save its tools/list reply in tests/fixtures/vault-collab-tools.json.
  expect(collab.package).toBe(VAULT_COLLAB_PACKAGE_SPEC);
});

it('notices a wrong tool, field, value or missing field', () => {
  const problems = (text: string) => findToolCalls(text).flatMap((call) => checkToolCall(call, [...tools, ...collabTools]));

  expect(problems('vault_update_memory({ item_uid: "<id>", snoozedUntil: "<date>" })'))
    .toEqual(['vault_update_memory has no field "snoozedUntil"']);
  expect(problems('vault_resolve_loop({ item_uid: "<id>", outcome: "done" })')).toEqual([
    'vault_resolve_loop.outcome: "done" is not one of fixed, wont_fix, obsolete, duplicate',
  ]);
  expect(problems('vault_resolve_loop({ outcome: "fixed" })')).toEqual(['vault_resolve_loop needs item_uid']);
  expect(problems('vault_make_coffee()')).toEqual(['vault_make_coffee does not exist']);
  expect(problems('vault_collab_register_session({ project: "<p>", client_type: "codex", workspace_path: "<path>" })'))
    .toEqual(['vault_collab_register_session needs displayName or display_name']);
});

describe.each(Object.entries(memorySkills))('following the %s skill to the letter', (client, skill) => {
  const project = `Shop of ${client}`;
  const oldProject = `Old shop of ${client}`;
  let count = 0;

  /** Make the call the section gives for this tool. */
  async function follow(section: string, tool: string, values: Record<string, unknown> = {}, pick = 0) {
    const call = findToolCalls(sectionOf(skill, section)).filter((found) => found.tool === tool)[pick];
    if (!call) throw new Error(`"${section}" has no ${tool} call`);
    count += 1;
    const { args } = fillIn(call, { '<new unique text>': `${client}-${count}`, ...values });
    return server.call(tool, args);
  }

  it('sets up its brain, and the briefing shows it', async () => {
    const { projects } = await follow('Client Brain Memory', 'vault_list_projects');
    const brain = client === 'codex' ? 'Codex-brain' : 'claude-code-brain';
    expect(projects.map((known: { name: string }) => known.name)).not.toContain(brain);

    const values = { '<your brain project>': brain };
    await follow('Client Brain Memory', 'vault_create_project', values);
    const saved = await follow('Client Brain Memory', 'vault_save_memory', values);
    const briefing = await follow('Client Brain Memory', 'vault_get_project_briefing', values);
    expect(JSON.stringify(briefing)).toContain(saved.item_uid);
  });

  it('creates a project', async () => {
    await follow('Projects', 'vault_create_project', {
      '<project name>': project, '<what it is>': 'A shop.', '<absolute folder path>': server.home,
    });
    expect(JSON.stringify(await server.call('vault_list_projects'))).toContain(project);
  });

  it('gives an old project its type, so it can be saved to', async () => {
    server.sql(
      "INSERT INTO projects (name, created_at, updated_at) VALUES (?, '2025-01-01T00:00:00.000Z', '2025-01-01T00:00:00.000Z')",
      oldProject,
    );
    const { projects } = await follow('Projects', 'vault_list_projects');
    const { version } = projects.find((known: { name: string }) => known.name === oldProject);
    await follow('Projects', 'vault_classify_project', {
      '<project name>': oldProject, '<what it is>': 'An old shop.', '<absolute folder path>': server.home, '<version>': version,
    });
    await server.call('vault_save_memory', {
      title: 'Note', project: oldProject, memory_type: 'session', subject: 'note', summary: 'Works again.',
    });
  });

  it('saves a finished fix without opening a loop', async () => {
    await follow('Saving a Finished Fix', 'vault_save_memory', { '<project name>': project, '<session ID>': 'session-1' });
    expect((await server.call('vault_count_open_loops', { project })).total).toBe(0);
  });

  it('snoozes and closes a memory loop', async () => {
    const { item_uid } = await server.call('vault_save_memory', {
      title: 'Next', project, memory_type: 'session', subject: 'next', summary: 'More to do.', next_steps: ['Do it'],
    });
    const values = { '<loop ID>': item_uid, '<future date>': '2090-01-01', '<what settled it>': 'Done.' };

    await follow('Closing Open Loops', 'vault_update_memory', values);
    expect(await server.call('vault_count_open_loops', { project })).toMatchObject({ total: 0, snoozed: 1 });

    await follow('Closing Open Loops', 'vault_resolve_loop', values);
    expect(await server.call('vault_count_open_loops', { project })).toMatchObject({ total: 0, snoozed: 0 });
  });

  it('opens, snoozes and closes a dedicated loop', async () => {
    const { projects } = await server.call('vault_list_projects');
    const { project_uid } = projects.find((known: { name: string }) => known.name === project);
    const { loop } = await follow('Dedicated Loops', 'vault_create_open_loop', { '<project_uid>': project_uid });
    const values = { '<loop ID>': loop.loopUid, '<future date>': '2090-01-01' };
    const version = async () => (await follow('Dedicated Loops', 'vault_get_open_loop', values)).item.version;

    const { request } = await follow('Dedicated Loops', 'vault_request_loop_snooze', { ...values, '<version>': await version() });
    await follow('Dedicated Loops', 'vault_decide_loop_snooze', { ...values, '<request ID>': request.requestUid, '<version>': await version() });
    expect(await server.call('vault_count_open_loops', { project })).toMatchObject({ total: 0, snoozed: 1 });

    await follow('Dedicated Loops', 'vault_add_loop_evidence', { ...values, '<version>': await version() });
    await follow('Dedicated Loops', 'vault_resolve_open_loop', { ...values, '<version>': await version() });
    expect(await server.call('vault_count_open_loops', { project })).toMatchObject({ total: 0, snoozed: 0 });
  });
});
