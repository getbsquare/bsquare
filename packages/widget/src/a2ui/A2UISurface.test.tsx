import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import A2UISurface from './A2UISurface';
import { BASIC_CATALOG_ID, SurfaceState, setAtPointer } from './surface';
import { tabbablesIn } from './A2UIContainers';

const productSurface = (): SurfaceState => ({
  surfaceId: 'products-1',
  catalogId: BASIC_CATALOG_ID,
  components: Object.fromEntries(
    [
      { id: 'root', component: 'Column', children: { path: '/products', componentId: 'card' } },
      { id: 'card', component: 'Card', child: 'body' },
      { id: 'body', component: 'Row', justify: 'spaceBetween', children: ['name', 'meta', 'add'] },
      { id: 'name', component: 'Text', variant: 'h4', text: { path: 'name' } },
      { id: 'meta', component: 'Text', variant: 'caption', text: { call: 'formatString', args: { value: '${category} · ${price}' } } },
      { id: 'add', component: 'Button', variant: 'primary', child: 'add_label', action: { event: { name: 'add_to_cart', context: { product: { path: 'name' } } } } },
      { id: 'add_label', component: 'Text', text: 'Add to cart' },
      { id: 'weird', component: 'Hologram' },
      { id: 'img', component: 'Image', url: 'javascript:alert(1)' },
    ].map(c => [c.id, c]),
  ),
  dataModel: {
    products: [
      { name: 'Trail Jacket', category: 'outerwear', price: '$189' },
      { name: 'Trail Stove', category: 'camp', price: '$69' },
    ],
  },
});

describe('A2UISurface', () => {
  it('renders a templated list with bound and formatted text', () => {
    render(<A2UISurface surface={productSurface()} />);
    expect(screen.getByText('Trail Jacket').tagName).toBe('H4');
    expect(screen.getByText('camp · $69')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Add to cart' })).toHaveLength(2);
  });

  it('fires an event action with context resolved against the item scope', () => {
    const onAction = vi.fn();
    render(<A2UISurface surface={productSurface()} onAction={onAction} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Add to cart' })[1]);
    expect(onAction).toHaveBeenCalledTimes(1);
    const [action, label] = onAction.mock.calls[0];
    expect(action).toMatchObject({ name: 'add_to_cart', surfaceId: 'products-1', sourceComponentId: 'add', context: { product: 'Trail Stove' } });
    expect(typeof action.timestamp).toBe('string');
    expect(label).toBe('Add to cart · Trail Stove');
  });

  it('writes TextField input back through onDataChange', () => {
    const onDataChange = vi.fn();
    const surface: SurfaceState = {
      surfaceId: 's', catalogId: BASIC_CATALOG_ID, dataModel: { form: { email: '' } },
      components: { root: { id: 'root', component: 'TextField', label: 'Email', value: { path: '/form/email' } } },
    };
    render(<A2UISurface surface={surface} onDataChange={onDataChange} />);
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'a@b.c' } });
    expect(onDataChange).toHaveBeenCalledWith('s', '/form/email', 'a@b.c');
  });

  it('skips unknown components, unsafe images and missing/cyclic children', () => {
    const surface: SurfaceState = {
      surfaceId: 's', catalogId: BASIC_CATALOG_ID, dataModel: {},
      components: {
        root: { id: 'root', component: 'Column', children: ['weird', 'img', 'missing', 'loop', 'ok'] },
        weird: { id: 'weird', component: 'Hologram' },
        img: { id: 'img', component: 'Image', url: 'javascript:alert(1)' },
        loop: { id: 'loop', component: 'Card', child: 'loop' },
        ok: { id: 'ok', component: 'Text', text: 'still here' },
      },
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { container } = render(<A2UISurface surface={surface} />);
    expect(screen.getByText('still here')).toBeTruthy();
    expect(container.querySelector('img')).toBeNull();
    warn.mockRestore();
  });
});

// ---- helpers for the component tests below ---------------------------------

const surfaceOf = (components: any[], dataModel: any = {}): SurfaceState => ({
  surfaceId: 's',
  catalogId: BASIC_CATALOG_ID,
  dataModel,
  components: Object.fromEntries(components.map(c => [c.id, c])),
});

describe('A2UISurface ChoicePicker', () => {
  const options = [{ label: 'Small', value: 's' }, { label: 'Medium', value: 'm' }, { label: { path: '/lbl' }, value: 'l' }];

  it('renders a mutually exclusive picker as radios and writes a one-item array', () => {
    const onDataChange = vi.fn();
    const surface = surfaceOf([{ id: 'root', component: 'ChoicePicker', label: 'Size', options, value: { path: '/size' } }], { size: ['m'], lbl: 'Large' });
    render(<A2UISurface surface={surface} onDataChange={onDataChange} />);
    expect(screen.getByRole('group', { name: 'Size' })).toBeTruthy();
    const radios = screen.getAllByRole('radio') as HTMLInputElement[];
    expect(radios).toHaveLength(3);
    expect(screen.getByRole('radio', { name: 'Medium' })).toHaveProperty('checked', true);
    expect(screen.getByRole('radio', { name: 'Large' })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: 'Small' }));
    expect(onDataChange).toHaveBeenCalledWith('s', '/size', ['s']);
  });

  it('renders multipleSelection as checkboxes and toggles values in the array', () => {
    const onDataChange = vi.fn();
    const surface = surfaceOf([{ id: 'root', component: 'ChoicePicker', label: 'Extras', variant: 'multipleSelection', options, value: { path: '/x' } }], { x: ['s'], lbl: 'L' });
    render(<A2UISurface surface={surface} onDataChange={onDataChange} />);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Medium' }));
    expect(onDataChange).toHaveBeenLastCalledWith('s', '/x', ['s', 'm']);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Small' }));
    expect(onDataChange).toHaveBeenLastCalledWith('s', '/x', []);
  });

  it('renders chips as toggle buttons (single select can be cleared)', () => {
    const onDataChange = vi.fn();
    const surface = surfaceOf([{ id: 'root', component: 'ChoicePicker', label: 'Size', displayStyle: 'chips', options, value: { path: '/size' } }], { size: ['m'] });
    render(<A2UISurface surface={surface} onDataChange={onDataChange} />);
    const medium = screen.getByRole('button', { name: 'Medium' });
    expect(medium.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Small' }).getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: 'Small' }));
    expect(onDataChange).toHaveBeenLastCalledWith('s', '/size', ['s']);
    fireEvent.click(medium);
    expect(onDataChange).toHaveBeenLastCalledWith('s', '/size', []);
  });

  it('is disabled when the value is a literal, and tolerates a non-array value', () => {
    const onDataChange = vi.fn();
    const surface = surfaceOf([
      { id: 'root', component: 'Column', children: ['a', 'b'] },
      { id: 'a', component: 'ChoicePicker', label: 'Fixed', options: [{ label: 'One', value: '1' }], value: ['1'] },
      { id: 'b', component: 'ChoicePicker', label: 'Odd', options: 'nope', value: { path: '/odd' } },
    ], { odd: 42 });
    render(<A2UISurface surface={surface} onDataChange={onDataChange} />);
    const one = screen.getByRole('radio', { name: 'One' }) as HTMLInputElement;
    expect(one.checked).toBe(true);
    expect(one.disabled).toBe(true);
    expect(screen.getByRole('group', { name: 'Odd' })).toBeTruthy();
  });
});

describe('A2UISurface Slider', () => {
  it('renders a range input with the current value and writes numbers back', () => {
    const onDataChange = vi.fn();
    const surface = surfaceOf([{ id: 'root', component: 'Slider', label: 'Budget', min: 10, max: 500, value: { path: '/budget' } }], { budget: 120 });
    render(<A2UISurface surface={surface} onDataChange={onDataChange} />);
    const input = screen.getByRole('slider', { name: /Budget/ }) as HTMLInputElement;
    expect(input.type).toBe('range');
    expect(input.min).toBe('10');
    expect(input.max).toBe('500');
    expect(input.value).toBe('120');
    expect(screen.getByText('120')).toBeTruthy();
    fireEvent.change(input, { target: { value: '200' } });
    expect(onDataChange).toHaveBeenCalledWith('s', '/budget', 200);
  });

  it('clamps out-of-range and wrong-type values and is disabled when unbound', () => {
    const surface = surfaceOf([
      { id: 'root', component: 'Column', children: ['a', 'b', 'c'] },
      { id: 'a', component: 'Slider', label: 'High', max: 10, value: { path: '/high' } },
      { id: 'b', component: 'Slider', label: 'Junk', max: 10, value: { path: '/junk' } },
      { id: 'c', component: 'Slider', label: 'Fixed', max: 10, value: 4 },
    ], { high: 99, junk: 'abc' });
    render(<A2UISurface surface={surface} />);
    expect((screen.getByRole('slider', { name: /High/ }) as HTMLInputElement).value).toBe('10');
    expect((screen.getByRole('slider', { name: /Junk/ }) as HTMLInputElement).value).toBe('0');
    expect((screen.getByRole('slider', { name: /Fixed/ }) as HTMLInputElement).disabled).toBe(true);
  });
});

