// A2UI v0.9.x — surface state, message application and data binding.
// Spec: https://a2ui.org/specification/v0.9.1-a2ui/
//
// Pure functions only (no React) so the protocol logic is easy to test.

export const A2UI_VERSION = 'v0.9.1';
export const SUPPORTED_VERSIONS = ['v0.9', 'v0.9.1'];
export const BASIC_CATALOG_ID = 'https://a2ui.org/specification/v0_9_1/catalogs/basic/catalog.json';
/** Name of the AG-UI CUSTOM event that carries A2UI server messages (BSquare convention). */
export const A2UI_EVENT_NAME = 'a2ui';
/** Prefix of the user message the widget sends when a surface fires an action. */
export const A2UI_ACTION_PREFIX = 'A2UI action:';

export interface A2UIComponent {
  id: string;
  component: string;
  [prop: string]: any;
}

export interface SurfaceState {
  surfaceId: string;
  catalogId: string;
  sendDataModel?: boolean;
  components: Record<string, A2UIComponent>;
  dataModel: any;
}

export interface A2UIAction {
  name: string;
  surfaceId: string;
  sourceComponentId: string;
  timestamp: string;
  context: Record<string, any>;
}

export type A2UIServerMessage = {
  version: string;
  createSurface?: { surfaceId: string; catalogId: string; theme?: any; sendDataModel?: boolean };
  updateComponents?: { surfaceId: string; components: A2UIComponent[] };
  updateDataModel?: { surfaceId: string; path?: string; value?: any };
  deleteSurface?: { surfaceId: string };
};

export type SurfaceOp =
  | { op: 'create'; surface: SurfaceState }
  | { op: 'update'; surfaceId: string; update: (s: SurfaceState) => SurfaceState }
  | { op: 'delete'; surfaceId: string };

/** Normalise the CUSTOM event payload: a single message, an array, or `{ messages: [...] }`. */
export function extractMessages(value: any): A2UIServerMessage[] {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (Array.isArray(value.messages)) return value.messages;
  if (typeof value === 'object') return [value];
  return [];
}

/** Translate one server message into a surface operation (null when invalid/unsupported). */
export function toSurfaceOp(msg: A2UIServerMessage): SurfaceOp | null {
  if (!msg || typeof msg !== 'object') return null;
  if (!SUPPORTED_VERSIONS.includes(msg.version)) {
    console.warn('[a2ui] unsupported message version:', msg.version);
    return null;
  }
  if (msg.createSurface?.surfaceId) {
    const c = msg.createSurface;
    return {
      op: 'create',
      surface: { surfaceId: c.surfaceId, catalogId: c.catalogId, sendDataModel: !!c.sendDataModel, components: {}, dataModel: {} },
    };
  }
  if (msg.updateComponents?.surfaceId) {
    const { surfaceId, components } = msg.updateComponents;
    return {
      op: 'update',
      surfaceId,
      update: s => {
        const next = { ...s.components };
        for (const comp of components || []) {
          if (comp && typeof comp.id === 'string' && typeof comp.component === 'string') next[comp.id] = comp;
        }
        return { ...s, components: next };
      },
    };
  }
  if (msg.updateDataModel?.surfaceId) {
    const { surfaceId, path, value } = msg.updateDataModel;
    return { op: 'update', surfaceId, update: s => ({ ...s, dataModel: setAtPointer(s.dataModel, path || '/', value) }) };
  }
  if (msg.deleteSurface?.surfaceId) {
    return { op: 'delete', surfaceId: msg.deleteSurface.surfaceId };
  }
  return null;
}

// ---- JSON Pointer (RFC 6901) ---------------------------------------------

function tokens(pointer: string): string[] {
  if (!pointer || pointer === '/') return [];
  return pointer.replace(/^\//, '').split('/').map(t => t.replace(/~1/g, '/').replace(/~0/g, '~'));
}

export function getAtPointer(obj: any, pointer: string): any {
  let cur = obj;
  for (const t of tokens(pointer)) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[t];
  }
  return cur;
}

