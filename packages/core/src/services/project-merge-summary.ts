// ============================================================================
// Vault — Project Merge Summary
// What a merge does, in the words the user reads before they decide. The MCP
// question and the desktop app show the same ones.
// ============================================================================

import { quote } from '../utils/quote.js';
import type { ProjectMergePlan } from '../types/index.js';

const LONGEST_FOLDER = 300;

/** One line for each thing that happens. */
export function describeProjectMerge(plan: ProjectMergePlan): string[] {
  const [source, target] = [quote(plan.sourceProject), quote(plan.targetProject)];
  const moving = [
    count(plan.memories, 'memory', 'memories'),
    plan.dedicatedLoops > 0
      && `${count(plan.dedicatedLoops, 'dedicated loop')}${plan.openDedicatedLoops > 0 ? ` (${plan.openDedicatedLoops} open)` : ''}`,
    count(plan.tasks, 'task'),
    count(plan.relationships, 'link to other projects', 'links to other projects'),
  ].filter((part): part is string => Boolean(part));
  const total = plan.memories + plan.dedicatedLoops + plan.tasks + plan.relationships;

  return [
    total === 0 ? `${source} is empty, so nothing moves.` : `${joinWords(moving)} ${total === 1 ? 'moves' : 'move'}.`,
    `${source} is removed.`,
    plan.losesGate && `The gate of ${source} is on. ${target} has none, so it no longer applies.`,
    plan.blocksTarget && `The gate of ${target} is on, so the open loops that move there will block new tasks.`,
    plan.becomesHeldBack && `${target} will be held back from background tasks, like ${source}.`,
    ...plan.folders.moved.map((folder) => `${target} takes over the folder ${quote(folder, LONGEST_FOLDER)}.`),
    ...plan.folders.dropped.map((folder) =>
      `Vault forgets the folder ${quote(folder, LONGEST_FOLDER)}: ${target} has its own. The folder itself stays.`),
  ].filter((line): line is string => Boolean(line));
}

function count(amount: number, one: string, many = `${one}s`): string | false {
  return amount > 0 && `${amount} ${amount === 1 ? one : many}`;
}

function joinWords(words: string[]): string {
  return words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`;
}
