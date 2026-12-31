// ============================================================================
// Vault — Closing and Snoozing Tests
// A loop leaves the list only when someone really closed or snoozed it.
// ============================================================================

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import type { LoopOutcome } from '../rules/controlled-values.js';
import type { ActorContext, DedicatedLoopClosure, DedicatedOpenLoop, Project, SaveMemoryInput } from '../types/index.js';
import { Vault } from '../vault.js';
import { isOpenLoopServiceError } from './open-loop-errors.js';

const HOUR_MS = 60 * 60 * 1000;

let root: string;
let vault: Vault;
let actor: ActorContext;
let shop: Project;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-loop-closing-'));
  vault = new Vault(root);
  vault.initialize();
  actor = vault.getOpenLoopInstallationDefaults().actor;
  shop = vault.createProject({
    name: 'Shop',
    projectType: 'work_project',
    description: 'Online shop.',
    canonicalRoot: root,
  });
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

function save(title: string, overrides: Partial<SaveMemoryInput> = {}) {
  return vault.saveMemory({
    title,
    project: 'Shop',
    memoryType: 'session',
    subject: title,
    summary: `${title} summary`,
    nextSteps: ['Finish it'],
    ...overrides,
  });
}

function createDedicated(key = 'checkout'): DedicatedOpenLoop {
  return vault.createOpenLoop({
    projectUid: shop.projectUid!,
    title: 'Verify the checkout',
    commitment: 'Deliver a verified checkout.',
    deferredReason: 'Needs a later check.',
    ownerKind: 'user',
    ownerReference: actor.actorUid,
    immediateNextAction: 'Run the checkout test.',
    triggerKind: 'checkpoint',
    triggerValue: 'next session',
    currentEvidenceSummary: 'Not checked yet.',
    closureCriteria: 'The checkout test passes.',
    priority: 'high',
    dedupeKey: key,
    sourceContext: { source: 'test' },
    creatingActor: actor,
    idempotencyKey: `create-${key}`,
  }).loop;
}

function snoozeDedicated(loop: DedicatedOpenLoop, snoozedUntil: string): DedicatedOpenLoop {
  const requested = vault.requestLoopSnooze({
    loopUid: loop.loopUid,
    snoozedUntil,
    reason: 'Waiting.',
    requester: actor,
    expectedVersion: loop.version,
    idempotencyKey: `snooze-${loop.loopUid}`,
  });
  return vault.decideLoopSnooze({
    requestUid: requested.request.requestUid,
    loopUid: loop.loopUid,
    decision: 'approved',
    reason: 'Fine.',
    approver: actor,
    expectedVersion: requested.loop.version,
    idempotencyKey: `approve-${loop.loopUid}`,
  }).loop;
}

/** The refusal a caller gets when closing a dedicated loop as if it were a memory. */
function refusal(loopUid: string, outcome: LoopOutcome = 'fixed'): DedicatedLoopClosure {
  try {
    vault.resolveLoop({ itemUid: loopUid, outcome });
  } catch (error) {
    if (!isOpenLoopServiceError(error)) throw error;
    expect(error.code).toBe('DEDICATED_LOOP_NEEDS_EVIDENCE');
    return error.details['closure'] as DedicatedLoopClosure;
  }
  throw new Error('The loop was closed without evidence');
}

function addEvidence(loop: DedicatedOpenLoop, kind: 'test' | 'decision', verify: boolean): DedicatedOpenLoop {
  return vault.addLoopEvidence({
    loopUid: loop.loopUid,
    evidence: [{ kind, reference: 'checkout.test.ts', description: 'Passes.' }],
    currentEvidenceSummary: 'The test passes.',
    actor,
    expectedVersion: loop.version,
    idempotencyKey: `evidence-${loop.loopUid}-${loop.version}`,
    transitionToVerification: verify,
  }).loop;
}

/** A clock 14 hours ahead of UTC, so the text looks later than it is. */
function inKiritimati(moment: Date): string {
  return new Date(moment.getTime() + 14 * HOUR_MS).toISOString().replace('Z', '+14:00');
}

