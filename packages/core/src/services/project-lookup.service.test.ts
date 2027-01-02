import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getDatabase, initializeSchema, resetConnection, type VaultDB } from '../database/connection.js';
import { OpenLoopServiceError } from './open-loop-errors.js';
import { findProjectRow, requireProjectRow } from './project-lookup.service.js';
import { createProject, ensureProject, getProject } from './project.service.js';

let db: VaultDB;
let workDir: string;

function work(name: string) {
  return createProject(db, workDir, {
    name,
    projectType: 'work_project',
    description: `${name} description`,
    canonicalRoot: `/projects/${name}`,
  });
}

beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), 'vault-project-lookup-'));
  const dbPath = join(workDir, 'vault.db');
  initializeSchema(dbPath);
  db = getDatabase(dbPath);
});

afterEach(() => {
  resetConnection();
  rmSync(workDir, { recursive: true, force: true });
});

describe('findProjectRow', () => {
  it('finds a project by name, casing variant, slug and ID', () => {
    const shop = work('Shop Api');
    for (const identifier of ['Shop Api', 'shop api', 'SHOP API', 'shop-api', '  Shop Api ', shop.projectUid!]) {
      expect(findProjectRow(db, identifier)?.name, identifier).toBe('Shop Api');
    }
    expect(findProjectRow(db, 'Shop')).toBeNull();
  });

  it('keeps names without Latin letters apart', () => {
    work('مشروع أ');
    work('مشروع ب');
    expect(findProjectRow(db, 'مشروع أ')?.name).toBe('مشروع أ');
    expect(findProjectRow(db, 'مشروع ب')?.name).toBe('مشروع ب');
    expect(findProjectRow(db, 'مشروع ج')).toBeNull();
    expect(findProjectRow(db, 'memory')).toBeNull();
  });

  it('saves to a new project instead of an unrelated one in the same script', () => {
    expect(ensureProject(db, workDir, 'متجر')).toBe('متجر');
    expect(ensureProject(db, workDir, 'مدونة')).toBe('مدونة');
    expect(getProject(db, 'متجر')?.name).toBe('متجر');
  });
});

describe('requireProjectRow', () => {
  it('names the closest projects when there is no match', () => {
    work('Shop');
    work('Portfolio');
    const attempt = () => requireProjectRow(db, 'Shpo');
    expect(attempt).toThrow(OpenLoopServiceError);
    expect(attempt).toThrow('Project not found: "Shpo". Did you mean "Shop"?');
    try {
      attempt();
    } catch (error) {
      expect((error as OpenLoopServiceError).code).toBe('PROJECT_NOT_FOUND');
      expect((error as OpenLoopServiceError).details).toEqual({ project: 'Shpo', closest: ['Shop'] });
    }
  });

  it('suggests nothing when nothing is close', () => {
    work('Shop');
    expect(() => requireProjectRow(db, 'Zebra')).toThrow(/^Project not found: "Zebra"\.$/);
  });
});
