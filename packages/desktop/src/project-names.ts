/** One name per line, because a project name can contain a comma. */
export function formatProjectNames(names: unknown): string {
  return Array.isArray(names) ? names.join('\n') : '';
}

export function parseProjectNames(text: string): string[] {
  return text.split('\n').map((name) => name.trim()).filter(Boolean);
}
