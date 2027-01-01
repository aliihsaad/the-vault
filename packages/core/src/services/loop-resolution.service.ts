// ============================================================================
// Vault — Loop Resolution
// Closes open loops that are memories: status, outcome and an optional note at
// the end of the full text, in one change with its own kind of log entry, so
// that the log tells how many loops get closed.
// ============================================================================

import type { LoopOutcome } from '../rules/controlled-values.js';
import { ResolveLoopBatchInputSchema, ResolveLoopInputSchema } from '../rules/validation.js';
import { now } from '../utils/datetime.js';
import { isDedicatedLoop, refuseClosingWithoutEvidence } from './dedicated-loop-closure.service.js';
import { mapMemoryRow, type MemoryRow } from './memory-record.js';
import { changeMemory, readMemoryRow, VAULT_ITSELF, writeMemory } from './memory-write.service.js';
import { isOpenLoopServiceError } from './open-loop-errors.js';
import { openLoopReasonForRow } from './open-loop-reader.service.js';
import type {
  DedicatedLoopClosure,
  MemoryItem,
  ResolveLoopBatchInput,
  ResolveLoopBatchResult,
  ResolveLoopInput,
  WrittenMemory,
} from '../types/index.js';
import type { VaultDB } from '../database/connection.js';

const RESOLUTION_HEADER = /^## Resolution \((\w+)\) — .+$/m;

export function resolveLoop(
  db: VaultDB,
  logsPath: string,
  input: ResolveLoopInput,
  by: string = VAULT_ITSELF,
): WrittenMemory | null {
  const { itemUid, outcome, resolutionNote } = ResolveLoopInputSchema.parse(input);
  const note = resolutionNote?.trim();

  const resolved = writeMemory(db, itemUid, (row) => {
    if (isResolvedLikeThis(row, outcome, note)) return mapMemoryRow(row);

    const timestamp = now();
    return changeMemory(db, logsPath, row, {
      values: {
        status: 'resolved',
        outcome,
        content: note ? appendResolutionNote(row.content, note, outcome, timestamp) : row.content,
        snoozedUntil: null,
        updatedAt: timestamp,
      },
      by,
      log: {
        actionType: 'resolve_loop',
        message: `Resolved loop (${outcome}): ${row.title}`,
        metadata: { outcome, hasNote: Boolean(note) },
      },
    });
  });

  if (!resolved && isDedicatedLoop(db, itemUid)) refuseClosingWithoutEvidence(db, itemUid, outcome);
  return resolved;
}

export function resolveLoopBatch(
  db: VaultDB,
  logsPath: string,
  input: ResolveLoopBatchInput,
  by: string = VAULT_ITSELF,
): ResolveLoopBatchResult & { resolvedItems: MemoryItem[] } {
  const validated = ResolveLoopBatchInputSchema.parse(input);
  const seen = new Set<string>();
  const resolved: string[] = [];
  const resolvedItems: MemoryItem[] = [];
  const failed: ResolveLoopBatchResult['failed'] = [];

  for (const item of validated.items) {
    if (seen.has(item.itemUid)) {
      failed.push({
        itemUid: item.itemUid,
        reason: 'duplicate_item_uid',
        message: 'Duplicate item_uid in batch request.',
      });
      continue;
    }
    seen.add(item.itemUid);

    const row = readMemoryRow(db, item.itemUid);

    if (!row && !isDedicatedLoop(db, item.itemUid)) {
      failed.push({
        itemUid: item.itemUid,
        reason: 'not_found',
        message: 'Memory item not found.',
      });
      continue;
    }

    const isRepeat = row && isResolvedLikeThis(row, item.outcome, item.resolutionNote?.trim());
    if (row && !isRepeat && !openLoopReasonForRow(db, row)) {
      failed.push({
        itemUid: item.itemUid,
        reason: 'not_open_loop',
        message: 'This memory is not an open loop. Nothing was changed.',
      });
      continue;
    }

    try {
      const updated = resolveLoop(db, logsPath, {
        itemUid: item.itemUid,
        outcome: item.outcome,
        resolutionNote: item.resolutionNote,
      }, by);

      if (!updated) {
        failed.push({
          itemUid: item.itemUid,
          reason: 'internal_error',
          message: 'Memory item could not be resolved after preflight.',
        });
        continue;
      }

      resolved.push(item.itemUid);
      resolvedItems.push(updated);
    } catch (error) {
      if (isOpenLoopServiceError(error)) {
        const closure = error.details['closure'] as DedicatedLoopClosure | undefined;
        failed.push({
          itemUid: item.itemUid,
          reason: closure ? 'dedicated_loop' : 'not_open_loop',
          message: error.message,
          ...(closure ? { closure } : {}),
        });
        continue;
      }
      failed.push({
        itemUid: item.itemUid,
        reason: 'internal_error',
        message: error instanceof Error ? error.message : 'Unexpected error while resolving loop.',
      });
    }
  }

  return {
    requested: validated.items.length,
    resolved,
    failed,
    generatedAt: now(),
    resolvedItems,
  };
}

/** The same call came twice: the agent couldn't tell whether the first one arrived. */
function isResolvedLikeThis(row: MemoryRow, outcome: LoopOutcome, note: string | undefined): boolean {
  return row.status === 'resolved' && row.outcome === outcome && (!note || hasResolutionNote(row.content, note, outcome));
}

function hasResolutionNote(content: string | null, note: string, outcome: LoopOutcome): boolean {
  // Text, outcome, note, outcome, note, and so on.
  const [, ...notes] = (content ?? '').split(RESOLUTION_HEADER);
  return notes.some((part, index) => index % 2 === 0 && part === outcome && notes[index + 1]!.trim() === note);
}

function appendResolutionNote(
  current: string | null,
  note: string,
  outcome: LoopOutcome,
  timestamp: string,
): string {
  // RESOLUTION_HEADER reads this again.
  const header = `## Resolution (${outcome}) — ${timestamp}`;
  const block = `${header}\n\n${note}`;
  if (!current || current.trim().length === 0) return block;
  return `${current.trimEnd()}\n\n${block}`;
}
