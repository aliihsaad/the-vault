// ============================================================================
// Vault — File Service
// Turns memories into Markdown with YAML frontmatter, and reads and writes
// such files. Where a file belongs is decided in memory-path.ts.
// ============================================================================

import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import matter from 'gray-matter';
import { z } from 'zod';
import {
  OutcomeSchema,
  MemoryTypeSchema,
  PrioritySchema,
  SourceAppSchema,
  StatusInputSchema,
} from '../rules/controlled-values.js';
import { generateVaultPath } from '../rules/naming.js';
import type { MemoryItem } from '../types/index.js';

const CONTENT_HEADING = '\n## Content\n';

export function normalizeTagLikeValues(values: string[]): string[] {
  return [...new Set(
    values
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  )].sort((left, right) => left.localeCompare(right));
}

export function normalizeOrderedValues(values: string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const value of values) {
    const nextValue = value.trim();
    if (!nextValue) {
      continue;
    }

    const fingerprint = nextValue.toLowerCase();
    if (seen.has(fingerprint)) {
      continue;
    }

    seen.add(fingerprint);
    normalized.push(nextValue);
  }

  return normalized;
}

export function normalizeRelatedFiles(values: string[]): string[] {
  return normalizeOrderedValues(
    values.map((value) =>
      value
        .replace(/\\/g, '/')
        .replace(/\/+/g, '/')
        .replace(/^\.\//, '')
        .trim(),
    ),
  );
}

/** A memory as a Markdown file with YAML frontmatter. `supersedes`: the IDs of what it replaces. */
export function renderMemoryFile(item: MemoryItem, supersedes: string[] = []): string {
  const frontmatterData: Record<string, unknown> = {
    item_uid: item.itemUid,
    title: item.title,
    project: item.project,
    memory_type: item.memoryType,
    subject: item.subject,
    keywords: item.keywords,
    tags: item.tags,
    status: item.status,
    priority: item.priority,
    promoted: item.promoted,
    source_app: item.sourceApp,
    created_at: item.createdAt,
    updated_at: item.updatedAt,
  };

  if (item.outcome) {
    frontmatterData.outcome = item.outcome;
  }
  if (item.snoozedUntil) {
    frontmatterData.snoozed_until = item.snoozedUntil;
  }
  if (item.routineType) {
    frontmatterData.routine_type = item.routineType;
  }
  if (item.sourceSessionId) {
    frontmatterData.source_session_id = item.sourceSessionId;
  }
  if (item.openLoop) {
    frontmatterData.open_loop = true;
  }
  if (item.nextSteps.length > 0) {
    frontmatterData.next_steps = item.nextSteps;
  }
  if (item.relatedItemIds.length > 0) {
    frontmatterData.related_items = item.relatedItemIds;
  }
  if (item.relatedFiles.length > 0) {
    frontmatterData.related_files = item.relatedFiles;
  }
  if (supersedes.length > 0) {
    frontmatterData.supersedes = supersedes;
  }

  return matter.stringify(renderMemoryBody(item), frontmatterData);
}

/** What a memory's file says below its header. */
export function renderMemoryBody(item: Pick<MemoryItem, 'title' | 'summary' | 'content' | 'nextSteps'>): string {
  let body = `# ${item.title}\n\n`;
  body += `## Summary\n${item.summary}\n`;

  if (item.content) {
    body += `${CONTENT_HEADING}${item.content}\n`;
  }

  if (item.nextSteps.length > 0) {
    body += `\n## Next Steps\n`;
    for (const step of item.nextSteps) {
      body += `- [ ] ${step}\n`;
    }
  }

  return body;
}

// ---------------------------------------------------------------------------
// Reading a memory back from its file
// ---------------------------------------------------------------------------

const DateSchema = z.string().refine((value) => !Number.isNaN(Date.parse(value)));
const TextSchema = z.string().trim().min(1);
const ListSchema = z.array(z.string()).default([]);

const FileHeaderSchema = z.object({
  item_uid: TextSchema,
  title: TextSchema,
  project: TextSchema,
  memory_type: MemoryTypeSchema,
  subject: TextSchema,
  keywords: ListSchema,
  tags: ListSchema,
  status: StatusInputSchema,
  priority: PrioritySchema,
  promoted: z.boolean().default(false),
  source_app: SourceAppSchema,
  created_at: DateSchema,
  updated_at: DateSchema,
  outcome: OutcomeSchema.optional(),
  snoozed_until: DateSchema.optional(),
  routine_type: z.string().optional(),
  source_session_id: z.string().optional(),
  open_loop: z.boolean().default(false),
  next_steps: ListSchema,
  related_items: ListSchema,
  related_files: ListSchema,
  supersedes: ListSchema,
});

/** What a file holds of its memory. How often it was used is only in the database. */
export type MemoryInFile = Omit<MemoryItem, 'id' | 'vaultPath' | 'lastAccessedAt' | 'accessCount' | 'useCount'> & {
  supersedes: string[];
};

/** The memory that `renderMemoryFile` wrote, or null when the header doesn't hold one. */
export function parseMemoryFile(text: string): { memory: MemoryInFile; isIntact: boolean } | null {
  const file = splitMemoryFile(text);
  const header = FileHeaderSchema.safeParse(file?.header).data;
  if (!file || !header) return null;

  const memory: MemoryInFile = {
    itemUid: header.item_uid,
    title: header.title,
    project: header.project,
    sourceApp: header.source_app,
    sourceSessionId: header.source_session_id ?? null,
    memoryType: header.memory_type,
    subject: header.subject,
    ...readBody(file.body, header.title, header.next_steps),
    keywords: header.keywords,
    tags: header.tags,
    routineType: (header.routine_type ?? null) as MemoryItem['routineType'],
    // Up to v0.7, promoting replaced the status.
    status: header.status === 'promoted' ? 'active' : header.status,
    priority: header.priority,
    promoted: header.promoted || header.status === 'promoted',
    nextSteps: header.next_steps,
    openLoop: header.open_loop,
    relatedItemIds: header.related_items,
    relatedFiles: header.related_files,
    supersedes: header.supersedes,
    createdAt: header.created_at,
    updatedAt: header.updated_at,
    snoozedUntil: header.snoozed_until ?? null,
    outcome: header.outcome ?? null,
  };
  return { memory, isIntact: comparableBody(renderMemoryBody(memory)) === comparableBody(file.body) };
}

/** Summary and full text. Title and next steps are in the header, too. */
function readBody(body: string, title: string, nextSteps: string[]): Pick<MemoryItem, 'summary' | 'content'> {
  const frame = comparableBody(renderMemoryBody({ title, summary: '\0', content: null, nextSteps }));
  const [before, after] = frame.split('\0') as [string, string];
  const text = comparableBody(body);
  const middle = text.slice(before.length, text.length - after.length);
  const contentAt = middle.indexOf(CONTENT_HEADING);
  return contentAt < 0
    ? { summary: middle.trim(), content: null }
    : { summary: middle.slice(0, contentAt).trim(), content: middle.slice(contentAt + CONTENT_HEADING.length).trim() };
}

/** Header and body of any Markdown file, or null when the header can't be read. */
export function splitMemoryFile(text: string): { header: Record<string, unknown>; body: string } | null {
  try {
    // With options, because without them gray-matter hands out a cached object.
    const { data, content } = matter(text, {});
    return { header: data, body: content };
  } catch {
    return null;
  }
}

/** Line ends and the space around a text say nothing about who wrote it. */
export function comparableBody(body: string): string {
  return body.replace(/\r\n/g, '\n').trim();
}

/** Never half a file: write a new one next to it, then swap. Creates the folder if needed. */
export function replaceFile(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  try {
    writeFileSync(temporary, text, 'utf-8');
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

/**
 * Generate a vault path for a memory item.
 * Uses the vault root, project, memory type, and title.
 */
export function buildVaultPath(
  vaultRoot: string,
  project: string,
  memoryType: string,
  title: string,
  shortUid: string,
  createdAt?: string,
): string {
  return generateVaultPath(vaultRoot, project, memoryType, title, shortUid, createdAt);
}
