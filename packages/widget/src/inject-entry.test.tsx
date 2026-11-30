import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from '@testing-library/react';
import { BSquareAssistant } from './inject-entry';

// A noop streaming fetch so the mounted ChatInterface's hook never errors.
function installNoopFetch() {
  (globalThis as any).fetch = vi.fn(async () => ({
    ok: true,
    status: 200,
    body: { getReader: () => ({ read: async () => ({ done: true, value: undefined }) }) },
  }));
}

const action = (name: string, handler: (params: any) => any = vi.fn(async () => ({ success: true }))) => ({
  name,
  description: `${name} action`,
  parameters: {},
  handler,
});

async function mount(assistant: BSquareAssistant, id?: string) {
  await act(async () => {
    await assistant.mount(id);
  });
}

/** Collect host-bound events dispatched via sendToHost on the container. */
function captureHostEvents(containerId = 'bsquare-container') {
  const seen: { type: string; data: any }[] = [];
  document
    .getElementById(containerId)!
    .addEventListener('bsquare-widget-message', ((e: CustomEvent) => {
      seen.push({ type: e.detail.type, data: e.detail.data });
    }) as EventListener);
  return seen;
}

beforeEach(() => {
  localStorage.clear();
  installNoopFetch();
});

afterEach(() => {
  document.body.innerHTML = '';
  document.getElementById('bsquare-fonts')?.remove();
});

