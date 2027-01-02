#!/usr/bin/env node
// ============================================================================
// Vault — CLI Test Harness
// Simple command-line interface for testing Vault operations.
// ============================================================================

import { createRequire } from 'node:module';
import { Command } from 'commander';
import chalk from 'chalk';
import { Vault, describeFileCheck, describeReports, isOpenLoop, MEMORY_TYPES, STATUS_VALUES, PRIORITY_VALUES, SOURCE_APPS, REPORT_STATUSES, type RecallCheck, type RecallMatch } from '@the-vault/core';

const program = new Command();
const vault = new Vault();

function fail(what: string, error: unknown): never {
  console.error(chalk.red(what), error instanceof Error ? error.message : error);
  process.exit(1);
}

function printMatches(heading: string, matches: RecallMatch[]): void {
  if (matches.length === 0) return;
  console.log(chalk.bold.cyan(`  ${heading}:`));
  for (const { item, score, reasons, replaces } of matches) {
    console.log(chalk.dim(`    • [${item.memoryType}] ${item.title} (${score}: ${reasons.join(', ')}) — ${item.summary.slice(0, 80)}`));
    if (replaces.length > 0) console.log(chalk.dim(`      replaces ${replaces.map(({ title }) => title).join(', ')}`));
  }
  console.log();
}

function printRecallCheck({ questions, strong, weak, none, unclear, reported }: RecallCheck): void {
  printReportedQuestions(reported);
  if (questions === 0) {
    console.log(chalk.yellow('The activity log has no questions to ask again.'));
    return;
  }
  const share = (count: number) => `${count} (${Math.round((count / questions) * 100)}%)`;
  console.log(chalk.green(`Asked ${questions} different questions from the activity log again:`));
  console.log(`  strong ${share(strong)}, weak ${share(weak)}, none ${share(none)}\n`);

  if (unclear.length === 0) return;
  console.log(chalk.bold.cyan('  Without a clear answer, the latest first:'));
  for (const { project, question, keywords, match, note } of unclear) {
    const asked = [question, keywords.length > 0 ? `(keywords: ${keywords.join(', ')})` : ''].filter(Boolean).join(' ');
    console.log(`    • [${match}] ${project ?? 'all projects'}: ${asked}`);
    console.log(chalk.dim(`      ${note}`));
  }
}

function printReportedQuestions({ right, wrong }: RecallCheck['reported']): void {
  if (right + wrong.length === 0) return;
  console.log(chalk.green(`Reported as answered wrongly: ${right} of ${right + wrong.length} are right now`));
  for (const { project, question, rightItemUid, firstItemUid } of wrong) {
    console.log(`    • ${project ?? 'all projects'}: ${question}`);
    console.log(chalk.dim(`      ${rightItemUid} should come first, but ${firstItemUid ? `${firstItemUid} does` : 'nothing was found'}`));
  }
  console.log();
}

program
  .name('vault')
  .description('Vault CLI — test harness for the AI memory operating system')
  .version(createRequire(import.meta.url)('../package.json').version);

// ============================================================================
// Command: init
// ============================================================================
program
  .command('init')
  .description('Initialize the Vault root directory and database')
  .action(() => {
    try {
      vault.initialize();
      console.log(chalk.green('✓ Vault initialized successfully'));
      console.log(chalk.dim(`  Root: ${vault.getVaultRoot()}`));

      const projects = vault.listProjects();
      console.log(chalk.dim(`  Projects: ${projects.length}`));

      const settings = vault.getAllSettings();
      console.log(chalk.dim(`  Settings: ${Object.keys(settings).length} configured`));

      vault.close();
    } catch (error) {
      fail('✗ Failed to initialize Vault:', error);
    }
  });

