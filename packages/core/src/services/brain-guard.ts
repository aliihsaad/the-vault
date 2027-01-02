// ============================================================================
// Vault — Brain Guard
// Brains hold lessons, not work. The database enforces it too; this says why.
// ============================================================================

import type { Project } from '../types/index.js';
import { OpenLoopServiceError } from './open-loop-errors.js';

export function refuseNextStepsInBrain(project: Project | null, nextSteps: string[]): void {
  if (project?.projectType !== 'brain_context' || nextSteps.length === 0) return;
  throw new OpenLoopServiceError(
    'BRAIN_CONTEXT_NEXT_STEPS_FORBIDDEN',
    `"${project.name}" is a brain and cannot hold open next steps. `
    + 'Put advice in the summary or content, and save work to its work project.',
  );
}
