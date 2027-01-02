// ============================================================================
// Vault — Memory Update
// Editing, archiving and the steps towards deletion.
// ============================================================================

import { isClosedStatus } from '../rules/controlled-values.js';
import { futureMoment } from '../utils/date-input.js';
import { now } from '../utils/datetime.js';
import { refuseNextStepsInBrain } from './brain-guard.js';
import { normalizeOrderedValues, normalizeRelatedFiles, normalizeTagLikeValues } from './file.service.js';
import { logActivity } from './log.service.js';
import { refuseClosedLoop, refuseEmptyLoop } from './loop-mark.js';
import { getMemoryVersion, listMemoryVersions } from './memory-history.service.js';
import { mapMemoryRow, type MemoryRow } from './memory-record.js';
import { setSupersedes } from './memory-replacement.service.js';
import { changeMemory, VAULT_ITSELF, writeMemory } from './memory-write.service.js';
import { parseNextSteps } from '../utils/stored-list.js';
import { resolvePromotion } from './promotion.service.js';
import { getProject } from './project.service.js';
import type { MemoryItem, MemoryText, MemoryUpdates, RestoredMemory, WrittenMemory } from '../types/index.js';
import type { VaultDB } from '../database/connection.js';

type Values = Parameters<typeof changeMemory>[3]['values'];

/** `updates` can be worked out from the record as it is when the change is made. */
export function updateMemory(
  db: VaultDB,
  logsPath: string,
  itemUid: string,
  updates: MemoryUpdates | ((row: MemoryRow) => MemoryUpdates),
  by: string = VAULT_ITSELF,
): WrittenMemory | null {
  return writeMemory(db, itemUid, (row) => {
    const wanted = typeof updates === 'function' ? updates(row) : updates;
    const values = toValues(db, row, wanted);
    const { supersedes } = wanted;
    if (supersedes !== undefined) setSupersedes(db, itemUid, supersedes);
    const updated = changeMemory(db, logsPath, row, {
      values,
      by,
      log: {
        actionType: 'update',
        message: `Updated: ${[...Object.keys(values), ...(supersedes ? ['supersedes'] : [])].join(', ')}`,
        metadata: supersedes && { supersedes },
      },
    });
    if (row.promoted && !updated.promoted) {
      logActivity(db, logsPath, {
        sourceClient: by,
        actionType: 'demote',
        targetItemId: itemUid,
        project: row.project,
        status: 'success',
        message: `Demoted: ${row.title}`,
      });
    }
    return updated;
  });
}

function toValues(db: VaultDB, row: MemoryRow, updates: MemoryUpdates): Values {
  const promotion = resolvePromotion(row, updates);
  const reopens = promotion.status !== undefined && !isClosedStatus(promotion.status);
  if (updates.nextSteps !== undefined || reopens) {
    const nextSteps = updates.nextSteps ? normalizeOrderedValues(updates.nextSteps) : parseNextSteps(row.nextStepsJson);
    refuseNextStepsInBrain(getProject(db, row.project), nextSteps);
  }
  refuseWrongLoop(row, updates, promotion.status);

  const values: Values = { updatedAt: now() };
  if (updates.title !== undefined) values.title = updates.title.trim();
  if (updates.subject !== undefined) values.subject = updates.subject.trim();
  if (updates.summary !== undefined) values.summary = updates.summary.trim();
  if (updates.content !== undefined) values.content = updates.content?.trim() || null;
  Object.assign(values, promotion);
  if (updates.priority !== undefined) values.priority = updates.priority;
  if (updates.routineType !== undefined) values.routineType = updates.routineType?.trim() || null;
  if (updates.keywords !== undefined) values.keywordsJson = JSON.stringify(normalizeTagLikeValues(updates.keywords));
  if (updates.tags !== undefined) values.tagsJson = JSON.stringify(normalizeTagLikeValues(updates.tags));
  if (updates.nextSteps !== undefined) values.nextStepsJson = JSON.stringify(normalizeOrderedValues(updates.nextSteps));
  if (updates.openLoop !== undefined) values.openLoop = updates.openLoop;
  if (updates.relatedItemIds !== undefined) {
    values.relatedItemIdsJson = JSON.stringify(normalizeOrderedValues(updates.relatedItemIds));
  }
  if (updates.relatedFiles !== undefined) {
    values.relatedFilesJson = JSON.stringify(normalizeRelatedFiles(updates.relatedFiles));
  }
  if (updates.snoozedUntil !== undefined) {
    values.snoozedUntil = updates.snoozedUntil === null ? null : futureMoment(updates.snoozedUntil, 'snoozedUntil');
  }
  if (updates.outcome !== undefined) values.outcome = updates.outcome ?? null;
  return values;
}

