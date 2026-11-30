import { describe, it, expect, beforeEach } from 'vitest';
import { buildOutline, resolveTarget, isAgentVisible, describeElement, readText } from './outline';

const html = (s: string) => {
  document.body.innerHTML = s;
};
const el = (sel: string) => document.querySelector(sel) as Element;

beforeEach(() => {
  document.body.innerHTML = '';
});

describe('buildOutline', () => {
  it('lists headings, links, buttons, fields and regions in document order', () => {
    html(`
      <h1>Book a cabin</h1>
      <a href="/x">Pricing</a>
      <button>Search</button>
      <input type="submit" value="Send">
      <div role="button">Menu</div>
      <label for="em">Email</label><input id="em" type="email" value="a@b.c">
      <select aria-label="Size"><option value="s">Small</option></select>
      <textarea placeholder="Notes"></textarea>
      <section data-bsquare="Cart">stuff</section>
      <a>no href</a>
      <input type="hidden" name="csrf" value="zzz">
    `);
    const { items, text, truncated } = buildOutline();
    expect(truncated).toBe(false);
    expect(items.map((i) => [i.kind, i.label])).toEqual([
      ['heading', 'Book a cabin'],
      ['link', 'Pricing'],
      ['button', 'Search'],
      ['button', 'Send'],
      ['button', 'Menu'],
      ['field', 'Email'],
      ['field', 'Size'],
      ['field', 'Notes'],
      ['region', 'Cart'],
    ]);
    expect(items[0].detail).toBe('1');
    expect(items[5].detail).toBe('email');
    const lines = text.split('\n');
    expect(lines[0]).toMatch(/^\[e\d+\] heading\(1\) "Book a cabin"$/);
    expect(lines[2]).toMatch(/^\[e\d+\] button "Search"$/);
    expect(lines[5]).toMatch(/^\[e\d+\] field\(email\) "Email" value="a@b.c"$/);
  });

  it('labels: data-bsquare, aria-label, wrapping label, placeholder, name, text', () => {
    html(`
      <button data-bsquare="Go" aria-label="ignored">x</button>
      <button aria-label="Close dialog">X</button>
      <label>Phone <input type="tel"></label>
      <input type="text" placeholder="City">
      <input type="text" name="zip">
      <input type="text">
      <button>   lots   of
         space </button>
      <button></button>
    `);
    const labels = buildOutline().items.map((i) => i.label);
    expect(labels).toEqual([
      'Go',
      'Close dialog',
      'Phone',
      'City',
      'zip',
      '(unnamed text field)',
      'lots of space',
    ]);
  });

  it('truncates long labels to 80 characters with an ellipsis', () => {
    html(`<button>${'a'.repeat(200)}</button>`);
    const label = buildOutline().items[0].label;
    expect(label.length).toBe(80);
    expect(label.endsWith('…')).toBe(true);
  });

  it('keeps refs stable across calls, never reuses them, and writes no attributes', () => {
    html(`<button id="a">A</button><button id="b">B</button>`);
    const first = buildOutline();
    const firstRefs = first.items.map((i) => i.ref);
    expect(new Set(firstRefs).size).toBe(2);
    document.getElementById('a')!.remove();
    html(`<button id="c">C</button>`);
    document.body.insertAdjacentHTML('beforeend', '');
    const second = buildOutline();
    expect(firstRefs).not.toContain(second.items[0].ref);
    expect(buildOutline().items[0].ref).toBe(second.items[0].ref);
    expect(document.body.innerHTML).toBe('<button id="c">C</button>');
  });

  it('skips ignored, hidden, aria-hidden, inert, display:none, visibility:hidden, widget and cursor subtrees', () => {
    html(`
      <div data-bsquare-ignore><button>ignored</button></div>
      <div hidden><button>hidden attr</button></div>
      <div aria-hidden="true"><button>aria hidden</button></div>
      <div inert><button>inert</button></div>
      <div style="display:none"><button>none</button></div>
      <button style="visibility:hidden">invisible</button>
      <div class="bsquare-widget-container-root"><button>widget</button></div>
      <div id="bsquare-container"><button>widget2</button></div>
      <div id="bsquare-cursor-root"><button>cursor</button></div>
      <template><button>tpl</button></template>
      <noscript><button>ns</button></noscript>
      <button>visible</button>
    `);
    expect(buildOutline().items.map((i) => i.label)).toEqual(['visible']);
  });

  it('only lists descendants of root', () => {
    html(`<button>outside</button><main id="app"><button>inside</button></main>`);
    const items = buildOutline({ root: el('#app') }).items;
    expect(items.map((i) => i.label)).toEqual(['inside']);
  });

  it('caps the list at maxItems and sets truncated', () => {
    html(Array.from({ length: 300 }, (_, i) => `<a href="/${i}">Link ${i}</a>`).join(''));
    const def = buildOutline();
    expect(def.items).toHaveLength(150);
    expect(def.truncated).toBe(true);
    const small = buildOutline({ maxItems: 5 });
    expect(small.items).toHaveLength(5);
    expect(small.text.split('\n')).toHaveLength(5);
  });

  describe('field values', () => {
    it('shows values, checked state and select options', () => {
      html(`
        <input aria-label="Name" value="Ann">
        <input type="checkbox" aria-label="Agree" checked>
        <input type="radio" aria-label="Opt">
        <select aria-label="Colour"><option value="r">Red</option><option value="b" selected>Blue</option></select>
        <input aria-label="Long" value="${'x'.repeat(100)}">
      `);
      const lines = buildOutline().text.split('\n');
      expect(lines[0]).toMatch(/^\[e\d+\] field\(text\) "Name" value="Ann"$/);
      expect(lines[1]).toContain('checked');
      expect(lines[1]).not.toContain('unchecked');
      expect(lines[2]).toContain('unchecked');
      expect(lines[3]).toContain('value="Blue"');
      expect(lines[3]).toContain('options: Red, Blue');
      expect(lines[4]).toMatch(/value="x{39}…"/);
    });

    it('lists contenteditable elements as fields', () => {
      html(`<div contenteditable="true" aria-label="Bio">Hi there</div><div contenteditable="false">no</div>`);
      const { items } = buildOutline();
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ kind: 'field', label: 'Bio', detail: 'contenteditable', value: 'value="Hi there"' });
    });

    it('lists at most 12 select options', () => {
      const opts = Array.from({ length: 20 }, (_, i) => `<option>o${i}</option>`).join('');
      html(`<select aria-label="S">${opts}</select>`);
      const line = buildOutline().text;
      expect(line).toContain('o11');
      expect(line).not.toContain('o12');
    });

    it('never shows private values', () => {
      html(`
        <input type="password" aria-label="Pw" value="hunter2">
        <input aria-label="Card" autocomplete="cc-number" value="4111111111111111">
        <input aria-label="Code" autocomplete="one-time-code" value="123456">
        <div data-bsquare-private><input aria-label="Secret" value="shh"><textarea aria-label="Note">shh2</textarea></div>
        <input aria-label="Ok" value="fine">
      `);
      const { text } = buildOutline();
      for (const secret of ['hunter2', '4111', '123456', 'shh']) expect(text).not.toContain(secret);
      expect(text.match(/\(private\)/g)).toHaveLength(5);
      expect(text).toContain('value="fine"');
    });
  });
});

