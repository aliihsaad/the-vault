// ============================================================================
// Vault — Actor Tests
// An agent works on the user's behalf, but some decisions are the user's own.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import type { ActorContext } from '../types/index.js';
import { Vault } from '../vault.js';
import { isOpenLoopServiceError } from './open-loop-errors.js';

let root: string;
let vault: Vault;
let user: ActorContext;
let agent: ActorContext;
let keys = 0;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-actor-'));
  vault = new Vault(root);
  vault.initialize();
  user = vault.userActor('desktop');
  agent = vault.agentActor('codex');
  vault.createProject({
    name: 'Shop', projectType: 'work_project', description: 'Online shop.', canonicalRoot: root,
  });
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const key = () => `key-${(keys += 1)}`;

/** A project from before projects had a type. */
function addOld(name: string, ownerActorUid: string | null = null): void {
  getRawDatabase()!.prepare(`
    INSERT INTO projects (name, owner_actor_uid, version, classification_version, type_config_json, created_at, updated_at)
    VALUES (?, ?, 0, 0, '{}', '2026-01-01', '2026-01-01')
  `).run(name, ownerActorUid);
}

function classify(actor: ActorContext, project = 'Old') {
  return vault.classifyProject({
    project, targetType: 'work_project', config: { description: 'Old work.', canonicalRoot: root },
    actor, expectedVersion: 0, idempotencyKey: key(),
  });
}

function convert(actor: ActorContext) {
  return vault.convertProjectType({
    project: 'Shop',
    targetType: 'brain_context',
    config: { memoryPurpose: 'Lessons.' },
    reason: 'No more work here.',
    actor,
    expectedVersion: vault.getProject('Shop')!.version,
    idempotencyKey: key(),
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

function payloads(): Array<Record<string, unknown>> {
  return (getRawDatabase()!.prepare('SELECT payload_json AS payload FROM project_events ORDER BY id')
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
  it("is refused in a project that isn't the user's", () => {
    addOld('Partner', 'someone-else');
    expect(refusal(() => classify(agent, 'Partner'))).toBe('AUTHORIZATION_DENIED');
  });

  it('cannot claim to act for the user without being an agent of this installation', () => {
    addOld('Old');
    expect(refusal(() => classify({ ...agent, onBehalfOf: 'someone-else' }))).toBe('AUTHORIZATION_DENIED');
    expect(refusal(() => classify({ ...agent, onBehalfOf: undefined }))).toBe('AUTHORIZATION_DENIED');
  });
});

describe('what only the user decides', () => {
  it('converts a project', () => {
    expect(refusal(() => convert(agent))).toBe('USER_DECISION_REQUIRED');
    expect(vault.getProject('Shop')!.projectType).toBe('work_project');

    expect(convert(user).project.projectType).toBe('brain_context');
    expect(payloads().at(-1)).toMatchObject({ nextType: 'brain_context', answeredIn: 'desktop' });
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
});

describe('what is not possible anyway', () => {
  function leaveWorkOpen(): void {
    vault.saveMemory({
      title: 'Loose end', project: 'Shop', memoryType: 'session', subject: 'x', summary: 'x', nextSteps: ['Tie it'],
    });
  }

  it('is refused for its own reason, before anyone asks the user', () => {
    leaveWorkOpen();
    expect(refusal(() => convert(agent))).toBe('BRAIN_CONTEXT_NEXT_STEPS_FORBIDDEN');
  });
});

describe('giving an old project its type', () => {
  it("leaves the project the user's when an agent does it", () => {
    addOld('Old');
    expect(classify(agent).project.ownerActorUid).toBe(user.actorUid);
  });
});
