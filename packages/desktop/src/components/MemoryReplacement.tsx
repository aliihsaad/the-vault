import { ArrowRight } from 'lucide-react';

/** Which memory counts now instead of this one, and which older ones this one replaced. Nothing to see for most. */
export function MemoryReplacement({ memory: { replacedBy, supersedes }, onOpen }: {
  memory: VaultMemoryDetail;
  onOpen: (itemUid: string) => void;
}) {
  return (
    <>
      <ReferenceList title="Replaced by" memories={replacedBy ? [replacedBy] : []} onOpen={onOpen} />
      <ReferenceList title="Replaces" memories={supersedes} onOpen={onOpen} />
    </>
  );
}

function ReferenceList({ title, memories, onOpen }: {
  title: string;
  memories: VaultMemoryReference[];
  onOpen: (itemUid: string) => void;
}) {
  if (memories.length === 0) return null;
  return (
    <div className="mb-detail-section">
      <span className="mb-detail-section-title"><ArrowRight size={12} />{title}</span>
      <ul className="memory-versions">
        {memories.map(({ itemUid, title: name, createdAt }) => (
          <li key={itemUid} className="memory-version">
            <div className="memory-version-row">
              <span>{name}<span className="memory-version-note">{new Date(createdAt).toLocaleDateString([], { dateStyle: 'medium' })}</span></span>
              <button type="button" className="header-button" onClick={() => onOpen(itemUid)}>Open</button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
