// ============================================================================
// Vault — Project Removal
// What has to go when a project does: its record, its suggestions, its source
// folder settings, its graph and its empty folders.
// ============================================================================

import { readdirSync, rmdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq, inArray, or } from 'drizzle-orm';
import { getSetting, setSetting } from '../config/settings.js';
import { getRawDatabase } from '../database/connection.js';
import {
  gateEvents,
  graphifyBuilds,
  graphifyProjectState,
  memoryItems,
  openLoops,
  projectEvents,
  projectProposals,
  projectRelationships,
  projects,
  tasks,
} from '../database/schema.js';
import { slugify } from '../rules/naming.js';
import { now } from '../utils/datetime.js';
import { answerOrigin, requireUser } from './actor.service.js';
import { getGraphifyProjectPaths } from './graphify-paths.service.js';
import { getGraphifyProjectState } from './graphify-project.service.js';
import { logActivity } from './log.service.js';
import { OpenLoopServiceError } from './open-loop-errors.js';
import { findProjectRow, requireProjectRow, type ProjectRow } from './project-lookup.service.js';
import { parseProposalPayload } from './proposal-payload.js';
import type { ActorContext, ProjectWorkspaceConfig, ProjectWorkspaceRegistry } from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

const WORKSPACES = 'project_workspace_registry';

/** Remove a project that holds nothing. One that does has to be merged instead. */
export function removeEmptyProject(
  db: DB,
  vaultRoot: string,
  logsPath: string,
  name: string,
  actor: ActorContext,
): void {
  requireUser(actor, 'remove a project');

  const removed = getRawDatabase()!.transaction(() => {
    const project = requireProjectRow(db, name);
    refuseUnlessEmpty(db, project);

    db.delete(projectRelationships).where(touchesProject(project.name)).run();
    withdrawProposals(db, project, `Withdrawn: "${project.name}" was removed`);
    forgetFolders(db, project);
    // History can only go once its project is gone, so check the links at the end.
    getRawDatabase()!.pragma('defer_foreign_keys = ON');
    db.delete(projects).where(eq(projects.id, project.id)).run();
    if (project.projectUid) {
      db.delete(projectEvents).where(eq(projectEvents.projectUid, project.projectUid)).run();
      db.delete(gateEvents).where(eq(gateEvents.projectUid, project.projectUid)).run();
    }
    logActivity(db, logsPath, {
      sourceClient: 'user',
      project: project.name,
      actionType: 'delete',
      status: 'success',
      message: `Removed empty project "${project.name}"`,
      metadata: { ...answerOrigin(actor), removedProject: project },
    });
    return project;
  }).immediate();

  removeLeftovers(db, vaultRoot, removed.name);
}

/** What keeps a project from being removed, such as "3 memories". Empty for an empty project. */
export function getProjectContents(db: DB, name: string): string[] {
  return listContents(db, requireProjectRow(db, name));
}

function listContents(db: DB, { name, projectUid }: ProjectRow): string[] {
  return [
    count(db.select({ id: memoryItems.id }).from(memoryItems).where(eq(memoryItems.project, name)).all(), 'memory', 'memories'),
    count(db.select({ id: tasks.id }).from(tasks).where(eq(tasks.project, name)).all(), 'task', 'tasks'),
    count(projectUid
      ? db.select({ id: openLoops.id }).from(openLoops).where(eq(openLoops.projectUid, projectUid)).all()
      : [], 'dedicated loop', 'dedicated loops'),
  ].flatMap((part) => part ?? []);
}

function refuseUnlessEmpty(db: DB, project: ProjectRow): void {
  const contents = listContents(db, project);
  if (contents.length === 0) return;
  throw new OpenLoopServiceError(
    'PROJECT_NOT_EMPTY',
    `"${project.name}" still holds ${contents.join(', ')}. Merge it into another project instead.`,
  );
}

function count(rows: unknown[], one: string, many: string): string | null {
  return rows.length === 0 ? null : `${rows.length} ${rows.length === 1 ? one : many}`;
}

export function touchesProject(name: string) {
  return or(eq(projectRelationships.sourceProject, name), eq(projectRelationships.targetProject, name));
}

