import { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import type { OpenLoopListItem } from '@the-vault/core';
import { closingBatches, describeClosing } from '../open-loop-ui.js';

/**
 * Loops that a later memory may have finished, also quiet and snoozed ones.
 * Nothing is chosen at first: some of them are still open.
 */
export function FinishedLoopsReview({ onClosed, onOpenMemory }: {
  onClosed: () => void;
  onOpenMemory?: (itemUid: string) => void;
}) {
  const [loops, setLoops] = useState<OpenLoopListItem[]>([]);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [closing, setClosing] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void load();
  }, []);

  async function load() {
    try {
      const response = await window.vaultAPI.listOpenLoops({ maybeFinished: true, includeQuiet: true, includeSnoozed: true, limit: 1000 });
      if (!response.success) throw new Error(response.error);
      setLoops(response.data?.items ?? []);
      setChosen(new Set());
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : 'Failed to load the loops that look finished');
    }
  }

  async function closeChosen() {
    setClosing(true);
    setMessage(null);
    setError(null);
    let closed = 0;
    const problems: string[] = [];
    try {
      for (const batch of closingBatches(loops.filter(({ itemUid }) => chosen.has(itemUid)))) {
        const response = await window.vaultAPI.resolveLoopBatch(batch);
        if (!response.success || !response.data) throw new Error(response.error || 'Failed to close the loops');
        closed += response.data.resolved.length;
        problems.push(...response.data.failed.map((failure) => failure.message));
      }
      setMessage(describeClosing({ closed, problems }));
    } catch (cause) {
      const reason = cause instanceof Error ? cause.message : 'Failed to close the loops';
      setError(closed > 0 ? `${describeClosing({ closed, problems })} Then it stopped: ${reason}` : reason);
    } finally {
      setClosing(false);
      await load();
      onClosed();
    }
  }

  function toggle(itemUid: string) {
    setChosen((current) => {
      const next = new Set(current);
      if (!next.delete(itemUid)) next.add(itemUid);
      return next;
    });
  }

  if (loops.length === 0 && !message && !error) return null;

  const allChosen = loops.length > 0 && chosen.size === loops.length;
  return (
    <section className="panel finished-loops" aria-label="Loops that look finished">
      <div className="panel-header">
        <div>
          <div className="panel-title">{loops.length} {loops.length === 1 ? 'loop looks' : 'loops look'} finished</div>
          <div className="panel-subtitle">
            A later memory links to each of them. Some may still be open, so choose the ones that are done. Nothing closes without you.
          </div>
        </div>
        {loops.length > 0 ? (
          <div className="finished-loops-actions">
            <button type="button" className="header-button" disabled={closing} onClick={() => setChosen(new Set(allChosen ? [] : loops.map(({ itemUid }) => itemUid)))}>
              {allChosen ? 'Choose none' : 'Choose all'}
            </button>
            <button type="button" className="primary-button" disabled={closing || chosen.size === 0} onClick={() => void closeChosen()}>
              <CheckCircle2 size={15} />
              <span>{closing ? 'Closing...' : `Close ${chosen.size} as fixed`}</span>
            </button>
          </div>
        ) : null}
      </div>

      {message ? <p role="status">{message}</p> : null}
      {error ? <p className="error-text" role="alert">{error}</p> : null}

      <ul className="finished-loops-list">
        {loops.map((loop) => (
          <li key={loop.itemUid}>
            <label>
              <input type="checkbox" checked={chosen.has(loop.itemUid)} disabled={closing} onChange={() => toggle(loop.itemUid)} />
              <span className="finished-loops-copy">
                <strong>{loop.title}</strong>
                <span>{loop.project}{loop.nextSteps[0] ? ` · Next: ${loop.nextSteps[0]}` : ''}</span>
              </span>
            </label>
            {loop.maybeFinishedBy ? (
              <button type="button" className="finished-loops-by" title="Open the memory that may have finished it" onClick={() => onOpenMemory?.(loop.maybeFinishedBy!.itemUid)}>
                Maybe finished by: {loop.maybeFinishedBy.title}
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
