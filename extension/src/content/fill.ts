// Fill: writes values only. Never submits, never clicks buttons, never ticks checkboxes.
// Uses the native value setter + input/change/blur events so React/Vue forms see the change.
// Defence in depth: refuses never-fill fields here too, whatever the panel asked.
import { toDateInputValue } from '../core/dates';
import type { FillItem, FillResult } from '../shared/messages';
import { labelFor, type FieldElement, type FieldEntry } from './forms';

type Win = Window & typeof globalThis;

const NEVER_AUTOCOMPLETE = /^(one-time-code|cc-|current-password|new-password)/;
const NEVER_TEXT = /\b(password|passcode|otp|one[\s-]?time|cvv|cvc|(?<!(?:pan|aadhaar|aadhar|ration|voter id) )card (?:number|no)|credit card|debit card|security code|mpin|upi pin)\b/i;

export function isNeverFillElement(el: FieldElement): boolean {
  if (el instanceof el.ownerDocument.defaultView!.HTMLInputElement && el.type === 'password') return true;
  const ac = (el.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/).pop() ?? '';
  if (NEVER_AUTOCOMPLETE.test(ac)) return true;
  const text = `${labelFor(el)} ${el.getAttribute('name') ?? ''} ${el.id}`;
  return NEVER_TEXT.test(text);
}

function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement, value: string, win: Win): void {
  const proto = el instanceof win.HTMLTextAreaElement ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
}

function fire(el: Element, win: Win, types: string[]): void {
  for (const t of types) {
    const ev = t === 'input' ? new win.InputEvent('input', { bubbles: true, composed: true }) : new win.Event(t, { bubbles: true, composed: true });
    el.dispatchEvent(ev);
  }
}

function norm(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** Find the best option for a value: exact text/value, then prefix, then containment. */
export function matchOption(options: { text: string; value: string }[], value: string): number {
  const v = norm(value);
  if (!v) return -1;
  const tests: ((o: { t: string; v: string }) => boolean)[] = [
    (o) => o.t === v || o.v === v,
    (o) => o.t.startsWith(v) || v.startsWith(o.t),
    (o) => o.t.includes(v) || (o.t.length > 2 && v.includes(o.t)),
  ];
  const opts = options.map((o) => ({ t: norm(o.text), v: norm(o.value) }));
  for (const test of tests) {
    const i = opts.findIndex((o) => o.t.length > 0 && test(o));
    if (i >= 0) return i;
  }
  return -1;
}

export function fillOne(entry: FieldEntry | undefined, value: string, w: Window): FillResult['reason'] {
  const win = w as Win;
  if (!entry || !entry.el.isConnected) return 'not_found';
  const el = entry.el;
  if (isNeverFillElement(el)) return 'never_fill';
  if (el.disabled || (el as HTMLInputElement).readOnly) return 'disabled';

  if (entry.radios) {
    const i = matchOption(
      entry.radios.map((r) => ({ text: labelFor(r) || r.value, value: r.value })),
      value,
    );
    if (i < 0) return 'no_option';
    const r = entry.radios[i]!;
    r.checked = true;
    fire(r, win, ['click', 'input', 'change']);
    return 'filled';
  }

  if (el instanceof win.HTMLSelectElement) {
    const opts = [...el.options];
    const i = matchOption(opts.map((o) => ({ text: o.text, value: o.value })), value);
    if (i < 0) return 'no_option';
    el.focus();
    el.selectedIndex = i;
    fire(el, win, ['input', 'change', 'blur']);
    return 'filled';
  }

  let v = value;
  if (el instanceof win.HTMLInputElement && el.type === 'date') {
    const iso = toDateInputValue(value);
    if (!iso) return 'no_option';
    v = iso;
  }
  const max = (el as HTMLInputElement).maxLength;
  if (max > 0 && v.length > max) {
    // Phone fields often want 10 digits only.
    const digits = v.replace(/\D/g, '');
    v = digits.length >= max ? digits.slice(-max) : v.slice(0, max);
  }
  el.focus();
  setNativeValue(el as HTMLInputElement | HTMLTextAreaElement, v, win);
  fire(el, win, ['input', 'change', 'blur']);
  return 'filled';
}

export function fillFields(fills: FillItem[], registry: Map<string, FieldEntry>, w: Window): FillResult[] {
  const win = w as Win;
  return fills.map((f) => {
    const reason = fillOne(registry.get(f.fieldId), f.value, win);
    return { fieldId: f.fieldId, ok: reason === 'filled', reason };
  });
}
