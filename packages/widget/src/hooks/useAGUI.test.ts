import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useAGUI, RUN_ERROR_TEXT } from './useAGUI';

// --- helpers ---------------------------------------------------------------

/** Build a fake streaming Response that emits the given AG-UI events as SSE. */
function sseResponse(events: unknown[]) {
  const text = events.map((e) => `data: ${JSON.stringify(e)}`).join('\n') + '\n';
  const bytes = new TextEncoder().encode(text);
  let sent = false;
  return {
    ok: true,
    status: 200,
    body: {
      getReader() {
        return {
          read: async () =>
            sent ? { done: true, value: undefined } : ((sent = true), { done: false, value: bytes }),
        };
      },
    },
  };
}

let hostResultPosts: any[];

/** Mock global.fetch: /agent returns the SSE stream, /host-action-result is recorded. */
function installFetch(agentEvents: unknown[]) {
  const fetchMock = vi.fn(async (url: string, init?: any) => {
    if (typeof url === 'string' && url.endsWith('/host-action-result')) {
      hostResultPosts.push(JSON.parse(init.body));
      return { ok: true, status: 200, json: async () => ({}) };
    }
    return sseResponse(agentEvents); // /agent
  });
  (globalThis as any).fetch = fetchMock;
  return fetchMock;
}

const HOST_ACTIONS = [{ name: 'show_notification' }];

beforeEach(() => {
  hostResultPosts = [];
  localStorage.clear();
});

// --- regression guards: the TOOL_CALL_END path we keep --------------------

describe('useAGUI host actions', () => {
  it('executes a registered host action exactly once on TOOL_CALL_END with the streamed args', async () => {
    const onExecute = vi.fn().mockResolvedValue({ success: true });
    installFetch([
      { type: 'RUN_STARTED' },
      { type: 'TOOL_CALL_START', toolCallId: 'call_1', toolCallName: 'show_notification' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'call_1', delta: '{"message":"hi","level":"info"}' },
      { type: 'TOOL_CALL_END', toolCallId: 'call_1' },
      { type: 'RUN_FINISHED' },
    ]);

    const { result } = renderHook(() =>
      useAGUI('http://x', undefined, undefined, HOST_ACTIONS, onExecute),
    );
    await act(async () => {
      await result.current.sendMessage('go');
    });

    expect(onExecute).toHaveBeenCalledTimes(1);
    expect(onExecute).toHaveBeenCalledWith('show_notification', { message: 'hi', level: 'info' }, { source: 'agent' });
  });

  it('posts the host action result back to /host-action-result', async () => {
    const onExecute = vi.fn().mockResolvedValue({ success: true });
    installFetch([
      { type: 'TOOL_CALL_START', toolCallId: 'call_1', toolCallName: 'show_notification' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'call_1', delta: '{"message":"hi"}' },
      { type: 'TOOL_CALL_END', toolCallId: 'call_1' },
    ]);

    const { result } = renderHook(() =>
      useAGUI('http://x', undefined, undefined, HOST_ACTIONS, onExecute),
    );
    await act(async () => {
      await result.current.sendMessage('go');
    });

    expect(hostResultPosts).toHaveLength(1);
    expect(hostResultPosts[0]).toMatchObject({
      toolCallId: 'call_1',
      toolName: 'show_notification',
      success: true,
    });
  });

  // --- driver: coordination flows through TOOL_CALL_END only --------------
  // pydantic_ai's to_ag_ui never surfaces `pending_host_action` as a
  // STATE_SNAPSHOT, so the state-based reader is dead. Lock that in: a
  // STATE_SNAPSHOT must not trigger a host action.
  it('does not execute a host action from a STATE_SNAPSHOT pending_host_action', async () => {
    const onExecute = vi.fn().mockResolvedValue({ success: true });
    installFetch([
      { type: 'RUN_STARTED' },
      {
        type: 'STATE_SNAPSHOT',
        snapshot: {
          pending_host_action: {
            action: 'show_notification',
            params: { message: 'hi' },
            tool_call_id: 'call_1',
          },
        },
      },
      { type: 'RUN_FINISHED' },
    ]);

    const { result } = renderHook(() =>
      useAGUI('http://x', undefined, undefined, HOST_ACTIONS, onExecute),
    );
    await act(async () => {
      await result.current.sendMessage('go');
    });

    expect(onExecute).not.toHaveBeenCalled();
  });

  it('unwraps a { args: [...] } argument shape before invoking the handler', async () => {
    const onExecute = vi.fn().mockResolvedValue({ success: true });
    installFetch([
      { type: 'TOOL_CALL_START', toolCallId: 'call_1', toolCallName: 'show_notification' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'call_1', delta: '{"args":[{"message":"hi"}]}' },
      { type: 'TOOL_CALL_END', toolCallId: 'call_1' },
    ]);
    const { result } = renderHook(() =>
      useAGUI('http://x', undefined, undefined, HOST_ACTIONS, onExecute),
    );
    await act(async () => {
      await result.current.sendMessage('go');
    });
    expect(onExecute).toHaveBeenCalledWith('show_notification', { message: 'hi' }, { source: 'agent' });
  });

  it('records a tool error message when a host action handler throws', async () => {
    const onExecute = vi.fn().mockRejectedValue(new Error('boom'));
    installFetch([
      { type: 'TOOL_CALL_START', toolCallId: 'call_1', toolCallName: 'show_notification' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'call_1', delta: '{"message":"hi"}' },
      { type: 'TOOL_CALL_END', toolCallId: 'call_1' },
    ]);
    const { result } = renderHook(() =>
      useAGUI('http://x', undefined, undefined, HOST_ACTIONS, onExecute),
    );
    await act(async () => {
      await result.current.sendMessage('go');
    });
    const err = result.current.messages.find((m) => m.role === 'tool' && m.content.startsWith('Failed:'));
    expect(err?.content).toContain('boom');
  });

  it('reports a throwing handler to the backend so the tool fails fast', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const onExecute = vi.fn().mockRejectedValue(new Error('No such product: Tent'));
    installFetch([
      { type: 'TOOL_CALL_START', toolCallId: 'call_1', toolCallName: 'show_notification' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'call_1', delta: '{"message":"hi"}' },
      { type: 'TOOL_CALL_END', toolCallId: 'call_1' },
      { type: 'RUN_FINISHED' },
    ]);
    const { result } = renderHook(() => useAGUI('http://x', undefined, undefined, HOST_ACTIONS, onExecute));
    await act(async () => {
      await result.current.sendMessage('go');
    });
    expect(hostResultPosts).toEqual([
      { toolCallId: 'call_1', toolName: 'show_notification', result: null, success: false, error: 'No such product: Tent' },
    ]);
    err.mockRestore();
  });
});

