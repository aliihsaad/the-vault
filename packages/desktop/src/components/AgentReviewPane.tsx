import { useEffect, useMemo, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Flag,
  Inbox,
  Play,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildPendingDeleteReviewQuery,
  describeProjectReviewResult,
} from '../agent-review-query.js';
import type { ReportListing } from '../../electron/user-actions.js';
import { groupReports } from '../report-ui.js';
import { MergePreview, useMergePreview } from './MergePreview.js';
import { ReportsReview } from './ReportsReview.js';

export type AgentReviewTab = 'proposals' | 'pending-deletes' | 'reports';

interface AgentReviewPaneProps {
  initialTab?: AgentReviewTab;
  onCountsChanged?: (counts: { proposals: number; pendingDeletes: number }) => void;
  onOpenMemory?: (itemUid: string) => void;
}

interface ProposalActionState {
  pending: boolean;
  rejectingNote: string;
  showRejectInput: boolean;
  showMergePreview: boolean;
  expandedEvidence: boolean;
  evidenceTitles: Record<string, string>;
  errorMessage: string | null;
}

const DEFAULT_ACTION_STATE: ProposalActionState = {
  pending: false,
  rejectingNote: '',
  showRejectInput: false,
  showMergePreview: false,
  expandedEvidence: false,
  evidenceTitles: {},
  errorMessage: null,
};

