#!/usr/bin/env node
// ============================================================================
// Vault — MCP Server Entry Point
// Exposes Vault tools over MCP using StdioServerTransport.
// ============================================================================

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { Vault, isOpenLoop, slugify, LOOP_QUIET_DAYS, MEMORY_TYPES, ROUTINE_TYPES, STATUS_INPUT_VALUES, PRIORITY_VALUES, SOURCE_APPS, PROPOSAL_STATUSES, PROPOSAL_TYPES, PROJECT_LINK_TYPES, OUTCOME_VALUES, MEMORY_CONTENT_MAX_CHARS, type MemoryItem } from '@the-vault/core';
import { clientName } from './actor.js';
import { registerConfirmedTools } from './confirmed-tools.js';
import { watchFailedCalls } from './failed-calls.js';
import { registerHistoryTools } from './history-tools.js';
import { fileState, memoryNotFound, repeatedSave } from './memory-replies.js';
import { registerGraphifyMcpTools } from './graphify-tools.js';
import { briefMemory, briefSteps, LEFT_OUT, memoryLine, nameMemory, otherProject, shorten } from './memory-rows.js';
import { describeRecall, OTHER_WORDS, possiblyReplaced } from './recall-replies.js';
import { loopState, possiblyClosed } from './loop-replies.js';
import { registerProjectTypeTools } from './project-type-tools.js';
import { requireTypedProjectForAgentWrite } from './project-admission.js';
import { registerStrictly } from './register-tool.js';
import { registerReportTools } from './report-tools.js';
import { RETIRED_FIELDS } from './retired-fields.js';
import { detectSourceApp } from './source-app.js';
import { logProcessExit, logToStderr } from './startup.js';
import { toolError } from './tool-errors.js';

const VERSION = '0.7.0';
const NOT_OPENED = 'Vault could not be opened';

logProcessExit(process, logToStderr);

// Opened by the first tool call, not here: clients drop a server that is slow
// to answer the handshake, and opening the vault can wait on a busy disk.
const vault = new Vault();
let vaultOpen = false;

function openVault(): void {
  if (vaultOpen) {
    return;
  }

  const startedAt = performance.now();
  try {
    vault.initialize();
  } catch (error) {
    const message = `${NOT_OPENED}: ${error instanceof Error ? error.message : String(error)}`;
    logToStderr(message);
    throw new Error(`${message}. The next Vault call will try again.`);
  }

  vaultOpen = true;
  logToStderr(`vault opened in ${Math.round(performance.now() - startedAt)} ms`);
  vault.startMaintenance(logToStderr);
}

// Create MCP server
const server = new McpServer({
  name: 'vault-memory',
  version: VERSION,
});
watchFailedCalls(server, (tool, error) => {
  if (error.startsWith(NOT_OPENED)) return; // There is nowhere to keep it.
  openVault();
  vault.recordFailedCall({ tool, error, client: clientName(server), vaultVersion: VERSION });
}, logToStderr);
registerStrictly(server, openVault, RETIRED_FIELDS);

const LOOPS_PER_PAGE = 20;
/** Said once for saving and once for updating. */
const SUPERSEDES = 'IDs of older memories of the same project that this one takes the place of. Recall then shows this one instead of them, and names them. They keep their text and status';
const OPEN_LOOP = 'true only when this has to be finished later: the user said so, or work stops here and is not done. '
  + 'It needs next_steps that say what is left, and shows up at every session start until it is closed. Leave it out for ideas and nice-to-haves';
const CREATED_FROM = 'Only include items created from this date (2026-12-31, local time) or timestamp on';
const CREATED_TO = 'Only include items created up to and including this date (2026-12-31, local time) or timestamp';

