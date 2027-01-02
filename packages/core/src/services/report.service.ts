// ============================================================================
// Vault — Report Service
// What went wrong for an agent while it used Vault: what it says itself, and
// every call that failed. The same problem is one report that is counted. The
// user decides about it, and nothing else changes because of a report.
// ============================================================================

import { createHash } from 'node:crypto';
import { and, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { agentReports } from '../database/schema.js';
import { ReportProblemInputSchema } from '../rules/validation.js';
import { now } from '../utils/datetime.js';
import { generateReportUid } from '../utils/uid.js';
import { requireUser } from './actor.service.js';
import { readMemoryRow } from './memory-write.service.js';
import type { ReportKind, ReportStatus } from '../rules/controlled-values.js';
import type { AgentReport, DecideReportInput, FailedCall, FindReportsQuery, ReportProblemInput } from '../types/index.js';
import type { VaultDB } from '../database/connection.js';

const LONGEST_ERROR = 1_000;
const FORGET_AFTER_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

/** What changes from one failure to the next, while the problem is the same. */
const VARIES: Array<[RegExp, string]> = [
  [/Did you mean [^?\n]*\?/g, ''],
  [/\bv[a-z]{1,3}_[A-Za-z0-9_-]{8,}/g, '#'],
  [/"[^"\n]*"/g, '""'],
  [/\d+/g, '#'],
];

/** `input.project` has to be the name as the project has it. */
export function reportProblem(db: VaultDB, input: ReportProblemInput): AgentReport {
  const { client, vaultVersion } = input;
  const said = ReportProblemInputSchema.parse(input);
  if (said.rightItemUid && !readMemoryRow(db, said.rightItemUid)) {
    throw new Error(`right_item_uid: there is no memory ${said.rightItemUid}.`);
  }
  const { kind, whatHappened, expected, tool, project, question, rightItemUid } = said;
  const sameText = [whatHappened, expected, question].map((text) => text?.toLowerCase().replace(/\s+/g, ' '));
  return keep(db, [kind, tool, project, ...sameText], {
    isAutomatic: false, kind, whatHappened, client, vaultVersion,
    tool: tool ?? null,
    expected: expected ?? null,
    project: project ?? null,
    question: question ?? null,
    rightItemUid: rightItemUid ?? null,
  });
}

export function recordFailedCall(db: VaultDB, { tool, error, client, vaultVersion }: FailedCall): AgentReport {
  const samePart = VARIES.reduce((text, [pattern, mark]) => text.replace(pattern, mark), error);
  return keep(db, ['failed call', tool, samePart], {
    isAutomatic: true, kind: 'error', tool, client, vaultVersion,
    whatHappened: error.length > LONGEST_ERROR ? `${error.slice(0, LONGEST_ERROR)} …` : error,
  });
}

/** The latest first. */
export function listReports(db: VaultDB, { status }: FindReportsQuery = {}): AgentReport[] {
  return db.select().from(agentReports)
    .where(status && inArray(agentReports.status, status))
    .orderBy(desc(agentReports.lastAt), desc(agentReports.id))
    .all()
    .map(toReport);
}

export function decideReport(db: VaultDB, { reportUid, status, actor }: DecideReportInput): AgentReport {
  requireUser(actor, 'decide about a report');
  const row = db.update(agentReports)
    .set({ status, decidedAt: status === 'new' ? null : now() })
    .where(eq(agentReports.reportUid, reportUid))
    .returning()
    .get();
  if (!row) throw new Error(`There is no report ${reportUid}.`);
  return toReport(row);
}

/** Failed calls that nobody decided about and that stayed away. What an agent said itself stays. */
export function forgetOldFailures(db: VaultDB): number {
  const before = new Date(Date.now() - FORGET_AFTER_DAYS * DAY_MS).toISOString();
  return db.delete(agentReports)
    .where(and(eq(agentReports.isAutomatic, true), eq(agentReports.status, 'new'), lt(agentReports.lastAt, before)))
    .run().changes;
}

type NewReport = Omit<typeof agentReports.$inferInsert, 'id' | 'reportUid' | 'fingerprint' | 'firstAt' | 'lastAt'>;

/** In one statement, because several Vault processes can report the same thing at once. */
function keep(db: VaultDB, sameWhen: Array<string | undefined>, report: NewReport): AgentReport {
  const { whatHappened, client, vaultVersion } = report;
  const timestamp = now();
  return toReport(db.insert(agentReports)
    .values({
      ...report,
      reportUid: generateReportUid(),
      fingerprint: createHash('sha256').update(JSON.stringify(sameWhen)).digest('hex'),
      firstAt: timestamp,
      lastAt: timestamp,
    })
    .onConflictDoUpdate({
      target: agentReports.fingerprint,
      set: {
        whatHappened, client, vaultVersion,
        lastAt: timestamp,
        times: sql`${agentReports.times} + 1`,
        status: sql`CASE ${agentReports.status} WHEN 'fixed' THEN 'new' ELSE ${agentReports.status} END`,
      },
    })
    .returning()
    .get());
}

function toReport({ id: _, fingerprint: __, kind, status, ...row }: typeof agentReports.$inferSelect): AgentReport {
  return {
    ...row,
    kind: kind as ReportKind,
    status: status as ReportStatus,
    cameBack: status === 'new' && row.decidedAt !== null,
  };
}
