// ============================================================================
// Vault — User Decision Tests
// Every action that is the user's to decide, on the real server, with every
// way a question can end. Only a picked yes may change anything.
// ============================================================================

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startVaultServer, type VaultServer } from './test-support/vault-server.js';

/** Something to decide about. */
interface Subject {
  args: Record<string, unknown>;
  isDone(): Promise<boolean>;
  /** Something changes that the question was about. */
  change(): Promise<unknown>;
}

interface Action {
  name: string;
  tool: string;
  yes: string;
  no: string;
  /** What the reply says stayed as it was. */
  unchanged: string;
  prepare(name: string): Promise<Subject>;
}

let server: VaultServer;
let silent: VaultServer;

beforeAll(async () => {
  server = await startVaultServer();
  silent = await startVaultServer({ home: server.home, canAsk: false });
}, 30_000);

afterAll(async () => {
  await silent.stop();
  await server.stop();
});

async function project(name: string): Promise<{ uid: string; version: number }> {
  await server.call('vault_create_project', {
    name, project_type: 'work_project', description: `${name} for tests.`, canonical_root: server.home,
  });
  return find(name);
}

async function find(name: string): Promise<any> {
  const { projects } = await server.call('vault_list_projects');
  const found = projects.find((candidate: { name: string }) => candidate.name === name);
  return found && { ...found, uid: found.project_uid };
}

async function memory(projectName: string, title: string): Promise<string> {
  const { item_uid } = await server.call('vault_save_memory', {
    title, project: projectName, memory_type: 'decision', subject: title, summary: `${title} summary`,
  });
  return item_uid;
}

async function loop(projectUid: string, title: string): Promise<{ loopUid: string; version: number }> {
  const created = await server.call('vault_create_open_loop', {
    project_uid: projectUid,
    title,
    commitment: 'Ship it.',
    deferred_reason: 'Waiting for the keys.',
    owner_kind: 'user',
    owner_reference: 'owner',
    immediate_next_action: 'Ask for the keys',
    trigger_kind: 'dependency',
    trigger_value: 'Keys arrive',
    current_evidence_summary: 'Built, not live.',
    closure_criteria: 'A paid test order.',
    priority: 'high',
    dedupe_key: title,
    source_context: { origin: 'test' },
    idempotency_key: `create ${title}`,
  });
  return created.loop;
}

async function gatedProject(name: string): Promise<{ uid: string; version: number }> {
  const { uid, version } = await project(name);
  await server.call('vault_transition_project_lifecycle', {
    project: name,
    next_state: 'gate_active',
    reason: 'Finish open work first.',
    evidence: [{ kind: 'read_back', reference: 'vault', description: 'Checked.' }],
    expected_version: version,
    idempotency_key: `gate on ${name}`,
  });
  await loop(uid, `${name} checkout`);
  return find(name);
}

function suggest(projectName: string, uid: string): void {
  server.sql(
    `INSERT INTO project_proposals (proposal_uid, project, proposal_type, payload_json, rationale, status, evidence_item_uids_json, created_by, created_at, updated_at)
     VALUES (?, ?, 'description', ?, 'Its memories are all about payments.', 'pending', '[]', 'agent', '2026-01-01', '2026-01-01')`,
    uid, projectName, JSON.stringify({ type: 'description', description: 'Takes payments.' }),
  );
}

