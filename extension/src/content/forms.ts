// Field discovery: inputs, selects, textareas and radio groups, including open shadow DOM.
// Skips hidden and disabled fields (honeypots too). Ids f1..fn follow document order and
// are kept in a registry so a later fill hits exactly the same elements.
import type { DomFinding, FieldDescriptor } from '../shared/messages';
import { isDisguisedLabel } from './domScan';

export type FieldElement = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export interface FieldEntry {
  id: string;
  el: FieldElement;
  /** For radio groups: all radios in the group. */
  radios?: HTMLInputElement[];
}

export interface Discovery {
  fields: FieldDescriptor[];
  registry: Map<string, FieldEntry>;
  pageKey: string;
  skippedFrames: number;
  /** Field labels that talk to an AI agent. */
  findings: DomFinding[];
}

const SKIP_TYPES = new Set(['hidden', 'submit', 'button', 'reset', 'image', 'file', 'checkbox', 'range', 'color']);

export interface DiscoverOptions {
  /** Use layout (getClientRects) to skip invisible fields. Off in jsdom tests. */
  layout?: boolean;
}

function clean(s: string | null | undefined, max = 300): string {
  return (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function rootOf(el: Element): Document | ShadowRoot {
  const r = el.getRootNode();
  return r.nodeType === 11 && 'host' in r ? (r as ShadowRoot) : el.ownerDocument;
}

/** Visible text of a label-ish element, without the text of nested controls. */
function textOf(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll('input, select, textarea, script, style, [aria-hidden="true"]').forEach((n) => n.remove());
  return clean(clone.textContent);
}

export function isHiddenElement(el: Element, win: Window, opts: DiscoverOptions = {}): boolean {
  let node: Element | null = el;
  while (node) {
    if ((node as HTMLElement).hidden) return true;
    const cs = win.getComputedStyle(node);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return true;
    if (node === el && cs.opacity !== '' && Number(cs.opacity) === 0) return true;
    const parent: Element | null = node.parentElement ?? ((node.getRootNode() as ShadowRoot).host ?? null);
    node = parent;
  }
  if (opts.layout !== false && el.getClientRects().length === 0) return true;
  return false;
}

export function labelFor(el: FieldElement): string {
  const root = rootOf(el);
  const id = el.id;
  // 1. <label for=id>
  if (id) {
    const esc = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id.replace(/"/g, '\\"');
    const lab = root.querySelector(`label[for="${esc}"]`);
    if (lab) {
      const t = textOf(lab);
      if (t) return t;
    }
  }
  // 2. wrapping <label>
  const wrap = el.closest('label');
  if (wrap) {
    const t = textOf(wrap);
    if (t) return t;
  }
  // 3. aria-labelledby
  const lb = el.getAttribute('aria-labelledby');
  if (lb) {
    const t = clean(
      lb
        .split(/\s+/)
        .map((ref) => (root.getElementById ? root.getElementById(ref) : el.ownerDocument.getElementById(ref)))
        .filter(Boolean)
        .map((n) => textOf(n!))
        .join(' '),
    );
    if (t) return t;
  }
  // 4. aria-label
  const al = clean(el.getAttribute('aria-label'));
  if (al) return al;
  // 5. placeholder
  const ph = clean(el.getAttribute('placeholder'));
  if (ph) return ph;
  // 6. nearest text: previous siblings, then the parent's own text, then a table header cell.
  let sib = el.previousElementSibling;
  for (let i = 0; sib && i < 3; i++, sib = sib.previousElementSibling) {
    // A sibling that holds other fields belongs to them, not to us.
    if (sib.matches('input, select, textarea') || sib.querySelector('input, select, textarea')) break;
    const t = textOf(sib);
    if (t && t.length < 120) return t;
  }
  const parent = el.parentElement;
  if (parent) {
    const own = clean([...parent.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));
    if (own) return own;
    const cell = el.closest('td');
    const prevCell = cell?.previousElementSibling;
    if (prevCell) {
      const t = textOf(prevCell);
      if (t) return t;
    }
    const pprev = parent.previousElementSibling;
    if (pprev && !pprev.querySelector('input, select, textarea')) {
      const t = textOf(pprev);
      if (t && t.length < 120) return t;
    }
  }
  // 7. name/id, humanised
  return clean((el.getAttribute('name') || id || '').replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2'));
}

function radioLabel(r: HTMLInputElement): string {
  return labelFor(r) || r.value;
}

/** Collect candidate elements in document order, descending into open shadow roots. */
function collect(root: Document | ShadowRoot | Element, out: FieldElement[]): void {
  for (const el of root.querySelectorAll('*')) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') out.push(el as FieldElement);
    if ((el as HTMLElement).shadowRoot) collect((el as HTMLElement).shadowRoot!, out);
  }
}

function groupLabel(radios: HTMLInputElement[]): string {
  const fs = radios[0]!.closest('fieldset');
  const legend = fs?.querySelector('legend');
  if (legend) return textOf(legend);
  const group = radios[0]!.closest('[role="radiogroup"]');
  if (group) {
    const t = clean(group.getAttribute('aria-label'));
    if (t) return t;
  }
  return clean(radios[0]!.name.replace(/[_-]+/g, ' '));
}

export function hashString(s: string): string {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function discoverFields(doc: Document, win: Window, opts: DiscoverOptions = {}): Discovery {
  const candidates: FieldElement[] = [];
  collect(doc, candidates);
  const registry = new Map<string, FieldEntry>();
  const fields: FieldDescriptor[] = [];
  const seenRadioGroups = new Set<string>();
  let n = 0;
  for (const el of candidates) {
    const tag = el.tagName.toLowerCase() as 'input' | 'select' | 'textarea';
    const type = tag === 'input' ? ((el as HTMLInputElement).type || 'text').toLowerCase() : tag;
    if (tag === 'input' && SKIP_TYPES.has(type)) continue;
    if (el.disabled) continue;
    if (isHiddenElement(el, win, opts)) continue;

    if (type === 'radio') {
      const r = el as HTMLInputElement;
      const key = `${rootOf(r) === doc ? 'd' : 's'}|${r.form?.id ?? ''}|${r.name}`;
      if (!r.name || seenRadioGroups.has(key)) continue;
      seenRadioGroups.add(key);
      const radios = [...rootOf(r).querySelectorAll<HTMLInputElement>(`input[type="radio"]`)].filter((x) => x.name === r.name && !x.disabled);
      const id = `f${++n}`;
      registry.set(id, { id, el: r, radios });
      fields.push({
        id,
        label: groupLabel(radios),
        tag: 'select',
        inputType: 'radio',
        name: clean(r.name, 120),
        autocomplete: '',
        placeholder: '',
        required: radios.some((x) => x.required),
        options: radios.map(radioLabel).slice(0, 300),
        hasValue: radios.some((x) => x.checked),
      });
      continue;
    }

    const id = `f${++n}`;
    registry.set(id, { id, el });
    const d: FieldDescriptor = {
      id,
      label: labelFor(el),
      tag,
      inputType: type,
      name: clean(el.getAttribute('name') ?? el.id, 120),
      autocomplete: clean(el.getAttribute('autocomplete'), 60),
      placeholder: clean(el.getAttribute('placeholder'), 200),
      required: el.required || el.getAttribute('aria-required') === 'true',
      hasValue: tag === 'select' ? (el as HTMLSelectElement).selectedIndex > 0 : (el as HTMLInputElement).value.length > 0,
    };
    if (tag === 'select') d.options = [...(el as HTMLSelectElement).options].map((o) => clean(o.text, 120)).slice(0, 300);
    const ml = (el as HTMLInputElement).maxLength;
    if (typeof ml === 'number' && ml > 0) d.maxLength = ml;
    fields.push(d);
  }
  const pageKey = `${win.location.origin}${win.location.pathname}#${hashString(fields.map((f) => `${f.id}:${f.label}:${f.inputType}`).join('|'))}`;
  const findings: DomFinding[] = [];
  for (const f of fields) {
    if (isDisguisedLabel(`${f.label} ${f.placeholder}`)) {
      f.suspicious = true;
      findings.push({ kind: 'disguised_label', snippet: `${f.label} ${f.placeholder}`.trim().slice(0, 400), where: f.id });
    }
  }
  return { fields, registry, pageKey, skippedFrames: doc.querySelectorAll('iframe, frame').length, findings };
}
