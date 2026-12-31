import { useState } from 'react';
import type { ReactNode } from 'react';
import { BookCopy, RefreshCw, Trash2 } from 'lucide-react';
import { describeSkillState } from '../skill-guide-ui.js';

export type SkillGuide = {
  target: 'claude' | 'codex' | 'claude-collab' | 'codex-collab';
  name: string;
  state: SkillState | undefined;
  path: string;
  /** What installing does, and where the guide is once installed. */
  installsBy: string;
  installedAt: string;
  optional?: boolean;
};

/** One guide in Client setup: its state, and the buttons to install, update or remove it. */
export function SkillGuideCard({
  guide,
  renderSteps,
  onFinished,
}: {
  guide: SkillGuide;
  renderSteps: (steps: ConnectStep[]) => ReactNode;
  onFinished: (result: ConnectResult) => Promise<void>;
}) {
  const [busy, setBusy] = useState<'install' | 'remove' | null>(null);
  const [result, setResult] = useState<ConnectResult | null>(null);
  const { badge, install, canRemove } = describeSkillState(guide.state);
  const isUpdate = guide.state === 'outdated';

  async function run(action: 'install' | 'remove') {
    setBusy(action);
    setResult(null);
    const finished = await request(action, guide.target);
    setResult(finished);
    await onFinished(finished);
    setBusy(null);
  }

  return (
    <div className="snippet-card connect-action-card">
      <div className="snippet-head">
        <div>
          <div className="field-label">{guide.name}: {badge}</div>
          <div className="field-help">
            <span>{canRemove ? guide.installedAt : guide.installsBy}</span>
            <code className="connect-config-path">{guide.path}</code>
          </div>
        </div>
        <div className="inline-actions">
          {install ? (
            <button type="button" className="primary-button" onClick={() => void run('install')} disabled={busy !== null}>
              {isUpdate ? <RefreshCw size={16} /> : <BookCopy size={16} />}
              <span>{busy === 'install' ? 'Working...' : install}</span>
            </button>
          ) : null}
          {canRemove ? (
            <button type="button" className="header-button danger-button" onClick={() => void run('remove')} disabled={busy !== null}>
              <Trash2 size={16} />
              <span>{busy === 'remove' ? 'Removing...' : 'Remove guide'}</span>
            </button>
          ) : null}
        </div>
      </div>
      {isUpdate ? (
        <p className="field-help" style={{ marginTop: 4 }}>
          The installed guide differs from the one this version of Vault ships. Updating backs yours up first.
        </p>
      ) : null}
      {guide.optional ? (
        <p className="field-help" style={{ marginTop: 4 }}>Optional: install it only when the Vault Collab MCP server is attached.</p>
      ) : null}
      {result ? renderSteps(result.steps) : null}
      {result && !result.success ? (
        <p className="error-text" style={{ marginTop: 8 }}>Operation failed. See steps above.</p>
      ) : null}
    </div>
  );
}

async function request(action: 'install' | 'remove', target: SkillGuide['target']): Promise<ConnectResult> {
  const failed = (detail: string): ConnectResult => ({
    success: false,
    steps: [{ id: 'error', label: 'Operation failed', status: 'fail', detail }],
  });

  try {
    const response = action === 'install'
      ? await window.vaultAPI.installSkillFile(target)
      : await window.vaultAPI.uninstallSkillFile(target);
    return response.success && response.data ? response.data : failed(response.error || 'Unknown error');
  } catch (error) {
    return failed(error instanceof Error ? error.message : 'Unknown error');
  }
}
