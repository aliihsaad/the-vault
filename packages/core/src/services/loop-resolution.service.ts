// ============================================================================
// Vault — Loop Resolution
// Closes an open loop: status, outcome and an optional note at the end of the
// full text, in one change with its own kind of log entry, so that the log
// tells how many loops get closed. The mark stays, so opening the memory again
// brings the loop back.
// ============================================================================

import type { OutcomeValue } from '../rules/controlled-values.js';
import { ResolveLoopBatchInputSchema, ResolveLoopInputSchema } from '../rules/validation.js';
import { now } from '../utils/datetime.js';
import { mapMemoryRow, type MemoryRow } from './memory-record.js';
import { changeMemory, readMemoryRow, VAULT_ITSELF, writeMemory } from './memory-write.service.js';
import { isOpenLoop } from './open-loop-reader.service.js';
import type {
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

  return writeMemory(db, itemUid, (row) => {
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

    if (!row) {
      failed.push({
        itemUid: item.itemUid,
        reason: 'not_found',
        message: 'Memory item not found.',
      });
      continue;
    }

    const isRepeat = isResolvedLikeThis(row, item.outcome, item.resolutionNote?.trim());
    if (!isRepeat && !isOpenLoop(mapMemoryRow(row))) {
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
function isResolvedLikeThis(row: MemoryRow, outcome: OutcomeValue, note: string | undefined): boolean {
  return row.status === 'resolved' && row.outcome === outcome && (!note || hasResolutionNote(row.content, note, outcome));
}

function hasResolutionNote(content: string | null, note: string, outcome: OutcomeValue): boolean {
  // Text, outcome, note, outcome, note, and so on.
  const [, ...notes] = (content ?? '').split(RESOLUTION_HEADER);
  return notes.some((part, index) => index % 2 === 0 && part === outcome && notes[index + 1]!.trim() === note);
}

/** RESOLUTION_HEADER reads this again. */
export function resolutionBlock(outcome: OutcomeValue, timestamp: string, note: string): string {
  return `## Resolution (${outcome}) — ${timestamp}\n\n${note}`;
}

function appendResolutionNote(
  current: string | null,
  note: string,
  outcome: OutcomeValue,
  timestamp: string,
): string {
  const block = resolutionBlock(outcome, timestamp, note);
  if (!current || current.trim().length === 0) return block;
  return `${current.trimEnd()}\n\n${block}`;
}