/** Immutable upsert. `value === undefined` removes the key (arrays keep their length). */
export function setAtPointer(obj: any, pointer: string, value: any): any {
  const ts = tokens(pointer);
  if (ts.length === 0) return value === undefined ? {} : value;
  const [head, ...rest] = ts;
  const base = obj != null && typeof obj === 'object' ? obj : {};
  const copy: any = Array.isArray(base) ? [...base] : { ...base };
  if (rest.length === 0) {
    if (value === undefined) {
      if (Array.isArray(copy)) copy[Number(head)] = undefined;
      else delete copy[head];
    } else {
      copy[head] = value;
    }
    return copy;
  }
  copy[head] = setAtPointer(base[head], '/' + rest.join('/'), value);
  return copy;
}

/** Resolve a (possibly relative) binding path against the current template scope. */
export function absolutePath(path: string, scope?: string): string {
  if (path.startsWith('/')) return path;
  const base = scope && scope !== '/' ? scope : '';
  return `${base}/${path}`;
}

// ---- Dynamic values ------------------------------------------------------

export function isBinding(v: any): v is { path: string } {
  return !!v && typeof v === 'object' && typeof v.path === 'string' && Object.keys(v).length === 1;
}

function stringify(v: any): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

/** `${/abs/path}` / `${relative}` interpolation; `\${` escapes a literal. */
export function formatString(template: string, dataModel: any, scope?: string): string {
  let out = '';
  let i = 0;
  while (i < template.length) {
    if (template[i] === '\\' && template.startsWith('${', i + 1)) {
      out += '${';
      i += 3;
      continue;
    }
    if (template.startsWith('${', i)) {
      const end = template.indexOf('}', i + 2);
      if (end === -1) {
        out += template.slice(i);
        break;
      }
      const expr = template.slice(i + 2, end).trim();
      out += stringify(getAtPointer(dataModel, absolutePath(expr, scope)));
      i = end + 1;
      continue;
    }
    out += template[i];
    i++;
  }
  return out;
}

/** Resolve a DynamicString/Number/Boolean: literal, `{path}` binding, or `{call}`. */
export function resolveDynamic(value: any, dataModel: any, scope?: string): any {
  if (isBinding(value)) return getAtPointer(dataModel, absolutePath(value.path, scope));
  if (value && typeof value === 'object' && typeof value.call === 'string') {
    if (value.call === 'formatString' && typeof value.args?.value === 'string') {
      return formatString(value.args.value, dataModel, scope);
    }
    console.warn('[a2ui] unsupported function call:', value.call);
    return undefined;
  }
  return value;
}

/** Resolve an action's `context` map at click time. */
export function resolveContext(context: Record<string, any> | undefined, dataModel: any, scope?: string): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(context || {})) out[k] = resolveDynamic(v, dataModel, scope);
  return out;
}

/** Only http(s), data:image and relative URLs may be loaded (spec + XSS hygiene). */
export function isSafeUrl(url: unknown, { allowData = true }: { allowData?: boolean } = {}): url is string {
  if (typeof url !== 'string' || !url) return false;
  const lower = url.trim().toLowerCase();
  if (lower.startsWith('http://') || lower.startsWith('https://')) return true;
  if (allowData && lower.startsWith('data:image/')) return true;
  return !/^[a-z][a-z0-9+.-]*:/.test(lower); // relative (no scheme)
}

/** The user-message text sent to the agent when a surface action fires. */
export function formatActionMessage(action: A2UIAction, dataModel?: any, performed?: { result: any }): string {
  const payload: any = { version: A2UI_VERSION, action };
  if (dataModel !== undefined) payload.dataModel = dataModel;
  // Already carried out on the page by the widget; the agent should not repeat it.
  if (performed) payload.performed = performed;
  return `${A2UI_ACTION_PREFIX} ${JSON.stringify(payload)}`;
}