describe('BSquareAssistant', () => {
  it('registers host actions and handlers passed in the constructor', () => {
    const assistant = new BSquareAssistant({
      hostActions: [action('navigate'), action('notify')],
      hostMessageHandlers: [{ type: 'ping', handler: vi.fn() }],
    });
    expect(assistant.getAvailableHostActions()).toEqual(['navigate', 'notify']);
  });

  it('registers no page actions by default', () => {
    expect(new BSquareAssistant().getAvailableHostActions()).toEqual([]);
    expect(new BSquareAssistant({ pageActions: false }).getAvailableHostActions()).toEqual([]);
  });

  it('registers all five built-in page actions when pageActions is set, before mount', () => {
    const assistant = new BSquareAssistant({ pageActions: true });
    expect(assistant.getAvailableHostActions()).toEqual([
      'read_page',
      'highlight_element',
      'scroll_to_element',
      'fill_field',
      'click_element',
    ]);
  });

  it('rejects unknown page action names at construction', () => {
    expect(() => new BSquareAssistant({ pageActions: ['nope'] as any })).toThrow(/Valid names/);
  });

  it('lets a user host action replace a built-in with the same name', async () => {
    const handler = vi.fn(async () => ({ mine: true }));
    const assistant = new BSquareAssistant({ pageActions: true, hostActions: [action('read_page', handler)] });
    expect(assistant.getAvailableHostActions().filter((n) => n === 'read_page')).toHaveLength(1);
    await mount(assistant);
    await expect((assistant as any).executeHostAction('read_page', {})).resolves.toEqual({ mine: true });
  });

  it('runs a built-in page action through executeHostAction', async () => {
    document.body.insertAdjacentHTML('beforeend', '<h1 id="t">Hello</h1>');
    const assistant = new BSquareAssistant({ pageActions: true });
    await mount(assistant);
    const result = await (assistant as any).executeHostAction('read_page', {});
    expect(result.outline).toContain('heading(1) "Hello"');
    await expect((assistant as any).executeHostAction('click_element', { target: 'x' })).rejects.toThrow(
      'click_element is not enabled on this page',
    );
  });

  it('mounts into a shadow root and injects styles + brand fonts', async () => {
    const assistant = new BSquareAssistant();
    await mount(assistant);

    const container = document.getElementById('bsquare-container')!;
    expect(container).not.toBeNull();
    expect(container.shadowRoot).not.toBeNull();
    expect(container.shadowRoot!.querySelector('style')).not.toBeNull();
    expect(container.shadowRoot!.querySelector('.bsquare-react-root')).not.toBeNull();
    expect(document.getElementById('bsquare-fonts')).not.toBeNull();
  });

  it('reuses an existing container element', async () => {
    const existing = document.createElement('div');
    existing.id = 'preexisting';
    document.body.appendChild(existing);

    const assistant = new BSquareAssistant({ containerId: 'preexisting' });
    await mount(assistant, 'preexisting');

    expect(document.querySelectorAll('#preexisting')).toHaveLength(1);
    expect(existing.shadowRoot).not.toBeNull();
  });

  it('registers and unregisters host actions at runtime', async () => {
    const assistant = new BSquareAssistant();
    await mount(assistant);

    assistant.registerHostAction(action('later'));
    expect(assistant.getAvailableHostActions()).toContain('later');

    assistant.unregisterHostAction('later');
    expect(assistant.getAvailableHostActions()).not.toContain('later');
  });

  it('executes a registered host action and emits lifecycle events', async () => {
    const handler = vi.fn(async (p: any) => ({ ok: p.value }));
    const assistant = new BSquareAssistant({ hostActions: [action('do', handler)] });
    await mount(assistant);
    const events = captureHostEvents();

    const result = await (assistant as any).executeHostAction('do', { value: 42 });

    expect(handler).toHaveBeenCalledWith({ value: 42 });
    expect(result).toEqual({ ok: 42 });
    expect(events.map((e) => e.type)).toContain('host-action-executing');
    expect(events.map((e) => e.type)).toContain('host-action-completed');
  });

  it('throws when executing an unknown host action', async () => {
    const assistant = new BSquareAssistant();
    await mount(assistant);
    await expect((assistant as any).executeHostAction('missing', {})).rejects.toThrow(/not found/);
  });

  it('emits an error event and rethrows when a host action handler fails', async () => {
    const handler = vi.fn(async () => {
      throw new Error('kaboom');
    });
    const assistant = new BSquareAssistant({ hostActions: [action('bad', handler)] });
    await mount(assistant);
    const events = captureHostEvents();

    await expect((assistant as any).executeHostAction('bad', {})).rejects.toThrow('kaboom');
    const err = events.find((e) => e.type === 'host-action-error');
    expect(err?.data.error).toBe('kaboom');
  });

  it('routes host->widget messages to handlers and the global callback', async () => {
    const onHostMessage = vi.fn();
    const typed = vi.fn();
    const assistant = new BSquareAssistant({ onHostMessage });
    await mount(assistant);

    assistant.onHostMessage('refresh', typed);
    assistant.sendMessageToWidget('refresh', { n: 1 });

    expect(typed).toHaveBeenCalledWith({ n: 1 });
    expect(onHostMessage).toHaveBeenCalledWith({ type: 'refresh', data: { n: 1 } });
  });

  it('reports widget info and supports updateConfig', async () => {
    const assistant = new BSquareAssistant({ hostActions: [action('x')] });
    await mount(assistant);

    let info = assistant.getWidgetInfo();
    expect(info.mounted).toBe(true);
    expect(info.isDestroyed).toBe(false);
    expect(info.availableHostActions).toContain('x');

    await act(async () => {
      assistant.updateConfig({ theme: 'light' });
    });
    expect(assistant.getWidgetInfo().config.theme).toBe('light');
  });

  it('unmounts and tears down the container', async () => {
    const assistant = new BSquareAssistant();
    await mount(assistant);
    expect(document.getElementById('bsquare-container')).not.toBeNull();

    await act(async () => {
      assistant.unmount();
    });

    expect(document.getElementById('bsquare-container')).toBeNull();
    expect(assistant.getWidgetInfo().isDestroyed).toBe(true);
    expect(assistant.getWidgetInfo().mounted).toBe(false);
  });
});

// --- the agent cursor ---------------------------------------------------------

