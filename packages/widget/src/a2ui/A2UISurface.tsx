// Minimal React renderer for the A2UI v0.9.x basic catalog (+ BSquare's `Chart`, `Rating`, `Stepper`).
// Unknown components render nothing; missing child ids are tolerated (streaming).
import React from 'react';
import InlineChart from '../components/InlineChart';
import { A2UICarousel, A2UIModal, A2UITabs } from './A2UIContainers';
import { A2UIChoicePicker, A2UIDateTimeInput, A2UIRating, A2UISlider, A2UIStepper, dateTimeKind, normalizeOptions, toStringList } from './A2UIInputs';
import {
  A2UIAction,
  A2UIComponent,
  SurfaceState,
  absolutePath,
  getAtPointer,
  isBinding,
  isSafeUrl,
  resolveContext,
  resolveDynamic,
} from './surface';

export interface A2UISurfaceProps {
  surface: SurfaceState;
  onAction?: (action: A2UIAction, label?: string) => void;
  onDataChange?: (surfaceId: string, path: string, value: any) => void;
}

const MAX_DEPTH = 24;

const FLEX_JUSTIFY: Record<string, string> = {
  start: 'flex-start', center: 'center', end: 'flex-end', spaceBetween: 'space-between',
  spaceAround: 'space-around', spaceEvenly: 'space-evenly', stretch: 'stretch',
};
const FLEX_ALIGN: Record<string, string> = { start: 'flex-start', center: 'center', end: 'flex-end', stretch: 'stretch' };
const TEXT_TAGS: Record<string, keyof JSX.IntrinsicElements> = { h1: 'h1', h2: 'h2', h3: 'h3', h4: 'h4', h5: 'h5' };

