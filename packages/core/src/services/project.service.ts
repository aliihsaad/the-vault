// ============================================================================
// Vault — Project Service
// CRUD operations for projects.
// ============================================================================

import { and, eq, or, sql } from 'drizzle-orm';
import {
  projects,
  projectRelationships,
  projectProposals,
  memoryItems,
  openLoops,
  tasks,
} from '../database/schema.js';
import { now } from '../utils/datetime.js';
import { generateProjectUid } from '../utils/uid.js';
import { ensureProjectDirs } from '../config/vault-root.js';
import { slugify } from '../rules/naming.js';
import { PROJECT_LINK_TYPES, type ProjectLinkType } from '../rules/controlled-values.js';
import { CreateProjectInputSchema } from '../rules/validation.js';
import {
  getAuthorizationPolicy,
  getEvidencePolicy,
  getOpenLoopInstallationDefaults,
} from './open-loop-policy.service.js';
import { logActivity } from './log.service.js';
import { findProjectRow, requireProjectRow, type ProjectRow } from './project-lookup.service.js';
import type {
  AddProjectRelationshipInput,
  CreateProjectInput,
  Project,
  ProjectMomentum,
  ProjectMomentumDirection,
  ProjectRelationship,
} from '../types/index.js';
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import type * as schema from '../database/schema.js';

type DB = BetterSQLite3Database<typeof schema>;

/**
 * Resolve a caller-supplied project name (any casing, or slug form like
 * "vault-collab") to the canonical stored name (e.g. "Vault Collab").
 * Returns the input unchanged when no project matches.
 */
export function resolveCanonicalProjectName(db: DB, name: string): string {
  const existing = findProjectRow(db, name);
  return existing ? existing.name : name;
}

/**
 * Infer the owning project from related file paths. This is intentionally
 * conservative: only absolute paths are considered, and all matching paths
 * must agree on the same known project slug.
 */
export function inferProjectNameFromRelatedFiles(
  db: DB,
  relatedFiles: string[],
): string | null {
  const projectRows = db.select().from(projects).all();
  const slugToName = new Map(projectRows.map((row) => [slugify(row.name), row.name]));
  const matches = new Set<string>();

  for (const filePath of relatedFiles) {
    if (!isAbsoluteRelatedFilePath(filePath)) {
      continue;
    }

    const pathMatches = filePath
      .replace(/\\/g, '/')
      .split('/')
      .map((segment) => slugify(segment))
      .filter((segment) => slugToName.has(segment));

    if (pathMatches.length > 0) {
      matches.add(pathMatches[pathMatches.length - 1]!);
    }
  }

  return matches.size === 1 ? slugToName.get([...matches][0]!) ?? null : null;
}

export function relatedFilesContainProjectSlug(
  relatedFiles: string[],
  projectName: string,
): boolean {
  const targetSlug = slugify(projectName);
  return relatedFiles.some((filePath) =>
    filePath
      .replace(/\\/g, '/')
      .split('/')
      .some((segment) => slugify(segment) === targetSlug),
  );
}

function isAbsoluteRelatedFilePath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/');
  return /^[A-Za-z]:\//.test(normalized) || normalized.startsWith('/');
}

/**
 * Create a new project. Also creates the directory structure.
 * If a project with the same slug already exists, returns it (first-casing wins).
 */