describe('isAgentVisible', () => {
  it('rejects detached elements and elements outside root', () => {
    html(`<main id="app"><button id="in">in</button></main><button id="out">out</button>`);
    expect(isAgentVisible(el('#in'))).toBe(true);
    expect(isAgentVisible(el('#in'), el('#app'))).toBe(true);
    expect(isAgentVisible(el('#out'), el('#app'))).toBe(false);
    const loose = document.createElement('button');
    expect(isAgentVisible(loose)).toBe(false);
  });
});

describe('describeElement / readText', () => {
  it('describeElement returns the outline label', () => {
    html(`<label for="q">Query</label><input id="q">`);
    expect(describeElement(el('#q'))).toBe('Query');
  });

  it('readText skips hidden and ignored parts and truncates', () => {
    html(`<div id="d">Hello <span data-bsquare-ignore>SECRET</span><script>var a=1</script><b style="display:none">no</b> world</div>`);
    expect(readText(el('#d'))).toBe('Hello world');
    html(`<div id="d">${'word '.repeat(1000)}</div>`);
    const t = readText(el('#d'), 100);
    expect(t.length).toBeLessThanOrEqual(101);
    expect(t.endsWith('…')).toBe(true);
  });

  it('readText never reveals private field values', () => {
    html(`<input id="p" type="password" value="hunter2">`);
    expect(readText(el('#p'))).not.toContain('hunter2');
  });
});

