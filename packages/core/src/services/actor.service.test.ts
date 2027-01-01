// ============================================================================
// Vault — Actor Tests
// An agent works on the user's behalf, but some decisions are the user's own.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import type { ActorContext, DedicatedOpenLoop, Project } from '../types/index.js';
import { Vault } from '../vault.js';
import { isOpenLoopServiceError } from './open-loop-errors.js';

const NEXT_YEAR = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();

let root: string;
let vault: Vault;
let user: ActorContext;
let agent: ActorContext;
let shop: Project;
let keys = 0;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-actor-'));
  vault = new Vault(root);
  vault.initialize();
  user = vault.userActor('desktop');
  agent = vault.agentActor('codex');
  shop = vault.createProject({
    name: 'Shop', projectType: 'work_project', description: 'Online shop.', canonicalRoot: root,
  });
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const key = () => `key-${(keys += 1)}`;

function createLoop(actor: ActorContext, projectUid = shop.projectUid!): DedicatedOpenLoop {
  return vault.createOpenLoop({
    projectUid,
    title: 'Verify the checkout',
    commitment: 'Deliver a verified checkout.',
    deferredReason: 'Needs a later check.',
    ownerKind: 'user',
    ownerReference: 'user',
    immediateNextAction: 'Run the checkout test.',
    triggerKind: 'checkpoint',
    triggerValue: 'next session',
    currentEvidenceSummary: 'Not checked yet.',
    closureCriteria: 'The checkout test passes.',
    priority: 'high',
    dedupeKey: key(),
    sourceContext: { source: 'test' },
    creatingActor: actor,
    idempotencyKey: key(),
  }).loop;
}

function setGate(actor: ActorContext, nextState: 'gate_active' | 'gate_ready' | 'shadow', idempotencyKey = key()) {
  return vault.transitionProjectLifecycle({
    project: 'Shop',
    nextState,
    reason: 'Test',
    evidence: nextState === 'gate_active' ? [{ kind: 'test', reference: 'suite', description: 'Passed.' }] : [],
    actor,
    expectedVersion: vault.getProject('Shop')!.version,
    idempotencyKey,
  });
}

function requestSnooze(loop: DedicatedOpenLoop, actor = agent) {
  return vault.requestLoopSnooze({
    loopUid: loop.loopUid,
    reason: 'After the release',
    snoozedUntil: NEXT_YEAR,
    requester: actor,
    expectedVersion: loop.version,
    idempotencyKey: key(),
  });
}

function decideSnooze(requested: ReturnType<typeof requestSnooze>, approver: ActorContext, idempotencyKey = key()) {
  return vault.decideLoopSnooze({
    requestUid: requested.request.requestUid,
    loopUid: requested.loop.loopUid,
    decision: 'approved',
    reason: 'Fine',
    approver,
    expectedVersion: requested.loop.version,
    idempotencyKey,
  });
}

function bypass(actor: ActorContext, idempotencyKey = key()) {
  return vault.evaluateProjectGate({
    projectUid: shop.projectUid!, workIntent: 'urgent_safety', actor, idempotencyKey,
  });
}

function convert(actor: ActorContext, idempotencyKey = key()) {
  return vault.convertProjectType({
    project: 'Shop',
    targetType: 'brain_context',
    config: { memoryPurpose: 'Lessons.' },
    reason: 'No more work here.',
    actor,
    expectedVersion: vault.getProject('Shop')!.version,
    idempotencyKey,
  });
}

/** Runs an action and returns the reason code it was refused with. */
function refusal(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (isOpenLoopServiceError(error)) return error.code;
    throw error;
  }
  return 'not refused';
}

function payloads(table: 'loop_events' | 'project_events'): Array<Record<string, unknown>> {
  return (getRawDatabase()!.prepare(`SELECT payload_json AS payload FROM ${table} ORDER BY id`)
    .all() as Array<{ payload: string }>).map((row) => JSON.parse(row.payload));
}

describe('who is who', () => {
  it('tells the user and an agent apart', () => {
    const { actorUid } = vault.getOpenLoopInstallationDefaults().actor;

    expect(user).toEqual({ actorUid, actorKind: 'user', roles: ['owner'], answeredIn: 'desktop' });
    expect(agent).toEqual({ actorUid: 'codex', actorKind: 'agent', roles: ['agent'], onBehalfOf: actorUid });
  });
});