// ============================================================================
// Tool: vault_save_memory
// ============================================================================
server.tool(
  'vault_save_memory',
  'Save a structured memory item to an existing, classified Vault project. If the project does not exist, ask the user, then call vault_create_project. The reply says which older memories it may_replace (ones that your text says it replaces, that say nearly the same, or that look like an older version of a decision or plan) and which open loops, among those it links to, it may_close. Saving the same memory again is safe: the reply says already_saved and nothing is added twice.',
  {
    title: z.string().describe('Human-readable title for the memory item'),
    project: z.string().describe('Project name this memory belongs to (always honoured; project_suggestion flags related files that point elsewhere)'),
    memory_type: z.enum(MEMORY_TYPES).describe('Category of memory: session, summary, decision, plan, artifact, handoff, reference'),
    subject: z.string().describe('Specific main topic name'),
    summary: z.string().describe('Concise reusable description of what the item contains (stored verbatim)'),
    content: z.string().max(MEMORY_CONTENT_MAX_CHARS).optional().describe('Full content body (optional, max 2 MiB)'),
    keywords: z.array(z.string()).optional().describe('3-8 search-friendly terms'),
    tags: z.array(z.string()).optional().describe('Classification labels'),
    routine_type: z.enum(ROUTINE_TYPES).optional().describe('Type of work: debugging, planning, implementation, etc.'),
    status: z.enum(STATUS_INPUT_VALUES).optional().describe('Lifecycle state (default: active). "promoted" saves an active memory with the promoted flag set; use it only when the user asked for that'),
    priority: z.enum(PRIORITY_VALUES).optional().describe('Importance level (default: normal)'),
    source_app: z.enum(SOURCE_APPS).optional().describe('Which client created this (auto-detected if omitted)'),
    source_session_id: z.string().optional().describe('ID of the client session this comes from (CLAUDE_CODE_SESSION_ID or CODEX_THREAD_ID). Leave it out when there is none; never invent one'),
    next_steps: z.array(z.string()).optional().describe('What could be done next. This is only text, unless open_loop is set'),
    open_loop: z.boolean().optional().describe(OPEN_LOOP),
    related_item_ids: z.array(z.string()).optional().describe('UIDs of related memory items'),
    related_files: z.array(z.string()).optional().describe('File paths related to this memory'),
    supersedes: z.array(z.string()).optional().describe(SUPERSEDES),
  },
  async (args) => {
    try {
      requireTypedProjectForAgentWrite(vault, args.project);
      const result = vault.saveMemory({
        title: args.title,
        project: args.project,
        memoryType: args.memory_type,
        subject: args.subject,
        summary: args.summary,
        content: args.content,
        keywords: args.keywords,
        tags: args.tags,
        routineType: args.routine_type,
        status: args.status,
        priority: args.priority,
        // Detected from the MCP initialize handshake when the caller omits it.
        sourceApp: args.source_app ?? detectSourceApp(server.server.getClientVersion()?.name),
        sourceSessionId: args.source_session_id,
        nextSteps: args.next_steps,
        openLoop: args.open_loop,
        relatedItemIds: args.related_item_ids,
        relatedFiles: args.related_files,
        supersedes: args.supersedes,
      });

      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            success: true,
            item_uid: result.item.itemUid,
            project: result.item.project,
            // Echo the recorded source and the raw handshake name so mislabels are visible.
            source_app: result.item.sourceApp,
            mcp_client: server.server.getClientVersion()?.name ?? null,
            vault_path: result.vaultPath,
            message: result.message,
            ...repeatedSave(result),
            ...fileState(result),
            open_loop: isOpenLoop(result.item),
            ...possiblyReplaced(result),
            ...possiblyClosed(result),
            ...(result.projectSuggestion ? { project_suggestion: result.projectSuggestion } : {}),
          }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_find_memory
// ============================================================================
server.tool(
  'vault_find_memory',
  `Filter memory items by project, type, subject, keywords, tags, status, or date range, newest first. To ask a question, use vault_recall_context: it puts the best answer first. replaced_by names the memory that counts now instead. ${LEFT_OUT}`,
  {
    project: z.string().optional().describe('Filter by project name'),
    memory_type: z.enum(MEMORY_TYPES).optional().describe('Filter by memory type'),
    subject: z.string().optional().describe('Filter by subject (partial match)'),
    keywords: z.array(z.string()).optional().describe('Search terms: matches items where ANY term appears (case-insensitive substring) in keywords, title, subject, summary or content'),
    tags: z.array(z.string()).optional().describe('Filter by tags, as whole tags (all listed tags must match)'),
    status: z.enum(STATUS_INPUT_VALUES).optional().describe('Filter by status. "promoted" finds memories with the promoted flag, whatever their status'),
    priority: z.enum(PRIORITY_VALUES).optional().describe('Filter by priority'),
    promoted: z.boolean().optional().describe('Filter by the promoted flag'),
    source_app: z.enum(SOURCE_APPS).optional().describe('Filter by source app'),
    created_from: z.string().optional().describe(CREATED_FROM),
    created_to: z.string().optional().describe(CREATED_TO),
    limit: z.number().optional().describe('Max results (default: 20)'),
    offset: z.number().int().min(0).optional().describe('How many matches to skip (default: 0)'),
  },
  async (args) => {
    try {
      const results = vault.findMemory({
        project: args.project,
        memoryType: args.memory_type,
        subject: args.subject,
        keywords: args.keywords,
        tags: args.tags,
        status: args.status,
        priority: args.priority,
        promoted: args.promoted,
        sourceApp: args.source_app,
        dateFrom: args.created_from,
        dateTo: args.created_to,
        limit: args.limit,
        offset: args.offset,
      });

      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            count: results.length,
            items: results.map((item) => ({
              ...briefMemory(item, args.project),
              ...(item.replacedBy ? { replaced_by: nameMemory(item.replacedBy) } : {}),
            })),
          }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_recall_context
// ============================================================================
server.tool(
  'vault_recall_context',
  'Find the memories that answer a question, or with only a project, what to start a session with. Vault looks for words, in every part of a memory, so put other words for the same thing in keywords. '
  + 'match says whether there is an answer. strong: the first result most likely answers it and comes in full, with a summary, and with a passage where its full text says more, word for word. weak: nothing clearly answers it, match_note says what is missing, and left_out counts results with next to nothing of the question. none: no memory has any of the words. '
  + 'An excerpt only helps you judge whether a result is worth opening, and the others are one line each. full_text_chars is how long the full text is. replaces names older memories that a result took the place of. cross_project_matches are clear matches from other projects. open_loops_total counts the open loops, and a recall with only a project names the most urgent ones. '
  + LEFT_OUT,
  {
    project: z.string().optional().describe('Project to search within'),
    subject: z.string().optional().describe('What the question is about'),
    keywords: z.array(z.string()).optional().describe(OTHER_WORDS),
    tags: z.array(z.string()).optional().describe('More words to look for. They do not filter'),
    query_text: z.string().optional().describe('The question, in natural language'),
    limit: z.number().optional().describe('Max results (default: 10). Only the best one, and those you name by ID, come in full'),
  },
  async (args) => {
    try {
      const pack = await vault.recallContext({
        project: args.project,
        subject: args.subject,
        keywords: args.keywords,
        tags: args.tags,
        queryText: args.query_text,
        limit: args.limit,
      });

      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify(describeRecall(pack, args.project)),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_get_latest
// ============================================================================
server.tool(
  'vault_get_latest',
  `Get the N most recent memory items, optionally filtered by project, in short. ${LEFT_OUT}`,
  {
    project: z.string().optional().describe('Filter by project'),
    limit: z.number().optional().describe('Number of items (default: 10)'),
  },
  async (args) => {
    try {
      const results = vault.getLatest(args.project, args.limit, {
        logActivity: true,
        sourceClient: 'mcp',
      });
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            count: results.length,
            items: results.map((item) => briefMemory(item, args.project)),
          }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_get_memory_detail
// ============================================================================
server.tool(
  'vault_get_memory_detail',
  'Get the full text and all metadata of a memory item by its UID. olderVersions says how many earlier versions vault_get_memory_history has. replacedBy names the memory that counts now instead of this one, supersedes the ones this one replaced. Opening a memory counts as using it (useCount), and heavily used memories are suggested for promotion.',
  {
    item_uid: z.string().describe('The unique ID of the memory item'),
  },
  async (args) => {
    try {
      const detail = vault.getMemoryDetail(args.item_uid, {
        logActivity: true,
        sourceClient: 'mcp',
      });
      if (!detail) return memoryNotFound(vault, args.item_uid);
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify(detail),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_update_memory
// ============================================================================
server.tool(
  'vault_update_memory',
  'Change an existing memory item, make it an open loop, or snooze its loop. Send only what changes; a list replaces the whole list. Vault keeps the version before (vault_get_memory_history).',
  {
    item_uid: z.string().describe('The unique ID of the memory item to update'),
    title: z.string().min(1).optional().describe('New title'),
    subject: z.string().min(1).optional().describe('New subject'),
    summary: z.string().min(1).optional().describe('New summary'),
    content: z.string().min(1).max(MEMORY_CONTENT_MAX_CHARS).nullable().optional().describe('New full content body, replacing the old one (max 2 MiB). null removes it'),
    status: z.enum(STATUS_INPUT_VALUES).optional().describe('New status. "active" reopens a closed loop and clears its outcome. "promoted" is short for promoted: true'),
    promoted: z.boolean().optional().describe('Set or clear the promoted flag. false undoes a promotion; the status stays as it is'),
    priority: z.enum(PRIORITY_VALUES).optional().describe('New priority'),
    tags: z.array(z.string()).optional().describe('New tags'),
    keywords: z.array(z.string()).optional().describe('New keywords'),
    next_steps: z.array(z.string()).optional().describe('New next steps'),
    open_loop: z.boolean().optional().describe(`${OPEN_LOOP}. false takes it off the list without closing it`),
    routine_type: z.enum(ROUTINE_TYPES).optional().describe('New type of work'),
    related_item_ids: z.array(z.string()).optional().describe('New list of related memory UIDs'),
    related_files: z.array(z.string()).optional().describe('New list of related file paths'),
    supersedes: z.array(z.string()).optional().describe(`${SUPERSEDES}. [] undoes it`),
    snoozed_until: z.string().nullable().optional().describe('Hide this open loop until a date (2026-12-31, local time) or a timestamp in the future. null ends the snooze'),
  },
  async (args) => {
    try {
      const updated = vault.updateMemory(args.item_uid, {
        title: args.title,
        subject: args.subject,
        summary: args.summary,
        content: args.content,
        status: args.status,
        promoted: args.promoted,
        priority: args.priority,
        tags: args.tags,
        keywords: args.keywords,
        nextSteps: args.next_steps,
        openLoop: args.open_loop,
        routineType: args.routine_type,
        relatedItemIds: args.related_item_ids,
        relatedFiles: args.related_files,
        supersedes: args.supersedes,
        snoozedUntil: args.snoozed_until,
      }, clientName(server));
      if (!updated) return memoryNotFound(vault, args.item_uid);
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            success: true,
            item_uid: updated.itemUid,
            status: updated.status,
            promoted: updated.promoted,
            open_loop: isOpenLoop(updated),
            snoozed_until: updated.snoozedUntil,
            older_versions: vault.getMemoryHistory(updated.itemUid)?.versions.length ?? 0,
            message: `Updated: ${updated.title}`,
            ...fileState(updated),
          }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_promote_memory
// ============================================================================
server.tool(
  'vault_promote_memory',
  'Mark a memory as important for the long term. Call it only when the user asks for it or agrees. Promoted memories rank higher in recall and are never archived automatically. The status does not change, so an open loop stays open. Undo with vault_update_memory promoted: false.',
  {
    item_uid: z.string().describe('The unique ID of the memory item to promote'),
  },
  async (args) => {
    try {
      const promoted = vault.promoteMemory(args.item_uid, clientName(server));
      if (!promoted) return memoryNotFound(vault, args.item_uid);
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            success: true,
            item_uid: promoted.itemUid,
            status: promoted.status,
            promoted: promoted.promoted,
            message: `Promoted: ${promoted.title}`,
            ...fileState(promoted),
          }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_archive_memory
// ============================================================================
server.tool(
  'vault_archive_memory',
  'Archive a memory item that is no longer relevant. Recall and lists leave it out, but vault_find_memory still finds it. Undo with vault_update_memory status: "active".',
  {
    item_uid: z.string().describe('The unique ID of the memory item to archive'),
  },
  async (args) => {
    try {
      const archived = vault.archiveMemory(args.item_uid, clientName(server));
      if (!archived) return memoryNotFound(vault, args.item_uid);
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            success: true,
            item_uid: archived.itemUid,
            message: `Archived: ${archived.title}`,
            ...fileState(archived),
          }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_list_open_loops
// ============================================================================
server.tool(
  'vault_list_open_loops',
  'List open loops: memories that someone marked as work to finish later. Close one with vault_resolve_loop. maybe_finished_by names a later memory that may have finished it: check before you suggest closing it. '
  + `Snoozed loops and quiet ones (untouched for ${LOOP_QUIET_DAYS} days) are counted but left out. total says how many there are, and has_more whether offset brings more of them.`,
  {
    project: z.string().optional().describe('Filter by project'),
    tags: z.array(z.string()).optional().describe('Require all listed tags, case-insensitive'),
    priority: z.enum(PRIORITY_VALUES).optional().describe('Filter by priority'),
    created_from: z.string().optional().describe(CREATED_FROM),
    created_to: z.string().optional().describe(CREATED_TO),
    include_snoozed: z.boolean().optional().describe('Also list snoozed loops (default: false)'),
    include_quiet: z.boolean().optional().describe('Also list quiet loops (default: false)'),
    maybe_finished: z.boolean().optional().describe('Only loops that a later memory may have finished (default: false)'),
    limit: z.number().int().min(1).max(1000).optional().describe(`Max results (default: ${LOOPS_PER_PAGE}, max: 1000)`),
    offset: z.number().int().min(0).optional().describe('Pagination offset (default: 0)'),
  },
  async (args) => {
    try {
      const result = vault.listOpenLoops({
        project: args.project,
        tags: args.tags,
        priority: args.priority,
        createdFrom: args.created_from,
        createdTo: args.created_to,
        includeSnoozed: args.include_snoozed,
        includeQuiet: args.include_quiet,
        maybeFinished: args.maybe_finished,
        limit: args.limit ?? LOOPS_PER_PAGE,
        offset: args.offset,
      });

      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            total: result.total,
            snoozed: result.snoozed,
            quiet: result.quiet,
            limit: result.limit,
            offset: result.offset,
            has_more: result.hasMore,
            generated_at: result.generatedAt,
            items: result.items.map((item) => ({
              item_uid: item.itemUid,
              title: item.title,
              ...otherProject(item.project, args.project),
              ...loopState(item),
              ...(item.priority === 'normal' ? {} : { priority: item.priority }),
              next_steps: briefSteps(item.nextSteps),
              created_at: item.createdAt,
            })),
          }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_count_open_loops
// ============================================================================
server.tool(
  'vault_count_open_loops',
  'Count open loops as vault_list_open_loops lists them, and how many are snoozed or quiet.',
  {
    project: z.string().optional().describe('Filter by project'),
    tags: z.array(z.string()).optional().describe('Require all listed tags, case-insensitive'),
    priority: z.enum(PRIORITY_VALUES).optional().describe('Filter by priority'),
    created_from: z.string().optional().describe(CREATED_FROM),
    created_to: z.string().optional().describe(CREATED_TO),
    include_snoozed: z.boolean().optional().describe('Also count snoozed loops in the totals (default: false)'),
    include_quiet: z.boolean().optional().describe('Also count quiet loops in the totals (default: false)'),
    maybe_finished: z.boolean().optional().describe('Only loops that a later memory may have finished (default: false)'),
    by_project: z.boolean().optional().describe('Include counts grouped by project'),
  },
  async (args) => {
    try {
      const result = vault.countOpenLoops({
        project: args.project,
        tags: args.tags,
        priority: args.priority,
        createdFrom: args.created_from,
        createdTo: args.created_to,
        includeSnoozed: args.include_snoozed,
        includeQuiet: args.include_quiet,
        maybeFinished: args.maybe_finished,
        byProject: args.by_project,
      });

      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            total: result.total,
            snoozed: result.snoozed,
            quiet: result.quiet,
            by_project: result.byProject,
            generated_at: result.generatedAt,
          }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_resolve_loop_batch
// ============================================================================
server.tool(
  'vault_resolve_loop_batch',
  'Close several open loops at once, after the user confirmed them. Those that cannot be closed are listed with the reason.',
  {
    items: z.array(z.object({
      item_uid: z.string().min(1).max(200).describe('Memory item UID to resolve'),
      outcome: z.enum(OUTCOME_VALUES).describe('Resolution outcome: fixed, wont_fix, obsolete, or duplicate'),
      resolution_note: z.string().max(2000).optional().describe('Optional note appended to the memory describing how it was closed'),
    })).min(1).max(100).describe('Batch items to resolve (max 100)'),
  },
  async (args) => {
    try {
      const result = vault.resolveLoopBatch({
        items: args.items.map((item) => ({
          itemUid: item.item_uid,
          outcome: item.outcome,
          resolutionNote: item.resolution_note,
        })),
      }, clientName(server));

      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            requested: result.requested,
            resolved: result.resolved,
            failed: result.failed.map((failure) => ({
              item_uid: failure.itemUid,
              reason: failure.reason,
              message: failure.message,
            })),
            generated_at: result.generatedAt,
          }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_resolve_loop
// Atomic close for an open loop. Sets status='resolved', records the outcome
// enum, optionally appends a resolution note. Logs a `resolve_loop` activity
// row so close-rate is observable. See plan vm_-wkwx67j33XDx2aE Step 3.
// ============================================================================
server.tool(
  'vault_resolve_loop',
  'Close an open loop after the user confirmed it is done: sets the status to resolved and records the outcome.',
  {
    item_uid: z.string().describe('The unique ID of the memory item to resolve'),
    outcome: z.enum(OUTCOME_VALUES).describe('Resolution outcome: fixed, wont_fix, obsolete, or duplicate'),
    resolution_note: z.string().max(2000).optional().describe('Optional short note appended to the memory describing how it was closed'),
  },
  async (args) => {
    try {
      const resolved = vault.resolveLoop({
        itemUid: args.item_uid,
        outcome: args.outcome,
        resolutionNote: args.resolution_note,
      }, clientName(server));
      if (!resolved) return memoryNotFound(vault, args.item_uid);
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            success: true,
            item_uid: resolved.itemUid,
            status: resolved.status,
            outcome: resolved.outcome,
            message: `Resolved (${resolved.outcome}): ${resolved.title}`,
            ...fileState(resolved),
          }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_suggest_save_path
// ============================================================================
server.tool(
  'vault_suggest_save_path',
  'Get the recommended file path for saving a new memory item.',
  {
    project: z.string().describe('Project name'),
    memory_type: z.enum(MEMORY_TYPES).describe('Memory type'),
    title: z.string().describe('Title of the memory item'),
  },
  async (args) => {
    try {
      const path = vault.suggestSavePath(args.project, args.memory_type, args.title);
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({ suggested_path: path }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_list_projects
// ============================================================================
server.tool(
  'vault_list_projects',
  'List all known Vault projects with slug, description, type, version, ID and memory count. Call this BEFORE creating a memory under a new project name to verify the canonical name and avoid casing/slug drift (e.g. "Whisphry" vs "whisphry").',
  {},
  async () => {
    try {
      const items = vault.listProjects();
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            count: items.length,
            projects: items.map((p) => ({
              name: p.name,
              slug: slugify(p.name),
              description: p.description && shorten(p.description, 160),
              project_uid: p.projectUid,
              project_type: p.projectType,
              version: p.version,
              memory_count: p.memoryCount ?? 0,
              ...(p.relationships?.length ? {
                relationships: p.relationships.map((r) => ({
                  id: r.id,
                  source_project: r.sourceProject,
                  target_project: r.targetProject,
                  link_type: r.linkType,
                  ...(r.note ? { note: r.note } : {}),
                })),
              } : {}),
            })),
          }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_get_project_briefing
// ============================================================================
server.tool(
  'vault_get_project_briefing',
  'Get a curated briefing for a project: key knowledge (promoted and canonical memories, and for a brain its other memories too), promoted decisions, active plans, recent summaries and handoffs, and proactive context. totals says how many each section holds in all. Memories that were replaced by a newer one are left out, and replaced_left_out says how many. A memory that is in several sections is described in the first and only named in the others. Ideal for session start. ' + LEFT_OUT,
  {
    project: z.string().describe('Project name'),
    keywords: z.array(z.string()).optional().describe('Session keywords for proactive context surfacing'),
    limit: z.number().optional().describe('Max items per category (default: 5)'),
  },
  async (args) => {
    try {
      const briefing = vault.getProjectBriefing(args.project, args.keywords, args.limit || 5, {
        logActivity: true,
        sourceClient: 'mcp',
      });

      // A memory can belong to several sections. The first one describes it, the others only name it.
      const described = new Set<string>();
      const once = (item: MemoryItem) => {
        if (described.has(item.itemUid)) return { item_uid: item.itemUid, title: item.title };
        described.add(item.itemUid);
        return briefMemory(item, briefing.project);
      };

      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            project: briefing.project,
            key_knowledge: briefing.keyKnowledge.map(once),
            promoted_decisions: briefing.promotedDecisions.map(once),
            active_plans: briefing.activePlans.map(once),
            recent_summaries: briefing.recentSummaries.map(once),
            recent_handoffs: briefing.recentHandoffs.map(once),
            promoted_items: briefing.promotedItems.map(once),
            proactive_context: briefing.proactiveContext.map(once),
            totals: {
              key_knowledge: briefing.totals.keyKnowledge,
              promoted_decisions: briefing.totals.promotedDecisions,
              active_plans: briefing.totals.activePlans,
              recent_summaries: briefing.totals.recentSummaries,
              recent_handoffs: briefing.totals.recentHandoffs,
              promoted_items: briefing.totals.promotedItems,
            },
            replaced_left_out: briefing.replacedLeftOut,
          }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_list_project_proposals
// ============================================================================
server.tool(
  'vault_list_project_proposals',
  'List proposals awaiting the user\'s decision: description, relationship and merge from the project review or a client that could not ask the user, and promotion for memories in heavy use. Default returns pending proposals only. Nothing is applied before the user accepts it with vault_decide_project_proposal or in the desktop app.',
  {
    project: z.string().optional().describe('Filter by project name'),
    status: z.enum(PROPOSAL_STATUSES).optional().describe('Filter by status (default: pending)'),
    proposal_type: z.enum(PROPOSAL_TYPES).optional().describe('Filter by proposal type'),
    limit: z.number().optional().describe('Max results'),
  },
  async (args) => {
    try {
      const proposals = vault.listProjectProposals({
        project: args.project,
        status: args.status ?? 'pending',
        proposalType: args.proposal_type,
        limit: args.limit,
      });
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            count: proposals.length,
            proposals: proposals.map(briefProposal),
          }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_add_project_relationship
// ============================================================================
server.tool(
  'vault_add_project_relationship',
  'Add a typed relationship between two existing projects. Adding the same one again changes nothing.',
  {
    source_project: z.string().describe('Source project name'),
    target_project: z.string().describe('Target project name'),
    link_type: z.enum(PROJECT_LINK_TYPES).describe('Relationship type'),
    note: z.string().optional().describe('Free-text note describing the relationship'),
    confidence: z.number().optional().describe('Confidence score (0–1) for proposal provenance'),
  },
  async (args) => {
    try {
      const rel = vault.addProjectRelationship({
        sourceProject: args.source_project,
        targetProject: args.target_project,
        linkType: args.link_type,
        note: args.note,
        confidence: args.confidence,
        createdBy: clientName(server),
      });
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            success: true,
            relationship: {
              id: rel.id,
              source_project: rel.sourceProject,
              target_project: rel.targetProject,
              link_type: rel.linkType,
              note: rel.note,
              confidence: rel.confidence,
              created_by: rel.createdBy,
              created_at: rel.createdAt,
            },
          }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

// ============================================================================
// Tool: vault_list_pending_deletes
// ============================================================================
server.tool(
  'vault_list_pending_deletes',
  'List memory items in the pending_delete tier of the lifecycle pipeline. Recall leaves them out, but they still exist. vault_confirm_delete asks the user whether to delete them for good.',
  {
    project: z.string().optional().describe('Filter by project'),
    limit: z.number().optional().describe('Max results (default: 50)'),
  },
  async (args) => {
    try {
      const results = vault.findMemory({
        project: args.project,
        status: 'pending_delete',
        limit: args.limit ?? 50,
      });
      return {
        content: [{
          type: 'text' as const,
          text: JSON.stringify({
            count: results.length,
            items: results.map((item) => briefMemory(item, args.project)),
          }),
        }],
      };
    } catch (error) {
      return toolError(error);
    }
  },
);

registerConfirmedTools(server, vault, briefProposal);
registerHistoryTools(server, vault);
registerReportTools(server, vault, VERSION);
registerProjectTypeTools(server, vault);
registerGraphifyMcpTools(server, vault);

// ============================================================================
// Helpers
// ============================================================================
function briefProposal(p: { id: number; proposalUid: string; project: string; proposalType: string; payload: unknown; rationale: string | null; confidence: number | null; status: string; evidenceItemUids: string[]; createdBy: string; decidedBy: string | null; decidedAt: string | null; decisionNote: string | null; createdAt: string }) {
  return {
    id: p.id,
    proposal_uid: p.proposalUid,
    project: p.project,
    proposal_type: p.proposalType,
    payload: p.payload,
    rationale: p.rationale,
    confidence: p.confidence,
    status: p.status,
    evidence_item_uids: p.evidenceItemUids,
    created_by: p.createdBy,
    decided_by: p.decidedBy,
    decided_at: p.decidedAt,
    decision_note: p.decisionNote,
    created_at: p.createdAt,
  };
}

// ============================================================================
// Start server
// ============================================================================

async function main() {
  server.server.oninitialized = () => {
    const client = server.server.getClientVersion()?.name ?? 'unknown';
    logToStderr(`client ${client} connected ${Math.round(performance.now())} ms after launch`);
  };
  server.server.onerror = (error) => logToStderr(`connection error: ${error.message}`);

  await server.connect(new StdioServerTransport());
  logToStderr(`listening ${Math.round(performance.now())} ms after launch`);
}

// An open question would otherwise keep the process alive after the client is
// gone. The SDK doesn't notice by itself that it is.
function shutDown(reason: string): void {
  logToStderr(reason);
  void server.close();
}

process.stdin.once('end', () => shutDown('client closed the connection'));
process.once('SIGINT', () => shutDown('received SIGINT'));
process.once('SIGTERM', () => shutDown('received SIGTERM'));

main().catch((error) => {
  console.error('Fatal MCP server error:', error);
  process.exit(1);
});
