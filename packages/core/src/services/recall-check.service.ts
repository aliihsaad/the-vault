// ============================================================================
// Vault — Recall Check
// Asks the questions from the activity log again, to see how well the search
// does on what agents really ask. It only reads.
// ============================================================================

import { and, desc, eq, sql } from 'drizzle-orm';
import { activityLogs, memoryItems } from '../database/schema.js';
import { RecallQuerySchema } from '../rules/validation.js';
import { findProjectRow, requireProjectRow } from './project-lookup.service.js';
import { NOT_DISCARDED } from './discarded.js';
import { readReplacements } from './memory-replacement.service.js';
import { findAnswers } from './recall-answer.service.js';
import { listReports } from './report.service.js';
import type { RecallCheck, RecallCheckOptions, RecallQuery } from '../types/index.js';
import type { VaultDB } from '../database/connection.js';

const DEFAULT_LIMIT = 200;
/** What was asked. How many results it asked for doesn't matter here. */
const LoggedQuestionSchema = RecallQuerySchema.omit({ limit: true });

export function checkRecall(db: VaultDB, { project, limit = DEFAULT_LIMIT }: RecallCheckOptions = {}): RecallCheck {
  const onlyIn = project === undefined ? undefined : requireProjectRow(db, project).name;
  const check: RecallCheck = {
    questions: 0, strong: 0, weak: 0, none: 0, unclear: [], reported: askReportedAgain(db, onlyIn),
  };
  const asked = new Set<string>();

  for (const query of readLoggedQuestions(db)) {
    if (check.questions >= limit) break;
    // A project that is gone took its answers along.
    const name = query.project ? findProjectRow(db, query.project)?.name : undefined;
    if (query.project && !name) continue;
    if (onlyIn !== undefined && name !== onlyIn) continue;

    const { match, matchNote, named, words } = findAnswers(db, { ...query, project: name });
    // The start of a session has no question, and an ID is always found.
    if (match === undefined || named.length > 0) continue;
    const key = JSON.stringify([name, [...words].sort()]);
    if (asked.has(key)) continue;
    asked.add(key);

    check.questions += 1;
    check[match] += 1;
    if (match !== 'strong') {
      check.unclear.push({
        project: name ?? null,
        question: query.queryText || query.subject || '',
        keywords: query.keywords ?? [],
        match,
        note: matchNote!,
      });
    }
  }
  return check;
}

/** What was answered wrongly once, when it is known which memory is right. */
function askReportedAgain(db: VaultDB, onlyIn: string | undefined): RecallCheck['reported'] {
  const reported: RecallCheck['reported'] = { right: 0, wrong: [] };
  const replacements = readReplacements(db);
  for (const { kind, question, rightItemUid, project } of listReports(db, { status: ['accepted', 'fixed'] })) {
    if (kind !== 'wrong_answer' || !question || !rightItemUid) continue;
    if (onlyIn !== undefined && project !== onlyIn) continue;
    const right = replacements.currentOf(rightItemUid)?.itemUid ?? rightItemUid;
    if (!db.select({ id: memoryItems.id }).from(memoryItems).where(and(eq(memoryItems.itemUid, right), NOT_DISCARDED)).get()) continue;

    const { named, found } = findAnswers(db, { project: project ?? undefined, queryText: question });
    const firstItemUid = [...named, ...found][0]?.item.itemUid ?? null;
    if (firstItemUid === right) reported.right += 1;
    else reported.wrong.push({ project, question, rightItemUid: right, firstItemUid });
  }
  return reported;
}

/** The latest first. What can't be read is left out. */
function* readLoggedQuestions(db: VaultDB): Generator<RecallQuery> {
  const metadata = activityLogs.metadataJson;
  const rows = db
    .select({ query: sql<string | null>`CASE WHEN json_valid(${metadata}) THEN json_extract(${metadata}, '$.query') END` })
    .from(activityLogs)
    .where(and(eq(activityLogs.actionType, 'recall'), eq(activityLogs.status, 'success')))
    .orderBy(desc(activityLogs.timestamp), desc(activityLogs.id))
    .all();
  for (const { query } of rows) {
    const question = LoggedQuestionSchema.safeParse(parseJson(query));
    if (question.success) yield question.data;
  }
}

function parseJson(text: string | null): unknown {
  try {
    return JSON.parse(text ?? 'null');
  } catch {
    return null;
  }
}