export const A2UISurface: React.FC<A2UISurfaceProps> = ({ surface, onAction, onDataChange }) => {
  const { components, dataModel, surfaceId } = surface;

  const dyn = (v: any, scope?: string) => resolveDynamic(v, dataModel, scope);

  // Plain-text label of a component subtree (used to describe a clicked button in the chat).
  // Each id is visited at most once, so cyclic or heavily shared subtrees cost O(n), not O(k^depth).
  const labelOf = (id: string, scope?: string, depth = 0, seen: Set<string> = new Set()): string => {
    const c = typeof id === 'string' ? components[id] : undefined;
    if (!c || depth > MAX_DEPTH || seen.has(id)) return '';
    seen.add(id);
    if (c.component === 'Text') return String(dyn(c.text, scope) ?? '');
    if (typeof c.child === 'string') return labelOf(c.child, scope, depth + 1, seen);
    if (Array.isArray(c.children)) return c.children.map((k: string) => labelOf(k, scope, depth + 1, seen)).filter(Boolean).join(' ');
    return '';
  };

  const renderChildren = (children: any, scope: string | undefined, depth: number, stack: string[]): React.ReactNode[] => {
    if (Array.isArray(children)) {
      return children.map(cid => render(cid, scope, depth + 1, stack));
    }
    if (children && typeof children === 'object' && typeof children.path === 'string' && typeof children.componentId === 'string') {
      const listPath = absolutePath(children.path, scope);
      const items = getAtPointer(dataModel, listPath);
      if (!Array.isArray(items)) return [];
      return items.map((_, i) => render(children.componentId, `${listPath}/${i}`, depth + 1, stack));
    }
    return [];
  };

  // Write-back callback for a bound value; undefined for a literal (the control is then read-only).
  const writerFor = (value: any, scope?: string): ((v: any) => void) | undefined => {
    if (!isBinding(value)) return undefined;
    const path = absolutePath(value.path, scope);
    return v => onDataChange?.(surfaceId, path, v);
  };
  const str = (v: any, scope?: string): string | undefined => {
    const r = dyn(v, scope);
    return r == null ? undefined : String(r);
  };

  const runAction = (c: A2UIComponent, scope?: string) => {
    const action = c.action;
    if (!action) return;
    if (action.event?.name) {
      const context = resolveContext(action.event.context, dataModel, scope);
      // Chat label, e.g. "Add to cart · Ridgeline 2 Tent"
      const detail = Object.values(context).filter(v => typeof v === 'string' && v).join(', ');
      const label = labelOf(c.id, scope) || action.event.name;
      onAction?.(
        { name: action.event.name, surfaceId, sourceComponentId: c.id, timestamp: new Date().toISOString(), context },
        detail ? `${label} · ${detail}` : label,
      );
    } else if (action.functionCall?.call === 'openUrl') {
      const url = dyn(action.functionCall.args?.url, scope);
      if (isSafeUrl(url, { allowData: false })) window.open(url, '_blank', 'noopener,noreferrer');
    }
  };

  const render = (id: string, scope: string | undefined, depth: number, stack: string[]): React.ReactNode => {
    const c = components[id];
    if (!c || depth > MAX_DEPTH || stack.includes(id)) return null;
    const nextStack = [...stack, id];
    const key = `${id}@${scope ?? ''}`;
    const style: React.CSSProperties = typeof c.weight === 'number' ? { flex: c.weight } : {};

    switch (c.component) {
      case 'Text': {
        const variant = c.variant || 'body';
        const Tag = TEXT_TAGS[variant] || (variant === 'caption' ? 'small' : 'p');
        return <Tag key={key} className={`a2ui-text a2ui-text-${variant}`} style={style}>{String(dyn(c.text, scope) ?? '')}</Tag>;
      }
      case 'Image': {
        const url = dyn(c.url, scope);
        if (!isSafeUrl(url)) return null;
        return (
          <img key={key} src={url} alt={String(dyn(c.description, scope) ?? '')}
            className={`a2ui-image a2ui-image-${c.variant || 'mediumFeature'}`}
            style={{ ...style, objectFit: c.fit === 'scaleDown' ? 'scale-down' : c.fit || 'cover' }} />
        );
      }
      case 'Icon':
        return <span key={key} className="a2ui-icon" style={style}>{String(dyn(c.name, scope) ?? '')}</span>;
      case 'Row':
      case 'Column':
      case 'List': {
        const horizontal = c.component === 'Row' || (c.component === 'List' && c.direction === 'horizontal');
        const kids = renderChildren(c.children, scope, depth, nextStack); // evaluated once
        if (c.component === 'List' && horizontal) {
          // Two or more items: a swipeable carousel with Previous/Next buttons.
          const items = kids.filter(n => n != null);
          if (items.length > 1) return <A2UICarousel key={key} style={style} items={items} alignItems={FLEX_ALIGN[c.align] || 'stretch'} />;
        }
        return (
          <div key={key} className={`a2ui-${c.component.toLowerCase()}`}
            style={{
              ...style,
              display: 'flex',
              flexDirection: horizontal ? 'row' : 'column',
              justifyContent: FLEX_JUSTIFY[c.justify] || 'flex-start',
              alignItems: FLEX_ALIGN[c.align] || 'stretch',
              overflowX: c.component === 'List' && horizontal ? 'auto' : undefined,
            }}>
            {kids}
          </div>
        );
      }
      case 'Tabs': {
        const tabs = (Array.isArray(c.tabs) ? c.tabs : []).filter((t: any) => t && typeof t.child === 'string');
        return (
          <A2UITabs key={key} style={style} titles={tabs.map((t: any) => str(t.title, scope) ?? '')}
            renderPanel={i => render(tabs[i].child, scope, depth + 1, nextStack)} />
        );
      }
      case 'Modal':
        return (
          <A2UIModal key={key} style={style} triggerIsButton={components[c.trigger]?.component === 'Button'}
            getLabel={() => labelOf(c.trigger, scope)}
            trigger={render(c.trigger, scope, depth + 1, nextStack)}
            renderContent={() => render(c.content, scope, depth + 1, nextStack)} />
        );
      case 'Card':
        return <div key={key} className="a2ui-card" style={style}>{render(c.child, scope, depth + 1, nextStack)}</div>;
      case 'Divider':
        return <hr key={key} className={`a2ui-divider a2ui-divider-${c.axis || 'horizontal'}`} />;
      case 'Button':
        return (
          <button key={key} type="button" className={`a2ui-button a2ui-button-${c.variant || 'default'}`} style={style}
            data-a2ui-action={c.action?.event?.name ? 'event' : undefined} onClick={() => runAction(c, scope)}>
            {render(c.child, scope, depth + 1, nextStack)}
          </button>
        );
      case 'TextField': {
        const bound = isBinding(c.value) ? absolutePath(c.value.path, scope) : null;
        const value = String(dyn(c.value, scope) ?? '');
        const onChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
          if (bound) onDataChange?.(surfaceId, bound, c.variant === 'number' ? Number(e.target.value) : e.target.value);
        };
        const label = String(dyn(c.label, scope) ?? '');
        return (
          <label key={key} className="a2ui-field" style={style}>
            <span className="a2ui-field-label">{label}</span>
            {c.variant === 'longText'
              ? <textarea value={value} onChange={onChange} readOnly={!bound} />
              : <input value={value} onChange={onChange} readOnly={!bound}
                  type={c.variant === 'obscured' ? 'password' : c.variant === 'number' ? 'number' : 'text'} />}
          </label>
        );
      }
      case 'CheckBox': {
        const bound = isBinding(c.value) ? absolutePath(c.value.path, scope) : null;
        return (
          <label key={key} className="a2ui-checkbox" style={style}>
            <input type="checkbox" checked={!!dyn(c.value, scope)} readOnly={!bound}
              onChange={e => bound && onDataChange?.(surfaceId, bound, e.target.checked)} />
            <span>{String(dyn(c.label, scope) ?? '')}</span>
          </label>
        );
      }
      case 'ChoicePicker':
        return (
          <A2UIChoicePicker key={key} style={style} label={str(c.label, scope)}
            options={normalizeOptions(c.options, v => dyn(v, scope))} value={toStringList(dyn(c.value, scope))}
            multiple={c.variant === 'multipleSelection'} chips={c.displayStyle === 'chips'}
            onChange={writerFor(c.value, scope)} />
        );
      case 'Slider':
        return (
          <A2UISlider key={key} style={style} label={str(c.label, scope)} min={dyn(c.min, scope)} max={dyn(c.max, scope)} step={dyn(c.step, scope)}
            value={dyn(c.value, scope)} onChange={writerFor(c.value, scope)} />
        );
      case 'DateTimeInput':
        return (
          <A2UIDateTimeInput key={key} style={style} label={str(c.label, scope)} kind={dateTimeKind(c.enableDate, c.enableTime)}
            value={dyn(c.value, scope)} min={dyn(c.min, scope)} max={dyn(c.max, scope)} onChange={writerFor(c.value, scope)} />
        );
      // BSquare extension: inline bar/line chart (see CHART_SPEC.md).
      case 'Chart': {
        const spec = isBinding(c.spec) ? dyn(c.spec, scope) : c.spec;
        return spec ? <div key={key} className="a2ui-chart" style={style}><InlineChart spec={spec} /></div> : null;
      }
      // BSquare extensions: read-only star rating and a − value + quantity stepper.
      case 'Rating':
        return <A2UIRating key={key} style={style} value={dyn(c.value, scope)} max={dyn(c.max, scope)} count={dyn(c.count, scope)} />;
      case 'Stepper':
        return (
          <A2UIStepper key={key} style={style} label={str(c.label, scope)} value={dyn(c.value, scope)}
            min={dyn(c.min, scope)} max={dyn(c.max, scope)} step={dyn(c.step, scope)} onChange={writerFor(c.value, scope)} />
        );
      default:
        console.warn('[a2ui] unsupported component:', c.component);
        return null;
    }
  };

  return <div className="a2ui-surface" data-surface-id={surfaceId}>{render('root', undefined, 0, [])}</div>;
};

export default A2UISurface;
