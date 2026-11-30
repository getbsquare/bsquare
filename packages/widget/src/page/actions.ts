/**
 * Built-in page actions: read the page, highlight, scroll, fill and click.
 * Registered as ordinary host actions when `pageActions` is set.
 */
import type { HostAction } from '../inject-entry';
import {
  agentOptions,
  buildOutline,
  describeElement,
  inPrivateScope,
  isEditableHost,
  isPrivate,
  optionLabel,
  readText,
  resolveTarget,
} from './outline';

export const PAGE_ACTION_NAMES = [
  'read_page',
  'highlight_element',
  'scroll_to_element',
  'fill_field',
  'click_element',
] as const;
export type PageActionName = (typeof PAGE_ACTION_NAMES)[number];
export const DEFAULT_PAGE_ACTIONS: PageActionName[] = ['read_page', 'highlight_element', 'scroll_to_element'];
export type PageActionsConfig = boolean | PageActionName[] | { actions?: PageActionName[]; root?: string };
export interface PageActionDeps {
  /** Supplied by the agent cursor; read at call time, so it can be replaced later. */
  highlight?: (el: Element) => void;
}

function resolveConfig(config: PageActionsConfig | undefined): { enabled: Set<PageActionName>; rootSelector?: string } | null {
  if (!config) return null;
  let names: PageActionName[] = DEFAULT_PAGE_ACTIONS;
  let rootSelector: string | undefined;
  if (Array.isArray(config)) names = config;
  else if (typeof config === 'object') {
    if (config.actions) names = config.actions;
    rootSelector = config.root;
  }
  const unknown = names.filter((n) => !(PAGE_ACTION_NAMES as readonly string[]).includes(n));
  if (unknown.length) {
    throw new Error(
      `Unknown page action ${unknown.map((n) => `"${n}"`).join(', ')}. Valid names: ${PAGE_ACTION_NAMES.join(', ')}`,
    );
  }
  return { enabled: new Set(names), rootSelector };
}

function scrollIntoViewSafe(el: Element): void {
  if (typeof (el as any).scrollIntoView === 'function') {
    try {
      el.scrollIntoView({ block: 'center' });
    } catch {
      /* not worth failing the action over */
    }
  }
}

function valueDescriptor(el: Element): PropertyDescriptor | undefined {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  return Object.getOwnPropertyDescriptor(proto, 'value');
}

/** Set through the native setter, so React/Vue wrappers on the element don't swallow it. */
function nativeSet(el: Element, value: string): void {
  const setter = valueDescriptor(el)?.set;
  if (setter) setter.call(el, value);
  else (el as HTMLInputElement).value = value;
}

/** Read through the native getter: what the control really holds. */
function nativeGet(el: Element): string {
  const getter = valueDescriptor(el)?.get;
  return String(getter ? getter.call(el) : (el as HTMLInputElement).value ?? '');
}

/** Disabled directly, by a <fieldset disabled>, or by aria-disabled. */
function isDisabled(el: Element): boolean {
  if (el.getAttribute('aria-disabled') === 'true') return true;
  try {
    if (el.matches(':disabled')) return true;
  } catch {
    /* very old engines */
  }
  return !!(el as HTMLButtonElement).disabled;
}

function optionUsable(o: HTMLOptionElement): boolean {
  if (o.disabled) return false;
  const group = o.parentElement;
  return !(group instanceof HTMLOptGroupElement && group.disabled);
}

const NOT_FILLABLE_INPUTS = new Set(['submit', 'button', 'reset', 'image']);

function formatHint(el: Element, type: string): string {
  switch (type) {
    case 'date':
      return ' Use YYYY-MM-DD.';
    case 'time':
      return ' Use HH:MM (24-hour).';
    case 'datetime-local':
      return ' Use YYYY-MM-DDTHH:MM.';
    case 'number':
      return ' Use a number.';
    case 'range':
      return ` Use a number from ${el.getAttribute('min') || '0'} to ${el.getAttribute('max') || '100'}.`;
    case 'color':
      return ' Use a hex colour like #3366ff.';
    default:
      return '';
  }
}

function sameInstant(a: string, b: string): boolean {
  const ta = Date.parse(a);
  return !Number.isNaN(ta) && ta === Date.parse(b);
}

