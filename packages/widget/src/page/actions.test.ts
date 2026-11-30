import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  createPageActions,
  DEFAULT_PAGE_ACTIONS,
  PAGE_ACTION_NAMES,
  type PageActionDeps,
} from './actions';
import { buildOutline } from './outline';

const html = (s: string) => {
  document.body.innerHTML = s;
};
const $ = (sel: string) => document.querySelector(sel) as any;

function setup(config: any = true, deps?: PageActionDeps) {
  const actions = createPageActions(config, deps);
  const by = (name: string) => actions.find((a) => a.name === name)!;
  const run = (name: string, params: any = {}) => Promise.resolve(by(name).handler(params));
  return { actions, by, run };
}

beforeEach(() => {
  document.body.innerHTML = '';
  document.title = 'Cabins';
});

describe('createPageActions configuration', () => {
  it('registers nothing for false', () => {
    expect(createPageActions(false)).toEqual([]);
  });

  it('always returns all five actions, with metadata and a target hook', () => {
    const { actions } = setup(true);
    expect(actions.map((a) => a.name)).toEqual([...PAGE_ACTION_NAMES]);
    for (const a of actions) {
      expect(a.description.length).toBeGreaterThan(10);
      expect(typeof a.target).toBe('function');
      expect(a.parameters).toBeTypeOf('object');
    }
    expect(setup().by('fill_field').parameters.value).toBeDefined();
    expect(setup().by('fill_field').parameters.target.required).toBe(true);
  });

  it('true enables only the read-only defaults; others throw "not enabled"', async () => {
    html(`<button>Go</button>`);
    const { run } = setup(true);
    expect(DEFAULT_PAGE_ACTIONS).toEqual(['read_page', 'highlight_element', 'scroll_to_element']);
    await expect(run('read_page')).resolves.toBeTruthy();
    await expect(run('click_element', { target: 'Go' })).rejects.toThrow('click_element is not enabled on this page');
    await expect(run('fill_field', { target: 'x', value: 'y' })).rejects.toThrow(
      'fill_field is not enabled on this page',
    );
  });

  it('an array or {actions} enables exactly those', async () => {
    html(`<button>Go</button>`);
    for (const cfg of [['click_element'], { actions: ['click_element'] }]) {
      const { run } = setup(cfg);
      await expect(run('click_element', { target: 'Go' })).resolves.toEqual({ clicked: 'Go' });
      await expect(run('read_page')).rejects.toThrow('read_page is not enabled on this page');
    }
  });

  it('{root} without actions uses the defaults', async () => {
    html(`<main id="app"><button>In</button></main>`);
    const { run } = setup({ root: '#app' });
    await expect(run('read_page')).resolves.toBeTruthy();
    await expect(run('click_element', { target: 'In' })).rejects.toThrow('not enabled');
  });

  it('unknown names throw at construction and list the valid ones', () => {
    expect(() => createPageActions(['read_page', 'nuke'] as any)).toThrow(/nuke/);
    expect(() => createPageActions({ actions: ['nuke'] } as any)).toThrow(/read_page.*highlight_element.*scroll_to_element.*fill_field.*click_element/);
  });

  it('root limits everything and a missing root is an error result', async () => {
    html(`<button>Out</button><main id="app"><button>In</button></main>`);
    const { run } = setup({ actions: ['read_page', 'click_element'], root: '#app' });
    const page = await run('read_page');
    expect(page.outline).toContain('"In"');
    expect(page.outline).not.toContain('"Out"');
    await expect(run('click_element', { target: 'Out' })).rejects.toThrow('No element matches "Out"');
    document.getElementById('app')!.remove();
    await expect(run('read_page')).rejects.toThrow('Page root "#app" not found');
  });
});

describe('read_page', () => {
  it('returns url, title, outline text and truncated', async () => {
    html(`<h1>Book</h1><button>Search</button>`);
    const r = await setup().run('read_page');
    expect(r.url).toBe(location.href);
    expect(r.title).toBe('Cabins');
    expect(r.outline).toContain('heading(1) "Book"');
    expect(r.truncated).toBe(false);
  });

  it('flags truncation on large pages and stays small', async () => {
    html(Array.from({ length: 400 }, (_, i) => `<a href="/${i}">Link ${i}</a>`).join(''));
    const r = await setup().run('read_page');
    expect(r.truncated).toBe(true);
    expect(r.outline.split('\n')).toHaveLength(150);
  });

  it('with a target returns that element text', async () => {
    html(`<section data-bsquare="Terms">Pets <b>allowed</b></section>`);
    const r = await setup().run('read_page', { target: 'Terms' });
    expect(r).toEqual({ target: 'Terms', text: 'Pets allowed' });
  });

  it('an unresolvable target throws a clear message', async () => {
    html(`<button>A</button>`);
    await expect(setup().run('read_page', { target: 'zzz' })).rejects.toThrow('No element matches "zzz"');
  });
});

