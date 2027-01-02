// ============================================================================
// Vault — Memories in Replies
// Every token of a reply costs the agent something, so a list has enough to
// choose from, and only an answer comes in full. What is ordinary is left out.
// Nothing is shortened silently: the text itself says how much is missing.
// ============================================================================

import type { MemoryItem, MemoryReference, RecallMatch } from '@the-vault/core';

const SUMMARY_IN_LIST = 240;
/** Nearly every summary is shorter. */
const SUMMARY_IN_ANSWER = 1_500;
const EXCERPT = 240;
const STEP = 200;
const STEPS = 3;
const FILES = 10;

/** What both tool descriptions of a list say about it. */
export const LEFT_OUT = 'status, priority, promoted and project are only there when they are not active, normal, false and the project you asked for. '
  + 'A shortened text says how much is missing: vault_get_memory_detail has all of it.';

export function nameMemory({ itemUid, title, createdAt }: MemoryReference) {
  return { item_uid: itemUid, title, created_at: createdAt };
}

/** The project, unless it is the one that was asked for, in whatever case. */
export function otherProject(project: string, asked?: string) {
  return project.toLowerCase() === asked?.trim().toLowerCase() ? {} : { project };
}

/** One line: which memory it is. */
export function memoryLine(item: MemoryItem, askedProject?: string) {
  return {
    item_uid: item.itemUid,
    title: item.title,
    memory_type: item.memoryType,
    created_at: item.createdAt,
    ...otherProject(item.project, askedProject),
    ...(item.status === 'active' ? {} : { status: item.status }),
    ...(item.priority === 'normal' ? {} : { priority: item.priority }),
    ...(item.promoted ? { promoted: true } : {}),
  };
}

/** For a list: enough to see whether it is worth opening. */
export function briefMemory(item: MemoryItem, askedProject?: string) {
  return {
    ...memoryLine(item, askedProject),
    ...(item.subject === item.title ? {} : { subject: item.subject }),
    summary: shorten(item.summary, SUMMARY_IN_LIST),
  };
}

/** An answer: what it says, the part of its full text that has the rest of the question, and where to look next. */
export function fullAnswer({ item, score, matchedWords, passage, replaces }: RecallMatch, askedProject?: string) {
  return {
    ...memoryLine(item, askedProject),
    score,
    ...(matchedWords.length > 0 ? { matched_words: matchedWords } : {}),
    summary: shorten(item.summary, SUMMARY_IN_ANSWER),
    ...(passage ? { passage } : {}),
    ...(item.content ? { full_text_chars: item.content.length } : {}),
    ...(item.nextSteps.length > 0 ? { next_steps: briefSteps(item.nextSteps) } : {}),
    ...(item.relatedFiles.length > 0 ? { related_files: firstOf(item.relatedFiles, FILES, 'files') } : {}),
    ...(replaces.length > 0 ? { replaces: replaces.map(nameMemory) } : {}),
  };
}

/** A result that may not answer the question. It has no summary, because that would look like an answer. */
export function possibleAnswer(result: RecallMatch, askedProject?: string) {
  const { item, matchedWords, passage } = result;
  return {
    ...otherResult(result, askedProject),
    ...(matchedWords.length > 0 ? { matched_words: matchedWords } : {}),
    // A passage is short already, and what was asked for can be at its end.
    excerpt: passage ?? shorten(item.summary, EXCERPT),
  };
}

export function otherResult({ item, score, reasons }: RecallMatch, askedProject?: string) {
  const related = reasons.find((reason) => reason.startsWith('related to '));
  return { ...memoryLine(item, askedProject), score, ...(related ? { reason: related } : {}) };
}

/** The first few steps. The list says how many more there are. */
export function briefSteps(steps: string[]): string[] {
  return firstOf(steps.map((step) => shorten(step, STEP)), STEPS, 'steps');
}

/** The beginning of a text, up to a whole word, and how much is missing. The text itself when it is short. */
export function shorten(text: string, longest: number): string {
  if (text.length <= longest) return text;
  const lastSpace = text.slice(0, longest + 1).search(/\s\S*$/);
  // Without a space it could end in the middle of an emoji.
  const shown = text.slice(0, lastSpace > 0 ? lastSpace : longest).replace(/[\uD800-\uDBFF]$/, '');
  return `${shown} … [${text.length - shown.length} more characters]`;
}

function firstOf(texts: string[], most: number, what: string): string[] {
  const more = texts.length - most;
  return more > 0 ? [...texts.slice(0, most), `… [${more} more ${what}]`] : texts;
}