/** Withdraw waiting suggestions about a project that goes. Returns their IDs. */
export function withdrawProposals(db: DB, project: ProjectRow, note: string): string[] {
  const timestamp = now();
  const isGone = (name: string) => findProjectRow(db, name)?.id === project.id;
  const outdated = db.select().from(projectProposals).where(eq(projectProposals.status, 'pending')).all()
    .filter((row) => {
      const payload = parseProposalPayload(row.payloadJson);
      if (payload?.type === 'merge' || payload?.type === 'relationship') {
        return isGone(payload.sourceProject) || isGone(payload.targetProject);
      }
      // A promotion is about a memory, which lives on.
      return payload?.type === 'description' && row.project === project.name;
    });
  if (outdated.length > 0) {
    db.update(projectProposals)
      .set({ status: 'superseded', decidedAt: timestamp, decisionNote: note, updatedAt: timestamp })
      .where(inArray(projectProposals.id, outdated.map(({ id }) => id)))
      .run();
  }
  return outdated.map(({ proposalUid }) => proposalUid);
}

// ---------------------------------------------------------------------------
// Source folder settings and the graph
// ---------------------------------------------------------------------------

export function findWorkspace(db: DB, project: ProjectRow): ProjectWorkspaceConfig | null {
  const workspaces = readWorkspaces(db);
  const [name] = namesOf(db, workspaces, project);
  return name === undefined ? null : workspaces[name] ?? null;
}

export function setWorkspace(db: DB, project: ProjectRow, workspace: ProjectWorkspaceConfig): void {
  setSetting(db, WORKSPACES, { ...readWorkspaces(db), [project.name]: { ...workspace, project: project.name } });
}

/** Removes a project's source folder setting and graph records, unless another project shares the graph. */
export function forgetFolders(db: DB, project: ProjectRow): void {
  const workspaces = readWorkspaces(db);
  const names = namesOf(db, workspaces, project);
  if (names.length > 0) {
    setSetting(db, WORKSPACES, Object.fromEntries(
      Object.entries(workspaces).filter(([name]) => !names.includes(name)),
    ));
  }

  const graph = getGraphifyProjectState(db, project.name);
  if (graph && !isFolderNameShared(db, project)) {
    db.delete(graphifyBuilds).where(eq(graphifyBuilds.project, graph.project)).run();
    db.delete(graphifyProjectState).where(eq(graphifyProjectState.project, graph.project)).run();
  }
}

export function markGraphStale(db: DB, project: ProjectRow): void {
  const graph = getGraphifyProjectState(db, project.name);
  if (!graph) return;
  db.update(graphifyProjectState).set({ freshness: 'stale', updatedAt: now() })
    .where(and(eq(graphifyProjectState.project, graph.project), eq(graphifyProjectState.freshness, 'fresh')))
    .run();
}

function readWorkspaces(db: DB): ProjectWorkspaceRegistry {
  return (getSetting(db, WORKSPACES) as ProjectWorkspaceRegistry | undefined) ?? {};
}

/** The registry may hold a project under another casing of its name. */
function namesOf(db: DB, workspaces: ProjectWorkspaceRegistry, project: ProjectRow): string[] {
  return Object.keys(workspaces).filter((name) => findProjectRow(db, name)?.id === project.id);
}

/** Projects such as "Shop" and "shop" share one folder and one graph. */
function isFolderNameShared(db: DB, { id, name }: Pick<ProjectRow, 'id' | 'name'>): boolean {
  return db.select({ id: projects.id, name: projects.name }).from(projects).all()
    .some((other) => other.id !== id && slugify(other.name) === slugify(name));
}

/**
 * The graph and the empty folders of a project that is gone. Call this after
 * the transaction. What can't be removed does no harm.
 */
export function removeLeftovers(db: DB, vaultRoot: string, removedName: string): void {
  if (isFolderNameShared(db, { id: -1, name: removedName })) return;
  try {
    rmSync(getGraphifyProjectPaths(vaultRoot, removedName).projectRoot, { recursive: true, force: true });
  } catch {
    // Without its record nothing reads the graph.
  }
  const folder = join(vaultRoot, 'projects', slugify(removedName));
  try {
    for (const type of readdirSync(folder)) removeIfEmpty(join(folder, type));
    removeIfEmpty(folder);
  } catch {
    // There was no folder.
  }
}

function removeIfEmpty(folder: string): void {
  try {
    rmdirSync(folder);
  } catch {
    // It holds files that Vault doesn't know.
  }
}