describe('useAGUI message rendering', () => {
  it('accumulates streamed text into a single assistant message', async () => {
    installFetch([
      { type: 'TEXT_MESSAGE_CONTENT', delta: 'Hello ' },
      { type: 'TEXT_MESSAGE_CONTENT', delta: 'world' },
    ]);
    const { result } = renderHook(() => useAGUI('http://x'));
    await act(async () => {
      await result.current.sendMessage('hi');
    });
    const assistant = result.current.messages.find((m) => m.role === 'assistant');
    expect(assistant?.content).toBe('Hello world');
  });

  it('adds a tool message for a non-host backend tool result', async () => {
    installFetch([
      { type: 'TOOL_CALL_START', toolCallId: 't1', toolCallName: 'get_server_time' },
      { type: 'TOOL_CALL_RESULT', toolCallId: 't1', content: '12:00 UTC' },
    ]);
    const { result } = renderHook(() =>
      useAGUI('http://x', undefined, undefined, HOST_ACTIONS, vi.fn()),
    );
    await act(async () => {
      await result.current.sendMessage('time?');
    });
    const tool = result.current.messages.find((m) => m.role === 'tool');
    expect(tool?.content).toBe('12:00 UTC');
    expect(tool?.toolName).toBe('get_server_time');
  });

  it('renders a chart UI block when a host action returns a chart spec', async () => {
    const onExecute = vi.fn().mockResolvedValue({ type: 'bar', data: [{ x: 'Q1', y: 10 }] });
    installFetch([
      { type: 'TOOL_CALL_START', toolCallId: 'c1', toolCallName: 'render_chart' },
      { type: 'TOOL_CALL_ARGS', toolCallId: 'c1', delta: '{}' },
      { type: 'TOOL_CALL_END', toolCallId: 'c1' },
    ]);
    const { result } = renderHook(() =>
      useAGUI('http://x', undefined, undefined, [{ name: 'render_chart' }], onExecute),
    );
    await act(async () => {
      await result.current.sendMessage('chart it');
    });
    const chartMsg: any = result.current.messages.find((m) => (m as any).uiBlock);
    expect(chartMsg?.uiBlock?.type).toBe('chart');
    expect(chartMsg?.uiBlock?.spec?.type).toBe('bar');
  });

  it('clears messages on clearSession and exposes session info', async () => {
    installFetch([{ type: 'TEXT_MESSAGE_CONTENT', delta: 'hey' }]);
    const { result } = renderHook(() => useAGUI('http://x'));
    await act(async () => {
      await result.current.sendMessage('hi');
    });
    expect(result.current.messages.length).toBeGreaterThan(0);

    act(() => {
      result.current.clearSession();
    });
    expect(result.current.messages).toHaveLength(0);
    expect(result.current.getSessionInfo().sessionId).toBeTruthy();
  });
});

