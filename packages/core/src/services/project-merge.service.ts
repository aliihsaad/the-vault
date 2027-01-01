// ============================================================================
// Vault — Project Merge
// Moves everything from one project into another and removes the first. Every
// reason not to merge is found before anything changes, the records move in one
// transaction, and the files follow from a saved list.
// ============================================================================

import { createHash } from 'node:crypto';
import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { getHeldBackProjects, isProjectHeldBack, setSetting } from '../config/settings.js';
import { getRawDatabase } from '../database/connection.js';
import {
  gateEvents,
  memoryItems,
  openLoops,
  projectEvents,
  projectProposals,
  projectRelationships,
  projects,
  tasks,
} from '../database/schema.js';
import { answerOrigin, requireUser } from './actor.service.js';
import { backupBeforeMerge } from './backup.service.js';
import { getGraphifyProjectState, upsertGraphifyProjectState } from './graphify-project.service.js';
import { logActivity } from './log.service.js';
import { queueFiles, runFileQueue, type FileJob } from './memory-file-queue.service.js';
import { OpenLoopServiceError } from './open-loop-errors.js';
import { countUnclosedNextSteps } from './open-loop-reader.service.js';
import { requireProjectRow, type ProjectRow } from './project-lookup.service.js';
import {
  findWorkspace,
  forgetFolders,
  markGraphStale,
  removeLeftovers,
  setWorkspace,
  touchesProject,
  withdrawProposals,
} from './project-removal.service.js';
import type {
  MergeProjectInput,
  MergeProjectResult,
  ProjectMergePlan,
} from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

const KIND = { work_project: 'work project', brain_context: 'brain' } as const;

/** What a merge would do. Throws when it isn't possible. Changes nothing. */
export function planProjectMerge(db: DB, sourceProject: string, targetProject: string): ProjectMergePlan {
  return readMerge(db, sourceProject, targetProject).plan;
}

export function mergeProject(
  db: DB,
  vaultRoot: string,
  logsPath: string,
  input: MergeProjectInput,
): MergeProjectResult {
  requireUser(input.actor, 'merge projects');
  assertUnchanged(planProjectMerge(db, input.sourceProject, input.targetProject), input.expected);
  const backupPath = backupBeforeMerge(vaultRoot);

  const { merge, moved, jobs } = getRawDatabase()!.transaction(() => {
    // Read again: another process may have saved something meanwhile.
    const merge = readMerge(db, input.sourceProject, input.targetProject);
    assertUnchanged(merge.plan, input.expected);

    const moved = moveRecords(db, merge);
    moveFolders(db, merge);
    const jobs: FileJob[] = merge.itemUids.map((itemUid) => ({ kind: 'follow', itemUid }));
    queueFiles(db, jobs);
    db.delete(projects).where(eq(projects.id, merge.source.id)).run();
    recordMerge(db, logsPath, merge, input, backupPath);
    return { merge, moved, jobs };
  }).immediate();

  const files = runFileQueue(db, jobs);
  removeLeftovers(db, vaultRoot, merge.source.name);

  return {
    ...merge.plan,
    ...moved,
    movedItemUids: merge.itemUids,
    movedLoopUids: merge.loops.map(({ loopUid }) => loopUid),
    rewrittenTaskUids: merge.taskUids,
    filesRelocated: files.moved,
    filesMissing: files.missing,
    filesWaiting: files.waiting,
    backupPath,
  };
}

function assertUnchanged(plan: ProjectMergePlan, expected: string | undefined): void {
  if (expected === undefined || expected === plan.fingerprint) return;
  throw new OpenLoopServiceError(
    'CHANGED_SINCE_ASKED',
    `"${plan.sourceProject}" or "${plan.targetProject}" has changed since this was shown. Nothing was merged. Look again before deciding.`,
  );
}

// ---------------------------------------------------------------------------
// Reading and checking
// ---------------------------------------------------------------------------

interface Merge {
  source: ProjectRow;
  target: ProjectRow;
  itemUids: string[];
  loops: Array<Pick<typeof openLoops.$inferSelect, 'loopUid' | 'title' | 'state' | 'dedupeKey' | 'version'>>;
  taskUids: string[];
  plan: ProjectMergePlan;
}

