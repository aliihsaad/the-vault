// ============================================================================
// Vault — Questions
// What the user reads before they decide. Everything that was saved or typed
// by someone goes through quote(), so it can't pass for Vault's own words.
// ============================================================================

import {
  describeProjectMerge,
  quote,
  type GateBypassPreview,
  type MemoryDeletionPlan,
  type PendingSnoozeRequest,
  type ProjectMergePlan,
  type ProjectProposal,
} from '@the-vault/core';
import type { DecisionQuestion } from './user-decision.js';

type YesOrNo = DecisionQuestion<'yes' | 'no'>;

const LONGEST_REASON = 300;
const MOST_LOOPS_NAMED = 10;
/** Who Vault itself is in its records. */
const VAULT_ITSELF = ['agent', 'system'];

export function askAboutDeletion({ items, fingerprint }: MemoryDeletionPlan): YesOrNo {
  const one = items.length === 1;
  const memories = items.map(({ title, memoryType, project, referencedBy }) => {
    const article = memoryType === 'artifact' ? 'an' : 'a';
    const references = referencedBy === 0
      ? ''
      : ` (${referencedBy === 1 ? '1 other memory refers' : `${referencedBy} other memories refer`} to it)`;
    return `${quote(title)}, ${article} ${memoryType} in ${quote(project)}${references}`;
  });
  return {
    message: write(one ? 'Delete this memory for good?' : `Delete these ${items.length} memories for good?`, memories, 'This can\'t be undone.'),
    options: one ? { yes: 'Yes, delete it', no: 'No, keep it' } : { yes: 'Yes, delete them', no: 'No, keep them' },
    fingerprint,
  };
}

const MERGE_IS_FINAL = 'This can\'t be undone. Vault backs up its database first.';

export function askAboutMerge(plan: ProjectMergePlan): YesOrNo {
  return {
    message: write(`Merge ${quote(plan.sourceProject)} into ${quote(plan.targetProject)}?`, describeProjectMerge(plan), MERGE_IS_FINAL),
    options: { yes: 'Yes, merge them', no: 'No, keep both' },
    fingerprint: plan.fingerprint,
  };
}

export interface SuggestionContext {
  /** What the memory a promotion is about is called now. */
  memoryTitle?: string;
  merge?: ProjectMergePlan;
  /** Why it can't be carried out now. */
  obstacle?: string;
}

export type SuggestionQuestion = DecisionQuestion<'accept' | 'reject' | 'later'>;

export function askAboutSuggestion(proposal: ProjectProposal, { memoryTitle, merge, obstacle }: SuggestionContext = {}): SuggestionQuestion {
  const lines = [
    describeSuggestion(proposal, memoryTitle),
    ...(merge ? describeProjectMerge(merge) : []),
    obstacle && `It can't be accepted now: ${obstacle}`,
    proposal.rationale && `Reason: ${quote(proposal.rationale, LONGEST_REASON)}`,
    `Suggested by ${VAULT_ITSELF.includes(proposal.createdBy) ? 'Vault\'s own review' : proposal.createdBy}.`,
  ].filter((line): line is string => Boolean(line));
  const rest = { reject: 'Reject it', later: 'Decide later' };

  if (obstacle) {
    return { message: write('Reject this suggestion?', lines), options: rest as SuggestionQuestion['options'] };
  }
  return {
    message: write('Accept this suggestion?', lines, merge && MERGE_IS_FINAL),
    options: { accept: 'Accept it', ...rest },
    ...(merge && { fingerprint: merge.fingerprint }),
  };
}

function describeSuggestion({ project, payload }: ProjectProposal, memoryTitle?: string): string {
  switch (payload.type) {
    case 'description':
      return `Describe ${quote(project)} as ${quote(payload.description, LONGEST_REASON)}`;
    case 'relationship': {
      const note = payload.note ? ` (${quote(payload.note, LONGEST_REASON)})` : '';
      return `Link ${quote(payload.sourceProject)} to ${quote(payload.targetProject)} as "${payload.linkType.replaceAll('_', ' ')}"${note}`;
    }
    case 'merge':
      return `Merge ${quote(payload.sourceProject)} into ${quote(payload.targetProject)}`;
    case 'promotion':
      return `Promote ${quote(memoryTitle ?? payload.title)} in ${quote(project)}, so that recall favors it`;
  }
}

