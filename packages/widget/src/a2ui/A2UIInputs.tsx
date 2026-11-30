// A2UI input components (basic catalog ChoicePicker, Slider, DateTimeInput).
// Plain React components: A2UISurface resolves bindings and passes plain values.
// `onChange` is undefined when the value is a literal (unbound): the control is then read-only.
// Bad input (wrong type, out of range, unparseable date) is clamped or ignored, never thrown.
import React, { useId } from 'react';

export interface ChoiceOption {
  label: string;
  value: string;
}

/** Keep only well-formed `{label, value}` options; `resolve` turns a dynamic label into a value. */
export function normalizeOptions(raw: unknown, resolve: (v: any) => any): ChoiceOption[] {
  if (!Array.isArray(raw)) return [];
  const out: ChoiceOption[] = [];
  for (const o of raw) {
    if (!o || typeof o !== 'object') continue;
    if (typeof o.value !== 'string' && typeof o.value !== 'number') continue;
    const label = resolve(o.label);
    out.push({ value: String(o.value), label: label == null || label === '' ? String(o.value) : String(label) });
  }
  return out;
}

/** A bound string list: arrays keep their primitive items, a lone string becomes `[s]`, anything else `[]`. */
export function toStringList(v: unknown): string[] {
  if (Array.isArray(v)) return v.filter(x => typeof x === 'string' || typeof x === 'number').map(String);
  if (typeof v === 'string' && v) return [v];
  return [];
}

/** Finite number from a number or numeric string, else undefined. */
export function toNumber(v: unknown): number | undefined {
  if (typeof v === 'number') return Number.isFinite(v) ? v : undefined;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }
  return undefined;
}

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

// ---- ChoicePicker ------------------------------------------------------------

export interface ChoicePickerProps {
  label?: string;
  options: ChoiceOption[];
  value: string[];
  multiple?: boolean;
  chips?: boolean;
  onChange?: (value: string[]) => void;
  style?: React.CSSProperties;
}

export const A2UIChoicePicker: React.FC<ChoicePickerProps> = ({ label, options, value, multiple, chips, onChange, style }) => {
  const name = useId();
  const readOnly = !onChange;
  const selected = multiple ? value : value.slice(0, 1);
  const isOn = (v: string) => selected.includes(v);
  const toggle = (v: string) => {
    if (!onChange) return;
    if (multiple) onChange(isOn(v) ? selected.filter(x => x !== v) : [...selected, v]);
    else onChange(isOn(v) && chips ? [] : [v]);
  };

  return (
    <fieldset className={`a2ui-choice${chips ? ' a2ui-choice-chips' : ''}`} style={style}>
      {label ? <legend className="a2ui-field-label">{label}</legend> : null}
      <div className="a2ui-choice-options">
        {options.map(o => chips ? (
          <button key={o.value} type="button" className="a2ui-chip" aria-pressed={isOn(o.value)}
            disabled={readOnly} onClick={() => toggle(o.value)}>
            {o.label}
          </button>
        ) : (
          <label key={o.value} className="a2ui-choice-option">
            <input type={multiple ? 'checkbox' : 'radio'} name={name} value={o.value}
              checked={isOn(o.value)} disabled={readOnly} onChange={() => toggle(o.value)} />
            <span>{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
};

// ---- Slider ------------------------------------------------------------------

export interface SliderProps {
  label?: string;
  min?: unknown;
  max?: unknown;
  value: unknown;
  onChange?: (value: number) => void;
  style?: React.CSSProperties;
}

export const A2UISlider: React.FC<SliderProps> = ({ label, min, max, value, onChange, style }) => {
  const id = useId();
  const lo = toNumber(min) ?? 0;
  const hi = Math.max(lo, toNumber(max) ?? 100);
  const current = clamp(toNumber(value) ?? lo, lo, hi);
  // Whole steps for integer ranges of 10+, otherwise 100 steps across the range.
  const step = Number.isInteger(lo) && Number.isInteger(hi) && hi - lo >= 10 ? 1 : (hi - lo) / 100 || 1;

  return (
    <div className="a2ui-field a2ui-slider" style={style}>
      <div className="a2ui-slider-head">
        {label ? <label htmlFor={id} className="a2ui-field-label">{label}</label> : <span />}
        <output htmlFor={id} className="a2ui-slider-value">{current}</output>
      </div>
      <input id={id} type="range" min={lo} max={hi} step={step} value={current} disabled={!onChange}
        onChange={e => onChange?.(Number(e.target.value))} />
    </div>
  );
};

// ---- DateTimeInput -----------------------------------------------------------

export type DateTimeKind = 'date' | 'time' | 'datetime-local';

export function dateTimeKind(enableDate: unknown, enableTime: unknown): DateTimeKind {
  if (enableTime === true && enableDate !== true) return 'time';
  if (enableTime === true && enableDate === true) return 'datetime-local';
  return 'date'; // date only, or neither flag set
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})/;
const TIME_RE = /(?:^|T|\s)(\d{2}):(\d{2})/;

/**
 * Turn an ISO 8601 string into the value format of a `date`/`time`/`datetime-local` input.
 * The time zone suffix is ignored (the wall-clock time is shown as written). Unparseable → ''.
 */
export function toInputValue(v: unknown, kind: DateTimeKind): string {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  const d = DATE_RE.exec(s);
  const date = d && +d[2] >= 1 && +d[2] <= 12 && +d[3] >= 1 && +d[3] <= 31 ? `${d[1]}-${d[2]}-${d[3]}` : '';
  const t = TIME_RE.exec(s);
  const time = t && +t[1] <= 23 && +t[2] <= 59 ? `${t[1]}:${t[2]}` : '';
  if (kind === 'date') return date;
  if (kind === 'time') return time;
  return date ? `${date}T${time || '00:00'}` : '';
}

export interface DateTimeInputProps {
  label?: string;
  kind: DateTimeKind;
  value: unknown;
  min?: unknown;
  max?: unknown;
  onChange?: (value: string) => void;
  style?: React.CSSProperties;
}

export const A2UIDateTimeInput: React.FC<DateTimeInputProps> = ({ label, kind, value, min, max, onChange, style }) => (
  <label className="a2ui-field" style={style}>
    <span className="a2ui-field-label">{label ?? ''}</span>
    <input type={kind} value={toInputValue(value, kind)} readOnly={!onChange}
      min={toInputValue(min, kind) || undefined} max={toInputValue(max, kind) || undefined}
      onChange={e => onChange?.(e.target.value)} />
  </label>
);
