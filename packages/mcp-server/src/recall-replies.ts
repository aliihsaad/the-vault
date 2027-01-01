// ============================================================================
// Vault — Recall Replies
// How the tools describe what a recall found: how well it fits, and which older
// memories a result stands for.
// ============================================================================

import { describeActiveGate } from '@the-vault/core';
import type {
  ActiveGate,
  MemoryItem,
  MemoryPack,
  MemoryReference,
  RecallMatch,
  SaveMemoryResult,
} from '@the-vault/core';

/** The description of the field in both recall tools. */
export const OTHER_WORDS = '3 to 6 other words for the same thing, as a memory might say it. '
  + 'For "why do people get logged out": session, expired, token';

export function nameMemory({ itemUid, title, createdAt }: MemoryReference) {
  return { item_uid: itemUid, title, created_at: createdAt };
}

/** What a result says about itself, next to the memory. */
export function describeMatch({ score, reasons, matchedWords, replaces }: RecallMatch) {
  return {
    score,
    reasons,
    ...(matchedWords.length > 0 ? { matched_words: matchedWords } : {}),
    ...(replaces.length > 0 ? { replaces: replaces.map(nameMemory) } : {}),
  };
}

/** How well the best result fits. Nothing without a question. */
export function matchStrength({ match, matchNote }: MemoryPack) {
  return { ...(match ? { match } : {}), ...(matchNote ? { match_note: matchNote } : {}) };
}

/** For a project whose gate is on. It comes first, because it says what to do before anything else. */
export function gateNote({ activeGate }: { activeGate?: ActiveGate }) {
  return activeGate ? { gate_note: describeActiveGate(activeGate) } : {};
}

/** The results by kind. Only their IDs: the memories themselves are in top_matches. */
export function groupByKind({ related, summaries, decisions, plans, other }: MemoryPack) {
  return {
    related: related.map(toUid),
    summaries: summaries.map(toUid),
    decisions: decisions.map(toUid),
    plans: plans.map(toUid),
    other: other.map(toUid),
  };
}

/** For a saved memory that looks like a newer version of others. Nothing when there are none. */
export function possiblyReplaced({ mayReplace }: SaveMemoryResult): object {
  if (mayReplace.length === 0) return {};
  return {
    may_replace: mayReplace.map(nameMemory),
    may_replace_note: 'These older memories say nearly the same or are about the same thing. If this one takes the place of any of them, '
      + 'call vault_update_memory for this one, with their IDs in supersedes. Recall then shows this one instead. If not, do nothing.',
  };
}

function toUid({ itemUid }: MemoryItem): string {
  return itemUid;
}
