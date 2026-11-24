import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function ProjectDialog({
  title,
  children,
  onClose,
  pending = false,
  className = '',
  bodyClassName = '',
  eyebrow,
  subtitle,
  tag,
  ariaLabel,
  creation = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  pending?: boolean;
  className?: string;
  bodyClassName?: string;
  eyebrow?: string;
  subtitle?: string;
  tag?: string;
  ariaLabel?: string;
  creation?: boolean;
}) {
  const dialog = useRef<HTMLElement>(null);
  const previousFocus = useRef(document.activeElement as HTMLElement | null);

  useEffect(() => {
    const overflow = document.body.style.overflow;
    const restore = previousFocus.current;
    document.body.style.overflow = 'hidden';
    dialog.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      restore?.focus();
    };
  }, []);

  useEffect(() => {
    const handle = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !pending) {
        event.preventDefault();
        onClose();
      }
      if (event.key === 'Tab') {
        const controls = Array.from(
          dialog.current?.querySelectorAll<HTMLElement>(
            'button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), a[href]',
          ) ?? [],
        );
        const first = controls[0],
          last = controls.at(-1);
        if (
          event.shiftKey &&
          (document.activeElement === first ||
            document.activeElement === dialog.current)
        ) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }
    };
    document.addEventListener('keydown', handle);
    return () => document.removeEventListener('keydown', handle);
  }, [onClose, pending]);

  return createPortal(
    <div
      className="projects-dialog-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget && !pending) onClose();
      }}
    >
      <section
        ref={dialog}
        className={`projects-dialog ${className}`.trim()}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel ?? title}
        tabIndex={-1}
      >
        <header
          className={
            creation ? 'vw-add-project-header' : 'projects-dialog-header'
          }
        >
          <div className="projects-dialog-heading">
            {eyebrow && (
              <span
                className={
                  creation ? 'vw-add-project-kicker' : 'projects-dialog-eyebrow'
                }
              >
                {eyebrow}
              </span>
            )}
            <h2 className={creation ? 'vw-add-project-title' : undefined}>
              {title}
            </h2>
            {subtitle && <p>{subtitle}</p>}
          </div>
          <div className="projects-dialog-header-actions">
            {tag && <span className="projects-dialog-tag">{tag}</span>}
            <button
              type="button"
              className={
                creation ? 'vw-add-project-close' : 'projects-icon-button'
              }
              aria-label={`Close ${ariaLabel ?? title}`}
              disabled={pending}
              onClick={onClose}
            >
              ×
            </button>
          </div>
        </header>
        <div
          className={`${creation ? 'vw-add-project-body' : 'projects-dialog-body'} ${bodyClassName}`.trim()}
        >
          {children}
        </div>
      </section>
    </div>,
    document.body,
  );
}
