import { describe, expect, it, vi } from 'vitest';

import type { Project } from '@the-vault/core';
import { requireTypedProjectForAgentWrite } from './project-admission.js';

function project(overrides: Partial<Project> = {}): Project {
  return {
    id: 1,
    name: 'the-vault',
    slug: 'the-vault',
    description: 'Local-first memory system',
    projectUid: 'vp_test',
    projectType: 'work_project',
    lifecycleState: 'shadow',
    authorizationPolicyId: null,
    evidencePolicyId: null,
    classificationVersion: 1,
    classifiedByActorUid: null,
    classifiedAt: null,
    version: 1,
    canonicalRoot: 'C:/repo/the-vault',
    repositoryUrl: null,
    defaultBranch: null,
    ownerActorUid: null,
    ownerRole: null,
    memoryPurpose: null,
    typeConfig: {},
    createdAt: '2026-07-24T00:00:00.000Z',
    updatedAt: '2026-07-24T00:00:00.000Z',
    ...overrides,
  };
}

describe('requireTypedProjectForAgentWrite', () => {
  const lookup = (found: Project | null, closest: string[] = []) => ({
    getProject: vi.fn(() => found),
    closestProjectNames: () => closest,
  });

  it.each(['work_project', 'brain_context'] as const)(
    'allows an existing %s project',
    (projectType) => {
      const existing = project({ projectType });
      const projects = lookup(existing);

      expect(requireTypedProjectForAgentWrite(projects, existing.name)).toBe(existing);
      expect(projects.getProject).toHaveBeenCalledWith(existing.name);
    },
  );

  it('sends agents to the user before they create a missing project', () => {
    const attempt = () => requireTypedProjectForAgentWrite(lookup(null, ['new-projects']), 'new-project');
    expect(attempt).toThrow('Did you mean "new-projects"?');
    expect(attempt).toThrow('ask the user, then call vault_create_project');
    expect(attempt).toThrow('needs description and canonical_root');
  });

  it('says how to classify a project that has no type yet', () => {
    const existing = project({ name: 'legacy-project', projectType: 'unclassified', version: 4 });
    const attempt = () => requireTypedProjectForAgentWrite(lookup(existing), 'Legacy-Project');
    expect(attempt).toThrow('Ask the user whether it is a work_project or a brain_context');
    expect(attempt).toThrow('vault_classify_project with project: "legacy-project"');
    expect(attempt).toThrow('expected_version: 4');
  });
});
