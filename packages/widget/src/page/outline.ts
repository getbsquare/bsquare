/**
 * Reads the host page into a small, stable outline the agent can work from.
 * Pure DOM: no layout is used, and nothing is written to the page.
 *
 * Everything the agent sees (the outline, labels, and text read with read_page) goes
 * through one predicate, `skipped`, so the rules for ignored, hidden and private
 * content can't drift apart.
 *
 * Private scope: an element is in a private scope when it, or any ancestor, has
 * `data-bsquare-private`. For anything in a private scope the model may learn only that an
 * interactive control (link, button, field) exists and the control's name. Nothing else:
 * no values, no option lists, no text. A non-control is listed only by its non-empty
 * `data-bsquare` name.
 */

export interface OutlineItem {
  ref: string;
  kind: 'heading' | 'link' | 'button' | 'field' | 'region';
  label: string;
  /** Heading level, or the input type for fields. */
  detail?: string;
  /** Current value of a field, already formatted (e.g. `value="a@b.c"`, `checked`, `(private)`). */
  value?: string;
}
export interface OutlineOptions {
  root?: Element;
  maxItems?: number;
}
export interface PageOutline {
  items: OutlineItem[];
  text: string;
  truncated: boolean;
}

const DEFAULT_MAX_ITEMS = 150;
const MAX_LABEL = 80;
const MAX_VALUE = 40;
const MAX_OPTIONS = 12;

const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT']);
/** Elements whose text is form-control content, never page text. */
const FORM_TEXT_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'OPTGROUP', 'DATALIST']);
const BUTTON_INPUT_TYPES = new Set(['button', 'submit', 'reset', 'image']);
const EDITABLE_VALUES = new Set(['', 'true', 'plaintext-only']);
const PRIVATE_AUTOCOMPLETE = new Set(['one-time-code', 'current-password', 'new-password']);
const BLOCK_TAGS = new Set([
  'P', 'DIV', 'LI', 'UL', 'OL', 'TR', 'TD', 'TH', 'SECTION', 'ARTICLE', 'BR',
  'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'HEADER', 'FOOTER', 'MAIN', 'NAV', 'ASIDE', 'TABLE',
]);
const ITEM_SELECTOR =
  'h1,h2,h3,h4,h5,h6,a[href],button,input,select,textarea,[role="button"],[contenteditable],[data-bsquare]';

// ---- refs ---------------------------------------------------------------

const refByElement = new WeakMap<Element, string>();
// Held weakly where WeakRef exists, so removed elements can be collected.
const WeakRefCtor: (new (el: Element) => { deref(): Element | undefined }) | undefined = (globalThis as any).WeakRef;
const elementByRef = new Map<string, { deref(): Element | undefined }>();
let refCounter = 0;

function refOf(el: Element): string {
  let ref = refByElement.get(el);
  if (!ref) {
    ref = `e${++refCounter}`;
    refByElement.set(el, ref);
  }
  // Re-added if housekeeping dropped it while the element was detached.
  if (!elementByRef.has(ref)) elementByRef.set(ref, WeakRefCtor ? new WeakRefCtor(el) : { deref: () => el });
  return ref;
}

/** Drop entries whose element is gone. Without WeakRef, detached elements count as gone
 *  (their refs come back if they are listed again). */
function pruneRefs(): void {
  for (const [ref, holder] of elementByRef) {
    const el = holder.deref();
    if (!el || (!WeakRefCtor && !el.isConnected)) elementByRef.delete(ref);
  }
}

/** @internal For tests: how many refs the table holds. */
export function refTableSize(): number {
  return elementByRef.size;
}

// ---- the one skip rule ----------------------------------------------------

function isField(el: Element): boolean {
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
}

/** An editing host: contenteditable is "", "true" or "plaintext-only" (any case), and not a form control. */
export function isEditableHost(el: Element): boolean {
  if (isField(el)) return false;
  const v = el.getAttribute('contenteditable');
  return v !== null && EDITABLE_VALUES.has(v.trim().toLowerCase());
}