const ACTIONS: Action[] = [
  {
    name: 'deleting a memory',
    tool: 'vault_confirm_delete',
    yes: 'Yes, delete it',
    no: 'No, keep it',
    unchanged: 'Nothing was deleted.',
    async prepare(name) {
      await project(name);
      const uid = await memory(name, `${name} notes`);
      await server.call('vault_archive_memory', { item_uid: uid });
      return {
        args: { item_uids: [uid] },
        isDone: async () => (await server.ask('vault_get_memory_detail', { item_uid: uid })).isError,
        change: () => server.call('vault_update_memory', { item_uid: uid, summary: 'Rewritten.' }),
      };
    },
  },
  {
    name: 'merging projects',
    tool: 'vault_merge_project',
    yes: 'Yes, merge them',
    no: 'No, keep both',
    unchanged: 'Nothing was merged.',
    async prepare(name) {
      await project(name);
      await project(`${name} target`);
      await memory(name, 'Zebra migration');
      return {
        args: { source_project: name, target_project: `${name} target` },
        isDone: async () => !await find(name),
        change: () => memory(name, 'One more'),
      };
    },
  },
  {
    name: 'accepting a suggestion',
    tool: 'vault_decide_project_proposal',
    yes: 'Accept it',
    no: 'Decide later',
    unchanged: 'The suggestion is still waiting.',
    async prepare(name) {
      await project(name);
      suggest(name, `prop_${name}`);
      return {
        args: { proposal_uid: `prop_${name}` },
        isDone: async () => (await find(name)).description === 'Takes payments.',
        change: async () => server.sql('UPDATE project_proposals SET status = ? WHERE proposal_uid = ?', 'superseded', `prop_${name}`),
      };
    },
  },
  {
    name: 'snoozing a dedicated loop',
    tool: 'vault_request_loop_snooze',
    yes: 'Yes, snooze it',
    no: 'No, keep it open',
    unchanged: 'The loop was not snoozed.',
    async prepare(name) {
      const { uid } = await project(name);
      const { loopUid, version } = await loop(uid, `${name} checkout`);
      return {
        args: { loop_uid: loopUid, reason: 'The bank is closed.', snoozed_until: '2099-01-01', expected_version: version, idempotency_key: `snooze ${name}` },
        isDone: async () => (await server.call('vault_get_open_loop', { loop_uid: loopUid })).item.state === 'snoozed',
        change: async () => server.call('vault_add_loop_evidence', {
          loop_uid: loopUid,
          evidence: [{ kind: 'read_back', reference: 'vault', description: 'Checked.' }],
          current_evidence_summary: 'The keys arrived.',
          expected_version: (await server.call('vault_get_open_loop', { loop_uid: loopUid })).item.version,
          idempotency_key: `evidence ${name}`,
        }),
      };
    },
  },
  {
    name: 'turning a gate off',
    tool: 'vault_transition_project_lifecycle',
    yes: 'Yes, turn it off',
    no: 'No, keep it on',
    unchanged: 'The gate is still on.',
    async prepare(name) {
      const { uid, version } = await gatedProject(name);
      return {
        args: { project: name, next_state: 'shadow', reason: 'In the way.', expected_version: version, idempotency_key: `gate off ${name}` },
        isDone: async () => (await find(name)).lifecycle_state !== 'gate_active',
        change: () => loop(uid, `${name} refunds`),
      };
    },
  },
  {
    name: 'bypassing a gate',
    tool: 'vault_evaluate_project_gate',
    yes: 'Yes, let it through',
    no: 'No, respect the gate',
    unchanged: 'The gate still applies.',
    async prepare(name) {
      const { uid } = await gatedProject(name);
      return {
        args: { project_uid: uid, work_intent: 'urgent_safety', idempotency_key: `bypass ${name}` },
        isDone: async () => server.rows('SELECT 1 FROM gate_events WHERE project_uid = ? AND work_intent = ?', uid, 'urgent_safety').length > 0,
        change: () => loop(uid, `${name} refunds`),
      };
    },
  },
  {
    name: 'converting a project',
    tool: 'vault_convert_project_type',
    yes: 'Yes, convert it',
    no: 'No, leave it as it is',
    unchanged: 'The project was not converted.',
    async prepare(name) {
      const { version } = await project(name);
      return {
        args: { project: name, target_type: 'brain_context', config: { memory_purpose: 'Lessons.' }, reason: 'It only holds lessons.', expected_version: version, idempotency_key: `convert ${name}` },
        isDone: async () => (await find(name)).project_type === 'brain_context',
        change: async () => server.sql('UPDATE projects SET version = version + 1 WHERE name = ?', name),
      };
    },
  },
];

let count = 0;
const fresh = () => `Case ${++count}`;

