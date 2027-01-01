import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Vault } from '@the-vault/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userActions } from '../electron/user-actions.js';
import { buildProjectCockpitRows } from './cockpit-metrics.js';
import { buildClassifyInput, describeProjectType, emptyClassifyForm } from './project-classification.js';

const project = { name: 'Old shop', version: 3, description: 'A shop', canonicalRoot: null, workspacePath: '/work/shop' };

describe('classifying a project from the app', () => {
  it('names a project without a type as unclassified, not as work', () => {
    expect(describeProjectType('unclassified')).toBe('Unclassified');
    expect(describeProjectType('work_project')).toBe('Work');
    expect(describeProjectType('brain_context')).toBe('Brain');
  });

  it('starts the form with what the project already has, but leaves the type open', () => {
    expect(emptyClassifyForm(project)).toEqual({
      targetType: null,
      description: 'A shop',
      canonicalRoot: '/work/shop',
      memoryPurpose: '',
    });
  });

  it('leaves a missing description and folder empty, whatever the project list shows for them', () => {
    const [row] = buildProjectCockpitRows({
      projects: [{ id: 1, name: 'Old shop', slug: 'old-shop', projectType: 'unclassified', description: null, createdAt: '', updatedAt: '' }],
      momentum: [],
      workspaces: [],
      memories: [],
      logs: [],
      openLoops: [],
    });

    expect(emptyClassifyForm(row)).toMatchObject({ description: '', canonicalRoot: '' });
  });

  it('says which field is still missing', () => {
    const form = emptyClassifyForm({ ...project, description: '', workspacePath: null });

    expect(buildClassifyInput(project, form, 'key')).toEqual({ missing: 'Choose whether this is a work project or a brain.' });
    expect(buildClassifyInput(project, { ...form, targetType: 'work_project' }, 'key'))
      .toEqual({ missing: 'Describe what this project is.' });
    expect(buildClassifyInput(project, { ...form, targetType: 'work_project', description: 'A shop' }, 'key'))
      .toEqual({ missing: 'Enter the folder that holds its files.' });
    expect(buildClassifyInput(project, { ...form, targetType: 'brain_context', memoryPurpose: '  ' }, 'key'))
      .toEqual({ missing: 'Say what this brain remembers.' });
  });

  it('sends only the fields of the chosen type', () => {
    const form = { targetType: 'brain_context' as const, description: 'A shop', canonicalRoot: '/work/shop', memoryPurpose: ' My habits ' };

    expect(buildClassifyInput(project, form, 'key')).toEqual({
      input: {
        project: 'Old shop',
        targetType: 'brain_context',
        config: { description: 'A shop', memoryPurpose: 'My habits' },
        expectedVersion: 3,
        idempotencyKey: 'key',
      },
    });
  });
});

describe('against the real vault', () => {
  let root: string;
  let vault: Vault;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vault-classify-'));
    vault = new Vault(root);
    vault.initialize();
    vault.saveMemory({ title: 'Old note', project: 'Old shop', memoryType: 'session', subject: 'old', summary: 'From an older Vault.' });
  });

  afterEach(() => {
    vault.close();
    rmSync(root, { recursive: true, force: true });
  });

  it.each(['work_project', 'brain_context'] as const)('the form turns an old project into a %s', (targetType) => {
    const old = vault.getProject('Old shop')!;
    expect(old.projectType).toBe('unclassified');

    const result = buildClassifyInput(old, {
      targetType, description: 'A shop', canonicalRoot: root, memoryPurpose: 'What I learned',
    }, 'classify-old-shop');
    if (!('input' in result)) throw new Error(result.missing);
    userActions(vault).classifyProject(result.input);

    expect(vault.getProject('Old shop')!.projectType).toBe(targetType);
  });
});
