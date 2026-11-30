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
