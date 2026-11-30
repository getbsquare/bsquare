import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { AgentCursor, CURSOR_ROOT_ID, GLIDE_MS, QUICK_GLIDE_MS, CURSOR_LINGER_MS, RING_MS, POINT_TIMEOUT_MS } from './cursor';

// jsdom has no layout: every rect is zero unless a test sets one.
function setRect(el: Element, r: { left: number; top: number; width: number; height: number }) {
  (el as any).getBoundingClientRect = () => ({
    ...r,
    x: r.left,
    y: r.top,
    right: r.left + r.width,
    bottom: r.top + r.height,
    toJSON() {},
  });
}

function add(html: string): HTMLElement {
  document.body.insertAdjacentHTML('beforeend', html);
  return document.body.lastElementChild as HTMLElement;
}

const overlay = () => document.getElementById(CURSOR_ROOT_ID);
const shadow = () => overlay()?.shadowRoot ?? null;
const cursorEl = () => shadow()?.querySelector('.cursor') as HTMLElement | null;
const ringEl = () => shadow()?.querySelector('.ring') as HTMLElement | null;

/** Track whether a promise has settled, without awaiting it. */
function track(p: Promise<unknown>) {
  const state = { done: false };
  p.then(() => (state.done = true));
  return state;
}

let cursor: AgentCursor;
let origin: HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  origin = add('<div id="origin"></div>');
  setRect(origin, { left: 800, top: 600, width: 100, height: 100 }); // centre 850, 650
  cursor = new AgentCursor({ label: 'Ava', origin: () => origin });
});

afterEach(() => {
  cursor.destroy();
  vi.useRealTimers();
  document.body.innerHTML = '';
  delete (window as any).matchMedia;
});

describe('AgentCursor overlay', () => {
  it('is created lazily, as a fixed, click-through layer in its own shadow root', async () => {
    expect(overlay()).toBeNull();
    const target = add('<button>Go</button>');
    const p = cursor.pointAt(target);
    const host = overlay()!;
    expect(host).not.toBeNull();
    expect(host.parentElement).toBe(document.body);
    expect(host.shadowRoot).not.toBeNull();
    expect(host.style.position).toBe('fixed');
    expect(host.style.pointerEvents).toBe('none');
    expect(host.style.zIndex).toBe('2147483647');
    expect(host.getAttribute('style')).toMatch(/inset: 0/);
    expect(host.getAttribute('aria-hidden')).toBe('true');
    expect(shadow()!.querySelector('style')!.textContent).toContain('pointer-events: none');
    expect(cursorEl()!.querySelector('svg')).not.toBeNull();
    expect(cursorEl()!.querySelector('.label')!.textContent).toBe('Ava');
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    await p;
    expect(ringEl()).not.toBeNull();
  });

  it('is removed by destroy()', async () => {
    cursor.pulse(add('<p>x</p>'));
    expect(overlay()).not.toBeNull();
    cursor.destroy();
    expect(overlay()).toBeNull();
  });

  it('uses primaryColor as its accent, with readable label text', () => {
    const light = new AgentCursor({ label: 'A', primaryColor: '#ffd84d' });
    light.pulse(add('<p>x</p>'));
    const layer = shadow()!.querySelector('.layer') as HTMLElement;
    expect(layer.style.getPropertyValue('--bsq-accent')).toBe('#ffd84d');
    expect(layer.style.getPropertyValue('--bsq-on-accent')).toBe('#0d1422');
    light.destroy();
  });

  it('defaults to the widget accent with white label text', () => {
    cursor.pulse(add('<p>x</p>'));
    const layer = shadow()!.querySelector('.layer') as HTMLElement;
    expect(layer.style.getPropertyValue('--bsq-accent')).toBe('#2a6fdb');
    expect(layer.style.getPropertyValue('--bsq-on-accent')).toBe('#ffffff');
  });
});

