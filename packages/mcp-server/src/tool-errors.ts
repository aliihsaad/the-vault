// ============================================================================
// Vault — MCP Tool Errors
// Says what went wrong in the words of the tool that was called. Core names
// its fields `canonicalRoot`; the tools call them `canonical_root`.
// ============================================================================

import { InvalidDateError } from '@the-vault/core';

/** Core fields the tools call something else entirely. */
const TOOL_FIELD_NAMES: Record<string, string> = { dateFrom: 'created_from', dateTo: 'created_to' };

export function describeError(error: unknown): string {
  if (error instanceof InvalidDateError) return `${toolFieldName([error.field])}: ${error.detail}`;
  if (hasIssues(error)) {
    return error.issues
      .map(({ path, message }) => (path.length > 0 ? `${toolFieldName(path)}: ${message}` : message))
      .join('\n');
  }
  return error instanceof Error ? error.message : String(error);
}

export function toolError(error: unknown) {
  return {
    content: [{ type: 'text' as const, text: `Error: ${describeError(error)}` }],
    isError: true,
  };
}

interface ValidationError {
  issues: Array<{ path: PropertyKey[]; message: string }>;
}

/** Core's validation errors, told apart by shape: it may load its own zod. */
function hasIssues(error: unknown): error is ValidationError {
  return error instanceof Error && Array.isArray((error as Partial<ValidationError>).issues);
}

/** `['items', 0, 'itemUid']` becomes `items[0].item_uid`. */
function toolFieldName(path: PropertyKey[]): string {
  return path.reduce<string>((name, part) => {
    if (typeof part === 'number') return `${name}[${part}]`;
    const field = TOOL_FIELD_NAMES[String(part)]
      ?? String(part).replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
    return name ? `${name}.${field}` : field;
  }, '');
}