describe('closing a dedicated loop through the memory tools', () => {
  it('is refused with what is missing, and changes nothing', () => {
    const loop = createDedicated();
    expect(refusal(loop.loopUid)).toMatchObject({
      loopUid: loop.loopUid,
      title: 'Verify the checkout',
      state: 'open',
      version: 1,
      closureCriteria: 'The checkout test passes.',
      needsVerification: true,
      missingEvidence: { acceptedKinds: expect.arrayContaining(['test']) },
    });
    expect(vault.getDedicatedOpenLoop(loop.loopUid)).toMatchObject({ state: 'open', version: 1, evidence: [] });
  });

  it('says less and less is missing as the steps are followed, until it closes', () => {
    const loop = createDedicated();
    const verified = addEvidence(loop, 'test', true);
    expect(refusal(loop.loopUid)).toMatchObject({
      state: 'verification_needed',
      version: verified.version,
      needsVerification: false,
      missingEvidence: null,
    });
    const closed = vault.resolveOpenLoop({
      loopUid: loop.loopUid,
      outcome: 'fixed',
      resolutionNote: 'Verified.',
      verifier: actor,
      expectedVersion: verified.version,
      idempotencyKey: 'close',
    });
    expect(closed.loop.state).toBe('resolved');
    expect(() => vault.resolveLoop({ itemUid: loop.loopUid, outcome: 'fixed' })).toThrow(/already resolved/i);
  });

  it('asks for a decision when the work is dropped, with no verification', () => {
    const loop = createDedicated();
    const closure = refusal(loop.loopUid, 'wont_fix');
    expect(closure.needsVerification).toBe(false);
    expect(closure.missingEvidence?.acceptedKinds).toContain('decision');
    addEvidence(loop, 'decision', false);
    expect(refusal(loop.loopUid, 'wont_fix').missingEvidence).toBeNull();
  });

  it('lets a snoozed loop finish early once there is evidence', () => {
    const loop = createDedicated();
    const snoozed = snoozeDedicated(loop, new Date(Date.now() + 24 * HOUR_MS).toISOString());
    expect(refusal(loop.loopUid, 'wont_fix')).toMatchObject({ state: 'snoozed', needsVerification: true });

    const verified = addEvidence(snoozed, 'test', true);
    expect(verified).toMatchObject({ state: 'verification_needed', snoozedUntil: null, resumeState: null });
  });

  it('is reported in a batch, while the other loops close', () => {
    const memory = save('Memory loop').item.itemUid;
    const stale = save('Stale loop').item.itemUid;
    getRawDatabase()!.prepare("UPDATE memory_items SET status = 'stale' WHERE item_uid = ?").run(stale);
    const debugging = save('Debugging', { routineType: 'debugging', nextSteps: [] }).item.itemUid;
    const loop = createDedicated();

    const result = vault.resolveLoopBatch({
      items: [memory, loop.loopUid, stale, debugging].map((itemUid) => ({ itemUid, outcome: 'fixed' as const })),
    });
    expect(result.resolved).toEqual([memory, stale, debugging]);
    expect(result.failed).toEqual([expect.objectContaining({
      itemUid: loop.loopUid,
      reason: 'dedicated_loop',
      closure: expect.objectContaining({ version: 1, needsVerification: true }),
    })]);
    expect(vault.getOpenLoops('Shop').map((open) => open.itemUid)).toEqual([loop.loopUid]);
  });
});