/** Only for changes to what makes a loop. A memory that is wrong already can still be edited. */
function refuseWrongLoop(row: MemoryRow, updates: MemoryUpdates, newStatus: MemoryItem['status'] | undefined): void {
  if (updates.openLoop === undefined && updates.nextSteps === undefined && newStatus === undefined) return;
  const item = mapMemoryRow(row);
  const status = newStatus ?? item.status;
  if (updates.openLoop && !item.openLoop) refuseClosedLoop({ status });
  refuseEmptyLoop({
    openLoop: updates.openLoop ?? item.openLoop,
    status,
    nextSteps: updates.nextSteps ? normalizeOrderedValues(updates.nextSteps) : item.nextSteps,
  });
}

/**
 * Give a memory the text of one of its older versions. This is a normal edit:
 * it obeys the same rules, leaves the status alone, and can be undone.
 */
export function restoreMemoryVersion(
  db: VaultDB,
  logsPath: string,
  itemUid: string,
  versionId: number,
  by: string = VAULT_ITSELF,
): RestoredMemory | null {
  let restored: Array<keyof MemoryText> = [];
  const written = writeMemory(db, itemUid, (row) => {
    const item = mapMemoryRow(row);
    const version = getMemoryVersion(db, itemUid, versionId);
    if (!version) throw new Error(describeMissingVersion(db, item.title, itemUid, versionId));

    const fields = Object.keys(version.text) as Array<keyof MemoryText>;
    restored = fields.filter((field) => JSON.stringify(version.text[field]) !== JSON.stringify(item[field]));
    if (restored.length === 0) return item;

    return changeMemory(db, logsPath, row, {
      values: toValues(db, row, Object.fromEntries(restored.map((field) => [field, version.text[field]]))),
      by,
      log: {
        actionType: 'update',
        message: `Put back the version that was replaced on ${version.replacedAt}: ${version.text.title}`,
        metadata: { versionId, restored },
      },
    });
  });
  return written && { ...written, restored };
}

function describeMissingVersion(db: VaultDB, title: string, itemUid: string, versionId: number): string {
  const ids = listMemoryVersions(db, itemUid).map((version) => version.versionId);
  if (ids.length === 0) return `"${title}" has no version ${versionId}. Its text has never been changed.`;
  return `"${title}" has no version ${versionId}. The newest it has: ${ids.slice(0, 10).join(', ')}.`;
}

export function archiveMemory(
  db: VaultDB,
  logsPath: string,
  itemUid: string,
  by: string = VAULT_ITSELF,
): WrittenMemory | null {
  return writeMemory(db, itemUid, (row) => changeMemory(db, logsPath, row, {
    values: { status: 'archived', updatedAt: now() },
    by,
    log: { actionType: 'archive', message: `Archived: ${row.title}` },
  }));
}

// ---------------------------------------------------------------------------
// Lifecycle transitions: active → stale → archived → pending_delete → deleted
// ---------------------------------------------------------------------------

/**
 * Flag a memory as 'stale' — soft warning that it has been idle and lightly
 * used. Stays recallable (de-prioritized) so the user has a chance to reach
 * back for it. Promoted items are never marked stale.
 */
export function markMemoryStale(db: VaultDB, logsPath: string, itemUid: string): WrittenMemory | null {
  return moveDownLifecycle(db, logsPath, itemUid, 'stale', 'Marked stale', VAULT_ITSELF);
}

/**
 * Flag an archived memory as 'pending_delete'. The agent never auto-deletes;
 * it just queues the candidate. Only the user can delete it for good, see
 * memory-deletion.service.ts.
 */
export function markMemoryPendingDelete(
  db: VaultDB,
  logsPath: string,
  itemUid: string,
  by: string = VAULT_ITSELF,
): WrittenMemory | null {
  return moveDownLifecycle(db, logsPath, itemUid, 'pending_delete', 'Pending delete', by);
}

function moveDownLifecycle(
  db: VaultDB,
  logsPath: string,
  itemUid: string,
  status: 'stale' | 'pending_delete',
  label: string,
  by: string,
): WrittenMemory | null {
  return writeMemory(db, itemUid, (row) => (row.promoted ? null : changeMemory(db, logsPath, row, {
    values: { status, updatedAt: now() },
    by,
    log: { actionType: 'update', message: `${label}: ${row.title}`, metadata: { lifecycleStage: status } },
  })));
}
