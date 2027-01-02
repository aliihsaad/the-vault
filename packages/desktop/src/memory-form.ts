import type { MemoryUpdates } from '@the-vault/core';

/** The form for changing a memory: every field the way it is typed. */
export interface MemoryDraft {
  title: string;
  subject: string;
  summary: string;
  content: string;
  status: VaultStatusValue;
  priority: VaultPriorityValue;
  routineType: string;
  tagsText: string;
  keywordsText: string;
  nextStepsText: string;
  openLoop: boolean;
  relatedItemIdsText: string;
  relatedFilesText: string;
}

/** What the form shows of a memory. */
type EditableMemory = Pick<VaultMemory, keyof ReturnType<typeof readDraft>>;

export function buildDraft(memory: EditableMemory): MemoryDraft {
  return {
    title: memory.title,
    subject: memory.subject,
    summary: memory.summary,
    content: memory.content || '',
    status: memory.status,
    priority: memory.priority,
    routineType: memory.routineType || '',
    tagsText: memory.tags.join(', '),
    keywordsText: memory.keywords.join(', '),
    nextStepsText: memory.nextSteps.join('\n'),
    openLoop: memory.openLoop,
    relatedItemIdsText: memory.relatedItemIds.join('\n'),
    relatedFilesText: memory.relatedFiles.join('\n'),
  };
}

/**
 * What the user changed since `before` was loaded into the form. An agent may
 * have changed the memory meanwhile, so nothing else may be sent: the form
 * would put the old text back.
 */
export function changedFields(before: EditableMemory, draft: MemoryDraft): MemoryUpdates {
  // Read back the same way, so that only typing counts as a change.
  const loaded = readDraft(buildDraft(before));
  const entered = readDraft(draft);
  return Object.fromEntries(Object.entries(entered)
    .filter(([field, value]) => JSON.stringify(value) !== JSON.stringify(loaded[field as keyof typeof loaded])));
}

function readDraft(draft: MemoryDraft) {
  return {
    title: draft.title.trim(),
    subject: draft.subject.trim(),
    summary: draft.summary.trim(),
    content: draft.content.trim() || null,
    status: draft.status,
    priority: draft.priority,
    routineType: draft.routineType.trim() || null,
    tags: parseTagLikeList(draft.tagsText),
    keywords: parseTagLikeList(draft.keywordsText),
    nextSteps: parseLineList(draft.nextStepsText),
    openLoop: draft.openLoop,
    relatedItemIds: parseFlexibleList(draft.relatedItemIdsText),
    relatedFiles: parseFlexibleList(draft.relatedFilesText),
  };
}

export function parseTagLikeList(value: string): string[] {
  return splitList(value, ',');
}

export function parseLineList(value: string): string[] {
  return splitList(value, /\r?\n/);
}

export function parseFlexibleList(value: string): string[] {
  return splitList(value, /[\r\n,]+/);
}

function splitList(value: string, separator: string | RegExp): string[] {
  return value.split(separator).map((entry) => entry.trim()).filter(Boolean);
}
