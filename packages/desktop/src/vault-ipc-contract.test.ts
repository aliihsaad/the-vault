import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const operationChannels = [
  ['getOpenLoops', 'vault:getOpenLoops'],
  ['countOpenLoops', 'vault:countOpenLoops'],
  ['listOpenLoops', 'vault:listOpenLoops'],
  ['resolveLoopBatch', 'vault:resolveLoopBatch'],
  ['classifyProject', 'vault:classifyProject'],
  ['convertProjectType', 'vault:convertProjectType'],
  ['decideProjectProposal', 'vault:decideProjectProposal'],
  ['previewProjectMerge', 'vault:previewProjectMerge'],
  ['mergeProject', 'vault:mergeProject'],
  ['getProjectContents', 'vault:getProjectContents'],
  ['removeEmptyProject', 'vault:removeEmptyProject'],
  ['deleteMemories', 'vault:deleteMemories'],
  ['listReports', 'vault:listReports'],
  ['decideReport', 'vault:decideReport'],
] as const;

function readSource(relativeUrl: string): string {
  return readFileSync(new URL(relativeUrl, import.meta.url), 'utf8');
}

describe('the bridge between the window and the vault', () => {
  it('keeps preload, renderer types, and main-process handlers aligned', () => {
    const preloadSource = readSource('../electron/preload.ts');
    const typesSource = readSource('./types.d.ts');
    const mainSource = readSource('../electron/main.ts');

    for (const [method, channel] of operationChannels) {
      expect(preloadSource).toContain(`${method}: (`);
      expect(preloadSource).toContain(`ipcRenderer.invoke('${channel}'`);
      expect(typesSource).toContain(`${method}: (`);
      expect(mainSource).toContain(`ipcMain.handle('${channel}'`);
    }
  });

  it('has no channel that only one side knows', () => {
    const channels = (source: string, call: RegExp) => [...source.matchAll(call)].map(([, channel]) => channel!).sort();
    const asked = channels(readSource('../electron/preload.ts'), /ipcRenderer\.invoke\(\s*'(vault:\w+)'/g);
    const answered = channels(readSource('../electron/main.ts'), /ipcMain\.handle\(\s*'(vault:\w+)'/g);
    expect(asked.length).toBeGreaterThan(40);
    expect(asked).toEqual(answered);
  });

  it('never lets the window say who acts', () => {
    const mainSource = readSource('../electron/main.ts');
    const actions = readSource('../electron/user-actions.ts').matchAll(/^    (\w+): \(/gm);
    for (const [, action] of actions) {
      expect(mainSource).toContain(`asUser.${action}(`);
      expect(mainSource).not.toContain(`vault.${action}(`);
    }
  });
});