// --- A2UI surfaces ---------------------------------------------------------

describe('useAGUI A2UI', () => {
  const V = 'v0.9.1';
  const surfaceEvent = {
    type: 'CUSTOM',
    name: 'a2ui',
    value: [
      { version: V, createSurface: { surfaceId: 'p1', catalogId: 'basic', sendDataModel: true } },
      { version: V, updateComponents: { surfaceId: 'p1', components: [{ id: 'root', component: 'Text', text: { path: '/t' } }] } },
      { version: V, updateDataModel: { surfaceId: 'p1', value: { t: 'hello' } } },
    ],
  };

  it('turns a CUSTOM a2ui event into a surface message and keeps it out of the agent history', async () => {
    const fetchMock = installFetch([{ type: 'RUN_STARTED' }, surfaceEvent, { type: 'RUN_FINISHED' }]);
    const { result } = renderHook(() => useAGUI('http://x'));
    await act(async () => {
      await result.current.sendMessage('show me');
    });

    const surfaceMsg = result.current.messages.find((m: any) => m.uiBlock?.type === 'a2ui') as any;
    expect(surfaceMsg.uiBlock.surface).toMatchObject({ surfaceId: 'p1', dataModel: { t: 'hello' } });

    await act(async () => {
      await result.current.sendA2UIAction(
        { name: 'add_to_cart', surfaceId: 'p1', sourceComponentId: 'b', timestamp: 't', context: { product: 'Tent' } },
        'Add to cart',
      );
    });

    const body = JSON.parse(fetchMock.mock.calls[1][1].body);
    const sent = body.messages.map((m: any) => m.content);
    expect(sent).not.toContain('');
    const last = body.messages[body.messages.length - 1];
    expect(last.role).toBe('user');
    const payload = JSON.parse(last.content.replace(/^A2UI action:/, ''));
    expect(payload.action.context).toEqual({ product: 'Tent' });
    expect(payload.dataModel).toEqual({ t: 'hello' }); // sendDataModel: true

    const shown = result.current.messages.find((m: any) => m.display === 'Add to cart');
    expect(shown).toBeTruthy();
  });
});

// --- run failures ------------------------------------------------------------

describe('useAGUI run failures', () => {
  const errors = (msgs: any[]) => msgs.filter((m) => m.error);

  it('shows a generic error message on RUN_ERROR and keeps it out of the agent history', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchMock = installFetch([{ type: 'RUN_STARTED' }, { type: 'RUN_ERROR', message: 'status_code: 410, secret internals' }]);
    const { result } = renderHook(() => useAGUI('http://x'));
    await act(async () => {
      await result.current.sendMessage('hi');
    });
    const shown = errors(result.current.messages);
    expect(shown).toHaveLength(1);
    expect(shown[0].content).toBe(RUN_ERROR_TEXT);
    expect(shown[0].content).not.toContain('410');
    expect(result.current.isLoading).toBe(false);

    await act(async () => {
      await result.current.sendMessage('again');
    });
    const sent = JSON.parse(fetchMock.mock.calls[1][1].body).messages.map((m: any) => m.content);
    expect(sent).not.toContain(RUN_ERROR_TEXT);
    err.mockRestore();
  });

  it('reports a stream that closes without RUN_FINISHED', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    installFetch([{ type: 'RUN_STARTED' }, { type: 'TEXT_MESSAGE_CONTENT', delta: 'partial' }]);
    const { result } = renderHook(() => useAGUI('http://x'));
    await act(async () => {
      await result.current.sendMessage('hi');
    });
    expect(errors(result.current.messages)).toHaveLength(1);
    expect(result.current.isLoading).toBe(false);
    err.mockRestore();
  });

  it('reports a network failure', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    (globalThis as any).fetch = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const { result } = renderHook(() => useAGUI('http://x'));
    await act(async () => {
      await result.current.sendMessage('hi');
    });
    expect(errors(result.current.messages)).toHaveLength(1);
    err.mockRestore();
  });

  it('adds no error message to a normal run', async () => {
    installFetch([{ type: 'RUN_STARTED' }, { type: 'TEXT_MESSAGE_CONTENT', delta: 'ok' }, { type: 'RUN_FINISHED' }]);
    const { result } = renderHook(() => useAGUI('http://x'));
    await act(async () => {
      await result.current.sendMessage('hi');
    });
    expect(errors(result.current.messages)).toHaveLength(0);
  });
});

