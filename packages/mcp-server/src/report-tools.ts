// ============================================================================
// Vault — Report Tool
// An agent says what went wrong with Vault itself. The user decides about it
// in the desktop app.
// ============================================================================

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { REPORT_KINDS, type AgentReport, type Vault } from '@the-vault/core';
import { z } from 'zod';
import { clientName } from './actor.js';
import { toolError } from './tool-errors.js';

export function registerReportTools(server: McpServer, vault: Vault, vaultVersion: string): void {
  server.tool(
    'vault_report',
    'Report a problem with Vault itself, so that the user can have it fixed: it answered wrongly, something is missing, an error makes no sense, or an idea. Not for the project you work on. Failed calls are recorded without you. Keep secrets out.',
    {
      kind: z.enum(REPORT_KINDS).describe('wrong_answer: what Vault said was wrong or outdated, or it missed a memory that exists'),
      what_happened: z.string().describe('What you did and what came back, in one to three sentences'),
      expected: z.string().optional().describe('What should have happened'),
      tool: z.string().optional().describe('The tool it is about'),
      project: z.string().optional(),
      question: z.string().optional().describe('For wrong_answer: the query_text you asked. With right_item_uid, Vault can test it later'),
      right_item_uid: z.string().optional().describe('For wrong_answer: the memory that should have come first'),
    },
    async (args) => {
      try {
        const report = vault.reportProblem({
          kind: args.kind,
          whatHappened: args.what_happened,
          expected: args.expected,
          tool: args.tool,
          project: args.project,
          question: args.question,
          rightItemUid: args.right_item_uid,
          client: clientName(server),
          vaultVersion,
        });
        const reply = { success: true, report_uid: report.reportUid, message: describeReport(report) };
        return { content: [{ type: 'text' as const, text: JSON.stringify(reply) }] };
      } catch (error) {
        return toolError(error);
      }
    },
  );
}

function describeReport({ status, times, cameBack }: AgentReport): string {
  if (times === 1) return 'Reported. The user finds it under Reviews in the Vault app.';
  if (status === 'accepted') return 'Known already: the user accepted it, and it is not done yet.';
  if (status === 'declined') return 'Known already: the user declined it.';
  if (cameBack) return 'This was marked as done. It is listed as new again.';
  return `Known already, reported ${times} times. The user hasn't decided yet.`;
}