describe('highlight_element and scroll_to_element', () => {
  it('highlight scrolls (when available) and calls deps.highlight', async () => {
    html(`<button id="b">Pay</button>`);
    const scroll = vi.fn();
    $('#b').scrollIntoView = scroll;
    const highlight = vi.fn();
    const r = await setup(true, { highlight }).run('highlight_element', { target: 'Pay' });
    expect(r).toEqual({ highlighted: 'Pay' });
    expect(scroll).toHaveBeenCalledWith({ block: 'center' });
    expect(highlight).toHaveBeenCalledWith($('#b'));
  });

  it('works without scrollIntoView (jsdom) and without a highlight dep', async () => {
    html(`<button id="b">Pay</button>`);
    const original = Element.prototype.scrollIntoView;
    (Element.prototype as any).scrollIntoView = undefined;
    try {
      await expect(setup().run('highlight_element', { target: 'Pay' })).resolves.toEqual({ highlighted: 'Pay' });
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });

  it('reads deps.highlight at call time so it can be replaced later', async () => {
    html(`<button id="b">Pay</button>`);
    const deps: PageActionDeps = {};
    const { run } = setup(true, deps);
    const later = vi.fn();
    deps.highlight = later;
    await run('highlight_element', { target: 'Pay' });
    expect(later).toHaveBeenCalled();
  });

  it('scroll_to_element returns scrolled_to', async () => {
    html(`<h2 id="h">Pricing</h2>`);
    const scroll = vi.fn();
    $('#h').scrollIntoView = scroll;
    await expect(setup().run('scroll_to_element', { target: 'Pricing' })).resolves.toEqual({ scrolled_to: 'Pricing' });
    expect(scroll).toHaveBeenCalled();
  });

  it('require a target', async () => {
    await expect(setup().run('highlight_element', {})).rejects.toThrow(/target/);
  });
});

describe('fill_field', () => {
  const fill = (params: any) => setup(['fill_field']).run('fill_field', params);

  it('uses the native value setter and dispatches bubbling input and change events', async () => {
    html(`<label for="e">Email</label><input id="e" type="email">`);
    const input = $('#e') as HTMLInputElement;
    // Emulate React: an own-property value override that swallows direct assignment.
    let own = '';
    Object.defineProperty(input, 'value', { get: () => own, set: (v) => (own = 'TAINTED:' + v), configurable: true });
    const nativeSetter = vi.spyOn(HTMLInputElement.prototype, 'value', 'set');
    const events: string[] = [];
    document.body.addEventListener('input', () => events.push('input'));
    document.body.addEventListener('change', () => events.push('change'));
    const r = await fill({ target: 'Email', value: 'a@b.c' });
    expect(nativeSetter).toHaveBeenCalledWith('a@b.c');
    expect(own).toBe(''); // we never assigned through the (framework-wrapped) own property
    expect(events).toEqual(['input', 'change']);
    expect(r).toEqual({ filled: 'Email', value: 'a@b.c' });
    nativeSetter.mockRestore();
  });

  it('fills a textarea', async () => {
    html(`<textarea id="t" aria-label="Notes"></textarea>`);
    await fill({ target: 'Notes', value: 'hi' });
    expect($('#t').value).toBe('hi');
  });

  it('sets checkboxes and radios from boolean-like values', async () => {
    html(`<input id="c" type="checkbox" aria-label="Agree"><input id="r" type="radio" aria-label="Opt" checked>`);
    const events: string[] = [];
    document.body.addEventListener('change', () => events.push('change'));
    for (const v of [true, 'true', 'on']) {
      $('#c').checked = false;
      await fill({ target: 'Agree', value: v });
      expect($('#c').checked).toBe(true);
    }
    for (const v of [false, 'false', 'off']) {
      $('#c').checked = true;
      await fill({ target: 'Agree', value: v });
      expect($('#c').checked).toBe(false);
    }
    await fill({ target: 'Opt', value: 'false' });
    expect($('#r').checked).toBe(false);
    expect(events.length).toBeGreaterThan(0);
    await expect(fill({ target: 'Agree', value: 'maybe' })).rejects.toThrow(/true or false/);
  });

  it('selects an option by value, then by label (case-insensitive) or lists the options', async () => {
    html(`<select id="s" aria-label="Size"><option value="s">Small</option><option value="m">Medium</option></select>`);
    let r = await fill({ target: 'Size', value: 'm' });
    expect($('#s').value).toBe('m');
    expect(r).toEqual({ filled: 'Size', value: 'm' });
    await fill({ target: 'Size', value: 'SMALL' });
    expect($('#s').value).toBe('s');
    await expect(fill({ target: 'Size', value: 'xl' })).rejects.toThrow(/Options: Small, Medium/);
  });

  it('fills contenteditable', async () => {
    html(`<div id="c" contenteditable="true" aria-label="Bio"></div>`);
    const seen = vi.fn();
    document.body.addEventListener('input', seen);
    await fill({ target: 'Bio', value: 'hello' });
    expect($('#c').textContent).toBe('hello');
    expect(seen).toHaveBeenCalled();
  });

  it('refuses password, file, hidden, disabled, readonly and non-fields', async () => {
    html(`
      <input type="password" aria-label="Pw">
      <input type="file" aria-label="Upload">
      <input type="text" aria-label="Locked" disabled>
      <input type="text" aria-label="Fixed" readonly>
      <button>Btn</button>
    `);
    await expect(fill({ target: 'Pw', value: 'x' })).rejects.toThrow("Password fields can't be filled by the agent");
    await expect(fill({ target: 'Upload', value: 'x' })).rejects.toThrow(/file/);
    await expect(fill({ target: 'Locked', value: 'x' })).rejects.toThrow(/disabled/);
    await expect(fill({ target: 'Fixed', value: 'x' })).rejects.toThrow(/read-only/);
    await expect(fill({ target: 'Btn', value: 'x' })).rejects.toThrow(/not a field/);
    expect(($('input[type=password]') as HTMLInputElement).value).toBe('');
  });

  it('does not reach hidden inputs', async () => {
    html(`<input type="hidden" id="h" name="csrf">`);
    await expect(fill({ target: '#h', value: 'x' })).rejects.toThrow(/No element matches/);
    expect($('#h').value).toBe('');
  });
});

describe('click_element', () => {
  it('clicks and reports', async () => {
    html(`<button id="b">Search</button>`);
    const onClick = vi.fn();
    $('#b').addEventListener('click', onClick);
    const r = await setup(['click_element']).run('click_element', { target: 'Search' });
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(r).toEqual({ clicked: 'Search' });
  });

  it('refuses disabled elements', async () => {
    html(`<button id="b" disabled>Search</button>`);
    const onClick = vi.fn();
    $('#b').addEventListener('click', onClick);
    await expect(setup(['click_element']).run('click_element', { target: 'Search' })).rejects.toThrow(/disabled/);
    expect(onClick).not.toHaveBeenCalled();
  });

  it('does not click ambiguous targets', async () => {
    html(`<button>Go</button><a href="#x">Go</a>`);
    await expect(setup(['click_element']).run('click_element', { target: 'Go' })).rejects.toThrow(/More than one/);
  });
});

describe('target hook', () => {
  it('returns the resolved element, or null on a miss, never throwing', () => {
    html(`<button id="b">Pay</button>`);
    const { by } = setup(true);
    const t = by('highlight_element').target as (p: any) => Element | null;
    expect(t({ target: 'Pay' })).toBe($('#b'));
    expect(t({ target: 'nothing' })).toBeNull();
    expect(t({})).toBeNull();
    const rp = by('read_page').target as (p: any) => Element | null;
    expect(rp({})).toBeNull();
    expect(rp({ target: 'Pay' })).toBe($('#b'));
  });

  it('refs from read_page work for later actions', async () => {
    html(`<button id="b">Pay</button>`);
    const { run } = setup(['read_page', 'click_element']);
    await run('read_page');
    const ref = buildOutline().items[0].ref;
    await expect(run('click_element', { target: ref })).resolves.toEqual({ clicked: 'Pay' });
  });
});
