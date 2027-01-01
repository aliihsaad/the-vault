import { isDiscarded, type MemoryItem, type Vault } from '@the-vault/core';

/** Memories to compare a new one with. A project that doesn't exist yet has none. */
export function similarMemoryCandidates(
  vault: Pick<Vault, 'getProject' | 'findMemory'>,
  project: string,
  limit: number,
): MemoryItem[] {
  if (project && !vault.getProject(project)) {
    return [];
  }

  return vault
    .findMemory({ project: project || undefined, limit })
    .filter((item) => !isDiscarded(item));
}
