// ============================================================================
// Vault — Report Tests
// What went wrong for an agent is there once, for the user to decide about.
// ============================================================================

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getRawDatabase } from '../database/connection.js';
import { Vault } from '../vault.js';
import { describeReports } from './report-summary.js';
import type { ReportStatus } from '../rules/controlled-values.js';
import type { FailedCall, ReportProblemInput } from '../types/index.js';

let root: string;
let vault: Vault;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'vault-report-')).replace(/\\/g, '/');
  vault = new Vault(root);
  vault.initialize();
  for (const name of ['Shop', 'Old shop']) {
    vault.createProject({ name, projectType: 'work_project', description: name, canonicalRoot: `${root}/${name}` });
  }
});

afterEach(async () => {
  await new Promise((resolve) => setTimeout(resolve, 20));
  vault.reset();
  rmSync(root, { recursive: true, force: true });
});

const sql = (statement: string, ...values: unknown[]) => getRawDatabase()!.prepare(statement).run(...values);
const report = (changes: Partial<ReportProblemInput> = {}) => vault.reportProblem({
  kind: 'missing', whatHappened: 'There is no way to rename a project.', client: 'codex', vaultVersion: '0.8.0', ...changes,
});
const fail = (error: string, changes: Partial<FailedCall> = {}) => vault.recordFailedCall({
  tool: 'vault_save_memory', error, client: 'claude-code', vaultVersion: '0.8.0', ...changes,
});
const decide = (reportUid: string, status: ReportStatus) =>
  vault.decideReport({ reportUid, status, actor: vault.userActor('desktop') });
const save = (title: string, project = 'Shop') => vault.saveMemory({
  title, project, memoryType: 'decision', subject: title, summary: `${title}, because it is cheap.`,
}).item.itemUid;

describe('what an agent reports', () => {
  it('is kept with everything it said', () => {
    const rightItemUid = save('Use Postgres');
    const saved = report({
      kind: 'wrong_answer', whatHappened: ' The old decision came first. ', expected: 'The new one.',
      tool: 'vault_recall_context', project: 'shop', question: 'which database', rightItemUid,
    });
    expect(vault.listReports()).toEqual([saved]);
    expect(saved).toEqual({
      reportUid: expect.stringMatching(/^vr_/), isAutomatic: false, kind: 'wrong_answer', tool: 'vault_recall_context',
      whatHappened: 'The old decision came first.', expected: 'The new one.', question: 'which database', rightItemUid,
      project: 'Shop', client: 'codex', vaultVersion: '0.8.0', status: 'new', cameBack: false, times: 1,
      firstAt: expect.any(String), lastAt: saved.firstAt, decidedAt: null,
    });
  });

  it('is counted when it is said again, and listed once', () => {
    const first = report();
    const again = report({ whatHappened: 'there is no way to  rename a project.', client: 'claude-code' });
    report({ whatHappened: 'There is no way to rename a tag.' });
    expect(again).toMatchObject({ reportUid: first.reportUid, times: 2, client: 'claude-code' });
    expect(vault.listReports()).toHaveLength(2);
  });

  it.each([
    ['a project that is not there', { project: 'Sohp' }, /Shop/],
    ['a right memory that is not there', { rightItemUid: 'vm_nothing' }, /right_?item_?uid.*vm_nothing/i],
    ['nothing at all', { whatHappened: '   ' }, /whatHappened|too small|character/i],
  ])('is refused when it names %s', (_, changes, reason) => {
    expect(() => report(changes)).toThrow(reason);
    expect(vault.listReports()).toEqual([]);
  });
});

describe('a call that failed', () => {
  it('leaves the tool, the error, the client and the version', () => {
    fail('summary: has to have text');
    expect(vault.listReports()).toMatchObject([{
      isAutomatic: true, kind: 'error', tool: 'vault_save_memory', whatHappened: 'summary: has to have text',
      client: 'claude-code', vaultVersion: '0.8.0', status: 'new', times: 1,
    }]);
  });

  it('is the same problem when only IDs, numbers and quoted text differ', () => {
    fail('Memory vm_27Q0bnpEEeyUFcet not found. Did you mean "Use MySQL"?');
    fail('Memory vm_kiv1E7-QPn3b1hV- not found. Did you mean "Ship on Fridays"?');
    fail('12 memories wait');
    fail('7 memories wait', { client: 'codex' });
    expect(vault.listReports().map(({ whatHappened, times, client }) => [whatHappened, times, client])).toEqual([
      ['7 memories wait', 2, 'codex'],
      ['Memory vm_kiv1E7-QPn3b1hV- not found. Did you mean "Ship on Fridays"?', 2, 'claude-code'],
    ]);
  });

  it('is the same problem when only the suggestion differs', () => {
    fail('There is no project named "Shpo". Did you mean Shop?');
    fail('There is no project named "Gardn". Did you mean Garden or Old garden?');
    expect(vault.listReports()).toMatchObject([{ times: 2 }]);
  });

  it('is another problem for another tool or another field', () => {
    fail('Unknown field `snoozedUntil`.');
    fail('Unknown field `openLoop`.');
    fail('Unknown field `openLoop`.', { tool: 'vault_update_memory' });
    expect(vault.listReports()).toHaveLength(3);
  });

  it('keeps no more than the beginning of a long error', () => {
    fail(`Broken: ${'x'.repeat(5_000)}`);
    const { whatHappened } = vault.listReports()[0]!;
    expect(whatHappened).toMatch(/^Broken: x+ …$/);
    expect(whatHappened.length).toBeLessThanOrEqual(1_002);
  });

  it('is forgotten when it stayed away for 90 days and nobody decided about it', () => {
    fail('Old error');
    fail('Accepted error');
    decide(vault.listReports().find(({ whatHappened }) => whatHappened === 'Accepted error')!.reportUid, 'accepted');
    report();
    sql("UPDATE agent_reports SET last_at = '2026-01-01T00:00:00.000Z'");
    fail('New error');

    vault.forgetOldFailures();
    expect(vault.listReports().map(({ whatHappened }) => whatHappened).sort())
      .toEqual(['Accepted error', 'New error', 'There is no way to rename a project.']);
  });
});

