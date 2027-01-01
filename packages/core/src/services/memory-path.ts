// ============================================================================
// Vault — Memory Path
// Where a memory's file is, and where it belongs. A record holds a full path,
// which can be from before the vault moved or from another computer. The file
// is always looked for in the vault that is open.
// ============================================================================

import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { getOpenVaultRoot } from '../database/connection.js';
import { buildMemoryFilename, memoryTypeToDir, shortUidIn, slugify } from '../rules/naming.js';
import { generateShortUid } from '../utils/uid.js';
import type { MemoryItem } from '../types/index.js';

/** The part of a path that is the same in every copy of a vault. */
const IN_VAULT = /\/((?:projects\/[^/]+|shared)\/[^/]+\/[^/]+)$/;
const IN_ARCHIVE = new Set<string>(['archived', 'pending_delete']);
const DATE = /^\d{4}-\d{2}-\d{2}-/;

/** The file a stored path stands for, with forward slashes. */
export function locateMemoryFile(stored: string): string {
  const path = stored.replace(/\\/g, '/');
  const root = getOpenVaultRoot();
  const inVault = IN_VAULT.exec(path)?.[1];
  return inVault && !path.startsWith(`${root}/`) ? `${root}/${inVault}` : path;
}

/**
 * Where a memory's file belongs, by its project, type, status and title. A file
 * outside the project folders stays there for as long as it exists.
 */
export function placeOfMemory(
  item: Pick<MemoryItem, 'vaultPath' | 'project' | 'memoryType' | 'status' | 'title' | 'createdAt'>,
): string {
  const root = getOpenVaultRoot();
  const path = item.vaultPath;
  const isOurs = path !== null && IN_VAULT.exec(path)?.[1] === path.slice(root.length + 1)
    && path.startsWith(`${root}/projects/`);
  if (path && !isOurs && existsSync(path)) return path;

  const folder = IN_ARCHIVE.has(item.status) ? 'archive' : memoryTypeToDir(item.memoryType);
  const name = path && isOurs ? nameFor(item, basename(path)) : newName(item);
  return `${root}/projects/${slugify(item.project)}/${folder}/${name}`;
}

function newName({ title, createdAt }: Pick<MemoryItem, 'title' | 'createdAt'>): string {
  return buildMemoryFilename(title, generateShortUid(), createdAt);
}

/** The current name, unless the title in it is an old one. A name that Vault didn't make stays. */
function nameFor(item: Pick<MemoryItem, 'title' | 'createdAt'>, name: string): string {
  const id = shortUidIn(name);
  if (!id || !DATE.test(name)) return name;

  const title = name.replace(DATE, '').slice(0, -`-${id}.md`.length);
  const slug = slugify(item.title);
  const isCurrent = title === slug || (title.startsWith(`${slug}-`) && /^\d+$/.test(title.slice(slug.length + 1)));
  return isCurrent ? name : buildMemoryFilename(item.title, id, item.createdAt);
}
