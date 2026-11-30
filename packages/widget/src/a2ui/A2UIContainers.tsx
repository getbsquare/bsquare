// A2UI container components: Tabs, Modal (basic catalog) and the carousel used for a horizontal List.
// Plain React components; A2UISurface passes already-rendered children or render callbacks.
import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The panel the widget renders into (inside its shadow root). Overlays anchor here. */
const PANEL_SELECTOR = '.bsquare-widget-container';

function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** `document.activeElement` does not see into a shadow root; ask the element's own root. */
function activeElementOf(el: Element | null): Element | null {
  const root = el?.getRootNode() as Document | ShadowRoot | undefined;
  return root && 'activeElement' in root ? root.activeElement : null;
}

// ---- Tabs --------------------------------------------------------------------

export interface TabsProps {
  titles: string[];
  renderPanel: (index: number) => React.ReactNode;
  style?: React.CSSProperties;
}

export const A2UITabs: React.FC<TabsProps> = ({ titles, renderPanel, style }) => {
  const base = useId();
  const [active, setActive] = useState(0);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const count = titles.length;
  if (count === 0) return null;
  const current = Math.min(active, count - 1); // tabs can shrink while streaming

  const select = (i: number) => {
    setActive(i);
    tabRefs.current[i]?.focus();
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const next = { ArrowRight: (current + 1) % count, ArrowLeft: (current - 1 + count) % count, Home: 0, End: count - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    select(next);
  };

  return (
    <div className="a2ui-tabs" style={style}>
      <div role="tablist" className="a2ui-tablist" onKeyDown={onKeyDown}>
        {titles.map((title, i) => (
          <button key={i} ref={el => { tabRefs.current[i] = el; }} type="button" role="tab"
            id={`${base}-tab-${i}`} aria-controls={i === current ? `${base}-panel` : undefined} aria-selected={i === current}
            tabIndex={i === current ? 0 : -1} className="a2ui-tab" onClick={() => setActive(i)}>
            {title}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${base}-panel`} aria-labelledby={`${base}-tab-${current}`}
        tabIndex={0} className="a2ui-tabpanel">
        {renderPanel(current)}
      </div>
    </div>
  );
};

// ---- Modal -------------------------------------------------------------------

export interface ModalProps {
  /** The rendered trigger component. */
  trigger: React.ReactNode;
  /** True when the trigger is itself a button (it then keeps its own focus and keyboard handling). */
  triggerIsButton: boolean;
  /** Accessible name for the dialog (the trigger's text). */
  label?: string;
  renderContent: () => React.ReactNode;
  style?: React.CSSProperties;
}

export const A2UIModal: React.FC<ModalProps> = ({ trigger, triggerIsButton, label, renderContent, style }) => {
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<Element | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);

  const show = () => {
    // Cover the chat panel (not the host page), staying inside the widget's shadow root.
    setPanel(wrapperRef.current?.closest(PANEL_SELECTOR) ?? null);
    setOpen(true);
  };
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (open) {
      // Focus the first control in the content, else the close button.
      const first = dialogRef.current?.querySelector('.a2ui-modal-body')?.querySelector<HTMLElement>(FOCUSABLE);
      (first ?? closeRef.current)?.focus();
    } else if (wasOpen.current) {
      const w = wrapperRef.current;
      const target = triggerIsButton ? w?.querySelector<HTMLElement>('button') : w;
      target?.focus();
    }
    wasOpen.current = open;
  }, [open, triggerIsButton]);

  const onTriggerKeyDown = (e: React.KeyboardEvent) => {
    if (triggerIsButton || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    show();
  };

  const onDialogKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
      return;
    }
    if (e.key !== 'Tab' || !dialogRef.current) return;
    // Keep Tab inside the dialog.
    const items = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    if (items.length === 0) return;
    const active = activeElementOf(dialogRef.current);
    const first = items[0];
    const last = items[items.length - 1];
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const overlay = open ? (
    <div className={`a2ui-modal-overlay${panel ? '' : ' a2ui-modal-overlay-fixed'}`}
      onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={label || 'Details'} className="a2ui-modal"
        tabIndex={-1} onKeyDown={onDialogKeyDown}>
        <button ref={closeRef} type="button" className="a2ui-modal-close" aria-label="Close" onClick={close}>×</button>
        <div className="a2ui-modal-body">{renderContent()}</div>
      </div>
    </div>
  ) : null;

  return (
    <>
      <div ref={wrapperRef} className="a2ui-modal-trigger" style={style}
        {...(triggerIsButton ? {} : { role: 'button', tabIndex: 0, 'aria-haspopup': 'dialog' as const, onKeyDown: onTriggerKeyDown })}
        // Capture phase: opening the modal replaces the trigger Button's own action.
        onClickCapture={e => { e.stopPropagation(); show(); }}>
        {trigger}
      </div>
      {overlay && panel ? createPortal(overlay, panel) : overlay}
    </>
  );
};

// ---- Carousel (horizontal List) ------------------------------------------------

export interface CarouselProps {
  items: React.ReactNode[];
  alignItems?: string;
  style?: React.CSSProperties;
}

export const A2UICarousel: React.FC<CarouselProps> = ({ items, alignItems, style }) => {
  const trackRef = useRef<HTMLDivElement>(null);
  const index = useRef(0); // fallback position when there is no layout (jsdom, hidden panel)
  const count = items.length;
  const [edges, setEdges] = useState({ start: true, end: count <= 1 });

  const sync = useCallback(() => {
    const t = trackRef.current;
    if (!t) return;
    index.current = Math.min(index.current, Math.max(0, count - 1));
    const next = t.clientWidth > 0 && t.scrollWidth > 0
      ? { start: t.scrollLeft <= 1, end: t.scrollLeft + t.clientWidth >= t.scrollWidth - 1 }
      : { start: index.current <= 0, end: index.current >= count - 1 };
    setEdges(prev => (prev.start === next.start && prev.end === next.end ? prev : next));
  }, [count]);

  useLayoutEffect(sync, [sync]);
  useEffect(() => {
    const t = trackRef.current;
    if (!t || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => sync());
    ro.observe(t);
    return () => ro.disconnect();
  }, [sync]);

  const go = (dir: 1 | -1) => {
    const t = trackRef.current;
    if (!t) return;
    index.current = Math.min(count - 1, Math.max(0, index.current + dir));
    if (t.clientWidth > 0 && t.scrollWidth > 0) {
      // Scroll to the next item edge past the current position (one item width).
      const x = t.scrollLeft;
      const els = Array.from(t.children) as HTMLElement[];
      const target = dir > 0 ? els.find(el => el.offsetLeft > x + 1) : [...els].reverse().find(el => el.offsetLeft < x - 1);
      const left = target ? target.offsetLeft : dir > 0 ? t.scrollWidth : 0;
      const behavior: ScrollBehavior = prefersReducedMotion() ? 'auto' : 'smooth';
      if (typeof t.scrollTo === 'function') t.scrollTo({ left, behavior });
      else t.scrollLeft = left;
    }
    sync(); // the scroll event syncs again once the scroll settles
  };

  return (
    <div className="a2ui-carousel" style={style}>
      <div ref={trackRef} className="a2ui-list a2ui-carousel-track" style={{ alignItems }} onScroll={sync}>
        {items.map((node, i) => (
          <div key={(React.isValidElement(node) && node.key) || i} className="a2ui-carousel-item"
            role="group" aria-roledescription="slide" aria-label={`${i + 1} of ${count}`}>
            {node}
          </div>
        ))}
      </div>
      <div className="a2ui-carousel-controls">
        <button type="button" className="a2ui-carousel-button" aria-label="Previous" disabled={edges.start} onClick={() => go(-1)}>‹</button>
        <button type="button" className="a2ui-carousel-button" aria-label="Next" disabled={edges.end} onClick={() => go(1)}>›</button>
      </div>
    </div>
  );
};