/** In a private scope: the element or an ancestor has data-bsquare-private. */
export function inPrivateScope(el: Element): boolean {
  return !!el.closest('[data-bsquare-private]');
}

function isButtonInput(el: Element): boolean {
  return el.tagName === 'INPUT' && BUTTON_INPUT_TYPES.has((el.getAttribute('type') || 'text').toLowerCase());
}

/**
 * Whether `el`, with its whole subtree, is hidden from the agent.
 * - 'element': listing and targeting. Skips ignored, hidden, inert, aria-hidden,
 *   display:none, visibility:hidden, the widget, the cursor overlay, script/style/template/noscript.
 * - 'text': reading text (labels, read_page with a target). Also skips form controls,
 *   editable regions and anything marked data-bsquare-private.
 */
function skipped(el: Element, purpose: 'element' | 'text'): boolean {
  if (SKIP_TAGS.has(el.tagName)) return true;
  if (
    el.hasAttribute('data-bsquare-ignore') ||
    el.hasAttribute('hidden') ||
    el.hasAttribute('inert') ||
    el.getAttribute('aria-hidden') === 'true'
  ) {
    return true;
  }
  if (
    el.classList.contains('bsquare-widget-container-root') ||
    el.id === 'bsquare-container' ||
    el.id === 'bsquare-cursor-root'
  ) {
    return true;
  }
  if (purpose === 'text') {
    if (FORM_TEXT_TAGS.has(el.tagName) || isEditableHost(el) || el.hasAttribute('data-bsquare-private')) return true;
  }
  return styleHides(el);
}

function blockedByAncestry(el: Element, cache?: Map<Element, boolean>): boolean {
  const cached = cache?.get(el);
  if (cached !== undefined) return cached;
  let result = skipped(el, 'element');
  const parent = el.parentElement;
  // An editing host is one field: nothing inside it is listed or targeted on its own.
  if (!result && parent) result = isEditableHost(parent) || blockedByAncestry(parent, cache);
  cache?.set(el, result);
  return result;
}

function visibleCheck(el: Element, root: Element | undefined, cache?: Map<Element, boolean>): boolean {
  if (!el.isConnected) return false;
  if (root && !root.contains(el)) return false;
  return !blockedByAncestry(el, cache);
}

export function isAgentVisible(el: Element, root?: Element): boolean {
  return visibleCheck(el, root);
}

// ---- text ---------------------------------------------------------------

function collapse(s: string | null | undefined): string {
  return (s ?? '').replace(/\s+/g, ' ').trim();
}

function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

/** Text a sighted visitor can read inside `el`, without form-control content or private parts.
 *  `el` itself is not checked; callers decide whether it may be read at all. */
function visibleText(el: Element, skipButtons = false): string {
  const parts: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      parts.push(node.textContent || '');
      return;
    }
    if (node.nodeType !== 1) return;
    const child = node as Element;
    if (child !== el && (skipped(child, 'text') || (skipButtons && child.tagName === 'BUTTON'))) return;
    const block = BLOCK_TAGS.has(child.tagName);
    if (block) parts.push(' ');
    child.childNodes.forEach(walk);
    if (block) parts.push(' ');
  };
  walk(el);
  return collapse(parts.join(''));
}

// ---- labels and values --------------------------------------------------

function inputType(el: Element): string {
  if (isEditableHost(el)) return 'contenteditable';
  if (el.tagName === 'SELECT') return 'select';
  if (el.tagName === 'TEXTAREA') return 'textarea';
  return (el.getAttribute('type') || 'text').toLowerCase();
}

