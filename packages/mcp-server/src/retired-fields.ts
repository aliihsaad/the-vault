import type { RetiredFields } from './register-tool.js';

const ASKED_DIRECTLY = 'Vault asks the user itself now, so leave it out.';
const RECORDED = 'Vault records who did it, so leave it out.';

/**
 * Fields that skills written before this version still send. Without a hint
 * an agent might take the refusal for a no from the user.
 */
export const RETIRED_FIELDS: RetiredFields = {
  vault_confirm_delete: {
    item_uid: 'Pass `item_uids`, a list with up to 20 of them.',
  },
  vault_merge_project: {
    decided_by: RECORDED,
    relocate_files: 'The files always move with their memories.',
  },
  vault_decide_project_proposal: {
    decision: ASKED_DIRECTLY,
    decided_by: RECORDED,
    decision_note: ASKED_DIRECTLY,
  },
  vault_decide_loop_snooze: {
    decision: ASKED_DIRECTLY,
    reason: ASKED_DIRECTLY,
    expected_version: 'Vault checks this itself.',
    idempotency_key: 'A request can only be decided once.',
  },
  vault_add_project_relationship: {
    created_by: RECORDED,
  },
  vault_create_open_loop: {
    source_task_uid: 'Vault has no task list any more, so leave it out.',
  },
  vault_graphify_build_project_graph: {
    graphify_command: 'The program set in the desktop app is used.',
  },
};
