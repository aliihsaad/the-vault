import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  BookCopy,
  CheckCircle2,
  Copy,
  Download,
  FolderRoot,
  Network,
  RefreshCw,
  Save,
  ScrollText,
  ShieldCheck,
  Terminal,
  Wifi,
  Gauge,
} from 'lucide-react';
import { ConnectPanel } from './ConnectPanel.js';
import { buildGraphifySettingsViewModel } from '../graphify-view-model.js';
import { PROMPT_SNIPPETS, SKILL_ENTRIES } from '../setup-prompts.js';
import type { SkillEntry } from '../setup-prompts.js';
import type {
  GraphifyInstallPlan,
  GraphifyRuntimeConfig,
  GraphifyRuntimeStatus,
  GraphifyUpdateCheck,
  VaultCollabInstallPlan,
  VaultCollabRuntimeConfig,
  VaultCollabRuntimeStatus,
} from '@the-vault/core';

const DEFAULT_VAULT_COLLAB_REPOSITORY_URL = 'https://github.com/aliihsaad/vault-collab';

type SettingsTabId = 'overview' | 'memory' | 'extensions' | 'connections' | 'skills' | 'prompts';

type AgentDutiesState = {
  projectMaintenanceEnabled: boolean;
  projectMaintenanceCooldownDays: number;
  projectMaintenanceMinItemsForReview: number;
  projectMaintenanceMergeCandidateMaxItems: number;
  staleArchivalEnabled: boolean;
  staleActiveToStaleDays: number;
  staleStaleToArchivedDays: number;
  staleArchivedToPendingDeleteDays: number;
};

const DEFAULT_AGENT_DUTIES: AgentDutiesState = {
  projectMaintenanceEnabled: false,
  projectMaintenanceCooldownDays: 7,
  projectMaintenanceMinItemsForReview: 3,
  projectMaintenanceMergeCandidateMaxItems: 2,
  staleArchivalEnabled: false,
  staleActiveToStaleDays: 30,
  staleStaleToArchivedDays: 30,
  staleArchivedToPendingDeleteDays: 60,
};

const SETTINGS_TABS: Array<{
  id: SettingsTabId;
  label: string;
  description: string;
  group: string;
  icon: typeof Bot;
}> = [
  { id: 'overview', label: 'Overview', description: 'Vault status, runtime root, and product orientation', group: 'Operate', icon: Gauge },
  { id: 'memory', label: 'Memory upkeep', description: 'Project reviews and the clean-up of old memories', group: 'Operate', icon: Bot },
  { id: 'extensions', label: 'Extensions', description: 'Graphify runtime and project graph controls', group: 'Operate', icon: Network },
  { id: 'connections', label: 'Client setup', description: 'Connect Codex, Claude Desktop, or another MCP client', group: 'Install', icon: Wifi },
  { id: 'skills', label: 'Install guides', description: 'Copy or download the full client guidance files', group: 'Reference', icon: BookCopy },
  { id: 'prompts', label: 'Prompt library', description: 'Reusable recall, save, and setup prompts', group: 'Reference', icon: ScrollText },
];

function WorkflowCard({
  title,
  description,
  steps,
}: {
  title: string;
  description: string;
  steps: string[];
}) {
  return (
    <div className="snippet-card">
      <div className="snippet-head">
        <div>
          <div className="field-label">{title}</div>
          <div className="field-help">{description}</div>
        </div>
      </div>
      <ol className="settings-guide-list">
        {steps.map((step) => (
          <li key={`${title}-${step}`}>{step}</li>
        ))}
      </ol>
    </div>
  );
}