export function createProject(
  db: DB,
  vaultRoot: string,
  input: CreateProjectInput,
): Project {
  const validated = CreateProjectInputSchema.parse(input);
  const timestamp = now();
  const name = validated.name;

  const existing = findProjectRow(db, name);
  if (existing) {
    ensureProjectDirs(vaultRoot, slugify(existing.name));
    const mapped = mapProjectRow(existing);
    if (mapped.projectType === 'unclassified') {
      throw new Error(`Project "${mapped.name}" is legacy-unclassified; use classify_project before typed work`);
    }
    if (mapped.projectType !== validated.projectType) {
      throw new Error(`Project "${mapped.name}" already exists as ${mapped.projectType}`);
    }
    return mapProjectRow(existing);
  }

  const defaults = getOpenLoopInstallationDefaults(db);
  const ownerActorUid = validated.ownerActorUid || defaults.actor.actorUid;
  const authorizationPolicyId = validated.authorizationPolicyId || defaults.authorizationPolicyUid;
  const evidencePolicyId = validated.evidencePolicyId || defaults.evidencePolicyUid;
  if (!getAuthorizationPolicy(db, authorizationPolicyId)) {
    throw new Error(`Authorization policy not found: ${authorizationPolicyId}`);
  }
  if (!getEvidencePolicy(db, evidencePolicyId)) {
    throw new Error(`Evidence policy not found: ${evidencePolicyId}`);
  }

  db.insert(projects)
    .values({
      name,
      description: validated.description || null,
      projectUid: generateProjectUid(),
      projectType: validated.projectType,
      lifecycleState: 'shadow',
      authorizationPolicyId,
      evidencePolicyId,
      classificationVersion: 1,
      classifiedByActorUid: ownerActorUid,
      classifiedAt: timestamp,
      version: 1,
      canonicalRoot: validated.projectType === 'work_project' ? validated.canonicalRoot! : null,
      repositoryUrl: validated.repositoryUrl || null,
      defaultBranch: validated.defaultBranch || null,
      ownerActorUid,
      ownerRole: validated.ownerRole || null,
      memoryPurpose: validated.projectType === 'brain_context' ? validated.memoryPurpose! : null,
      typeConfigJson: JSON.stringify(validated.typeConfig),
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .onConflictDoNothing()
    .run();

  ensureProjectDirs(vaultRoot, slugify(name));

  const row = db.select().from(projects).where(eq(projects.name, name)).get();
  return mapProjectRow(row!);
}

/**
 * Ensure a project exists (create if not). Matches by slug so casing variants
 * collapse to a single row. Returns the canonical project name to use for
 * downstream writes (e.g. memory_items.project).
 */
export function ensureProject(
  db: DB,
  vaultRoot: string,
  name: string,
): string {
  const existing = findProjectRow(db, name);
  if (existing) {
    ensureProjectDirs(vaultRoot, slugify(existing.name));
    return existing.name;
  }

  createLegacyUnclassifiedProject(db, vaultRoot, name);
  return name;
}

function createLegacyUnclassifiedProject(
  db: DB,
  vaultRoot: string,
  name: string,
): Project {
  const timestamp = now();
  db.insert(projects)
    .values({
      name,
      description: null,
      projectUid: null,
      projectType: null,
      lifecycleState: null,
      authorizationPolicyId: null,
      evidencePolicyId: null,
      classificationVersion: 0,
      classifiedByActorUid: null,
      classifiedAt: null,
      version: 0,
      canonicalRoot: null,
      repositoryUrl: null,
      defaultBranch: null,
      ownerActorUid: null,
      ownerRole: null,
      memoryPurpose: null,
      typeConfigJson: '{}',
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .onConflictDoNothing()
    .run();
  ensureProjectDirs(vaultRoot, slugify(name));
  const row = db.select().from(projects).where(eq(projects.name, name)).get();
  return mapProjectRow(row!);
}

/**
 * List all projects with memory counts and relationships.
 */
export function listProjects(db: DB): Project[] {
  const rows = db.select().from(projects).all();
  const allRelationships = db.select().from(projectRelationships).all();

  return rows.map((row) => {
    const countResult = db
      .select({ count: sql<number>`count(*)` })
      .from(memoryItems)
      .where(eq(memoryItems.project, row.name))
      .get();

    const relationships = allRelationships
      .filter((r) => r.sourceProject === row.name || r.targetProject === row.name)
      .map(mapRelationshipRow);

    return {
      ...mapProjectRow(row),
      memoryCount: countResult?.count || 0,
      relationships,
    };
  });
}

/**
 * Per-project activity momentum for the Overview "Project radar" panel.
 * Compares memory creation in the trailing 7 days against the preceding 7
 * days, plus the most recent activity timestamp. Pure read-only aggregation
 * over `memory_items.created_at` — no schema change, no writes.
 */
export function getProjectsMomentum(db: DB, referenceDate?: Date): ProjectMomentum[] {
  const now = referenceDate ?? new Date();
  const last7Cutoff = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const prior7Cutoff = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString();
  const inactiveCutoff = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString();

  const projectRows = db.select().from(projects).all();

  return projectRows.map((row) => {
    const stats = db
      .select({
        last7d: sql<number>`SUM(CASE WHEN ${memoryItems.createdAt} >= ${last7Cutoff} THEN 1 ELSE 0 END)`,
        prior7d: sql<number>`SUM(CASE WHEN ${memoryItems.createdAt} >= ${prior7Cutoff} AND ${memoryItems.createdAt} < ${last7Cutoff} THEN 1 ELSE 0 END)`,
        lastActivityAt: sql<string | null>`MAX(${memoryItems.createdAt})`,
      })
      .from(memoryItems)
      .where(eq(memoryItems.project, row.name))
      .get();

    const last7dCount = Number(stats?.last7d ?? 0);
    const prior7dCount = Number(stats?.prior7d ?? 0);
    const delta = last7dCount - prior7dCount;
    const lastActivityAt = stats?.lastActivityAt ?? null;

    let direction: ProjectMomentumDirection;
    if (!lastActivityAt || lastActivityAt < inactiveCutoff) {
      direction = 'inactive';
    } else if (delta > 0) {
      direction = 'up';
    } else if (delta < 0) {
      direction = 'down';
    } else {
      direction = 'flat';
    }

    return {
      name: row.name,
      last7dCount,
      prior7dCount,
      delta,
      direction,
      lastActivityAt,
    };
  });
}

/**
 * Get a single project by name or ID, whatever the casing. Includes
 * relationships.
 */
export function getProject(db: DB, identifier: string): Project | null {
  const row = findProjectRow(db, identifier);
  return row ? withRelationships(db, row) : null;
}

/** Like getProject, but an unknown project is an error that names the closest ones. */
export function requireProject(db: DB, identifier: string): Project {
  return withRelationships(db, requireProjectRow(db, identifier));
}

function withRelationships(db: DB, row: ProjectRow): Project {
  return {
    ...mapProjectRow(row),
    relationships: listProjectRelationships(db, row.name),
  };
}

/**
 * Update the description on an existing project (matched by slug).
 * Returns the updated row, or null if no match.
 */
export function updateProjectDescription(
  db: DB,
  name: string,
  description: string | null,
): Project | null {
  const existing = findProjectRow(db, name);
  if (!existing) return null;

  db.update(projects)
    .set({ description, updatedAt: now() })
    .where(eq(projects.id, existing.id))
    .run();

  const refreshed = db.select().from(projects).where(eq(projects.id, existing.id)).get();
  return refreshed ? mapProjectRow(refreshed) : null;
}

// ---------------------------------------------------------------------------
// Project relationships
// ---------------------------------------------------------------------------

function isProjectLinkType(value: string): value is ProjectLinkType {
  return (PROJECT_LINK_TYPES as readonly string[]).includes(value);
}

/**
 * List all relationships involving the given project (as either source or target).
 * Project name is slug-matched against the canonical row, so casing variants
 * resolve to the same set of relationships.
 */
export function listProjectRelationships(db: DB, projectName: string): ProjectRelationship[] {
  const canonical = findProjectRow(db, projectName);
  const target = canonical?.name ?? projectName;
  const rows = db
    .select()
    .from(projectRelationships)
    .where(
      or(
        eq(projectRelationships.sourceProject, target),
        eq(projectRelationships.targetProject, target),
      ),
    )
    .all();
  return rows.map(mapRelationshipRow);
}

/**
 * Add a relationship between two projects. Source/target are slug-resolved to
 * canonical names so a relationship survives casing drift on either side.
 * Idempotent on (source, target, link_type) — re-adding the same triple is a no-op.
 */
export function addProjectRelationship(
  db: DB,
  input: AddProjectRelationshipInput,
): ProjectRelationship {
  const sourceCanonical = requireProjectRow(db, input.sourceProject).name;
  const targetCanonical = requireProjectRow(db, input.targetProject).name;

  if (sourceCanonical === targetCanonical) {
    throw new Error(`A project cannot have a relationship to itself: ${sourceCanonical}`);
  }

  const existing = db
    .select()
    .from(projectRelationships)
    .where(
      and(
        eq(projectRelationships.sourceProject, sourceCanonical),
        eq(projectRelationships.targetProject, targetCanonical),
        eq(projectRelationships.linkType, input.linkType),
      ),
    )
    .get();
  if (existing) return mapRelationshipRow(existing);

  const timestamp = now();
  db.insert(projectRelationships)
    .values({
      sourceProject: sourceCanonical,
      targetProject: targetCanonical,
      linkType: input.linkType,
      note: input.note ?? null,
      confidence: input.confidence ?? null,
      createdBy: input.createdBy,
      createdAt: timestamp,
    })
    .run();

  const inserted = db
    .select()
    .from(projectRelationships)
    .where(
      and(
        eq(projectRelationships.sourceProject, sourceCanonical),
        eq(projectRelationships.targetProject, targetCanonical),
        eq(projectRelationships.linkType, input.linkType),
      ),
    )
    .get();
  return mapRelationshipRow(inserted!);
}

/**
 * Remove a project relationship by id. Returns true if a row was deleted.
 */
export function removeProjectRelationship(db: DB, id: number): boolean {
  const before = db.select().from(projectRelationships).where(eq(projectRelationships.id, id)).get();
  if (!before) return false;
  db.delete(projectRelationships).where(eq(projectRelationships.id, id)).run();
  return true;
}

function mapProjectRow(row: typeof projects.$inferSelect): Project {
  return {
    id: row.id,
    name: row.name,
    slug: slugify(row.name),
    description: row.description,
    projectUid: row.projectUid,
    projectType: row.projectType === 'work_project' || row.projectType === 'brain_context'
      ? row.projectType
      : 'unclassified',
    lifecycleState: isProjectLifecycleState(row.lifecycleState) ? row.lifecycleState : null,
    authorizationPolicyId: row.authorizationPolicyId,
    evidencePolicyId: row.evidencePolicyId,
    classificationVersion: row.classificationVersion,
    classifiedByActorUid: row.classifiedByActorUid,
    classifiedAt: row.classifiedAt,
    version: row.version,
    canonicalRoot: row.canonicalRoot,
    repositoryUrl: row.repositoryUrl,
    defaultBranch: row.defaultBranch,
    ownerActorUid: row.ownerActorUid,
    ownerRole: row.ownerRole,
    memoryPurpose: row.memoryPurpose,
    typeConfig: parseProjectTypeConfig(row.typeConfigJson),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function isProjectLifecycleState(
  value: string | null,
): value is NonNullable<Project['lifecycleState']> {
  return value === 'legacy_cleanup'
    || value === 'shadow'
    || value === 'gate_ready'
    || value === 'gate_active'
    || value === 'suspended';
}

function parseProjectTypeConfig(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch {
    return {};
  }
}

function mapRelationshipRow(row: typeof projectRelationships.$inferSelect): ProjectRelationship {
  const linkType: ProjectLinkType = isProjectLinkType(row.linkType) ? row.linkType : 'related_to';
  return {
    id: row.id,
    sourceProject: row.sourceProject,
    targetProject: row.targetProject,
    linkType,
    note: row.note,
    confidence: row.confidence,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}
