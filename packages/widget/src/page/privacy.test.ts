import { describe, it, expect, beforeEach } from 'vitest';
import { createPageActions, PAGE_ACTION_NAMES } from './actions';
import { buildOutline } from './outline';

/**
 * Nothing in a private scope reaches the model. A secret marker is placed in every position
 * inside data-bsquare-private blocks; every action is run on everything the agent can reach,
 * and no return value or error message may contain the marker. Control names are allowed to
 * reach the model, so the fixture's controls are named without the marker.
 */
const M = 'ZQXSECRET';

const FIXTURE = `
  <main>
    <section data-bsquare-private data-bsquare="Vault">
      ${M}-text-node
      <h2>${M}-heading</h2>
      <div data-bsquare>${M}-bare-region</div>
      <div data-bsquare="Notes area">${M}-named-region-text</div>
      <p title="${M}-title">${M}-paragraph</p>
      <img alt="${M}-alt" src="x.png">
      <label for="acct">Account</label><input id="acct" value="${M}-input-value" title="${M}-input-title">
      <input aria-label="Nick" placeholder="Your nick" value="${M}-nick">
      <textarea aria-label="Memo">${M}-textarea</textarea>
      <select aria-label="Plan">
        <option value="${M}-v1">${M}-label-1</option>
        <option value="${M}-v2" selected>${M}-label-2</option>
        <optgroup label="${M}-group"><option value="${M}-v3">${M}-label-3</option></optgroup>
      </select>
      <div contenteditable="true" aria-label="Journal">${M}-editable <h3>${M}-nested-heading</h3><a href="#n">${M}-nested-link</a></div>
      <input type="checkbox" aria-label="Agree">
      <input type="number" aria-label="Guests" value="7">
      <button>Pay</button>
      <a href="#s">Statement</a>
      <div role="button" aria-label="Menu">${M}-menu-text-under-name</div>
      <input type="submit" value="Send">
    </section>
    <h2 data-bsquare-private>${M}-heading-itself</h2>
    <p data-bsquare-private data-bsquare="Footnote">${M}-p-itself</p>
    <label data-bsquare-private for="pub">${M}-private-label</label><input id="pub" name="public" value="ok">
    <div contenteditable="true" data-bsquare-private aria-label="Diary"><h1>${M}-diary-heading</h1></div>
    <select aria-label="Tier">
      <option selected>Basic</option>
      <option data-bsquare-private value="${M}-opt-v">${M}-private-option</option>
    </select>
    <button>Public button</button>
  </main>`;

beforeEach(() => {
  document.body.innerHTML = FIXTURE;
});

async function capture(fn: () => unknown): Promise<string> {
  try {
    return JSON.stringify(await fn());
  } catch (e) {
    return `ERROR: ${(e as Error).message}`;
  }
}

describe('nothing in a private scope reaches the model', () => {
  it('no return value or error message contains the marker', async () => {
    const actions = createPageActions([...PAGE_ACTION_NAMES]);
    const run = (name: string, params: any) => capture(() => actions.find((a) => a.name === name)!.handler(params));
    const outputs: { call: string; out: string }[] = [];
    // `sent` is what the agent itself sent; an error may echo it, which is not a leak.
    const record = async (call: string, p: Promise<string>, sent = '') =>
      outputs.push({ call, out: sent ? (await p).split(sent).join('<sent>') : await p });

    const outline = buildOutline();
    outputs.push({ call: 'buildOutline', out: outline.text });
    await record('read_page()', run('read_page', {}));

    const targets = [...outline.items.map((i) => i.ref), 'Vault', 'Footnote', 'Notes area'];
    for (const target of targets) {
      await record(`read_page(${target})`, run('read_page', { target }));
      await record(`highlight_element(${target})`, run('highlight_element', { target }));
      await record(`scroll_to_element(${target})`, run('scroll_to_element', { target }));
    }
    for (const item of outline.items) {
      if (item.kind === 'field') {
        await record(`fill_field(${item.label}, wrong)`, run('fill_field', { target: item.ref, value: 'not-an-option' }));
        await record(`fill_field(${item.label}, maybe)`, run('fill_field', { target: item.ref, value: 'maybe' }));
      }
      if (item.kind === 'button' || item.kind === 'link' || item.kind === 'region') {
        await record(`click_element(${item.label})`, run('click_element', { target: item.ref }));
      }
    }
    // Targets an agent might guess from page structure.
    for (const target of [`${M}-heading`, `${M}-label-1`, 'Plan', 'Journal', 'Diary', 'Tier']) {
      await record(`read_page(${target})`, run('read_page', { target }), target);
      await record(`fill_field(${target})`, run('fill_field', { target, value: 'nope' }), target);
    }

    expect(outputs.length).toBeGreaterThan(60);
    const leaks = outputs.filter((o) => o.out.includes(M));
    expect(leaks).toEqual([]);
    // The fixture really is reachable: controls are listed by name.
    expect(outline.text).toContain('button "Pay"');
    expect(outline.text).toContain('field(select) "Plan" (private)');
  });
});