export function SettingsView({ vaultStatus }: { vaultStatus: VaultStatus | null }) {
  const [vaultRootSetting, setVaultRootSetting] = useState('');

  const [loading, setLoading] = useState(true);
  // Until then the form holds defaults, and saving those would overwrite the real settings.
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<SettingsTabId>('overview');
  const [skillFiles, setSkillFiles] = useState<Record<string, VaultSkillFile>>({});
  const [loadingSkillId, setLoadingSkillId] = useState<string | null>(null);
  const [agentDuties, setAgentDuties] = useState<AgentDutiesState>(DEFAULT_AGENT_DUTIES);
  const [graphifyConfig, setGraphifyConfig] = useState<GraphifyRuntimeConfig | null>(null);
  const [graphifyRuntimeStatus, setGraphifyRuntimeStatus] = useState<GraphifyRuntimeStatus | null>(null);
  const [graphifyInstallPlan, setGraphifyInstallPlan] = useState<GraphifyInstallPlan | null>(null);
  const [graphifyError, setGraphifyError] = useState<string | null>(null);
  const [loadingGraphify, setLoadingGraphify] = useState(false);
  const [graphifyUpdateCheck, setGraphifyUpdateCheck] = useState<GraphifyUpdateCheck | null>(null);
  const [graphifyUpdating, setGraphifyUpdating] = useState(false);
  const [graphifyUpdateResult, setGraphifyUpdateResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [vaultCollabConfig, setVaultCollabConfig] = useState<VaultCollabRuntimeConfig | null>(null);
  const [vaultCollabRuntimeStatus, setVaultCollabRuntimeStatus] = useState<VaultCollabRuntimeStatus | null>(null);
  const [vaultCollabInstallPlan, setVaultCollabInstallPlan] = useState<VaultCollabInstallPlan | null>(null);
  const [vaultCollabDetectedSource, setVaultCollabDetectedSource] = useState<VaultCollabSourcePathDetection | null>(null);
  const [vaultCollabError, setVaultCollabError] = useState<string | null>(null);
  const [loadingVaultCollab, setLoadingVaultCollab] = useState(false);

  useEffect(() => {
    void loadSettings();
    void loadGraphifyExtension();
    void loadVaultCollabExtension();
  }, []);

  async function loadSettings() {
    setLoading(true);
    setError(null);
    setMessage(null);

    try {
      const response = await window.vaultAPI.getAllSettings();
      if (!response.success || !response.data) {
        throw new Error(response.error || 'Failed to load settings');
      }

      setVaultRootSetting(response.data.vault_root ?? '');

      const raw: Record<string, unknown> = response.data;
      const num = (key: string, fallback: number): number => {
        const v = raw[key];
        return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
      };
      const bool = (key: string, fallback: boolean): boolean => {
        const v = raw[key];
        return typeof v === 'boolean' ? v : fallback;
      };
      setAgentDuties({
        projectMaintenanceEnabled: bool('agent.project_maintenance.enabled', DEFAULT_AGENT_DUTIES.projectMaintenanceEnabled),
        projectMaintenanceCooldownDays: num('agent.project_maintenance.cooldown_days', DEFAULT_AGENT_DUTIES.projectMaintenanceCooldownDays),
        projectMaintenanceMinItemsForReview: num('agent.project_maintenance.min_items_for_review', DEFAULT_AGENT_DUTIES.projectMaintenanceMinItemsForReview),
        projectMaintenanceMergeCandidateMaxItems: num('agent.project_maintenance.merge_candidate_max_items', DEFAULT_AGENT_DUTIES.projectMaintenanceMergeCandidateMaxItems),
        staleArchivalEnabled: bool('agent.stale_archival.enabled', DEFAULT_AGENT_DUTIES.staleArchivalEnabled),
        staleActiveToStaleDays: num('agent.stale_archival.active_to_stale_days', DEFAULT_AGENT_DUTIES.staleActiveToStaleDays),
        staleStaleToArchivedDays: num('agent.stale_archival.stale_to_archived_days', DEFAULT_AGENT_DUTIES.staleStaleToArchivedDays),
        staleArchivedToPendingDeleteDays: num('agent.stale_archival.archived_to_pending_delete_days', DEFAULT_AGENT_DUTIES.staleArchivedToPendingDeleteDays),
      });
      setSettingsLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load settings');
    } finally {
      setLoading(false);
    }
  }

  async function loadGraphifyExtension() {
    setLoadingGraphify(true);
    setGraphifyError(null);

    try {
      const configResponse = await window.vaultAPI.getGraphifyRuntimeConfig();
      if (!configResponse.success || !configResponse.data) {
        throw new Error(configResponse.error || 'Failed to load Graphify config');
      }

      setGraphifyConfig(configResponse.data);

      const runtimeResponse = await window.vaultAPI.detectGraphifyRuntime();
      const runtimeStatus = runtimeResponse.success && runtimeResponse.data
        ? runtimeResponse.data
        : null;
      setGraphifyRuntimeStatus(runtimeStatus);
      if (!runtimeResponse.success) {
        setGraphifyError(runtimeResponse.error || 'Graphify detection failed');
      }

      const installPlanResponse = await window.vaultAPI.planGraphifyInstall({
        runtimeMode: configResponse.data.runtimeMode,
        availableTools: {
          python: Boolean(runtimeStatus?.python.available),
          uv: Boolean(runtimeStatus?.uv.available),
          pipx: Boolean(runtimeStatus?.pipx.available),
        },
        extras: configResponse.data.installExtras,
        localSourcePath: configResponse.data.localSourceCheckoutPath,
      });
      if (installPlanResponse.success && installPlanResponse.data) {
        setGraphifyInstallPlan(installPlanResponse.data);
      }

      // Automatic update check: installed version vs latest PyPI release. Offline or
      // failed checks degrade to a disabled update action, never to an error state.
      if (runtimeStatus?.graphify.available) {
        const updateCheckResponse = await window.vaultAPI.checkGraphifyUpdate();
        setGraphifyUpdateCheck(updateCheckResponse.success && updateCheckResponse.data
          ? updateCheckResponse.data
          : null);
      } else {
        setGraphifyUpdateCheck(null);
      }
    } catch (err) {
      setGraphifyError(err instanceof Error ? err.message : 'Failed to load Graphify extension');
      setGraphifyRuntimeStatus(null);
      setGraphifyInstallPlan(null);
      setGraphifyUpdateCheck(null);
    } finally {
      setLoadingGraphify(false);
    }
  }

  async function runGraphifyUpdate() {
    setGraphifyUpdating(true);
    setGraphifyUpdateResult(null);
    try {
      const response = await window.vaultAPI.updateGraphifyRuntime();
      if (!response.success || !response.data) {
        throw new Error(response.error || 'Graphify update failed.');
      }
      const rebuilds = response.data.rebuildsQueued;
      setGraphifyUpdateResult({
        ok: true,
        message: `Graphify updated to ${response.data.installedVersion ?? 'an unknown version'}${
          rebuilds.length > 0
            ? `. Graph rebuilds queued for: ${rebuilds.join(', ')}.`
            : '.'
        }`,
      });
      await loadGraphifyExtension();
    } catch (err) {
      setGraphifyUpdateResult({
        ok: false,
        message: err instanceof Error ? err.message : 'Graphify update failed.',
      });
    } finally {
      setGraphifyUpdating(false);
    }
  }

  async function loadVaultCollabExtension() {
    setLoadingVaultCollab(true);
    setVaultCollabError(null);

    try {
      const configResponse = await window.vaultAPI.getVaultCollabRuntimeConfig();
      if (!configResponse.success || !configResponse.data) {
        throw new Error(configResponse.error || 'Failed to load Vault Collab config');
      }

      setVaultCollabConfig(configResponse.data);

      const [runtimeResponse, installPlanResponse, sourcePathResponse] = await Promise.all([
        window.vaultAPI.detectVaultCollabRuntime(),
        window.vaultAPI.planVaultCollabInstall(),
        window.vaultAPI.detectVaultCollabSourcePath(),
      ]);

      if (runtimeResponse.success && runtimeResponse.data) {
        setVaultCollabRuntimeStatus(runtimeResponse.data);
      } else {
        setVaultCollabRuntimeStatus(null);
        setVaultCollabError(runtimeResponse.error || 'Vault Collab detection failed');
      }

      if (installPlanResponse.success && installPlanResponse.data) {
        setVaultCollabInstallPlan(installPlanResponse.data);
      }

      if (sourcePathResponse.success && sourcePathResponse.data) {
        setVaultCollabDetectedSource(sourcePathResponse.data);
      }
    } catch (err) {
      setVaultCollabError(err instanceof Error ? err.message : 'Failed to load Vault Collab extension');
      setVaultCollabRuntimeStatus(null);
      setVaultCollabInstallPlan(null);
      setVaultCollabDetectedSource(null);
    } finally {
      setLoadingVaultCollab(false);
    }
  }

  async function useDetectedVaultCollabSourcePath() {
    setLoadingVaultCollab(true);
    setVaultCollabError(null);
    setMessage(null);

    try {
      const response = await window.vaultAPI.useDetectedVaultCollabSourcePath();
      if (!response.success || !response.data) {
        throw new Error(response.error || 'Failed to use the detected Vault Collab repo');
      }

      setVaultCollabConfig(response.data);
      setMessage('Detected Vault Collab repo saved.');
      await loadVaultCollabExtension();
    } catch (err) {
      setVaultCollabError(err instanceof Error ? err.message : 'Failed to use the detected Vault Collab repo');
    } finally {
      setLoadingVaultCollab(false);
    }
  }

  async function useManagedVaultCollabRuntime() {
    setLoadingVaultCollab(true);
    setVaultCollabError(null);
    setMessage(null);

    try {
      const response = await window.vaultAPI.resetVaultCollabRuntimeConfig();
      if (!response.success || !response.data) {
        throw new Error(response.error || 'Failed to switch Vault Collab to managed GitHub install');
      }

      setVaultCollabConfig(response.data);
      setMessage('Vault Collab managed GitHub install selected.');
      await loadVaultCollabExtension();
    } catch (err) {
      setVaultCollabError(err instanceof Error ? err.message : 'Failed to switch Vault Collab to managed GitHub install');
    } finally {
      setLoadingVaultCollab(false);
    }
  }

  async function chooseVaultCollabSourcePath() {
    setLoadingVaultCollab(true);
    setVaultCollabError(null);
    setMessage(null);

    try {
      const response = await window.vaultAPI.chooseVaultCollabSourcePath();
      if (!response.success) {
        throw new Error(response.error || 'Failed to choose Vault Collab source folder');
      }

      if (response.data) {
        setVaultCollabConfig(response.data);
        setMessage('Vault Collab source folder saved.');
      }

      await loadVaultCollabExtension();
    } catch (err) {
      setVaultCollabError(err instanceof Error ? err.message : 'Failed to choose Vault Collab source folder');
    } finally {
      setLoadingVaultCollab(false);
    }
  }

  async function saveSettings() {
    setSaving(true);
    setError(null);
    setMessage(null);

    try {
      const dutyUpdates: Array<[string, unknown]> = [
        ['agent.project_maintenance.enabled', agentDuties.projectMaintenanceEnabled],
        ['agent.project_maintenance.cooldown_days', Math.max(0, Math.floor(agentDuties.projectMaintenanceCooldownDays) || 0)],
        ['agent.project_maintenance.min_items_for_review', Math.max(1, Math.floor(agentDuties.projectMaintenanceMinItemsForReview) || 1)],
        ['agent.project_maintenance.merge_candidate_max_items', Math.max(1, Math.floor(agentDuties.projectMaintenanceMergeCandidateMaxItems) || 1)],
        ['agent.stale_archival.enabled', agentDuties.staleArchivalEnabled],
        ['agent.stale_archival.active_to_stale_days', Math.max(1, Math.floor(agentDuties.staleActiveToStaleDays) || 1)],
        ['agent.stale_archival.stale_to_archived_days', Math.max(1, Math.floor(agentDuties.staleStaleToArchivedDays) || 1)],
        ['agent.stale_archival.archived_to_pending_delete_days', Math.max(1, Math.floor(agentDuties.staleArchivedToPendingDeleteDays) || 1)],
      ];
      for (const [key, value] of dutyUpdates) {
        const response = await window.vaultAPI.setSetting(key, value);
        if (!response.success) {
          throw new Error(response.error || `Failed to save ${key}`);
        }
      }

      setMessage('Settings saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  }

  async function copyText(token: string, value: string, successMessage?: string) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
      } else {
        const textArea = document.createElement('textarea');
        textArea.value = value;
        textArea.setAttribute('readonly', 'true');
        textArea.style.position = 'absolute';
        textArea.style.left = '-9999px';
        document.body.appendChild(textArea);
        textArea.select();
        document.execCommand('copy');
        document.body.removeChild(textArea);
      }

      setCopiedToken(token);
      if (successMessage) {
        setMessage(successMessage);
        setError(null);
      }

      window.setTimeout(() => {
        setCopiedToken((current) => (current === token ? null : current));
      }, 1600);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Copy failed');
    }
  }

  async function getSkillFile(entry: SkillEntry): Promise<VaultSkillFile> {
    if (skillFiles[entry.id]) {
      return skillFiles[entry.id];
    }

    setLoadingSkillId(entry.id);

    try {
      const response = await window.vaultAPI.readSkillFile(entry.path);
      if (!response.success || !response.data) {
        throw new Error(response.error || `Failed to read ${entry.path}`);
      }

      setSkillFiles((current) => ({
        ...current,
        [entry.id]: response.data!,
      }));

      return response.data;
    } finally {
      setLoadingSkillId((current) => (current === entry.id ? null : current));
    }
  }

  async function handleCopySkillFile(entry: SkillEntry) {
    try {
      const skillFile = await getSkillFile(entry);
      await copyText(`${entry.id}-file`, skillFile.content, `Copied ${skillFile.filename}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to copy ${entry.title}`);
    }
  }

  async function handleDownloadSkillFile(entry: SkillEntry) {
    try {
      const skillFile = await getSkillFile(entry);
      const blob = new Blob([skillFile.content], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = skillFile.filename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      setMessage(`Downloaded ${skillFile.filename}.`);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to download ${entry.title}`);
    }
  }

  function renderOverviewTab() {
    return (
      <div className="settings-tab-panel">
        <section className="section-intro">
          <div className="section-intro-copy">
            <span className="section-intro-eyebrow">Settings</span>
            <div className="section-intro-title">Where this vault runs and how it is meant to be used</div>
            <p className="section-intro-text">This tab shows the live runtime and product orientation. Project reviews and the clean-up of old memories are under “Memory upkeep”.</p>
          </div>
          <div className="section-intro-meta">
            <span className="section-intro-chip">runtime</span>
            <span className="section-intro-chip">status</span>
          </div>
        </section>

        <section className="settings-overview-grid">
          <article className="hero-card">
            <span className="hero-card-label">Connected root</span>
            <strong className="hero-card-value hero-card-value-compact">{vaultStatus?.root ? 'Live vault' : 'Unavailable'}</strong>
            <span className="hero-card-note">{vaultStatus?.root || 'The current desktop process has not reported a live vault root.'}</span>
          </article>
          <article className="hero-card">
            <span className="hero-card-label">AI models</span>
            <strong className="hero-card-value hero-card-value-compact">None</strong>
            <span className="hero-card-note">Vault never calls one. Your own agents do the thinking, through MCP.</span>
          </article>
        </section>

        <section className="panel settings-section">
          <div className="panel-header">
            <div>
              <div className="panel-title">Core operating modes</div>
              <div className="panel-subtitle">Treat Vault as the memory system first. External clients stay the AI surface through MCP.</div>
            </div>
            <ShieldCheck size={18} className="panel-icon" />
          </div>

          <div className="note-card">
            <p>The product center is local structured memory: save durable outcomes, recall them with low context cost, and keep the file-backed vault readable on disk.</p>
            <p>The main distinction is simple: MCP means another client calls Vault tools, while Vault remains the local memory and workflow source of truth.</p>
          </div>

          <div className="settings-card-grid">
            <WorkflowCard
              title="Vault memory core"
              description="This is the part that should feel finished first."
              steps={[
                'Vault stores structured memory locally and keeps readable files on disk.',
                'Recall searches saved decisions, summaries, plans, references, and handoffs.',
                'Desktop, CLI, and MCP all sit on top of the same memory store.',
              ]}
            />
            <WorkflowCard
              title="External clients through MCP"
              description="Use this when Codex, Claude Desktop, Claude Code, or another MCP client should stay the AI."
              steps={[
                'Client stays the model and conversation surface.',
                'Vault exposes recall and save tools through MCP.',
                'Use this path when you want external tools to call Vault memory directly.',
              ]}
            />
            <WorkflowCard
              title="MCP operating guide"
              description="Use this when client agents need consistent recall and save habits."
              steps={[
                'Install the full Codex or Claude guide in the target client.',
                'Connect the vault-memory MCP server from Client setup.',
                'Verify one recall at session start and one save after a meaningful outcome.',
              ]}
            />
          </div>
        </section>

        <div className="settings-grid">
          <section className="panel settings-section">
            <div className="panel-header">
              <div>
                <div className="panel-title">Vault runtime</div>
                <div className="panel-subtitle">What this desktop session is currently attached to.</div>
              </div>
              <FolderRoot size={18} className="panel-icon" />
            </div>

            <div className="field-grid">
              <label className="field-row">
                <span className="field-label">Live vault root</span>
                <input className="text-input" value={vaultStatus?.root || 'Unavailable'} readOnly />
              </label>

              <label className="field-row">
                <span className="field-label">Configured default root</span>
                <input className="text-input" value={vaultRootSetting} readOnly />
                <span className="field-help">Shown for visibility only. The current session root is controlled by the running main process.</span>
              </label>

              <label className="field-row">
                <span className="field-label">Known projects</span>
                <input className="text-input" value={String(vaultStatus?.projects.length || 0)} readOnly />
              </label>
            </div>
          </section>

          <section className="panel settings-section">
            <div className="panel-header">
              <div>
                <div className="panel-title">Current product focus</div>
                <div className="panel-subtitle">What is meant to feel solid now versus what is still secondary.</div>
              </div>
              <ShieldCheck size={18} className="panel-icon" />
            </div>

            <div className="note-card">
              <p>This desktop UI writes settings to the local vault store and reloads them on refresh.</p>
              <p>Core memory, structured save, recall ranking, similarity checks, and file-backed persistence are the product center. The multi-agent control plane is still secondary to this memory workflow.</p>
            </div>
          </section>
        </div>
      </div>
    );
  }

  function renderMemoryTab() {
    return (
      <div className="settings-tab-panel">
        <section className="section-intro">
          <div className="section-intro-copy">
            <span className="section-intro-eyebrow">Memory upkeep</span>
            <div className="section-intro-title">Let Vault review projects and clean up old memories</div>
            <p className="section-intro-text">Both are off until you turn them on. Reviews only make suggestions, and nothing is deleted for good without your answer.</p>
          </div>
          <div className="section-intro-meta">
            <span className="section-intro-chip">project review</span>
            <span className="section-intro-chip">clean-up</span>
          </div>
        </section>

        <div className="settings-grid">
          <section className="panel settings-section">
            <div className="panel-header">
              <div>
                <div className="panel-title">Agent duties</div>
                <div className="panel-subtitle">Work that Vault does by itself, with fixed rules and no AI.</div>
              </div>
              <Gauge size={18} className="panel-icon" />
            </div>

            <div className="field-grid">
              <label className="toggle-row">
                <div>
                  <span className="field-label">Project review duty</span>
                  <span className="field-help">After a save, looks for projects that are probably the same one, and suggests merging them. You answer under Reviews, or when an agent asks you.</span>
                </div>
                <input
                  type="checkbox"
                  checked={agentDuties.projectMaintenanceEnabled}
                  onChange={(event) => setAgentDuties((d) => ({ ...d, projectMaintenanceEnabled: event.target.checked }))}
                />
              </label>

              <div className="field-row-pair">
                <label className="field-row">
                  <span className="field-label">Cooldown days</span>
                  <input
                    className="text-input"
                    type="number"
                    min={0}
                    value={agentDuties.projectMaintenanceCooldownDays}
                    onChange={(event) => setAgentDuties((d) => ({ ...d, projectMaintenanceCooldownDays: Number(event.target.value) || 0 }))}
                  />
                  <span className="field-help">Minimum days between reviews of the same project.</span>
                </label>

                <label className="field-row">
                  <span className="field-label">Min items for review</span>
                  <input
                    className="text-input"
                    type="number"
                    min={1}
                    value={agentDuties.projectMaintenanceMinItemsForReview}
                    onChange={(event) => setAgentDuties((d) => ({ ...d, projectMaintenanceMinItemsForReview: Number(event.target.value) || 1 }))}
                  />
                  <span className="field-help">Skip projects with fewer items than this.</span>
                </label>

                <label className="field-row">
                  <span className="field-label">Merge-candidate max items</span>
                  <input
                    className="text-input"
                    type="number"
                    min={1}
                    value={agentDuties.projectMaintenanceMergeCandidateMaxItems}
                    onChange={(event) => setAgentDuties((d) => ({ ...d, projectMaintenanceMergeCandidateMaxItems: Number(event.target.value) || 1 }))}
                  />
                  <span className="field-help">Only propose merging projects with at most this many items (avoids accidental large merges).</span>
                </label>
              </div>

              <label className="toggle-row">
                <div>
                  <span className="field-label">Clean-up of old memories (stale → archived → waiting for deletion)</span>
                  <span className="field-help">Moves memories that nobody uses one step further at a time. Once archived, recall leaves them out. They are deleted only when you say so.</span>
                </div>
                <input
                  type="checkbox"
                  checked={agentDuties.staleArchivalEnabled}
                  onChange={(event) => setAgentDuties((d) => ({ ...d, staleArchivalEnabled: event.target.checked }))}
                />
              </label>

              <div className="field-row-pair">
                <label className="field-row">
                  <span className="field-label">Active → stale (days)</span>
                  <input
                    className="text-input"
                    type="number"
                    min={1}
                    value={agentDuties.staleActiveToStaleDays}
                    onChange={(event) => setAgentDuties((d) => ({ ...d, staleActiveToStaleDays: Number(event.target.value) || 1 }))}
                  />
                  <span className="field-help">Untouched + low-usage items move to stale after this many days.</span>
                </label>

                <label className="field-row">
                  <span className="field-label">Stale → archived (days)</span>
                  <input
                    className="text-input"
                    type="number"
                    min={1}
                    value={agentDuties.staleStaleToArchivedDays}
                    onChange={(event) => setAgentDuties((d) => ({ ...d, staleStaleToArchivedDays: Number(event.target.value) || 1 }))}
                  />
                  <span className="field-help">Stale items rest this long before becoming archived.</span>
                </label>

                <label className="field-row">
                  <span className="field-label">Archived → pending delete (days)</span>
                  <input
                    className="text-input"
                    type="number"
                    min={1}
                    value={agentDuties.staleArchivedToPendingDeleteDays}
                    onChange={(event) => setAgentDuties((d) => ({ ...d, staleArchivedToPendingDeleteDays: Number(event.target.value) || 1 }))}
                  />
                  <span className="field-help">Archived items rest this long before queuing for human delete review.</span>
                </label>
              </div>
            </div>
          </section>
        </div>

      </div>
    );
  }

  function renderExtensionsTab() {
    const graphifyModel = graphifyConfig
      ? buildGraphifySettingsViewModel({
          config: graphifyConfig,
          runtimeStatus: graphifyRuntimeStatus,
          installPlan: graphifyInstallPlan,
          detectionError: graphifyError,
          updateCheck: graphifyUpdateCheck,
          updating: graphifyUpdating,
        })
      : null;
    const GraphifyStateIcon = graphifyModel?.state === 'installed'
      ? CheckCircle2
      : graphifyModel?.state === 'failed'
        ? AlertTriangle
        : Network;
    const vaultCollabReady = Boolean(vaultCollabRuntimeStatus?.ready);
    const vaultCollabConfigured = Boolean(vaultCollabRuntimeStatus?.configured);
    const vaultCollabStatusBadge = vaultCollabReady ? 'installed' : vaultCollabConfigured ? 'needs install' : 'not installed';
    const VaultCollabStateIcon = vaultCollabReady
      ? CheckCircle2
      : vaultCollabConfigured
        ? AlertTriangle
        : Bot;
    const currentVaultCollabSourcePath = vaultCollabConfig?.localSourceCheckoutPath || vaultCollabConfig?.managedRuntimePath || null;
    const vaultCollabUsesManagedInstall = vaultCollabConfig?.runtimeMode === 'managed';
    const vaultCollabInstallSourceLabel = vaultCollabUsesManagedInstall ? 'GitHub managed install' : 'Developer local source';
    const vaultCollabRepositoryUrl = vaultCollabInstallPlan?.repositoryUrl || DEFAULT_VAULT_COLLAB_REPOSITORY_URL;
    const vaultCollabRuntimeSource = vaultCollabUsesManagedInstall
      ? vaultCollabRepositoryUrl
      : vaultCollabRuntimeStatus?.sourceRoot.path || vaultCollabConfig?.localSourceCheckoutPath || vaultCollabConfig?.managedRuntimePath || 'unresolved';
    const vaultCollabPackageLabel = vaultCollabUsesManagedInstall
      ? vaultCollabReady ? 'GitHub npm exec checked' : 'GitHub npm exec'
      : vaultCollabRuntimeStatus?.packageInfo.available
        ? `${vaultCollabRuntimeStatus.packageInfo.name || 'vault-collab'} ${vaultCollabRuntimeStatus.packageInfo.version || ''}`.trim()
        : 'missing';
    const vaultCollabCliLabel = vaultCollabUsesManagedInstall
      ? vaultCollabReady ? 'npm exec checked' : 'npm exec preview'
      : vaultCollabRuntimeStatus?.cli.available ? 'available' : 'missing';
    const vaultCollabMcpLabel = vaultCollabUsesManagedInstall
      ? 'npm exec command'
      : vaultCollabRuntimeStatus?.mcpServer.available ? 'available' : 'missing';
    const detectedVaultCollabSourceAvailable = Boolean(
      vaultCollabDetectedSource?.detected
      && vaultCollabDetectedSource.path
      && vaultCollabDetectedSource.path !== currentVaultCollabSourcePath,
    );

    return (
      <div className="settings-tab-panel">
        <section className="section-intro">
          <div className="section-intro-copy">
            <span className="section-intro-eyebrow">Extensions</span>
            <div className="section-intro-title">Extensions stay optional, local, and explicitly installed</div>
            <p className="section-intro-text">Detect Graphify and Vault Collab settings, inspect install plans, and keep every extension boundary visible before the dashboard uses it.</p>
          </div>
          <div className="section-intro-meta">
            <span className="section-intro-chip">optional runtime</span>
            <span className="section-intro-chip">managed artifacts</span>
            <span className="section-intro-chip">manual install</span>
            <button
              type="button"
              className="header-button header-button-compact"
              onClick={() => {
                void loadGraphifyExtension();
                void loadVaultCollabExtension();
              }}
              disabled={loadingGraphify || loadingVaultCollab}
            >
              <RefreshCw size={15} />
              <span>{loadingGraphify || loadingVaultCollab ? 'Detecting' : 'Detect'}</span>
            </button>
          </div>
        </section>

        <section className="panel settings-section graphify-settings-panel">
          <div className="panel-header">
            <div>
              <div className="panel-title">Graphify</div>
              <div className="panel-subtitle">Runtime status, installer preview, and developer source mode.</div>
            </div>
            <GraphifyStateIcon size={18} className="panel-icon" />
          </div>

          {!graphifyConfig || !graphifyModel ? (
            <div className="empty-state">{loadingGraphify ? 'Detecting Graphify runtime...' : 'Graphify extension status is unavailable.'}</div>
          ) : (
            <>
              <div className={`graphify-status-card graphify-status-card-${graphifyModel.state}`}>
                <div className="graphify-status-main">
                  <span className="graphify-status-icon">
                    <GraphifyStateIcon size={18} />
                  </span>
                  <div>
                    <strong>{graphifyModel.primaryLabel}</strong>
                    <p>{graphifyModel.detail}</p>
                  </div>
                </div>
                <div className="graphify-status-meta">
                  <span>{graphifyConfig.runtimeMode}</span>
                  <strong>{graphifyModel.installedVersion || 'not installed'}</strong>
                  {graphifyModel.latestVersion ? (
                    <span>{graphifyModel.updateAvailable ? `update ${graphifyModel.latestVersion}` : `latest ${graphifyModel.latestVersion}`}</span>
                  ) : null}
                </div>
              </div>

              {graphifyModel.errorMessage ? (
                <div className="note-card note-card-warning">
                  <p>{graphifyModel.errorMessage}</p>
                </div>
              ) : null}

              <div className="settings-card-grid">
                <div className="snippet-card">
                  <div className="snippet-head">
                    <div>
                      <div className="field-label">Managed runtime</div>
                      <div className="field-help">{graphifyConfig.managedRuntimePath}</div>
                    </div>
                    <FolderRoot size={17} />
                  </div>
                  <ul className="settings-guide-list">
                    <li>Profile: {graphifyConfig.installProfile}</li>
                    <li>Extras: {graphifyConfig.installExtras.length > 0 ? graphifyConfig.installExtras.join(', ') : 'none'}</li>
                    <li>Auto-build debounce: {Math.round(graphifyConfig.debounce.autoBuildDelayMs / 1000)}s</li>
                  </ul>
                </div>

                <div className="snippet-card">
                  <div className="snippet-head">
                    <div>
                      <div className="field-label">Detected tools</div>
                      <div className="field-help">Python, uv, pipx, and graphify are detected through a safe IPC call.</div>
                    </div>
                    <Terminal size={17} />
                  </div>
                  <div className="graphify-tool-grid">
                    {[
                      ['Python', graphifyRuntimeStatus?.python],
                      ['uv', graphifyRuntimeStatus?.uv],
                      ['pipx', graphifyRuntimeStatus?.pipx],
                      ['Graphify', graphifyRuntimeStatus?.graphify],
                    ].map(([label, tool]) => (
                      <div key={String(label)} className="graphify-tool-row">
                        <span>{String(label)}</span>
                        <strong>{tool && typeof tool === 'object' && tool.available ? tool.version || 'available' : 'missing'}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {graphifyModel.state === 'installed' ? (
                <div className="snippet-card">
                  <div className="snippet-head">
                    <div>
                      <div className="field-label">Runtime updates</div>
                      <div className="field-help">
                        {graphifyModel.updateAvailable && graphifyModel.latestVersion
                          ? `Graphify ${graphifyModel.latestVersion} is published on PyPI (installed: ${graphifyModel.installedVersion ?? 'unknown'}). Updating upgrades the managed runtime and queues project graph rebuilds so new features (like named communities) appear.`
                          : graphifyModel.updateCheckError
                            ? `Update check failed: ${graphifyModel.updateCheckError}`
                            : graphifyModel.actions.update.reason || 'Vault checks PyPI for newer Graphify releases on every detect.'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="header-button"
                      onClick={() => void runGraphifyUpdate()}
                      disabled={!graphifyModel.actions.update.enabled}
                      title={graphifyModel.actions.update.reason || graphifyModel.actions.update.label}
                    >
                      <RefreshCw size={16} />
                      <span>{graphifyModel.actions.update.label}</span>
                    </button>
                  </div>
                  {graphifyUpdateResult ? (
                    <div className={`note-card${graphifyUpdateResult.ok ? '' : ' note-card-warning'}`}>
                      <p>{graphifyUpdateResult.message}</p>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {graphifyModel.state !== 'installed' ? (
                <div className="snippet-card">
                  <div className="snippet-head">
                    <div>
                      <div className="field-label">Install preview</div>
                      <div className="field-help">Vault shows commands before any install and never silently installs Graphify.</div>
                    </div>
                    <button
                      type="button"
                      className="header-button"
                      onClick={() => void copyText('graphify-install-plan', graphifyModel.installCommands.join('\n'))}
                      disabled={!graphifyModel.actions.install.enabled || graphifyModel.installCommands.length === 0}
                      title={graphifyModel.actions.install.reason || graphifyModel.actions.install.label}
                    >
                      <Copy size={16} />
                      <span>{copiedToken === 'graphify-install-plan' ? 'Copied' : graphifyModel.actions.install.label}</span>
                    </button>
                  </div>
                  <pre className="snippet-block">
                    {graphifyModel.installCommands.length > 0
                      ? graphifyModel.installCommands.join('\n')
                      : graphifyModel.actions.install.reason || 'No install command is available.'}
                  </pre>
                </div>
              ) : null}
            </>
          )}
        </section>

        <section className="panel settings-section graphify-settings-panel vault-collab-settings-panel">
          <div className="panel-header">
            <div>
              <div className="panel-title">Vault Collab</div>
              <div className="panel-subtitle">Install from the public GitHub repo, or point Vault at a local checkout while developing the extension.</div>
            </div>
            <VaultCollabStateIcon size={18} className="panel-icon" />
          </div>

          {!vaultCollabConfig ? (
            <div className="empty-state">{loadingVaultCollab ? 'Detecting Vault Collab runtime...' : 'Vault Collab extension status is unavailable.'}</div>
          ) : (
            <>
              <div className={`graphify-status-card vault-collab-status-card ${vaultCollabReady ? 'vault-collab-status-card-ready' : ''}`}>
                <div className="graphify-status-main">
                  <span className="graphify-status-icon">
                    <VaultCollabStateIcon size={18} />
                  </span>
                  <div>
                    <strong>{vaultCollabReady ? 'Ready for dashboard wiring' : vaultCollabConfigured ? 'Configuration needs install' : 'Choose a runtime source'}</strong>
                    <p>{vaultCollabRuntimeStatus?.message || vaultCollabError || 'Vault Collab has not been detected yet.'}</p>
                  </div>
                </div>
                <div className="graphify-status-meta">
                  <span>{vaultCollabInstallSourceLabel}</span>
                  <strong>{vaultCollabStatusBadge}</strong>
                </div>
              </div>

              <div className="note-card">
                <p>Default install source: {vaultCollabRepositoryUrl}</p>
                <p>Managed mode is the normal user flow. Local repo mode is only a developer shortcut for this machine or another manually cloned checkout.</p>
              </div>

              {vaultCollabError ? (
                <div className="note-card note-card-warning">
                  <p>{vaultCollabError}</p>
                </div>
              ) : null}

              <div className="settings-card-grid">
                <div className="snippet-card">
                  <div className="snippet-head">
                    <div>
                      <div className="field-label">Runtime source</div>
                      <div className="field-help">{vaultCollabRuntimeSource}</div>
                    </div>
                    <FolderRoot size={17} />
                  </div>
                  <ul className="settings-guide-list">
                    <li>Mode: {vaultCollabInstallSourceLabel}</li>
                    <li>Repository: {vaultCollabRepositoryUrl}</li>
                    <li>CLI: {vaultCollabCliLabel}</li>
                    <li>MCP server: {vaultCollabMcpLabel}</li>
                  </ul>
                  {vaultCollabDetectedSource ? (
                    <p className="field-help">
                      {vaultCollabDetectedSource.detected && vaultCollabDetectedSource.path
                        ? `Detected repo: ${vaultCollabDetectedSource.path}`
                        : vaultCollabDetectedSource.reason}
                    </p>
                  ) : null}
                  <div className="inline-actions">
                    {!vaultCollabUsesManagedInstall ? (
                      <button type="button" className="primary-button" onClick={() => void useManagedVaultCollabRuntime()} disabled={loadingVaultCollab}>
                        <Download size={16} />
                        <span>Use GitHub install</span>
                      </button>
                    ) : null}
                    {detectedVaultCollabSourceAvailable ? (
                      <button type="button" className="header-button" onClick={() => void useDetectedVaultCollabSourcePath()} disabled={loadingVaultCollab}>
                        <CheckCircle2 size={16} />
                        <span>Use local repo</span>
                      </button>
                    ) : null}
                    <button type="button" className="header-button" onClick={() => void chooseVaultCollabSourcePath()} disabled={loadingVaultCollab}>
                      <FolderRoot size={16} />
                      <span>{loadingVaultCollab ? 'Opening...' : 'Choose local source'}</span>
                    </button>
                    <button type="button" className="header-button" onClick={() => void loadVaultCollabExtension()} disabled={loadingVaultCollab}>
                      <RefreshCw size={16} />
                      <span>{loadingVaultCollab ? 'Detecting...' : 'Detect'}</span>
                    </button>
                  </div>
                </div>

                <div className="snippet-card">
                  <div className="snippet-head">
                    <div>
                      <div className="field-label">Local database</div>
                      <div className="field-help">{vaultCollabConfig.databasePath}</div>
                    </div>
                    <Terminal size={17} />
                  </div>
                  <div className="graphify-tool-grid">
                    {[
                      ['Package', vaultCollabPackageLabel],
                      ['Database', vaultCollabRuntimeStatus?.database.available ? 'exists' : 'will be created'],
                      ['CLI', vaultCollabUsesManagedInstall ? 'GitHub npm exec' : vaultCollabRuntimeStatus?.cli.path || 'unresolved'],
                    ].map(([label, value]) => (
                      <div key={label} className="graphify-tool-row">
                        <span>{label}</span>
                        <strong>{value}</strong>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="snippet-card">
                <div className="snippet-head">
                  <div>
                    <div className="field-label">Install preview</div>
                    <div className="field-help">
                      {vaultCollabUsesManagedInstall
                        ? 'Normal user flow: run the verified GitHub npm exec health check and open the local SQLite database.'
                        : 'Developer shortcut: build the selected local checkout. Switch back to GitHub install for the normal user flow.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    className="header-button"
                    onClick={() => void copyText('vault-collab-install-plan', vaultCollabInstallPlan?.commands.join('\n') || '')}
                    disabled={!vaultCollabInstallPlan || vaultCollabInstallPlan.commands.length === 0}
                  >
                    <Copy size={16} />
                    <span>{copiedToken === 'vault-collab-install-plan' ? 'Copied' : 'Copy plan'}</span>
                  </button>
                </div>
                <pre className="snippet-block">
                  {vaultCollabInstallPlan?.commands.length
                    ? vaultCollabInstallPlan.commands.join('\n')
                    : 'Choose a Vault Collab source folder to generate an install plan.'}
                </pre>
                {vaultCollabInstallPlan?.notes.length ? (
                  <ul className="settings-guide-list">
                    {vaultCollabInstallPlan.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </>
          )}
        </section>
      </div>
    );
  }

  function renderConnectionsTab() {
    return (
      <div className="settings-tab-panel">
        <section className="section-intro">
          <div className="section-intro-copy">
            <span className="section-intro-eyebrow">Connections</span>
            <div className="section-intro-title">Connect the client first, then install the operating guide</div>
            <p className="section-intro-text">This tab is about external MCP wiring. The client keeps being the AI surface, while Vault stays the memory server and workflow source of truth.</p>
          </div>
          <div className="section-intro-meta">
            <span className="section-intro-chip">MCP setup</span>
            <span className="section-intro-chip">client configs</span>
            <span className="section-intro-chip">guided install</span>
          </div>
        </section>

        <ConnectPanel copyText={copyText} copiedToken={copiedToken} />
      </div>
    );
  }

  function renderSkillsTab() {
    return (
      <div className="settings-tab-panel">
        <section className="section-intro">
          <div className="section-intro-copy">
            <span className="section-intro-eyebrow">Skills</span>
            <div className="section-intro-title">Install the full guidance file, not a shortened reminder</div>
            <p className="section-intro-text">These files teach Codex or Claude when to recall, when to save, how brain bootstrap works, and how to use the optional Vault Collab inbox. They are meant to be copied whole.</p>
          </div>
          <div className="section-intro-meta">
            <span className="section-intro-chip">full markdown files</span>
            <span className="section-intro-chip">copy-ready prompts</span>
            <span className="section-intro-chip">stable file paths</span>
          </div>
        </section>

        <section className="panel settings-section">
          <div className="panel-header">
            <div>
              <div className="panel-title">Skills</div>
              <div className="panel-subtitle">Install the full file into the target client workflow. Copying only the path or a short note is usually not enough.</div>
            </div>
            <BookCopy size={18} className="panel-icon" />
          </div>

          <div className="note-card">
            <p>Best practice: keep the full Markdown skill file in the target client instruction system or project guidance, and keep the file path stable so future setup prompts can reference it directly.</p>
            <p>These guides assume the client connects to Vault through MCP and calls the memory tools directly.</p>
          </div>
        </section>

        <section className="panel settings-section">
          <div className="panel-header">
            <div>
              <div className="panel-title">Skill setup flows</div>
              <div className="panel-subtitle">Start here if you want the shortest path to a working install.</div>
            </div>
            <BookCopy size={18} className="panel-icon" />
          </div>

          <div className="settings-card-grid">
            <WorkflowCard
              title="Codex"
              description="Use this when Codex should keep recalling and saving Vault context while working in this repository."
              steps={[
                'Connect Vault MCP from the MCP setup tab.',
                'Install the Codex guide or copy the full codex-vault-skill.md file into stable project instructions.',
                'Verify by asking Codex to call vault_recall_context before work and vault_save_memory after a meaningful change.',
              ]}
            />
            <WorkflowCard
              title="Claude"
              description="Use this when Claude Desktop or Claude Code should keep the same Vault memory habits."
              steps={[
                'Connect Vault MCP for Claude Desktop or Claude Code.',
                'Install the Claude guide or copy the full claude-vault-skill.md file into CLAUDE.md or project instructions.',
                'Verify with one recall call at session start and one save call after a real implementation step.',
              ]}
            />
            <WorkflowCard
              title="Other MCP clients"
              description="Use this when a different stdio MCP client should access Vault memory."
              steps={[
                'Copy the generic MCP command or JSON config from Client setup.',
                'Add the full skill guidance to the client instruction system if it supports project instructions.',
                'Verify with vault_get_latest, then save one small test memory through that client.',
              ]}
            />
          </div>
        </section>

        <section className="panel settings-section">
          <div className="panel-header">
            <div>
              <div className="panel-title">Skill files</div>
              <div className="panel-subtitle">Copy the full file first. Copy the path only when another setup flow needs to reference it.</div>
            </div>
            <BookCopy size={18} className="panel-icon" />
          </div>

          <div className="settings-card-grid">
            {SKILL_ENTRIES.map((entry) => (
              <div key={entry.id} className="snippet-card">
                <div className="snippet-head">
                  <div>
                    <div className="field-label">{entry.title}</div>
                    <div className="field-help">{entry.summary}</div>
                  </div>
                  <div className="inline-actions">
                    <button type="button" className="header-button" onClick={() => void copyText(`${entry.id}-path`, entry.path)}>
                      <Copy size={16} />
                      <span>{copiedToken === `${entry.id}-path` ? 'Copied' : 'Copy path'}</span>
                    </button>
                    <button
                      type="button"
                      className="header-button"
                      onClick={() => void handleCopySkillFile(entry)}
                      disabled={loadingSkillId === entry.id}
                    >
                      <Copy size={16} />
                      <span>{loadingSkillId === entry.id ? 'Loading...' : copiedToken === `${entry.id}-file` ? 'Copied' : 'Copy full .md'}</span>
                    </button>
                    <button
                      type="button"
                      className="header-button"
                      onClick={() => void handleDownloadSkillFile(entry)}
                      disabled={loadingSkillId === entry.id}
                    >
                      <Download size={16} />
                      <span>{loadingSkillId === entry.id ? 'Loading...' : 'Download .md'}</span>
                    </button>
                  </div>
                </div>
                <pre className="snippet-block">{`Path: ${entry.path}\n\n${entry.snippet}`}</pre>
                <div className="inline-actions">
                  <button type="button" className="header-button" onClick={() => void copyText(`${entry.id}-assist`, entry.assistantPrompt)}>
                    <Copy size={16} />
                    <span>{copiedToken === `${entry.id}-assist` ? 'Copied' : 'Copy assistant setup prompt'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  function renderPromptsTab() {
    return (
      <div className="settings-tab-panel">
        <section className="section-intro">
          <div className="section-intro-copy">
            <span className="section-intro-eyebrow">Prompts</span>
            <div className="section-intro-title">Start from the smallest prompt that preserves the workflow</div>
            <p className="section-intro-text">These snippets are grouped for session start, save handoff, and correction. They are here to reduce repetition and keep the Vault workflow legible in real usage.</p>
          </div>
          <div className="section-intro-meta">
            <span className="section-intro-chip">recall templates</span>
            <span className="section-intro-chip">save templates</span>
            <span className="section-intro-chip">protocol reminders</span>
          </div>
        </section>

        <section className="panel settings-section">
          <div className="panel-header">
            <div>
              <div className="panel-title">Prompts</div>
              <div className="panel-subtitle">Reusable recall, save, and protocol prompts aligned with the Vault memory workflow.</div>
            </div>
            <ScrollText size={18} className="panel-icon" />
          </div>

          <div className="note-card">
            <p>These are operator-ready templates, not hidden system prompts. Use them as reusable starting points for Codex, Claude, or Vault desktop workflows.</p>
            <p>The normal rhythm is simple: recall before continuing prior work, save after a real outcome, and use the protocol reminder when a client starts drifting away from the Vault workflow.</p>
          </div>
        </section>

        <section className="panel settings-section">
          <div className="panel-header">
            <div>
              <div className="panel-title">Prompt workflow</div>
              <div className="panel-subtitle">Use the smallest prompt that fits the job.</div>
            </div>
            <ScrollText size={18} className="panel-icon" />
          </div>

          <div className="settings-card-grid">
            <WorkflowCard
              title="Continue prior work"
              description="Use the recall template before resuming implementation, debugging, or a partially finished UI flow."
              steps={[
                'Copy the Session-start recall prompt.',
                'Adjust the project, keywords, and query text to the current task.',
                'Run it before coding so the client starts with prior context instead of rediscovering it.',
              ]}
            />
            <WorkflowCard
              title="Save a meaningful outcome"
              description="Use the save template after a fix, decision, handoff, or reusable implementation result."
              steps={[
                'Copy the Implementation save prompt.',
                'Replace the title, summary, keywords, files, and next steps with the actual work you just completed.',
                'Save only higher-signal outcomes, not trivial edits.',
              ]}
            />
            <WorkflowCard
              title="Correct the workflow"
              description="Use the protocol reminder when a client stops recalling context, saving results, or naming memories clearly."
              steps={[
                'Copy the Protocol reminder snippet.',
                'Drop it into the active conversation or setup flow.',
                'Then continue with a proper recall or save call instead of repeating the whole explanation manually.',
              ]}
            />
          </div>
        </section>

        <section className="panel settings-section">
          <div className="panel-header">
            <div>
              <div className="panel-title">Prompt library</div>
              <div className="panel-subtitle">Copy a template, adjust it, then run it through the target client.</div>
            </div>
            <ScrollText size={18} className="panel-icon" />
          </div>

          <div className="settings-card-grid">
            {PROMPT_SNIPPETS.map((prompt) => (
              <div key={prompt.id} className="snippet-card">
                <div className="snippet-head">
                  <div>
                    <div className="field-label">{prompt.title}</div>
                    <div className="field-help">{prompt.description}</div>
                  </div>
                  <button type="button" className="header-button" onClick={() => void copyText(prompt.id, prompt.snippet)}>
                    <Copy size={16} />
                    <span>{copiedToken === prompt.id ? 'Copied' : 'Copy template'}</span>
                  </button>
                </div>
                <pre className="snippet-block">{prompt.snippet}</pre>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  function renderActiveTab() {
    switch (activeTab) {
      case 'overview':
        return renderOverviewTab();
      case 'memory':
        return renderMemoryTab();
      case 'extensions':
        return renderExtensionsTab();
      case 'connections':
        return renderConnectionsTab();
      case 'skills':
        return renderSkillsTab();
      case 'prompts':
        return renderPromptsTab();
      default:
        return renderOverviewTab();
    }
  }

  const activeTabMeta = SETTINGS_TABS.find((tab) => tab.id === activeTab) || SETTINGS_TABS[0];
  const activeTabIndex = SETTINGS_TABS.findIndex((tab) => tab.id === activeTab);
  const ActiveTabIcon = activeTabMeta.icon;
  const runtimeStatus = vaultStatus?.initialized ? 'Online' : loading ? 'Connecting' : 'Offline';
  const projectCount = vaultStatus?.projects.length || 0;
  const tabGroups = SETTINGS_TABS.reduce<Array<{ label: string; tabs: Array<(typeof SETTINGS_TABS)[number]> }>>((groups, tab) => {
    const existingGroup = groups.find((group) => group.label === tab.group);
    if (existingGroup) {
      existingGroup.tabs.push(tab);
      return groups;
    }

    groups.push({
      label: tab.group,
      tabs: [tab],
    });
    return groups;
  }, []);

  return (
    <div className="settings-layout settings-cockpit">
      <section className="settings-cockpit-header panel">
        <div className="settings-cockpit-copy">
          <span className="cockpit-kicker">Local configuration</span>
          <h2>Settings control surface</h2>
          <p>
            Configure local runtime behavior, client wiring, skill installs, prompt templates,
and memory upkeep without leaving the cockpit layout.
          </p>
        </div>

        <div className="settings-cockpit-metrics">
          <div className="settings-cockpit-metric">
            <span>Runtime</span>
            <strong>{runtimeStatus}</strong>
          </div>
          <div className="settings-cockpit-metric">
            <span>Projects</span>
            <strong>{projectCount}</strong>
          </div>
          <div className="settings-cockpit-metric">
            <span>Active tab</span>
            <strong>{activeTabMeta.label}</strong>
          </div>
        </div>
      </section>

      <div className="settings-shell">
        <aside className="settings-rail">
          <div className="panel settings-rail-card">
            <div>
              <span className="header-eyebrow">Settings workspace</span>
              <div className="panel-title">Local cockpit controls</div>
              <div className="panel-subtitle">Tabs are grouped by the actual Vault surfaces they configure.</div>
            </div>
            <div className="settings-rail-status-grid">
              <div className="settings-rail-status-row">
                <span>Mode</span>
                <strong>Dark local</strong>
              </div>
              <div className="settings-rail-status-row">
                <span>Vault root</span>
                <strong>{vaultStatus?.root ? 'Connected' : 'Unavailable'}</strong>
              </div>
              <div className="settings-rail-status-row">
                <span>Save scope</span>
                <strong>{activeTab === 'memory' ? 'Memory upkeep' : 'Nothing to save'}</strong>
              </div>
            </div>
          </div>

          <div className="settings-tab-strip panel">
            {tabGroups.map((group) => (
              <div key={group.label} className="settings-tab-group">
                <span className="settings-tab-group-label">{group.label}</span>
                <div className="settings-tab-group-items">
                  {group.tabs.map((tab) => (
                    (() => {
                      const TabIcon = tab.icon;
                      const tabIndex = SETTINGS_TABS.findIndex((item) => item.id === tab.id) + 1;

                      return (
                        <button
                          key={tab.id}
                          type="button"
                          className={`settings-tab-button ${activeTab === tab.id ? 'settings-tab-button-active' : ''}`}
                          onClick={() => setActiveTab(tab.id)}
                        >
                          <span className="settings-tab-icon">
                            <TabIcon size={16} />
                          </span>
                          <span className="settings-tab-copy">
                            <span className="settings-tab-label">{tab.label}</span>
                            <span className="settings-tab-description">{tab.description}</span>
                          </span>
                          <span className="settings-tab-index">{String(tabIndex).padStart(2, '0')}</span>
                        </button>
                      );
                    })()
                  ))}
                </div>
              </div>
            ))}
          </div>
        </aside>

        <div className="settings-main">
          <section className="settings-active-panel panel">
            <span className="settings-active-icon">
              <ActiveTabIcon size={20} />
            </span>
            <div className="settings-active-copy">
              <span className="settings-active-eyebrow">Settings / {activeTabMeta.group} / {String(activeTabIndex + 1).padStart(2, '0')}</span>
              <strong>{activeTabMeta.label}</strong>
              <span>{activeTabMeta.description}</span>
            </div>
            <div className="settings-active-actions">
              {message ? <span className="success-text">{message}</span> : null}
              {error ? <span className="error-text">{error}</span> : null}
              {!loading && !settingsLoaded ? (
                <button type="button" className="header-button" onClick={() => void loadSettings()}>
                  <RefreshCw size={16} />
                  <span>Try loading again</span>
                </button>
              ) : null}
              {activeTab === 'memory' ? (
                <button type="button" className="primary-button" onClick={() => void saveSettings()} disabled={loading || saving || !settingsLoaded}>
                  <Save size={16} />
                  <span>{saving ? 'Saving...' : 'Save settings'}</span>
                </button>
              ) : (
                <span className="settings-save-hint">No runtime save needed on this tab</span>
              )}
            </div>
          </section>

          {loading ? (
            <div className="panel empty-state">Loading settings...</div>
          ) : (
            renderActiveTab()
          )}
        </div>
      </div>
    </div>
  );
}
