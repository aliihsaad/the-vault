import { useEffect, useState } from 'react';
import type { ProjectMergePreview } from '../../electron/user-actions.js';

export interface MergePreviewState {
  preview: ProjectMergePreview | null;
  /** Why the merge isn't possible. */
  error: string | null;
}

const LOADING: MergePreviewState = { preview: null, error: null };

/** What merging two projects would do. Loads again when `attempt` changes. */
export function useMergePreview(source: string, target: string, attempt = 0): MergePreviewState {
  const [state, setState] = useState<MergePreviewState>(LOADING);

  useEffect(() => {
    let isCurrent = true;
    const show = (next: MergePreviewState) => {
      if (isCurrent) setState(next);
    };

    setState(LOADING);
    if (target) {
      window.vaultAPI.previewProjectMerge(source, target).then(
        ({ success, data, error }) => show(success && data
          ? { preview: data, error: null }
          : { preview: null, error: error ?? 'Failed to load the preview' }),
        (cause) => show({ preview: null, error: cause instanceof Error ? cause.message : 'Failed to load the preview' }),
      );
    }
    return () => {
      isCurrent = false;
    };
  }, [source, target, attempt]);

  return state;
}

export function MergePreview({ preview, error }: MergePreviewState) {
  if (error) return <div className="ops-project-delete-error" role="alert">{error}</div>;
  if (!preview) return <p>Checking what would happen...</p>;
  return (
    <div className="agent-review-payload">
      <span className="agent-review-payload-label">What happens</span>
      <ul className="merge-preview-list">
        {preview.whatHappens.map((line) => <li key={line}>{line}</li>)}
      </ul>
      <p className="agent-review-card-rationale">This can't be undone. Vault backs up its database first.</p>
    </div>
  );
}
