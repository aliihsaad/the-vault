// ============================================================================
// Vault — Stored Lists
// Lists are stored as JSON. One that can't be read must not take the memory
// down with it, nor a search that comes across it.
// ============================================================================

/** The texts in a stored list. Empty when it can't be read. */
export function parseList(raw: string | null): string[] {
  try {
    return cleanStrings(JSON.parse(raw || '[]'));
  } catch {
    return [];
  }
}

/** Next steps are stored as a JSON list. Very old rows hold plain text. */
export function parseNextSteps(raw: string | null): string[] {
  const value = raw?.trim();
  if (!value) return [];

  try {
    const parsed = JSON.parse(value) as unknown;
    return typeof parsed === 'string' ? cleanStrings([parsed]) : cleanStrings(parsed);
  } catch {
    return [value];
  }
}

export function cleanStrings(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean);
}