/** Whether the control kept the value, allowing for the browser's own normalisation. */
function accepted(el: Element, type: string, wanted: string, actual: string): boolean {
  const base = (s: string) => s.replace(/\r\n?/g, '\n').trim();
  let w = base(wanted);
  const a = base(actual);
  if (el.tagName === 'INPUT') w = w.replace(/\n/g, ''); // single-line inputs drop line breaks
  if (w === a) return true;
  if (a === '') return false;
  switch (type) {
    case 'number':
    case 'range':
      return w !== '' && Number(a) === Number(w);
    case 'color':
      return a.toLowerCase() === w.toLowerCase();
    case 'email':
      return a.replace(/\s+/g, '') === w.replace(/\s+/g, '');
    case 'datetime-local':
      return sameInstant(w.replace(' ', 'T'), a);
    case 'time':
      return sameInstant(`1970-01-01T${w}`, `1970-01-01T${a}`);
    default:
      return false;
  }
}

function rejected(label: string, value: unknown, hint = ''): Error {
  return new Error(`The field "${label}" did not accept "${String(value)}".${hint}`);
}

function fireInputAndChange(el: Element): void {
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function parseBool(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  const v = String(value ?? '').trim().toLowerCase();
  if (v === 'true' || v === 'on') return true;
  if (v === 'false' || v === 'off') return false;
  return null;
}

const targetParam = (what: string) => ({
  type: 'string',
  description: `${what}: a ref from read_page (like "e12") or the element's visible label.`,
  required: true,
});

export function createPageActions(config: PageActionsConfig, deps: PageActionDeps = {}): HostAction[] {
  const resolved = resolveConfig(config);
  if (!resolved) return [];
  const { enabled, rootSelector } = resolved;

  const getRoot = (): Element | undefined => {
    if (!rootSelector) return undefined;
    let found: Element | null = null;
    try {
      found = document.querySelector(rootSelector);
    } catch {
      /* invalid selector: treated as not found */
    }
    if (!found) throw new Error(`Page root "${rootSelector}" not found`);
    return found;
  };

  const needTarget = (params: any): string => {
    const t = params?.target;
    if (typeof t !== 'string' || !t.trim()) throw new Error('target is required');
    return t;
  };

  const resolveOrThrow = (params: any, root: Element | undefined): Element => {
    const found = resolveTarget(needTarget(params), { root });
    if ('error' in found) throw new Error(found.error);
    return found.element;
  };

  // The cursor hook: never throws, null when nothing resolves.
  const hook = (params: any): Element | null => {
    try {
      const t = params?.target;
      if (typeof t !== 'string' || !t.trim()) return null;
      const found = resolveTarget(t, { root: getRoot() });
      return 'element' in found ? found.element : null;
    } catch {
      return null;
    }
  };

  const guarded = (name: PageActionName, fn: (params: any) => any) => async (params: any) => {
    if (!enabled.has(name)) throw new Error(`${name} is not enabled on this page`);
    return fn(params);
  };

  const defs: Record<PageActionName, Omit<HostAction, 'name' | 'handler' | 'target'> & { run: (params: any) => any }> = {
    read_page: {
      description:
        'Read the current page. Without a target, returns an outline of its headings, links, buttons and fields, each with a short ref. With a target, returns that element\'s text.',
      parameters: {
        target: {
          type: 'string',
          description: 'Optional. A ref from the outline or an element label, to read just that element.',
        },
      },
      run: (params) => {
        const root = getRoot();
        const hasTarget = typeof params?.target === 'string' && params.target.trim();
        if (hasTarget) {
          const el = resolveOrThrow(params, root);
          const text = inPrivateScope(el) ? '(private)' : readText(el, 2000, root);
          return { target: describeElement(el, root), text };
        }
        const outline = buildOutline({ root });
        return {
          url: location.href,
          title: document.title,
          outline: outline.text,
          truncated: outline.truncated,
        };
      },
    },
    highlight_element: {
      description: 'Scroll an element into view and draw attention to it on the page.',
      parameters: { target: targetParam('The element to highlight') },
      run: (params) => {
        const root = getRoot();
        const el = resolveOrThrow(params, root);
        scrollIntoViewSafe(el);
        deps.highlight?.(el);
        return { highlighted: describeElement(el, root) };
      },
    },
    scroll_to_element: {
      description: 'Scroll an element into view.',
      parameters: { target: targetParam('The element to scroll to') },
      run: (params) => {
        const root = getRoot();
        const el = resolveOrThrow(params, root);
        scrollIntoViewSafe(el);
        return { scrolled_to: describeElement(el, root) };
      },
    },
    fill_field: {
      description: 'Type a value into a form field, or set a checkbox, radio button or dropdown. Passwords cannot be filled.',
      parameters: {
        target: targetParam('The field to fill'),
        value: {
          type: 'string',
          description: 'The value to set. For checkboxes use "true" or "false"; for dropdowns, an option value or label.',
          required: true,
        },
      },
      run: (params) => {
        const root = getRoot();
        const el = resolveOrThrow(params, root);
        const label = describeElement(el, root);
        const value = params?.value;
        if (value === undefined || value === null) throw new Error('value is required');
        const editable = isEditableHost(el);
        const tag = el.tagName;
        const isControl = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
        if (!editable && !isControl) throw new Error(`"${label}" is not a field and can't be filled`);
        // A private field's value never goes back to the model, not even the one just set.
        const priv = isPrivate(el);
        const report = (v: string) => (priv ? '(private)' : v);

        if (editable) {
          if (isDisabled(el)) throw new Error(`"${label}" is disabled`);
          el.textContent = String(value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          const now = el.textContent ?? '';
          if (!accepted(el, 'contenteditable', String(value), now)) throw rejected(label, value);
          return { filled: label, value: report(now) };
        }

        const control = el as HTMLInputElement;
        const type = tag === 'INPUT' ? (el.getAttribute('type') || 'text').toLowerCase() : tag.toLowerCase();
        if (type === 'password') throw new Error("Password fields can't be filled by the agent");
        if (type === 'file') throw new Error(`"${label}" is a file field and can't be filled by the agent`);
        if (type === 'hidden') throw new Error(`"${label}" is a hidden field and can't be filled`);
        if (NOT_FILLABLE_INPUTS.has(type)) throw new Error(`"${label}" is not a field and can't be filled`);
        if (isDisabled(el)) throw new Error(`"${label}" is disabled`);
        if (tag !== 'SELECT' && control.readOnly) throw new Error(`"${label}" is read-only`);

        if (type === 'checkbox' || type === 'radio') {
          const want = parseBool(value);
          if (want === null) throw new Error(`Use true or false to set "${label}"`);
          if (control.checked !== want) {
            if (want || type === 'checkbox') {
              control.click(); // toggles and fires input/change natively, which frameworks listen for
            } else {
              control.checked = false;
              fireInputAndChange(el);
            }
          }
          if (control.checked !== want) throw rejected(label, value);
          return { filled: label, value: report(String(control.checked)) };
        }

        if (tag === 'SELECT') {
          const sel = el as unknown as HTMLSelectElement;
          // Whitespace collapsed on both sides, exactly as the outline shows labels.
          const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
          const wanted = norm(String(value));
          const options = agentOptions(sel).filter(optionUsable);
          const match =
            options.find((o) => norm(o.value) === wanted) || options.find((o) => norm(optionLabel(o)) === wanted);
          if (!match) {
            if (priv) throw new Error(`No such option in "${label}".`);
            throw new Error(`No option "${value}" in "${label}". Options: ${options.map(optionLabel).join(', ')}`);
          }
          // Select the matched option itself: setting .value would pick the first option with that
          // value, which may be one the agent can't see or choose.
          const selectedSetter = Object.getOwnPropertyDescriptor(HTMLOptionElement.prototype, 'selected')?.set;
          if (selectedSetter) selectedSetter.call(match, true);
          else match.selected = true;
          fireInputAndChange(el);
          // Reported through the outline's rules: only an option the agent may see is named,
          // by its visible label, never its value attribute.
          const chosen = sel.selectedOptions[0];
          if (chosen !== match) throw rejected(label, value);
          return { filled: label, value: report(optionLabel(chosen)) };
        }

        nativeSet(el, String(value));
        fireInputAndChange(el);
        const now = nativeGet(el);
        if (!accepted(el, type, String(value), now)) throw rejected(label, value, formatHint(el, type));
        return { filled: label, value: report(now) };
      },
    },
    click_element: {
      description: 'Click a button, link or other clickable element on the page.',
      parameters: { target: targetParam('The element to click') },
      run: (params) => {
        const root = getRoot();
        const el = resolveOrThrow(params, root);
        const label = describeElement(el, root);
        if (isDisabled(el)) throw new Error(`"${label}" is disabled`);
        if (typeof (el as HTMLElement).click === 'function') (el as HTMLElement).click();
        else el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        return { clicked: label };
      },
    },
  };

  return PAGE_ACTION_NAMES.map((name) => {
    const { run, ...meta } = defs[name];
    const action: HostAction = { name, ...meta, handler: guarded(name, run) };
    // Only enabled actions point the cursor at their element; the others fail at once.
    if (enabled.has(name)) action.target = hook;
    return action;
  });
}