describe('resolveTarget', () => {
  it('resolves a known ref', () => {
    html(`<button id="a">Search</button>`);
    const ref = buildOutline().items[0].ref;
    const r = resolveTarget(ref) as { element: Element };
    expect(r.element).toBe(el('#a'));
  });

  it('resolves data-bsquare, then a CSS selector, then an exact label', () => {
    html(`<div id="c" data-bsquare="cart">c</div><button id="b" class="go">Run it</button><a id="l" href="/">Pricing</a>`);
    expect((resolveTarget('cart') as any).element).toBe(el('#c'));
    expect((resolveTarget('.go') as any).element).toBe(el('#b'));
    expect((resolveTarget('pricing') as any).element).toBe(el('#l'));
  });

  it('does not throw on an invalid selector and falls back to the label', () => {
    html(`<button id="b">a[b</button>`);
    expect((resolveTarget('a[b') as any).element).toBe(el('#b'));
  });

  it('reports ambiguity with refs', () => {
    html(`<button>Search</button><a href="/s">Search</a>`);
    const r = resolveTarget('Search') as { error: string };
    expect(r.error).toContain('More than one element matches "Search"');
    expect(r.error).toMatch(/\[e\d+\] button "Search"/);
    expect(r.error).toMatch(/\[e\d+\] link "Search"/);
    expect(r.error).toContain('Use a ref from read_page.');
  });

  it('reports no match with guidance', () => {
    html(`<button>Search</button>`);
    expect((resolveTarget('Nope') as any).error).toBe(
      'No element matches "Nope". Call read_page to see what is on the page.',
    );
  });

  it('treats ignored, hidden, widget and outside-root elements as not found', () => {
    html(`
      <div data-bsquare-ignore><button id="i" class="t">x</button></div>
      <button id="h" class="t2" style="display:none">h</button>
      <div id="bsquare-container"><button class="t3">w</button></div>
      <button class="t4">outside</button><main id="app"></main>
    `);
    for (const t of ['.t', '.t2', '.t3']) expect((resolveTarget(t) as any).error).toContain('No element matches');
    expect((resolveTarget('.t4', { root: el('#app') }) as any).error).toContain('No element matches');
    expect((resolveTarget('.t4') as any).element).toBe(el('.t4'));
  });

  it('a ref whose element left the document no longer matches', () => {
    html(`<button id="a">A</button>`);
    const ref = buildOutline().items[0].ref;
    el('#a').remove();
    expect((resolveTarget(ref) as any).error).toContain('No element matches');
  });

  it('an ignored element is not resolvable by ref either', () => {
    html(`<button id="a">A</button>`);
    const ref = buildOutline().items[0].ref;
    el('#a').setAttribute('data-bsquare-ignore', '');
    expect((resolveTarget(ref) as any).error).toContain('No element matches');
  });
});
