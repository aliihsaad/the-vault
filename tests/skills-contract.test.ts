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
  vault_evaluate_project_gate: 'gate_note says the same at the start, and letting urgent work past a gate starts with the user',
  vault_transition_project_lifecycle: 'turning a project gate on or off is rare, and starts with the user',
  vault_convert_project_type: 'a rare repair, and starts with the user',
  vault_inventory_legacy_loop_candidates: 'only needed before turning a gate on',
  vault_get_open_loop_shadow_telemetry: 'measures the gate, for whoever develops Vault',
};

let server: VaultServer;
/** The same vault, from a client that can't show the user a question. */
let mutedServer: VaultServer;
let tools: Tool[];

beforeAll(async () => {
  server = await startVaultServer();
  mutedServer = await startVaultServer({ clientName: 'claude-desktop', canAsk: false, home: server.home });
  tools = (await server.client.listTools()).tools as Tool[];
}, 30_000);

afterAll(async () => {
  await mutedServer.stop();
  await server.stop();
});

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

  it.each(Object.keys(guides))('says nothing about the tasks and AI steps Vault no longer has: %s', (name) => {
    const gone = /task executor|executor (state|status|events)|idleReason|ai_note|context_summary|enrichment|queued (vault )?tasks|task queue|async(hronous)? (summary )?task|model routing|AI provider/gi;
    expect(guides[name]!.match(gone) ?? []).toEqual([]);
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

  it('explains what recall says about its results', () => {
    const recall = sectionOf(skill, 'When to Recall');
    expect(['`strong`', '`weak`', '`none`', '`match_note`', '`replaces`', '`cross_project_matches`',
      '`passage`', '`excerpt`', '`full_text_chars`', '`related_files`'].filter((word) => !recall.includes(word))).toEqual([]);
  });

  it('explains what the reply to a save can say', () => {
    const saving = sectionOf(skill, 'How to Structure a Save');
    expect(['`already_saved: true`', '`file_pending: true`', '`may_replace`'].filter((words) => !saving.includes(words))).toEqual([]);
  });

  it('asks for the details in the full text, where recall can find them', () => {
    expect(sectionOf(skill, 'How to Structure a Save')).toMatch(/\*\*content\*\* — .*names, numbers, error messages/);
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
  async function follow(section: string, tool: string, values: Record<string, unknown> = {}, on = server) {
    const call = findToolCalls(sectionOf(skill, section)).find((found) => found.tool === tool);
    if (!call) throw new Error(`"${section}" has no ${tool} call`);
    count += 1;
    const { args } = fillIn(call, { '<new unique text>': `${client}-${count}`, ...values });
    return on.call(tool, args);
  }

  const save = (title: string, into = project, more: object = {}): Promise<{ item_uid: string }> => server.call('vault_save_memory', {
    title, project: into, memory_type: 'session', subject: title, summary: title, ...more,
  });

  async function createProject(name: string) {
    await follow('Projects', 'vault_create_project', {
      '<project name>': name, '<what it is>': 'A shop.', '<absolute folder path>': join(server.home, name),
    });
  }

  const projectNames = async (): Promise<string[]> => (await server.call('vault_list_projects')).projects.map(({ name }: { name: string }) => name);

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
    await createProject(project);
    expect(await projectNames()).toContain(project);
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
    await save('Works again', oldProject);
  });

  it('saves a finished fix without opening a loop', async () => {
    await follow('Saving a Finished Fix', 'vault_save_memory', { '<project name>': project, '<session ID>': 'session-1' });
    expect((await server.call('vault_count_open_loops', { project })).total).toBe(0);
  });

  it('snoozes and closes a memory loop', async () => {
    const { item_uid } = await save('Next', project, { next_steps: ['Do it'] });
    const values = { '<loop ID>': item_uid, '<future date>': '2090-01-01', '<what settled it>': 'Done.' };

    await follow('Closing Open Loops', 'vault_update_memory', values);
    expect(await server.call('vault_count_open_loops', { project })).toMatchObject({ total: 0, snoozed: 1 });

    await follow('Closing Open Loops', 'vault_resolve_loop', values);
    expect(await server.call('vault_count_open_loops', { project })).toMatchObject({ total: 0, snoozed: 0 });
  });

  it('opens, snoozes and closes a dedicated loop', async () => {
    const { loop } = await openDedicatedLoop();
    const values = { '<loop ID>': loop.loopUid, '<future date>': '2090-01-01' };
    const version = async () => (await follow('Dedicated Loops', 'vault_get_open_loop', values)).item.version;

    server.answer('Yes, snooze it');
    await follow('Dedicated Loops', 'vault_request_loop_snooze', { ...values, '<version>': await version() });
    expect(await server.call('vault_count_open_loops', { project })).toMatchObject({ total: 0, snoozed: 1 });

    await follow('Dedicated Loops', 'vault_add_loop_evidence', { ...values, '<version>': await version() });
    await follow('Dedicated Loops', 'vault_resolve_open_loop', { ...values, '<version>': await version() });
    expect(await server.call('vault_count_open_loops', { project })).toMatchObject({ total: 0, snoozed: 0 });
  });

  it('asks again about a snooze that is still waiting', async () => {
    const { loop } = await openDedicatedLoop();
    const values = { '<loop ID>': loop.loopUid, '<future date>': '2090-01-01', '<version>': loop.version };

    const waiting = await follow('Dedicated Loops', 'vault_request_loop_snooze', values, mutedServer);
    expect(waiting).toMatchObject({ success: false, waiting_for_user: true });
    expect(await server.call('vault_count_open_loops', { project })).toMatchObject({ total: 1, snoozed: 0 });

    server.answer('Yes, snooze it');
    await follow('Dedicated Loops', 'vault_decide_loop_snooze', { ...values, '<request ID>': waiting.request_uid });
    expect(await server.call('vault_count_open_loops', { project })).toMatchObject({ total: 0, snoozed: 1 });
  });

  it('corrects a memory, and puts the old text back', async () => {
    const { item_uid } = await save('Port 3000');
    const values = { '<memory ID>': item_uid, '<what is true now>': 'Port 4000' };
    const summary = async () => (await server.call('vault_get_memory_detail', { item_uid })).summary;

    await follow('Correcting a Memory', 'vault_update_memory', values);
    expect(await summary()).toBe('Port 4000');

    const { versions } = await follow('Correcting a Memory', 'vault_get_memory_history', values);
    expect(versions).toMatchObject([{ changed: ['summary'] }]);

    await follow('Correcting a Memory', 'vault_restore_memory_version', { ...values, '<version_id>': versions[0].version_id });
    expect(await summary()).toBe('Port 3000');
  });

  it('finds a memory that says it in other words, which the question alone does not', async () => {
    const { item_uid } = await save('Session token expired too early');
    const { query_text } = findToolCalls(sectionOf(skill, 'When to Recall'))[0]!.args as { query_text: string };
    expect(await server.call('vault_recall_context', { project, query_text })).not.toMatchObject({ match: 'strong' });

    const reply = await follow('When to Recall', 'vault_recall_context', { '<project name>': project });
    expect(reply.match).toBe('strong');
    expect(reply.top_matches[0]).toMatchObject({ item_uid });
  });

  it('hears at the start which loops the gate asks for', async () => {
    const gated = `Gated shop of ${client}`;
    await createProject(gated);
    const { loop } = await openDedicatedLoop(gated);
    const { project_uid, version } = await findProject(gated);
    await server.call('vault_transition_project_lifecycle', {
      project: gated, next_state: 'gate_active', reason: 'Finish first.', expected_version: version,
      evidence: [{ kind: 'read_back', reference: project_uid, description: 'The loop is there.' }], idempotency_key: `${client}-gate`,
    });

    const reply = await follow('When to Recall', 'vault_recall_context', { '<project name>': gated });
    const [first] = Object.keys(reply);
    expect(sectionOf(skill, 'When to Recall')).toContain(`\`${first}\``);
    expect(reply[first!]).toContain(loop.loopUid);
  });

  it('shows the decision that counts now, and names the one it replaced', async () => {
    const old = await save('Use MySQL for the shop', project, { memory_type: 'decision' });
    const now = await follow('When a Decision Changes', 'vault_save_memory', { '<project name>': project, '<older memory ID>': old.item_uid });

    const { top_matches } = await server.call('vault_recall_context', { project, query_text: 'MySQL for the shop', limit: 1 });
    expect(top_matches).toMatchObject([{ item_uid: now.item_uid, replaces: [{ item_uid: old.item_uid }] }]);
  });

  it('says afterwards what a decision replaced, when Vault noticed it', async () => {
    const old = await save('Opening hours: nine to five', project, { memory_type: 'decision' });
    const now = await save('Opening hours: ten to six', project, { memory_type: 'decision' });
    expect(now).toMatchObject({ may_replace: [{ item_uid: old.item_uid }] });

    await follow('When a Decision Changes', 'vault_update_memory', { '<memory ID>': now.item_uid, '<older memory ID>': old.item_uid });
    expect(await server.call('vault_get_memory_detail', { item_uid: old.item_uid })).toMatchObject({ replacedBy: { itemUid: now.item_uid } });
  });

  it('shows a corrected copy in place of the older one', async () => {
    const note = 'The bakery delivers bread to the shop on weekdays before seven';
    const old = await save(note);
    const now = await save(`${note} thirty`);
    expect(now).toMatchObject({ may_replace: [{ item_uid: old.item_uid }] });

    await follow('When a Decision Changes', 'vault_update_memory', { '<memory ID>': now.item_uid, '<older memory ID>': old.item_uid });
    const { top_matches } = await server.call('vault_recall_context', { project, query_text: 'bakery delivers bread' });
    expect(top_matches).toMatchObject([{ item_uid: now.item_uid, replaces: [{ item_uid: old.item_uid }] }]);
  });

  it('deletes a memory for good once the user says yes', async () => {
    const values = { '<memory ID>': (await save('Outdated')).item_uid };
    await follow('Deleting for Good', 'vault_update_memory', values);
    server.answer('No, keep it');
    expect(await follow('Deleting for Good', 'vault_confirm_delete', values)).toMatchObject({ success: false });
    expect(await queuedForDeletion()).toContain(values['<memory ID>']);

    server.answer('Yes, delete it');
    expect(await follow('Deleting for Good', 'vault_confirm_delete', values)).toMatchObject({ success: true });
    expect(await queuedForDeletion()).not.toContain(values['<memory ID>']);
  });

  it('leaves a delete to the desktop app when the client can\'t ask', async () => {
    const values = { '<memory ID>': (await save('Outdated too')).item_uid };
    await follow('Deleting for Good', 'vault_update_memory', values, mutedServer);
    expect(await follow('Deleting for Good', 'vault_confirm_delete', values, mutedServer))
      .toMatchObject({ success: false, waiting_for_user: true });
    expect(await queuedForDeletion()).toContain(values['<memory ID>']);
  });

  it('merges two projects once the user says yes', async () => {
    const copy = `Copy of ${project}`;
    await createProject(copy);
    const { item_uid } = await save('In the copy', copy);

    server.answer('Yes, merge them');
    await follow('Merging Projects', 'vault_merge_project', { '<project to remove>': copy, '<project to keep>': project });
    expect(await projectNames()).not.toContain(copy);
    expect(await server.call('vault_get_memory_detail', { item_uid })).toMatchObject({ project });
  });

  it('turns a merge into a suggestion when the client can\'t ask, and lets the user answer it', async () => {
    const copy = `Second copy of ${project}`;
    await createProject(copy);
    const waiting = await follow(
      'Merging Projects', 'vault_merge_project', { '<project to remove>': copy, '<project to keep>': project }, mutedServer,
    );
    expect(waiting).toMatchObject({ success: false, waiting_for_user: true });
    expect(await projectNames()).toContain(copy);

    const { proposals } = await follow('Suggestions', 'vault_list_project_proposals');
    expect(proposals).toMatchObject([{ proposal_uid: waiting.proposal_uid }]);
    const values = { '<proposal ID>': waiting.proposal_uid };
    server.answer('Accept it');
    expect(await follow('Suggestions', 'vault_decide_project_proposal', values)).toMatchObject({ success: true, applied: true });
    expect(await projectNames()).not.toContain(copy);
  });

  async function queuedForDeletion(): Promise<string[]> {
    const { items } = await follow('Deleting for Good', 'vault_list_pending_deletes');
    return items.map(({ item_uid }: { item_uid: string }) => item_uid);
  }

  async function findProject(name: string): Promise<{ project_uid: string; version: number }> {
    const { projects } = await server.call('vault_list_projects');
    return projects.find((known: { name: string }) => known.name === name);
  }

  async function openDedicatedLoop(into = project) {
    const { project_uid } = await findProject(into);
    return follow('Dedicated Loops', 'vault_create_open_loop', { '<project_uid>': project_uid });
  }
});
