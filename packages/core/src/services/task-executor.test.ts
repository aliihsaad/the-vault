import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getRawDatabase } from '../database/connection.js';
import type { VaultTask } from '../types/index.js';
import { Vault } from '../vault.js';
import { TaskExecutor, type TaskExecutorOptions } from './task-executor.js';

describe('background task runner', () => {
  let root: string;
  let vault: Vault;
  let executor: TaskExecutor | null = null;
  let modelCalls: number;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vault-runner-'));
    vault = new Vault(root);
    vault.initialize();
    vault.createProject({ name: 'Runner', projectType: 'work_project', description: 'Runner tests', canonicalRoot: root });
    modelCalls = 0;
  });

  afterEach(() => {
    executor?.stop();
    executor = null;
    vi.restoreAllMocks();
    vault.reset();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  function queueTask(title = 'Summarize'): VaultTask {
    return vault.createTask({ createdBy: 'test', title, taskType: 'summarize', project: 'Runner', prompt: 'Summarize this.' });
  }

  function createExecutor(options: Partial<TaskExecutorOptions> = {}, reply: () => string | Promise<string> = () => 'done'): TaskExecutor {
    executor = new TaskExecutor({
      vault,
      getApiKey: () => 'test-key',
      emitEvent: () => {},
      pollIntervalMs: 10,
      createClient: () => ({
        complete: async () => {
          modelCalls += 1;
          return { text: await reply(), model: 'test-model' };
        },
        generateImage: async () => { throw new Error('not used'); },
      }),
      ...options,
    });
    return executor;
  }

  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it('leaves the queue alone while another process is running it', async () => {
    const task = queueTask();
    vault.claimTaskRunner('other');
    const runner = createExecutor();
    runner.start();

    await wait(60);
    expect(vault.getTask(task.taskUid)?.status).toBe('pending');
    expect(runner.getStatus().idleReason).toBe('Another Vault process is running the tasks.');

    vault.releaseTaskRunner('other');
    await vi.waitFor(() => expect(vault.getTask(task.taskUid)?.status).toBe('completed'));
    expect(runner.getStatus().idleReason).toBeNull();
  });

  it('leaves the tasks of held-back projects waiting, whatever the case of the name', async () => {
    vault.createProject({ name: 'Client Work', projectType: 'work_project', description: 'Private', canonicalRoot: root });
    vault.setSetting('background_tasks_held_projects', ['client work']);
    const held = vault.createTask({ createdBy: 'test', title: 'Held', taskType: 'summarize', project: 'Client Work', prompt: 'Private text.', priority: 'urgent' });
    const other = queueTask();
    createExecutor().start();

    await vi.waitFor(() => expect(vault.getTask(other.taskUid)?.status).toBe('completed'));
    await wait(60);
    expect(vault.getTask(held.taskUid)?.status).toBe('pending');
    expect(modelCalls).toBe(1);

    vault.setSetting('background_tasks_held_projects', []);
    await vi.waitFor(() => expect(vault.getTask(held.taskUid)?.status).toBe('completed'));
  });

  it('does not review a held-back project after a save', async () => {
    vault.setSetting('agent.project_maintenance.enabled', true);
    vault.setSetting('background_tasks_held_projects', ['runner']);
    expect(await vault.executeProjectReview('Runner')).toMatchObject({ skipped: true, skipReason: 'held_back' });

    vault.setSetting('background_tasks_held_projects', []);
    expect(await vault.executeProjectReview('Runner')).not.toMatchObject({ skipReason: 'held_back' });
  });

  it('keeps the role during a long task and gives it up when stopped', async () => {
    queueTask();
    let finish = (_text: string) => {};
    const runner = createExecutor({}, () => new Promise<string>((resolve) => { finish = resolve; }));
    runner.start();
    await vi.waitFor(() => expect(modelCalls).toBe(1));

    const role = vault.getSetting('task_runner') as { holder: string; seenAt: number };
    vault.setSetting('task_runner', { ...role, seenAt: role.seenAt - 100_000 });
    await wait(60);
    expect(vault.claimTaskRunner('other', Date.now() + 100_000).granted).toBe(false);

    finish('done');
    runner.stop();
    expect(vault.claimTaskRunner('other').granted).toBe(true);
  });

  it('keeps tasks pending while no AI provider is configured', async () => {
    const task = queueTask();
    const runner = createExecutor({ getApiKey: () => '' });
    runner.start();

    await wait(60);
    expect(vault.getTask(task.taskUid)).toMatchObject({ status: 'pending', retryCount: 0 });
    expect(runner.getStatus().idleReason).toContain('OpenRouter is not configured');
  });

  it('pauses when different tasks fail in a row instead of failing the whole queue', async () => {
    const tasks = [queueTask('One'), queueTask('Two'), queueTask('Three')];
    const runner = createExecutor({}, () => { throw new Error('provider is down'); });
    runner.start();

    await vi.waitFor(() => expect(runner.getStatus().idleReason).toContain('Waiting'));
    await wait(100);

    expect(runner.getStatus().failedCount).toBe(2);
    expect(tasks.map((task) => vault.getTask(task.taskUid)))
      .toMatchObject([{ status: 'pending', retryCount: 1 }, { status: 'pending', retryCount: 1 }, { status: 'pending', retryCount: 0 }]);
  });

  it('works through the other tasks while one keeps failing, and tries that one again later', async () => {
    const bad = vault.createTask({
      createdBy: 'test',
      title: 'Bad', taskType: 'summarize', project: 'Runner', prompt: 'BAD', priority: 'urgent', maxRetries: 10,
    });
    const others = [queueTask('One'), queueTask('Two'), queueTask('Three')];
    let failures = 0;
    const complete = async ({ userPrompt }: { userPrompt: string }) => {
      if (userPrompt.includes('BAD')) {
        failures += 1;
        throw new Error('prompt rejected');
      }
      return { text: 'done', model: 'test-model' };
    };
    const runner = createExecutor({ createClient: () => ({ complete, generateImage: async () => { throw new Error('not used'); } }) });
    runner.start();

    await vi.waitFor(() => expect(others.map((task) => vault.getTask(task.taskUid)?.status)).toEqual(['completed', 'completed', 'completed']));
    await wait(60);
    expect(runner.getStatus().idleReason).toBeNull();
    expect(vault.getTask(bad.taskUid)).toMatchObject({ status: 'pending', retryCount: 1 });
    const failuresBefore = failures;

    getRawDatabase()!.prepare('UPDATE tasks SET updated_at = ? WHERE task_uid = ?')
      .run(new Date(Date.now() - 61_000).toISOString(), bad.taskUid);
    await vi.waitFor(() => expect(vault.getTask(bad.taskUid)?.retryCount).toBe(2));
    expect(failures).toBeGreaterThan(failuresBefore);
  });

  it('is turned off and on for every process by Stop and Start', async () => {
    const app = createExecutor();
    const other = createExecutor();
    app.start();
    other.start();

    expect(app.turnOff().running).toBe(false);
    const task = queueTask();
    await wait(80);
    expect(vault.getTask(task.taskUid)?.status).toBe('pending');
    expect(other.getStatus()).toMatchObject({ running: false, idleReason: 'Background tasks are turned off.' });

    expect(app.turnOn().running).toBe(true);
    await vi.waitFor(() => expect(vault.getTask(task.taskUid)?.status).toBe('completed'));
    app.stop();
  });

  it('makes no AI calls while AI enrichment is turned off in Settings', async () => {
    vault.setEnrichmentClient({ isAvailable: () => true, complete: async () => ({ text: '[]', model: 'm' }) } as never);
    try {
      expect(vault.isEnrichmentAvailable()).toBe(true);
      vault.setSetting('enrichment_enabled', false);
      const task = queueTask();
      const runner = createExecutor();
      runner.start();
      await wait(60);

      expect(modelCalls).toBe(0);
      expect(vault.getTask(task.taskUid)?.status).toBe('pending');
      expect(runner.getStatus().idleReason).toBe('AI enrichment is turned off in Settings.');
      expect(vault.isEnrichmentAvailable()).toBe(false);

      vault.setSetting('enrichment_enabled', true);
      await vi.waitFor(() => expect(vault.getTask(task.taskUid)?.status).toBe('completed'));
    } finally {
      vault.setEnrichmentClient(null);
    }
  });

  describe('memory clean-up', () => {
    it('runs without an AI provider, once an hour across all processes', async () => {
      const cleanUp = vi.spyOn(vault, 'executeStaleArchival');
      const suggest = vi.spyOn(vault, 'suggestPromotions');
      const first = createExecutor({ getApiKey: () => '' });
      const second = createExecutor({ getApiKey: () => '' });
      first.start();
      second.start();
      await wait(80);
      expect(cleanUp).toHaveBeenCalledTimes(1);
      expect(suggest).toHaveBeenCalledTimes(1);

      vault.setSetting('memory_clean_up_at', Date.now() - 61 * 60_000);
      await vi.waitFor(() => expect(cleanUp).toHaveBeenCalledTimes(2));
      first.stop();
    });

    it('follows its own switch when background tasks are turned off', async () => {
      vault.setSetting('background_tasks_enabled', false);
      const cleanUp = vi.spyOn(vault, 'executeStaleArchival');
      const suggest = vi.spyOn(vault, 'suggestPromotions');
      createExecutor().start();
      await vi.waitFor(() => expect(cleanUp).toHaveBeenCalledTimes(1));
      expect(suggest).not.toHaveBeenCalled();
    });
  });

  describe('held-back projects', () => {
    let prompts: string;

    beforeEach(() => {
      prompts = '';
      vault.createProject({ name: 'Private', projectType: 'work_project', description: 'Private', canonicalRoot: root });
    });

    function startRecording(): TaskExecutor {
      const complete = async ({ userPrompt }: { userPrompt: string }) => {
        prompts += userPrompt;
        return { text: 'done', model: 'test-model' };
      };
      const runner = createExecutor({ createClient: () => ({ complete, generateImage: async () => { throw new Error('not used'); } }) });
      runner.start();
      return runner;
    }

    function saveNote(project: string, title: string, summary: string, relatedItemIds: string[] = []): string {
      return vault.saveMemory({
        title, project, memoryType: 'summary', subject: title, summary, relatedItemIds, sourceApp: 'codex',
      }).item.itemUid;
    }

    it('are recognised in any case, with accents and umlauts too', async () => {
      vault.createProject({ name: 'Büro Équipe Straße', projectType: 'work_project', description: 'Private', canonicalRoot: root });
      const secret = saveNote('Büro Équipe Straße', 'Payroll', 'SECRETMARK numbers.');
      const held = vault.createTask({ createdBy: 'test', title: 'Held', taskType: 'summarize', project: 'Büro Équipe Straße', prompt: 'SECRETMARK' });
      const naming = vault.createTask({ createdBy: 'test', title: 'Check', taskType: 'summarize', project: 'Runner', prompt: `Summarize ${secret}.` });
      const allowed = queueTask();
      // The second name spells its accents as separate characters, as macOS does.
      vault.setSetting('background_tasks_held_projects', ['BÜRO ÉQUIPE STRASSE'.normalize('NFD')]);
      startRecording();

      await vi.waitFor(() => expect(vault.getTask(allowed.taskUid)?.status).toBe('completed'));
      await wait(60);
      expect(vault.getTask(held.taskUid)?.status).toBe('pending');
      expect(vault.getTask(naming.taskUid)?.status).toBe('pending');
      expect(prompts).not.toContain('SECRETMARK');
    });

    it('are recognised when a task writes the UID in another case', async () => {
      const secret = saveNote('Private', 'Payroll', 'SECRETMARK numbers.');
      vault.setSetting('background_tasks_held_projects', ['Private']);
      const naming = vault.createTask({ createdBy: 'test', title: 'Check', taskType: 'summarize', project: 'Runner', prompt: `Summarize ${secret.toLowerCase()}.` });
      const allowed = queueTask();
      startRecording();

      await vi.waitFor(() => expect(vault.getTask(allowed.taskUid)?.status).toBe('completed'));
      await wait(60);
      expect(vault.getTask(naming.taskUid)?.status).toBe('pending');
      expect(prompts).not.toContain('SECRETMARK');
    });

    it('keeps a summary waiting that mixes in one of their memories', async () => {
      const open = saveNote('Runner', 'Public note', 'Nothing special.');
      const secret = saveNote('Private', 'Payroll', 'SECRETMARK numbers.');
      vault.setSetting('background_tasks_held_projects', ['private']);
      const mixed = vault.requestClusterSummary({ itemUids: [open, secret], createdBy: 'test' })!;
      const allowed = vault.requestClusterSummary({ itemUids: [open], createdBy: 'test' })!;
      startRecording();

      await vi.waitFor(() => expect(vault.getTask(allowed.taskUid)?.status).toBe('completed'));
      await wait(60);
      expect(mixed.project).toBe('Runner');
      expect(vault.getTask(mixed.taskUid)?.status).toBe('pending');
      expect(prompts).not.toContain('SECRETMARK');
    });

    it('keeps a task waiting whose prompt names one of their memories', async () => {
      const secret = saveNote('Private', 'Payroll', 'SECRETMARK numbers.');
      vault.setSetting('background_tasks_held_projects', ['Private']);
      const naming = vault.createTask({ createdBy: 'test', title: 'Check', taskType: 'summarize', project: 'Runner', prompt: `Summarize ${secret}.` });
      const allowed = queueTask();
      startRecording();

      await vi.waitFor(() => expect(vault.getTask(allowed.taskUid)?.status).toBe('completed'));
      await wait(60);
      expect(vault.getTask(naming.taskUid)?.status).toBe('pending');
      expect(prompts).not.toContain('SECRETMARK');
    });

    it('leaves their memories out of the context of other tasks that link to them', async () => {
      const secret = saveNote('Private', 'Payroll', 'SECRETMARK numbers.');
      saveNote('Runner', 'Rocket schedule', 'LINKMARK rocket schedule.', [secret]);
      const before = vault.createTask({ createdBy: 'test', title: 'Rocket schedule', taskType: 'summarize', project: 'Runner', prompt: 'Explain the rocket schedule.' });
      startRecording();
      await vi.waitFor(() => expect(vault.getTask(before.taskUid)?.status).toBe('completed'));
      expect(prompts).toContain('SECRETMARK');

      vault.setSetting('background_tasks_held_projects', ['Private']);
      prompts = '';
      const after = vault.createTask({ createdBy: 'test', title: 'Rocket schedule', taskType: 'summarize', project: 'Runner', prompt: 'Explain the rocket schedule.' });
      await vi.waitFor(() => expect(vault.getTask(after.taskUid)?.status).toBe('completed'));
      expect(prompts).toContain('LINKMARK');
      expect(prompts).not.toContain('SECRETMARK');
    });

    it('stay held back when merged into another project', async () => {
      vault.setSetting('background_tasks_held_projects', ['private']);
      const held = vault.createTask({ createdBy: 'test', title: 'Held', taskType: 'summarize', project: 'Private', prompt: 'SECRETMARK numbers.' });
      const merged = vault.mergeProject({ sourceProject: 'Private', targetProject: 'Runner', actor: vault.userActor('desktop') });
      startRecording();
      await wait(80);

      expect(merged.becomesHeldBack).toBe(true);
      expect(vault.getSetting('background_tasks_held_projects')).toEqual(['private', 'Runner']);
      expect(vault.getTask(held.taskUid)).toMatchObject({ status: 'pending', project: 'Runner' });
      expect(prompts).toBe('');
    });

    it('do not hold back anything else when other projects are merged', () => {
      vault.setSetting('background_tasks_held_projects', ['Private']);
      vault.createProject({ name: 'Third', projectType: 'work_project', description: 'Third', canonicalRoot: root });
      expect(vault.mergeProject({ sourceProject: 'Third', targetProject: 'Runner', actor: vault.userActor('desktop') }).becomesHeldBack).toBe(false);
      expect(vault.getSetting('background_tasks_held_projects')).toEqual(['Private']);
    });
  });

  it('tags a memory without recalling, and so using, other memories', async () => {
    const other = vault.saveMemory({
      title: 'Release checklist', project: 'Runner', memoryType: 'summary', subject: 'release checklist',
      summary: 'Steps for a release.', tags: ['release', 'checklist', 'steps'], keywords: ['release', 'checklist', 'steps'], sourceApp: 'codex',
    }).item;
    const task = vault.createTask({
      createdBy: 'test',
      title: 'Organize: Release checklist', taskType: 'organize', project: 'Runner',
      prompt: 'Suggest tags for the release checklist.', context: { dutyType: 'post_save_organize' },
    });
    const otherCalls: string[] = [];
    const complete = async ({ systemPrompt }: { systemPrompt: string }) => {
      otherCalls.push(systemPrompt);
      return { text: '[]', model: 'recall-model' };
    };
    vault.setEnrichmentClient({ isAvailable: () => true, complete } as never);

    try {
      createExecutor().start();
      await vi.waitFor(() => expect(vault.getTask(task.taskUid)?.status).toBe('completed'));
    } finally {
      vault.setEnrichmentClient(null);
    }

    expect(modelCalls).toBeGreaterThan(0);
    // Saving a memory asks for tag suggestions too; only recall must stay out.
    expect(otherCalls.filter((prompt) => /relevance of each memory|recalled memory items/.test(prompt))).toEqual([]);
    expect(getRawDatabase()!.prepare('SELECT access_count FROM memory_items WHERE item_uid = ?').get(other.itemUid))
      .toEqual({ access_count: 0 });
  });

  it('does not look up the provider key on every check', async () => {
    const getApiKey = vi.fn(() => 'test-key');
    const runner = createExecutor({ getApiKey });
    runner.start();
    await wait(100);
    expect(getApiKey).toHaveBeenCalledTimes(1);
  });

  it('starts by itself after a delay, unless stopped first', async () => {
    const task = queueTask();
    const runner = createExecutor();
    runner.startAfter(20);
    runner.stop();
    await wait(60);
    expect(vault.getTask(task.taskUid)?.status).toBe('pending');

    runner.startAfter(20);
    await vi.waitFor(() => expect(vault.getTask(task.taskUid)?.status).toBe('completed'));
  });

  it('keeps going when the database fails while a failed task is being recorded', async () => {
    const broken = queueTask('Broken');
    vi.spyOn(vault, 'retryTask').mockImplementationOnce(() => { throw new Error('database is locked'); });
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);

    try {
      const runner = createExecutor({}, () => { throw new Error('provider is down'); });
      runner.start();
      await vi.waitFor(() => expect(runner.getStatus().lastError).toBe('database is locked'));
      await wait(20);
    } finally {
      process.off('unhandledRejection', unhandled);
    }

    expect(unhandled).not.toHaveBeenCalled();
    // Left as running: stale-task recovery puts it back in the queue later.
    expect(vault.getTask(broken.taskUid)?.status).toBe('running');
  });

  it('still runs tasks when the memory clean-up fails', async () => {
    const task = queueTask();
    vi.spyOn(vault, 'executeStaleArchival').mockImplementation(() => { throw new Error('cannot move file'); });
    createExecutor().start();
    await vi.waitFor(() => expect(vault.getTask(task.taskUid)?.status).toBe('completed'));
  });

  describe('runner role', () => {
    it('is held by one process at a time and passed on when released', () => {
      expect(vault.claimTaskRunner('a').granted).toBe(true);
      expect(vault.claimTaskRunner('b')).toEqual({ granted: false, reason: 'Another Vault process is running the tasks.' });
      expect(vault.claimTaskRunner('a').granted).toBe(true);

      vault.releaseTaskRunner('b');
      expect(vault.claimTaskRunner('b').granted).toBe(false);
      vault.releaseTaskRunner('a');
      expect(vault.claimTaskRunner('b').granted).toBe(true);
    });

    it('is taken over when its holder stopped responding', () => {
      const start = Date.parse('2026-12-24T10:00:00.000Z');
      expect(vault.claimTaskRunner('a', start).granted).toBe(true);
      expect(vault.claimTaskRunner('b', start + 60_000).granted).toBe(false);
      expect(vault.claimTaskRunner('b', start + 121_000).granted).toBe(true);
      expect(vault.claimTaskRunner('a', start + 122_000).granted).toBe(false);
    });

    it('does not write to the database on every check', () => {
      vault.claimTaskRunner('a');
      const changes = () => (getRawDatabase()!.prepare('SELECT total_changes() AS n').get() as { n: number }).n;
      const before = changes();
      vault.claimTaskRunner('a');
      vault.claimTaskRunner('b');
      expect(changes()).toBe(before);
    });

    it('is refused to everyone while background tasks are turned off', () => {
      vault.setSetting('background_tasks_enabled', false);
      expect(vault.claimTaskRunner('a')).toEqual({ granted: false, reason: 'Background tasks are turned off.' });
      vault.setSetting('background_tasks_enabled', true);
      expect(vault.claimTaskRunner('a').granted).toBe(true);
    });
  });
});