describe('an agent working for the user', () => {
  it('creates a loop and turns the gate on, under its own name', () => {
    const loop = createLoop(agent);
    setGate(agent, 'gate_active');

    expect(loop).toMatchObject({ creatingActorUid: 'codex', creatingActorKind: 'agent' });
    expect(vault.getProject('Shop')!.lifecycleState).toBe('gate_active');
  });

  it('closes a loop with evidence', () => {
    const loop = createLoop(agent);
    const { loop: proven } = vault.addLoopEvidence({
      loopUid: loop.loopUid,
      evidence: [{ kind: 'test', reference: 'suite', description: 'Passed.' }],
      currentEvidenceSummary: 'Passed.',
      actor: agent,
      expectedVersion: loop.version,
      idempotencyKey: key(),
    });

    const { loop: ready } = vault.transitionOpenLoop({
      loopUid: loop.loopUid,
      nextState: 'verification_needed',
      reason: 'Done.',
      actor: agent,
      expectedVersion: proven.version,
      idempotencyKey: key(),
    });

    const { loop: closed } = vault.resolveOpenLoop({
      loopUid: loop.loopUid,
      outcome: 'fixed',
      resolutionNote: 'Works.',
      verifier: agent,
      expectedVersion: ready.version,
      idempotencyKey: key(),
    });

    expect(closed.state).toBe('resolved');
  });

  it("is refused in a project that isn't the user's", () => {
    vault.createProject({
      name: 'Partner', projectType: 'work_project', description: 'x', canonicalRoot: root, ownerActorUid: 'someone-else',
    });

    expect(refusal(() => createLoop(agent, vault.getProject('Partner')!.projectUid!))).toBe('AUTHORIZATION_DENIED');
  });

  it('cannot claim to act for the user without being an agent of this installation', () => {
    expect(refusal(() => createLoop({ ...agent, onBehalfOf: 'someone-else' }))).toBe('AUTHORIZATION_DENIED');
    expect(refusal(() => createLoop({ ...agent, onBehalfOf: undefined }))).toBe('AUTHORIZATION_DENIED');
  });
});

describe('what only the user decides', () => {
  it('snoozes a dedicated loop', () => {
    const requested = requestSnooze(createLoop(agent));

    expect(refusal(() => decideSnooze(requested, agent))).toBe('USER_DECISION_REQUIRED');
    expect(vault.getDedicatedOpenLoop(requested.loop.loopUid)!.state).toBe('open');

    expect(decideSnooze(requested, user).loop.state).toBe('snoozed');
    expect(payloads('loop_events').at(-1)).toMatchObject({ decision: 'approved', answeredIn: 'desktop' });
  });

  it('turns a gate off', () => {
    setGate(agent, 'gate_active');

    expect(refusal(() => setGate(agent, 'shadow'))).toBe('USER_DECISION_REQUIRED');
    expect(vault.getProject('Shop')!.lifecycleState).toBe('gate_active');

    setGate(user, 'shadow');
    expect(vault.getProject('Shop')!.lifecycleState).toBe('shadow');
    expect(payloads('project_events').at(-1)).toMatchObject({ nextState: 'shadow', answeredIn: 'desktop' });
  });

  it('converts a project', () => {
    expect(refusal(() => convert(agent))).toBe('USER_DECISION_REQUIRED');
    expect(vault.getProject('Shop')!.projectType).toBe('work_project');

    expect(convert(user).project.projectType).toBe('brain_context');
    expect(payloads('project_events').at(-1)).toMatchObject({ nextType: 'brain_context', answeredIn: 'desktop' });
  });

  it('lets an agent preview a conversion', () => {
    const report = vault.buildProjectClassificationDryRun({
      project: 'Shop',
      targetType: 'brain_context',
      config: { memoryPurpose: 'Lessons.' },
      reason: 'No more work here.',
      actor: agent,
      expectedVersion: 1,
      idempotencyKey: key(),
    });

    expect(report).toMatchObject({ allowed: true, reasonCodes: [] });
  });

  it('bypasses a gate that blocks', () => {
    const loop = createLoop(agent);
    setGate(agent, 'gate_active');

    expect(vault.previewGateBypass(shop.projectUid!)).toEqual({
      needed: true, project: 'Shop', blockers: [{ loopUid: loop.loopUid, title: 'Verify the checkout' }],
    });
    expect(refusal(() => bypass(agent))).toBe('USER_DECISION_REQUIRED');
    expect(bypass(user)).toMatchObject({ allowed: true, reasonCode: 'URGENT_SAFETY_AUTHORIZED' });
  });

  it('bypasses a gate for a task', () => {
    createLoop(agent);
    setGate(agent, 'gate_active');
    const createTask = (actor: ActorContext) => vault.createTask({
      createdBy: 'test',
      taskType: 'coding', title: 'Stop the leak', prompt: 'Fix it.', project: 'Shop', workIntent: 'urgent_safety', actor,
    });

    expect(refusal(() => createTask(agent))).toBe('USER_DECISION_REQUIRED');
    expect(vault.findTasks({ project: 'Shop' })).toEqual([]);
    expect(createTask(user).status).toBe('pending');
  });

  it('is not needed for a gate that stops nothing', () => {
    createLoop(agent);
    expect(vault.previewGateBypass(shop.projectUid!).needed).toBe(false);
    expect(bypass(agent).allowed).toBe(true);
  });

  it("can't be had again by an agent that repeats the user's request", () => {
    createLoop(agent);
    setGate(agent, 'gate_active');
    bypass(user, 'bypass-1');
    const requested = requestSnooze(createLoop(agent));
    decideSnooze(requested, user, 'decide-1');

    expect(refusal(() => bypass(agent, 'bypass-1'))).toBe('USER_DECISION_REQUIRED');
    expect(refusal(() => decideSnooze(requested, agent, 'decide-1'))).toBe('USER_DECISION_REQUIRED');
  });

  it("can't be prepared by an agent before the gate is on", () => {
    createLoop(agent);
    bypass(agent, 'early');
    setGate(agent, 'gate_active');

    expect(refusal(() => bypass(agent, 'early'))).toBe('USER_DECISION_REQUIRED');
  });
});

