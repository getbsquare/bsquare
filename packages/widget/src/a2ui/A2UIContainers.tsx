// A2UI container components: Tabs, Modal (basic catalog) and the carousel used for a horizontal List.
// Plain React components; A2UISurface passes already-rendered children or render callbacks.
import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** Elements that take part in keyboard focus (before the per-element checks in `tabbablesIn`). */
const FOCUS_CANDIDATES = 'a[href], button, input, select, textarea, [tabindex]';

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

const isRadio = (el: Element): el is HTMLInputElement => el instanceof HTMLInputElement && el.type === 'radio';

/**
 * The elements Tab stops on inside `container`, in document order: enabled, not `tabindex="-1"`,
 * not at or under `[hidden]` or `[inert]` (e.g. a non-Button Modal trigger's content), and one
 * stop per named radio group (its checked radio, else its first).
 */
export function tabbablesIn(container: Element): HTMLElement[] {
  const all = Array.from(container.querySelectorAll<HTMLElement>(FOCUS_CANDIDATES)).filter(el =>
    !(el as HTMLButtonElement).disabled && el.tabIndex >= 0 && !el.closest('[hidden], [inert]')
    && !(el instanceof HTMLInputElement && el.type === 'hidden'));
  const groupStop = new Map<string, HTMLInputElement>();
  for (const el of all) {
    if (!isRadio(el) || !el.name) continue;
    const cur = groupStop.get(el.name);
    if (!cur || (el.checked && !cur.checked)) groupStop.set(el.name, el);
  }
  return all.filter(el => !isRadio(el) || !el.name || groupStop.get(el.name) === el);
}

// ---- Tabs --------------------------------------------------------------------

export interface TabsProps {
  titles: string[];
  renderPanel: (index: number) => React.ReactNode;
  style?: React.CSSProperties;
}

/** Tabs beyond this many are not rendered (a narrow panel can't show them anyway). */
export const MAX_TABS = 20;

export const A2UITabs: React.FC<TabsProps> = ({ titles: allTitles, renderPanel, style }) => {
  const base = useId();
  const [active, setActive] = useState(0);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const titles = allTitles.slice(0, MAX_TABS);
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
            id={`${base}-tab-${i}`} aria-controls={`${base}-panel-${i}`} aria-selected={i === current}
            tabIndex={i === current ? 0 : -1} className="a2ui-tab" onClick={() => setActive(i)}>
            {title}
          </button>
        ))}
      </div>
      {/* One panel per tab so every aria-controls resolves; only the active one has content. */}
      {titles.map((_, i) => (
        <div key={i} role="tabpanel" id={`${base}-panel-${i}`} aria-labelledby={`${base}-tab-${i}`}
          hidden={i !== current} tabIndex={0} className="a2ui-tabpanel">
          {i === current ? renderPanel(i) : null}
        </div>
      ))}
    </div>
  );
};

// ---- Modal -------------------------------------------------------------------

export interface ModalProps {
  /** The rendered trigger component; null (not streamed yet / missing) renders no trigger at all. */
  trigger: React.ReactNode;
  /** The trigger component is a Button: that button is the control. Otherwise the wrapper is. */
  triggerIsButton: boolean;
  /** The trigger's text: the dialog's name, and the wrapper's name for a non-Button trigger. */
  getLabel: () => string;
  renderContent: () => React.ReactNode;
  style?: React.CSSProperties;
}

/** Open dialogs, bottom to top. Only the top one handles keys and focus. */
const openDialogs: HTMLElement[] = [];
/** Key events already handled (the same event can reach the document and the shadow root). */
const handledEvents = new WeakSet<Event>();
/** True while a dialog moves focus, so no focusin handler re-enters another one. */
let movingFocus = false;
function moveFocus(el: HTMLElement) {
  if (movingFocus) return;
  movingFocus = true;
  try {
    el.focus();
  } finally {
    movingFocus = false;
  }
}

/** Callback ref: React 18 has no `inert` prop, so set the attribute directly. */
const makeInert = (el: HTMLElement | null) => el?.setAttribute('inert', '');

