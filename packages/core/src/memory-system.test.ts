import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { basename, dirname, join } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { eq } from 'drizzle-orm';
import { Vault } from './index.js';
import { getRawDatabase } from './database/connection.js';
import { memoryItems } from './database/schema.js';

describe('memory system', () => {
  let vaultRoot: string;
  let vault: Vault;
  let extractedNativeBindingDir: string | null = null;
  const previousNativeBinding = process.env.VAULT_BETTER_SQLITE3_NATIVE_BINDING;

  beforeAll(async () => {
    const cachedPrebuild = await findCachedBetterSqlitePrebuild();
    if (!cachedPrebuild) {
      return;
    }

    extractedNativeBindingDir = await mkdtemp(join(tmpdir(), 'vault-sqlite-native-'));
    execFileSync('tar', ['-xf', basename(cachedPrebuild), '-C', extractedNativeBindingDir.replace(/\\/g, '/')], {
      cwd: dirname(cachedPrebuild),
    });
    process.env.VAULT_BETTER_SQLITE3_NATIVE_BINDING = join(
      extractedNativeBindingDir,
      'build',
      'Release',
      'better_sqlite3.node',
    );
  });

  beforeEach(async () => {
    vaultRoot = await mkdtemp(join(tmpdir(), 'vault-memory-test-'));
    vault = new Vault(vaultRoot);
    vault.initialize();
    vault.createProject({
      name: 'Vault',
      projectType: 'work_project',
      description: 'Fixture project.',
      canonicalRoot: vaultRoot,
    });
  });

  afterEach(async () => {
    vault.close();
    await rm(vaultRoot, { recursive: true, force: true });
  });

  afterAll(async () => {
    if (previousNativeBinding === undefined) {
      delete process.env.VAULT_BETTER_SQLITE3_NATIVE_BINDING;
    } else {
      process.env.VAULT_BETTER_SQLITE3_NATIVE_BINDING = previousNativeBinding;
    }

    if (extractedNativeBindingDir) {
      try {
        await rm(extractedNativeBindingDir, { recursive: true, force: true });
      } catch {
        // Windows keeps native .node files locked for the lifetime of the process.
      }
    }
  });

  it('keeps the requested project and only suggests the one inferred from related file paths', () => {
    vault.createProject({ name: 'the-vault', projectType: 'work_project', description: 'Vault test project', canonicalRoot: vaultRoot });
    vault.createProject({ name: 'Social-Media-Manager-AI-Tool', projectType: 'work_project', description: 'Social test project', canonicalRoot: vaultRoot });

    const result = vault.saveMemory({
      title: 'Rewrote The Vault README',
      project: 'Social-Media-Manager-AI-Tool',
      memoryType: 'session',
      subject: 'The Vault README documentation overhaul',
      summary: 'Updated The Vault README with feature and setup guidance.',
      relatedFiles: ['C:/Users/Mini/Desktop/Projects/the-vault/README.md'],
      sourceApp: 'codex',
    });

    expect(result.item.project).toBe('Social-Media-Manager-AI-Tool');
    expect(result.vaultPath.replace(/\\/g, '/')).toContain('/projects/social-media-manager-ai-tool/sessions/');
    expect(result.projectSuggestion).toBe('the-vault');
    expect(result.message).toContain('the-vault');
  });

  it('never re-routes a brain memory that references a work project file', () => {
    vault.createProject({ name: 'LawYeah', projectType: 'work_project', description: 'Work test project', canonicalRoot: vaultRoot });
    vault.createProject({
      name: 'claude-code-brain',
      projectType: 'brain_context',
      description: 'Brain test project',
      memoryPurpose: 'Durable context.',
    });

    const result = vault.saveMemory({
      title: 'LawYeah: plans go outside the repo',
      project: 'claude-code-brain',
      memoryType: 'decision',
      subject: 'Plan location rule',
      summary: 'Implementation plans for LawYeah are saved outside the git repository.',
      relatedFiles: ['C:/Users/Mini/Desktop/LawYeah/CLAUDE.md'],
      sourceApp: 'claude',
    });

    expect(result.item.project).toBe('claude-code-brain');
    expect(result.projectSuggestion).toBe('LawYeah');
  });

  it('keeps the requested project when related file paths do not identify one project', () => {
    vault.createProject({ name: 'the-vault', projectType: 'work_project', description: 'Vault test project', canonicalRoot: vaultRoot });
    vault.createProject({ name: 'Social-Media-Manager-AI-Tool', projectType: 'work_project', description: 'Social test project', canonicalRoot: vaultRoot });

    const result = vault.saveMemory({
      title: 'Cross-project integration note',
      project: 'Social-Media-Manager-AI-Tool',
      memoryType: 'session',
      subject: 'integration note',
      summary: 'Saved a note that references files from more than one project.',
      relatedFiles: [
        'C:/Users/Mini/Desktop/Projects/the-vault/README.md',
        'C:/Users/Mini/Desktop/Projects/social-media-manager-ai-tool/README.md',
      ],
      sourceApp: 'codex',
    });

    expect(result.item.project).toBe('Social-Media-Manager-AI-Tool');
    expect(result.vaultPath.replace(/\\/g, '/')).toContain('/projects/social-media-manager-ai-tool/sessions/');
    expect(result.projectSuggestion).toBeNull();
  });

  it('merges memories into the kept item and rewrites references away from the archived item', () => {
    const keep = vault.saveMemory({
      title: 'Canonical sync guidance',
      project: 'Vault',
      memoryType: 'decision',
      subject: 'sync architecture guidance',
      summary: 'Use optimistic writes with deterministic conflict replay.',
      content: 'Primary guidance for conflict replay.',
      tags: ['sync', 'architecture'],
      keywords: ['sync', 'conflict'],
      sourceApp: 'codex',
    });

    const merge = vault.saveMemory({
      title: 'Older sync guidance',
      project: 'Vault',
      memoryType: 'summary',
      subject: 'sync architecture guidance',
      summary: 'Use optimistic writes and reconcile duplicate operations during replay.',
      content: 'Older field notes for the same guidance.',
      tags: ['sync'],
      keywords: ['replay'],
      sourceApp: 'codex',
    });

    const referencing = vault.saveMemory({
      title: 'Sync implementation note',
      project: 'Vault',
      memoryType: 'summary',
      subject: 'sync implementation note',
      summary: 'Implementation note tied to the older guidance.',
      relatedItemIds: [merge.item.itemUid],
      sourceApp: 'codex',
    });

    const result = vault.mergeMemoryItems(keep.item.itemUid, merge.item.itemUid);
    expect(result).not.toBeNull();
    expect(result?.archivedItem?.status).toBe('archived');
    expect(result?.updatedReferenceItemUids).toContain(referencing.item.itemUid);

    const keptDetail = vault.getMemoryDetail(keep.item.itemUid);
    const referencingDetail = vault.getMemoryDetail(referencing.item.itemUid);
    const mergedDetail = vault.getMemoryDetail(merge.item.itemUid);

    expect(keptDetail?.content).toContain('Older sync guidance');
    expect(referencingDetail?.relatedItemIds).toContain(keep.item.itemUid);
    expect(referencingDetail?.relatedItemIds).not.toContain(merge.item.itemUid);
    expect(mergedDetail?.status).toBe('archived');
  });

  it('archives stale low-signal items and only suggests promoting heavily used or referenced memories', () => {
    const stale = vault.saveMemory({
      title: 'Temporary migration scratchpad',
      project: 'Vault',
      memoryType: 'summary',
      subject: 'temporary migration note',
      summary: 'Short-lived scratchpad for migration sequencing.',
      sourceApp: 'codex',
    });

    const accessPromote = vault.saveMemory({
      title: 'Frequently reused debugging playbook',
      project: 'Vault',
      memoryType: 'summary',
      subject: 'debugging playbook',
      summary: 'Checklist for debugging local memory regressions.',
      sourceApp: 'codex',
    });

    const referencePromote = vault.saveMemory({
      title: 'Important adapter reference',
      project: 'Vault',
      memoryType: 'reference',
      subject: 'adapter reference',
      summary: 'Reference note used by several implementation memories.',
      sourceApp: 'codex',
    });

    vault.saveMemory({
      title: 'Reference consumer one',
      project: 'Vault',
      memoryType: 'summary',
      subject: 'consumer one',
      summary: 'Uses the adapter reference.',
      relatedItemIds: [referencePromote.item.itemUid],
      sourceApp: 'codex',
    });
    vault.saveMemory({
      title: 'Reference consumer two',
      project: 'Vault',
      memoryType: 'summary',
      subject: 'consumer two',
      summary: 'Also uses the adapter reference.',
      relatedItemIds: [referencePromote.item.itemUid],
      sourceApp: 'codex',
    });
    vault.saveMemory({
      title: 'Reference consumer three',
      project: 'Vault',
      memoryType: 'summary',
      subject: 'consumer three',
      summary: 'Another note using the adapter reference.',
      relatedItemIds: [referencePromote.item.itemUid],
      sourceApp: 'codex',
    });

    const db = (vault as unknown as { db: any }).db;
    db.update(memoryItems)
      .set({
        createdAt: '2025-01-01T00:00:00.000Z',
        updatedAt: '2025-01-01T00:00:00.000Z',
      })
      .where(eq(memoryItems.itemUid, stale.item.itemUid))
      .run();
    db.update(memoryItems)
      .set({
        useCount: 10,
      })
      .where(eq(memoryItems.itemUid, accessPromote.item.itemUid))
      .run();

    // Tiered lifecycle: active → stale → archived. Pass 1 transitions active
    // → stale because the item is past activeToStaleDays and lightly used.
    const pass1 = vault.executeStaleArchival(30);
    expect(pass1.staledItemUids).toContain(stale.item.itemUid);
    expect(vault.getMemoryDetail(stale.item.itemUid)?.status).toBe('stale');

    // Rewind access timestamps past staleToArchivedDays so pass 2 can archive it.
    // getMemoryDetail above intentionally refreshes lastAccessedAt.
    db.update(memoryItems)
      .set({
        updatedAt: '2025-01-02T00:00:00.000Z',
        lastAccessedAt: '2025-01-02T00:00:00.000Z',
      })
      .where(eq(memoryItems.itemUid, stale.item.itemUid))
      .run();
    const pass2 = vault.executeStaleArchival(30);
    expect(pass2.archivedItemUids).toContain(stale.item.itemUid);
    expect(vault.getMemoryDetail(stale.item.itemUid)?.status).toBe('archived');

    const suggestedUids = vault.suggestPromotions().flatMap((proposal) => proposal.evidenceItemUids);
    expect(suggestedUids.sort()).toEqual([accessPromote.item.itemUid, referencePromote.item.itemUid].sort());

    for (const { item } of [accessPromote, referencePromote]) {
      expect(vault.getMemoryDetail(item.itemUid)).toMatchObject({ status: 'active', promoted: false });
    }
  });

  it('expands recall with related memories and proactive same-project context', async () => {
    const anchor = vault.saveMemory({
      title: 'Sync race diagnosis',
      project: 'Vault',
      memoryType: 'summary',
      subject: 'sync race condition',
      summary: 'Detailed diagnosis of the sync race around duplicate writes and replay timing.',
      relatedItemIds: [],
      tags: ['sync', 'diagnosis'],
      keywords: ['sync', 'race'],
      sourceApp: 'codex',
    });

    const related = vault.saveMemory({
      title: 'Operator checklist note',
      project: 'Vault',
      memoryType: 'reference',
      subject: 'operator follow-up checklist',
      summary: 'Reference note linked from the anchor memory for follow-up review steps.',
      tags: ['checklist'],
      keywords: ['operator'],
      sourceApp: 'codex',
    });

    vault.updateMemory(anchor.item.itemUid, {
      relatedItemIds: [related.item.itemUid],
    });

    const promotedDecision = vault.saveMemory({
      title: 'Canonical sync decision',
      project: 'Vault',
      memoryType: 'decision',
      subject: 'sync strategy',
      summary: 'Canonical decision for deterministic sync conflict handling.',
      tags: ['sync', 'decision'],
      keywords: ['sync', 'conflict'],
      sourceApp: 'codex',
    });
    vault.promoteMemory(promotedDecision.item.itemUid);

    vault.saveMemory({
      title: 'Active sync plan',
      project: 'Vault',
      memoryType: 'plan',
      subject: 'sync improvements plan',
      summary: 'Active plan for sync hardening and replay validation.',
      status: 'active',
      tags: ['sync', 'plan'],
      keywords: ['sync', 'replay'],
      sourceApp: 'codex',
    });

    const pack = await vault.recallContext({
      project: 'Vault',
      subject: 'sync race condition',
      queryText: 'duplicate writes replay timing',
      limit: 3,
    });

    expect(pack.topMatches.some((match) => match.item.itemUid === anchor.item.itemUid)).toBe(true);
    expect(pack.related.map((item) => item.itemUid)).toContain(related.item.itemUid);
    expect(pack.topMatches.some((match) =>
      match.item.itemUid === related.item.itemUid && match.reasons.includes('related to Sync race diagnosis'),
    )).toBe(true);
    expect(
      pack.proactive.some((item) => item.itemUid === promotedDecision.item.itemUid)
      || pack.topMatches.some((match) => match.item.itemUid === promotedDecision.item.itemUid),
    ).toBe(true);
  });

  it('treats an explicit memory UID as a high-confidence recall signal', async () => {
    const target = vault.saveMemory({
      title: 'UID-targeted implementation handoff',
      project: 'Vault',
      memoryType: 'handoff',
      subject: 'quiet implementation detail',
      summary: 'This memory has intentionally generic copy so only its UID should identify it.',
      sourceApp: 'codex',
    });

    const distractor = vault.saveMemory({
      title: 'Promoted unrelated architecture decision',
      project: 'Vault',
      memoryType: 'decision',
      subject: 'unrelated promoted decision',
      summary: 'This promoted memory should not outrank an exact UID lookup.',
      priority: 'critical',
      sourceApp: 'codex',
    });
    vault.promoteMemory(distractor.item.itemUid);

    const pack = await vault.recallContext({
      queryText: `please recall ${target.item.itemUid}`,
      limit: 1,
    });

    expect(pack.topMatches[0]?.item.itemUid).toBe(target.item.itemUid);
    expect(pack.topMatches[0]?.reasons).toContain('exact memory UID match');
  });

  it('lists a requested memory of another project that did not fit the limit', async () => {
    const saveElsewhere = (title: string) => vault.saveMemory({
      title, project: 'Elsewhere', memoryType: 'summary', subject: 'note', summary: 'Generic copy.', sourceApp: 'codex',
    }).item.itemUid;
    const requested = [saveElsewhere('First'), saveElsewhere('Second')];

    const pack = await vault.recallContext({ project: 'Vault', queryText: requested.join(' and '), limit: 1 });
    const shown = [...pack.topMatches, ...(pack.crossProject ?? [])].map((match) => match.item.itemUid);
    expect(shown.sort()).toEqual(requested.sort());
  });

  describe('recall by a UID that is longer than generated ones', () => {
    function saveAs(itemUid: string, project: string): void {
      const saved = vault.saveMemory({
        title: `Note in ${project}`, project, memoryType: 'summary', subject: 'note', summary: 'Generic copy.', sourceApp: 'codex',
      });
      getRawDatabase()!.prepare('UPDATE memory_items SET item_uid = ? WHERE item_uid = ?').run(itemUid, saved.item.itemUid);
    }

    it('finds it when dashes follow, even if it is archived', async () => {
      saveAs('vm_xk9m2qTaskAgentPlan', 'Vault');
      vault.archiveMemory('vm_xk9m2qTaskAgentPlan');

      const pack = await vault.recallContext({ project: 'Vault', queryText: 'vm_xk9m2qTaskAgentPlan-- the handoff' });
      expect(pack.topMatches.map((match) => match.item.itemUid)).toEqual(['vm_xk9m2qTaskAgentPlan']);
    });

    it('prefers it over another UID that it begins with', async () => {
      saveAs('vm_xk9m2qTaskAgentPlan', 'Elsewhere');
      saveAs('vm_xk9m2qTaskAgentP', 'Vault');

      const recall = (queryText: string) => vault.recallContext({ project: 'Vault', queryText, limit: 1 });
      expect((await recall('vm_xk9m2qTaskAgentPlan')).topMatches[0]?.item.itemUid).toBe('vm_xk9m2qTaskAgentPlan');
      expect((await recall('vm_xk9m2qTaskAgentP')).topMatches[0]?.item.itemUid).toBe('vm_xk9m2qTaskAgentP');
    });
  });

  it('logs agent retrieval tools as recall activity only when explicitly requested', () => {
    const saved = vault.saveMemory({
      title: 'Agent recall telemetry note',
      project: 'Vault',
      memoryType: 'summary',
      subject: 'agent recall telemetry',
      summary: 'Verifies MCP read tools show up as recall activity without desktop self-noise.',
      tags: ['telemetry'],
      keywords: ['recall', 'activity'],
      sourceApp: 'codex',
    });

    vault.getLatest('Vault', 5);
    vault.getMemoryDetail(saved.item.itemUid);
    vault.getProjectBriefing('Vault', ['telemetry'], 5);
    expect(vault.getRecentLogs(20, { actionType: 'recall' })).toHaveLength(0);

    vault.getLatest('Vault', 5, { logActivity: true, sourceClient: 'mcp' });
    vault.getMemoryDetail(saved.item.itemUid, { logActivity: true, sourceClient: 'mcp' });
    vault.getProjectBriefing('Vault', ['telemetry'], 5, { logActivity: true, sourceClient: 'mcp' });

    const recallLogs = vault.getRecentLogs(10, { actionType: 'recall' });
    expect(recallLogs).toHaveLength(3);
    expect(recallLogs.map((log) => log.sourceClient)).toEqual(['mcp', 'mcp', 'mcp']);
    expect(recallLogs.map((log) => log.project)).toEqual(['Vault', 'Vault', 'Vault']);
    expect(recallLogs.map((log) => log.metadata?.recallKind).sort()).toEqual([
      'detail',
      'latest',
      'project_briefing',
    ]);
  });

  it('detects established duplicate projects with unrelated names from project-wide evidence', async () => {
    vault.createProject({
      name: 'Talabie AI Waiter',
      projectType: 'work_project',
      description: 'Voice-driven restaurant ordering and menu management with Supabase.',
      canonicalRoot: join(vaultRoot, 'talabie-waiter'),
    });
    vault.createProject({
      name: 'Dining Concierge Console',
      projectType: 'work_project',
      description: 'Restaurant voice assistant for menu selection, table orders, and kitchen tickets.',
      canonicalRoot: join(vaultRoot, 'dining-console'),
    });

    const sharedFiles = ['src/order-router.ts', 'src/menu-service.ts'];
    const saveRestaurantMemory = (
      project: string,
      index: number,
      title: string,
      summary: string,
    ) => vault.saveMemory({
      title,
      project,
      memoryType: index === 0 ? 'decision' : 'summary',
      subject: title,
      summary,
      tags: ['restaurant', 'menu', 'ordering', 'supabase'],
      keywords: ['restaurant', 'menu', 'ordering', 'waiter'],
      relatedFiles: sharedFiles,
      sourceApp: 'codex',
    });

    saveRestaurantMemory('Talabie AI Waiter', 0, 'Table order routing', 'Routes restaurant table orders through the AI waiter.');
    saveRestaurantMemory('Talabie AI Waiter', 1, 'Menu availability sync', 'Synchronizes menu availability and prices with Supabase.');
    saveRestaurantMemory('Talabie AI Waiter', 2, 'Kitchen ticket flow', 'Sends confirmed dining orders to the kitchen queue.');
    saveRestaurantMemory('Talabie AI Waiter', 3, 'Voice waiter intent', 'Maps guest speech to menu items and restaurant actions.');

    saveRestaurantMemory('Dining Concierge Console', 0, 'Guest order pipeline', 'Routes voice menu selections into restaurant table orders.');
    saveRestaurantMemory('Dining Concierge Console', 1, 'Supabase menu catalog', 'Keeps menu prices and availability synchronized in Supabase.');
    saveRestaurantMemory('Dining Concierge Console', 2, 'Kitchen queue delivery', 'Delivers confirmed waiter orders to the kitchen ticket queue.');
    saveRestaurantMemory('Dining Concierge Console', 3, 'Dining intent parser', 'Maps guest speech into menu item and restaurant commands.');
    saveRestaurantMemory('Dining Concierge Console', 4, 'Table session state', 'Tracks active dining table sessions for the voice waiter.');

    const review = await vault.executeProjectReview('Talabie AI Waiter', { force: true });
    const proposal = review.proposalsCreated.find((candidate) => candidate.proposalType === 'merge');

    expect(proposal?.payload).toEqual({
      type: 'merge',
      sourceProject: 'Talabie AI Waiter',
      targetProject: 'Dining Concierge Console',
    });
    expect(proposal?.confidence).toBeGreaterThanOrEqual(80);
    expect(proposal?.rationale).toMatch(/memory-topic overlap|shared file evidence/);
    expect(proposal?.evidenceItemUids).toHaveLength(4);
  });

  it('builds project briefings', () => {
    const first = vault.saveMemory({
      title: 'Project kickoff handoff',
      project: 'Vault',
      memoryType: 'handoff',
      subject: 'kickoff handoff',
      summary: 'Latest handoff for the Vault project.',
      sourceApp: 'codex',
    });
    const second = vault.saveMemory({
      title: 'Design summary',
      project: 'Vault',
      memoryType: 'summary',
      subject: 'design summary',
      summary: 'Summary of current design constraints.',
      sourceApp: 'codex',
    });
    const decision = vault.saveMemory({
      title: 'Important routing decision',
      project: 'Vault',
      memoryType: 'decision',
      subject: 'routing decision',
      summary: 'Important decision about task routing defaults.',
      tags: ['routing'],
      keywords: ['models'],
      sourceApp: 'codex',
    });
    vault.promoteMemory(decision.item.itemUid);

    const briefing = vault.getProjectBriefing('Vault', ['routing'], 5);
    expect(briefing.project).toBe('Vault');
    expect(briefing.promotedDecisions.map((item) => item.itemUid)).toContain(decision.item.itemUid);
    expect(briefing.recentHandoffs.map((item) => item.itemUid)).toContain(first.item.itemUid);
    expect(briefing.recentSummaries.map((item) => item.itemUid)).toContain(second.item.itemUid);
  });
});

async function findCachedBetterSqlitePrebuild(): Promise<string | null> {
  const expectedSuffix = `better-sqlite3-v12.9.0-node-v${process.versions.modules}-${process.platform}-${process.arch}.tar.gz`;
  const cacheDirs = [
    join(process.env.APPDATA || join(homedir(), 'AppData', 'Roaming'), 'npm-cache', '_prebuilds'),
    join(homedir(), '.npm', '_prebuilds'),
  ];

  for (const cacheDir of cacheDirs) {
    if (!existsSync(cacheDir)) {
      continue;
    }

    const entries = await readdir(cacheDir);
    const match = entries.find((entry) => entry.endsWith(expectedSuffix));
    if (match) {
      return join(cacheDir, match);
    }
  }

  return null;
}