describe('A2UISurface DateTimeInput', () => {
  const dt = (props: any, data: any = {}) => surfaceOf([{ id: 'root', component: 'DateTimeInput', label: 'When', ...props }], data);

  it('picks the input type from enableDate/enableTime (neither means date)', () => {
    const { unmount } = render(<A2UISurface surface={dt({ value: { path: '/d' } }, { d: '2026-12-01' })} />);
    expect((screen.getByLabelText('When') as HTMLInputElement).type).toBe('date');
    unmount();
    const r2 = render(<A2UISurface surface={dt({ value: { path: '/d' }, enableTime: true })} />);
    expect((screen.getByLabelText('When') as HTMLInputElement).type).toBe('time');
    r2.unmount();
    render(<A2UISurface surface={dt({ value: { path: '/d' }, enableDate: true, enableTime: true })} />);
    expect((screen.getByLabelText('When') as HTMLInputElement).type).toBe('datetime-local');
  });

  it('shows the bound ISO value, applies min/max and writes changes back', () => {
    const onDataChange = vi.fn();
    render(<A2UISurface onDataChange={onDataChange}
      surface={dt({ value: { path: '/at' }, enableDate: true, enableTime: true, min: '2026-12-01T09:00:00Z' }, { at: '2026-12-02T10:30:00Z' })} />);
    const input = screen.getByLabelText('When') as HTMLInputElement;
    expect(input.value).toBe('2026-12-02T10:30');
    expect(input.min).toBe('2026-12-01T09:00');
    fireEvent.change(input, { target: { value: '2026-12-03T08:15' } });
    expect(onDataChange).toHaveBeenCalledWith('s', '/at', '2026-12-03T08:15');
  });

  it('ignores a bad date string and is read-only when unbound', () => {
    render(<A2UISurface surface={surfaceOf([
      { id: 'root', component: 'Column', children: ['a', 'b'] },
      { id: 'a', component: 'DateTimeInput', label: 'Bad', value: { path: '/bad' } },
      { id: 'b', component: 'DateTimeInput', label: 'Fixed', value: '2026-01-05' },
    ], { bad: 'next tuesday' })} />);
    expect((screen.getByLabelText('Bad') as HTMLInputElement).value).toBe('');
    const fixed = screen.getByLabelText('Fixed') as HTMLInputElement;
    expect(fixed.value).toBe('2026-01-05');
    expect(fixed.readOnly).toBe(true);
  });
});

