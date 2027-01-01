// ============================================================================
// Vault — Bridge Tests
// The window reaches Vault only through the bridge in preload.ts. What it asks
// for has to be answered, and nothing leads to a model, a key or a task list.
// ============================================================================

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const DESKTOP = fileURLToPath(new URL('..', import.meta.url));
const read = (path: string) => readFileSync(join(DESKTOP, path), 'utf-8');
const all = (text: string, pattern: RegExp) => [...new Set([...text.matchAll(pattern)].map(([, name]) => name!))].sort();

const windowCode = readdirSync(join(DESKTOP, 'src'), { recursive: true, encoding: 'utf-8' })
  .filter((path) => /\.tsx?$/.test(path) && !/\.test\.|\.d\.ts$/.test(path))
  .map((path) => read(join('src', path)))
  .join('\n');
const methods = all(read('electron/preload.ts'), /^ {2}(\w+): \(/gm);
const channels = all(read('electron/preload.ts'), /ipcRenderer\.(?:invoke|on)\('vault:(\w+)'/g);
const handlers = all(read('electron/main.ts'), /ipcMain\.handle\('vault:(\w+)'/g);

describe('the bridge', () => {
  it('has an answer to everything it offers, and offers everything that has one', () => {
    expect(channels.length).toBeGreaterThan(50);
    expect(channels).toEqual(handlers);
  });

  it('offers everything the window asks for', () => {
    const asked = all(windowCode, /vaultAPI\s*\??\.(\w+)/g);
    expect(asked.length).toBeGreaterThan(30);
    expect(asked.filter((name) => !methods.includes(name))).toEqual([]);
  });

  it('sends the window nothing that it does not listen to', () => {
    const sent = all(read('electron/main.ts'), /webContents\.send\('vault:(\w+)'/g);
    const heard = all(read('electron/preload.ts'), /ipcRenderer\.on\('vault:(\w+)'/g);
    expect(sent.filter((name) => !heard.includes(name))).toEqual([]);
  });

  it('saves only settings that Vault reads', () => {
    const duties = readFileSync(join(DESKTOP, '../core/src/services/agent-duties.service.ts'), 'utf-8');
    const saved = all(read('src/components/SettingsView.tsx'), /^ +\['(\w+\.[\w.]+)', /gm);
    expect(saved.length).toBeGreaterThan(5);
    expect(saved.filter((key) => !duties.includes(`'${key}'`))).toEqual([]);
  });

  it('leads to no model, no key and no task list', () => {
    expect([...channels, ...methods].filter((name) => /task|secret|apikey|model|enrich|openrouter|llmhub|apiagent|contextpack/i.test(name)))
      .toEqual([]);
  });
});
