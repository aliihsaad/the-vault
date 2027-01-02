import { useEffect, useState } from 'react';
import { History } from 'lucide-react';
import type { MemoryVersion, MemoryVersionSummary } from '@the-vault/core';
import { describeChange, nameReplacer, whatPuttingBackChanges } from '../memory-history.js';

/** The older versions of a memory. Nothing to see for one that never changed. */
export function MemoryHistory({ memory, disabled, onPutBack }: {
  memory: VaultMemoryDetail;
  disabled: boolean;
  onPutBack: (versionId: number) => void;
}) {
  const [versions, setVersions] = useState<MemoryVersionSummary[]>([]);
  const [opened, setOpened] = useState<MemoryVersion | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { itemUid, olderVersions, updatedAt } = memory;

  useEffect(() => {
    let isCurrent = true;
    setVersions([]);
    setOpened(null);
    setError(null);
    if (olderVersions > 0) {
      window.vaultAPI.getMemoryHistory(itemUid).then(({ success, data, error: problem }) => {
        if (!isCurrent) return;
        setVersions(data?.versions ?? []);
        setError(success ? null : problem ?? 'Failed to load the history');
      });
    }
    return () => {
      isCurrent = false;
    };
  }, [itemUid, olderVersions, updatedAt]);

  async function toggle(versionId: number) {
    setError(null);
    if (opened?.versionId === versionId) {
      setOpened(null);
      return;
    }
    const { success, data, error: problem } = await window.vaultAPI.getMemoryVersion(itemUid, versionId);
    setOpened(data ?? null);
    setError(success ? null : problem ?? 'Failed to load this version');
  }

  if (olderVersions === 0) return null;
  return (
    <div className="mb-detail-section">
      <span className="mb-detail-section-title">
        <History size={12} />{olderVersions} older {olderVersions === 1 ? 'version' : 'versions'}
      </span>
      {error ? <p className="memory-version-note" role="alert">{error}</p> : null}
      <ul className="memory-versions">
        {versions.map(({ versionId, replacedAt, replacedBy, changed }) => {
          const isOpen = opened?.versionId === versionId;
          return (
            <li key={versionId} className="memory-version">
              <div className="memory-version-row">
                <span>
                  {new Date(replacedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                  {' · '}replaced by {nameReplacer(replacedBy)}
                  <span className="memory-version-note">{describeChange(changed)}</span>
                </span>
                <span className="memory-version-actions">
                  <button type="button" className="header-button" aria-expanded={isOpen} onClick={() => void toggle(versionId)}>
                    {isOpen ? 'Hide' : 'View'}
                  </button>
                  <button type="button" className="header-button" disabled={disabled} onClick={() => onPutBack(versionId)}>
                    Put back
                  </button>
                </span>
              </div>
              {isOpen ? <OpenedVersion memory={memory} version={opened} /> : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function OpenedVersion({ memory, version }: { memory: VaultMemoryDetail; version: MemoryVersion }) {
  const changes = whatPuttingBackChanges(memory, version.text);
  if (changes.length === 0) return <p className="memory-version-note">The memory says the same now.</p>;
  return (
    <dl className="memory-version-text">
      {changes.map(({ label, value }) => (
        <div key={label}>
          <dt className="mb-meta-label">{label}</dt>
          <dd className="mb-content-box">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