// --- A2UI actions that match a host action ----------------------------------

describe('useAGUI direct UI actions', () => {
  const ACTIONS = [{ name: 'add_to_cart' }];
  const click = { name: 'add_to_cart', surfaceId: 'p1', sourceComponentId: 'b', timestamp: 't', context: { product: 'Tent', quantity: 1 } };

  it('runs a matching host action on the page without calling the agent', async () => {
    const onExecute = vi.fn().mockResolvedValue({ success: true, cart_count: 1 });
    const fetchMock = installFetch([{ type: 'RUN_FINISHED' }]);
    const { result } = renderHook(() => useAGUI('http://x', undefined, undefined, ACTIONS, onExecute));

    await act(async () => {
      await result.current.sendA2UIAction(click, 'Add to cart · Tent');
    });

    expect(onExecute).toHaveBeenCalledWith('add_to_cart', { product: 'Tent', quantity: 1 }, { source: 'user' });
    expect(fetchMock).not.toHaveBeenCalled();
    const [userMsg, card] = result.current.messages as any[];
    expect(userMsg).toMatchObject({ role: 'user', display: 'Add to cart · Tent' });
    expect(JSON.parse(userMsg.content.replace(/^A2UI action:/, '')).performed).toEqual({ result: { success: true, cart_count: 1 } });
    expect(card).toMatchObject({ role: 'tool', toolName: 'add_to_cart', localOnly: true });

    // The agent learns about the click with the next turn; the local card is not sent.
    await act(async () => {
      await result.current.sendMessage('thanks');
    });
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body).messages;
    expect(sent.map((m: any) => m.role)).toEqual(['user', 'user']);
    expect(sent[0].content).toContain('"performed"');
  });

  it('falls back to the agent when the host action throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const onExecute = vi.fn().mockRejectedValue(new Error('No such product'));
    const fetchMock = installFetch([{ type: 'RUN_FINISHED' }]);
    const { result } = renderHook(() => useAGUI('http://x', undefined, undefined, ACTIONS, onExecute));
    await act(async () => {
      await result.current.sendA2UIAction(click, 'Add to cart · Tent');
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const last = JSON.parse(fetchMock.mock.calls[0][1].body).messages.at(-1).content;
    expect(last).toContain('"add_to_cart"');
    expect(last).not.toContain('"performed"');
    warn.mockRestore();
  });

  it("sends matching actions to the agent when uiActions is 'agent'", async () => {
    const onExecute = vi.fn();
    const fetchMock = installFetch([{ type: 'RUN_FINISHED' }]);
    const { result } = renderHook(() => useAGUI('http://x', undefined, undefined, ACTIONS, onExecute, { uiActions: 'agent' }));
    await act(async () => {
      await result.current.sendA2UIAction(click, 'Add to cart · Tent');
    });
    expect(onExecute).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('sends actions with no matching host action to the agent', async () => {
    const onExecute = vi.fn();
    const fetchMock = installFetch([{ type: 'RUN_FINISHED' }]);
    const { result } = renderHook(() => useAGUI('http://x', undefined, undefined, ACTIONS, onExecute));
    await act(async () => {
      await result.current.sendA2UIAction({ ...click, name: 'compare_products' }, 'Compare');
    });
    expect(onExecute).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