describe('what is not possible anyway', () => {
  function leaveWorkOpen(): void {
    vault.saveMemory({
      title: 'Loose end', project: 'Shop', memoryType: 'session', subject: 'x', summary: 'x', nextSteps: ['Tie it'],
    });
  }

  it('is refused for its own reason, before anyone asks the user', () => {
    setGate(agent, 'gate_active');
    leaveWorkOpen();
    expect(refusal(() => convert(agent))).toBe('BRAIN_CONTEXT_NEXT_STEPS_FORBIDDEN');
    expect(refusal(() => setGate(agent, 'gate_ready'))).toBe('LEGACY_CANDIDATES_PREVENT_GATE_ACTIVATION');
  });
});

describe('snoozes waiting for the user', () => {
  it('lists requests that can still be answered', () => {
    const waiting = requestSnooze(createLoop(agent));
    decideSnooze(requestSnooze(createLoop(agent)), user);
    const expired = requestSnooze(createLoop(agent));
    getRawDatabase()!.prepare('UPDATE approval_requests SET expires_at = ? WHERE request_uid = ?')
      .run('2020-01-01T00:00:00.000Z', expired.request.requestUid);

    expect(vault.listSnoozeRequests()).toEqual([{
      requestUid: waiting.request.requestUid,
      loopUid: waiting.loop.loopUid,
      loopVersion: waiting.loop.version,
      loopTitle: 'Verify the checkout',
      project: 'Shop',
      reason: 'After the release',
      snoozedUntil: NEXT_YEAR,
      dependencyTrigger: null,
      requestedBy: 'codex',
      requestedAt: waiting.request.createdAt,
    }]);
  });

  it('keeps only the newest request for a loop', () => {
    const first = requestSnooze(createLoop(agent));
    const second = requestSnooze(first.loop);

    expect(vault.listSnoozeRequests().map(({ requestUid }) => requestUid)).toEqual([second.request.requestUid]);
  });

  it('names nobody for a request of v0.7 or older, which recorded every agent as the owner', () => {
    const { actor } = vault.getOpenLoopInstallationDefaults();
    requestSnooze(createLoop(actor), actor);

    expect(vault.listSnoozeRequests()).toMatchObject([{ requestedBy: null }]);
  });

  it('leaves out what an outside provider decides', () => {
    vault.createAuthorizationPolicy({
      policyUid: 'auth_provider', name: 'Provider', mode: 'external', externalProvider: 'policy-engine', actions: ['decide_loop_snooze'],
    });
    const loop = createLoop(agent);
    getRawDatabase()!.prepare('UPDATE projects SET authorization_policy_id = ?').run('auth_provider');
    requestSnooze(loop);

    expect(vault.listSnoozeRequests()).toEqual([]);
  });
});

describe('giving an old project its type', () => {
  it("leaves the project the user's when an agent does it", () => {
    getRawDatabase()!.prepare(`
      INSERT INTO projects (name, version, classification_version, type_config_json, created_at, updated_at)
      VALUES ('Old', 0, 0, '{}', '2026-01-01', '2026-01-01')
    `).run();

    const { project } = vault.classifyProject({
      project: 'Old',
      targetType: 'work_project',
      config: { description: 'Old work.', canonicalRoot: root },
      actor: agent,
      expectedVersion: 0,
      idempotencyKey: key(),
    });

    expect(project.ownerActorUid).toBe(user.actorUid);
  });
});
