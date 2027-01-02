import { expect, it } from 'vitest';
import { nameReplacer, whatPuttingBackChanges } from './memory-history.js';

const text = {
  title: 'Login fix', subject: 'login', summary: 'Use cookies.', content: null,
  nextSteps: ['Ship it'], keywords: [], tags: ['auth'], relatedFiles: [],
};

it('shows only what putting a version back would change, as it would be then', () => {
  expect(whatPuttingBackChanges(text, { ...text })).toEqual([]);
  expect(whatPuttingBackChanges({ ...text, summary: 'Use tokens.', content: 'Long.', nextSteps: [], tags: [] }, text)).toEqual([
    { label: 'Summary', value: 'Use cookies.' },
    { label: 'Full text', value: '(none)' },
    { label: 'Next steps', value: 'Ship it' },
    { label: 'Tags', value: 'auth' },
  ]);
  expect(whatPuttingBackChanges(text, { ...text, nextSteps: ['A', 'B'], relatedFiles: ['a.ts', 'b.ts'] })).toEqual([
    { label: 'Next steps', value: 'A\nB' },
    { label: 'Related files', value: 'a.ts\nb.ts' },
  ]);
});

it('names who replaced a version', () => {
  expect(nameReplacer('user')).toBe('you');
  expect(nameReplacer('system')).toBe('Vault');
  expect(nameReplacer('codex')).toBe('codex');
  expect(nameReplacer(null)).toBe('an older version of Vault');
});
