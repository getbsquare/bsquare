import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import A2UISurface from './A2UISurface';
import { BASIC_CATALOG_ID, SurfaceState } from './surface';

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
