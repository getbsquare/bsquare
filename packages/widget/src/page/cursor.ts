/**
 * The agent cursor: a small labelled pointer that glides to the element the agent is
 * acting on, plus a ring that pulses around it.
 *
 * It lives in its own fixed, click-through overlay (`#bsquare-cursor-root`) with its own
 * shadow root and stylesheet, so the host page's CSS can't reach it and it can't change
 * the page's layout. All timing is driven by timers, never by transition or animation
 * events, so `pointAt` always resolves within POINT_TIMEOUT_MS.
 */

export interface PointOptions {
  label?: string;
}

export interface AgentCursorOptions {
  label: string;
  primaryColor?: string;
  /** Where a glide starts when the cursor is not already on screen (default: the widget). */
  origin?: () => Element | null;
}

export const CURSOR_ROOT_ID = 'bsquare-cursor-root';
/** Length of the glide to the element. */
export const GLIDE_MS = 450;
/** Glide length when the cursor is still on screen from the previous action, so a batch of
 *  actions (run one after another while their backend timeouts all started together) stays quick. */
export const QUICK_GLIDE_MS = 200;
/** The cursor fades out this long after it arrives. */
export const CURSOR_LINGER_MS = 1400;
/** Default lifetime of the ring. */
export const RING_MS = 1600;
/** Upper bound on how long pointAt can take, whatever happens. */
export const POINT_TIMEOUT_MS = 800;

const DEFAULT_ACCENT = '#2a6fdb';
const RING_PAD = 6;
const RING_FADE_MS = 250;
const SETTLE_MS = 160;
const CORNER_OFFSET = 48;

type Point = { x: number; y: number };
type Timer = ReturnType<typeof setTimeout>;

// The tip of the arrow sits at (2, 2) in the viewBox, drawn at 1.2x (2.4px, 2.4px);
// the SVG is offset so the tip lands on (0, 0).
const ARROW_SVG =
  '<svg class="arrow" width="21.6" height="24" viewBox="0 0 18 20" aria-hidden="true" focusable="false">' +
  '<path d="M2 2 L2 16.6 L6.1 12.7 L13.2 12.4 Z" />' +
  '</svg>';

const CURSOR_CSS = `
:host { all: initial; }
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; pointer-events: none; }
.layer {
  position: absolute;
  inset: 0;
  overflow: hidden;
  pointer-events: none;
  font-family: 'Geist', ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif;
  -webkit-font-smoothing: antialiased;
}

.cursor {
  position: absolute;
  left: 0;
  top: 0;
  opacity: 0;
  will-change: transform, opacity;
  transition:
    transform ${GLIDE_MS}ms cubic-bezier(0.45, 0.05, 0.2, 1),
    opacity 180ms ease-out;
}
.cursor[data-state='visible'] { opacity: 1; }
.cursor.quick {
  transition:
    transform ${QUICK_GLIDE_MS}ms cubic-bezier(0.3, 0.1, 0.2, 1),
    opacity 180ms ease-out;
}
.cursor.instant { transition: none; }
.cursor.settle { transition: transform ${SETTLE_MS}ms ease-out, opacity 180ms ease-out; }
.cursor.parked { transition: opacity 180ms ease-out; }

.arrow {
  position: absolute;
  left: -2.4px;
  top: -2.4px;
  overflow: visible;
  transform-origin: 2.4px 2.4px;
  filter: drop-shadow(0 1px 1.5px rgba(2, 5, 12, 0.35)) drop-shadow(0 3px 6px rgba(2, 5, 12, 0.18));
}
.arrow path {
  fill: var(--bsq-accent);
  stroke: #ffffff;
  stroke-width: 1.5;
  stroke-linejoin: round;
}
.cursor.tap .arrow { animation: bsq-tap 260ms ease-out; }

.label {
  position: absolute;
  left: 15px;
  top: 20px;
  display: block;
  max-width: 200px;
  padding: 4px 9px 4px 8px;
  border-radius: 4px 11px 11px 11px;
  background: var(--bsq-accent);
  color: var(--bsq-on-accent);
  font-size: 12px;
  font-weight: 600;
  line-height: 15px;
  letter-spacing: 0.01em;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.55), 0 4px 12px -2px rgba(2, 5, 12, 0.3);
  transform-origin: 0 0;
}
.label:empty { display: none; }
.cursor[data-state='visible'] .label { animation: bsq-label-in 220ms cubic-bezier(0.2, 0.9, 0.3, 1.2); }

.ring {
  position: absolute;
  border-radius: 10px;
  border: 2px solid var(--bsq-accent);
  box-shadow: 0 0 0 4px rgba(42, 111, 219, 0.18);
  box-shadow: 0 0 0 4px color-mix(in srgb, var(--bsq-accent) 20%, transparent);
  opacity: 1;
  animation: bsq-ring-in 260ms cubic-bezier(0.2, 0.9, 0.3, 1.15) both;
  transition: opacity ${RING_FADE_MS}ms ease-out;
}
.ring::after {
  content: '';
  position: absolute;
  inset: -2px;
  border-radius: 10px;
  border: 2px solid var(--bsq-accent);
  opacity: 0;
  animation: bsq-ring-wave 1100ms cubic-bezier(0.2, 0.6, 0.3, 1) 120ms 2;
}
.ring.leaving { opacity: 0; }

@keyframes bsq-tap {
  0% { transform: scale(1); }
  45% { transform: scale(0.8); }
  100% { transform: scale(1); }
}
@keyframes bsq-label-in {
  from { opacity: 0; transform: scale(0.85); }
  to { opacity: 1; transform: scale(1); }
}
@keyframes bsq-ring-in {
  from { opacity: 0; transform: scale(0.96); }
  to { opacity: 1; transform: scale(1); }
}
@keyframes bsq-ring-wave {
  from { inset: -2px; border-radius: 10px; opacity: 0.7; }
  to { inset: -18px; border-radius: 24px; opacity: 0; }
}

@media (prefers-reduced-motion: reduce) {
  .cursor, .cursor.settle { transition: none; }
  .cursor.tap .arrow, .cursor[data-state='visible'] .label { animation: none; }
  .ring { animation: none; transition: none; }
  .ring::after { display: none; }
}
`;

