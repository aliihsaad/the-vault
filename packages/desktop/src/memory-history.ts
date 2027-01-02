import type { MemoryText } from '@the-vault/core';

const LABELS: Record<keyof MemoryText, string> = {
  title: 'Title',
  subject: 'Subject',
  summary: 'Summary',
  content: 'Full text',
  nextSteps: 'Next steps',
  keywords: 'Keywords',
  tags: 'Tags',
  relatedFiles: 'Related files',
};

export function describeChange(fields: Array<keyof MemoryText>): string {
  return fields.map((field) => LABELS[field].toLowerCase()).join(', ');
}

/** What the memory would say after putting `version` back, where that differs from now. */
export function whatPuttingBackChanges(now: MemoryText, version: MemoryText): Array<{ label: string; value: string }> {
  return (Object.keys(LABELS) as Array<keyof MemoryText>)
    .filter((field) => JSON.stringify(now[field]) !== JSON.stringify(version[field]))
    .map((field) => ({ label: LABELS[field], value: asText(version[field]) }));
}

function asText(value: string | string[] | null): string {
  return (Array.isArray(value) ? value.join('\n') : value) || '(none)';
}

export function nameReplacer(replacedBy: string | null): string {
  if (replacedBy === null) return 'an older version of Vault';
  if (replacedBy === 'user') return 'you';
  return replacedBy === 'system' ? 'Vault' : replacedBy;
}
