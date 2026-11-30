import { describe, it, expect } from 'vitest';
import {
  A2UI_ACTION_PREFIX,
  BASIC_CATALOG_ID,
  extractMessages,
  formatActionMessage,
  formatString,
  getAtPointer,
  isSafeUrl,
  resolveContext,
  resolveDynamic,
  setAtPointer,
  toSurfaceOp,
} from './surface';
import { applyA2UIMessages, Message } from '../hooks/useAGUI';

const V = 'v0.9.1';
let n = 0;
const id = () => `m${++n}`;

describe('JSON pointer', () => {
  it('gets nested values and handles escapes', () => {
    const d = { a: { 'b/c': [10, 20] }, 't~': 1 };
    expect(getAtPointer(d, '/a/b~1c/1')).toBe(20);
    expect(getAtPointer(d, '/t~0')).toBe(1);
    expect(getAtPointer(d, '/missing/x')).toBeUndefined();
    expect(getAtPointer(d, '/')).toBe(d);
  });

  it('sets immutably, creates intermediates, removes on undefined', () => {
    const d = { a: { b: 1 }, keep: true };
    const out = setAtPointer(d, '/a/c/d', 2);
    expect(out).toEqual({ a: { b: 1, c: { d: 2 } }, keep: true });
    expect(d).toEqual({ a: { b: 1 }, keep: true });
    expect(setAtPointer(out, '/a/b', undefined)).toEqual({ a: { c: { d: 2 } }, keep: true });
    expect(setAtPointer([1, 2, 3], '/1', undefined)).toHaveLength(3);
    expect(setAtPointer(d, '/', { x: 1 })).toEqual({ x: 1 });
  });
});

describe('dynamic values', () => {
  const data = { user: { name: 'Ada' }, items: [{ name: 'Tent', price: '$349' }] };

  it('resolves literals, absolute and relative bindings', () => {
    expect(resolveDynamic('hi', data)).toBe('hi');
    expect(resolveDynamic({ path: '/user/name' }, data)).toBe('Ada');
    expect(resolveDynamic({ path: 'name' }, data, '/items/0')).toBe('Tent');
  });

  it('interpolates formatString with escapes and relative paths', () => {
    expect(formatString('Hi ${/user/name}!', data)).toBe('Hi Ada!');
    expect(formatString('${name} · ${price}', data, '/items/0')).toBe('Tent · $349');
    expect(formatString('\\${literal}', data)).toBe('${literal}');
    expect(formatString('${/nope}|', data)).toBe('|');
    expect(resolveDynamic({ call: 'formatString', args: { value: '${/user/name}' } }, data)).toBe('Ada');
  });

  it('resolves action context at click time', () => {
    expect(resolveContext({ product: { path: 'name' }, qty: 1 }, data, '/items/0')).toEqual({ product: 'Tent', qty: 1 });
  });

  it('only allows safe URLs', () => {
    expect(isSafeUrl('https://x.test/a.png')).toBe(true);
    expect(isSafeUrl('/img/a.png')).toBe(true);
    expect(isSafeUrl('data:image/png;base64,AA')).toBe(true);
    expect(isSafeUrl('data:image/png;base64,AA', { allowData: false })).toBe(false);
    expect(isSafeUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeUrl(42)).toBe(false);
  });
});

describe('server messages', () => {
  it('normalises payload shapes', () => {
    const m = { version: V, deleteSurface: { surfaceId: 's' } };
    expect(extractMessages(m)).toEqual([m]);
    expect(extractMessages([m])).toEqual([m]);
    expect(extractMessages({ messages: [m] })).toEqual([m]);
    expect(extractMessages(null)).toEqual([]);
  });

  it('rejects unknown versions', () => {
    expect(toSurfaceOp({ version: 'v2', deleteSurface: { surfaceId: 's' } } as any)).toBeNull();
  });

  it('builds, updates and deletes a surface inside the chat', () => {
    let msgs: Message[] = [{ role: 'user', content: 'hi', message_id: 'u1' }];
    msgs = applyA2UIMessages(msgs, [
      { version: V, createSurface: { surfaceId: 's1', catalogId: BASIC_CATALOG_ID } },
      { version: V, updateComponents: { surfaceId: 's1', components: [{ id: 'root', component: 'Text', text: { path: '/t' } }] } },
      { version: V, updateDataModel: { surfaceId: 's1', value: { t: 'hello' } } },
      { version: V, updateDataModel: { surfaceId: 's1', path: '/t', value: 'bye' } },
    ], id);
    expect(msgs).toHaveLength(2);
    const surface = (msgs[1].uiBlock as any).surface;
    expect(surface.components.root.component).toBe('Text');
    expect(surface.dataModel).toEqual({ t: 'bye' });

    // duplicate createSurface is ignored
    msgs = applyA2UIMessages(msgs, { version: V, createSurface: { surfaceId: 's1', catalogId: BASIC_CATALOG_ID } }, id);
    expect(msgs).toHaveLength(2);

    msgs = applyA2UIMessages(msgs, { messages: [{ version: V, deleteSurface: { surfaceId: 's1' } }] }, id);
    expect(msgs).toEqual([{ role: 'user', content: 'hi', message_id: 'u1' }]);
  });
});

describe('action message', () => {
  it('is a prefixed JSON payload the backend can parse', () => {
    const action = { name: 'add_to_cart', surfaceId: 's1', sourceComponentId: 'b', timestamp: 't', context: { product: 'Tent' } };
    const text = formatActionMessage(action, { a: 1 });
    expect(text.startsWith(A2UI_ACTION_PREFIX)).toBe(true);
    expect(JSON.parse(text.slice(A2UI_ACTION_PREFIX.length))).toEqual({ version: V, action, dataModel: { a: 1 } });
  });
});