describe('BSquareAssistant agent cursor', () => {
  const overlay = () => document.getElementById('bsquare-cursor-root');
  const ring = () => overlay()?.shadowRoot?.querySelector('.ring') ?? null;
  const cursorState = () => (overlay()?.shadowRoot?.querySelector('.cursor') as HTMLElement | null)?.dataset.state;
  const label = () => overlay()?.shadowRoot?.querySelector('.label')?.textContent;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.insertAdjacentHTML('beforeend', '<button id="buy">Buy</button>');
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Run executeHostAction to completion while the fake clock moves. */
  async function run(assistant: BSquareAssistant, name: string, params: any = {}, meta?: any) {
    const p = (assistant as any).executeHostAction(name, params, meta);
    await vi.advanceTimersByTimeAsync(800);
    return p;
  }

  it('points at the target before the handler runs', async () => {
    let atHandler: string | undefined;
    const handler = vi.fn(() => {
      atHandler = cursorState();
      return { ok: true };
    });
    const assistant = new BSquareAssistant({ hostActions: [{ ...action('buy', handler), target: '#buy' }] });
    const p = (assistant as any).executeHostAction('buy', {});
    await vi.advanceTimersByTimeAsync(449);
    expect(handler).not.toHaveBeenCalled();
    expect(cursorState()).toBe('visible');
    await vi.advanceTimersByTimeAsync(1);
    await expect(p).resolves.toEqual({ ok: true });
    expect(atHandler).toBe('visible');
    expect(ring()).not.toBeNull();
    assistant.unmount();
  });

  it('resolves a target function with the action arguments', async () => {
    const target = vi.fn((params: any) => document.getElementById(params.id));
    const assistant = new BSquareAssistant({ hostActions: [{ ...action('buy'), target }] });
    await run(assistant, 'buy', { id: 'buy' });
    expect(target).toHaveBeenCalledWith({ id: 'buy' });
    expect(ring()).not.toBeNull();
    assistant.unmount();
  });

  it('accepts a selector string returned by a target function', async () => {
    const assistant = new BSquareAssistant({ hostActions: [{ ...action('buy'), target: () => '#buy' }] });
    await run(assistant, 'buy');
    expect(ring()).not.toBeNull();
    assistant.unmount();
  });

  it('ignores a target function that throws or finds nothing, and still runs the action', async () => {
    const h1 = vi.fn(() => 1);
    const h2 = vi.fn(() => 2);
    const h3 = vi.fn(() => 3);
    const assistant = new BSquareAssistant({
      hostActions: [
        {
          ...action('a', h1),
          target: () => {
            throw new Error('bad');
          },
        },
        { ...action('b', h2), target: () => null },
        { ...action('c', h3), target: '#nope[' },
      ],
    });
    // Handlers run without waiting for any glide.
    await expect((assistant as any).executeHostAction('a', {})).resolves.toBe(1);
    await expect((assistant as any).executeHostAction('b', {})).resolves.toBe(2);
    await expect((assistant as any).executeHostAction('c', {})).resolves.toBe(3);
    expect(overlay()).toBeNull();
    assistant.unmount();
  });

  it('only pulses, without waiting, when the user triggered the action', async () => {
    const handler = vi.fn(() => 'done');
    const assistant = new BSquareAssistant({ hostActions: [{ ...action('buy', handler), target: '#buy' }] });
    await expect((assistant as any).executeHostAction('buy', {}, { source: 'user' })).resolves.toBe('done');
    expect(ring()).not.toBeNull();
    expect(cursorState()).toBe('hidden');
    assistant.unmount();
  });

  it('never creates the overlay with agentCursor: false', async () => {
    const assistant = new BSquareAssistant({ agentCursor: false, hostActions: [{ ...action('buy'), target: '#buy' }] });
    await (assistant as any).executeHostAction('buy', {});
    await (assistant as any).executeHostAction('buy', {}, { source: 'user' });
    expect(overlay()).toBeNull();
    assistant.unmount();
  });

  it('labels the cursor with agentName, or "Assistant"', async () => {
    const named = new BSquareAssistant({ agentName: 'Ava', hostActions: [{ ...action('buy'), target: '#buy' }] });
    const p = (named as any).executeHostAction('buy', {});
    expect(label()).toBe('Ava');
    await vi.advanceTimersByTimeAsync(800);
    await p;
    named.unmount();

    const plain = new BSquareAssistant({ hostActions: [{ ...action('buy'), target: '#buy' }] });
    const p2 = (plain as any).executeHostAction('buy', {});
    expect(label()).toBe('Assistant');
    await vi.advanceTimersByTimeAsync(800);
    await p2;
    plain.unmount();
  });

  it('colours the cursor with primaryColor', async () => {
    const assistant = new BSquareAssistant({ primaryColor: '#e11d48', hostActions: [{ ...action('buy'), target: '#buy' }] });
    await run(assistant, 'buy');
    const layer = overlay()!.shadowRoot!.querySelector('.layer') as HTMLElement;
    expect(layer.style.getPropertyValue('--bsq-accent')).toBe('#e11d48');
    assistant.unmount();
  });

  it('points at the element of a built-in page action', async () => {
    const assistant = new BSquareAssistant({ pageActions: true });
    const p = (assistant as any).executeHostAction('scroll_to_element', { target: 'Buy' });
    expect(cursorState()).toBe('visible');
    await vi.advanceTimersByTimeAsync(800);
    await expect(p).resolves.toEqual({ scrolled_to: 'Buy' });
    assistant.unmount();
  });

  it('highlight_element pulses for 2500 ms', async () => {
    const assistant = new BSquareAssistant({ pageActions: true });
    await run(assistant, 'highlight_element', { target: 'Buy' }); // the clock is now at 800
    expect(ring()).not.toBeNull();
    // The handler (and its 2500 ms pulse) runs when the cursor arrives, at 450 ms.
    await vi.advanceTimersByTimeAsync(450 + 2500 - 800 - 1);
    expect(ring()).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(ring()).toBeNull();
    assistant.unmount();
  });

  it('highlight_element still pulses with agentCursor: false, without a cursor glide', async () => {
    const assistant = new BSquareAssistant({ pageActions: true, agentCursor: false });
    const result = await (assistant as any).executeHostAction('highlight_element', { target: 'Buy' });
    expect(result).toEqual({ highlighted: 'Buy' });
    expect(ring()).not.toBeNull();
    expect(cursorState()).toBe('hidden');
    assistant.unmount();
  });

  it('pointAt(element | selector) on the instance', async () => {
    const assistant = new BSquareAssistant();
    const p = assistant.pointAt('#buy', { label: 'Look here' });
    expect(label()).toBe('Look here');
    await vi.advanceTimersByTimeAsync(800);
    await p;
    expect(ring()).not.toBeNull();
    // A selector that matches nothing (or is invalid) resolves quietly.
    await expect(assistant.pointAt('#missing')).resolves.toBeUndefined();
    await expect(assistant.pointAt('#bad[')).resolves.toBeUndefined();
    const el = document.getElementById('buy')!;
    const p2 = assistant.pointAt(el);
    await vi.advanceTimersByTimeAsync(800);
    await expect(p2).resolves.toBeUndefined();
    assistant.unmount();
  });

  it('emits the same lifecycle events for an action with a target', async () => {
    vi.useRealTimers();
    const assistant = new BSquareAssistant({ hostActions: [{ ...action('buy', vi.fn(() => 'ok')), target: '#buy' }] });
    await mount(assistant);
    const events = captureHostEvents();
    await (assistant as any).executeHostAction('buy', { n: 1 }, { source: 'agent' });
    expect(events.map((e) => e.type)).toEqual(['host-action-executing', 'host-action-completed']);
    expect(events[1].data).toEqual({ action: 'buy', params: { n: 1 }, result: 'ok' });
    await act(async () => {
      assistant.unmount();
    });
  });

  it('removes the overlay on unmount', async () => {
    vi.useRealTimers();
    const assistant = new BSquareAssistant();
    await mount(assistant);
    assistant.pointAt('#buy');
    expect(overlay()).not.toBeNull();
    await act(async () => {
      assistant.unmount();
    });
    expect(overlay()).toBeNull();
  });
});

