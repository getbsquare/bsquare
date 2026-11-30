// A2UI input components: basic catalog ChoicePicker, Slider, DateTimeInput, and the
// BSquare extensions Rating (read-only stars) and Stepper (− value +).
// Plain React components: A2UISurface resolves bindings and passes plain values.
// `onChange` is undefined when the value is a literal (unbound): the control is then read-only.
// Bad input (wrong type, out of range, unparseable date) is clamped or ignored, never thrown.
import React, { useEffect, useId, useRef } from 'react';

export interface ChoiceOption {
  label: string;
  value: string;
}

/** At most this many options are rendered. */
export const MAX_OPTIONS = 100;
const warnedOptions = new WeakSet<object>();

/**
 * Keep only well-formed `{label, value}` options, drop duplicate values (first wins) and cap at
 * MAX_OPTIONS (warning once per options array). `resolve` turns a dynamic label into a value.
 */
export function normalizeOptions(raw: unknown, resolve: (v: any) => any): ChoiceOption[] {
  if (!Array.isArray(raw)) return [];
  const out: ChoiceOption[] = [];
  const seen = new Set<string>();
  let valid = 0;
  for (const o of raw) {
    if (!o || typeof o !== 'object') continue;
    if (typeof o.value !== 'string' && typeof o.value !== 'number') continue;
    const value = String(o.value);
    if (seen.has(value)) continue;
    seen.add(value);
    valid++;
    if (out.length >= MAX_OPTIONS) continue;
    const label = resolve(o.label);
    out.push({ value, label: label == null || label === '' ? value : String(label) });
  }
  if (valid > MAX_OPTIONS && !warnedOptions.has(raw)) {
    warnedOptions.add(raw);
    console.warn(`[a2ui] ChoicePicker: showing the first ${MAX_OPTIONS} of ${valid} options`);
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
    <fieldset className={`a2ui-choice${chips ? ' a2ui-choice-chips' : ''}`} style={style}
      aria-label={label ? undefined : 'Options'}>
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
  /** BSquare extension (the catalog has no step). Must be a finite number > 0. */
  step?: unknown;
  value: unknown;
  onChange?: (value: number) => void;
  style?: React.CSSProperties;
}

/** Whole steps for integer ranges of 1 or more, otherwise 100 steps across the range. */
export function sliderStep(lo: number, hi: number, step?: unknown): number {
  const explicit = toNumber(step);
  if (explicit !== undefined && explicit > 0) return explicit;
  if (Number.isInteger(lo) && Number.isInteger(hi) && hi - lo >= 1) return 1;
  return (hi - lo) / 100 || 1;
}

export const A2UISlider: React.FC<SliderProps> = ({ label, min, max, step, value, onChange, style }) => {
  const id = useId();
  const lo = toNumber(min) ?? 0;
  const hi = Math.max(lo, toNumber(max) ?? 100);
  const current = clamp(toNumber(value) ?? lo, lo, hi);

  return (
    <div className="a2ui-field a2ui-slider" style={style}>
      <div className="a2ui-slider-head">
        {label ? <label htmlFor={id} className="a2ui-field-label">{label}</label> : null}
        <output htmlFor={id} className="a2ui-slider-value">{current}</output>
      </div>
      <input id={id} type="range" min={lo} max={hi} step={sliderStep(lo, hi, step)} value={current} disabled={!onChange}
        aria-label={label ? undefined : 'Slider'} onChange={e => onChange?.(Number(e.target.value))} />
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

// Anchored ISO 8601 / RFC 3339 shapes only. Seconds, fractions and a Z/offset are accepted and ignored.
const TIME_PART = '(\\d{2}):(\\d{2})(?::(\\d{2})(?:\\.\\d+)?)?([Zz]|[+-]\\d{2}(?::?\\d{2})?)?';
const DATE_ONLY_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_ONLY_RE = new RegExp(`^${TIME_PART}$`);
const DATE_TIME_RE = new RegExp(`^(\\d{4})-(\\d{2})-(\\d{2})[Tt ]${TIME_PART}$`);

function validDate(y: string, m: string, d: string): string | null {
  if (+y < 1) return null; // <input type="date"> holds years 0001–9999
  const dt = new Date(0);
  dt.setUTCFullYear(+y, +m - 1, +d); // not Date.UTC: it maps years 0–99 to 1900–1999
  return dt.getUTCFullYear() === +y && dt.getUTCMonth() === +m - 1 && dt.getUTCDate() === +d ? `${y}-${m}-${d}` : null;
}

/** A `Z` or `±HH[[:]MM]` suffix within ±14:00, minutes ≤ 59 (absent is fine). */
function validOffset(tz?: string): boolean {
  if (!tz || tz === 'Z' || tz === 'z') return true;
  const hours = +tz.slice(1, 3);
  const minutes = tz.length > 3 ? +tz.slice(-2) : 0;
  return minutes <= 59 && hours * 60 + minutes <= 14 * 60;
}

function validTime(h: string, min: string, sec?: string, tz?: string): string | null {
  return +h <= 23 && +min <= 59 && (sec === undefined || +sec <= 59) && validOffset(tz) ? `${h}:${min}` : null;
}

/** Parse a strict ISO 8601 date, time, or date-time string. Anything else → null. */
export function parseIsoDateTime(v: unknown): { date?: string; time?: string } | null {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  let m = DATE_ONLY_RE.exec(s);
  if (m) {
    const date = validDate(m[1], m[2], m[3]);
    return date ? { date } : null;
  }
  m = TIME_ONLY_RE.exec(s);
  if (m) {
    const time = validTime(m[1], m[2], m[3], m[4]);
    return time ? { time } : null;
  }
  m = DATE_TIME_RE.exec(s);
  if (m) {
    const date = validDate(m[1], m[2], m[3]);
    const time = validTime(m[4], m[5], m[6], m[7]);
    return date && time ? { date, time } : null;
  }
  return null;
}

/**
 * Turn an ISO 8601 string into the value format of a `date`/`time`/`datetime-local` input.
 * The time zone suffix is ignored (the wall-clock time is shown as written). Unparseable → ''.
 */
export function toInputValue(v: unknown, kind: DateTimeKind): string {
  const p = parseIsoDateTime(v);
  if (!p) return '';
  if (kind === 'date') return p.date ?? '';
  if (kind === 'time') return p.time ?? '';
  return p.date ? `${p.date}T${p.time ?? '00:00'}` : '';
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

const DATE_TIME_NAMES: Record<DateTimeKind, string> = { date: 'Date', time: 'Time', 'datetime-local': 'Date and time' };

export const A2UIDateTimeInput: React.FC<DateTimeInputProps> = ({ label, kind, value, min, max, onChange, style }) => {
  const input = (
    <input type={kind} value={toInputValue(value, kind)} readOnly={!onChange}
      min={toInputValue(min, kind) || undefined} max={toInputValue(max, kind) || undefined}
      aria-label={label ? undefined : DATE_TIME_NAMES[kind]} onChange={e => onChange?.(e.target.value)} />
  );
  return label ? (
    <label className="a2ui-field" style={style}>
      <span className="a2ui-field-label">{label}</span>
      {input}
    </label>
  ) : (
    <div className="a2ui-field" style={style}>{input}</div>
  );
};

// ---- Rating (BSquare extension) ---------------------------------------------

const MAX_STARS = 10;

export interface RatingProps {
  value: unknown;
  max?: unknown;
  count?: unknown;
  style?: React.CSSProperties;
}

/** Read-only stars with half-star precision. A non-numeric value renders nothing. */
export const A2UIRating: React.FC<RatingProps> = ({ value, max, count, style }) => {
  const raw = toNumber(value);
  if (raw === undefined) return null;
  const m = toNumber(max);
  const top = m !== undefined && m >= 1 ? Math.min(MAX_STARS, Math.round(m)) : 5;
  const v = clamp(raw, 0, top);
  const halves = Math.round(v * 2);
  const n = toNumber(count);
  const spoken = Number(v.toFixed(1));

  return (
    <span className="a2ui-rating" style={style}>
      <span role="img" aria-label={`${spoken} out of ${top}`} className="a2ui-stars">
        {Array.from({ length: top }, (_, i) => {
          const kind = halves >= (i + 1) * 2 ? 'full' : halves === i * 2 + 1 ? 'half' : 'empty';
          return <span key={i} className={`a2ui-star a2ui-star-${kind}`} aria-hidden="true">★</span>;
        })}
      </span>
      {n !== undefined ? <span className="a2ui-rating-count">({n})</span> : null}
    </span>
  );
};

// ---- Stepper (BSquare extension) --------------------------------------------

export interface StepperProps {
  label?: string;
  value: unknown;
  min?: unknown;
  max?: unknown;
  step?: unknown;
  onChange?: (value: number) => void;
  style?: React.CSSProperties;
}

const MAX_DECIMALS = 10;

/** Decimal places of a number, including ones written in scientific notation (1e-7 → 7). */
export function decimals(n: number): number {
  if (!Number.isFinite(n)) return 0;
  const [mantissa, exp] = n.toExponential().split('e');
  return Math.max(0, (mantissa.split('.')[1] || '').length - Number(exp));
}

/** `value + dir * step`, exact for decimal steps, keeping the value's own fraction, ≤ 10 decimals. */
export function stepBy(value: number, step: number, dir: 1 | -1): number {
  const places = Math.min(MAX_DECIMALS, Math.max(decimals(value), decimals(step)));
  return Number((value + dir * step).toFixed(places));
}

/**
 * − value + around a bound number (a quantity). min defaults to 1, step to 1.
 * A finite bound number (or numeric string, as that number) is shown exactly as it is, even
 * outside [min, max], so what is shown is what a sibling Button sends; a press moves it by `step`
 * and clamps it into range.
 */
export const A2UIStepper: React.FC<StepperProps> = ({ label, value, min, max, step, onChange, style }) => {
  const labelId = useId();
  const lo = toNumber(min) ?? 1;
  const hiRaw = toNumber(max);
  const hi = hiRaw === undefined ? Infinity : Math.max(lo, hiRaw);
  const s = toNumber(step);
  const inc = s !== undefined && s > 0 ? s : 1;
  // A finite number, or a numeric string such as "5", is that number.
  const bound = toNumber(value);
  const isNumber = bound !== undefined;
  const current = bound ?? lo;
  const target = (dir: 1 | -1) => clamp(stepBy(current, inc, dir), lo, hi);
  // A button is enabled only if it moves the value in its own direction or into range.
  const canMove = (dir: 1 | -1) => {
    const next = target(dir);
    return Number.isFinite(next) && next !== current && (dir > 0 ? current < hi : current > lo);
  };
  const move = (dir: 1 | -1) => {
    if (canMove(dir)) onChange?.(target(dir));
  };

  // The only write that is not a press: once per instance, on mount, a missing bound value, or
  // one that is neither a number nor a numeric string, becomes `min`, so the quantity has a
  // defined starting value. Never repeated.
  const initialised = useRef(false);
  useEffect(() => {
    if (initialised.current) return;
    initialised.current = true;
    if (onChange && !isNumber) onChange(lo); // mount only: deliberately no deps
  }, []);

  return (
    <div role="group" className="a2ui-stepper" style={style}
      {...(label ? { 'aria-labelledby': labelId } : { 'aria-label': 'Quantity' })}>
      {label ? <span id={labelId} className="a2ui-field-label">{label}</span> : null}
      <div className="a2ui-stepper-controls">
        <button type="button" className="a2ui-stepper-button" aria-label="Decrease"
          disabled={!onChange || !canMove(-1)} onClick={() => move(-1)}>−</button>
        <output className="a2ui-stepper-value" aria-live="polite">{current}</output>
        <button type="button" className="a2ui-stepper-button" aria-label="Increase"
          disabled={!onChange || !canMove(1)} onClick={() => move(1)}>+</button>
      </div>
    </div>
  );
};