export function AgentReviewPane({ initialTab = 'proposals', onCountsChanged, onOpenMemory }: AgentReviewPaneProps) {
  const [activeTab, setActiveTab] = useState<AgentReviewTab>(initialTab);
  const [proposals, setProposals] = useState<VaultProjectProposal[]>([]);
  const [pendingDeletes, setPendingDeletes] = useState<VaultMemory[]>([]);
  const [reportListing, setReportListing] = useState<ReportListing>({ reports: [], toFix: '' });
  const [loadingReports, setLoadingReports] = useState(false);
  const [loadingProposals, setLoadingProposals] = useState(false);
  const [loadingPendingDeletes, setLoadingPendingDeletes] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [reviewProjects, setReviewProjects] = useState<VaultProject[]>([]);
  const [selectedReviewProject, setSelectedReviewProject] = useState('');
  const [runningProjectReview, setRunningProjectReview] = useState(false);
  const [projectReviewResult, setProjectReviewResult] = useState<VaultProjectReviewResult | null>(null);
  const [actionStateByUid, setActionStateByUid] = useState<Record<string, ProposalActionState>>({});
  const [confirmDeleteUid, setConfirmDeleteUid] = useState<string | null>(null);
  const [deletingUid, setDeletingUid] = useState<string | null>(null);
  const [restoringUid, setRestoringUid] = useState<string | null>(null);

  const proposalCount = proposals.length;

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    void refreshAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    onCountsChanged?.({
      proposals: proposalCount,
      pendingDeletes: pendingDeletes.length,
    });
  }, [proposalCount, pendingDeletes.length, onCountsChanged]);

  async function refreshProposals() {
    setLoadingProposals(true);
    try {
      const response = await window.vaultAPI.listProjectProposals({ status: 'pending' });
      if (response.success && Array.isArray(response.data)) {
        setProposals(response.data);
        setGlobalError(null);
      } else {
        setProposals([]);
        if (response.error) {
          setGlobalError(response.error);
        }
      }
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to load proposals');
    } finally {
      setLoadingProposals(false);
    }
  }

  async function refreshPendingDeletes() {
    setLoadingPendingDeletes(true);
    try {
      const response = await window.vaultAPI.findMemory(buildPendingDeleteReviewQuery());
      if (response.success && Array.isArray(response.data)) {
        setPendingDeletes(response.data);
        setGlobalError(null);
      } else {
        setPendingDeletes([]);
        if (response.error) {
          setGlobalError(response.error);
        }
      }
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to load pending deletes');
    } finally {
      setLoadingPendingDeletes(false);
    }
  }

  async function refreshReports() {
    setLoadingReports(true);
    try {
      const response = await window.vaultAPI.listReports();
      if (!response.success || !response.data) throw new Error(response.error);
      setReportListing(response.data);
    } catch (err) {
      setGlobalError(err instanceof Error && err.message ? err.message : 'Failed to load reports');
    } finally {
      setLoadingReports(false);
    }
  }

  async function refreshAll() {
    await Promise.all([refreshProposals(), refreshPendingDeletes(), refreshReports(), refreshReviewProjects()]);
  }

  async function refreshReviewProjects() {
    try {
      const status = await window.vaultAPI.status();
      const projects = Array.isArray(status.projects) ? status.projects : [];
      setReviewProjects(projects);
      setSelectedReviewProject((current) => current || projects[0]?.name || '');
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to load projects');
    }
  }

  async function runProjectReview() {
    const projectName = selectedReviewProject.trim();
    if (!projectName) {
      setGlobalError('Choose a project before running review');
      return;
    }

    setRunningProjectReview(true);
    setProjectReviewResult(null);
    try {
      const response = await window.vaultAPI.executeProjectReview(projectName, { force: true });
      if (!response.success || !response.data) {
        setGlobalError(response.error ?? 'Project review failed');
        return;
      }

      setProjectReviewResult(response.data);
      setGlobalError(null);
      await refreshProposals();
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Project review failed');
    } finally {
      setRunningProjectReview(false);
    }
  }

  function getActionState(uid: string): ProposalActionState {
    return actionStateByUid[uid] ?? DEFAULT_ACTION_STATE;
  }

  function patchActionState(uid: string, patch: Partial<ProposalActionState>) {
    setActionStateByUid((prev) => ({
      ...prev,
      [uid]: { ...DEFAULT_ACTION_STATE, ...prev[uid], ...patch },
    }));
  }

  async function toggleEvidence(proposal: VaultProjectProposal) {
    const state = getActionState(proposal.proposalUid);
    const expanding = !state.expandedEvidence;
    patchActionState(proposal.proposalUid, { expandedEvidence: expanding });

    if (!expanding) {
      return;
    }

    const missing = proposal.evidenceItemUids.filter((uid) => !state.evidenceTitles[uid]);
    if (missing.length === 0) {
      return;
    }

    const titleEntries = await Promise.all(
      missing.map(async (uid) => {
        try {
          const res = await window.vaultAPI.getMemoryDetail(uid, { countUse: false });
          if (res.success && res.data) {
            return [uid, res.data.title] as const;
          }
        } catch {
          // swallow per-item errors; just leave title unresolved
        }
        return [uid, '(missing)'] as const;
      }),
    );

    const titles = Object.fromEntries(titleEntries);
    patchActionState(proposal.proposalUid, {
      evidenceTitles: { ...state.evidenceTitles, ...titles },
    });
  }

  /** `expected` is the fingerprint of the merge preview the user confirmed. */
  async function acceptProposal(proposal: VaultProjectProposal, expected?: string) {
    patchActionState(proposal.proposalUid, { pending: true, showMergePreview: false, errorMessage: null });
    try {
      const response = await window.vaultAPI.decideProjectProposal({
        proposalUid: proposal.proposalUid,
        decision: 'accept',
        expected,
      });

      if (!response.success) {
        patchActionState(proposal.proposalUid, {
          pending: false,
          errorMessage: response.error ?? 'Accept failed',
        });
        return;
      }

      const result = response.data;
      if (result && result.applied === false) {
        patchActionState(proposal.proposalUid, {
          pending: false,
          errorMessage: result.error ?? 'Accept did not apply',
        });
        return;
      }

      await refreshProposals();
    } catch (err) {
      patchActionState(proposal.proposalUid, {
        pending: false,
        errorMessage: err instanceof Error ? err.message : 'Accept failed',
      });
    }
  }

  async function rejectProposal(proposal: VaultProjectProposal) {
    const state = getActionState(proposal.proposalUid);
    patchActionState(proposal.proposalUid, { pending: true, errorMessage: null });
    try {
      const response = await window.vaultAPI.decideProjectProposal({
        proposalUid: proposal.proposalUid,
        decision: 'reject',
        decisionNote: state.rejectingNote.trim() || undefined,
      });

      if (!response.success) {
        patchActionState(proposal.proposalUid, {
          pending: false,
          errorMessage: response.error ?? 'Reject failed',
        });
        return;
      }

      await refreshProposals();
    } catch (err) {
      patchActionState(proposal.proposalUid, {
        pending: false,
        errorMessage: err instanceof Error ? err.message : 'Reject failed',
      });
    }
  }

  async function restoreItem(item: VaultMemory) {
    setRestoringUid(item.itemUid);
    try {
      // A closed loop comes back closed, not as open work.
      const response = await window.vaultAPI.updateMemory(item.itemUid, { status: item.outcome ? 'resolved' : 'active' });
      if (!response.success) {
        setGlobalError(response.error ?? `Failed to restore ${item.itemUid}`);
        return;
      }
      setPendingDeletes((prev) => prev.filter((entry) => entry.itemUid !== item.itemUid));
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to restore item');
    } finally {
      setRestoringUid(null);
    }
  }

  async function permanentlyDelete(item: VaultMemory) {
    setDeletingUid(item.itemUid);
    try {
      const response = await window.vaultAPI.deleteMemories([item.itemUid]);
      if (!response.success) {
        setGlobalError(response.error ?? `Failed to delete ${item.itemUid}`);
        return;
      }
      setPendingDeletes((prev) => prev.filter((entry) => entry.itemUid !== item.itemUid));
      setConfirmDeleteUid(null);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Failed to delete item');
    } finally {
      setDeletingUid(null);
    }
  }

  const proposalsTabLabel = useMemo(() => `Proposals${proposalCount ? ` (${proposalCount})` : ''}`, [proposalCount]);
  const pendingDeletesTabLabel = useMemo(() => `Pending deletes${pendingDeletes.length ? ` (${pendingDeletes.length})` : ''}`, [pendingDeletes.length]);

  const newReportCount = groupReports(reportListing.reports).fresh.length;

  return (
    <div className="content-surface">
      <section className="section-intro">
        <div className="section-intro-copy">
          <span className="section-intro-eyebrow">Agent review</span>
          <div className="section-intro-title">What needs your decision</div>
          <p className="section-intro-text">Suggestions come from Vault's own review, and from agents whose client can't ask you directly. Memories waiting for deletion come from them too, and from the automatic clean-up. Reports say what went wrong for agents while they used Vault. Nothing here happens until you decide.</p>
        </div>
        <div className="section-intro-meta">
          <button type="button" className="header-button" onClick={() => void refreshAll()}>
            <RefreshCw size={16} />
            <span>Refresh</span>
          </button>
        </div>
      </section>

      <div className="panel">
        <div className="panel-header" style={{ paddingBottom: 0 }}>
          <nav className="agent-review-tabs" role="tablist" aria-label="Agent review tabs">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'proposals'}
              className={`agent-review-tab ${activeTab === 'proposals' ? 'active' : ''}`}
              onClick={() => setActiveTab('proposals')}
            >
              <Inbox size={16} />
              <span>{proposalsTabLabel}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'pending-deletes'}
              className={`agent-review-tab ${activeTab === 'pending-deletes' ? 'active' : ''}`}
              onClick={() => setActiveTab('pending-deletes')}
            >
              <Trash2 size={16} />
              <span>{pendingDeletesTabLabel}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'reports'}
              className={`agent-review-tab ${activeTab === 'reports' ? 'active' : ''}`}
              onClick={() => setActiveTab('reports')}
            >
              <Flag size={16} />
              <span>Reports{newReportCount ? ` (${newReportCount})` : ''}</span>
            </button>
          </nav>
          <div className="agent-review-runner" aria-label="Run project review">
            <select
              className="agent-review-project-select"
              value={selectedReviewProject}
              onChange={(event) => setSelectedReviewProject(event.target.value)}
              disabled={runningProjectReview || reviewProjects.length === 0}
            >
              {reviewProjects.length === 0 ? (
                <option value="">No projects</option>
              ) : (
                reviewProjects.map((project) => (
                  <option key={project.id} value={project.name}>{project.name}</option>
                ))
              )}
            </select>
            <button
              type="button"
              className="primary-button"
              disabled={runningProjectReview || !selectedReviewProject}
              onClick={() => void runProjectReview()}
            >
              <Play size={16} />
              <span>{runningProjectReview ? 'Reviewing...' : 'Run review now'}</span>
            </button>
          </div>
        </div>

        {globalError ? (
          <div className="empty-state empty-state-error" style={{ marginTop: 16 }}>{globalError}</div>
        ) : null}

        {projectReviewResult ? (
          <div className="agent-review-result">
            {describeProjectReviewResult(projectReviewResult)}
          </div>
        ) : null}

        {activeTab === 'proposals' ? (
          <ProposalsList
            proposals={proposals}
            loading={loadingProposals}
            getActionState={getActionState}
            onToggleEvidence={(proposal) => void toggleEvidence(proposal)}
            onAccept={(proposal, expected) => void acceptProposal(proposal, expected)}
            onShowMergePreview={(uid, show) => patchActionState(uid, { showMergePreview: show, showRejectInput: false, errorMessage: null })}
            onReject={(proposal) => void rejectProposal(proposal)}
            onRejectingNoteChange={(uid, value) => patchActionState(uid, { rejectingNote: value })}
            onShowRejectInput={(uid, show) => patchActionState(uid, { showRejectInput: show, errorMessage: null })}
          />
        ) : activeTab === 'reports' ? (
          <ReportsReview {...reportListing} loading={loadingReports} onDecided={refreshReports} onOpenMemory={onOpenMemory} />
        ) : (
          <PendingDeletesList
            items={pendingDeletes}
            loading={loadingPendingDeletes}
            confirmUid={confirmDeleteUid}
            restoringUid={restoringUid}
            deletingUid={deletingUid}
            onRestore={(item) => void restoreItem(item)}
            onRequestConfirm={(uid) => setConfirmDeleteUid(uid)}
            onCancelConfirm={() => setConfirmDeleteUid(null)}
            onConfirmDelete={(item) => void permanentlyDelete(item)}
          />
        )}
      </div>
    </div>
  );
}