// Inline and !important, so page rules like `body > div { position: relative }` can't move it.
const HOST_STYLE = [
  'all: initial',
  'position: fixed',
  'inset: 0',
  'top: 0',
  'right: 0',
  'bottom: 0',
  'left: 0',
  'display: block',
  'margin: 0',
  'padding: 0',
  'border: 0',
  'overflow: hidden',
  'pointer-events: none',
  'z-index: 2147483647',
  'contain: layout style',
]
  .map((d) => `${d} !important`)
  .join('; ');

function prefersReducedMotion(): boolean {
  try {
    return typeof window.matchMedia === 'function' && !!window.matchMedia('(prefers-reduced-motion: reduce)')?.matches;
  } catch {
    return false;
  }
}

/** The visible widget (panel or launcher) inside the widget's shadow root, else its host. */
function defaultOrigin(): Element | null {
  const host = document.querySelector('#bsquare-container, .bsquare-widget-container-root');
  return host?.shadowRoot?.querySelector('.bsquare-widget-container') ?? host;
}

function centerOf(rect: DOMRect): Point {
  return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
}

/** Dark text on light accents, white otherwise (hex colours only; anything else gets white). */
function textOn(color: string): string {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!m) return '#ffffff';
  const hex = m[1].length === 3 ? m[1].replace(/./g, (c) => c + c) : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return luminance > 0.22 ? '#0d1422' : '#ffffff';
}

export class AgentCursor {
  private opts: AgentCursorOptions;
  private host: HTMLElement | null = null;
  private layer: HTMLElement | null = null;
  private cursorEl: HTMLElement | null = null;
  private labelEl: HTMLElement | null = null;
  private ring: HTMLElement | null = null;
  private ringTarget: Element | null = null;

  /** Where the cursor is (or is heading); null when it has never been shown. */
  private pos: Point | null = null;
  private visible = false;
  private gliding = false;
  private cursorTarget: Element | null = null;
  private pending: (() => void) | null = null;
  private listening = false;
  /** Set by destroy(); from then on every call is a no-op, so nothing is recreated late. */
  private destroyed = false;

  private glideTimer: Timer | undefined;
  private settleTimer: Timer | undefined;
  private hideTimer: Timer | undefined;
  private ringFadeTimer: Timer | undefined;
  private ringTimer: Timer | undefined;

  private readonly onViewportChange = () => this.track();
  private static readonly LISTEN_OPTS: AddEventListenerOptions = { capture: true, passive: true };

  constructor(opts: AgentCursorOptions) {
    this.opts = opts;
  }

  /** Glide to the element and pulse it. Resolves when the cursor has arrived. Never rejects. */
  pointAt(el: Element, opts: PointOptions = {}): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false;
      // A backstop, so nothing below can hold a page action up for longer than the bound.
      const backstop = setTimeout(() => finish(), POINT_TIMEOUT_MS);
      const finish = () => {
        if (settled) return;
        settled = true;
        clearTimeout(backstop);
        if (this.pending === finish) this.pending = null;
        resolve();
      };

