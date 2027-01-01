import { useState } from 'react';
import { format, formatDistanceToNow } from 'date-fns';
import { AlarmClock, AlertTriangle, X } from 'lucide-react';
import type { PendingSnoozeRequest } from '@the-vault/core';

/** Dedicated loops that an agent wants to snooze. They stay open until the user says yes. */
export function SnoozeRequestsList({ requests, onDecided }: {
  requests: PendingSnoozeRequest[];
  onDecided: () => Promise<void>;
}) {
  return requests.map((request) => <SnoozeRequestCard key={request.requestUid} request={request} onDecided={onDecided} />);
}

function SnoozeRequestCard({ request, onDecided }: { request: PendingSnoozeRequest; onDecided: () => Promise<void> }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(decision: 'approved' | 'denied') {
    setSaving(true);
    setError(null);
    try {
      const { requestUid, loopUid, loopVersion } = request;
      const response = await window.vaultAPI.decideLoopSnooze({ requestUid, loopUid, decision, expectedVersion: loopVersion });
      if (!response.success) {
        setError(response.error ?? 'Failed to save your answer');
        return;
      }
      await onDecided();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Failed to save your answer');
    } finally {
      setSaving(false);
    }
  }

  return (
    <article className="agent-review-card">
      <header className="agent-review-card-header">
        <div className="agent-review-card-titles">
          <div className="agent-review-card-title">{request.loopTitle}</div>
          <div className="agent-review-card-subtitle">
            <span className="badge">snooze</span>
            <span className="chip">{request.project}</span>
            <span className="agent-review-card-time">
              asked {request.requestedBy ? `by ${request.requestedBy} ` : ''}{formatDistanceToNow(new Date(request.requestedAt))} ago
            </span>
          </div>
        </div>
      </header>

      <div className="agent-review-payload">
        <span className="agent-review-payload-label">Snooze this dedicated loop</span>
        {request.snoozedUntil ? <p>Until <strong>{format(new Date(request.snoozedUntil), 'd MMM yyyy, HH:mm')}</strong></p> : null}
        {request.dependencyTrigger ? <p>Until this happens: <strong>{request.dependencyTrigger}</strong></p> : null}
        <p className="agent-review-card-rationale">
          While it is snoozed, it is left out of the open loops, and no gate asks for it.
        </p>
      </div>
      <p className="agent-review-card-rationale">{request.reason}</p>

      {error ? (
        <div className="agent-review-error" role="alert">
          <AlertTriangle size={14} />
          <span>{error}</span>
        </div>
      ) : null}

      <footer className="agent-review-card-actions">
        <button type="button" className="primary-button" disabled={saving} onClick={() => void decide('approved')}>
          <AlarmClock size={16} />
          <span>{saving ? 'Working...' : 'Snooze it'}</span>
        </button>
        <button type="button" className="pill-button" disabled={saving} onClick={() => void decide('denied')}>
          <X size={16} />
          <span>Keep it open</span>
        </button>
      </footer>
    </article>
  );
}
