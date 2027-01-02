// ============================================================================
// Vault — Utility: Date Input
// Reads the dates people and agents type. Everything stored is UTC ISO 8601,
// so timestamps can be compared as text.
// ============================================================================

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const TIMESTAMP = /^(\d{4}-\d{2}-\d{2})[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i;

export class InvalidDateError extends Error {
  /** The problem on its own, for messages that name the field themselves. */
  readonly detail: string;

  constructor(readonly field: string, value: string, problem = 'is not a date Vault can read') {
    const detail = `"${value}" ${problem}. Use a date like YYYY-MM-DD, or a timestamp like 2026-12-31T18:00:00Z.`;
    super(`${field}: ${detail}`);
    this.name = 'InvalidDateError';
    this.detail = detail;
  }
}

/** The first moment of a filter: a plain date starts at local midnight. */
export function startOfInput(value: string, field: string): string {
  return (readDay(value, field) ?? readTimestamp(value, field)).toISOString();
}

/** The last moment of a filter: a plain date runs to the end of that local day. */
export function endOfInput(value: string, field: string): string {
  const day = readDay(value, field);
  if (!day) return readTimestamp(value, field).toISOString();
  day.setHours(23, 59, 59, 999);
  return day.toISOString();
}

/** A moment that has yet to come, such as the end of a snooze. */
export function futureMoment(value: string, field: string, at: Date = new Date()): string {
  const moment = startOfInput(value, field);
  if (Date.parse(moment) <= at.getTime()) {
    throw new InvalidDateError(field, value, 'is not in the future');
  }
  return moment;
}

function readDay(value: string, field: string): Date | null {
  const text = value.trim();
  if (!DATE_ONLY.test(text)) return null;
  assertRealDay(text, value, field);
  const [year, month, day] = text.split('-').map(Number) as [number, number, number];
  return new Date(year, month - 1, day);
}

function readTimestamp(value: string, field: string): Date {
  const text = value.trim();
  const match = TIMESTAMP.exec(text);
  if (!match) throw new InvalidDateError(field, value);
  assertRealDay(match[1]!, value, field);
  const moment = new Date(text.replace(' ', 'T'));
  if (Number.isNaN(moment.getTime())) throw new InvalidDateError(field, value);
  return moment;
}

/** JavaScript turns 31 February into 3 March. Vault says so instead. */
function assertRealDay(day: string, value: string, field: string): void {
  const parsed = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== day) {
    throw new InvalidDateError(field, value);
  }
}
