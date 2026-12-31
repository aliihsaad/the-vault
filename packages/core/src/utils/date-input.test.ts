import { describe, expect, it } from 'vitest';
import { endOfInput, futureMoment, InvalidDateError, startOfInput } from './date-input.js';

describe('date filters', () => {
  it('reads a plain date as that whole day in local time', () => {
    expect(startOfInput('2026-12-31', 'created_from')).toBe(new Date(2026, 11, 31, 0, 0, 0, 0).toISOString());
    expect(endOfInput('2026-12-31', 'created_to')).toBe(new Date(2026, 11, 31, 23, 59, 59, 999).toISOString());
  });

  it('reads a timestamp as that moment, in UTC', () => {
    expect(startOfInput('2026-12-31T10:00:00+02:00', 'created_from')).toBe('2026-12-31T08:00:00.000Z');
    expect(endOfInput('2026-12-31T08:00:00Z', 'created_to')).toBe('2026-12-31T08:00:00.000Z');
  });

  it('reads a timestamp without a zone as local time', () => {
    expect(startOfInput('2026-12-31T10:00', 'created_from')).toBe(new Date(2026, 11, 31, 10, 0).toISOString());
  });

  it.each(['yesterday', '', '2026-02-31', '2026-13-01', '31/12/2026', '2026-12-31T25:00:00Z', '2026-02-31T10:00:00Z', '1767139200000'])(
    'refuses %j and says what it takes',
    (value) => {
      expect(() => startOfInput(value, 'created_from')).toThrow(InvalidDateError);
      expect(() => startOfInput(value, 'created_from')).toThrow(/created_from.*YYYY-MM-DD/s);
    },
  );
});

describe('futureMoment', () => {
  const at = new Date('2026-12-31T12:00:00Z');

  it('takes a later date or time and stores it in UTC', () => {
    expect(futureMoment('2027-01-07', 'snoozed_until', at)).toBe(new Date(2027, 0, 7).toISOString());
    expect(futureMoment('2027-01-01T10:00:00+14:00', 'snoozed_until', at)).toBe('2026-12-31T20:00:00.000Z');
  });

  it('refuses a moment that has passed, whatever the zone makes it look like', () => {
    expect(() => futureMoment('2026-12-30', 'snoozed_until', at)).toThrow(/snoozed_until.*future/s);
    expect(() => futureMoment('2027-01-01T01:00:00+14:00', 'snoozed_until', at)).toThrow(/future/);
    expect(() => futureMoment('next week', 'snoozed_until', at)).toThrow(InvalidDateError);
  });
});