/** The text of the field's <label>s that the agent may see (not ignored, hidden or outside root). */
function associatedLabel(el: Element, root?: Element): string {
  const candidates = new Set<Element>();
  const own = (el as HTMLInputElement).labels;
  if (own) Array.from(own).forEach((l) => candidates.add(l));
  const id = el.getAttribute('id');
  if (id) {
    for (const l of Array.from(document.getElementsByTagName('label'))) {
      if (l.getAttribute('for') === id) candidates.add(l);
    }
  }
  const wrap = el.closest('label');
  if (wrap) candidates.add(wrap);
  const controlPrivate = inPrivateScope(el);
  return Array.from(candidates)
    // A label in a private scope may name only a control in a private scope.
    .filter((l) => visibleCheck(l, root) && (controlPrivate || !inPrivateScope(l)))
    .map((l) => visibleText(l, true))
    .filter(Boolean)
    .join(' ');
}

function rawLabel(el: Element, root?: Element): string {
  const region = el.getAttribute('data-bsquare');
  if (region && collapse(region)) return collapse(region);
  const aria = collapse(el.getAttribute('aria-label'));
  if (aria) return aria;
  if (isEditableHost(el)) {
    return associatedLabel(el, root) || collapse(el.getAttribute('data-placeholder')) || '(unnamed contenteditable field)';
  }
  if (isField(el)) {
    const type = inputType(el);
    if (el.tagName === 'INPUT' && BUTTON_INPUT_TYPES.has(type)) {
      if (type === 'image') return collapse(el.getAttribute('alt')) || 'Submit';
      return collapse(el.getAttribute('value')) || (type === 'submit' ? 'Submit' : type === 'reset' ? 'Reset' : '');
    }
    return (
      associatedLabel(el, root) ||
      collapse(el.getAttribute('placeholder')) ||
      collapse(el.getAttribute('name')) ||
      `(unnamed ${type} field)`
    );
  }
  return visibleText(el);
}

/** A field whose value must not reach the model: in a private scope, a password, or a
 *  card / one-time-code / password autocomplete field. */
export function isPrivate(el: Element): boolean {
  if (inPrivateScope(el)) return true;
  if (!isField(el) && !isEditableHost(el)) return false;
  if (inputType(el) === 'password') return true;
  const tokens = (el.getAttribute('autocomplete') || '').toLowerCase().split(/\s+/).filter(Boolean);
  return tokens.some((t) => t.startsWith('cc-') || PRIVATE_AUTOCOMPLETE.has(t));
}

/** An option's visible label, whitespace collapsed (what the outline shows). */
export function optionLabel(o: HTMLOptionElement): string {
  return collapse(o.label || o.textContent);
}

function styleHides(el: Element): boolean {
  try {
    const style = getComputedStyle(el);
    return style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse';
  } catch {
    return false;
  }
}

/**
 * Whether an option of `sel` is available to the agent: the one rule for both listing it and
 * choosing it. Not disabled, hidden, ignored, inert or aria-hidden (itself or its optgroup),
 * not styled display:none / visibility:hidden (itself or its optgroup), and, in a public
 * select, not private.
 */
export function optionAvailable(o: HTMLOptionElement, sel: HTMLSelectElement): boolean {
  if (o.disabled || o.hidden || o.hasAttribute('hidden')) return false;
  const group = o.parentElement instanceof HTMLOptGroupElement ? o.parentElement : null;
  if (group && (group.disabled || group.hidden || group.hasAttribute('hidden'))) return false;
  if (o.closest('[data-bsquare-ignore], [inert], [aria-hidden="true"]')) return false;
  if (!inPrivateScope(sel) && inPrivateScope(o)) return false;
  if (styleHides(o) || (group && styleHides(group))) return false;
  return true;
}

/** The options the agent may see and choose, in document order. */
export function agentOptions(sel: HTMLSelectElement): HTMLOptionElement[] {
  return Array.from(sel.options).filter((o) => optionAvailable(o, sel));
}