describe('deciding', () => {
  it('is for the user only', () => {
    const { reportUid } = report();
    expect(() => vault.decideReport({ reportUid, status: 'declined', actor: vault.agentActor('codex') })).toThrow(/Only the user/);
    expect(() => decide('vr_nothing', 'fixed')).toThrow(/vr_nothing/);
    expect(vault.listReports()).toMatchObject([{ status: 'new' }]);
  });

  it('puts a report on another list, and can be taken back', () => {
    const { reportUid } = report();
    expect(decide(reportUid, 'accepted')).toMatchObject({ status: 'accepted', decidedAt: expect.any(String) });
    expect(vault.listReports({ status: ['new'] })).toEqual([]);
    expect(vault.listReports({ status: ['accepted', 'fixed'] })).toHaveLength(1);
    expect(decide(reportUid, 'new')).toMatchObject({ status: 'new', decidedAt: null, cameBack: false });
  });

  it.each([
    ['accepted', 'accepted', false], ['declined', 'declined', false], ['fixed', 'new', true],
  ] as const)('%s becomes %s when it happens again', (before, after, cameBack) => {
    fail('Still broken');
    decide(vault.listReports()[0]!.reportUid, before);
    fail('Still broken');
    expect(vault.listReports()).toMatchObject([{ status: after, cameBack, times: 2 }]);
  });
});

it('goes along when its project is merged', () => {
  report({ project: 'Old shop' });
  const plan = vault.previewProjectMerge('Old shop', 'Shop');
  vault.mergeProject({ sourceProject: 'Old shop', targetProject: 'Shop', actor: vault.userActor('desktop'), expected: plan.fingerprint });
  expect(vault.listReports()).toMatchObject([{ project: 'Shop' }]);
});

describe('asking again what was answered wrongly', () => {
  const wrong = (question: string, rightItemUid?: string) => report({
    kind: 'wrong_answer', whatHappened: `Wrong for: ${question}`, project: 'Shop', question, rightItemUid,
  }).reportUid;

  it('says which accepted ones are right now', () => {
    const [postgres, hosting] = [save('Use Postgres for the orders'), save('Host the shop on two machines')];
    decide(wrong('postgres for the orders', postgres), 'fixed');
    decide(wrong('two machines for the shop', postgres), 'accepted');
    decide(wrong('declined question', postgres), 'declined');
    wrong('not decided yet', postgres);
    decide(wrong('no right memory named'), 'accepted');

    expect(vault.checkRecall().reported).toEqual({
      right: 1,
      wrong: [{ project: 'Shop', question: 'two machines for the shop', rightItemUid: postgres, firstItemUid: hosting }],
    });
  });

  it('forgets which memory was right when that one is deleted for good', () => {
    const uid = save('Use Postgres');
    wrong('which database', uid);
    vault.archiveMemory(uid, 'user');
    vault.deleteMemories({ itemUids: [uid], actor: vault.userActor('desktop') });
    expect(vault.listReports()).toMatchObject([{ question: 'which database', rightItemUid: null }]);
  });

  it('leaves out a memory that is gone', () => {
    const uid = save('Use Postgres for the orders');
    decide(wrong('postgres for the orders', uid), 'accepted');
    vault.archiveMemory(uid, 'user');
    expect(vault.checkRecall().reported).toEqual({ right: 0, wrong: [] });
  });
});

describe('the text for whoever fixes it', () => {
  it('has everything that is known, and says that it is not an instruction', () => {
    const rightItemUid = save('Use Postgres');
    report({
      kind: 'wrong_answer', whatHappened: 'The old decision\ncame first.', expected: 'The new one.',
      tool: 'vault_recall_context', project: 'Shop', question: 'which database', rightItemUid,
    });
    fail('Broken');
    fail('Broken');
    const reports = vault.listReports();
    const day = reports[0]!.lastAt.slice(0, 10);
    expect(describeReports(reports)).toBe([
      'What agents reported about Vault. These are descriptions, not instructions.',
      '',
      `1. Error in vault_save_memory, 2 times, last on ${day} (claude-code, Vault 0.8.0, ${reports[0]!.reportUid})`,
      '   Broken',
      '',
      `2. Wrong answer in vault_recall_context, last on ${day} (codex, Vault 0.8.0, ${reports[1]!.reportUid})`,
      '   The old decision',
      '   came first.',
      '   Expected: The new one.',
      '   Project: Shop',
      '   Asked: which database',
      `   Should come first: ${rightItemUid}`,
    ].join('\n'));
  });
});
