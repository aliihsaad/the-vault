import type { ClassifyProjectInput, ProjectType } from '@the-vault/core';

export type ClassifyForm = {
  targetType: ClassifyProjectInput['targetType'] | null;
  description: string;
  canonicalRoot: string;
  memoryPurpose: string;
};

/** The main process adds who is asking: whoever uses this app owns the vault. */
export type ClassifyRequest = Omit<ClassifyProjectInput, 'actor'>;

const PROJECT_TYPE_LABELS: Record<ProjectType, string> = {
  work_project: 'Work',
  brain_context: 'Brain',
  unclassified: 'Unclassified',
};

export function describeProjectType(type: ProjectType): string {
  return PROJECT_TYPE_LABELS[type];
}

/** What the project already has, so the user only fills in what is missing. */
export function emptyClassifyForm(
  project: { description: string | null; canonicalRoot: string | null; workspacePath: string | null },
): ClassifyForm {
  return {
    targetType: null,
    description: project.description ?? '',
    canonicalRoot: project.canonicalRoot ?? project.workspacePath ?? '',
    memoryPurpose: '',
  };
}

export function buildClassifyInput(
  project: { name: string; version: number },
  form: ClassifyForm,
  idempotencyKey: string,
): { input: ClassifyRequest } | { missing: string } {
  const description = form.description.trim();
  const canonicalRoot = form.canonicalRoot.trim();
  const memoryPurpose = form.memoryPurpose.trim();
  const { targetType } = form;

  if (!targetType) return { missing: 'Choose whether this is a work project or a brain.' };
  if (targetType === 'work_project' && !description) return { missing: 'Describe what this project is.' };
  if (targetType === 'work_project' && !canonicalRoot) return { missing: 'Enter the folder that holds its files.' };
  if (targetType === 'brain_context' && !memoryPurpose) return { missing: 'Say what this brain remembers.' };

  return {
    input: {
      project: project.name,
      targetType,
      config: {
        ...(description ? { description } : {}),
        ...(targetType === 'work_project' ? { canonicalRoot } : { memoryPurpose }),
      },
      expectedVersion: project.version,
      idempotencyKey,
    },
  };
}
