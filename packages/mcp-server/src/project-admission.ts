import type { Project } from '@the-vault/core';

/** Which fields each project type needs, as the tools name them. */
export const PROJECT_TYPE_FIELDS = 'A work_project needs description and canonical_root (its source or artifact folder). '
  + 'A brain_context, which holds lessons and preferences instead of work, needs memory_purpose.';

export interface ProjectLookup {
  getProject(name: string): Project | null;
  closestProjectNames(name: string): string[];
}

export function requireTypedProjectForAgentWrite(
  projects: ProjectLookup,
  projectName: string,
): Project {
  const project = projects.getProject(projectName);

  if (!project) {
    const closest = projects.closestProjectNames(projectName).map((name) => `"${name}"`);
    const suggestion = closest.length > 0 ? ` Did you mean ${closest.join(' or ')}?` : '';
    throw new Error(
      `Project "${projectName}" does not exist.${suggestion} If it is new, ask the user, then call `
      + `vault_create_project with project_type "work_project" or "brain_context". ${PROJECT_TYPE_FIELDS}`,
    );
  }

  if (project.projectType === 'unclassified') {
    throw new Error(
      `Project "${project.name}" is from an older Vault and has no type yet. Ask the user whether it is a `
      + 'work_project or a brain_context, then call vault_classify_project with '
      + `project: "${project.name}", target_type, config, expected_version: ${project.version}, idempotency_key. `
      + PROJECT_TYPE_FIELDS,
    );
  }

  return project;
}
