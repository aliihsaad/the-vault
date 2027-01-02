// ============================================================================
// Vault — Old Loops for Tests
// What v0.7 left in a database: loops in a table of their own, with evidence,
// history and gates. Vault itself no longer writes any of this.
// ============================================================================

import { getRawDatabase } from '../database/connection.js';

const LONG_AGO = '2026-08-01T10:00:00.000Z';

const TABLES = `
  CREATE TABLE IF NOT EXISTS open_loops (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    loop_uid TEXT UNIQUE NOT NULL,
    project_uid TEXT NOT NULL REFERENCES projects(project_uid),
    title TEXT NOT NULL,
    commitment TEXT NOT NULL,
    deferred_reason TEXT NOT NULL,
    owner_kind TEXT NOT NULL,
    owner_reference TEXT NOT NULL,
    immediate_next_action TEXT NOT NULL,
    trigger_kind TEXT NOT NULL,
    trigger_value TEXT NOT NULL,
    current_evidence_summary TEXT NOT NULL,
    closure_criteria TEXT NOT NULL,
    evidence_json TEXT NOT NULL DEFAULT '[]',
    state TEXT NOT NULL DEFAULT 'open',
    terminal_outcome TEXT,
    priority TEXT NOT NULL,
    blocking_scope TEXT NOT NULL DEFAULT 'project',
    dedupe_key TEXT NOT NULL,
    source_memory_uid TEXT,
    source_task_uid TEXT,
    source_session_uid TEXT,
    source_handoff_uid TEXT,
    external_reference TEXT,
    source_context_json TEXT NOT NULL,
    creating_actor_uid TEXT NOT NULL,
    creating_actor_kind TEXT NOT NULL,
    resume_state TEXT,
    snoozed_until TEXT,
    dependency_trigger TEXT,
    resolution_note TEXT,
    resolved_at TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    CHECK ((state = 'resolved' AND terminal_outcome IS NOT NULL) OR (state <> 'resolved' AND terminal_outcome IS NULL))
  );
  CREATE TABLE IF NOT EXISTS loop_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_uid TEXT UNIQUE NOT NULL,
    loop_uid TEXT NOT NULL REFERENCES open_loops(loop_uid),
    idempotency_key TEXT UNIQUE NOT NULL,
    event_type TEXT NOT NULL,
    actor_uid TEXT NOT NULL,
    actor_kind TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    result_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS gate_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_uid TEXT UNIQUE NOT NULL,
    project_uid TEXT NOT NULL REFERENCES projects(project_uid),
    idempotency_key TEXT UNIQUE NOT NULL,
    work_intent TEXT NOT NULL,
    actor_uid TEXT NOT NULL,
    actor_kind TEXT NOT NULL,
    decision TEXT NOT NULL,
    reason_code TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TRIGGER IF NOT EXISTS trg_loop_events_append_only_update BEFORE UPDATE ON loop_events
  BEGIN SELECT RAISE(ABORT, 'LOOP_EVENTS_APPEND_ONLY'); END;
  CREATE TRIGGER IF NOT EXISTS trg_loop_events_append_only_delete BEFORE DELETE ON loop_events
  BEGIN SELECT RAISE(ABORT, 'LOOP_EVENTS_APPEND_ONLY'); END;
  CREATE TRIGGER IF NOT EXISTS trg_gate_events_append_only_update BEFORE UPDATE ON gate_events
  BEGIN SELECT RAISE(ABORT, 'GATE_EVENTS_APPEND_ONLY'); END;
  CREATE TRIGGER IF NOT EXISTS trg_gate_events_append_only_delete BEFORE DELETE ON gate_events
  BEGIN SELECT RAISE(ABORT, 'GATE_EVENTS_APPEND_ONLY'); END;
  CREATE TRIGGER IF NOT EXISTS trg_projects_brain_zero_loops BEFORE UPDATE OF project_type ON projects
  WHEN NEW.project_type = 'brain_context'
    AND EXISTS (SELECT 1 FROM open_loops WHERE project_uid = NEW.project_uid AND state <> 'resolved')
  BEGIN SELECT RAISE(ABORT, 'BRAIN_CONTEXT_HAS_OPEN_LOOPS'); END;
`;

let added = 0;

const raw = () => getRawDatabase()!;
const projectUidOf = (project: string) => raw().prepare('SELECT project_uid FROM projects WHERE name = ?').pluck().get(project);

/** A dedicated loop with one entry in its history. Returns its ID. */
export function addOldLoop(project: string, columns: Record<string, unknown> = {}): string {
  raw().exec(TABLES);
  added += 1;
  const loop: Record<string, unknown> = {
    loop_uid: `vl_old_${added}`,
    project_uid: projectUidOf(project),
    title: `Old loop ${added}`,
    commitment: 'Move the shop to the new server.',
    deferred_reason: 'The contract starts in October.',
    owner_kind: 'agent',
    owner_reference: 'codex',
    immediate_next_action: 'Ask for the contract.',
    trigger_kind: 'deadline',
    trigger_value: '2026-10-01',
    current_evidence_summary: 'The offer is signed.',
    closure_criteria: 'The shop answers from the new server.',
    priority: 'high',
    dedupe_key: `old-${added}`,
    source_context_json: '{}',
    creating_actor_uid: 'codex',
    creating_actor_kind: 'agent',
    created_at: LONG_AGO,
    updated_at: LONG_AGO,
    ...columns,
  };
  const names = Object.keys(loop);
  raw().prepare(`INSERT INTO open_loops (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`).run(...Object.values(loop));
  raw().prepare(`
    INSERT INTO loop_events (event_uid, loop_uid, idempotency_key, event_type, actor_uid, actor_kind, result_json, created_at)
    VALUES (?, ?, ?, 'created', 'codex', 'agent', '{}', ?)
  `).run(`vle_old_${added}`, loop.loop_uid, `created-${added}`, LONG_AGO);
  return loop.loop_uid as string;
}

/** A gate that is on, and that was asked once. */
export function turnOldGateOn(project: string): void {
  raw().exec(TABLES);
  added += 1;
  raw().prepare("UPDATE projects SET lifecycle_state = 'gate_active' WHERE name = ?").run(project);
  raw().prepare(`
    INSERT INTO gate_events (event_uid, project_uid, idempotency_key, work_intent, actor_uid, actor_kind, decision,
      reason_code, result_json, created_at)
    VALUES (?, ?, ?, 'normal_work', 'codex', 'agent', 'deny', 'OPEN_LOOPS_BLOCK_WORK', '{}', ?)
  `).run(`vge_old_${added}`, projectUidOf(project), `gate-${added}`, LONG_AGO);
}

/** As if this vault had never been opened by a version with simple loops. */
export function forgetLoopMarks(): void {
  raw().exec(`
    DROP TRIGGER IF EXISTS trg_migration_ledger_append_only_delete;
    DELETE FROM migration_ledger WHERE migration_uid = 'simple-open-loops';
    UPDATE memory_items SET open_loop = 0;
  `);
}