// ============================================================================
// Command: save
// ============================================================================
program
  .command('save')
  .description('Save a memory item')
  .requiredOption('-p, --project <project>', 'Project name')
  .requiredOption('-t, --type <type>', `Memory type: ${MEMORY_TYPES.join(', ')}`)
  .requiredOption('-s, --subject <subject>', 'Subject')
  .requiredOption('--summary <summary>', 'Summary')
  .option('--title <title>', 'Title (defaults to subject)')
  .option('-k, --keywords <keywords>', 'Comma-separated keywords')
  .option('--tags <tags>', 'Comma-separated tags')
  .option('--priority <priority>', `Priority: ${PRIORITY_VALUES.join(', ')}`)
  .option('--source <source>', `Source app: ${SOURCE_APPS.join(', ')}`)
  .option('--content <content>', 'Full content')
  .option('--next-steps <steps>', 'Comma-separated next steps')
  .option('--open-loop', 'Has to be finished later: keep it on the list of open loops until it is closed')
  .action((opts) => {
    try {
      vault.initialize();

      const result = vault.saveMemory({
        title: opts.title || opts.subject,
        project: opts.project,
        memoryType: opts.type,
        subject: opts.subject,
        summary: opts.summary,
        content: opts.content,
        keywords: opts.keywords ? opts.keywords.split(',').map((k: string) => k.trim()) : [],
        tags: opts.tags ? opts.tags.split(',').map((t: string) => t.trim()) : [],
        priority: opts.priority,
        sourceApp: opts.source,
        nextSteps: opts.nextSteps ? opts.nextSteps.split(',').map((s: string) => s.trim()) : [],
        openLoop: opts.openLoop,
      });

      console.log(chalk.green('✓ Memory saved'));
      console.log(chalk.dim(`  UID:  ${result.item.itemUid}`));
      console.log(chalk.dim(`  Path: ${result.vaultPath}`));
      console.log(chalk.dim(`  ${result.message}`));
      if (isOpenLoop(result.item)) console.log(chalk.dim('  It is an open loop until you close it.'));

      vault.close();
    } catch (error) {
      fail('✗ Save failed:', error);
    }
  });

// ============================================================================
// Command: find
// ============================================================================
program
  .command('find')
  .description('Find memory items')
  .option('-p, --project <project>', 'Filter by project')
  .option('-t, --type <type>', 'Filter by memory type')
  .option('-s, --subject <subject>', 'Filter by subject')
  .option('-k, --keywords <keywords>', 'Comma-separated keywords')
  .option('--tags <tags>', 'Comma-separated tags')
  .option('--status <status>', `Filter by status: ${STATUS_VALUES.join(', ')}, or promoted`)
  .option('-l, --limit <limit>', 'Max results', '10')
  .action((opts) => {
    try {
      vault.initialize();

      const results = vault.findMemory({
        project: opts.project,
        memoryType: opts.type,
        subject: opts.subject,
        keywords: opts.keywords ? opts.keywords.split(',').map((k: string) => k.trim()) : undefined,
        tags: opts.tags ? opts.tags.split(',').map((t: string) => t.trim()) : undefined,
        status: opts.status,
        limit: parseInt(opts.limit),
      });

      if (results.length === 0) {
        console.log(chalk.yellow('No memories found.'));
      } else {
        console.log(chalk.green(`Found ${results.length} memories:\n`));
        for (const item of results) {
          console.log(chalk.bold(`  ${item.title}`));
          console.log(chalk.dim(`    UID: ${item.itemUid} | Type: ${item.memoryType} | Project: ${item.project}`));
          console.log(chalk.dim(`    Subject: ${item.subject}`));
          console.log(chalk.dim(`    Summary: ${item.summary.slice(0, 100)}${item.summary.length > 100 ? '...' : ''}`));
          console.log(chalk.dim(`    Tags: ${item.tags.join(', ')} | Status: ${item.status} | Priority: ${item.priority}`));
          if (item.replacedBy) console.log(chalk.yellow(`    Replaced by: ${item.replacedBy.title} (${item.replacedBy.itemUid})`));
          console.log();
        }
      }

      vault.close();
    } catch (error) {
      fail('✗ Find failed:', error);
    }
  });

