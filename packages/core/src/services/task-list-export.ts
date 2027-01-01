// ============================================================================
// Vault — Task List Export
// Up to v0.7, Vault had a task list for AI models. This writes the tasks that
// someone asked for into one Markdown file, before the list is emptied.
// ============================================================================

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { now } from '../utils/datetime.js';

export interface OldTask {
  title: string;
  type: string;
  status: string;
  /** As it is called now, when it still exists. */
  project: string | null;
  prompt: string;
  result: string | null;
  error: string | null;
  askedBy: string;
  askedAt: string;
  /** Where the result was kept: a memory, files, or neither. */
  savedAs: string[];
  /** Waiting tasks only: whether an open loop has it now. */
  inLoop: boolean;
}

const FOLDER = 'exports';
const INTRODUCTION = `# Vault's old task list

Vault no longer does tasks itself. These are the tasks that someone had asked for, with their question and result. Nothing in Vault needs this file.`;

export function isWaiting({ status }: Pick<OldTask, 'status'>): boolean {
  return status === 'pending' || status === 'running';
}

/**
 * Write the tasks to a new file. A file that says exactly the same is used
 * again: Vault was stopped before it could empty the list.
 */
export function writeTaskList(vaultRoot: string, tasks: OldTask[]): { name: string; remove: () => void } {
  const text = formatTaskList(tasks);
  const folder = join(vaultRoot, FOLDER);
  mkdirSync(folder, { recursive: true });

  const day = now().slice(0, 10);
  for (let attempt = 1; ; attempt += 1) {
    const file = `tasks-${day}${attempt > 1 ? `-${attempt}` : ''}.md`;
    const path = join(folder, file);
    const name = `${FOLDER}/${file}`;
    if (!existsSync(path)) {
      writeWhole(path, text);
      return { name, remove: () => rmSync(path, { force: true }) };
    }
    if (readFileSync(path, 'utf-8') === text) return { name, remove: () => {} };
  }
}

function writeWhole(path: string, text: string): void {
  const partial = `${path}.partial`;
  try {
    writeFileSync(partial, text, 'utf-8');
    renameSync(partial, path);
  } finally {
    rmSync(partial, { force: true });
  }
}

function formatTaskList(tasks: OldTask[]): string {
  const left = tasks.filter((task) => isWaiting(task) && !task.inLoop);
  const sections = left.length > 0 ? [formatSection('Still waiting, and in no open loop', left)] : [];

  const others = tasks.filter((task) => !left.includes(task));
  for (const project of new Set(others.map((task) => task.project))) {
    sections.push(formatSection(project ?? 'Without a project', others.filter((task) => task.project === project)));
  }
  return `${[INTRODUCTION, ...sections].join('\n\n')}\n`;
}

function formatSection(title: string, tasks: OldTask[]): string {
  return [`## ${title}`, ...tasks.map(formatTask)].join('\n\n');
}

function formatTask(task: OldTask): string {
  const facts = [
    describeStatus(task),
    `${task.type}, asked by ${task.askedBy} on ${task.askedAt.slice(0, 10)}`,
    ...(isWaiting(task) && !task.inLoop && task.project ? [`Project: ${task.project}`] : []),
    ...task.savedAs.map((place) => `Saved as ${place}`),
  ];
  return [
    `### ${task.title}`,
    facts.map((fact) => `- ${fact}`).join('\n'),
    `Question:\n\n${fence(task.prompt)}`,
    ...(task.result ? [`Result:\n\n${fence(task.result)}`] : []),
  ].join('\n\n');
}

function describeStatus({ status, error, inLoop }: OldTask): string {
  switch (status) {
    case 'completed': return 'Done';
    case 'failed': return `Failed: ${error ?? 'no reason given'}`;
    case 'cancelled': return 'Cancelled';
    default: return inLoop ? 'Waiting, now in an open loop' : 'Waiting';
  }
}

/** Keeps headings and code blocks in the text from mixing with those of the file. */
function fence(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((ticks) => ticks.length));
  const ticks = '`'.repeat(longest + 1);
  return `${ticks}\n${text.trim()}\n${ticks}`;
}