describe('memory lifecycle clean-up', () => {
  const DAY_MS = 24 * 60 * 60 * 1000;
  let root: string;
  let vault: Vault;
  let itemUid: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'vault-lifecycle-'));
    vault = new Vault(root);
    vault.initialize();
    vault.setSetting('agent.stale_archival.enabled', true);
    itemUid = vault.saveMemory({
      title: 'Old note', project: 'Lifecycle', memoryType: 'summary', subject: 'old', summary: 'old', sourceApp: 'codex',
    }).item.itemUid;
    age({ updated: 200, accessed: 200 });
  });

  afterEach(() => {
    vault.reset();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  function age(days: { updated: number; accessed: number }): void {
    const ago = (n: number) => new Date(Date.now() - n * DAY_MS).toISOString();
    getRawDatabase()!.prepare('UPDATE memory_items SET updated_at = ?, last_accessed_at = ? WHERE item_uid = ?')
      .run(ago(days.updated), ago(days.accessed), itemUid);
  }

  const status = () => (getRawDatabase()!.prepare('SELECT status FROM memory_items WHERE item_uid = ?')
    .get(itemUid) as { status: string }).status;

  it('lets a memory rest the full time at each stage, even if it was last opened long ago', () => {
    vault.executeStaleArchival();
    expect(status()).toBe('stale');
    vault.executeStaleArchival();
    expect(status()).toBe('stale');

    age({ updated: 31, accessed: 200 });
    vault.executeStaleArchival();
    expect(status()).toBe('archived');
    vault.executeStaleArchival();
    expect(status()).toBe('archived');
  });

  it('does not mark a recently edited memory stale', () => {
    age({ updated: 1, accessed: 200 });
    vault.executeStaleArchival();
    expect(status()).toBe('active');
  });

  it('does nothing when it is turned off in Settings', () => {
    vault.setSetting('agent.stale_archival.enabled', false);
    vault.executeStaleArchival();
    expect(status()).toBe('active');
  });

  it('uses the day counts from Settings', () => {
    vault.setSetting('agent.stale_archival.active_to_stale_days', 365);
    vault.executeStaleArchival();
    expect(status()).toBe('active');
  });
});
