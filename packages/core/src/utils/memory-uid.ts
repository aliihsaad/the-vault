// No trailing \b: generated UIDs can end in "-", which \b would cut off.
export const MEMORY_UID_PATTERN = /\bvm_[A-Za-z0-9_-]+/g;
const GENERATED_UID_LENGTH = 'vm_'.length + 16;

type TextInput = string | string[] | null | undefined;

/**
 * Find the memory UIDs that the given text may mention. A match longer than a
 * generated UID is also returned without trailing dashes and cut to that
 * length, because text may run on after a UID ("vm_...-based") and a few early
 * UIDs really are longer.
 */
export function extractMemoryUidTokens(...values: TextInput[]): string[] {
  return [...new Set(findMentions(values).flatMap(readMention))];
}

/**
 * Pick the UID each mention stands for: the longest of those that exist,
 * because one UID can begin with another.
 */
export function pickMentionedUids(existingUids: string[], ...values: TextInput[]): string[] {
  const existing = new Map(existingUids.map((uid) => [uid.toLowerCase(), uid]));
  return [...new Set(findMentions(values).flatMap((mention) =>
    readMention(mention).flatMap((uid) => existing.get(uid.toLowerCase()) ?? []).slice(0, 1)))];
}

function findMentions(values: TextInput[]): string[] {
  return values.flat().flatMap((text) => text?.match(MEMORY_UID_PATTERN) ?? []);
}

/** The UIDs one match can stand for, longest first. */
function readMention(mention: string): string[] {
  return mention.length > GENERATED_UID_LENGTH
    ? [mention, mention.replace(/-+$/, ''), mention.slice(0, GENERATED_UID_LENGTH)]
    : [mention];
}
