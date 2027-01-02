import type { AgentReport } from '@the-vault/core';
import { describe, expect, it } from 'vitest';
import { describeSource, groupReports, nameProblem, reportActions } from './report-ui.js';

const report = (changes: Partial<AgentReport> = {}): AgentReport => ({
  reportUid: 'vr_1', isAutomatic: false, kind: 'idea', tool: null, whatHappened: 'Tags could have colors.', expected: null,
  question: null, rightItemUid: null, project: null, client: 'codex', vaultVersion: '0.8.0', status: 'new', cameBack: false,
  times: 1, firstAt: '2027-01-01T10:00:00.000Z', lastAt: '2027-01-02T10:00:00.000Z', decidedAt: null, ...changes,
});

describe('the reports in the app', () => {
  it('come in the order in which the user has something to do with them', () => {
    const [fresh, accepted, fixed, declined] = (['new', 'accepted', 'fixed', 'declined'] as const)
      .map((status) => report({ reportUid: status, status }));
    expect(groupReports([declined!, fixed!, accepted!, fresh!])).toEqual({ fresh: [fresh], toFix: [accepted], done: [declined, fixed] });
  });

  it('offer what makes sense next', () => {
    const offered = (status: AgentReport['status']) => reportActions(report({ status })).map((action) => [action.status, action.label]);
    expect(offered('new')).toEqual([['accepted', 'Accept'], ['declined', 'Decline']]);
    expect(offered('accepted')).toEqual([['fixed', 'Mark as done'], ['declined', 'Decline']]);
    expect(offered('fixed')).toEqual([['new', 'Open again']]);
    expect(offered('declined')).toEqual([['new', 'Open again']]);
  });

  it('say what they are about', () => {
    expect(nameProblem(report())).toBe('Idea');
    expect(nameProblem(report({ kind: 'wrong_answer', tool: 'vault_recall_context' }))).toBe('Wrong answer in vault_recall_context');
    expect(nameProblem(report({ kind: 'error', isAutomatic: true, tool: 'vault_save_memory' }))).toBe('Failed call of vault_save_memory');
  });

  it('say who had the problem, how often and when', () => {
    const now = new Date('2027-01-02T12:00:00.000Z');
    expect(describeSource(report(), now)).toBe('codex, about 2 hours ago, Vault 0.8.0');
    expect(describeSource(report({ times: 7, project: 'Shop' }), now)).toBe('7 times, last by codex, about 2 hours ago, Vault 0.8.0, project Shop');
  });
});
