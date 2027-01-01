// ============================================================================
// Vault — Gate Note Tests
// What an agent hears at the start about a project whose gate is on.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import type { LoopPriority } from '../rules/controlled-values.js';
import type { ActiveGate } from '../types/index.js';
import { describeActiveGate } from './gate-note.service.js';

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-gate-note-'));
  vault = new Vault(root);
  vault.initialize();
  for (const name of ['Shop', 'Blog']) {
    vault.createProject({ name, projectType: 'work_project', description: name, canonicalRoot: join(root, name) });
  }
});

afterEach(() => {
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

function turnGateOn(project = 'Shop'): void {
  vault.transitionProjectLifecycle({
    project,
    nextState: 'gate_active',
    reason: 'Finish open work first.',
    evidence: [{ kind: 'test', reference: 'suite', description: 'Passed.' }],
    actor: vault.userActor('desktop'),
    expectedVersion: vault.getProject(project)!.version,
    idempotencyKey: `gate-${project}`,
  });
}

function createLoop(title: string, priority: LoopPriority = 'normal', project = 'Shop'): string {
  const actor = vault.userActor('desktop');
  return vault.createOpenLoop({
    projectUid: vault.getProject(project)!.projectUid!,
    title,
    commitment: `${title}.`,
    deferredReason: 'Needs a later check.',
    ownerKind: 'user',
    ownerReference: actor.actorUid,
    immediateNextAction: 'Run the test.',
    triggerKind: 'checkpoint',
    triggerValue: 'next session',
    currentEvidenceSummary: 'Not checked yet.',
    closureCriteria: 'The test passes.',
    priority,
    dedupeKey: title,
    sourceContext: { source: 'test' },
    creatingActor: actor,
    idempotencyKey: `create-${title}`,
  }).loop.loopUid;
}

/** Until the date, or with none, until something happens. */
function snooze(loopUid: string, until: string | null = null): void {
  getRawDatabase()!.prepare("UPDATE open_loops SET state = 'snoozed', snoozed_until = ? WHERE loop_uid = ?").run(until, loopUid);
}

const recallGate = async (project?: string) => (await vault.recallContext({ project, queryText: 'anything' })).activeGate;
const briefingGate = (project: string) => vault.getProjectBriefing(project).activeGate;

describe('a project whose gate is on', () => {
  it('names its open dedicated loops, the most urgent first, in a recall and in the briefing', async () => {
    const [low, critical] = [createLoop('Tidy up', 'low'), createLoop('Fix refunds', 'critical')];
    createLoop('Write a post', 'critical', 'Blog');
    turnGateOn();
    vault.saveMemory({
      title: 'A memory loop', project: 'Shop', memoryType: 'session', subject: 'x', summary: 'y', priority: 'critical', nextSteps: ['z'],
    });

    const gate: ActiveGate = {
      project: 'Shop',
      loops: [{ loopUid: critical, title: 'Fix refunds' }, { loopUid: low, title: 'Tidy up' }],
      openLoops: 2,
      snoozedLoops: 0,
    };
    expect(await recallGate('shop')).toEqual(gate);
    expect(briefingGate('Shop')).toEqual(gate);
  });

  it('names at most five, and counts them all', () => {
    for (let index = 1; index <= 7; index += 1) createLoop(`Loop ${index}`);
    turnGateOn();
    expect(briefingGate('Shop')).toMatchObject({ openLoops: 7, loops: { length: 5 } });
  });

  it('counts snoozed loops apart, until their date has passed', () => {
    snooze(createLoop('Waits for the bank'));
    const woken = createLoop('Was snoozed');
    snooze(woken, '2026-01-01T00:00:00.000Z');
    turnGateOn();
    expect(briefingGate('Shop')).toMatchObject({ loops: [{ loopUid: woken }], openLoops: 1, snoozedLoops: 1 });
  });
});

it('says nothing when the gate is off, in another project, without a project, or for an unknown one', async () => {
  createLoop('Fix refunds');
  expect([await recallGate('Shop'), briefingGate('Shop')]).toEqual([undefined, undefined]);
  turnGateOn();
  expect([await recallGate('Blog'), await recallGate(), await recallGate('Brand new'), briefingGate('Blog')])
    .toEqual([undefined, undefined, undefined, undefined]);
});

describe('the note', () => {
  const gate: ActiveGate = { project: 'Shop', loops: [], openLoops: 0, snoozedLoops: 0 };
  const refunds = { loopUid: 'vl_1', title: 'Fix refunds' };

  it('asks to finish the open loops first', () => {
    expect(describeActiveGate({ ...gate, loops: [refunds], openLoops: 1 })).toBe(
      'The gate of "Shop" is on: finish this dedicated loop before you start other work: "Fix refunds" (vl_1). '
      + 'If the user asks for something else, tell them about the gate first. Only they can turn it off.',
    );
  });

  it('says how many more there are', () => {
    expect(describeActiveGate({ ...gate, loops: [refunds, { loopUid: 'vl_2', title: 'Tidy\nup' }], openLoops: 7 })).toContain(
      'finish these 7 dedicated loops before you start other work: "Fix refunds" (vl_1), "Tidy up" (vl_2) and 5 more.',
    );
  });

  it('asks for nothing when no loop is open or all are snoozed', () => {
    const empty = describeActiveGate(gate);
    expect(empty).toBe('The gate of "Shop" is on, but it has no open dedicated loop, so there is nothing to finish first. '
      + 'Tell the user that it can be turned off. Only they can do that.');
    expect(describeActiveGate({ ...gate, snoozedLoops: 2 }))
      .toBe('The gate of "Shop" is on, but its 2 open dedicated loops are snoozed, so there is nothing to finish now.');
    expect(describeActiveGate({ ...gate, snoozedLoops: 1 })).toContain('its open dedicated loop is snoozed, so');
  });
});