// ============================================================================
// Command: recall
// ============================================================================
program
  .command('recall')
  .description('Find the memories that answer a question, best first')
  .option('-p, --project <project>', 'Project context')
  .option('-s, --subject <subject>', 'Subject hint')
  .option('-k, --keywords <keywords>', 'Comma-separated keywords')
  .option('-q, --query <query>', 'Natural language query')
  .option('-l, --limit <limit>', 'Max results', '5')
  .action(async (opts) => {
    try {
      vault.initialize();

      const pack = await vault.recallContext({
        project: opts.project,
        subject: opts.subject,
        keywords: opts.keywords ? opts.keywords.split(',').map((k: string) => k.trim()) : undefined,
        queryText: opts.query,
        limit: parseInt(opts.limit),
      });

      if (pack.unknownProject) {
        const { name, closest } = pack.unknownProject;
        const suggestion = closest.length > 0 ? ` Did you mean ${closest.join(' or ')}?` : '';
        console.log(chalk.yellow(`There is no project named "${name}".${suggestion}`));
      }
      const strength = pack.match ? `${pack.match} match, ` : '';
      console.log(chalk.green(`Recall complete (${strength}${pack.totalCandidates} candidates, top score: ${pack.topScore}):\n`));

      if (pack.matchNote) console.log(chalk.yellow(`  ${pack.matchNote}\n`));

      printMatches('Best matches', pack.topMatches);
      printMatches('From other projects', pack.crossProject ?? []);

      vault.close();
    } catch (error) {
      fail('✗ Recall failed:', error);
    }
  });

// ============================================================================
// Command: recall-check
// ============================================================================
program
  .command('recall-check')
  .description('Ask the questions from the activity log again, and count how well they are answered')
  .option('-p, --project <project>', 'Only the questions asked in this project')
  .option('-l, --limit <limit>', 'How many different questions, the latest first', '200')
  .action((opts) => {
    try {
      const limit = Number(opts.limit);
      if (!Number.isInteger(limit) || limit < 1) throw new Error('--limit has to be a whole number of at least 1');
      vault.initialize();
      printRecallCheck(vault.checkRecall({ project: opts.project, limit }));
      vault.close();
    } catch (error) {
      fail('✗ Recall check failed:', error);
    }
  });

// ============================================================================
// Command: reports
// ============================================================================
program
  .command('reports')
  .description('Show what agents reported about Vault itself. Without a status, those the user wants fixed')
  .option('-s, --status <status>', REPORT_STATUSES.join(', '), 'accepted')
  .action((opts) => {
    try {
      const status = REPORT_STATUSES.find((value) => value === opts.status);
      if (!status) throw new Error(`--status has to be one of: ${REPORT_STATUSES.join(', ')}`);
      vault.initialize();
      console.log(describeReports(vault.listReports({ status: [status] })));
      vault.close();
    } catch (error) {
      fail('✗ Listing the reports failed:', error);
    }
  });

// ============================================================================
// Command: verify
// ============================================================================
program
  .command('verify')
  .description('Compare every memory with its Markdown file, and repair what differs')
  .action(async () => {
    try {
      vault.initialize();
      const result = await vault.checkMemoryFiles();

      console.log(chalk.bold.green(`\n  ${describeFileCheck(result)}\n`));
      for (const path of result.setAside) console.log(chalk.dim(`    Kept a copy: ${path}`));
      for (const { path, reason } of result.left) console.log(chalk.dim(`    Left alone: ${path}\n      ${reason}`));
      if (result.setAside.length + result.left.length > 0) console.log();

      vault.close();
    } catch (error) {
      fail('✗ Checking the files failed:', error);
    }
  });

// ============================================================================
// Command: status
// ============================================================================
program
  .command('status')
  .description('Show Vault status and statistics')
  .action(() => {
    try {
      vault.initialize();

      const projects = vault.listProjects();
      const memoryCount = projects.reduce((count, project) => count + (project.memoryCount ?? 0), 0);
      const logs = vault.getRecentLogs(10);

      console.log(chalk.bold.green('\n  Vault Status\n'));
      console.log(chalk.dim(`  Root:              ${vault.getVaultRoot()}`));
      console.log(chalk.dim(`  Total Memories:    ${memoryCount}`));
      console.log(chalk.dim(`  Projects:          ${projects.length}`));
      console.log();

      if (projects.length > 0) {
        console.log(chalk.bold('  Projects:'));
        for (const p of projects) {
          console.log(chalk.dim(`    • ${p.name} (${p.memoryCount || 0} memories)`));
        }
        console.log();
      }

      if (logs.length > 0) {
        console.log(chalk.bold('  Recent Activity:'));
        for (const log of logs.slice(0, 5)) {
          console.log(chalk.dim(`    ${log.timestamp} | ${log.actionType} | ${log.message || ''}`));
        }
        console.log();
      }

      vault.close();
    } catch (error) {
      fail('✗ Status check failed:', error);
    }
  });

program.parse();
