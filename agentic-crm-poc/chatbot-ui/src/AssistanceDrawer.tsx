import { useEffect, useRef, type ReactNode } from 'react';
import './assistanceDrawer.css';

export function AssistanceDrawer({ open, onOpenChange, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; children: ReactNode;
}) {
  const launcher = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open !== wasOpen.current) {
      if (open) heading.current?.focus();
      else launcher.current?.focus();
      wasOpen.current = open;
    }
  }, [open]);

  return <>
    <button ref={launcher} type="button" className="p3-primary ai-pane-launcher"
      aria-expanded={open} aria-controls="ai-assistance-pane" hidden={open}
      onClick={() => onOpenChange(true)}>AI Assistance <span aria-hidden="true">‹</span></button>
    <aside id="ai-assistance-pane" className={`ai-pane${open ? ' is-open' : ''}`}
      aria-labelledby="ai-pane-title" aria-hidden={!open} inert={!open}
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.defaultPrevented && !(event.target as HTMLElement).closest('dialog[open]')) {
          event.preventDefault(); event.stopPropagation(); onOpenChange(false);
        }
      }}>
      <header className="ai-pane-header"><div><h2 id="ai-pane-title" ref={heading} tabIndex={-1}>AI Assistance</h2>
        <p>Help alongside your CRM workspace</p></div>
        <button type="button" className="p3-secondary" onClick={() => onOpenChange(false)} aria-label="Hide AI Assistance">Hide <span aria-hidden="true">›</span></button>
      </header>
      <div className="ai-pane-body">{children}</div>
      <p className="ai-pane-footnote">Hiding keeps your text and conversation. Voice capture and transcript review stop when hidden.</p>
    </aside>
  </>;
}
