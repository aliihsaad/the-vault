import type { ProjectType } from '@the-vault/core';

interface TypedProject {
  name: string;
  /** Missing on a project that has no type yet. */
  projectType?: ProjectType;
}

/**
 * Where the contents of a project can go when it is deleted: another project
 * of the same kind. An old one without a type yet may go into either kind.
 */
export function mergeTargets(projects: TypedProject[], source: TypedProject): string[] {
  const sourceKind = kindOf(source);
  return projects
    .filter((project) => project.name !== source.name
      && kindOf(project) !== 'unclassified'
      && (sourceKind === 'unclassified' || kindOf(project) === sourceKind))
    .map(({ name }) => name)
    .sort((left, right) => left.localeCompare(right));
}

function kindOf({ projectType }: TypedProject): ProjectType {
  return projectType ?? 'unclassified';
}
