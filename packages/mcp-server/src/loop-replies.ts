// ============================================================================
// Vault — MCP Loop Replies
// How the tools describe open loops: what each one is, which tool closes it,
// and what a dedicated loop still needs.
// ============================================================================

import {
  isOpenLoopServiceError,
  type DedicatedLoopClosure,
  type MemoryPack,
  type OpenLoopIdentity,
  type Project,
  type SaveMemoryResult,
} from '@the-vault/core';

/** What every loop entry says about itself, whichever tool lists it. */
export function loopIdentity(loop: OpenLoopIdentity) {
  return {
    kind: loop.kind,
    reason: loop.reason,
    state: loop.state,
    ...(loop.version === null ? {} : { version: loop.version }),
    snoozed_until: loop.snoozedUntil,
    close_with: loop.kind === 'dedicated' ? 'vault_resolve_open_loop' : 'vault_resolve_loop',
  };
}

/** What a recall covered: whether the project exists, whether AI helped, and how many loops it left out. */
export function recallScope(pack: MemoryPack, loopsShown = pack.openLoops.length) {
  return {
    ...(pack.unknownProject ? {
      unknown_project: {
        ...pack.unknownProject,
        note: 'This project does not exist, so nothing in it was searched. If it is new, ask the user before calling vault_create_project.',
      },
    } : {}),
    ...(pack.aiNote ? { ai_note: pack.aiNote } : {}),
    open_loops_total: pack.openLoopTotal,
    snoozed_loops: pack.snoozedLoops,
    open_loops_note: describeRankedLoops(loopsShown, pack.openLoopTotal, pack.snoozedLoops),
  };
}

/** Tells a reader of the short list whether it is the whole list. */
function describeRankedLoops(shown: number, total: number, snoozed: number): string {
  const scope = shown < total
    ? `The ${shown} most urgent of ${total} open loops. Use vault_list_open_loops for all of them.`
    : total === 0 ? 'No open loops.' : `All open loops (${total}).`;
  return snoozed > 0
    ? `${scope} ${snoozed} more snoozed: vault_list_open_loops with include_snoozed shows them.`
    : scope;
}

/** What a save did to the list of open loops, or null when it opened none. */
export function describeSavedLoop(openLoop: SaveMemoryResult['openLoop'], project: Project): string | null {
  if (openLoop === 'debugging') {
    return 'This counts as open debugging work until it is closed. If the fix is finished, close it with '
      + 'vault_resolve_loop, and next time save it with status: "resolved".';
  }
  if (openLoop === null) return null;

  const note = 'This is an open loop until it is closed with vault_resolve_loop.';
  return project.lifecycleState === 'gate_active'
    ? `${note} It does not hold the project gate, which is active: only a dedicated loop does (vault_create_open_loop).`
    : note;
}

/** The calls that close a dedicated loop from where it stands now. */
export function howToCloseDedicatedLoop(closure: DedicatedLoopClosure): { summary: string; steps: string[] } {
  const { loopUid, title, state, version, outcome, closureCriteria, missingEvidence, needsVerification } = closure;
  const steps: string[] = [];

  if (missingEvidence || needsVerification) {
    const kinds = missingEvidence ? ` of kind ${missingEvidence.acceptedKinds.join(', ')}` : '';
    const reference = outcome === 'duplicate' ? ", with the other loop's ID as its reference" : '';
    steps.push(
      `vault_add_loop_evidence with loop_uid: "${loopUid}", evidence${kinds}${reference}, `
      + `current_evidence_summary, expected_version: ${version}, idempotency_key`
      + `${needsVerification ? ', transition_to_verification: true' : ''}.`,
    );
  }
  steps.push(
    `vault_resolve_open_loop with loop_uid: "${loopUid}", outcome: "${outcome}", resolution_note, `
    + `expected_version: ${steps.length > 0 ? 'the version step 1 returns' : version}, idempotency_key`
    + `${outcome === 'duplicate' ? ', duplicate_of_loop_uid' : ''}.`,
  );

  return {
    summary: `"${title}" is a dedicated loop (state ${state}, version ${version}). It is closed with evidence, `
      + `not like a memory. Nothing was changed. It is done when: ${closureCriteria}`,
    steps,
  };
}

/** The closing steps carried by core's refusal, or null for any other error. */
export function closingStepsFrom(error: unknown): string | null {
  const closure = isOpenLoopServiceError(error) && error.code === 'DEDICATED_LOOP_NEEDS_EVIDENCE'
    ? error.details?.closure as DedicatedLoopClosure | undefined
    : undefined;
  if (!closure) return null;

  const { summary, steps } = howToCloseDedicatedLoop(closure);
  return [summary, 'To close it, call:', ...steps.map((step, index) => `${index + 1}. ${step}`)].join('\n');
}
