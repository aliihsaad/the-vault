import type { AgentReport } from '@the-vault/core';
import { formatDistance } from 'date-fns';

const KIND_NAMES: Record<AgentReport['kind'], string> = {
  error: 'Error',
  wrong_answer: 'Wrong answer',
  missing: 'Missing',
  idea: 'Idea',
};

export interface ReportAction {
  status: AgentReport['status'];
  label: string;
}

/** What the user can decide next. The first one is the usual one. */
const ACTIONS: Record<AgentReport['status'], ReportAction[]> = {
  new: [{ status: 'accepted', label: 'Accept' }, { status: 'declined', label: 'Decline' }],
  accepted: [{ status: 'fixed', label: 'Mark as done' }, { status: 'declined', label: 'Decline' }],
  fixed: [{ status: 'new', label: 'Open again' }],
  declined: [{ status: 'new', label: 'Open again' }],
};

export function reportActions({ status }: AgentReport): ReportAction[] {
  return ACTIONS[status];
}

export interface ReportGroups {
  fresh: AgentReport[];
  toFix: AgentReport[];
  /** Fixed or declined. */
  done: AgentReport[];
}

export function groupReports(reports: AgentReport[]): ReportGroups {
  return {
    fresh: reports.filter(({ status }) => status === 'new'),
    toFix: reports.filter(({ status }) => status === 'accepted'),
    done: reports.filter(({ status }) => status === 'fixed' || status === 'declined'),
  };
}

export function nameProblem({ isAutomatic, kind, tool }: AgentReport): string {
  if (isAutomatic) return `Failed call of ${tool}`;
  return tool ? `${KIND_NAMES[kind]} in ${tool}` : KIND_NAMES[kind];
}

export function describeSource({ times, client, lastAt, vaultVersion, project }: AgentReport, now = new Date()): string {
  return [
    times > 1 ? `${times} times, last by ${client}` : client,
    `${formatDistance(new Date(lastAt), now)} ago`,
    `Vault ${vaultVersion}`,
    project && `project ${project}`,
  ].filter(Boolean).join(', ');
}
