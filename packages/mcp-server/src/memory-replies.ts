// ============================================================================
// Vault — Replies About a Changed Memory
// What the tools say after they wrote a memory, in the tools' field names.
// ============================================================================

import type { MemoryHistory, MemoryText, MemoryVersion, MemoryVersionSummary, SaveMemoryResult, Vault } from '@the-vault/core';
import { toolError } from './tool-errors.js';

/** For a change whose Markdown file has to wait. Nothing when the file is there. */
export function fileState({ filePending }: { filePending: boolean }): { file_pending?: true; file_note?: string } {
  if (!filePending) return {};
  return {
    file_pending: true,
    file_note: "This is saved. Only the memory's Markdown copy could not be written now. Vault writes it at its next start. Don't repeat the call.",
  };
}

/** For a memory that was there already. Nothing when it was new. */
export function repeatedSave({ alreadySaved, notApplied }: SaveMemoryResult): object {
  if (!alreadySaved) return {};
  if (notApplied.length === 0) return { already_saved: true };
  return {
    already_saved: true,
    not_applied: notApplied.map(toolName),
    not_applied_note: 'You sent these with other values than the memory has, and they were not changed. Use vault_update_memory if they should be.',
  };
}

export function briefHistory({ itemUid, title, versions }: MemoryHistory): object {
  return { item_uid: itemUid, title, older_versions: versions.length, versions: versions.map(briefVersion) };
}

export function fullVersion(itemUid: string, version: MemoryVersion): object {
  return { item_uid: itemUid, ...briefVersion(version), text: renameFields(version.text) };
}

export function memoryNotFound(vault: Vault, itemUid: string) {
  // Up to v0.7 some loops were not memories. Older memories can still name one.
  const movedTo = itemUid.startsWith('vl_') ? itemUid.replace('vl_', 'vm_') : null;
  return toolError(movedTo && vault.getMemoryDetail(movedTo, { countUse: false })
    ? `${itemUid} was a dedicated loop. It is a normal memory now: ${movedTo}`
    : `Memory item not found: ${itemUid}`);
}

function briefVersion({ versionId, replacedAt, replacedBy, changed }: MemoryVersionSummary): object {
  return { version_id: versionId, replaced_at: replacedAt, replaced_by: replacedBy, changed: changed.map(toolName) };
}

function renameFields(text: MemoryText): object {
  return Object.fromEntries(Object.entries(text).map(([field, value]) => [toolName(field), value]));
}

/** `nextSteps` is `next_steps` in the tools. */
export function toolName(field: string): string {
  return field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
}
