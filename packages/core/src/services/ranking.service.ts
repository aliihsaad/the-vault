// ============================================================================
// Vault — Ranking Service
// What to show at the start of a session, when there is no question yet: what
// was promoted, decided and written lately. Questions go to the full-text
// search, see recall-answer.service.ts.
// ============================================================================

import { MEMORY_TYPE_PRIORITY, PRIORITY_BOOST } from '../rules/controlled-values.js';
import { isWithinDays } from '../utils/datetime.js';
import { lifetimeUses } from './memory-record.js';
import type { MemoryItem } from '../types/index.js';

const POINTS = {
  PROJECT: 50,
  PROMOTED: 42,
  PROMOTED_DECISION: 14,
  CANONICAL: 18,
  LAST_7_DAYS: 15,
  LAST_30_DAYS: 8,
  OFTEN_USED: 5,
};
const OFTEN = 5;
const REASONS_SHOWN = 4;

export interface RankedMemory {
  item: MemoryItem;
  score: number;
  /** What counted most, first. */
  reasons: string[];
}

/** The most useful memories first. `project` is the one the session is about. */
export function rankForSessionStart(items: MemoryItem[], project?: string): RankedMemory[] {
  return items.map((item) => scoreMemory(item, project)).sort((left, right) => right.score - left.score);
}

function scoreMemory(item: MemoryItem, project?: string): RankedMemory {
  const points: Array<[reason: string, points: number]> = [
    ['same project', item.project === project ? POINTS.PROJECT : 0],
    ['promoted memory', item.promoted ? POINTS.PROMOTED : 0],
    ['promoted decision', item.promoted && item.memoryType === 'decision' ? POINTS.PROMOTED_DECISION : 0],
    ['canonical memory', item.promoted && item.priority === 'canonical' ? POINTS.CANONICAL : 0],
    ['high-value memory type', MEMORY_TYPE_PRIORITY[item.memoryType] ?? 0],
    ['priority boost', PRIORITY_BOOST[item.priority] ?? 0],
    ...(isWithinDays(item.createdAt, 7)
      ? [['recent within 7 days', POINTS.LAST_7_DAYS] as [string, number]]
      : [['recent within 30 days', isWithinDays(item.createdAt, 30) ? POINTS.LAST_30_DAYS : 0] as [string, number]]),
    ['frequently accessed', lifetimeUses(item) > OFTEN ? POINTS.OFTEN_USED : 0],
  ];
  return {
    item,
    score: points.reduce((sum, [, value]) => sum + value, 0),
    reasons: points
      .filter(([, value]) => value > 0)
      .sort(([, left], [, right]) => right - left)
      .slice(0, REASONS_SHOWN)
      .map(([reason]) => reason),
  };
}
