// ============================================================================
// Vault — Utility: Closest Match
// Finds what someone probably meant when a name matches nothing.
// ============================================================================

const MIN_SIMILARITY = 0.6;
const MIN_CONTAINED_LENGTH = 3;

/** The candidates closest to `input`, best first. Empty when none is close. */
export function closestMatches(
  input: string,
  candidates: readonly string[],
  limit = 3,
): string[] {
  const target = normalize(input);
  if (!target) return [];

  return candidates
    .map((candidate) => ({ candidate, score: similarity(target, normalize(candidate)) }))
    .filter(({ score }) => score >= MIN_SIMILARITY)
    .sort((left, right) => right.score - left.score)
    .slice(0, limit)
    .map(({ candidate }) => candidate);
}

/** Case and separators don't matter: `snoozedUntil` equals `snoozed_until`. */
function normalize(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

function similarity(left: string, right: string): number {
  if (left === right) return 1;
  const shorter = Math.min(left.length, right.length);
  const longer = Math.max(left.length, right.length);
  if (shorter === 0) return 0;

  const contained = shorter >= MIN_CONTAINED_LENGTH && (left.includes(right) || right.includes(left))
    ? 0.6 + 0.35 * (shorter / longer)
    : 0;
  return Math.max(contained, 1 - editDistance(left, right) / longer);
}

/** Levenshtein distance in which two swapped neighbours count as one mistake. */
function editDistance(left: string, right: string): number {
  const rows = Array.from({ length: left.length + 1 }, (_, i) => [i, ...new Array<number>(right.length).fill(0)]);
  for (let j = 0; j <= right.length; j += 1) rows[0]![j] = j;

  for (let i = 1; i <= left.length; i += 1) {
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      let distance = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      const swapped = i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1];
      if (swapped) distance = Math.min(distance, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = distance;
    }
  }

  return rows[left.length]![right.length]!;
}