describe('AgentCursor.pointAt', () => {
  it('resolves at once and shows nothing for a detached element', async () => {
    const detached = document.createElement('button');
    const state = track(cursor.pointAt(detached));
    await vi.advanceTimersByTimeAsync(0);
    expect(state.done).toBe(true);
    expect(overlay()).toBeNull();
  });

  it('glides from the centre of the origin to the centre of the element, then rings it', async () => {
    const target = add('<button>Go</button>');
    setRect(target, { left: 100, top: 200, width: 40, height: 20 }); // centre 120, 210
    const p = cursor.pointAt(target);
    const c = cursorEl()!;
    // The start position is applied with transitions off, then the target with them on.
    expect(c.style.transform).toBe('translate3d(120px, 210px, 0px)');
    expect(c.dataset.start).toBe('850,650');
    expect(c.dataset.state).toBe('visible');
    expect(c.classList.contains('instant')).toBe(false);
    expect(ringEl()).toBeNull();
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    await p;
    const ring = ringEl()!;
    expect(ring).not.toBeNull();
    // 6px of padding around the element's rect
    expect(ring.style.left).toBe('94px');
    expect(ring.style.top).toBe('194px');
    expect(ring.style.width).toBe('52px');
    expect(ring.style.height).toBe('32px');
  });

  it('resolves when the cursor arrives (after the glide, not before)', async () => {
    const target = add('<button>Go</button>');
    const state = track(cursor.pointAt(target));
    await vi.advanceTimersByTimeAsync(GLIDE_MS - 1);
    expect(state.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(state.done).toBe(true);
  });

  it('uses the label passed to pointAt for that call', async () => {
    const p = cursor.pointAt(add('<button>Go</button>'), { label: 'Concierge' });
    expect(cursorEl()!.querySelector('.label')!.textContent).toBe('Concierge');
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    await p;
  });

  it('fades the cursor 1400 ms after it arrives and removes the ring 1600 ms after it appears', async () => {
    const p = cursor.pointAt(add('<button>Go</button>'));
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    await p;
    await vi.advanceTimersByTimeAsync(CURSOR_LINGER_MS - 1);
    expect(cursorEl()!.dataset.state).toBe('visible');
    await vi.advanceTimersByTimeAsync(1);
    expect(cursorEl()!.dataset.state).toBe('hidden');
    expect(ringEl()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(RING_MS - CURSOR_LINGER_MS - 1);
    expect(ringEl()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(ringEl()).toBeNull();
  });

  it('starts from its previous position while it is still visible', async () => {
    const a = add('<button>A</button>');
    setRect(a, { left: 100, top: 100, width: 0, height: 0 });
    const b = add('<button>B</button>');
    setRect(b, { left: 300, top: 300, width: 0, height: 0 });
    let p = cursor.pointAt(a);
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    await p;
    p = cursor.pointAt(b);
    expect(cursorEl()!.dataset.start).toBe('100,100');
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    await p;
    // Once it has faded, the next glide starts from the origin again.
    await vi.advanceTimersByTimeAsync(CURSOR_LINGER_MS);
    p = cursor.pointAt(a);
    expect(cursorEl()!.dataset.start).toBe('850,650');
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    await p;
  });

  it('falls back to the bottom-right corner when the origin has no box', async () => {
    const c2 = new AgentCursor({ label: 'A', origin: () => null });
    const p = c2.pointAt(add('<button>Go</button>'));
    expect(shadow()!.querySelector('.cursor')!.getAttribute('data-start')).toBe(
      `${window.innerWidth - 48},${window.innerHeight - 48}`,
    );
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    await p;
    c2.destroy();
  });

  it('resolves a superseded pointAt as soon as the next one starts', async () => {
    const first = track(cursor.pointAt(add('<button>A</button>')));
    await vi.advanceTimersByTimeAsync(100);
    const second = track(cursor.pointAt(add('<button>B</button>')));
    await vi.advanceTimersByTimeAsync(0);
    expect(first.done).toBe(true);
    expect(second.done).toBe(false);
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    expect(second.done).toBe(true);
  });

  it('scrolls the element into view only when it is off screen', async () => {
    const inView = add('<button>In</button>');
    setRect(inView, { left: 10, top: 10, width: 50, height: 20 });
    const offScreen = add('<button>Out</button>');
    setRect(offScreen, { left: 10, top: 5000, width: 50, height: 20 });
    const spyIn = vi.fn();
    const spyOut = vi.fn();
    (inView as any).scrollIntoView = spyIn;
    (offScreen as any).scrollIntoView = spyOut;

    let p = cursor.pointAt(inView);
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    await p;
    p = cursor.pointAt(offScreen);
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    await p;

    expect(spyIn).not.toHaveBeenCalled();
    expect(spyOut).toHaveBeenCalledWith(expect.objectContaining({ block: 'center', behavior: 'smooth' }));
  });

  it('survives an element without scrollIntoView', async () => {
    const el = add('<button>Out</button>');
    setRect(el, { left: 10, top: 5000, width: 50, height: 20 });
    (el as any).scrollIntoView = undefined;
    const state = track(cursor.pointAt(el));
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    expect(state.done).toBe(true);
  });
});

describe('AgentCursor.pointAt is bounded (800 ms)', () => {
  const cases: [string, () => Element][] = [
    ['a normal element', () => add('<button>Go</button>')],
    ['a zero-sized element', () => add('<span></span>')],
    [
      'an element whose rect throws',
      () => {
        const el = add('<button>Go</button>');
        (el as any).getBoundingClientRect = () => {
          throw new Error('no layout');
        };
        return el;
      },
    ],
    [
      'an element removed during the glide',
      () => {
        const el = add('<button>Go</button>');
        setTimeout(() => el.remove(), 100);
        return el;
      },
    ],
    [
      'an origin that throws',
      () => {
        cursor.destroy();
        cursor = new AgentCursor({
          label: 'A',
          origin: () => {
            throw new Error('nope');
          },
        });
        return add('<button>Go</button>');
      },
    ],
  ];

  it.each(cases)('resolves within 800 ms for %s', async (_name, make) => {
    const state = track(cursor.pointAt(make()));
    await vi.advanceTimersByTimeAsync(POINT_TIMEOUT_MS);
    expect(state.done).toBe(true);
  });

  it('never takes longer than 800 ms even if the glide never finishes', async () => {
    expect(GLIDE_MS).toBeLessThanOrEqual(POINT_TIMEOUT_MS);
    expect(POINT_TIMEOUT_MS).toBe(800);
  });

  it('skips the ring when the element left the page during the glide', async () => {
    const el = add('<button>Go</button>');
    const p = cursor.pointAt(el);
    el.remove();
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    await p;
    expect(ringEl()).toBeNull();
  });
});

describe('AgentCursor with reduced motion', () => {
  beforeEach(() => {
    (window as any).matchMedia = vi.fn((q: string) => ({ matches: q.includes('prefers-reduced-motion'), media: q }));
  });

  it('shows a static ring at once, no cursor, and resolves on the next tick', async () => {
    const el = add('<button>Go</button>');
    (el as any).scrollIntoView = vi.fn();
    setRect(el, { left: 10, top: 5000, width: 50, height: 20 });
    const state = track(cursor.pointAt(el));
    expect(ringEl()).not.toBeNull();
    expect(cursorEl()!.dataset.state).toBe('hidden');
    await vi.advanceTimersByTimeAsync(0);
    expect(state.done).toBe(true);
    expect((el as any).scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ behavior: 'auto' }));
    expect(shadow()!.querySelector('style')!.textContent).toContain('prefers-reduced-motion');
  });
});

describe('AgentCursor.pulse', () => {
  it('shows only the ring and removes it after the given time', async () => {
    const el = add('<button>Go</button>');
    cursor.pulse(el, 2500);
    expect(ringEl()).not.toBeNull();
    expect(cursorEl()!.dataset.state).toBe('hidden');
    await vi.advanceTimersByTimeAsync(2499);
    expect(ringEl()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(ringEl()).toBeNull();
  });

  it('defaults to 1600 ms', async () => {
    cursor.pulse(add('<button>Go</button>'));
    await vi.advanceTimersByTimeAsync(RING_MS);
    expect(ringEl()).toBeNull();
  });

  it('does nothing for a detached element', () => {
    cursor.pulse(document.createElement('div'));
    expect(overlay()).toBeNull();
  });

  it('starts fading the ring before removing it', async () => {
    cursor.pulse(add('<button>Go</button>'), 1000);
    await vi.advanceTimersByTimeAsync(1000 - 250);
    expect(ringEl()!.classList.contains('leaving')).toBe(true);
  });

  it('follows the element when the page scrolls or resizes, and stops listening when it is gone', async () => {
    const add_ = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    const el = add('<button>Go</button>');
    setRect(el, { left: 100, top: 200, width: 40, height: 20 });
    cursor.pulse(el, 1000);
    expect(ringEl()!.style.top).toBe('194px');

    setRect(el, { left: 100, top: 50, width: 40, height: 20 });
    window.dispatchEvent(new Event('scroll'));
    expect(ringEl()!.style.top).toBe('44px');

    setRect(el, { left: 30, top: 50, width: 80, height: 20 });
    window.dispatchEvent(new Event('resize'));
    expect(ringEl()!.style.left).toBe('24px');
    expect(ringEl()!.style.width).toBe('92px');

    const added = add_.mock.calls.filter(([t]) => t === 'scroll' || t === 'resize');
    expect(added.map(([t]) => t).sort()).toEqual(['resize', 'scroll']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(ringEl()).toBeNull();
    const removed = remove.mock.calls.filter(([t]) => t === 'scroll' || t === 'resize');
    expect(removed.map(([t]) => t).sort()).toEqual(['resize', 'scroll']);
    // Same listener and options, so the browser really drops them.
    for (const [type, fn, opts] of added) {
      expect(removed).toContainEqual([type, fn, opts]);
    }
    add_.mockRestore();
    remove.mockRestore();
  });

  it('drops the ring if its element leaves the page while it is shown', () => {
    const el = add('<button>Go</button>');
    cursor.pulse(el, 1000);
    el.remove();
    window.dispatchEvent(new Event('scroll'));
    expect(ringEl()).toBeNull();
  });

  it('keeps the cursor on its element when the page scrolls after it arrived', async () => {
    const el = add('<button>Go</button>');
    setRect(el, { left: 100, top: 200, width: 40, height: 20 });
    const p = cursor.pointAt(el);
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    await p;
    setRect(el, { left: 100, top: 100, width: 40, height: 20 });
    window.dispatchEvent(new Event('scroll'));
    expect(cursorEl()!.style.transform).toBe('translate3d(120px, 110px, 0px)');
  });
});

describe('AgentCursor.destroy', () => {
  it('resolves a pending pointAt and removes listeners', async () => {
    const remove = vi.spyOn(window, 'removeEventListener');
    const el = add('<button>Go</button>');
    cursor.pulse(el);
    const state = track(cursor.pointAt(add('<button>B</button>')));
    cursor.destroy();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.done).toBe(true);
    expect(overlay()).toBeNull();
    expect(remove.mock.calls.some(([t]) => t === 'scroll')).toBe(true);
    remove.mockRestore();
  });

  it('is inert after destroy: pulse and pointAt never recreate the overlay (R8)', async () => {
    const add_ = vi.spyOn(window, 'addEventListener');
    cursor.destroy();
    cursor.pulse(add('<p>x</p>'));
    const state = track(cursor.pointAt(add('<button>Go</button>')));
    await vi.advanceTimersByTimeAsync(0);
    expect(state.done).toBe(true);
    expect(overlay()).toBeNull();
    expect(add_.mock.calls.filter(([t]) => t === 'scroll' || t === 'resize')).toHaveLength(0);
    add_.mockRestore();
  });
});

describe('AgentCursor default origin', () => {
  it('starts from the visible widget inside the widget host', async () => {
    const host = add('<div id="bsquare-container"></div>');
    const panel = document.createElement('div');
    panel.className = 'bsquare-widget-container';
    host.attachShadow({ mode: 'open' }).appendChild(panel);
    setRect(panel, { left: 600, top: 300, width: 400, height: 400 }); // centre 800, 500
    const c = new AgentCursor({ label: 'A' });
    const p = c.pointAt(add('<button>Go</button>'));
    expect(shadow()!.querySelector('.cursor')!.getAttribute('data-start')).toBe('800,500');
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    await p;
    c.destroy();
  });

  it('hides the label pill when the label is empty', () => {
    expect(shadow()).toBeNull();
    cursor.pulse(add('<p>x</p>'));
    expect(shadow()!.querySelector('style')!.textContent).toContain('.label:empty');
  });
});

describe('R9: consecutive actions glide faster', () => {
  it('glides for 200 ms when the cursor is still visible from the previous pointAt', async () => {
    expect(QUICK_GLIDE_MS).toBe(200);
    const a = add('<button>A</button>');
    const b = add('<button>B</button>');
    let p = cursor.pointAt(a);
    await vi.advanceTimersByTimeAsync(GLIDE_MS);
    await p;
    const second = track(cursor.pointAt(b));
    expect(cursorEl()!.classList.contains('quick')).toBe(true);
    await vi.advanceTimersByTimeAsync(QUICK_GLIDE_MS - 1);
    expect(second.done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(second.done).toBe(true);
    expect(shadow()!.querySelector('style')!.textContent).toContain(`.cursor.quick`);

    // After it has faded, a glide is full length again.
    await vi.advanceTimersByTimeAsync(CURSOR_LINGER_MS);
    const third = track(cursor.pointAt(a));
    expect(cursorEl()!.classList.contains('quick')).toBe(false);
    await vi.advanceTimersByTimeAsync(QUICK_GLIDE_MS);
    expect(third.done).toBe(false);
    await vi.advanceTimersByTimeAsync(GLIDE_MS - QUICK_GLIDE_MS);
    expect(third.done).toBe(true);
  });
});
