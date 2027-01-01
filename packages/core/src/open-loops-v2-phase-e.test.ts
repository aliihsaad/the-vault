import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { Vault } from './vault.js';
import type { WorkIntent } from './rules/controlled-values.js';
import type { ActorContext, CreateOpenLoopInput } from './types/index.js';

describe.sequential('Open-Loops v2 Phase E enforcement', () => {
  let root: string;
  let vault: Vault;
  let actor: ActorContext;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vault-phase-e-'));
    vault = new Vault(root);
    vault.initialize();
    actor = vault.userActor('desktop');
  });

  afterEach(() => {
    vault.reset();
    rmSync(root, { recursive: true, force: true });
  });

  it('governs activation, supports idempotent read-back, and permits audited rollback', () => {
    const project = createWorkProject('Canary fixture');
    const intruder: ActorContext = { actorUid: 'actor_intruder', actorKind: 'user', roles: [] };

    expect(() => vault.transitionProjectLifecycle({
      project: project.projectUid!,
      nextState: 'gate_active',
      reason: 'Attempt activation without authorization.',
      actor: intruder,
      evidence: [{
        kind: 'test',
        reference: 'vitest://phase-e/activation',
        description: 'Phase E activation fixture passed.',
      }],
      expectedVersion: project.version,
      idempotencyKey: 'phase-e-activation-denied',
    })).toThrow(/not authorized/i);
    expect(vault.getProject(project.name)).toMatchObject({ lifecycleState: 'shadow', version: project.version });

    const activated = vault.transitionProjectLifecycle({
      project: project.projectUid!,
      nextState: 'gate_active',
      reason: 'Enable the verified canary gate.',
      actor,
      evidence: [{
        kind: 'test',
        reference: 'vitest://phase-e/activation',
        description: 'Phase E activation fixture passed.',
      }],
      expectedVersion: project.version,
      idempotencyKey: 'phase-e-activation',
    });
    expect(activated).toMatchObject({
      previousState: 'shadow',
      nextState: 'gate_active',
      project: { lifecycleState: 'gate_active', version: project.version + 1 },
      idempotentReplay: false,
    });
    expect(vault.transitionProjectLifecycle({
      project: project.projectUid!,
      nextState: 'gate_active',
      reason: 'Enable the verified canary gate.',
      actor,
      evidence: [{
        kind: 'test',
        reference: 'vitest://phase-e/activation',
        description: 'Phase E activation fixture passed.',
      }],
      expectedVersion: project.version,
      idempotencyKey: 'phase-e-activation',
    })).toMatchObject({ eventUid: activated.eventUid, idempotentReplay: true });

    const rolledBack = vault.transitionProjectLifecycle({
      project: project.projectUid!,
      nextState: 'shadow',
      reason: 'Rollback the canary after verification.',
      actor,
      expectedVersion: project.version + 1,
      idempotencyKey: 'phase-e-rollback',
    });
    expect(rolledBack).toMatchObject({
      previousState: 'gate_active',
      nextState: 'shadow',
      project: { lifecycleState: 'shadow', version: project.version + 2 },
    });
    expect(vault.getProject(project.name)).toMatchObject({ lifecycleState: 'shadow', version: project.version + 2 });
  });

  it('asks to finish an open loop before unrelated work in the same project', () => {
    const project = createWorkProject('Blocked fixture');
    const independent = createWorkProject('Independent fixture');
    const evaluate = (projectUid: string, workIntent: WorkIntent, relatedLoopUid?: string) => vault.evaluateProjectGate({
      projectUid, workIntent, relatedLoopUid, actor, idempotencyKey: `gate-${attempt += 1}`,
    });
    let attempt = 0;
    expect(evaluate(project.projectUid!, 'normal_work')).toMatchObject({ allowed: true, reasonCode: 'NO_BLOCKERS' });

    const blocker = vault.createOpenLoop(loopInput(project.projectUid!, 'active-blocker', 'active-blocker-create')).loop;

    expect(evaluate(project.projectUid!, 'normal_work'))
      .toMatchObject({ allowed: false, reasonCode: 'SAME_PROJECT_BLOCKED', blockerUids: [blocker.loopUid] });
    expect(evaluate(project.projectUid!, 'gather_evidence', blocker.loopUid).allowed).toBe(true);
    expect(evaluate(independent.projectUid!, 'normal_work').allowed).toBe(true);
  });

  it('keeps Brain contexts free of open loops', () => {
    vault.saveMemory({
      title: 'Legacy commitment',
      project: 'Legacy brain fixture',
      memoryType: 'plan',
      subject: 'Legacy commitment',
      summary: 'Legacy state before classification.',
      nextSteps: ['Perform executable follow-up work.'],
    });
    const legacy = vault.getProject('Legacy brain fixture')!;
    expect(() => vault.classifyProject({
      project: legacy.name,
      targetType: 'brain_context',
      config: { memoryPurpose: 'Reference-only context.' },
      actor,
      expectedVersion: legacy.version,
      idempotencyKey: 'brain-with-legacy-loop',
    })).toThrow(/BRAIN_CONTEXT_NEXT_STEPS_FORBIDDEN/);

    const brain = vault.createProject({
      name: 'Reference context fixture',
      projectType: 'brain_context',
      memoryPurpose: 'Reference-only context.',
    });
    expect(vault.countDedicatedOpenLoops({ projectUid: brain.projectUid! }).total).toBe(0);
  });

  function createWorkProject(name: string) {
    return vault.createProject({
      name,
      projectType: 'work_project',
      description: `${name} description`,
      canonicalRoot: root,
    });
  }

  function loopInput(
    projectUid: string,
    dedupeKey: string,
    idempotencyKey: string,
  ): CreateOpenLoopInput {
    return {
      projectUid,
      title: 'Blocking commitment',
      commitment: 'Deliver a verified result.',
      deferredReason: 'Verification must occur later.',
      ownerKind: 'user',
      ownerReference: actor.actorUid,
      immediateNextAction: 'Gather evidence.',
      triggerKind: 'checkpoint',
      triggerValue: 'next verification checkpoint',
      currentEvidenceSummary: 'Implementation is pending verification.',
      closureCriteria: 'Evidence confirms the result.',
      priority: 'high',
      blockingScope: 'project',
      dedupeKey,
      sourceContext: { source: 'phase-e-test' },
      creatingActor: actor,
      idempotencyKey,
    };
  }
});
