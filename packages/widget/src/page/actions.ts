/**
 * Built-in page actions: read the page, highlight, scroll, fill and click.
 * Registered as ordinary host actions when `pageActions` is set.
 */
import type { HostAction } from '../inject-entry';
import { buildOutline, describeElement, readText, resolveTarget } from './outline';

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

function nativeSet(el: Element, value: string): void {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value);
  else (el as HTMLInputElement).value = value;
}

function fireInputAndChange(el: Element): void {
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

function parseBool(value: unknown): boolean | null {
  if (value === true || value === 'true' || value === 'on') return true;
  if (value === false || value === 'false' || value === 'off') return false;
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

  const resolveOrThrow = (params: any): Element => {
    const found = resolveTarget(needTarget(params), { root: getRoot() });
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

  const defs: Record<PageActionName, Omit<HostAction, 'name' | 'handler'> & { run: (params: any) => any }> = {
    read_page: {
      description:
        'Read the current page. Without a target, returns an outline of its headings, links, buttons and fields, each with a short ref. With a target, returns that element\'s text.',
      parameters: {
        target: {
          type: 'string',
          description: 'Optional. A ref from the outline or an element label, to read just that element.',
        },
      },
      target: hook,
      run: (params) => {
        const hasTarget = typeof params?.target === 'string' && params.target.trim();
        if (hasTarget) {
          const el = resolveOrThrow(params);
          return { target: describeElement(el), text: readText(el) };
        }
        const root = getRoot();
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
      target: hook,
      run: (params) => {
        const el = resolveOrThrow(params);
        scrollIntoViewSafe(el);
        deps.highlight?.(el);
        return { highlighted: describeElement(el) };
      },
    },
    scroll_to_element: {
      description: 'Scroll an element into view.',
      parameters: { target: targetParam('The element to scroll to') },
      target: hook,
      run: (params) => {
        const el = resolveOrThrow(params);
        scrollIntoViewSafe(el);
        return { scrolled_to: describeElement(el) };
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
      target: hook,
      run: (params) => {
        const el = resolveOrThrow(params);
        const label = describeElement(el);
        const value = params?.value;
        if (value === undefined || value === null) throw new Error('value is required');
        const editable = el.getAttribute('contenteditable');
        const isEditable = editable !== null && editable !== 'false';
        const tag = el.tagName;
        if (!isEditable && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          throw new Error(`"${label}" is not a field and can't be filled`);
        }
        if (isEditable && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          el.textContent = String(value);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          return { filled: label, value: String(value) };
        }
        const control = el as HTMLInputElement;
        const type = tag === 'INPUT' ? (el.getAttribute('type') || 'text').toLowerCase() : tag.toLowerCase();
        if (type === 'password') throw new Error("Password fields can't be filled by the agent");
        if (type === 'file') throw new Error(`"${label}" is a file field and can't be filled by the agent`);
        if (type === 'hidden') throw new Error(`"${label}" is a hidden field and can't be filled`);
        if (control.disabled) throw new Error(`"${label}" is disabled`);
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
          return { filled: label, value: String(value) };
        }

        if (tag === 'SELECT') {
          const sel = el as unknown as HTMLSelectElement;
          const wanted = String(value).trim().toLowerCase();
          const options = Array.from(sel.options);
          const match =
            options.find((o) => o.value.toLowerCase() === wanted) ||
            options.find((o) => (o.label || o.textContent || '').trim().toLowerCase() === wanted);
          if (!match) {
            const list = options.map((o) => (o.label || o.textContent || '').trim()).join(', ');
            throw new Error(`No option "${value}" in "${label}". Options: ${list}`);
          }
          nativeSet(el, match.value);
          fireInputAndChange(el);
          return { filled: label, value: match.value };
        }

        nativeSet(el, String(value));
        fireInputAndChange(el);
        return { filled: label, value: String(value) };
      },
    },
    click_element: {
      description: 'Click a button, link or other clickable element on the page.',
      parameters: { target: targetParam('The element to click') },
      target: hook,
      run: (params) => {
        const el = resolveOrThrow(params);
        const label = describeElement(el);
        if ((el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true') {
          throw new Error(`"${label}" is disabled`);
        }
        if (typeof (el as HTMLElement).click === 'function') (el as HTMLElement).click();
        else el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        return { clicked: label };
      },
    },
  };

  return PAGE_ACTION_NAMES.map((name) => {
    const { run, ...meta } = defs[name];
    return { name, ...meta, handler: guarded(name, run) };
  });
}