function fieldValue(el: Element): string {
  if (isPrivate(el)) return '(private)';
  const type = inputType(el);
  if (type === 'checkbox' || type === 'radio') {
    return (el as HTMLInputElement).checked ? 'checked' : 'unchecked';
  }
  if (isEditableHost(el)) return `value="${truncate(visibleText(el), MAX_VALUE)}"`;
  if (el.tagName === 'SELECT') {
    const sel = el as HTMLSelectElement;
    const allowed = agentOptions(sel);
    const opts = allowed.map(optionLabel);
    const chosen = sel.selectedOptions && sel.selectedOptions[0];
    const chosenLabel = chosen && allowed.includes(chosen) ? optionLabel(chosen) : '';
    const shown = opts.slice(0, MAX_OPTIONS).join(', ') + (opts.length > MAX_OPTIONS ? ', …' : '');
    return `value="${truncate(chosenLabel, MAX_VALUE)}" options: ${shown}`;
  }
  const v = (el as HTMLInputElement | HTMLTextAreaElement).value ?? '';
  return `value="${truncate(v.replace(/\s+/g, ' '), MAX_VALUE)}"`;
}

function isControlKind(kind: OutlineItem['kind'] | null): boolean {
  return kind === 'link' || kind === 'button' || kind === 'field';
}

export function describeElement(el: Element, root?: Element): string {
  // In a private scope only a control's name, or a developer-chosen data-bsquare name, is shown.
  if (inPrivateScope(el) && !isControlKind(classify(el))) {
    const name = collapse(el.getAttribute('data-bsquare'));
    return name ? truncate(name, MAX_LABEL) : '(private)';
  }
  const label = truncate(rawLabel(el, root), MAX_LABEL);
  return label || `<${el.tagName.toLowerCase()}>`;
}

// ---- outline ------------------------------------------------------------

interface Entry {
  el: Element;
  kind: OutlineItem['kind'];
  label: string;
  detail?: string;
}

function classify(el: Element): OutlineItem['kind'] | null {
  const tag = el.tagName;
  if (/^H[1-6]$/.test(tag)) return 'heading';
  if (tag === 'A' && el.hasAttribute('href')) return 'link';
  if (tag === 'BUTTON' || el.getAttribute('role') === 'button') return 'button';
  if (tag === 'INPUT') {
    const type = inputType(el);
    if (type === 'hidden') return el.hasAttribute('data-bsquare') ? 'region' : null;
    return BUTTON_INPUT_TYPES.has(type) ? 'button' : 'field';
  }
  if (tag === 'SELECT' || tag === 'TEXTAREA' || isEditableHost(el)) return 'field';
  if (el.hasAttribute('data-bsquare')) return 'region';
  return null;
}

function collect(root: Element | undefined): Entry[] {
  const scope: ParentNode = root ?? document;
  const cache = new Map<Element, boolean>();
  const entries: Entry[] = [];
  scope.querySelectorAll(ITEM_SELECTOR).forEach((el) => {
    let kind = classify(el);
    if (!kind) return;
    if (!visibleCheck(el, root, cache)) return;
    let label: string;
    if (inPrivateScope(el) && !isControlKind(kind)) {
      // Private scope: headings and regions only by their developer-chosen name.
      const name = collapse(el.getAttribute('data-bsquare'));
      if (!name) return;
      kind = 'region';
      label = truncate(name, MAX_LABEL);
    } else {
      label = truncate(rawLabel(el, root), MAX_LABEL);
    }
    if (!label) return;
    const entry: Entry = { el, kind, label };
    if (kind === 'heading') entry.detail = el.tagName.slice(1);
    else if (kind === 'field') entry.detail = inputType(el);
    entries.push(entry);
  });
  return entries;
}

function toItem(e: Entry): OutlineItem {
  const item: OutlineItem = { ref: refOf(e.el), kind: e.kind, label: e.label };
  if (e.detail) item.detail = e.detail;
  if (e.kind === 'field') item.value = fieldValue(e.el);
  return item;
}

