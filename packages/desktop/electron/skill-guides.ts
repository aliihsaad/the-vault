// ============================================================================
// Vault Desktop — Skill guides
// Installs the guides that tell an agent how to use Vault, and says whether an
// installed one is the version this app ships.
//
//   Claude Code  loads a copy of the guide from its skills folder
//   Codex        reads AGENTS.md, which points at the guide the app ships
// ============================================================================

import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname } from 'node:path';

export type SkillState = 'missing' | 'outdated' | 'current';

export type ConnectStep = {
  id: string;
  label: string;
  status: 'success' | 'fail' | 'skipped';
  detail?: string;
};

export type InstallResult = { success: boolean; steps: ConnectStep[] };

/** What a step reports when it worked. Throwing means it failed. */
type StepOutcome = { detail?: string; skipped?: boolean };
type InstallStep = { id: string; label: string; run: () => Promise<StepOutcome> };

export function compareSkill(installed: string | null, shipped: string | null): SkillState {
  if (installed === null) return 'missing';
  return shipped === null || sameText(installed, shipped) ? 'current' : 'outdated';
}

/** A mention without a path was written by the user, so it is left alone. */
export function compareSkillReference(agentsFile: string | null, shippedPath: string): SkillState {
  if (agentsFile === null || !agentsFile.includes(basename(toSlashes(shippedPath), '.md'))) return 'missing';
  return referencedPaths(agentsFile, shippedPath).every((path) => toSlashes(path) === toSlashes(shippedPath))
    ? 'current'
    : 'outdated';
}

export async function readSkillFileState(installedPath: string, shippedPath: string): Promise<SkillState> {
  return compareSkill(await readIfExists(installedPath), await readIfExists(shippedPath));
}

/** Copies a guide into a skills folder. An edited one is backed up first. */
export async function installSkillFile(
  { shippedPath, installedPath }: { shippedPath: string; installedPath: string },
): Promise<InstallResult> {
  let shipped = '';
  let state: SkillState = 'missing';

  return runSteps([
    {
      id: 'locate-skill',
      label: 'Locate bundled skill',
      run: async () => {
        shipped = await readFile(shippedPath, 'utf8');
        state = compareSkill(await readIfExists(installedPath), shipped);
        return { detail: shippedPath };
      },
    },
    { id: 'backup', label: 'Back up the installed version', run: () => backUpWhen(state === 'outdated', installedPath) },
    {
      id: 'write-skill',
      label: 'Write SKILL.md',
      run: async () => {
        if (state === 'current') return { skipped: true, detail: 'Already up to date' };
        await mkdir(dirname(installedPath), { recursive: true });
        await writeFile(installedPath, shipped, 'utf8');
        return { detail: installedPath };
      },
    },
    {
      id: 'verify',
      label: 'Verify installation',
      run: async () => {
        if (await readSkillFileState(installedPath, shippedPath) !== 'current') {
          throw new Error('The installed file differs from the bundled one');
        }
        return { detail: 'SKILL.md confirmed on disk' };
      },
    },
  ]);
}

/** Points AGENTS.md at a guide. An old path is replaced where it stands. */
export async function installSkillReference(
  { shippedPath, agentsPath, section }: { shippedPath: string; agentsPath: string; section: string[] },
): Promise<InstallResult> {
  let content = '';
  let state: SkillState = 'missing';

  return runSteps([
    {
      id: 'locate-skill',
      label: 'Locate skill file',
      run: async () => {
        await access(shippedPath);
        return { detail: shippedPath };
      },
    },
    {
      id: 'read-instructions',
      label: 'Read AGENTS.md',
      run: async () => {
        const existing = await readIfExists(agentsPath);
        content = existing ?? '';
        state = compareSkillReference(existing, shippedPath);
        return { detail: existing === null ? `Will create: ${agentsPath}` : agentsPath };
      },
    },
    { id: 'backup', label: 'Back up AGENTS.md', run: () => backUpWhen(state === 'outdated', agentsPath) },
    {
      id: 'append-reference',
      label: 'Write skill reference',
      run: async () => {
        if (state === 'current') return { skipped: true, detail: 'Already up to date' };
        const updated = state === 'outdated'
          ? content.replace(referencePattern(shippedPath), () => `\`${shippedPath}\``)
          : `${content}\n\n${section.join('\n')}\n`;
        await mkdir(dirname(agentsPath), { recursive: true });
        await writeFile(agentsPath, updated, 'utf8');
        return { detail: state === 'outdated' ? 'Old path replaced' : 'Section added at the end' };
      },
    },
    {
      id: 'verify',
      label: 'Verify installation',
      run: async () => {
        if (compareSkillReference(await readIfExists(agentsPath), shippedPath) !== 'current') {
          throw new Error('The reference was not found after writing');
        }
        return { detail: 'Skill reference confirmed in AGENTS.md' };
      },
    },
  ]);
}

/** Runs steps in order. After a failure the rest are reported as skipped. */
async function runSteps(steps: InstallStep[]): Promise<InstallResult> {
  const results: ConnectStep[] = [];
  let failed = false;

  for (const { id, label, run } of steps) {
    if (failed) {
      results.push({ id, label, status: 'skipped' });
      continue;
    }
    try {
      const { detail, skipped } = await run();
      results.push({ id, label, status: skipped ? 'skipped' : 'success', detail });
    } catch (error) {
      failed = true;
      results.push({ id, label, status: 'fail', detail: error instanceof Error ? error.message : String(error) });
    }
  }

  return { success: !failed, steps: results };
}

async function backUpWhen(needed: boolean, path: string): Promise<StepOutcome> {
  if (!needed) return { skipped: true, detail: 'Nothing to back up' };
  const backupPath = `${path}.vault-backup-${Date.now()}`;
  await copyFile(path, backupPath);
  return { detail: backupPath };
}

async function readIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

function referencedPaths(agentsFile: string, shippedPath: string): string[] {
  return [...agentsFile.matchAll(referencePattern(shippedPath))].map(([quoted]) => quoted.slice(1, -1));
}

/** Any path to this guide, in backticks, as the installer writes it. */
function referencePattern(shippedPath: string): RegExp {
  const fileName = basename(toSlashes(shippedPath)).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`\`[^\`\\n]*${fileName}\``, 'g');
}

function toSlashes(path: string): string {
  return path.replace(/\\/g, '/');
}

function sameText(left: string, right: string): boolean {
  const normalize = (text: string) => text.replace(/\r\n/g, '\n').trim();
  return normalize(left) === normalize(right);
}
