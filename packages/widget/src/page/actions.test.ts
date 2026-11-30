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

  it('always returns all five actions with metadata; only enabled ones have a target hook', () => {
    const { actions } = setup(true);
    expect(actions.map((a) => a.name)).toEqual([...PAGE_ACTION_NAMES]);
    for (const a of actions) {
      expect(a.description.length).toBeGreaterThan(10);
      expect(a.parameters).toBeTypeOf('object');
      const enabled = (DEFAULT_PAGE_ACTIONS as string[]).includes(a.name);
      expect(typeof a.target).toBe(enabled ? 'function' : 'undefined');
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
    expect(r).toEqual({ filled: 'Size', value: 'Medium' }); // the visible label (S3)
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

// --- fix round 1 (adversarial review findings) -------------------------------

describe('R5: actions that are not enabled have no target hook', () => {
  it('so nothing points at their element before the "not enabled" error', () => {
    html(`<button>Delete account</button>`);
    const { by } = setup(['read_page']);
    for (const name of ['highlight_element', 'scroll_to_element', 'fill_field', 'click_element']) {
      expect(by(name).target).toBeUndefined();
    }
    expect(typeof by('read_page').target).toBe('function');
  });
});

describe('R6: disabled means :disabled or aria-disabled', () => {
  it('refuses fields and buttons inside <fieldset disabled>', async () => {
    html(`<fieldset disabled><input id="i" aria-label="LockedField" value="orig"><button id="b">LockedBtn</button></fieldset>`);
    const onClick = vi.fn();
    $('#b').addEventListener('click', onClick);
    const { run } = setup(['fill_field', 'click_element']);
    await expect(run('fill_field', { target: 'LockedField', value: 'hacked' })).rejects.toThrow('"LockedField" is disabled');
    expect($('#i').value).toBe('orig');
    await expect(run('click_element', { target: 'LockedBtn' })).rejects.toThrow('"LockedBtn" is disabled');
    expect(onClick).not.toHaveBeenCalled();
  });

  it('fill_field refuses aria-disabled fields and editable regions', async () => {
    html(`<input aria-label="A" aria-disabled="true"><div contenteditable="true" aria-label="Bio" aria-disabled="true">x</div>`);
    const { run } = setup(['fill_field']);
    await expect(run('fill_field', { target: 'A', value: 'v' })).rejects.toThrow('"A" is disabled');
    await expect(run('fill_field', { target: 'Bio', value: 'v' })).rejects.toThrow('"Bio" is disabled');
    expect($('[contenteditable]').textContent).toBe('x');
  });

  it('never picks a disabled option or one in a disabled optgroup', async () => {
    html(`
      <select id="s" aria-label="Plan">
        <option value="free" selected>Free</option>
        <option value="admin" disabled>Admin</option>
        <optgroup label="Legacy" disabled><option value="old">Old</option></optgroup>
        <option value="pro">Pro</option>
      </select>`);
    const { run } = setup(['fill_field']);
    await expect(run('fill_field', { target: 'Plan', value: 'admin' })).rejects.toThrow('Options: Free, Pro');
    await expect(run('fill_field', { target: 'Plan', value: 'Old' })).rejects.toThrow('Options: Free, Pro');
    expect($('#s').value).toBe('free');
    await expect(run('fill_field', { target: 'Plan', value: 'pro' })).resolves.toEqual({ filled: 'Plan', value: 'Pro' });
  });

  it('selects the matched option itself, not an earlier option sharing its value', async () => {
    html(`
      <select id="s" aria-label="Plan">
        <option value="free" selected>Free</option>
        <option value="pro" data-bsquare-private>Secret Pro</option>
        <option value="pro" disabled>Disabled Pro</option>
        <option value="pro">Public Pro</option>
      </select>`);
    const sel = $('#s') as unknown as HTMLSelectElement;
    const { run } = setup(['fill_field']);
    await expect(run('fill_field', { target: 'Plan', value: 'Public Pro' })).resolves.toEqual({ filled: 'Plan', value: 'Public Pro' });
    expect(sel.selectedIndex).toBe(3);
    sel.selectedIndex = 0;
    await expect(run('fill_field', { target: 'Plan', value: 'pro' })).resolves.toEqual({ filled: 'Plan', value: 'Public Pro' });
    expect(sel.selectedIndex).toBe(3);
  });
});

describe('R7: fill_field reports what the control actually holds', () => {
  const fill = (params: any) => setup(['fill_field']).run('fill_field', params);

  it('throws when a typed input rejects the value, with a format hint', async () => {
    html(`
      <input id="n" type="number" aria-label="Guests">
      <input id="d" type="date" aria-label="Check-in">
      <input id="t" type="time" aria-label="Arrival">
      <input id="dt" type="datetime-local" aria-label="Pickup">
      <input id="c" type="color" aria-label="Colour">
      <input id="r" type="range" aria-label="Volume" min="0" max="10">
    `);
    await expect(fill({ target: 'Guests', value: 'two' })).rejects.toThrow('The field "Guests" did not accept "two". Use a number.');
    await expect(fill({ target: 'Check-in', value: 'next Friday' })).rejects.toThrow(
      'The field "Check-in" did not accept "next Friday". Use YYYY-MM-DD.',
    );
    await expect(fill({ target: 'Arrival', value: 'noon' })).rejects.toThrow('Use HH:MM (24-hour).');
    await expect(fill({ target: 'Pickup', value: 'tomorrow' })).rejects.toThrow('Use YYYY-MM-DDTHH:MM.');
    await expect(fill({ target: 'Colour', value: 'red' })).rejects.toThrow('Use a hex colour like #3366ff.');
    await expect(fill({ target: 'Volume', value: '50' })).rejects.toThrow('Use a number from 0 to 10.');
  });

  it('returns the value as the control holds it', async () => {
    html(`
      <input id="n" type="number" aria-label="Guests">
      <input id="d" type="date" aria-label="Check-in">
      <input id="c" type="color" aria-label="Colour">
      <input id="x" aria-label="Name">
    `);
    await expect(fill({ target: 'Guests', value: '3' })).resolves.toEqual({ filled: 'Guests', value: '3' });
    await expect(fill({ target: 'Check-in', value: '2026-12-01' })).resolves.toEqual({ filled: 'Check-in', value: '2026-12-01' });
    await expect(fill({ target: 'Colour', value: '#FF0000' })).resolves.toEqual({ filled: 'Colour', value: '#ff0000' });
    await expect(fill({ target: 'Name', value: 'two\nlines' })).resolves.toEqual({ filled: 'Name', value: 'twolines' });
    await expect(fill({ target: 'Name', value: '' })).resolves.toEqual({ filled: 'Name', value: '' });
  });

  it('reports a checkbox as true/false after the change', async () => {
    html(`<input id="c" type="checkbox" aria-label="Agree">`);
    await expect(fill({ target: 'Agree', value: 'on' })).resolves.toEqual({ filled: 'Agree', value: 'true' });
  });

  it('throws when a checkbox refuses to change', async () => {
    html(`<input id="c" type="checkbox" aria-label="Agree">`);
    $('#c').addEventListener('click', (e: Event) => e.preventDefault());
    await expect(fill({ target: 'Agree', value: 'true' })).rejects.toThrow('The field "Agree" did not accept "true".');
  });

  it('refuses submit, button, reset and image inputs', async () => {
    html(`
      <input id="s" type="submit" value="Send">
      <input type="button" value="Btn">
      <input type="reset" value="Clear">
      <input type="image" alt="Go" aria-label="Img">
    `);
    for (const t of ['Send', 'Btn', 'Clear', 'Img']) {
      await expect(fill({ target: t, value: 'Pwned' })).rejects.toThrow(/not a field/);
    }
    expect($('#s').value).toBe('Send');
  });

  it('does not treat contenteditable="FALSE" or invalid values as editable', async () => {
    html(`<div id="ce" contenteditable="FALSE" aria-label="Static">original</div><div contenteditable="nope" aria-label="Odd">o</div>`);
    await expect(fill({ target: 'Static', value: 'x' })).rejects.toThrow(/not a field|No element matches/);
    expect($('#ce').textContent).toBe('original');
  });

  it('accepts plaintext-only and uppercase TRUE editing hosts', async () => {
    html(`<div id="a" contenteditable="plaintext-only" aria-label="A"></div><div id="b" contenteditable="TRUE" aria-label="B"></div>`);
    await expect(fill({ target: 'A', value: 'hi' })).resolves.toEqual({ filled: 'A', value: 'hi' });
    await expect(fill({ target: 'B', value: 'yo' })).resolves.toEqual({ filled: 'B', value: 'yo' });
  });

  it('parses booleans case-insensitively and trimmed', async () => {
    html(`<input id="c" type="checkbox" aria-label="Agree">`);
    for (const v of [' True ', 'TRUE', 'ON']) {
      $('#c').checked = false;
      await fill({ target: 'Agree', value: v });
      expect($('#c').checked).toBe(true);
    }
    for (const v of ['False', ' OFF ']) {
      $('#c').checked = true;
      await fill({ target: 'Agree', value: v });
      expect($('#c').checked).toBe(false);
    }
  });
});

describe('R1/R3 in actions', () => {
  it('labels and text respect root', async () => {
    html(`<label for="f">OUTSIDE_LABEL</label><main id="app"><input id="f" placeholder="Inside"></main>`);
    const { run } = setup({ actions: ['read_page', 'fill_field'], root: '#app' });
    await expect(run('fill_field', { target: 'Inside', value: 'v' })).resolves.toEqual({ filled: 'Inside', value: 'v' });
    const r = await run('read_page', { target: 'Inside' });
    expect(r.target).toBe('Inside');
    expect(r.text).not.toContain('OUTSIDE_LABEL');
  });

  it('a CSS selector is not a target', async () => {
    html(`<button id="b" class="go">Go</button>`);
    await expect(setup(['click_element']).run('click_element', { target: '#b' })).rejects.toThrow(/No element matches/);
    await expect(setup(['click_element']).run('click_element', { target: 'button' })).rejects.toThrow(/No element matches/);
  });
});

// --- fix round 2: one private scope -----------------------------------------------

describe('S2: read_page in a private scope', () => {
  it('returns the S1 label and "(private)"', async () => {
    html(`
      <h2 data-bsquare-private data-bsquare="Recovery">Recovery Key: ABCD-1234</h2>
      <div data-bsquare-private><input aria-label="Card" value="4111"><section data-bsquare="Notes">secret notes</section></div>`);
    const { run } = setup();
    await expect(run('read_page', { target: 'Recovery' })).resolves.toEqual({ target: 'Recovery', text: '(private)' });
    await expect(run('read_page', { target: 'Card' })).resolves.toEqual({ target: 'Card', text: '(private)' });
    await expect(run('read_page', { target: 'Notes' })).resolves.toEqual({ target: 'Notes', text: '(private)' });
  });
});

describe('S3: select options in fill_field', () => {
  const fill = (params: any) => setup(['fill_field']).run('fill_field', params);
  const bank = `<div data-bsquare-private>
      <select id="b" aria-label="Bank account">
        <option value="acct_secret_8821">Checking ****4829 ($14,200)</option>
        <option value="acct_secret_9910">Savings ****9910 ($82,500)</option>
      </select></div>`;

  it('a private select never names its options in an error', async () => {
    html(bank);
    await expect(fill({ target: 'Bank account', value: '__bad__' })).rejects.toThrow(/^No such option in "Bank account"\.$/);
  });

  it('a private select reports (private) on success, never the option value', async () => {
    html(bank);
    await expect(fill({ target: 'Bank account', value: 'Savings ****9910 ($82,500)' })).resolves.toEqual({
      filled: 'Bank account',
      value: '(private)',
    });
    expect($('#b').value).toBe('acct_secret_9910');
  });

  it('hidden, ignored and private options of a public select are neither listed nor selectable', async () => {
    html(`
      <select id="r" aria-label="Role">
        <option value="u" selected>User</option>
        <option value="adm" data-bsquare-ignore>Internal Admin</option>
        <option value="sec" data-bsquare-private>Secret Tier</option>
        <option value="hid" hidden>Hidden Tier</option>
        <option value="ed">Editor</option>
      </select>`);
    for (const v of ['adm', 'Internal Admin', 'sec', 'Secret Tier', 'hid', 'Hidden Tier']) {
      const err = await fill({ target: 'Role', value: v }).catch((e: Error) => e.message);
      expect(err).toBe(`No option "${v}" in "Role". Options: User, Editor`);
    }
    expect($('#r').value).toBe('u');
  });

  it('returns the visible label, and matches labels with whitespace collapsed', async () => {
    html(`<select aria-label="Plan"><option value="p0">Free</option><option value="p1" label="Pro   Plan">Pro Plan</option></select>`);
    await expect(fill({ target: 'Plan', value: 'Pro Plan' })).resolves.toEqual({ filled: 'Plan', value: 'Pro Plan' });
    await expect(fill({ target: 'Plan', value: '  free ' })).resolves.toEqual({ filled: 'Plan', value: 'Free' });
  });
});

describe('private fields in fill_field', () => {
  it('report (private) instead of the value', async () => {
    html(`
      <div data-bsquare-private>
        <input aria-label="Memo">
        <input type="checkbox" aria-label="Agree">
        <div contenteditable="true" aria-label="Journal"></div>
      </div>
      <input aria-label="Card" autocomplete="billing cc-number">`);
    const { run } = setup(['fill_field']);
    for (const [target, value] of [['Memo', 'hi'], ['Agree', 'true'], ['Journal', 'dear diary'], ['Card', '4111']]) {
      await expect(run('fill_field', { target, value })).resolves.toEqual({ filled: target, value: '(private)' });
    }
  });
});

describe('S5: read_page on button-like inputs', () => {
  it('returns the label only', async () => {
    html(`<input type="image" alt="Checkout" value="internal_csrf_or_cmd"><input type="submit" value="Pay now">`);
    const { run } = setup();
    await expect(run('read_page', { target: 'Checkout' })).resolves.toEqual({ target: 'Checkout', text: 'Checkout' });
    await expect(run('read_page', { target: 'Pay now' })).resolves.toEqual({ target: 'Pay now', text: 'Pay now' });
  });
});