function formatItem(item: OutlineItem): string {
  const detail = item.detail ? `(${item.detail})` : '';
  const value = item.value ? ` ${item.value}` : '';
  return `[${item.ref}] ${item.kind}${detail} "${item.label}"${value}`;
}

export function buildOutline(opts: OutlineOptions = {}): PageOutline {
  pruneRefs();
  const max = opts.maxItems ?? DEFAULT_MAX_ITEMS;
  const entries = collect(opts.root);
  const truncated = entries.length > max;
  const items = entries.slice(0, max).map(toItem);
  return { items, text: items.map(formatItem).join('\n'), truncated };
}

// ---- reading text -------------------------------------------------------

/**
 * The readable text of one element. A field reads as its label and value, under the same
 * privacy rules as the outline; a button-like input as its label. Anything in a private
 * scope reads as "" (read_page reports it as "(private)").
 */
export function readText(el: Element, maxChars = 2000, root?: Element): string {
  if (inPrivateScope(el)) return '';
  if (isButtonInput(el)) return describeElement(el, root);
  if (isField(el) || isEditableHost(el)) {
    return `${describeElement(el, root)} ${fieldValue(el)}`;
  }
  const text = visibleText(el);
  return text.length > maxChars ? text.slice(0, maxChars) + '…' : text;
}

// ---- target resolution --------------------------------------------------

function describeMatch(el: Element, entries: Entry[], root?: Element): string {
  const hit = entries.find((e) => e.el === el);
  if (hit) return `[${refOf(el)}] ${hit.kind} "${hit.label}"`;
  return `[${refOf(el)}] ${el.tagName.toLowerCase()} "${describeElement(el, root)}"`;
}

/**
 * Resolve an agent-supplied target to exactly one allowed element, or explain why not.
 * Tries (1) a ref from read_page, (2) an element whose data-bsquare equals the target,
 * (3) a case-insensitive exact label. Targets are never used as CSS selectors: they come
 * from the model, and a selector could probe parts of the page the agent must not see.
 */
export function resolveTarget(
  target: string,
  opts: OutlineOptions = {},
): { element: Element } | { error: string } {
  const root = opts.root;
  const raw = String(target ?? '').trim();
  const noMatch = { error: `No element matches "${raw}". Call read_page to see what is on the page.` };
  if (!raw) return noMatch;

  // 1. a known ref
  const known = elementByRef.get(raw)?.deref();
  if (known) {
    return isAgentVisible(known, root) ? { element: known } : noMatch;
  }

  const scope: ParentNode = root ?? document;
  const cache = new Map<Element, boolean>();
  const visible = (list: Element[]) => list.filter((e) => visibleCheck(e, root, cache));
  let entries: Entry[] | null = null;
  const ambiguous = (matches: Element[]) => {
    entries = entries ?? collect(root);
    const shown = matches.slice(0, 5).map((m) => describeMatch(m, entries!, root));
    const more = matches.length > 5 ? `, … (${matches.length} in total)` : '';
    return {
      error: `More than one element matches "${raw}": ${shown.join(', ')}${more}. Use a ref from read_page.`,
    };
  };
  const pick = (matches: Element[]) =>
    matches.length === 1 ? { element: matches[0] } : matches.length > 1 ? ambiguous(matches) : null;

  // 2. data-bsquare="<target>", compared as text (no selector is built from the target)
  const named = Array.from(scope.querySelectorAll('[data-bsquare]')).filter(
    (e) => (e.getAttribute('data-bsquare') ?? '').trim() === raw,
  );
  const byAttr = pick(visible(named));
  if (byAttr) return byAttr;

  // 3. an exact, case-insensitive label
  entries = entries ?? collect(root);
  const wanted = raw.toLowerCase();
  const byLabel = pick(entries.filter((e) => e.label.toLowerCase() === wanted).map((e) => e.el));
  return byLabel ?? noMatch;
}
