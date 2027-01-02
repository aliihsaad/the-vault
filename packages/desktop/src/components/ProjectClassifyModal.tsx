import { useState } from 'react';
import type { FormEvent } from 'react';
import { X } from 'lucide-react';
import type { ProjectCockpitRow } from '../cockpit-metrics.js';
import { buildClassifyInput, emptyClassifyForm } from '../project-classification.js';
import type { ClassifyForm } from '../project-classification.js';

/** Gives a project from an older Vault its type, so agents can save to it again. */
export function ProjectClassifyModal({
  project,
  onClose,
  onClassified,
}: {
  project: ProjectCockpitRow;
  onClose: () => void;
  onClassified: () => Promise<void>;
}) {
  const [form, setForm] = useState<ClassifyForm>(() => emptyClassifyForm(project));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = `ops-project-classify-title-${project.slug}`;
  const update = (changes: Partial<ClassifyForm>) => {
    setError(null);
    setForm((current) => ({ ...current, ...changes }));
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    const request = buildClassifyInput(project, form, `desktop-classify-${crypto.randomUUID()}`);
    if ('missing' in request) {
      setError(request.missing);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const response = await window.vaultAPI.classifyProject(request.input);
      if (!response.success) {
        setError(response.error || `Failed to classify ${project.name}`);
        return;
      }
      await onClassified();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : `Failed to classify ${project.name}`);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="ops-project-delete-modal-backdrop" onClick={saving ? undefined : onClose}>
      <form
        className="ops-project-delete-modal ops-project-classify-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => void submit(event)}
      >
        <header className="ops-project-delete-modal-header">
          <div>
            <span>Choose a type</span>
            <strong id={titleId}>{project.name}</strong>
          </div>
          <button
            type="button"
            className="header-button icon-only-button ops-project-delete-modal-close"
            onClick={onClose}
            disabled={saving}
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </header>

        <div className="ops-project-delete-modal-body">
          <p>This project is from an older Vault. Agents can read it, but can only save to it once it has a type.</p>

          <fieldset className="ops-project-classify-types">
            <legend className="field-label">Type</legend>
            <label>
              <input
                type="radio"
                name="target-type"
                checked={form.targetType === 'work_project'}
                onChange={() => update({ targetType: 'work_project' })}
              />
              <span><strong>Work project</strong> Something you build or deliver, with files, tasks and open loops.</span>
            </label>
            <label>
              <input
                type="radio"
                name="target-type"
                checked={form.targetType === 'brain_context'}
                onChange={() => update({ targetType: 'brain_context' })}
              />
              <span><strong>Brain</strong> What an agent remembers about you and how to work. It has no open loops.</span>
            </label>
          </fieldset>

          {form.targetType === 'work_project' ? (
            <>
              <label className="field-row">
                <span className="field-label">Description</span>
                <input
                  className="text-input"
                  value={form.description}
                  onChange={(event) => update({ description: event.target.value })}
                  placeholder="What this project is"
                />
              </label>
              <label className="field-row">
                <span className="field-label">Folder</span>
                <input
                  className="text-input"
                  value={form.canonicalRoot}
                  onChange={(event) => update({ canonicalRoot: event.target.value })}
                  placeholder="The folder that holds its files"
                />
              </label>
            </>
          ) : null}
          {form.targetType === 'brain_context' ? (
            <label className="field-row">
              <span className="field-label">Purpose</span>
              <input
                className="text-input"
                value={form.memoryPurpose}
                onChange={(event) => update({ memoryPurpose: event.target.value })}
                placeholder="What this brain remembers"
              />
            </label>
          ) : null}

          {error ? <div className="ops-project-delete-error" role="alert">{error}</div> : null}
        </div>

        <footer className="ops-project-delete-modal-actions">
          <button type="button" className="pill-button" onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" className="primary-button" disabled={saving}>
            <span>{saving ? 'Saving...' : 'Save type'}</span>
          </button>
        </footer>
      </form>
    </div>
  );
}
