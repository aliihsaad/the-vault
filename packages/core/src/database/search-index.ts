// ============================================================================
// Vault — Search Index
// The full-text index of all memories. Triggers keep it right, so that no code
// and no older Vault process can change a memory without it. The text itself
// stays in memory_items, so the index can be built again at any time.
// ============================================================================

import type Database from 'better-sqlite3';

/** `memory-search.service.ts` weighs these columns in this order. */
const SEARCHED_COLUMNS = [
  'title', 'subject', 'keywords_json', 'tags_json', 'summary', 'content', 'next_steps_json', 'related_files_json',
];

/** Several processes can start at once after an upgrade. The first one builds the index. */
export function createSearchIndex(raw: Database.Database): void {
  const exists = () => raw.prepare("SELECT 1 FROM sqlite_master WHERE name = 'memory_search'").get() !== undefined;
  if (exists()) return;

  const columns = SEARCHED_COLUMNS.join(', ');
  const valuesOf = (row: 'OLD' | 'NEW') => SEARCHED_COLUMNS.map((column) => `${row}.${column}`).join(', ');
  const add = `INSERT INTO memory_search (rowid, ${columns}) VALUES (NEW.id, ${valuesOf('NEW')});`;
  const remove = `INSERT INTO memory_search (memory_search, rowid, ${columns}) VALUES ('delete', OLD.id, ${valuesOf('OLD')});`;

  raw.transaction(() => {
    if (exists()) return;
    raw.exec(`
      CREATE VIRTUAL TABLE memory_search USING fts5(
        ${columns}, content='memory_items', content_rowid='id', tokenize='porter unicode61'
      );

      CREATE TRIGGER memory_items_index_new AFTER INSERT ON memory_items
      BEGIN ${add} END;

      CREATE TRIGGER memory_items_index_changed AFTER UPDATE OF ${columns} ON memory_items
      BEGIN ${remove} ${add} END;

      CREATE TRIGGER memory_items_index_deleted AFTER DELETE ON memory_items
      BEGIN ${remove} END;
    `);
    rebuildSearchIndex(raw);
  }).immediate();
}

export function rebuildSearchIndex(raw: Database.Database): void {
  raw.exec("INSERT INTO memory_search (memory_search) VALUES ('rebuild')");
}

/** Compares the index with the memories, and builds it again when they differ. Returns whether it had to. */
export function repairSearchIndex(raw: Database.Database): boolean {
  try {
    raw.exec("INSERT INTO memory_search (memory_search, rank) VALUES ('integrity-check', 1)");
    return false;
  } catch (error) {
    if (!isIndexDamage(error)) throw error;
    rebuildSearchIndex(raw);
    return true;
  }
}

/**
 * Run something that searches, or that changes what search looks at. A damaged
 * index would stop it, and every save with it, so then the index is built again
 * and `work` runs once more. What it did before has been rolled back.
 */
export function withSearchIndex<T>(raw: Database.Database, work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (!isIndexDamage(error)) throw error;
    rebuildSearchIndex(raw);
    return work();
  }
}

function isIndexDamage(error: unknown): boolean {
  return (error as { code?: unknown } | null)?.code === 'SQLITE_CORRUPT_VTAB';
}
