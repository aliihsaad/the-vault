// ============================================================================
// Vault — Project Type Tests
// A project has a type because someone said so, and a brain holds no work.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getRawDatabase } from './database/connection.js';
import type { ActorContext } from './types/index.js';
import { Vault } from './vault.js';

describe('project types', () => {
  let root: string;
  let vault: Vault;
  let actor: ActorContext;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vault-project-types-'));
    vault = new Vault(root);
    vault.initialize();
    actor = vault.userActor('desktop');
  });

  afterEach(() => {
    vault.reset();
    rmSync(root, { recursive: true, force: true });
  });

  it('keeps legacy projects unclassified, never infers from names, and governs classification', () => {
    vault.saveMemory({
      title: 'Legacy context',
      project: 'Brain-looking legacy project',
      memoryType: 'reference',
      subject: 'Legacy',
      summary: 'Ambiguous legacy context.',
    });
    expect(vault.getProject('Brain-looking legacy project')?.projectType).toBe('unclassified');

    const explicitlyWork = vault.createProject({
      name: 'Codex-brain',
      projectType: 'work_project',
      description: 'An executable project despite its name.',
      canonicalRoot: root,
    });
    expect(explicitlyWork.projectType).toBe('work_project');

    const unauthorized = { actorUid: 'actor_intruder', actorKind: 'user' as const, roles: [] };
    const dryRun = vault.buildProjectClassificationDryRun({
      project: 'Brain-looking legacy project',
      targetType: 'brain_context',
      config: { memoryPurpose: 'Durable context.' },
      actor: unauthorized,
      expectedVersion: 0,
      idempotencyKey: 'classification-dry-run',
      dryRun: true,
    });
    expect(dryRun.allowed).toBe(false);
    expect(dryRun.reasonCodes).toContain('AUTHORIZATION_DENIED');
    expect(() => vault.classifyProject({
      project: 'Brain-looking legacy project',
      targetType: 'brain_context',
      config: { memoryPurpose: 'Durable context.' },
      actor: unauthorized,
      expectedVersion: 0,
      idempotencyKey: 'classification-denied',
    })).toThrow(/not allowed/i);
    expect(vault.getProject('Brain-looking legacy project')).toMatchObject({ projectType: 'unclassified', version: 0 });

    const classified = vault.classifyProject({
      project: 'Brain-looking legacy project',
      targetType: 'brain_context',
      config: { memoryPurpose: 'Durable context.' },
      actor,
      expectedVersion: 0,
      idempotencyKey: 'classification-approved',
    });
    expect(classified.project).toMatchObject({ projectType: 'brain_context', version: 1 });
    expect(vault.classifyProject({
      project: 'Brain-looking legacy project',
      targetType: 'brain_context',
      config: { memoryPurpose: 'Durable context.' },
      actor,
      expectedVersion: 0,
      idempotencyKey: 'classification-approved',
    }).idempotentReplay).toBe(true);
  });

  it('converts project types transactionally while preserving identity', () => {
    const convertible = createWorkProject('Convertible project');
    const asBrain = vault.convertProjectType({
      project: convertible.projectUid!,
      targetType: 'brain_context',
      config: { memoryPurpose: 'Retained reference context.' },
      reason: 'Execution has moved elsewhere.',
      actor,
      expectedVersion: convertible.version,
      idempotencyKey: 'convert-to-brain',
    });
    expect(asBrain.project).toMatchObject({
      projectUid: convertible.projectUid,
      projectType: 'brain_context',
      version: 2,
    });

    const asWork = vault.convertProjectType({
      project: convertible.projectUid!,
      targetType: 'work_project',
      config: { description: 'Execution is active again.', canonicalRoot: root },
      reason: 'The context now owns executable work.',
      actor,
      expectedVersion: 2,
      idempotencyKey: 'convert-back-to-work',
    });
    expect(asWork.project).toMatchObject({
      projectUid: convertible.projectUid,
      projectType: 'work_project',
      version: 3,
    });
  });

  it('does not make a brain of a project that still has next steps', () => {
    vault.saveMemory({
      title: 'Old commitment',
      project: 'Old project',
      memoryType: 'plan',
      subject: 'Old commitment',
      summary: 'From before the project had a type.',
      nextSteps: ['Do the rest.'],
    });
    expect(() => vault.classifyProject({
      project: 'Old project',
      targetType: 'brain_context',
      config: { memoryPurpose: 'Reference only.' },
      actor,
      expectedVersion: 0,
      idempotencyKey: 'brain-with-next-steps',
    })).toThrow(/BRAIN_CONTEXT_NEXT_STEPS_FORBIDDEN/);
  });

  it('blocks Work-to-Brain conversion while a task of an older process waits', () => {
    const project = createWorkProject('Conversion with pending work');
    getRawDatabase()!.prepare(`
      INSERT INTO tasks (task_uid, title, task_type, project, prompt, created_at, updated_at)
      VALUES ('vt_old', 'From an older Vault process', 'analysis', ?, 'Look into it.', ?, ?)
    `).run(project.name, new Date().toISOString(), new Date().toISOString());

    expect(() => vault.convertProjectType({
      project: project.projectUid!,
      targetType: 'brain_context',
      config: { memoryPurpose: 'Reference only.' },
      reason: 'Attempt conversion with queued work.',
      actor,
      expectedVersion: project.version,
      idempotencyKey: 'brain-conversion-pending-task',
    })).toThrow(/task|executable work/i);
    expect(vault.getProject(project.name)?.projectType).toBe('work_project');
  });

  it('keeps next steps and tasks out of a brain, also for another program', () => {
    const brain = vault.createProject({
      name: 'Trigger protected Brain',
      projectType: 'brain_context',
      memoryPurpose: 'Reference only.',
    });
    const memory = vault.saveMemory({
      title: 'Reference memory',
      project: brain.name,
      memoryType: 'reference',
      subject: 'Reference',
      summary: 'A reference without executable commitments.',
    }).item;
    const raw = getRawDatabase()!;

    expect(() => raw.prepare('UPDATE memory_items SET next_steps_json = ? WHERE item_uid = ?')
      .run('["Execute forbidden work"]', memory.itemUid)).toThrow(/brain/i);
    expect(() => raw.prepare(`
      INSERT INTO tasks (
        task_uid, title, task_type, status, priority, project, prompt, context_json,
        retry_count, max_retries, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, 'pending', 'normal', ?, ?, ?, 0, 2, 'alternate-writer', ?, ?)
    `).run(
      'vt_direct_brain_bypass', 'Forbidden direct task', 'analysis', brain.name,
      'Execute work in a Brain context.', JSON.stringify({ $vaultLifecycle: { workIntent: 'normal_work' } }),
      new Date().toISOString(), new Date().toISOString(),
    )).toThrow(/brain/i);
  });

  function createWorkProject(name: string) {
    return vault.createProject({
      name,
      projectType: 'work_project',
      description: `${name} description`,
      canonicalRoot: root,
    });
  }
});