interface ProposalsListProps {
  proposals: VaultProjectProposal[];
  loading: boolean;
  getActionState: (uid: string) => ProposalActionState;
  onToggleEvidence: (proposal: VaultProjectProposal) => void;
  onAccept: (proposal: VaultProjectProposal, expected?: string) => void;
  onShowMergePreview: (uid: string, show: boolean) => void;
  onReject: (proposal: VaultProjectProposal) => void;
  onRejectingNoteChange: (uid: string, value: string) => void;
  onShowRejectInput: (uid: string, show: boolean) => void;
}

function ProposalsList(props: ProposalsListProps) {
  const {
    proposals,
    loading,
    getActionState,
    onToggleEvidence,
    onAccept,
    onShowMergePreview,
    onReject,
    onRejectingNoteChange,
    onShowRejectInput,
  } = props;
  const isEmpty = proposals.length === 0;

  if (loading && isEmpty) {
    return <div className="empty-state">Loading proposals...</div>;
  }

  if (isEmpty) {
    return <div className="empty-state">Nothing is waiting for your decision.</div>;
  }

  return (
    <div className="agent-review-list">
      {proposals.map((proposal) => {
        const state = getActionState(proposal.proposalUid);
        return (
          <article key={proposal.proposalUid} className="agent-review-card">
            <header className="agent-review-card-header">
              <div className="agent-review-card-titles">
                <div className="agent-review-card-title">{proposal.project}</div>
                <div className="agent-review-card-subtitle">
                  <span className={`badge badge-${proposal.proposalType}`}>{proposal.proposalType}</span>
                  {typeof proposal.confidence === 'number' ? (
                    <span className="chip">confidence {proposal.confidence}</span>
                  ) : null}
                  <span className="agent-review-card-time">
                    suggested by {describeAuthor(proposal.createdBy)} {formatDistanceToNow(new Date(proposal.createdAt))} ago
                  </span>
                </div>
              </div>
            </header>

            <PayloadPreview payload={proposal.payload} />

            {proposal.rationale ? (
              <p className="agent-review-card-rationale">{proposal.rationale}</p>
            ) : null}

            {proposal.evidenceItemUids.length > 0 ? (
              <div className="agent-review-evidence">
                <button
                  type="button"
                  className="agent-review-evidence-toggle"
                  onClick={() => onToggleEvidence(proposal)}
                >
                  {state.expandedEvidence ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                  <span>Evidence ({proposal.evidenceItemUids.length})</span>
                </button>
                {state.expandedEvidence ? (
                  <ul className="agent-review-evidence-list">
                    {proposal.evidenceItemUids.map((uid) => (
                      <li key={uid}>
                        <span className="text-mono agent-review-evidence-uid">{uid}</span>
                        <span className="agent-review-evidence-title">
                          {state.evidenceTitles[uid] ?? 'loading...'}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}

            {state.errorMessage ? (
              <div className="agent-review-error">
                <AlertTriangle size={14} />
                <span>{state.errorMessage}</span>
              </div>
            ) : null}

            {proposal.payload.type === 'merge' && state.showMergePreview ? (
              <MergeConfirmation
                payload={proposal.payload}
                onConfirm={(fingerprint) => onAccept(proposal, fingerprint)}
                onCancel={() => onShowMergePreview(proposal.proposalUid, false)}
              />
            ) : (
              <footer className="agent-review-card-actions">
                <button
                  type="button"
                  className="primary-button"
                  disabled={state.pending}
                  onClick={() => (proposal.payload.type === 'merge' ? onShowMergePreview(proposal.proposalUid, true) : onAccept(proposal))}
                >
                  <Check size={16} />
                  <span>{state.pending ? 'Working...' : 'Accept'}</span>
                </button>

                {state.showRejectInput ? (
                  <div className="agent-review-reject-row">
                    <input
                      type="text"
                      className="agent-review-reject-note"
                      placeholder="Optional note (why rejected)"
                      value={state.rejectingNote}
                      onChange={(event) => onRejectingNoteChange(proposal.proposalUid, event.target.value)}
                      disabled={state.pending}
                    />
                    <button
                      type="button"
                      className="header-button danger-button"
                      disabled={state.pending}
                      onClick={() => onReject(proposal)}
                    >
                      <span>{state.pending ? 'Rejecting...' : 'Confirm reject'}</span>
                    </button>
                    <button
                      type="button"
                      className="pill-button"
                      disabled={state.pending}
                      onClick={() => onShowRejectInput(proposal.proposalUid, false)}
                    >
                      <X size={14} />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="pill-button"
                    disabled={state.pending}
                    onClick={() => onShowRejectInput(proposal.proposalUid, true)}
                  >
                    <X size={16} />
                    <span>Reject</span>
                  </button>
                )}
              </footer>
            )}
          </article>
        );
      })}
    </div>
  );
}

/** A merge can't be undone, so the user sees what it does before they confirm it. */
function MergeConfirmation({ payload, onConfirm, onCancel }: {
  payload: Extract<VaultProposalPayload, { type: 'merge' }>;
  onConfirm: (fingerprint: string) => void;
  onCancel: () => void;
}) {
  const state = useMergePreview(payload.sourceProject, payload.targetProject);
  const { preview } = state;
  return (
    <>
      <MergePreview {...state} />
      <footer className="agent-review-card-actions">
        <button type="button" className="header-button danger-button" disabled={!preview} onClick={() => preview && onConfirm(preview.fingerprint)}>
          <span>Yes, merge them</span>
        </button>
        <button type="button" className="pill-button" onClick={onCancel}>
          <span>Cancel</span>
        </button>
      </footer>
    </>
  );
}

/** Vault signs its own suggestions as `agent` or `system`. */
function describeAuthor(createdBy: string): string {
  return ['agent', 'system'].includes(createdBy) ? 'Vault' : createdBy;
}

interface PendingDeletesListProps {
  items: VaultMemory[];
  loading: boolean;
  confirmUid: string | null;
  restoringUid: string | null;
  deletingUid: string | null;
  onRestore: (item: VaultMemory) => void;
  onRequestConfirm: (uid: string) => void;
  onCancelConfirm: () => void;
  onConfirmDelete: (item: VaultMemory) => void;
}

function PendingDeletesList(props: PendingDeletesListProps) {
  const { items, loading, confirmUid, restoringUid, deletingUid, onRestore, onRequestConfirm, onCancelConfirm, onConfirmDelete } = props;

  if (loading && items.length === 0) {
    return <div className="empty-state">Loading pending deletes...</div>;
  }

  if (items.length === 0) {
    return <div className="empty-state">No memories are waiting to be deleted.</div>;
  }

  return (
    <div className="agent-review-list">
      {items.map((item) => {
        const isConfirming = confirmUid === item.itemUid;
        const isRestoring = restoringUid === item.itemUid;
        const isDeleting = deletingUid === item.itemUid;
        const lastSeen = item.lastAccessedAt ? new Date(item.lastAccessedAt) : null;

        return (
          <article key={item.itemUid} className="agent-review-card">
            <header className="agent-review-card-header">
              <div className="agent-review-card-titles">
                <div className="agent-review-card-title">{item.title}</div>
                <div className="agent-review-card-subtitle">
                  <span className={`badge badge-${item.memoryType}`}>{item.memoryType}</span>
                  <span className="chip">{item.project}</span>
                  <span className="agent-review-card-time">
                    created {formatDistanceToNow(new Date(item.createdAt))} ago
                  </span>
                </div>
              </div>
            </header>

            <p className="agent-review-card-summary">{item.summary}</p>

            <div className="agent-review-meta-row">
              <span>Used: <strong>{item.useCount}×</strong></span>
              <span>
                Last accessed: <strong>{lastSeen ? `${formatDistanceToNow(lastSeen)} ago` : 'never'}</strong>
              </span>
            </div>

            <footer className="agent-review-card-actions">
              <button
                type="button"
                className="pill-button"
                disabled={isRestoring || isDeleting}
                onClick={() => onRestore(item)}
              >
                <RotateCcw size={16} />
                <span>{isRestoring ? 'Restoring...' : 'Restore'}</span>
              </button>

              {isConfirming ? (
                <div className="agent-review-confirm-row">
                  <span className="agent-review-confirm-warning">
                    <AlertTriangle size={14} />
                    <span>This permanently deletes the file and registry row. No undo.</span>
                  </span>
                  <button
                    type="button"
                    className="header-button danger-button"
                    disabled={isDeleting}
                    onClick={() => onConfirmDelete(item)}
                  >
                    <span>{isDeleting ? 'Deleting...' : 'Yes, permanently delete'}</span>
                  </button>
                  <button
                    type="button"
                    className="pill-button"
                    disabled={isDeleting}
                    onClick={onCancelConfirm}
                  >
                    <X size={14} />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="header-button danger-button"
                  disabled={isRestoring || isDeleting}
                  onClick={() => onRequestConfirm(item.itemUid)}
                >
                  <Trash2 size={16} />
                  <span>Permanently delete</span>
                </button>
              )}
            </footer>
          </article>
        );
      })}
    </div>
  );
}

function PayloadPreview({ payload }: { payload: VaultProposalPayload }) {
  if (payload.type === 'description') {
    return (
      <div className="agent-review-payload">
        <span className="agent-review-payload-label">Proposed description</span>
        <p>{payload.description}</p>
      </div>
    );
  }

  if (payload.type === 'relationship') {
    return (
      <div className="agent-review-payload">
        <span className="agent-review-payload-label">Proposed relationship</span>
        <p>
          <strong>{payload.sourceProject}</strong>
          {' '}<span className="chip">{payload.linkType.replace(/_/g, ' ')}</span>{' '}
          <strong>{payload.targetProject}</strong>
        </p>
        {payload.note ? <p className="agent-review-card-rationale">{payload.note}</p> : null}
      </div>
    );
  }

  if (payload.type === 'promotion') {
    return (
      <div className="agent-review-payload">
        <span className="agent-review-payload-label">Suggested promotion</span>
        <p>
          Promote <strong>{payload.title}</strong>. It ranks higher in recall and is never archived automatically. Its status stays as it is.
        </p>
      </div>
    );
  }

  return (
    <div className="agent-review-payload">
      <span className="agent-review-payload-label">Proposed merge</span>
      <p>
        Merge <strong>{payload.sourceProject}</strong> into <strong>{payload.targetProject}</strong>
      </p>
    </div>
  );
}
