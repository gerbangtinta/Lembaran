import { useEffect, type ReactNode } from 'react';

interface Props {
  title: string;
  subtitle?: ReactNode;
  onClose(): void;
  /** Escape while a nested preview is open belongs to the preview, not the tool. */
  onEscape?(): void;
  /** tabs or a mode control, between the title and Close */
  header?: ReactNode;
  /** fixed bottom row; the body above it scrolls */
  footer?: ReactNode;
  /** files dropped anywhere on the popup */
  onFiles?(files: File[]): void;
  /** `hub-tool-dialog-phone` makes the same shell fill a phone */
  className?: string;
  children: ReactNode;
}

/**
 * The one popup every hub tool uses. It supplies the blurred page behind, Escape, the backdrop
 * click, file drops, a fixed header and footer, and the one scrolling body.
 */
export function ToolDialog({
  title,
  subtitle,
  onClose,
  onEscape,
  header,
  footer,
  onFiles,
  className,
  children,
}: Props) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      (onEscape ?? onClose)();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, onEscape]);

  return (
    <div
      className="hub-overlay"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (onFiles && event.dataTransfer.files.length > 0) {
          onFiles([...event.dataTransfer.files]);
        }
      }}
    >
      <div
        className={`hub-overlay-panel hub-tool-dialog${className ? ` ${className}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <header className="hub-overlay-head hub-tool-head">
          <div>
            <h2 className="lb-label">{title}</h2>
            {subtitle !== undefined && <span className="hub-overlay-title">{subtitle}</span>}
          </div>
          {header}
          <button type="button" className="lb-ghost" onClick={onClose}>
            Close
          </button>
        </header>
        <div className="hub-overlay-body hub-tool-body">{children}</div>
        {footer !== undefined && <footer className="hub-tool-foot">{footer}</footer>}
      </div>
    </div>
  );
}
