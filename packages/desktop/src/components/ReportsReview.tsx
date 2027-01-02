import { useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronRight, Copy, RotateCcw, X } from 'lucide-react';
import type { AgentReport } from '@the-vault/core';
import { describeSource, groupReports, nameProblem, reportActions, type ReportAction } from '../report-ui.js';

const ACTION_ICONS = { accepted: Check, fixed: Check, declined: X, new: RotateCcw };

/** What went wrong for agents while they used Vault. Deciding changes only this list. */
export function ReportsReview({ reports, toFix, loading, onDecided, onOpenMemory }: {
  reports: AgentReport[];
  /** The accepted ones as text, for an agent that fixes them. */
  toFix: string;
  loading: boolean;
  onDecided: () => Promise<void>;
  onOpenMemory?: (itemUid: string) => void;
}) {
  const [decidingUid, setDecidingUid] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const groups = groupReports(reports);

  async function decide({ reportUid }: AgentReport, { status }: ReportAction) {
    setDecidingUid(reportUid);
    setError(null);
    setCopied(false);
    try {
      const response = await window.vaultAPI.decideReport({ reportUid, status });
      if (!response.success) throw new Error(response.error);
      await onDecided();
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : 'The decision could not be saved');
    } finally {
      setDecidingUid(null);
    }
  }

  async function copyToFix() {
    setError(null);
    try {
      await navigator.clipboard.writeText(toFix);
      setCopied(true);
    } catch {
      setError('The list could not be copied');
    }
  }

  if (reports.length === 0 && !error) {
    return <div className="empty-state">{loading ? 'Loading reports...' : 'No problems with Vault were reported, and no call failed.'}</div>;
  }

  const cards = (list: AgentReport[]) => (
    <div className="agent-review-list">
      {list.map((report) => (
        <ReportCard
          key={report.reportUid}
          report={report}
          deciding={decidingUid === report.reportUid}
          onDecide={(action) => void decide(report, action)}
          onOpenMemory={onOpenMemory}
        />
      ))}
    </div>
  );

  return (
    <div className="reports-review">
      {error ? (
        <div className="agent-review-error" role="alert">
          <AlertTriangle size={14} />
          <span>{error}</span>
        </div>
      ) : null}

      <section aria-label="New reports">
        <h3 className="reports-review-heading">New ({groups.fresh.length})</h3>
        {groups.fresh.length > 0 ? cards(groups.fresh) : <p className="reports-review-note">Nothing new.</p>}
      </section>

      {groups.toFix.length > 0 ? (
        <section aria-label="Accepted reports">
          <div className="reports-review-heading-row">
            <h3 className="reports-review-heading">Accepted ({groups.toFix.length})</h3>
            <button type="button" className="header-button" onClick={() => void copyToFix()}>
              <Copy size={15} />
              <span>{copied ? 'Copied' : 'Copy for an agent'}</span>
            </button>
          </div>
          {cards(groups.toFix)}
        </section>
      ) : null}

      {groups.done.length > 0 ? (
        <section aria-label="Decided reports">
          <button type="button" className="agent-review-evidence-toggle" aria-expanded={showDone} onClick={() => setShowDone(!showDone)}>
            {showDone ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
            <span>Done or declined ({groups.done.length})</span>
          </button>
          {showDone ? cards(groups.done) : null}
        </section>
      ) : null}
    </div>
  );
}

function ReportCard({ report, deciding, onDecide, onOpenMemory }: {
  report: AgentReport;
  deciding: boolean;
  onDecide: (action: ReportAction) => void;
  onOpenMemory?: (itemUid: string) => void;
}) {
  const { whatHappened, expected, question, rightItemUid, status, cameBack } = report;
  return (
    <article className="agent-review-card">
      <div className="agent-review-card-titles">
        <div className="agent-review-card-title">{nameProblem(report)}</div>
        <div className="agent-review-card-subtitle">
          {cameBack ? <span className="chip">was done, happened again</span> : null}
          {status === 'fixed' ? <span className="chip">done</span> : null}
          {status === 'declined' ? <span className="chip">declined</span> : null}
          <span className="agent-review-card-time">{describeSource(report)}</span>
        </div>
      </div>

      <p className="agent-review-card-summary reports-review-text">{whatHappened}</p>
      {expected ? <p className="agent-review-card-rationale reports-review-text"><strong>Expected:</strong> {expected}</p> : null}
      {question ? <p className="agent-review-card-rationale reports-review-text"><strong>Asked:</strong> {question}</p> : null}
      {rightItemUid ? (
        <p className="agent-review-card-rationale">
          <strong>Should come first:</strong>{' '}
          <button type="button" className="reports-review-memory text-mono" onClick={() => onOpenMemory?.(rightItemUid)}>{rightItemUid}</button>
        </p>
      ) : null}

      <footer className="agent-review-card-actions">
        {reportActions(report).map((action, index) => {
          const Icon = ACTION_ICONS[action.status];
          return (
            <button
              key={action.status}
              type="button"
              className={index === 0 && action.status !== 'new' ? 'primary-button' : 'pill-button'}
              disabled={deciding}
              onClick={() => onDecide(action)}
            >
              <Icon size={16} />
              <span>{action.label}</span>
            </button>
          );
        })}
      </footer>
    </article>
  );
}