export function askAboutSnooze(request: PendingSnoozeRequest): DecisionQuestion<'yes' | 'no' | 'later'> {
  return {
    message: write('Snooze this dedicated loop?', [
      `${quote(request.loopTitle)} in ${quote(request.project)}`,
      request.snoozedUntil && `Until ${showMoment(request.snoozedUntil)}`,
      request.dependencyTrigger && `Until this happens: ${quote(request.dependencyTrigger, LONGEST_REASON)}`,
      describeReason(request.requestedBy, request.reason),
    ], 'While it is snoozed, it is left out of the open loops, and no gate asks for it.'),
    options: { yes: 'Yes, snooze it', no: 'No, keep it open', later: 'Decide later' },
    fingerprint: String(request.loopVersion),
  };
}

type Blockers = GateBypassPreview['blockers'];

export function askAboutGate(gate: { project: string; blockers: Blockers; reason: string; askedBy: string }): YesOrNo {
  return {
    message: write(`Turn off the gate of ${quote(gate.project)}?`, [
      ...describeBlockers(gate.blockers),
      describeReason(gate.askedBy, gate.reason),
    ]),
    options: { yes: 'Yes, turn it off', no: 'No, keep it on' },
  };
}

export function askAboutBypass({ project, blockers }: Pick<GateBypassPreview, 'project' | 'blockers'>): YesOrNo {
  return {
    message: write(`Let urgent safety work past the gate of ${quote(project)}?`, describeBlockers(blockers)),
    options: { yes: 'Yes, let it through', no: 'No, respect the gate' },
  };
}

function describeBlockers(blockers: Blockers): string[] {
  if (blockers.length === 0) return ['It has no open dedicated loop now.'];
  const named = blockers.slice(0, MOST_LOOPS_NAMED).map(({ title }) => `- ${quote(title)}`);
  const unnamed = blockers.length - named.length;
  return [
    `It asks agents to finish ${blockers.length === 1 ? 'this dedicated loop' : `these ${blockers.length} dedicated loops`} before other work:`,
    ...named,
    ...(unnamed > 0 ? [`- and ${unnamed} more`] : []),
  ];
}

export interface Conversion {
  project: string;
  targetType: 'work_project' | 'brain_context';
  gateIsOn: boolean;
  reason: string;
  askedBy: string;
}

export function askAboutConversion({ project, targetType, gateIsOn, reason, askedBy }: Conversion): YesOrNo {
  const toBrain = targetType === 'brain_context';
  return {
    message: write(`Turn ${quote(project)} from ${toBrain ? 'a work project into a brain' : 'a brain into a work project'}?`, [
      toBrain ? 'A brain holds lessons and preferences, and takes no open work.' : 'A work project can have open loops.',
      gateIsOn && 'Its gate is on now and will be off.',
      describeReason(askedBy, reason),
    ]),
    options: { yes: 'Yes, convert it', no: 'No, leave it as it is' },
  };
}

/** The reason is the agent's, so it says whose words it is. */
function describeReason(askedBy: string | null, reason: string): string {
  return `Reason${askedBy ? ` from ${askedBy}` : ''}: ${quote(reason, LONGEST_REASON)}`;
}

function write(title: string, lines: Array<string | null | false | undefined>, ending?: string): string {
  const shown = lines.filter(Boolean).map((line) => `  ${line}`).join('\n');
  return [title, shown, ending].filter(Boolean).join('\n\n');
}

/** In the user's own time zone. A date without a time was given as one. */
function showMoment(timestamp: string): string {
  const moment = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  const date = `${moment.getFullYear()}-${pad(moment.getMonth() + 1)}-${pad(moment.getDate())}`;
  const time = `${pad(moment.getHours())}:${pad(moment.getMinutes())}`;
  return time === '00:00' ? date : `${date} ${time}`;
}
