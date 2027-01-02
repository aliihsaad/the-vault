import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { AlertTriangle, Trash2, X } from 'lucide-react';
import type { ProjectCockpitRow } from '../cockpit-metrics.js';
import { mergeTargets } from '../project-deletion.js';
import { MergePreview, useMergePreview } from './MergePreview.js';

const listWords = new Intl.ListFormat('en');

/** Removes an empty project. What is in another one moves to a project the user picks. */
export function ProjectDeleteModal({
  project,
  projects,
  onClose,
  onDeleted,
}: {
  project: ProjectCockpitRow;
  projects: VaultProject[];
  onClose: () => void;
  onDeleted: () => Promise<void>;
}) {
  const [contents, setContents] = useState<string[] | null>(null);
  const [target, setTarget] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const merge = useMergePreview(project.name, target, attempt);

  const titleId = `ops-project-delete-title-${project.slug}`;
  const targets = mergeTargets(projects, project);
  const isEmpty = contents?.length === 0;
  const isReady = isEmpty || Boolean(contents && merge.preview);

  useEffect(() => {
    window.vaultAPI.getProjectContents(project.name).then(
      (response) => {
        if (response.success && response.data) setContents(response.data);
        else setError(response.error ?? `Failed to look into ${project.name}`);
      },
      (cause) => setError(cause instanceof Error ? cause.message : `Failed to look into ${project.name}`),
    );
  }, [project.name, attempt]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!isReady) return;

    setDeleting(true);
    setError(null);
    try {
      const response = merge.preview && !isEmpty
        ? await window.vaultAPI.mergeProject({
          sourceProject: project.name, targetProject: target, expected: merge.preview.fingerprint,
        })
        : await window.vaultAPI.removeEmptyProject(project.name);
      if (!response.success) {
        setError(response.error ?? `Failed to delete ${project.name}`);
        // Something may have changed since it was shown, so show it again.
        setAttempt((current) => current + 1);
        return;
      }
      await onDeleted();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Failed to delete ${project.name}`);
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="ops-project-delete-modal-backdrop" onClick={deleting ? undefined : onClose}>
      <form
        className="ops-project-delete-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => void submit(event)}
      >
        <header className="ops-project-delete-modal-header">
          <div>
            <span>Delete project</span>
            <strong id={titleId}>{project.name}</strong>
          </div>
          <button
            type="button"
            className="header-button icon-only-button ops-project-delete-modal-close"
            onClick={onClose}
            disabled={deleting}
            aria-label="Close delete project dialog"
          >
            <X size={15} />
          </button>
        </header>

        <div className="ops-project-delete-modal-body">
          {isEmpty ? (
            <div className="ops-project-delete-warning">
              <AlertTriangle size={18} />
              <p>This project is empty. It is removed with its history, and this can't be undone.</p>
            </div>
          ) : null}

          {contents && !isEmpty ? (
            <>
              <p>This project holds {listWords.format(contents)}. All of it moves to another project, so nothing is lost.</p>
              {targets.length === 0 ? (
                <div className="ops-project-delete-warning">
                  <AlertTriangle size={18} />
                  <p>There is no other project of the same kind to move it to. Create one first.</p>
                </div>
              ) : (
                <label className="field-row">
                  <span className="field-label">Move everything to</span>
                  <select
                    className="agent-review-project-select project-delete-target"
                    value={target}
                    onChange={(event) => {
                      setError(null);
                      setTarget(event.target.value);
                    }}
                    disabled={deleting}
                  >
                    <option value="">Choose a project</option>
                    {targets.map((name) => <option key={name} value={name}>{name}</option>)}
                  </select>
                </label>
              )}
              {target ? <MergePreview {...merge} /> : null}
            </>
          ) : null}

          {error ? <div className="ops-project-delete-error" role="alert">{error}</div> : null}
        </div>

        <footer className="ops-project-delete-modal-actions">
          <button type="button" className="pill-button" onClick={onClose} disabled={deleting}>Cancel</button>
          <button type="submit" className="header-button danger-button" disabled={deleting || !isReady}>
            <Trash2 size={16} />
            <span>{deleting ? 'Deleting...' : isEmpty ? 'Delete project' : 'Move and delete'}</span>
          </button>
        </footer>
      </form>
    </div>
  );
}
