// No trailing \b: generated UIDs can end in "-", which \b would cut off.
const MEMORY_UID_PATTERN = /\bvm_[A-Za-z0-9_-]+/g;
const GENERATED_UID_LENGTH = 'vm_'.length + 16;

/**
 * Find the memory UIDs mentioned in the given text. A match longer than a
 * generated UID is returned as written and cut to that length, because text may
 * run on after a UID ("vm_...-based") and a few early UIDs really are longer.
 */
export function extractMemoryUidTokens(...values: Array<string | string[] | null | undefined>): string[] {
  const tokens: string[] = [];
  const seen = new Set<string>();

  for (const value of values) {
    const parts = Array.isArray(value) ? value : [value];
    for (const part of parts) {
      if (!part) continue;
      const matches = part.match(MEMORY_UID_PATTERN) || [];
      for (const match of matches.flatMap((uid) => [uid, uid.slice(0, GENERATED_UID_LENGTH)])) {
        const key = match.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        tokens.push(match);
      }
    }
  }

  return tokens;
}