function readMerge(db: DB, sourceProject: string, targetProject: string): Merge {
  const source = requireProjectRow(db, sourceProject);
  const target = requireProjectRow(db, targetProject);
  if (source.id === target.id) refuse(`"${source.name}" can't be merged into itself.`);
  const projectType = requireSameKind(source, target);
  if (projectType === 'brain_context') refuseOpenWork(db, source);

  const itemUids = db.select({ uid: memoryItems.itemUid }).from(memoryItems)
    .where(eq(memoryItems.project, source.name)).all().map(({ uid }) => uid);
  const loops = listLoops(db, source);
  const openLoopsOfSource = loops.filter(({ state }) => state !== 'resolved');
  refuseDuplicateLoops(openLoopsOfSource, listLoops(db, target));
  const taskUids = db.select({ uid: tasks.taskUid }).from(tasks)
    .where(eq(tasks.project, source.name)).all().map(({ uid }) => uid);
  const relationships = db.select({ id: projectRelationships.id }).from(projectRelationships)
    .where(touchesProject(source.name)).all();

  const [sourceHasGate, targetHasGate] = [source, target].map((row) => row.lifecycleState === 'gate_active');
  const shown = {
    sourceProject: source.name,
    targetProject: target.name,
    projectType,
    memories: itemUids.length,
    dedicatedLoops: loops.length,
    openDedicatedLoops: openLoopsOfSource.length,
    tasks: taskUids.length,
    relationships: relationships.length,
    losesGate: Boolean(sourceHasGate && !targetHasGate),
    blocksTarget: Boolean(targetHasGate && openLoopsOfSource.some(({ state }) => state !== 'snoozed')),
    becomesHeldBack: isProjectHeldBack(db, source.name) && !isProjectHeldBack(db, target.name),
    folders: compareFolders(foldersOf(db, source), foldersOf(db, target)),
  };
  const versions = [source, target].map(({ projectUid, version }) => [projectUid, version]);
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([shown, versions, itemUids, loops, taskUids, relationships]))
    .digest('hex');

  return { source, target, itemUids, loops, taskUids, plan: { ...shown, fingerprint } };
}

function refuse(message: string): never {
  throw new OpenLoopServiceError('MERGE_NOT_POSSIBLE', message);
}

/** Old projects without a type may go into either kind. */
function requireSameKind(source: ProjectRow, target: ProjectRow): keyof typeof KIND {
  const [from, into] = [kindOf(source), kindOf(target)];
  if (!into) {
    return refuse(`"${target.name}" has no type yet. Give it one with vault_classify_project before merging into it.`);
  }
  if (from && from !== into) {
    refuse(`"${source.name}" is a ${KIND[from]} and "${target.name}" is a ${KIND[into]}. `
      + 'Only projects of the same kind can be merged.');
  }
  return into;
}

function kindOf({ projectType }: ProjectRow): keyof typeof KIND | null {
  return projectType === 'work_project' || projectType === 'brain_context' ? projectType : null;
}

function refuseOpenWork(db: DB, source: ProjectRow): void {
  const memories = countUnclosedNextSteps(db, source.name);
  if (memories > 0) {
    refuse(`${count(memories, 'memory', 'memories')} in "${source.name}" ${memories === 1 ? 'has' : 'have'} open next steps, `
      + "and a brain can't hold open work. Close them first.");
  }
  const waiting = db.select({ id: tasks.id }).from(tasks).where(and(
    eq(tasks.project, source.name),
    inArray(tasks.status, ['pending', 'running']),
    sql`COALESCE(json_extract(${tasks.contextJson}, '$."$vaultLifecycle".workIntent'), 'normal_work') <> 'memory_maintenance'`,
  )).all().length;
  if (waiting > 0) {
    refuse(`${count(waiting, 'task', 'tasks')} in "${source.name}" ${waiting === 1 ? 'is' : 'are'} still waiting or running, `
      + "and a brain can't hold open work. Finish or cancel first.");
  }
}

function count(amount: number, one: string, many: string): string {
  return `${amount} ${amount === 1 ? one : many}`;
}

function listLoops(db: DB, { projectUid }: ProjectRow): Merge['loops'] {
  if (!projectUid) return [];
  return db.select({
    loopUid: openLoops.loopUid,
    title: openLoops.title,
    state: openLoops.state,
    dedupeKey: openLoops.dedupeKey,
    version: openLoops.version,
  }).from(openLoops).where(eq(openLoops.projectUid, projectUid)).all();
}

function refuseDuplicateLoops(open: Merge['loops'], ofTarget: Merge['loops']): void {
  const taken = new Set(ofTarget.filter(({ state }) => state !== 'resolved').map(({ dedupeKey }) => dedupeKey));
  const duplicate = open.find(({ dedupeKey }) => taken.has(dedupeKey));
  if (duplicate) {
    refuse(`Both projects have the same open loop: "${duplicate.title}" (${duplicate.dedupeKey}). Close one of them first.`);
  }
}

// ---------------------------------------------------------------------------
// Source folders: a project can have one in three places
// ---------------------------------------------------------------------------

interface ProjectFolders {
  workspace: string | null;
  graph: string | null;
  canonical: string | null;
}

function foldersOf(db: DB, project: ProjectRow): ProjectFolders {
  return {
    workspace: findWorkspace(db, project)?.workspacePath ?? null,
    graph: getGraphifyProjectState(db, project.name)?.sourceRoot ?? null,
    canonical: project.canonicalRoot,
  };
}

/** A folder moves only to a target that has none in that place. */
function compareFolders(source: ProjectFolders, target: ProjectFolders): ProjectMergePlan['folders'] {
  const moved = new Set([
    ...(target.workspace ? [] : [source.workspace]),
    ...(target.graph ? [] : [source.graph]),
  ]);
  const kept = new Set([...moved, ...Object.values(target)]);
  const dropped = new Set(Object.values(source).filter((folder) => !kept.has(folder)));
  const existing = (folders: Set<string | null>) => [...folders].filter((folder) => folder !== null);
  return { moved: existing(moved), dropped: existing(dropped) };
}