describe('snoozing', () => {
  it('stores any time zone as UTC, for both kinds', () => {
    const moment = new Date(Date.now() + HOUR_MS);
    const { itemUid } = save('Memory loop').item;
    expect(vault.updateMemory(itemUid, { snoozedUntil: inKiritimati(moment) })?.snoozedUntil).toBe(moment.toISOString());

    const loop = snoozeDedicated(createDedicated(), inKiritimati(moment));
    expect(loop.snoozedUntil).toBe(moment.toISOString());
    expect(vault.listOpenLoops({ project: 'Shop' })).toMatchObject({ total: 0, snoozed: 2 });
  });

  it('refuses a moment that has passed, whatever its time zone', () => {
    const past = inKiritimati(new Date(Date.now() - HOUR_MS));
    const { itemUid } = save('Memory loop').item;
    expect(() => vault.updateMemory(itemUid, { snoozedUntil: past })).toThrow(/not in the future/);
    expect(() => vault.updateMemory(itemUid, { snoozedUntil: 'next week' })).toThrow(/YYYY-MM-DD/);
    expect(vault.getMemoryDetail(itemUid)?.snoozedUntil).toBeNull();

    const loop = createDedicated();
    expect(() => snoozeDedicated(loop, past)).toThrow(/must be in the future/);
    expect(vault.getDedicatedOpenLoop(loop.loopUid)?.state).toBe('open');
  });

  it('ends on time for a loop an earlier version stored in another time zone', () => {
    const loop = snoozeDedicated(createDedicated(), new Date(Date.now() + HOUR_MS).toISOString());
    getRawDatabase()!.prepare('UPDATE open_loops SET snoozed_until = ? WHERE loop_uid = ?')
      .run(inKiritimati(new Date(Date.now() - HOUR_MS)), loop.loopUid);
    expect(vault.expireDueSnoozes()).toBe(1);
    expect(vault.getDedicatedOpenLoop(loop.loopUid)?.state).toBe('open');
  });

  it('ends when it is cleared, or when the loop is closed and opened again', () => {
    const { itemUid } = save('Memory loop').item;
    const tomorrow = new Date(Date.now() + 24 * HOUR_MS).toISOString();
    vault.updateMemory(itemUid, { snoozedUntil: tomorrow });
    expect(vault.updateMemory(itemUid, { snoozedUntil: null })?.snoozedUntil).toBeNull();
    expect(vault.listOpenLoops({ project: 'Shop' }).total).toBe(1);

    vault.updateMemory(itemUid, { snoozedUntil: tomorrow });
    vault.resolveLoop({ itemUid, outcome: 'fixed' });
    vault.updateMemory(itemUid, { status: 'active' });
    expect(vault.listOpenLoops({ project: 'Shop' })).toMatchObject({ total: 1, snoozed: 0 });
  });
});

describe('opening loops', () => {
  it('says whether a save opened one', () => {
    vault.createProject({ name: 'claude-code-brain', projectType: 'brain_context', memoryPurpose: 'Lessons.' });
    expect(save('Steps').openLoop).toBe('next_steps');
    expect(save('Debugging', { routineType: 'debugging', nextSteps: [] }).openLoop).toBe('debugging');
    expect(save('Finished', { nextSteps: [] }).openLoop).toBeNull();
    expect(save('Quirk', { project: 'claude-code-brain', routineType: 'debugging', nextSteps: [] }).openLoop).toBeNull();
  });

  it('refuses to reopen next steps in a brain, by status or by promoting', () => {
    const { itemUid, vaultPath } = save('Early note', { project: 'old-brain' }).item;
    vault.archiveMemory(itemUid);
    vault.classifyProject({
      project: 'old-brain',
      targetType: 'brain_context',
      config: { memoryPurpose: 'Lessons.' },
      actor,
      expectedVersion: 0,
      idempotencyKey: 'classify',
    });

    expect(() => vault.updateMemory(itemUid, { status: 'active' })).toThrow(/old-brain.*next steps/);
    expect(() => vault.promoteMemory(itemUid)).toThrow(/old-brain.*next steps/);
    expect(vault.getMemoryDetail(itemUid)).toMatchObject({ status: 'archived', promoted: false });
    expect(vault.updateMemory(itemUid, { status: 'active', nextSteps: [] })?.status).toBe('active');
    expect(vaultPath && readFileSync(vault.getMemoryDetail(itemUid)!.vaultPath!, 'utf8')).toContain('status: active');
  });
});
