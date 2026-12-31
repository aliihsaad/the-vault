import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  compareSkill,
  compareSkillReference,
  installSkillFile,
  installSkillReference,
} from '../electron/skill-guides.js';

describe('the state of an installed guide', () => {
  it('is missing, outdated or current', () => {
    expect(compareSkill(null, 'new text')).toBe('missing');
    expect(compareSkill('old text', 'new text')).toBe('outdated');
    expect(compareSkill('new text', 'new text')).toBe('current');
  });

  it('ignores Windows line endings and a missing last newline', () => {
    expect(compareSkill('line one\r\nline two\r\n', 'line one\nline two')).toBe('current');
  });

  it('claims nothing about an installed guide when the shipped one cannot be read', () => {
    expect(compareSkill('some text', null)).toBe('current');
  });
});

describe('the state of a guide reference in AGENTS.md', () => {
  const shipped = 'C:\\Vault\\skills\\codex-vault-skill.md';

  it('is outdated when it points somewhere else', () => {
    expect(compareSkillReference(null, shipped)).toBe('missing');
    expect(compareSkillReference('# My rules', shipped)).toBe('missing');
    expect(compareSkillReference('Use `D:\\old\\skills\\codex-vault-skill.md`.', shipped)).toBe('outdated');
    expect(compareSkillReference(`Use \`${shipped}\`.`, shipped)).toBe('current');
  });

  it('does not take the Collab guide for the memory guide', () => {
    expect(compareSkillReference('Use `C:\\Vault\\skills\\codex-vault-collab-skill.md`.', shipped)).toBe('missing');
  });

  it('leaves a reference the user wrote in their own words alone', () => {
    expect(compareSkillReference('Follow codex-vault-skill as usual.', shipped)).toBe('current');
  });
});

describe('installing guides', () => {
  let dir: string;
  let shippedPath: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'vault-guides-'));
    mkdirSync(join(dir, 'skills'));
    shippedPath = join(dir, 'skills', 'codex-vault-skill.md');
    writeFileSync(shippedPath, 'the current guide\n');
  });

  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const backupsIn = (folder: string) => readdirSync(folder).filter((name) => name.includes('.vault-backup-'));

  it('writes a new guide, replaces an old one after backing it up, and then has nothing to do', async () => {
    const folder = join(dir, 'home', 'vault-memory');
    const installedPath = join(folder, 'SKILL.md');

    expect((await installSkillFile({ shippedPath, installedPath })).success).toBe(true);
    expect(readFileSync(installedPath, 'utf8')).toBe('the current guide\n');
    expect(backupsIn(folder)).toEqual([]);

    writeFileSync(installedPath, 'my edited guide\n');
    expect((await installSkillFile({ shippedPath, installedPath })).success).toBe(true);
    expect(readFileSync(installedPath, 'utf8')).toBe('the current guide\n');
    expect(backupsIn(folder)).toHaveLength(1);
    expect(readFileSync(join(folder, backupsIn(folder)[0]), 'utf8')).toBe('my edited guide\n');

    const again = await installSkillFile({ shippedPath, installedPath });
    expect(again.steps.find((step) => step.id === 'write-skill')).toMatchObject({ status: 'skipped' });
    expect(backupsIn(folder)).toHaveLength(1);
  });

  it('stops at the first problem and marks the rest as skipped', async () => {
    const result = await installSkillFile({
      shippedPath: join(dir, 'skills', 'gone.md'),
      installedPath: join(dir, 'home', 'SKILL.md'),
    });

    expect(result.success).toBe(false);
    expect(result.steps.map((step) => step.status)).toEqual(['fail', 'skipped', 'skipped', 'skipped']);
  });

  it('adds a reference to AGENTS.md without touching what is there', async () => {
    const agentsPath = join(dir, 'codex', 'AGENTS.md');
    const section = ['## Vault Memory Skill', '', `Codex should use \`${shippedPath}\`.`];

    expect((await installSkillReference({ shippedPath, agentsPath, section })).success).toBe(true);
    writeFileSync(agentsPath, `# My rules\n\nAlways write tests.\n${readFileSync(agentsPath, 'utf8')}`);
    expect((await installSkillReference({ shippedPath, agentsPath, section })).success).toBe(true);

    const content = readFileSync(agentsPath, 'utf8');
    expect(content).toContain('Always write tests.');
    expect(content.split('## Vault Memory Skill')).toHaveLength(2);
  });

  it('points an old reference at the current guide and keeps the text around it', async () => {
    const agentsPath = join(dir, 'AGENTS.md');
    writeFileSync(agentsPath, [
      '# My rules', '', '## Vault Memory Skill', '', 'Codex should use `/old/$1/codex-vault-skill.md`.', '', 'My own note below it.', '',
    ].join('\n'));

    const result = await installSkillReference({ shippedPath, agentsPath, section: ['## Vault Memory Skill'] });

    expect(result.success).toBe(true);
    expect(readFileSync(agentsPath, 'utf8')).toBe([
      '# My rules', '', '## Vault Memory Skill', '', `Codex should use \`${shippedPath}\`.`, '', 'My own note below it.', '',
    ].join('\n'));
    expect(backupsIn(dir)).toHaveLength(1);
  });
});