describe('A2UISurface Tabs', () => {
  const tabsSurface = () => surfaceOf([
    { id: 'root', component: 'Tabs', tabs: [
      { title: 'Specs', child: 'specs' }, { title: { path: '/t2' }, child: 'reviews' }, { title: 'Shipping', child: 'ship' },
    ] },
    { id: 'specs', component: 'Text', text: 'Weight 1.2 kg' },
    { id: 'reviews', component: 'Text', text: 'Great tent' },
    { id: 'ship', component: 'Text', text: 'Ships in 2 days' },
  ], { t2: 'Reviews' });

  it('renders a tablist with the first tab active and only its panel', () => {
    render(<A2UISurface surface={tabsSurface()} />);
    expect(screen.getByRole('tablist')).toBeTruthy();
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map(t => t.textContent)).toEqual(['Specs', 'Reviews', 'Shipping']);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(tabs[0].tabIndex).toBe(0);
    expect(tabs[1].tabIndex).toBe(-1);
    const panel = screen.getByRole('tabpanel');
    expect(panel.getAttribute('aria-labelledby')).toBe(tabs[0].id);
    expect(screen.getByText('Weight 1.2 kg')).toBeTruthy();
    expect(screen.queryByText('Great tent')).toBeNull();
    fireEvent.click(tabs[1]);
    expect(screen.getByText('Great tent')).toBeTruthy();
    expect(screen.queryByText('Weight 1.2 kg')).toBeNull();
  });

  it('moves between tabs with the arrow keys, Home and End', () => {
    render(<A2UISurface surface={tabsSurface()} />);
    const tabs = screen.getAllByRole('tab');
    tabs[0].focus();
    fireEvent.keyDown(tabs[0], { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tabs[1]);
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(tabs[1], { key: 'End' });
    expect(document.activeElement).toBe(tabs[2]);
    fireEvent.keyDown(tabs[2], { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tabs[0]);
    fireEvent.keyDown(tabs[0], { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(tabs[2]);
    expect(screen.getByText('Ships in 2 days')).toBeTruthy();
    fireEvent.keyDown(tabs[2], { key: 'Home' });
    expect(document.activeElement).toBe(tabs[0]);
  });
});

describe('A2UISurface Modal', () => {
  const modalSurface = (trigger: any = { id: 'open', component: 'Button', child: 'open_label', action: { event: { name: 'details' } } }) => surfaceOf([
    { id: 'root', component: 'Modal', trigger: trigger.id, content: 'body' },
    trigger,
    { id: 'open_label', component: 'Text', text: 'Details' },
    { id: 'body', component: 'Column', children: ['copy', 'ok'] },
    { id: 'copy', component: 'Text', text: 'Free returns for 30 days' },
    { id: 'ok', component: 'Button', child: 'ok_label', action: { event: { name: 'ack' } } },
    { id: 'ok_label', component: 'Text', text: 'Got it' },
  ]);

  it('opens the content in a dialog from the trigger and closes it with the close button', () => {
    const onAction = vi.fn();
    render(<A2UISurface surface={modalSurface()} onAction={onAction} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    const trigger = screen.getByRole('button', { name: 'Details' });
    fireEvent.click(trigger);
    expect(onAction).not.toHaveBeenCalled(); // opening the modal replaces the trigger's own action
    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(within(dialog).getByText('Free returns for 30 days')).toBeTruthy();
    expect(dialog.contains(document.activeElement)).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes the dialog after a Button inside it fires an event action', () => {
    const onAction = vi.fn();
    render(<A2UISurface surface={modalSurface()} onAction={onAction} />);
    const trigger = screen.getByRole('button', { name: 'Details' });
    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Got it' }));
    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onAction.mock.calls[0][0].name).toBe('ack');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('closes on Escape and on a backdrop click, but not on a click inside', () => {
    render(<A2UISurface surface={modalSurface()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    fireEvent.click(screen.getByText('Free returns for 30 days'));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(screen.getByRole('dialog').parentElement!);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('makes a non-button trigger keyboard-operable', () => {
    render(<A2UISurface surface={modalSurface({ id: 'open', component: 'Text', text: 'More info' })} />);
    const trigger = screen.getByRole('button', { name: 'More info' });
    expect(trigger.tabIndex).toBe(0);
    fireEvent.keyDown(trigger, { key: 'Enter' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(document.activeElement).toBe(trigger);
    fireEvent.keyDown(trigger, { key: ' ' });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('renders the overlay inside the widget panel, within its shadow root', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });
    const panel = document.createElement('div');
    panel.className = 'bsquare-widget-container';
    const mount = document.createElement('div');
    panel.appendChild(mount);
    shadow.appendChild(panel);
    const { unmount } = render(<A2UISurface surface={modalSurface()} />, { container: mount as any });
    fireEvent.click(within(mount).getByRole('button', { name: 'Details' }));
    const dialog = shadow.querySelector('[role="dialog"]') as HTMLElement;
    expect(dialog).toBeTruthy();
    const overlay = dialog.parentElement!;
    expect(overlay.parentElement).toBe(panel);
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(dialog.contains(shadow.activeElement)).toBe(true);
    unmount();
    host.remove();
  });
});

describe('A2UISurface horizontal List (carousel)', () => {
  const listSurface = (n: number, extra: any = {}) => surfaceOf([
    { id: 'root', component: 'List', direction: 'horizontal', children: { path: '/items', componentId: 'card' }, ...extra },
    { id: 'card', component: 'Card', child: 'name' },
    { id: 'name', component: 'Text', text: { path: 'name' } },
  ], { items: Array.from({ length: n }, (_, i) => ({ name: `Item ${i + 1}` })) });

  it('renders a scroll track with Previous/Next buttons disabled at the ends', () => {
    render(<A2UISurface surface={listSurface(3)} />);
    expect(screen.getAllByText(/Item \d/)).toHaveLength(3);
    const prev = screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement;
    const next = screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement;
    expect(prev.disabled).toBe(true);
    expect(next.disabled).toBe(false);
    fireEvent.click(next);
    expect(prev.disabled).toBe(false);
    fireEvent.click(next);
    expect(next.disabled).toBe(true);
    fireEvent.click(prev);
    fireEvent.click(prev);
    expect(prev.disabled).toBe(true);
  });

  it('scrolls the track by one item when the layout is available', () => {
    const { container } = render(<A2UISurface surface={listSurface(3)} />);
    const track = container.querySelector('.a2ui-carousel-track') as HTMLElement;
    const items = Array.from(track.children) as HTMLElement[];
    Object.defineProperty(track, 'clientWidth', { configurable: true, value: 300 });
    Object.defineProperty(track, 'scrollWidth', { configurable: true, value: 800 });
    items.forEach((el, i) => Object.defineProperty(el, 'offsetLeft', { configurable: true, value: i * 260 }));
    const scrollTo = vi.fn();
    (track as any).scrollTo = scrollTo;
    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ left: 260 }));
    track.scrollLeft = 500;
    fireEvent.scroll(track);
    expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Previous' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('renders no buttons for zero or one child, and honours align', () => {
    const { unmount, container } = render(<A2UISurface surface={listSurface(1, { align: 'center' })} />);
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    expect((container.querySelector('.a2ui-list') as HTMLElement).style.alignItems).toBe('center');
    unmount();
    render(<A2UISurface surface={listSurface(0)} />);
    expect(screen.queryByRole('button', { name: 'Previous' })).toBeNull();
  });

  it('honours align on the carousel track and leaves vertical lists unchanged', () => {
    const { container, unmount } = render(<A2UISurface surface={listSurface(3, { align: 'start' })} />);
    expect((container.querySelector('.a2ui-carousel-track') as HTMLElement).style.alignItems).toBe('flex-start');
    unmount();
    const v = render(<A2UISurface surface={listSurface(3, { direction: 'vertical' })} />);
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    expect(v.container.querySelector('.a2ui-carousel-track')).toBeNull();
    expect((v.container.querySelector('.a2ui-list') as HTMLElement).style.flexDirection).toBe('column');
  });
});

describe('A2UISurface Rating (BSquare extension)', () => {
  it('renders read-only stars with half-star precision and a count', () => {
    const { container } = render(<A2UISurface surface={surfaceOf(
      [{ id: 'root', component: 'Rating', value: { path: '/r' }, count: { path: '/n' } }], { r: 4.5, n: 128 })} />);
    const img = screen.getByRole('img', { name: '4.5 out of 5' });
    expect(img.querySelectorAll('.a2ui-star')).toHaveLength(5);
    expect(img.querySelectorAll('.a2ui-star-full')).toHaveLength(4);
    expect(img.querySelectorAll('.a2ui-star-half')).toHaveLength(1);
    expect(screen.getByText('(128)')).toBeTruthy();
    expect(container.querySelector('button, input')).toBeNull();
  });

  it('clamps to 0..max, rounds the stars to halves and honours max', () => {
    render(<A2UISurface surface={surfaceOf([
      { id: 'root', component: 'Column', children: ['a', 'b', 'c'] },
      { id: 'a', component: 'Rating', value: 9 },
      { id: 'b', component: 'Rating', value: -2 },
      { id: 'c', component: 'Rating', value: 3.3, max: 10 },
    ])} />);
    expect(screen.getByRole('img', { name: '5 out of 5' })).toBeTruthy();
    expect(screen.getByRole('img', { name: '0 out of 5' })).toBeTruthy();
    const ten = screen.getByRole('img', { name: '3.3 out of 10' });
    expect(ten.querySelectorAll('.a2ui-star')).toHaveLength(10);
    expect(ten.querySelectorAll('.a2ui-star-full')).toHaveLength(3);
    expect(ten.querySelectorAll('.a2ui-star-half')).toHaveLength(1);
  });

  it('renders nothing for a non-numeric value', () => {
    const { container } = render(<A2UISurface surface={surfaceOf([
      { id: 'root', component: 'Column', children: ['a', 'b'] },
      { id: 'a', component: 'Rating', value: 'great' },
      { id: 'b', component: 'Rating', value: { path: '/missing' } },
    ])} />);
    expect(screen.queryByRole('img')).toBeNull();
    expect(container.querySelector('.a2ui-rating')).toBeNull();
  });
});

describe('A2UISurface Stepper (BSquare extension)', () => {
  it('steps a bound number with Decrease/Increase, disabled at the bounds', () => {
    const onDataChange = vi.fn();
    const surface = surfaceOf([{ id: 'root', component: 'Stepper', label: 'Quantity', max: 3, value: { path: '/qty' } }], { qty: 1 });
    const { rerender } = render(<A2UISurface surface={surface} onDataChange={onDataChange} />);
    expect(screen.getByRole('group', { name: 'Quantity' })).toBeTruthy();
    const dec = screen.getByRole('button', { name: 'Decrease' }) as HTMLButtonElement;
    const inc = screen.getByRole('button', { name: 'Increase' }) as HTMLButtonElement;
    expect(dec.disabled).toBe(true); // min defaults to 1
    fireEvent.click(inc);
    expect(onDataChange).toHaveBeenCalledWith('s', '/qty', 2);
    rerender(<A2UISurface surface={{ ...surface, dataModel: { qty: 3 } }} onDataChange={onDataChange} />);
    expect(screen.getByText('3')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Increase' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Decrease' }));
    expect(onDataChange).toHaveBeenLastCalledWith('s', '/qty', 2);
  });

  it('honours step and min, clamps bad values and is disabled when unbound', () => {
    const onDataChange = vi.fn();
    render(<A2UISurface onDataChange={onDataChange} surface={surfaceOf([
      { id: 'root', component: 'Column', children: ['a', 'b', 'c'] },
      { id: 'a', component: 'Stepper', label: 'Weight', min: 0, step: 0.5, value: { path: '/w' } },
      { id: 'b', component: 'Stepper', label: 'Junk', value: { path: '/junk' } },
      { id: 'c', component: 'Stepper', label: 'Fixed', value: 2 },
    ], { w: 0.5, junk: 'lots' })} />);
    const weight = within(screen.getByRole('group', { name: 'Weight' }));
    fireEvent.click(weight.getByRole('button', { name: 'Increase' }));
    expect(onDataChange).toHaveBeenLastCalledWith('s', '/w', 1);
    fireEvent.click(weight.getByRole('button', { name: 'Decrease' }));
    expect(onDataChange).toHaveBeenLastCalledWith('s', '/w', 0);
    expect(within(screen.getByRole('group', { name: 'Junk' })).getByText('1')).toBeTruthy();
    const fixed = within(screen.getByRole('group', { name: 'Fixed' }));
    expect((fixed.getByRole('button', { name: 'Increase' }) as HTMLButtonElement).disabled).toBe(true);
    expect((fixed.getByRole('button', { name: 'Decrease' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps a quantity per templated card and a sibling Button sends it', () => {
    const onAction = vi.fn();
    const initial = surfaceOf([
      { id: 'root', component: 'List', children: { path: '/products', componentId: 'card' } },
      { id: 'card', component: 'Row', children: ['name', 'qty', 'add'] },
      { id: 'name', component: 'Text', text: { path: 'name' } },
      { id: 'qty', component: 'Stepper', value: { path: 'qty' } },
      { id: 'add', component: 'Button', child: 'add_label', action: { event: { name: 'add_to_cart', context: { product: { path: 'name' }, quantity: { path: 'qty' } } } } },
      { id: 'add_label', component: 'Text', text: 'Add' },
    ], { products: [{ name: 'Tent', qty: 1 }, { name: 'Stove', qty: 1 }] });
    const Harness = () => {
      const [surface, setSurface] = React.useState(initial);
      return <A2UISurface surface={surface} onAction={onAction}
        onDataChange={(_, path, value) => setSurface(s => ({ ...s, dataModel: setAtPointer(s.dataModel, path, value) }))} />;
    };
    render(<Harness />);
    const increase = screen.getAllByRole('button', { name: 'Increase' });
    fireEvent.click(increase[1]);
    fireEvent.click(increase[1]);
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[1]);
    expect(onAction.mock.calls[0][0].context).toEqual({ product: 'Stove', quantity: 3 });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]);
    expect(onAction.mock.calls[1][0].context).toEqual({ product: 'Tent', quantity: 1 });
  });
});

// ---- Fix round 1 (review findings) ------------------------------------------

describe('fix round 1: R1 labelOf cycles', () => {
  it('renders a Modal whose trigger is a self-referencing Row quickly', () => {
    const surface = surfaceOf([
      { id: 'root', component: 'Modal', trigger: 'loop', content: 'ok' },
      { id: 'loop', component: 'Row', children: ['loop', 'loop', 'loop'] },
      { id: 'ok', component: 'Text', text: 'fine' },
    ]);
    const t0 = performance.now();
    render(<A2UISurface surface={surface} />);
    expect(performance.now() - t0).toBeLessThan(100);
  });

  it('labels a clicked button whose subtree is cyclic without hanging', () => {
    const onAction = vi.fn();
    render(<A2UISurface onAction={onAction} surface={surfaceOf([
      { id: 'root', component: 'Button', child: 'row', action: { event: { name: 'go' } } },
      { id: 'row', component: 'Row', children: ['t', 'row', 'row', 'row'] },
      { id: 't', component: 'Text', text: 'Go' },
    ])} />);
    const t0 = performance.now();
    fireEvent.click(screen.getByRole('button'));
    expect(performance.now() - t0).toBeLessThan(100);
    expect(onAction.mock.calls[0][1]).toBe('Go');
  });
});

const modalWith = (content: any[], trigger: any = { id: 'open', component: 'Button', child: 'open_label', action: { event: { name: 'details' } } }) => surfaceOf([
  { id: 'root', component: 'Modal', trigger: trigger.id, content: 'body' },
  trigger,
  { id: 'open_label', component: 'Text', text: 'Details' },
  ...content,
]);

/** Mount the surface inside a fake widget panel with a header and an input (like ChatInterface). */
function mountInPanel(surface: SurfaceState, props: any = {}) {
  const panel = document.createElement('div');
  panel.className = 'bsquare-widget-container';
  const header = document.createElement('div');
  header.className = 'bsquare-widget-header';
  const already = document.createElement('div');
  already.setAttribute('inert', '');
  const chat = document.createElement('div');
  const input = document.createElement('input');
  input.setAttribute('aria-label', 'Message');
  const mount = document.createElement('div');
  chat.append(mount, input);
  panel.append(header, already, chat);
  document.body.appendChild(panel);
  const r = render(<A2UISurface surface={surface} {...props} />, { container: mount as any });
  return { ...r, panel, header, already, chat, input, cleanup: () => { r.unmount(); panel.remove(); } };
}

describe('fix round 1: R2 Modal containment', () => {
  const content = [
    { id: 'body', component: 'Column', children: ['copy', 'size'] },
    { id: 'copy', component: 'Text', text: 'Pick a size' },
    { id: 'size', component: 'ChoicePicker', label: 'Size', options: [{ label: 'S', value: 's' }, { label: 'M', value: 'm' }, { label: 'L', value: 'l' }], value: { path: '/size' } },
  ];

  it('makes the rest of the panel inert while open and restores it exactly on close', () => {
    const m = mountInPanel(modalWith(content), { onDataChange: () => {} });
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    expect(m.header.hasAttribute('inert')).toBe(true);
    expect(m.chat.hasAttribute('inert')).toBe(true);
    const overlay = screen.getByRole('dialog').parentElement!;
    expect(overlay.hasAttribute('inert')).toBe(false);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(m.header.hasAttribute('inert')).toBe(false);
    expect(m.chat.hasAttribute('inert')).toBe(false);
    expect(m.already.hasAttribute('inert')).toBe(true); // was inert before: left alone
    m.cleanup();
  });

  it('restores inert on unmount while open', () => {
    const m = mountInPanel(modalWith(content));
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    m.unmount();
    expect(m.header.hasAttribute('inert')).toBe(false);
    expect(m.chat.hasAttribute('inert')).toBe(false);
    expect(m.already.hasAttribute('inert')).toBe(true);
    m.panel.remove();
  });

  it('closes on Escape wherever focus is', () => {
    const m = mountInPanel(modalWith(content));
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    m.cleanup();
  });

  it('cycles Tab inside the dialog: from the container, through one stop per radio group, both ways', () => {
    const m = mountInPanel(modalWith(content), { onDataChange: () => {} });
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const dialog = screen.getByRole('dialog');
    const close = within(dialog).getByRole('button', { name: 'Close' });
    // The size radios are named S/M/L; none checked -> the first radio is the group's stop.
    const radioS = within(dialog).getByRole('radio', { name: 'S' });
    dialog.focus();
    fireEvent.keyDown(dialog, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(radioS);
    fireEvent.keyDown(radioS, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(close, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(radioS);
    dialog.focus();
    fireEvent.keyDown(dialog, { key: 'Tab' });
    expect(document.activeElement).toBe(close);
    m.cleanup();
  });

  it('uses the checked radio as the group stop and skips tabindex=-1 elements', () => {
    const surface = modalWith([
      { id: 'body', component: 'Column', children: ['size', 'tabs'] },
      { id: 'size', component: 'ChoicePicker', label: 'Size', options: [{ label: 'S', value: 's' }, { label: 'M', value: 'm' }, { label: 'L', value: 'l' }], value: { path: '/size' } },
      { id: 'tabs', component: 'Tabs', tabs: [{ title: 'One', child: 't1' }, { title: 'Two', child: 't2' }] },
      { id: 't1', component: 'Text', text: 'first' },
      { id: 't2', component: 'Text', text: 'second' },
    ]);
    surface.dataModel = { size: ['m'] };
    const m = mountInPanel(surface, { onDataChange: () => {} });
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const dialog = screen.getByRole('dialog');
    const close = within(dialog).getByRole('button', { name: 'Close' });
    expect(document.activeElement).toBe(within(dialog).getByRole('radio', { name: 'M' })); // first control in content
    const radioM = within(dialog).getByRole('radio', { name: 'M' });
    const tabOne = within(dialog).getByRole('tab', { name: 'One' });
    const panel = within(dialog).getByRole('tabpanel');
    const seen: Element[] = [];
    for (let i = 0; i < 4; i++) {
      fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
      seen.push(document.activeElement!);
    }
    // M -> tab One -> its panel -> Close -> back to M. Tab "Two" (tabindex=-1) and S/L are never stops.
    expect(seen).toEqual([tabOne, panel, close, radioM]);
    m.cleanup();
  });

  it('pulls focus back into the dialog when something outside takes it', () => {
    const m = mountInPanel(modalWith(content));
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    m.input.focus(); // e.g. the chat composer auto-focusing after a reply
    expect(screen.getByRole('dialog').contains(document.activeElement)).toBe(true);
    m.cleanup();
  });

  it('moves focus in once per open, not again when the surface updates', () => {
    const surface = modalWith([
      { id: 'body', component: 'Column', children: ['a', 'b'] },
      { id: 'a', component: 'Button', child: 'a_l', action: { functionCall: { call: 'openUrl', args: { url: 'https://example.com' } } } },
      { id: 'a_l', component: 'Text', text: 'First' },
      { id: 'b', component: 'Text', text: { path: '/note' } },
    ]);
    surface.dataModel = { note: 'one' };
    const { rerender } = render(<A2UISurface surface={surface} />);
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const close = within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' });
    close.focus();
    rerender(<A2UISurface surface={{ ...surface, dataModel: { note: 'two' }, components: { ...surface.components } }} />);
    expect(screen.getByText('two')).toBeTruthy();
    expect(document.activeElement).toBe(close);
  });
});

describe('fix round 1: R3 Modal trigger', () => {
  const body = [{ id: 'body', component: 'Text', text: 'Inside' }];

  it('renders no trigger wrapper (and no tab stop) while the trigger component is missing', () => {
    const { container } = render(<A2UISurface surface={surfaceOf([{ id: 'root', component: 'Modal', trigger: 'nope', content: 'body' }, ...body])} />);
    expect(container.querySelector('.a2ui-modal-trigger')).toBeNull();
    expect(container.querySelector('[tabindex]')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('a trigger without controls is the control, named by its text or "Open details"', () => {
    const { unmount } = render(<A2UISurface surface={surfaceOf([
      { id: 'root', component: 'Modal', trigger: 'pic', content: 'body' },
      { id: 'pic', component: 'Image', url: 'https://example.com/a.png' },
      ...body,
    ])} />);
    const t = screen.getByRole('button', { name: 'Open details' });
    expect(t.tabIndex).toBe(0);
    fireEvent.keyDown(t, { key: 'Enter' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    unmount();
  });

  it('does not run an openUrl action on the trigger Button', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    render(<A2UISurface surface={surfaceOf([
      { id: 'root', component: 'Modal', trigger: 'terms', content: 'body' },
      { id: 'terms', component: 'Button', child: 'terms_l', variant: 'borderless', action: { functionCall: { call: 'openUrl', args: { url: 'https://example.com/terms' } } } },
      { id: 'terms_l', component: 'Text', text: 'Terms' },
      ...body,
    ])} />);
    fireEvent.click(screen.getByRole('button', { name: 'Terms' }));
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
    open.mockRestore();
  });
});

describe('fix round 2: T2 a non-Button Modal trigger is exactly one control', () => {
  const body = [{ id: 'body', component: 'Text', text: 'Inside' }];
  const triggerSurface = (trigger: any[], data: any = {}) => surfaceOf([
    { id: 'root', component: 'Modal', trigger: 'open', content: 'body' }, ...trigger, ...body,
  ], data);

  it('a trigger holding a Button: the wrapper is the button, its content is inert, a click inside opens the dialog', () => {
    const onAction = vi.fn();
    const { container } = render(<A2UISurface onAction={onAction} surface={triggerSurface([
      { id: 'open', component: 'Row', children: ['title', 'btn'] },
      { id: 'title', component: 'Text', text: 'Tent' },
      { id: 'btn', component: 'Button', child: 'btn_l', action: { event: { name: 'buy' } } },
      { id: 'btn_l', component: 'Text', text: 'Info' },
    ])} />);
    const wrapper = container.querySelector('.a2ui-modal-trigger') as HTMLElement;
    expect(wrapper.getAttribute('role')).toBe('button');
    expect(wrapper.tabIndex).toBe(0);
    expect(wrapper.getAttribute('aria-label')).toBe('Tent Info');
    const inner = wrapper.querySelector('.a2ui-modal-trigger-content') as HTMLElement;
    expect(inner.hasAttribute('inert')).toBe(true);
    expect(inner.contains(container.querySelector('button.a2ui-button'))).toBe(true);
    fireEvent.click(container.querySelector('button.a2ui-button')!);
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Close' }));
    expect(document.activeElement).toBe(wrapper);
  });

  it('a trigger holding only disabled controls still has a keyboard tab stop that opens the dialog', () => {
    const { container } = render(<A2UISurface surface={triggerSurface([
      { id: 'open', component: 'Card', child: 'st' },
      { id: 'st', component: 'Stepper', label: 'Qty', value: 2 },
    ])} />);
    const wrapper = container.querySelector('.a2ui-modal-trigger') as HTMLElement;
    expect(wrapper.getAttribute('role')).toBe('button');
    expect(wrapper.tabIndex).toBe(0);
    wrapper.focus();
    fireEvent.keyDown(wrapper, { key: 'Enter' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(document.activeElement).toBe(wrapper);
  });

  it('controls inside a trigger can not take focus or write data, even without native inert', () => {
    const onDataChange = vi.fn();
    const { container } = render(<A2UISurface onDataChange={onDataChange} surface={triggerSurface([
      { id: 'open', component: 'Column', children: ['vol', 'name'] },
      { id: 'vol', component: 'Slider', label: 'Volume', max: 10, value: { path: '/vol' } },
      { id: 'name', component: 'TextField', label: 'Name', value: { path: '/name' } },
    ], { vol: 5, name: 'abc' })} />);
    const wrapper = container.querySelector('.a2ui-modal-trigger') as HTMLElement;
    const slider = container.querySelector('input[type=range]') as HTMLInputElement;
    const text = container.querySelector('input[type=text]') as HTMLInputElement;
    slider.focus();
    expect(document.activeElement).toBe(wrapper);
    fireEvent.change(slider, { target: { value: '6' } });
    fireEvent.change(text, { target: { value: 'abcz' } });
    expect(onDataChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a Button trigger is still the control itself (no wrapper role, no inert content)', () => {
    const { container } = render(<A2UISurface surface={modalWith(body)} />);
    const wrapper = container.querySelector('.a2ui-modal-trigger') as HTMLElement;
    expect(wrapper.getAttribute('role')).toBeNull();
    expect(wrapper.hasAttribute('tabindex')).toBe(false);
    expect(container.querySelector('[inert]')).toBeNull();
  });
});

/** Holds the surface in state and applies onDataChange like useAGUI does; counts writes. */
function liveSurface(initial: SurfaceState, onAction = vi.fn()) {
  const writes: any[] = [];
  const Harness = () => {
    const [s, set] = React.useState(initial);
    return <A2UISurface surface={s} onAction={onAction}
      onDataChange={(_, p, v) => { writes.push([p, v]); set(x => ({ ...x, dataModel: setAtPointer(x.dataModel, p, v) })); }} />;
  };
  return { ...render(<Harness />), writes, onAction };
}

describe('fix round 2: T1 Stepper shows the bound value, writes only on a press (or min once on mount)', () => {
  it('writes min once on mount for a missing or non-number value, and never for a finite number', () => {
    const onDataChange = vi.fn();
    const surface = surfaceOf([
      { id: 'root', component: 'Column', children: ['hi', 'missing', 'junk', 'ok'] },
      { id: 'hi', component: 'Stepper', max: 9, value: { path: '/hi' } },
      { id: 'missing', component: 'Stepper', value: { path: '/missing' } },
      { id: 'junk', component: 'Stepper', min: 2, value: { path: '/junk' } },
      { id: 'ok', component: 'Stepper', value: { path: '/ok' } },
    ], { hi: 20, junk: 'lots', ok: 3 });
    const { rerender } = render(<A2UISurface surface={surface} onDataChange={onDataChange} />);
    expect(onDataChange.mock.calls).toEqual([['s', '/missing', 1], ['s', '/junk', 2]]);
    rerender(<A2UISurface surface={{ ...surface, dataModel: { hi: 20, junk: 'still bad', ok: 'now bad' } }} onDataChange={onDataChange} />);
    expect(onDataChange).toHaveBeenCalledTimes(2); // later renders never write
  });

  it('shows an out-of-range value as it is; + is disabled above max and − brings it into range', () => {
    const { writes } = liveSurface(surfaceOf([{ id: 'root', component: 'Stepper', label: 'Qty', max: 9, value: { path: '/qty' } }], { qty: 20 }));
    expect(within(screen.getByRole('group', { name: 'Qty' })).getByText('20')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Increase' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Decrease' }));
    expect(writes).toEqual([['/qty', 9]]);
    expect(screen.getByText('9')).toBeTruthy();
  });

  it('brings a value below min up with one + press, and − is disabled there', () => {
    const { writes } = liveSurface(surfaceOf([{ id: 'root', component: 'Stepper', label: 'Qty', min: 1, max: 9, value: { path: '/qty' } }], { qty: -3 }));
    expect(screen.getByText('-3')).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Decrease' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Increase' }));
    expect(writes).toEqual([['/qty', 1]]);
  });

  it('sends what it shows: a sibling Button gets the displayed out-of-range quantity', () => {
    const { onAction } = liveSurface(surfaceOf([
      { id: 'root', component: 'Row', children: ['qty', 'add'] },
      { id: 'qty', component: 'Stepper', max: 9, value: { path: '/qty' } },
      { id: 'add', component: 'Button', child: 'l', action: { event: { name: 'add', context: { quantity: { path: '/qty' } } } } },
      { id: 'l', component: 'Text', text: 'Add' },
    ], { qty: 20 }));
    expect(screen.getByText('20')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(onAction.mock.calls[0][0].context).toEqual({ quantity: 20 });
  });

  it('two Steppers on one path with disjoint bounds settle with zero writes', async () => {
    const { writes } = liveSurface(surfaceOf([
      { id: 'root', component: 'Column', children: ['a', 'b'] },
      { id: 'a', component: 'Stepper', label: 'A', min: 1, max: 5, value: { path: '/x' } },
      { id: 'b', component: 'Stepper', label: 'B', min: 10, max: 20, value: { path: '/x' } },
    ], { x: 7 }));
    await new Promise(r => setTimeout(r, 50));
    expect(writes).toEqual([]);
    expect(within(screen.getByRole('group', { name: 'A' })).getByText('7')).toBeTruthy();
    expect(within(screen.getByRole('group', { name: 'B' })).getByText('7')).toBeTruthy();
  });

  it('a TextField on the same path can be cleared without the Stepper snapping it back', async () => {
    const { writes } = liveSurface(surfaceOf([
      { id: 'root', component: 'Column', children: ['tf', 'st'] },
      { id: 'tf', component: 'TextField', label: 'Quantity text', value: { path: '/qty' } },
      { id: 'st', component: 'Stepper', label: 'Qty', min: 1, max: 9, value: { path: '/qty' } },
    ], { qty: 3 }));
    fireEvent.change(screen.getByLabelText('Quantity text'), { target: { value: '' } });
    await new Promise(r => setTimeout(r, 50));
    expect((screen.getByLabelText('Quantity text') as HTMLInputElement).value).toBe('');
    expect(writes).toEqual([['/qty', '']]);
  });

  it('a card whose quantity is missing sends min when its button is pressed', () => {
    const { onAction } = liveSurface(surfaceOf([
      { id: 'root', component: 'List', children: { path: '/products', componentId: 'card' } },
      { id: 'card', component: 'Row', children: ['qty', 'add'] },
      { id: 'qty', component: 'Stepper', min: 2, value: { path: 'qty' } },
      { id: 'add', component: 'Button', child: 'l', action: { event: { name: 'add', context: { product: { path: 'name' }, quantity: { path: 'qty' } } } } },
      { id: 'l', component: 'Text', text: 'Add' },
    ], { products: [{ name: 'Tent' }, { name: 'Stove', qty: 4 }] }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]);
    expect(onAction.mock.calls[0][0].context).toEqual({ product: 'Tent', quantity: 2 });
    fireEvent.click(screen.getAllByRole('button', { name: 'Add' })[1]);
    expect(onAction.mock.calls[1][0].context).toEqual({ product: 'Stove', quantity: 4 });
  });
});

describe('fix round 1: R6 Stepper', () => {
  it('steps exactly: keeps the value\'s fraction, handles tiny and scientific steps, falls back to 1', () => {
    const onDataChange = vi.fn();
    render(<A2UISurface onDataChange={onDataChange} surface={surfaceOf([
      { id: 'root', component: 'Column', children: ['frac', 'tiny', 'dec', 'bad', 'neg'] },
      { id: 'frac', component: 'Stepper', label: 'Frac', min: 0, step: 1, value: { path: '/frac' } },
      { id: 'tiny', component: 'Stepper', label: 'Tiny', min: 0, step: 1e-7, value: { path: '/tiny' } },
      { id: 'dec', component: 'Stepper', label: 'Dec', min: 0, step: 0.1, value: { path: '/dec' } },
      { id: 'bad', component: 'Stepper', label: 'Bad', min: 0, step: 'abc', value: { path: '/bad' } },
      { id: 'neg', component: 'Stepper', label: 'Neg', min: 0, step: -2, value: { path: '/neg' } },
    ], { frac: 2.5, tiny: 0, dec: 0.2, bad: 4, neg: 4 })} />);
    const inc = (name: string) => fireEvent.click(within(screen.getByRole('group', { name })).getByRole('button', { name: 'Increase' }));
    const dec = (name: string) => fireEvent.click(within(screen.getByRole('group', { name })).getByRole('button', { name: 'Decrease' }));
    inc('Frac'); expect(onDataChange).toHaveBeenLastCalledWith('s', '/frac', 3.5);
    dec('Frac'); expect(onDataChange).toHaveBeenLastCalledWith('s', '/frac', 1.5);
    inc('Tiny'); expect(onDataChange).toHaveBeenLastCalledWith('s', '/tiny', 1e-7);
    inc('Dec'); expect(onDataChange).toHaveBeenLastCalledWith('s', '/dec', 0.3);
    inc('Bad'); expect(onDataChange).toHaveBeenLastCalledWith('s', '/bad', 5);
    inc('Neg'); expect(onDataChange).toHaveBeenLastCalledWith('s', '/neg', 5);
  });
});

describe('fix round 1: R7 strict date/time parsing', () => {
  it('accepts anchored ISO 8601 / RFC 3339 shapes only', async () => {
    const { toInputValue } = await import('./A2UIInputs');
    expect(toInputValue('2026-12-01t14:30:00Z', 'datetime-local')).toBe('2026-12-01T14:30');
    expect(toInputValue('2026-12-01 09:15', 'datetime-local')).toBe('2026-12-01T09:15');
    expect(toInputValue('2026-12-01T09:15:30.123+02:00', 'time')).toBe('09:15');
    expect(toInputValue('14:30:15.5', 'time')).toBe('14:30');
    expect(toInputValue('2026-12-01', 'datetime-local')).toBe('2026-12-01T00:00');
    expect(toInputValue('2026-12-01T10:00Z', 'date')).toBe('2026-12-01');
    expect(toInputValue('meeting at 14:30 tomorrow', 'time')).toBe('');
    expect(toInputValue('2026-02-31', 'date')).toBe('');
    expect(toInputValue('2026-12-0199', 'date')).toBe('');
    expect(toInputValue('14:3099', 'time')).toBe('');
    expect(toInputValue('25:00', 'time')).toBe('');
    expect(toInputValue('2026-12-01T14:30 later', 'datetime-local')).toBe('');
    expect(toInputValue('2024-02-29', 'date')).toBe('2024-02-29');
    expect(toInputValue('2026-12-01', 'time')).toBe('');
  });

  it('drops an invalid min/max', () => {
    render(<A2UISurface surface={surfaceOf([{ id: 'root', component: 'DateTimeInput', label: 'When', value: { path: '/d' }, min: '2026-02-30', max: '2026-12-31' }], { d: '' })} />);
    const input = screen.getByLabelText('When') as HTMLInputElement;
    expect(input.hasAttribute('min')).toBe(false);
    expect(input.max).toBe('2026-12-31');
  });
});

describe('fix round 1: R8 Slider step', () => {
  const stepOf = (props: any) => {
    const { unmount } = render(<A2UISurface surface={surfaceOf([{ id: 'root', component: 'Slider', label: 'X', value: { path: '/v' }, ...props }], { v: 1 })} />);
    const step = (screen.getByRole('slider') as HTMLInputElement).step;
    unmount();
    return step;
  };
  it('uses whole steps for integer ranges and honours an explicit step', () => {
    expect(stepOf({ min: 1, max: 10 })).toBe('1');
    expect(stepOf({ min: 0, max: 5 })).toBe('1');
    expect(stepOf({ min: 0, max: 1 })).toBe('1');
    expect(stepOf({ min: 0, max: 0.5 })).toBe('0.005');
    expect(stepOf({ min: 0.5, max: 2.5 })).toBe('0.02');
    expect(stepOf({ min: 0, max: 100, step: 5 })).toBe('5');
    expect(stepOf({ min: 0, max: 100, step: -1 })).toBe('1');
  });
});

describe('fix round 1: R9 accessible names without a label', () => {
  it('names unlabelled Slider, DateTimeInput and ChoicePicker and renders no empty label', () => {
    const { container } = render(<A2UISurface surface={surfaceOf([
      { id: 'root', component: 'Column', children: ['s', 'd', 't', 'dt', 'c'] },
      { id: 's', component: 'Slider', max: 10, value: { path: '/v' } },
      { id: 'd', component: 'DateTimeInput', value: { path: '/d' } },
      { id: 't', component: 'DateTimeInput', enableTime: true, value: { path: '/t' } },
      { id: 'dt', component: 'DateTimeInput', enableDate: true, enableTime: true, value: { path: '/dt' } },
      { id: 'c', component: 'ChoicePicker', options: [{ label: 'A', value: 'a' }], value: { path: '/c' } },
    ], { v: 1 })} />);
    expect(screen.getByRole('slider', { name: 'Slider' })).toBeTruthy();
    expect(screen.getByLabelText('Date')).toBeTruthy();
    expect(screen.getByLabelText('Time')).toBeTruthy();
    expect(screen.getByLabelText('Date and time')).toBeTruthy();
    expect(screen.getByRole('group', { name: 'Options' })).toBeTruthy();
    expect(container.querySelector('label:not(.a2ui-choice-option)')).toBeNull();
    for (const el of Array.from(container.querySelectorAll('.a2ui-field-label'))) expect(el.textContent).not.toBe('');
  });
});

describe('fix round 1: R10 Tabs', () => {
  const tabsOf = (n: number) => surfaceOf([
    { id: 'root', component: 'Tabs', tabs: Array.from({ length: n }, (_, i) => ({ title: `T${i}`, child: `c${i}` })) },
    ...Array.from({ length: n }, (_, i) => ({ id: `c${i}`, component: 'Text', text: `content ${i}` })),
  ]);

  it('gives every tab an aria-controls that points at an existing panel; inactive panels are hidden and empty', () => {
    render(<A2UISurface surface={tabsOf(3)} />);
    const tabs = screen.getAllByRole('tab');
    for (const tab of tabs) {
      const panel = document.getElementById(tab.getAttribute('aria-controls') || '');
      expect(panel?.getAttribute('role')).toBe('tabpanel');
      expect(panel?.getAttribute('aria-labelledby')).toBe(tab.id);
    }
    const p1 = document.getElementById(tabs[1].getAttribute('aria-controls')!)!;
    expect(p1.hidden).toBe(true);
    expect(p1.textContent).toBe('');
    fireEvent.click(tabs[1]);
    expect(p1.hidden).toBe(false);
    expect(p1.textContent).toBe('content 1');
  });

  it('renders at most 20 tabs', () => {
    render(<A2UISurface surface={tabsOf(25)} />);
    expect(screen.getAllByRole('tab')).toHaveLength(20);
  });

  it('clamps the active tab when the tab list shrinks (R13)', () => {
    const { rerender } = render(<A2UISurface surface={tabsOf(3)} />);
    fireEvent.click(screen.getAllByRole('tab')[2]);
    rerender(<A2UISurface surface={tabsOf(2)} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs).toHaveLength(2);
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText('content 1')).toBeTruthy();
  });
});

describe('fix round 1: R11 ChoicePicker hardening', () => {
  it('renders at most 100 options with one warning, and drops duplicate values (first wins)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const options = [{ label: 'First', value: 'dup' }, { label: 'Second', value: 'dup' },
      ...Array.from({ length: 150 }, (_, i) => ({ label: `O${i}`, value: `v${i}` }))];
    const surface = surfaceOf([{ id: 'root', component: 'ChoicePicker', label: 'Many', variant: 'multipleSelection', options, value: { path: '/x' } }], { x: [] });
    const { rerender } = render(<A2UISurface surface={surface} />);
    expect(screen.getAllByRole('checkbox')).toHaveLength(100);
    expect(screen.getByRole('checkbox', { name: 'First' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: 'Second' })).toBeNull();
    rerender(<A2UISurface surface={{ ...surface, dataModel: { x: ['v1'] } }} />);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('fix round 1: R12/R13 lists and the Modal fallback', () => {
  it('evaluates the children of a one-child horizontal List once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<A2UISurface surface={surfaceOf([
      { id: 'root', component: 'List', direction: 'horizontal', children: ['x'] },
      { id: 'x', component: 'Hologram' },
    ])} />);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it('renders the overlay inline with the fixed class when there is no widget panel', () => {
    const { container } = render(<A2UISurface surface={modalWith([{ id: 'body', component: 'Text', text: 'Inside' }])} />);
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const overlay = screen.getByRole('dialog').parentElement!;
    expect(overlay.classList.contains('a2ui-modal-overlay')).toBe(true);
    expect(overlay.classList.contains('a2ui-modal-overlay-fixed')).toBe(true);
    expect(container.contains(overlay)).toBe(true);
    fireEvent.click(overlay);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

/** Like mountInPanel, but the panel lives in a shadow root (as in the real widget). */
function mountInShadowPanel(surface: SurfaceState, props: any = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });
  const panel = document.createElement('div');
  panel.className = 'bsquare-widget-container';
  const header = document.createElement('div');
  const chat = document.createElement('div');
  const mount = document.createElement('div');
  chat.appendChild(mount);
  panel.append(header, chat);
  shadow.appendChild(panel);
  const r = render(<A2UISurface surface={surface} {...props} />, { container: mount as any });
  return { ...r, shadow, panel, header, chat, cleanup: () => { r.unmount(); host.remove(); } };
}

const flush = () => new Promise(r => setTimeout(r, 0));

describe('fix round 2: T3 Escape always closes, focus never drops out', () => {
  const stepperModal = () => modalWith([
    { id: 'body', component: 'Column', children: ['st'] },
    { id: 'st', component: 'Stepper', label: 'Qty', min: 1, max: 2, value: { path: '/qty' } },
  ]);

  it('closes on an Escape dispatched on document.body while the dialog is in a shadow root', () => {
    const m = mountInShadowPanel(modalWith([{ id: 'body', component: 'Text', text: 'Inside' }]));
    fireEvent.click(within(m.container).getByRole('button', { name: 'Details' }));
    expect(m.shadow.querySelector('[role=dialog]')).toBeTruthy();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(m.shadow.querySelector('[role=dialog]')).toBeNull();
    m.cleanup();
  });

  it('handles one Escape once even though it reaches both the document and the shadow root', () => {
    const m = mountInShadowPanel(modalWith([{ id: 'body', component: 'Text', text: 'Inside' }]));
    fireEvent.click(within(m.container).getByRole('button', { name: 'Details' }));
    const dialog = m.shadow.querySelector('[role=dialog]') as HTMLElement;
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, cancelable: true });
    const prevent = vi.spyOn(ev, 'preventDefault');
    act(() => { dialog.dispatchEvent(ev); });
    expect(prevent).toHaveBeenCalledTimes(1);
    expect(m.shadow.querySelector('[role=dialog]')).toBeNull();
    m.cleanup();
  });

  it('moves focus to the dialog when the focused control becomes disabled', async () => {
    const state: SurfaceState = stepperModal();
    state.dataModel = { qty: 1 };
    const Harness = () => {
      const [s, set] = React.useState(state);
      return <A2UISurface surface={s} onDataChange={(_, p, v) => set(x => ({ ...x, dataModel: setAtPointer(x.dataModel, p, v) }))} />;
    };
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const dialog = screen.getByRole('dialog');
    const inc = within(dialog).getByRole('button', { name: 'Increase' });
    inc.focus();
    fireEvent.click(inc);
    expect((inc as HTMLButtonElement).disabled).toBe(true);
    await flush();
    expect(document.activeElement).toBe(dialog);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('moves focus to the dialog when the focused control is removed', async () => {
    const surface = modalWith([
      { id: 'body', component: 'Column', children: { path: '/items', componentId: 'item' } },
      { id: 'item', component: 'Button', child: 'item_l', action: { functionCall: { call: 'openUrl', args: { url: 'https://example.com' } } } },
      { id: 'item_l', component: 'Text', text: { path: 'name' } },
    ]);
    surface.dataModel = { items: [{ name: 'One' }] };
    const { rerender } = render(<A2UISurface surface={surface} />);
    fireEvent.click(screen.getByRole('button', { name: 'Details' }));
    const dialog = screen.getByRole('dialog');
    within(dialog).getByRole('button', { name: 'One' }).focus();
    rerender(<A2UISurface surface={{ ...surface, dataModel: { items: [] } }} />);
    await flush();
    expect(document.activeElement).toBe(dialog);
  });
});

describe('fix round 2: T4 nested dialogs', () => {
  const nested = () => surfaceOf([
    { id: 'root', component: 'Modal', trigger: 'openA', content: 'bodyA' },
    { id: 'openA', component: 'Button', child: 'la', action: { event: { name: 'a' } } },
    { id: 'la', component: 'Text', text: 'Open A' },
    { id: 'bodyA', component: 'Column', children: ['textA', 'modalB'] },
    { id: 'textA', component: 'Text', text: 'In A' },
    { id: 'modalB', component: 'Modal', trigger: 'openB', content: 'bodyB' },
    { id: 'openB', component: 'Button', child: 'lb', action: { event: { name: 'b' } } },
    { id: 'lb', component: 'Text', text: 'Open B' },
    { id: 'bodyB', component: 'Column', children: ['textB', 'okB'] },
    { id: 'textB', component: 'Text', text: 'In B' },
    { id: 'okB', component: 'Button', child: 'lok', action: { functionCall: { call: 'openUrl', args: { url: 'https://example.com' } } } },
    { id: 'lok', component: 'Text', text: 'OK B' },
  ]);
  const dialogs = () => screen.queryAllByRole('dialog', { hidden: true });

  it('in the widget panel: Escape closes only the top dialog, focus returns to its trigger, inert is restored exactly', () => {
    const m = mountInPanel(nested());
    fireEvent.click(screen.getByRole('button', { name: 'Open A' }));
    const overlayA = dialogs()[0].parentElement!;
    fireEvent.click(within(dialogs()[0]).getByRole('button', { name: 'Open B' }));
    expect(dialogs()).toHaveLength(2);
    expect(overlayA.hasAttribute('inert')).toBe(true);
    expect(m.header.hasAttribute('inert')).toBe(true);
    const dialogB = dialogs()[1];
    expect(dialogB.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(dialogs()).toHaveLength(1);
    expect(overlayA.hasAttribute('inert')).toBe(false);
    expect(m.header.hasAttribute('inert')).toBe(true);
    expect(document.activeElement).toBe(within(dialogs()[0]).getByRole('button', { name: 'Open B' }));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(dialogs()).toHaveLength(0);
    expect(m.header.hasAttribute('inert')).toBe(false);
    expect(m.chat.hasAttribute('inert')).toBe(false);
    expect(m.already.hasAttribute('inert')).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Open A' }));
    m.cleanup();
  });

  it('only the top dialog traps Tab and pulls focus back', () => {
    const m = mountInPanel(nested());
    fireEvent.click(screen.getByRole('button', { name: 'Open A' }));
    fireEvent.click(within(dialogs()[0]).getByRole('button', { name: 'Open B' }));
    const dialogB = dialogs()[1];
    const seen: Element[] = [];
    for (let i = 0; i < 3; i++) {
      fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
      seen.push(document.activeElement!);
    }
    expect(seen.every(el => dialogB.contains(el))).toBe(true);
    within(dialogs()[0]).getByRole('button', { name: 'Open B' }).focus(); // A's content, behind B
    expect(dialogB.contains(document.activeElement)).toBe(true);
    m.cleanup();
  });

  it('without a panel: opening B makes the rest of A inert, Escape closes B then A, inert is restored', () => {
    const { container } = render(<A2UISurface surface={nested()} />);
    const inertNow = () => Array.from(container.querySelectorAll('*')).filter(el => el.hasAttribute('inert'));
    const initial = inertNow();
    fireEvent.click(screen.getByRole('button', { name: 'Open A' }));
    const dialogA = dialogs()[0];
    const closeA = within(dialogA).getAllByRole('button', { name: 'Close' })[0];
    const withA = inertNow();
    fireEvent.click(within(dialogA).getByRole('button', { name: 'Open B' }));
    expect(dialogs()).toHaveLength(2);
    expect(closeA.closest('[inert]')).toBeTruthy();
    const dialogB = dialogs()[1];
    expect(dialogB.closest('[inert]')).toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(dialogs()).toHaveLength(1);
    expect(closeA.closest('[inert]')).toBeNull();
    expect(inertNow()).toEqual(withA);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(dialogs()).toHaveLength(0);
    expect(inertNow()).toEqual(initial);
  });
});

describe('fix round 2: T5 date limits and offsets', () => {
  it('rejects year 0000 and offsets beyond ±14:00 or with minutes > 59', async () => {
    const { toInputValue } = await import('./A2UIInputs');
    expect(toInputValue('0000-01-01', 'date')).toBe('');
    expect(toInputValue('0000-01-01T10:00', 'datetime-local')).toBe('');
    expect(toInputValue('0001-01-01', 'date')).toBe('0001-01-01');
    expect(toInputValue('9999-12-31', 'date')).toBe('9999-12-31');
    expect(toInputValue('2026-12-01T14:30+99:99', 'datetime-local')).toBe('');
    expect(toInputValue('2026-12-01T14:30+14:01', 'datetime-local')).toBe('');
    expect(toInputValue('2026-12-01T14:30-15', 'datetime-local')).toBe('');
    expect(toInputValue('14:30+05:60', 'time')).toBe('');
    expect(toInputValue('2026-12-01T14:30+14:00', 'datetime-local')).toBe('2026-12-01T14:30');
    expect(toInputValue('2026-12-01T14:30-1200', 'datetime-local')).toBe('2026-12-01T14:30');
    expect(toInputValue('2026-12-01T14:30+05', 'datetime-local')).toBe('2026-12-01T14:30');
    expect(toInputValue('14:30:00.5Z', 'time')).toBe('14:30');
  });
});

describe('fix round 3: inert content is never a Tab stop', () => {
  const nestedCardTrigger = () => surfaceOf([
    { id: 'root', component: 'Modal', trigger: 'openA', content: 'bodyA' },
    { id: 'openA', component: 'Button', child: 'la', action: { event: { name: 'a' } } },
    { id: 'la', component: 'Text', text: 'Open A' },
    { id: 'bodyA', component: 'Column', children: ['modalB', 'openC'] },
    { id: 'modalB', component: 'Modal', trigger: 'cardB', content: 'bodyB' },
    { id: 'cardB', component: 'Card', child: 'fieldB' },
    { id: 'fieldB', component: 'TextField', label: 'Note', value: { path: '/note' } },
    { id: 'bodyB', component: 'Text', text: 'In B' },
    { id: 'openC', component: 'Button', child: 'lc', action: { event: { name: 'c' } } },
    { id: 'lc', component: 'Text', text: 'Open C' },
  ], { note: 'x' });

  it('tabbablesIn skips anything at or under [inert]', () => {
    const box = document.createElement('div');
    box.innerHTML = '<button>a</button><div inert><button>b</button><input></div><button inert>c</button><button>d</button>';
    expect(tabbablesIn(box).map(el => el.textContent || el.tagName)).toEqual(['a', 'd']);
  });

  it('Tab and Shift+Tab move past a nested non-Button Modal trigger', () => {
    render(<A2UISurface surface={nestedCardTrigger()} onDataChange={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open A' }));
    const dialog = screen.getByRole('dialog');
    const wrapperB = dialog.querySelector('.a2ui-modal-trigger') as HTMLElement;
    const openC = within(dialog).getByRole('button', { name: 'Open C' });
    wrapperB.focus();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab' });
    expect(document.activeElement).toBe(openC);
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(wrapperB);
  });
});

describe('fix round 3: Escape in the host page is left to the host page', () => {
  it('an Escape in a host-page field neither closes the dialog nor moves focus, and reaches the host', () => {
    const m = mountInShadowPanel(modalWith([{ id: 'body', component: 'Text', text: 'Inside' }]));
    const field = document.createElement('input');
    document.body.appendChild(field);
    const hostSaw = vi.fn();
    field.addEventListener('keydown', e => hostSaw(e.key, e.defaultPrevented));
    fireEvent.click(within(m.container).getByRole('button', { name: 'Details' }));
    field.focus();
    expect(document.activeElement).toBe(field);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(hostSaw).toHaveBeenCalledWith('Escape', false);
    expect(m.shadow.querySelector('[role=dialog]')).toBeTruthy();
    expect(document.activeElement).toBe(field);
    field.remove();
    m.cleanup();
  });

  it('still closes on an Escape from inside the widget, or with focus on document.body', () => {
    const m = mountInShadowPanel(modalWith([{ id: 'body', component: 'Text', text: 'Inside' }]));
    fireEvent.click(within(m.container).getByRole('button', { name: 'Details' }));
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true, cancelable: true });
    act(() => { (m.shadow.querySelector('.a2ui-modal-close') as HTMLElement).dispatchEvent(ev); });
    expect(m.shadow.querySelector('[role=dialog]')).toBeNull();
    fireEvent.click(within(m.container).getByRole('button', { name: 'Details' }));
    (m.shadow.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(m.shadow.querySelector('[role=dialog]')).toBeNull();
    m.cleanup();
  });
});

describe('fix round 3: a Stepper bound to a numeric string', () => {
  it('shows and steps it as that number, and does not write min on mount', () => {
    const { writes } = liveSurface(surfaceOf([{ id: 'root', component: 'Stepper', label: 'Qty', min: 1, max: 9, value: { path: '/qty' } }], { qty: '5' }));
    expect(within(screen.getByRole('group', { name: 'Qty' })).getByText('5')).toBeTruthy();
    expect(writes).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Increase' }));
    expect(writes).toEqual([['/qty', 6]]);
    fireEvent.click(screen.getByRole('button', { name: 'Decrease' }));
    expect(writes).toEqual([['/qty', 6], ['/qty', 5]]);
  });

  it('still writes min once for a string that is not a number', () => {
    const { writes } = liveSurface(surfaceOf([{ id: 'root', component: 'Stepper', label: 'Qty', min: 2, value: { path: '/qty' } }], { qty: 'five' }));
    expect(writes).toEqual([['/qty', 2]]);
  });
});