function moveFolders(db: DB, { source, target }: Merge): void {
  const workspace = findWorkspace(db, source);
  const targetHasOne = findWorkspace(db, target) !== null;
  const [from, into] = [source, target].map(({ name }) => getGraphifyProjectState(db, name));
  forgetFolders(db, source);

  if (workspace && !targetHasOne) setWorkspace(db, target, workspace);
  if (from?.sourceRoot && !into?.sourceRoot) {
    const enabled = into?.enabled ?? from.enabled;
    upsertGraphifyProjectState(db, {
      project: into?.project ?? target.name,
      enabled,
      sourceRoot: from.sourceRoot,
      freshness: enabled ? 'missing' : 'disabled',
      buildMode: into?.buildMode ?? from.buildMode,
    });
  } else {
    markGraphStale(db, target);
  }
}

// ---------------------------------------------------------------------------
// Moving the records
// ---------------------------------------------------------------------------

type MovedRecords = Pick<
  MergeProjectResult,
  'rewrittenRelationshipIds' | 'removedRelationshipIds' | 'rewrittenProposalUids' | 'withdrawnProposalUids'
>;

/** Memories and tasks keep their dates: a loop is as old as it was before. */
function moveRecords(db: DB, merge: Merge): MovedRecords {
  const { source, target, plan } = merge;
  if (plan.becomesHeldBack) {
    // The old name stays listed, because a later project can have it again.
    setSetting(db, 'background_tasks_held_projects', [...getHeldBackProjects(db), target.name]);
  }
  const proposals = moveProposals(db, merge);
  const relationships = moveRelationships(db, merge);

  db.update(memoryItems).set({ project: target.name }).where(eq(memoryItems.project, source.name)).run();
  db.update(tasks).set({ project: target.name }).where(eq(tasks.project, source.name)).run();
  if (source.projectUid) {
    for (const table of [openLoops, projectEvents, gateEvents]) {
      db.update(table).set({ projectUid: target.projectUid! }).where(eq(table.projectUid, source.projectUid)).run();
    }
  }
  return { ...proposals, ...relationships };
}

function moveRelationships(
  db: DB,
  { source, target }: Merge,
): Pick<MovedRecords, 'rewrittenRelationshipIds' | 'removedRelationshipIds'> {
  const rewrittenRelationshipIds: number[] = [];
  const removedRelationshipIds: number[] = [];
  const renamed = (name: string) => (name === source.name ? target.name : name);

  for (const { id, sourceProject, targetProject, linkType } of
    db.select().from(projectRelationships).where(touchesProject(source.name)).all()) {
    const next = { sourceProject: renamed(sourceProject), targetProject: renamed(targetProject) };
    const exists = db.select({ id: projectRelationships.id }).from(projectRelationships).where(and(
      eq(projectRelationships.sourceProject, next.sourceProject),
      eq(projectRelationships.targetProject, next.targetProject),
      eq(projectRelationships.linkType, linkType),
    )).get();

    if (exists || next.sourceProject === next.targetProject) {
      db.delete(projectRelationships).where(eq(projectRelationships.id, id)).run();
      removedRelationshipIds.push(id);
    } else {
      db.update(projectRelationships).set(next).where(eq(projectRelationships.id, id)).run();
      rewrittenRelationshipIds.push(id);
    }
  }
  return { rewrittenRelationshipIds, removedRelationshipIds };
}

/** Suggestions move along, but one about the removed project itself has nothing left to change. */
function moveProposals(
  db: DB,
  { source, target }: Merge,
): Pick<MovedRecords, 'rewrittenProposalUids' | 'withdrawnProposalUids'> {
  const withdrawnProposalUids = withdrawProposals(
    db,
    source,
    `Withdrawn: "${source.name}" was merged into "${target.name}"`,
  );
  // A description was about the removed project, so it says nothing about the target.
  const moved = db.update(projectProposals).set({ project: target.name })
    .where(and(eq(projectProposals.project, source.name), ne(projectProposals.proposalType, 'description')))
    .returning({ uid: projectProposals.proposalUid })
    .all();
  return { rewrittenProposalUids: moved.map(({ uid }) => uid), withdrawnProposalUids };
}

/** The log keeps what the removed project held, so that it can be made again. */
function recordMerge(
  db: DB,
  logsPath: string,
  { source, target, plan }: Merge,
  { actor }: MergeProjectInput,
  backupPath: string,
): void {
  const { fingerprint: _, ...counts } = plan;
  logActivity(db, logsPath, {
    sourceClient: 'user',
    project: target.name,
    actionType: 'update',
    status: 'success',
    aiUsed: false,
    message: `Merged project "${source.name}" into "${target.name}"`
      + (plan.becomesHeldBack ? ', which is now held back from background tasks too' : ''),
    metadata: { mergeKind: 'project_merge', ...counts, ...answerOrigin(actor), removedProject: source, backupPath },
  });
}
