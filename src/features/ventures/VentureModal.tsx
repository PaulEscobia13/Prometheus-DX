import { useEffect, type ReactNode } from 'react';
import { useIsMutating } from '@tanstack/react-query';
import { ProjectDialog } from '../projects/ProjectDialog';
import '../projects/projects.css';

export function VentureModal({
  title,
  close,
  children,
  restoreFocusTo,
  wide = false,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
  restoreFocusTo?: string;
  wide?: boolean;
}) {
  const busy = useIsMutating() > 0;
  useEffect(
    () => () => {
      if (restoreFocusTo)
        window.requestAnimationFrame(() => {
          const target = document.querySelector(restoreFocusTo);
          if (target instanceof HTMLElement) target.focus();
        });
    },
    [restoreFocusTo],
  );
  return (
    <ProjectDialog
      title={title}
      onClose={close}
      pending={busy}
      creation
      className={`vw-add-project-dialog venture-project-dialog${wide ? ' venture-wide-dialog' : ''}`}
    >
      {children}
    </ProjectDialog>
  );
}