export const A2UIModal: React.FC<ModalProps> = ({ trigger, triggerIsButton, getLabel, renderContent, style }) => {
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<Element | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const triggerIsButtonRef = useRef(triggerIsButton);
  triggerIsButtonRef.current = triggerIsButton;

  const show = () => {
    // Cover the chat panel (not the host page), staying inside the widget's shadow root.
    setPanel(wrapperRef.current?.closest(PANEL_SELECTOR) ?? null);
    setOpen(true);
  };
  const close = useCallback(() => setOpen(false), []);

  // Containment while open. Runs once per open (depends on `open` only), so surface updates
  // while the dialog is open never move focus.
  useEffect(() => {
    const overlay = overlayRef.current;
    const dialog = dialogRef.current;
    if (!open || !overlay || !dialog) return;
    openDialogs.push(dialog);
    const isTop = () => openDialogs[openDialogs.length - 1] === dialog;

    // 1. Everything outside this dialog is inert: the overlay's siblings at every level up to the
    //    panel (or, without a panel, up to the surface). Elements that were already inert are left
    //    alone, so closing restores exactly the previous state, also when dialogs nest.
    const stopAt: Element | null = panel ?? overlay.closest('.a2ui-surface');
    const madeInert: Element[] = [];
    for (let node: Element = overlay; node.parentElement; node = node.parentElement) {
      for (const sib of Array.from(node.parentElement.children)) {
        if (sib === node || sib.hasAttribute('inert')) continue;
        sib.setAttribute('inert', '');
        madeInert.push(sib);
      }
      if (!stopAt || node.parentElement === stopAt) break;
    }

    const root = dialog.getRootNode() as Document | ShadowRoot;
    const doc = dialog.ownerDocument;
    const focusIn = () => {
      const body = dialog.querySelector('.a2ui-modal-body');
      moveFocus((body && tabbablesIn(body)[0]) || closeRef.current || dialog);
    };

    // An event from inside the widget: its path passes through the dialog's root (the shadow
    // host's subtree), or the dialog lives in the document itself.
    const fromWidget = (e: Event) => root === doc || e.composedPath().includes(root);
    // Focus is not on a host-page control: it is in the widget, or dropped to nowhere (see below).
    const focusOffHostPage = () => {
      const active = doc.activeElement;
      return !active || active === doc.body || active === doc.documentElement
        || (root !== doc && active === (root as ShadowRoot).host);
    };

    // 2. Only the top dialog reacts. Escape closes it from inside the widget, and also when focus
    //    has dropped to document.body (Chrome does that when the focused control becomes
    //    disabled), so the owner document listens too; each event is handled once. An Escape in
    //    a host-page control is the host page's. Tab / Shift+Tab cycle inside the dialog.
    const onKeyDown = (e: KeyboardEvent) => {
      if (!isTop() || handledEvents.has(e)) return;
      if (e.key === 'Escape') {
        if (!fromWidget(e) && !focusOffHostPage()) return;
        handledEvents.add(e);
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
        return;
      }
      if (e.key !== 'Tab' || e.currentTarget !== root) return;
      handledEvents.add(e);
      e.preventDefault();
      const items = tabbablesIn(dialog);
      if (items.length === 0) return moveFocus(dialog);
      const active = root.activeElement;
      let i = items.indexOf(active as HTMLElement);
      if (i === -1 && active && isRadio(active) && active.name) {
        i = items.findIndex(el => isRadio(el) && el.name === active.name);
      }
      const n = items.length;
      const next = i === -1 ? (e.shiftKey ? n - 1 : 0) : (i + (e.shiftKey ? -1 : 1) + n) % n;
      moveFocus(items[next]);
    };
    // 3. Focus that lands outside the top dialog (e.g. the chat input auto-focusing) is moved back.
    const onFocusIn = (e: Event) => {
      if (!isTop() || movingFocus) return;
      if (e.target instanceof Node && !dialog.contains(e.target)) focusIn();
    };
    // 4. The focused control became disabled or was removed: focus the dialog itself, so keys
    //    (Escape, Tab) still reach it.
    const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => {
      if (!isTop()) return;
      const active = root.activeElement as HTMLElement | null;
      const docActive = doc.activeElement;
      const dropped = !docActive || docActive === doc.body
        || (root !== doc && docActive === (root as ShadowRoot).host && !active);
      if (dropped || (active && dialog.contains(active) && (active as HTMLButtonElement).disabled)) moveFocus(dialog);
    });
    observer?.observe(dialog, { subtree: true, childList: true, attributes: true, attributeFilter: ['disabled'] });

    root.addEventListener('keydown', onKeyDown as EventListener, true);
    if (root !== doc) doc.addEventListener('keydown', onKeyDown as EventListener, true);
    root.addEventListener('focusin', onFocusIn, true);
    focusIn();

    return () => {
      const at = openDialogs.indexOf(dialog);
      if (at !== -1) openDialogs.splice(at, 1);
      observer?.disconnect();
      root.removeEventListener('keydown', onKeyDown as EventListener, true);
      if (root !== doc) doc.removeEventListener('keydown', onKeyDown as EventListener, true);
      root.removeEventListener('focusin', onFocusIn, true);
      for (const el of madeInert) el.removeAttribute('inert');
      // Back to the trigger (skipped on unmount: the wrapper is gone by then). For a nested
      // dialog that trigger is inside the dialog below, which is now the top one.
      const w = wrapperRef.current;
      if (w?.isConnected) {
        const target = triggerIsButtonRef.current ? w.querySelector<HTMLElement>('button') : w;
        if (target) moveFocus(target);
      }
    };
  }, [open]);

  const onTriggerKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    show();
  };

  // A Button inside the dialog that fired an event action: its result appears in the chat
  // (which the dialog covers), so close after the click has been handled.
  const onDialogClick = (e: React.MouseEvent) => {
    if (e.target instanceof Element && e.target.closest('[data-a2ui-action="event"]')) close();
  };

  const overlay = open ? (
    <div ref={overlayRef} className={`a2ui-modal-overlay${panel ? '' : ' a2ui-modal-overlay-fixed'}`}
      onClick={e => { if (e.target === e.currentTarget) close(); }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={getLabel() || 'Details'} className="a2ui-modal"
        tabIndex={-1} onClick={onDialogClick}>
        <button ref={closeRef} type="button" className="a2ui-modal-close" aria-label="Close" onClick={close}>×</button>
        <div className="a2ui-modal-body">{renderContent()}</div>
      </div>
    </div>
  ) : null;

  // A Button trigger is the control. Any other trigger: the wrapper is the one control and the
  // trigger's own subtree is inert, so nothing inside it can be focused, typed into or clicked.
  // The capture-phase guards keep that true where `inert` is not implemented (jsdom, old browsers).
  const inside = (e: React.SyntheticEvent) => e.target !== e.currentTarget;
  const wrapperProps = triggerIsButton ? {} : {
    role: 'button',
    tabIndex: 0,
    'aria-haspopup': 'dialog' as const,
    'aria-label': getLabel() || 'Open details',
    onKeyDown: onTriggerKeyDown,
    onKeyDownCapture: (e: React.KeyboardEvent) => { if (inside(e)) { e.preventDefault(); e.stopPropagation(); } },
    onFocusCapture: (e: React.FocusEvent<HTMLDivElement>) => { if (inside(e)) e.currentTarget.focus(); },
    onChangeCapture: (e: React.FormEvent) => { if (inside(e)) e.stopPropagation(); },
  };

  return (
    <>
      {trigger != null ? (
        <div ref={wrapperRef} className="a2ui-modal-trigger" style={style} {...wrapperProps}
          // Capture phase: a click anywhere in the trigger opens the dialog instead of running the
          // trigger's own action (an event, an openUrl, a checkbox toggle...).
          onClickCapture={e => { e.preventDefault(); e.stopPropagation(); show(); }}>
          {triggerIsButton ? trigger : <div ref={makeInert} className="a2ui-modal-trigger-content">{trigger}</div>}
        </div>
      ) : null}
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
