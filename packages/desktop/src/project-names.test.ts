import { describe, expect, it } from 'vitest';
import { formatProjectNames, parseProjectNames } from './project-names.js';

describe('project name list', () => {
  it('keeps names with commas whole when the list is saved again', () => {
    const names = ['Finance, Inc', 'Client Work'];
    expect(parseProjectNames(formatProjectNames(names))).toEqual(names);
  });

  it('reads one name per line and ignores blank lines and spaces around names', () => {
    expect(parseProjectNames('  Client Work \r\n\n Finance, Inc\n')).toEqual(['Client Work', 'Finance, Inc']);
    expect(parseProjectNames('')).toEqual([]);
  });

  it('shows nothing for a setting that is not a list', () => {
    expect(formatProjectNames(undefined)).toBe('');
  });
});