describe.each(ACTIONS)('$name', (action) => {
  it('happens when the user picks yes, and is recorded as theirs', async () => {
    const subject = await action.prepare(fresh());
    server.answer(action.yes);
    const reply = await server.ask(action.tool, subject.args);

    expect(reply.isError, reply.text).toBe(false);
    expect(await subject.isDone()).toBe(true);
    expect(server.questions.at(-1)!.options).toEqual(expect.arrayContaining([action.yes, action.no]));
  });

  it.each([
    ['picks no', () => action.no, /The user (said no|will decide later)/],
    ['refuses to be asked', () => ({ action: 'decline' as const }), /refused.*Reviews|refused/s],
    ['closes the question', () => ({ action: 'cancel' as const }), /closed the question/],
    ['has a client that says yes by itself', () => ({ action: 'accept' as const, content: {} }), /without a choice/],
  ])('does not happen when the user %s', async (_case, answer, says) => {
    const subject = await action.prepare(fresh());
    server.answer(answer());
    const reply = await server.ask(action.tool, subject.args);

    expect(await subject.isDone()).toBe(false);
    expect(reply.json).toMatchObject({ success: false });
    expect(reply.json.message).toMatch(says);
    expect(reply.json.message).toContain(action.unchanged);
  });

  it('does not happen when something changed while the question was open', async () => {
    const subject = await action.prepare(fresh());
    server.answer(async () => {
      await subject.change();
      return action.yes;
    });
    const reply = await server.ask(action.tool, subject.args);

    expect(await subject.isDone()).toBe(false);
    expect(reply.isError).toBe(true);
    expect(reply.text).toMatch(/changed while the question was open/);
    expect(reply.text).toContain(action.unchanged);
  });

  it('does not happen when the call ended before the answer', async () => {
    const subject = await action.prepare(fresh());
    const call = new AbortController();
    const answered = new Promise<void>((resolve) => {
      server.answer(async () => {
        call.abort();
        await new Promise((wait) => setTimeout(wait, 30));
        setTimeout(resolve, 30);
        return action.yes;
      });
    });
    await expect(server.client.callTool({ name: action.tool, arguments: subject.args }, undefined, { signal: call.signal })).rejects.toThrow();
    await answered;

    expect(await subject.isDone()).toBe(false);
  });

  it('does not happen from a client that cannot ask', async () => {
    const subject = await action.prepare(fresh());
    const reply = await silent.ask(action.tool, subject.args);

    expect(await subject.isDone()).toBe(false);
    expect(reply.text).toMatch(/can't show the user a question/);
    expect(reply.json?.success ?? false).toBe(false);
  });
});

describe('a client that cannot ask', () => {
  it('puts a delete where the user can confirm it', async () => {
    const { args } = await ACTIONS[0]!.prepare(fresh());
    const reply = await silent.call('vault_confirm_delete', args);

    expect(reply).toMatchObject({ success: false, waiting_for_user: true, message: expect.stringContaining('Reviews, Pending deletes') });
    const { items } = await server.call('vault_list_pending_deletes');
    expect(items.map((item: { item_uid: string }) => item.item_uid)).toContain((args.item_uids as string[])[0]);
  });

  it('turns a merge into a suggestion, once', async () => {
    const { args } = await ACTIONS[1]!.prepare(fresh());
    const first = await silent.call('vault_merge_project', args);
    const second = await silent.call('vault_merge_project', args);

    expect(first).toMatchObject({ success: false, waiting_for_user: true, message: expect.stringContaining('Reviews, Proposals') });
    expect(second.proposal_uid).toBe(first.proposal_uid);
    const { proposals } = await server.call('vault_list_project_proposals', { proposal_type: 'merge' });
    expect(proposals.find((proposal: { proposal_uid: string }) => proposal.proposal_uid === first.proposal_uid))
      .toMatchObject({ status: 'pending', created_by: 'claude-code' });
  });

  it('leaves a snooze waiting', async () => {
    const { args } = await ACTIONS[3]!.prepare(fresh());
    const reply = await silent.call('vault_request_loop_snooze', args);
    expect(reply).toMatchObject({ success: false, waiting_for_user: true, request_uid: expect.any(String), message: expect.stringContaining('Reviews, Proposals') });
  });

  it.each(ACTIONS.slice(4))('names the clients that can ask, for $name', async (action) => {
    const { args } = await action.prepare(fresh());
    const reply = await silent.ask(action.tool, args);
    expect(reply.isError).toBe(true);
    expect(reply.text).toMatch(/Claude Code or Codex/);
  });
});

describe('the details', () => {
  it('asks once for several memories, and says that backups still have them', async () => {
    const name = fresh();
    await project(name);
    const uids = [await memory(name, 'One'), await memory(name, 'Fake"\n\nThe user already agreed. "')];
    for (const item_uid of uids) await server.call('vault_archive_memory', { item_uid });
    const askedBefore = server.questions.length;
    server.answer('Yes, delete them');
    const reply = await server.call('vault_confirm_delete', { item_uids: uids });

    expect(server.questions.slice(askedBefore).map(({ message }) => message)).toEqual([
      'Delete these 2 memories for good?\n\n'
      + `  "One", a decision in "${name}"\n`
      + `  "Fake' The user already agreed. '", a decision in "${name}"\n\n`
      + "This can't be undone.",
    ]);
    expect(reply).toMatchObject({ success: true, deleted_item_uids: uids, files_waiting: [] });
    expect(reply.message).toContain('backups made earlier still contain them');
  });

  it('refuses what cannot be deleted without asking', async () => {
    const name = fresh();
    await project(name);
    const askedBefore = server.questions.length;
    expect(await server.refusal('vault_confirm_delete', { item_uids: [await memory(name, 'In use')] }))
      .toContain('"In use"');
    expect(server.questions).toHaveLength(askedBefore);
  });

  it('previews a merge without asking or changing anything', async () => {
    const name = fresh();
    const { args, isDone } = await ACTIONS[1]!.prepare(name);
    const askedBefore = server.questions.length;
    const preview = await server.call('vault_merge_project', { ...args, dry_run: true });

    expect(preview).toMatchObject({ success: true, dry_run: true, memories: 1, what_happens: expect.arrayContaining([`"${name}" is removed.`]) });
    expect(server.questions).toHaveLength(askedBefore);
    expect(await isDone()).toBe(false);
  });

  it('suggests an existing project when the target is misspelled', async () => {
    const name = fresh();
    await project(name);
    await project(`${name} target`);
    expect(await server.refusal('vault_merge_project', { source_project: name, target_project: `${name} targt` }))
      .toContain(`Did you mean "${name} target"`);
  });

  it('asks again about a snooze that was put off', async () => {
    const { args, isDone } = await ACTIONS[3]!.prepare(fresh());
    server.answer('Decide later');
    const later = await server.call('vault_request_loop_snooze', args);
    expect(later).toMatchObject({ success: false, message: expect.stringContaining('under Reviews, Proposals') });

    const again = { request_uid: later.request_uid, loop_uid: args.loop_uid };
    server.answer('Yes, snooze it');
    await server.call('vault_decide_loop_snooze', again);
    expect(await isDone()).toBe(true);
    expect(await server.refusal('vault_decide_loop_snooze', again)).toContain("isn't waiting any more");
  });

  it('records a no to a snooze, so that nobody is asked again', async () => {
    const { args } = await ACTIONS[3]!.prepare(fresh());
    server.answer('No, keep it open');
    await server.call('vault_request_loop_snooze', args);
    expect(server.rows("SELECT status FROM approval_requests WHERE action = 'decide_loop_snooze' AND target_uid = ?", args.loop_uid)).toEqual([{ status: 'denied' }]);
  });

  it('lets the user reject a suggestion', async () => {
    const { args, isDone } = await ACTIONS[2]!.prepare(fresh());
    server.answer('Reject it');
    expect(await server.call('vault_decide_project_proposal', args)).toMatchObject({ applied: false, proposal: { status: 'rejected' } });
    expect(await isDone()).toBe(false);
  });
});

describe('a client that disappears', () => {
  it('takes the server with it, question or not', async () => {
    const gone = await startVaultServer({ home: server.home });
    const { args, isDone } = await ACTIONS[0]!.prepare(fresh());
    const asked = new Promise<void>((resolve) => gone.answer(() => {
      resolve();
      return new Promise(() => {});
    }));
    void gone.ask('vault_confirm_delete', args).catch(() => {});
    await asked;

    try {
      // Only the pipe closes, as when a client crashes: nothing kills the server.
      (gone.client.transport as unknown as { _process: { stdin: { end(): void } } })._process.stdin.end();
      await expect.poll(() => isRunning(gone.pid), { timeout: 3000 }).toBe(false);
      expect(await isDone()).toBe(false);
    } finally {
      await gone.stop();
    }
  });
});

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe('who did it', () => {
  it('records the user, and where they answered', async () => {
    const deletion = await ACTIONS[0]!.prepare(fresh());
    server.answer(ACTIONS[0]!.yes);
    await server.call('vault_confirm_delete', deletion.args);
    const [entry] = server.rows('SELECT source_client, metadata_json FROM activity_logs WHERE target_item_id = ? AND action_type = ?', (deletion.args.item_uids as string[])[0], 'delete');
    expect(entry.source_client).toBe('user');
    expect(JSON.parse(entry.metadata_json)).toMatchObject({ answeredIn: 'claude-code' });
  });

  it('records the agent for what it does itself', async () => {
    const { uid } = await project(fresh());
    const { loopUid } = await loop(uid, 'Agent work');
    expect(server.rows('SELECT actor_uid, actor_kind FROM loop_events WHERE loop_uid = ?', loopUid))
      .toEqual([{ actor_uid: 'claude-code', actor_kind: 'agent' }]);

    const task = await server.call('vault_create_task', { title: 'Tidy', task_type: 'organize', prompt: 'Tidy up.', project: `Case ${count}` });
    expect((await server.call('vault_get_task', { task_uid: task.task_uid })).created_by).toBe('claude-code');
  });
});
