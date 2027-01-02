// ============================================================================
// Vault — No AI Provider Tests
// Vault calls no AI models. This reads the source of every package, so that a
// call can't come back unnoticed.
// ============================================================================

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { expect, it } from 'vitest';

const packages = join(process.cwd(), 'packages');
const sources = ['core/src', 'mcp-server/src', 'cli/src', 'desktop/src', 'desktop/electron'].flatMap((folder) =>
  readdirSync(join(packages, folder), { recursive: true, encoding: 'utf8' })
    .filter((file) => /\.(ts|tsx)$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.includes('test-support'))
    .map((file) => join(packages, folder, file)))
  .map((path) => ({ file: relative(packages, path).split(sep).join('/'), text: readFileSync(path, 'utf8') }));

const filesWith = (pattern: RegExp) => sources.filter(({ text }) => pattern.test(text)).map(({ file }) => file).sort();

it('names no address of a provider', () => {
  expect(sources.length).toBeGreaterThan(100);
  expect(filesWith(/\/chat\/completions|openrouter\.ai|api\.openai\.com|api\.anthropic\.com|generativelanguage/i)).toEqual([]);
});

it('uses the network only to look for a new version of Graphify', () => {
  // `net.fetch` in the desktop app opens a file on this computer.
  expect(filesWith(/(?<!net\.)\bfetch\(|\{ fetch\?|https?\.(request|get)\(|new WebSocket\(/))
    .toEqual(['core/src/services/graphify-runtime.service.ts']);
});

it('knows the old settings and keys only to remove them', () => {
  expect(filesWith(/openrouter|llm_?-?hub|model_routing|enrichment_model/i))
    .toEqual(['core/src/config/settings.ts', 'core/src/services/ai-removal.service.ts']);
});
