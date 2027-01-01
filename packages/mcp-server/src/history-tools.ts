// ============================================================================
// Vault — History Tools
// What a memory said before, and putting that back.
// ============================================================================

import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Vault } from '@the-vault/core';
import { z } from 'zod';
import { clientName } from './actor.js';
import { briefHistory, fileState, fullVersion, memoryNotFound, toolName } from './memory-replies.js';
import { toolError } from './tool-errors.js';

const ITEM_UID = z.string().min(1).describe('The unique ID of the memory item');

export function registerHistoryTools(server: McpServer, vault: Vault): void {
  server.tool(
    'vault_get_memory_history',
    'List the older versions of a memory, newest first: when each was replaced, by whom, and what changed. Vault keeps one whenever the title, subject, summary, content, next steps, keywords, tags or related files change. With version_id, show that version in full.',
    {
      item_uid: ITEM_UID,
      version_id: z.number().int().positive().optional().describe('Show this version in full'),
    },
    async ({ item_uid, version_id }) => {
      try {
        const history = vault.getMemoryHistory(item_uid);
        if (!history) return memoryNotFound(vault, item_uid);
        if (version_id === undefined) return success(briefHistory(history));

        const version = vault.getMemoryVersion(item_uid, version_id);
        if (!version) {
          throw new Error(`"${history.title}" has no version ${version_id}. Leave version_id out to list those it has.`);
        }
        return success(fullVersion(item_uid, version));
      } catch (error) {
        return toolError(error);
      }
    },
  );

  server.tool(
    'vault_restore_memory_version',
    'Put an older version of a memory back, with all its text. The status stays, so a closed loop stays closed. The text this replaces becomes a version too, so it can be undone.',
    {
      item_uid: ITEM_UID,
      version_id: z.number().int().positive().describe('The version to put back (from vault_get_memory_history)'),
    },
    async ({ item_uid, version_id }) => {
      try {
        const memory = vault.restoreMemoryVersion(item_uid, version_id, clientName(server));
        if (!memory) return memoryNotFound(vault, item_uid);
        return success({
          success: true,
          item_uid,
          restored_fields: memory.restored.map(toolName),
          older_versions: vault.getMemoryHistory(item_uid)?.versions.length ?? 0,
          message: memory.restored.length > 0
            ? `Put back: ${memory.title}`
            : `Nothing changed. The memory says this already: ${memory.title}`,
          ...fileState(memory),
        });
      } catch (error) {
        return toolError(error);
      }
    },
  );
}

function success(reply: object) {
  return { content: [{ type: 'text' as const, text: JSON.stringify(reply, null, 2) }] };
}
