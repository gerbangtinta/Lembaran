import { SidePanel } from '@lembaran/ui';
import type { DocxOutlineItem } from '../../engine';

interface Props {
  items: DocxOutlineItem[];
  activeBlockId: string | null;
  onGo(blockId: string): void;
  onClose(): void;
}

/** Heading navigation rail built from the engine's `getOutline()` (TOC levels 1–6). */
export function DocsOutline({ items, activeBlockId, onGo, onClose }: Props) {
  return (
    <SidePanel
      label="Headings"
      footer={
        <button type="button" className="docs-outline-close" onClick={onClose}>
          Close outline
        </button>
      }
    >
      <div className="docs-outline-head">
        <span className="lb-label">Headings</span>
      </div>
      {items.length === 0 ? (
        <p className="docs-outline-empty">This document has no headings.</p>
      ) : (
        items.map((item) => (
          <button
            key={item.id}
            type="button"
            className="docs-outline-item"
            data-level={item.level}
            aria-current={item.id === activeBlockId}
            title={item.text}
            style={{ paddingLeft: `${8 + (item.level - 1) * 10}px` }}
            onClick={() => onGo(item.id)}
          >
            {item.text || '(empty heading)'}
          </button>
        ))
      )}
    </SidePanel>
  );
}
