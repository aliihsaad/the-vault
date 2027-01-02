// ============================================================================
// Vault — Recall Replies
// How the tools describe what a recall found: the answers in full when there are
// clear ones, and otherwise only what might be one, so that nobody is misled.
// ============================================================================

import { describeActiveGate } from '@the-vault/core';
import type { ActiveGate, MemoryPack, RecallMatch, SaveMemoryResult } from '@the-vault/core';
import { countedLoops, rankedLoops, unknownProject } from './loop-replies.js';
import { briefMemory, fullAnswer, memoryLine, nameMemory, otherResult, possibleAnswer } from './memory-rows.js';

/** Results with an excerpt to judge them by. In the question set the answer is nearly always among them. */
const WITH_EXCERPT = 3;
/** When nothing clearly answers the question, a result after those needs this score. Most have one common word. */
const WORTH_A_LINE = 20;

/** The description of the field in both recall tools. */
export const OTHER_WORDS = '3 to 6 other words for the same thing, as a memory might say it. '
  + 'For "why do people get logged out": session, expired, token';

/**
 * A recall, in as few words as it takes. Only a clear answer comes in full, the next results
 * have an excerpt, and the others are one line each. Without a question it is the start of a
 * session: the memories and the open loops that matter most, in short.
 */
export function describeRecall(pack: MemoryPack, askedProject?: string) {
  const { match, matchNote, topMatches, crossProject = [], totalCandidates } = pack;
  const scope = { ...(match ? { match } : {}), ...(matchNote ? { match_note: matchNote } : {}), ...unknownProject(pack) };
  if (match === undefined) {
    return {
      ...scope,
      total_candidates: totalCandidates,
      top_matches: topMatches.map(({ item, replaces }) => ({
        ...briefMemory(item, askedProject),
        ...(replaces.length > 0 ? { replaces: replaces.map(nameMemory) } : {}),
      })),
      ...(pack.proactive.length > 0 ? { proactive: pack.proactive.map((item) => memoryLine(item, askedProject)) } : {}),
      ...rankedLoops(pack, askedProject),
    };
  }

  const describe = (result: RecallMatch, index: number) => {
    const isNamed = result.isClear && result.matchedWords.length === 0;
    if (isNamed || (index === 0 && result.isClear)) return fullAnswer(result, askedProject);
    return index < WITH_EXCERPT ? possibleAnswer(result, askedProject) : otherResult(result, askedProject);
  };
  const shown = match === 'strong' ? topMatches : topMatches.filter(({ score }, index) => index < WITH_EXCERPT || score >= WORTH_A_LINE);
  return {
    ...scope,
    total_candidates: totalCandidates,
    top_matches: shown.map(describe),
    ...(shown.length < topMatches.length ? { left_out: topMatches.length - shown.length } : {}),
    ...(crossProject.length > 0 ? {
      // Next to an answer from the project itself, these are only a hint.
      cross_project_matches: crossProject.map((result, index) => (match === 'strong'
        ? otherResult(result, askedProject)
        : describe(result, index))),
    } : {}),
    ...countedLoops(pack),
  };
}

/** For a project whose gate is on. It comes first, because it says what to do before anything else. */
export function gateNote({ activeGate }: { activeGate?: ActiveGate }) {
  return activeGate ? { gate_note: describeActiveGate(activeGate) } : {};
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
