// ============================================================================
// Vault — MCP Loop Replies
// How the tools describe open loops, and which ones a new memory may close.
// ============================================================================

import { LOOP_QUIET_DAYS, type MemoryPack, type OpenLoopIdentity, type SaveMemoryResult } from '@the-vault/core';
import { briefSteps, nameMemory, otherProject } from './memory-rows.js';

/** What every loop entry says besides its title, whichever tool lists it. */
export function loopState({ snoozedUntil, maybeFinishedBy }: OpenLoopIdentity) {
  return {
    ...(snoozedUntil === null ? {} : { snoozed_until: snoozedUntil }),
    ...(maybeFinishedBy === null ? {} : { maybe_finished_by: nameMemory(maybeFinishedBy) }),
  };
}

/** For a project that doesn't exist. Nothing for one that does. */
export function unknownProject({ unknownProject: unknown }: MemoryPack) {
  return unknown ? {
    unknown_project: {
      ...unknown,
      note: 'This project does not exist, so nothing in it was searched. If it is new, ask the user before calling vault_create_project.',
    },
  } : {};
}

/** The most urgent loops, for the start of a session. */
export function rankedLoops(pack: MemoryPack, askedProject?: string) {
  const { openLoops, openLoopTotal, snoozedLoops, quietLoops } = pack;
  return {
    open_loops_total: openLoopTotal,
    snoozed_loops: snoozedLoops,
    quiet_loops: quietLoops,
    open_loops_note: describeRankedLoops(openLoops.length, pack),
    open_loops: openLoops.map((loop) => ({
      item_uid: loop.itemUid,
      title: loop.title,
      ...otherProject(loop.project, askedProject),
      ...loopState(loop),
      next_steps: briefSteps(loop.nextSteps),
      days_open: loop.daysOpen,
      bucket: loop.bucket,
    })),
  };
}

/** Next to an answer, loops are only counted. */
export function countedLoops({ openLoopTotal }: MemoryPack) {
  return {
    open_loops_total: openLoopTotal,
    ...(openLoopTotal > 0 ? { open_loops_note: 'vault_list_open_loops names them, and so does a recall with only the project.' } : {}),
  };
}

/** Tells a reader of the short list whether it is the whole list. */
function describeRankedLoops(shown: number, { openLoopTotal: total, snoozedLoops, quietLoops }: MemoryPack): string {
  return [
    shown < total
      ? `The ${shown} most urgent of ${total} open loops. Use vault_list_open_loops for all of them.`
      : total === 0 ? 'No open loops.' : `All open loops (${total}).`,
    snoozedLoops > 0 && `${snoozedLoops} more snoozed: vault_list_open_loops with include_snoozed shows them.`,
    quietLoops > 0 && `${quietLoops} more untouched for ${LOOP_QUIET_DAYS} days: vault_list_open_loops with include_quiet shows them.`,
  ].filter(Boolean).join(' ');
}

/** For a saved memory that looks like the end of open loops. Nothing when there are none. */
export function possiblyClosed({ mayClose }: SaveMemoryResult): object {
  if (mayClose.length === 0) return {};
  return {
    may_close: mayClose.map(nameMemory),
    may_close_note: 'This memory links to these open loops. If it finishes one, and the user agrees, '
      + 'close it with vault_resolve_loop. If not, do nothing.',
  };
}