describe('BSquareAssistant.pointAt after unmount', () => {
  it('does nothing', async () => {
    document.body.insertAdjacentHTML('beforeend', '<button id="buy">Buy</button>');
    const assistant = new BSquareAssistant();
    assistant.unmount();
    await expect(assistant.pointAt('#buy')).resolves.toBeUndefined();
    expect(document.getElementById('bsquare-cursor-root')).toBeNull();
  });
});

describe('BSquareAssistant.pointAt with agentCursor: false', () => {
  it('still points, because it was asked for explicitly', async () => {
    vi.useFakeTimers();
    document.body.insertAdjacentHTML('beforeend', '<button id="buy">Buy</button>');
    const assistant = new BSquareAssistant({ agentCursor: false });
    const p = assistant.pointAt('#buy');
    expect(document.getElementById('bsquare-cursor-root')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(800);
    await p;
    assistant.unmount();
    vi.useRealTimers();
  });
});

// --- fix round 1 ---------------------------------------------------------------

describe('R8: unmount during an action', () => {
  it('does not run the handler, and leaves no overlay or listeners behind', async () => {
    vi.useFakeTimers();
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const viewport = (spy: any) => spy.mock.calls.filter(([t]: any[]) => t === 'scroll' || t === 'resize');
    try {
      document.body.insertAdjacentHTML('beforeend', '<button id="buy">Buy</button>');
      // A custom action: its handler must not run.
      const handler = vi.fn(() => 'ran');
      const first = new BSquareAssistant({ hostActions: [{ ...action('buy', handler), target: '#buy' }] });
      const p1 = (first as any).executeHostAction('buy', {}).catch((e: Error) => e);
      await vi.advanceTimersByTimeAsync(100);
      first.unmount();
      expect(((await p1) as Error).message).toBe('Widget was unmounted');
      expect(handler).not.toHaveBeenCalled();

      // highlight_element (the reviewer's probe): its pulse must not recreate the overlay.
      const assistant = new BSquareAssistant({ pageActions: ['highlight_element'] });
      const p2 = (assistant as any).executeHostAction('highlight_element', { target: 'Buy' }).catch((e: Error) => e);
      await vi.advanceTimersByTimeAsync(100);
      assistant.unmount();
      expect(((await p2) as Error).message).toBe('Widget was unmounted');
      await vi.advanceTimersByTimeAsync(3000);
      expect(document.getElementById('bsquare-cursor-root')).toBeNull();
      // Late calls after unmount are no-ops.
      (assistant as any).pageActionDeps.highlight(document.getElementById('buy'));
      await assistant.pointAt('#buy');
      expect(document.getElementById('bsquare-cursor-root')).toBeNull();
      expect(viewport(addSpy).length).toBeGreaterThan(0);
      expect(viewport(removeSpy).length).toBe(viewport(addSpy).length);
    } finally {
      addSpy.mockRestore();
      removeSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});

describe('R10: a reused container is excluded from the page outline', () => {
  it('gets the widget root class, so its fallback content is not listed', async () => {
    const { buildOutline } = await import('./page/outline');
    document.body.innerHTML = '<div id="my-chat"><button>Fallback</button></div><button>Real</button>';
    const assistant = new BSquareAssistant({ containerId: 'my-chat', pageActions: true });
    await mount(assistant, 'my-chat');
    expect(document.getElementById('my-chat')!.classList.contains('bsquare-widget-container-root')).toBe(true);
    const labels = buildOutline().items.map((i) => i.label);
    expect(labels).toContain('Real');
    expect(labels).not.toContain('Fallback');
    await act(async () => {
      assistant.unmount();
    });
  });
});

describe('R5: an action that is not enabled', () => {
  it('fails at once, without scrolling, gliding or a ring', async () => {
    document.body.innerHTML = '<button id="del">Delete account</button>';
    const btn = document.getElementById('del')!;
    const scroll = vi.fn();
    (btn as any).scrollIntoView = scroll;
    (btn as any).getBoundingClientRect = () => ({ left: 10, top: 5000, width: 100, height: 30, right: 110, bottom: 5030, x: 10, y: 5000, toJSON() {} });
    const assistant = new BSquareAssistant({ pageActions: ['read_page'] });
    await expect((assistant as any).executeHostAction('click_element', { target: 'Delete account' })).rejects.toThrow(
      'click_element is not enabled on this page',
    );
    expect(scroll).not.toHaveBeenCalled();
    expect(document.getElementById('bsquare-cursor-root')).toBeNull();
    assistant.unmount();
  });
});
