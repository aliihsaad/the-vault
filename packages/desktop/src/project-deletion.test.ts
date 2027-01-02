import { expect, it } from 'vitest';
import { mergeTargets } from './project-deletion.js';

const projects = [
  { name: 'Shop', projectType: 'work_project' as const },
  { name: 'Blog', projectType: 'work_project' as const },
  { name: 'codex-brain', projectType: 'brain_context' as const },
  { name: 'Old', projectType: 'unclassified' as const },
  { name: 'Unknown' },
];

it('offers the other projects of the same kind, by name', () => {
  expect(mergeTargets(projects, { name: 'Shop', projectType: 'work_project' })).toEqual(['Blog']);
  expect(mergeTargets(projects, { name: 'Notes', projectType: 'work_project' })).toEqual(['Blog', 'Shop']);
  expect(mergeTargets(projects, { name: 'codex-brain', projectType: 'brain_context' })).toEqual([]);
});

it('offers both kinds for an old project without a type, but never another one like it', () => {
  expect(mergeTargets([...projects, { name: 'Older', projectType: 'unclassified' as const }], { name: 'Old', projectType: 'unclassified' }))
    .toEqual(['Blog', 'codex-brain', 'Shop']);
});