      try {
        if (this.destroyed || !el || !el.isConnected) {
          finish();
          return;
        }
        this.settlePending();
        this.pending = finish;
        this.ensureOverlay();
        const reduced = prefersReducedMotion();
        const scrolled = this.scrollIntoViewIfNeeded(el, reduced);

        if (reduced) {
          this.hideCursor();
          this.showRing(el, RING_MS);
          setTimeout(finish, 0);
          return;
        }

        this.labelEl!.textContent = opts.label ?? this.opts.label;
        const quick = this.visible && !!this.pos;
        const from = quick ? this.pos! : this.originPoint();
        // A smooth scroll with block: 'center' brings the element to the middle of the
        // viewport; head there instead of to where it was before the scroll began.
        const to = scrolled ? this.predictedPoint(el) : centerOf(el.getBoundingClientRect());
        this.glide(from, to, el, quick);

        this.glideTimer = setTimeout(
          () => {
            try {
              this.arrive(el);
            } finally {
              finish();
            }
          },
          quick ? QUICK_GLIDE_MS : GLIDE_MS,
        );
      } catch {
        finish();
      }
    });
  }

  /** Ring only, no cursor (used for the user's own clicks and by highlight_element). */
  pulse(el: Element, durationMs: number = RING_MS): void {
    try {
      if (this.destroyed || !el || !el.isConnected) return;
      this.ensureOverlay();
      this.showRing(el, durationMs);
    } catch {
      /* a pulse is decoration; never let it break the action */
    }
  }

  /** Remove the overlay for good. Later pointAt/pulse calls do nothing. */
  destroy(): void {
    this.destroyed = true;
    this.settlePending();
    [this.glideTimer, this.settleTimer, this.hideTimer, this.ringFadeTimer, this.ringTimer].forEach((t) => clearTimeout(t));
    this.ring = null;
    this.ringTarget = null;
    this.cursorTarget = null;
    this.visible = false;
    this.gliding = false;
    this.pos = null;
    this.syncListeners();
    this.host?.remove();
    this.host = this.layer = this.cursorEl = this.labelEl = null;
  }

  // --- overlay -----------------------------------------------------------------

  private ensureOverlay(): void {
    if (this.host && this.host.isConnected) return;
    this.host?.remove();

    const host = document.createElement('div');
    host.id = CURSOR_ROOT_ID;
    host.setAttribute('aria-hidden', 'true');
    host.setAttribute('style', HOST_STYLE);
    const shadow = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = CURSOR_CSS;

    const accent = this.opts.primaryColor || DEFAULT_ACCENT;
    const layer = document.createElement('div');
    layer.className = 'layer';
    layer.style.setProperty('--bsq-accent', accent);
    layer.style.setProperty('--bsq-on-accent', textOn(accent));

    const cursor = document.createElement('div');
    cursor.className = 'cursor';
    cursor.dataset.state = 'hidden';
    cursor.innerHTML = ARROW_SVG;
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = this.opts.label;
    cursor.appendChild(label);

    layer.appendChild(cursor);
    shadow.append(style, layer);
    (document.body || document.documentElement).appendChild(host);

    this.host = host;
    this.layer = layer;
    this.cursorEl = cursor;
    this.labelEl = label;
    this.ring = null;
    this.visible = false;
    this.pos = null;
  }

  // --- cursor ------------------------------------------------------------------

  private setTransform(p: Point): void {
    this.cursorEl!.style.transform = `translate3d(${p.x}px, ${p.y}px, 0px)`;
  }

  private glide(from: Point, to: Point, el: Element, quick: boolean): void {
    const c = this.cursorEl!;
    clearTimeout(this.glideTimer);
    clearTimeout(this.settleTimer);
    clearTimeout(this.hideTimer);
    c.classList.remove('parked', 'settle', 'tap');
    c.classList.toggle('quick', quick);
    c.dataset.start = `${from.x},${from.y}`;
    if (!this.visible) {
      // Jump to the start with transitions off, then flush styles so the glide animates.
      c.classList.add('instant');
      this.setTransform(from);
      void c.getBoundingClientRect();
      c.classList.remove('instant');
    }
    c.dataset.state = 'visible';
    this.visible = true;
    this.gliding = true;
    this.cursorTarget = el;
    this.setTransform(to);
    this.pos = to;
    this.syncListeners();
  }

  private arrive(el: Element): void {
    this.gliding = false;
    const c = this.cursorEl;
    if (!c) return;
    c.classList.remove('quick');
    if (el.isConnected) {
      // Correct for any difference between the predicted and the real position.
      const real = centerOf(el.getBoundingClientRect());
      if (!this.pos || real.x !== this.pos.x || real.y !== this.pos.y) {
        c.classList.add('settle');
        this.setTransform(real);
        this.pos = real;
      }
      this.settleTimer = setTimeout(() => {
        c.classList.remove('settle');
        c.classList.add('parked');
      }, SETTLE_MS);
      c.classList.remove('tap');
      void c.getBoundingClientRect();
      c.classList.add('tap');
      this.showRing(el, RING_MS);
    } else {
      this.cursorTarget = null;
    }
    this.hideTimer = setTimeout(() => this.hideCursor(), CURSOR_LINGER_MS);
  }

  private hideCursor(): void {
    clearTimeout(this.hideTimer);
    this.visible = false;
    this.gliding = false;
    this.cursorTarget = null;
    if (this.cursorEl) this.cursorEl.dataset.state = 'hidden';
    this.syncListeners();
  }

  private originPoint(): Point {
    try {
      const o = this.opts.origin ? this.opts.origin() : defaultOrigin();
      if (o && o.isConnected) {
        const r = o.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return centerOf(r);
      }
    } catch {
      /* fall through to the corner */
    }
    return { x: window.innerWidth - CORNER_OFFSET, y: window.innerHeight - CORNER_OFFSET };
  }

  private predictedPoint(el: Element): Point {
    const r = el.getBoundingClientRect();
    const x = Math.min(Math.max(r.left + r.width / 2, 0), window.innerWidth);
    return { x: Math.round(x), y: Math.round(window.innerHeight / 2) };
  }

  /** Returns true when it started a scroll. */
  private scrollIntoViewIfNeeded(el: Element, reduced: boolean): boolean {
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const outside = r.bottom < 0 || r.top > vh || r.right < 0 || r.left > vw;
    const clipped = r.height <= vh && (r.top < 0 || r.bottom > vh);
    if (!outside && !clipped) return false;
    if (typeof (el as any).scrollIntoView !== 'function') return false;
    try {
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: reduced ? 'auto' : 'smooth' });
      return true;
    } catch {
      return false;
    }
  }

  private settlePending(): void {
    clearTimeout(this.glideTimer);
    const pending = this.pending;
    this.pending = null;
    pending?.();
  }

  // --- ring --------------------------------------------------------------------

  private showRing(el: Element, durationMs: number): void {
    this.removeRing();
    const ring = document.createElement('div');
    ring.className = 'ring';
    this.layer!.appendChild(ring);
    this.ring = ring;
    this.ringTarget = el;
    this.placeRing();
    const fadeAt = Math.max(0, durationMs - RING_FADE_MS);
    this.ringFadeTimer = setTimeout(() => ring.classList.add('leaving'), fadeAt);
    this.ringTimer = setTimeout(() => this.removeRing(), durationMs);
    this.syncListeners();
  }

  private placeRing(): void {
    if (!this.ring || !this.ringTarget) return;
    const r = this.ringTarget.getBoundingClientRect();
    const s = this.ring.style;
    s.left = `${Math.round(r.left - RING_PAD)}px`;
    s.top = `${Math.round(r.top - RING_PAD)}px`;
    s.width = `${Math.round(r.width + RING_PAD * 2)}px`;
    s.height = `${Math.round(r.height + RING_PAD * 2)}px`;
  }

  private removeRing(): void {
    clearTimeout(this.ringFadeTimer);
    clearTimeout(this.ringTimer);
    this.ring?.remove();
    this.ring = null;
    this.ringTarget = null;
    this.syncListeners();
  }

  // --- following the page --------------------------------------------------------

  /** Scroll/resize: keep the ring and a resting cursor on their element. */
  private track(): void {
    try {
      if (this.ring && this.ringTarget) {
        if (this.ringTarget.isConnected) this.placeRing();
        else this.removeRing();
      }
      if (this.visible && !this.gliding && this.cursorTarget && this.cursorEl) {
        if (this.cursorTarget.isConnected) {
          this.pos = centerOf(this.cursorTarget.getBoundingClientRect());
          this.setTransform(this.pos);
        } else {
          this.cursorTarget = null;
        }
      }
    } catch {
      /* never let a scroll handler throw into the page */
    }
  }

  private syncListeners(): void {
    const need = !!this.ring || (this.visible && !!this.cursorTarget);
    if (need === this.listening) return;
    this.listening = need;
    const method = need ? 'addEventListener' : 'removeEventListener';
    // Capture, so scrolling inside any scroll container is seen too.
    window[method]('scroll', this.onViewportChange, AgentCursor.LISTEN_OPTS);
    window[method]('resize', this.onViewportChange, AgentCursor.LISTEN_OPTS);
  }
}
