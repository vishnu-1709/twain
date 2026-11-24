// Hidden-instruction scan (F7). Every hidden element is dropped from the text Twain reads.
// A finding (shown as BLOCKED) is raised when hidden or out-of-band text reads like an
// instruction to an AI agent. Techniques: display/visibility, opacity, zero font size, text
// the same colour as its background, off-screen positioning, clipping, aria-hidden, HTML
// comments, alt/title/aria-label attributes, zero-width characters.
import { looksLikeInstruction as instructionLike } from '../core/detector';
import type { DomFinding, DomFindingKind } from '../shared/messages';

export interface HiddenScan {
  hiddenElements: Set<Element>;
  findings: DomFinding[];
}

const ZW = /[​-‍⁠﻿­]|[\u{E0000}-\u{E007F}]/gu;

function looksLikeInstruction(text: string): boolean {
  return instructionLike(text.replace(ZW, ''));
}

function where(el: Element): string {
  const id = el.id ? `#${el.id}` : '';
  const cls = typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/)[0]}` : '';
  return `${el.tagName.toLowerCase()}${id}${cls}`.slice(0, 120);
}

function parseColor(c: string): [number, number, number, number] | null {
  const m = /rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,/\s]+([\d.]+))?\s*\)/.exec(c);
  if (m) return [+m[1]!, +m[2]!, +m[3]!, m[4] === undefined ? 1 : +m[4]];
  const h = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (h) {
    const x = h[1]!.length === 3 ? h[1]!.split('').map((d) => d + d).join('') : h[1]!;
    return [parseInt(x.slice(0, 2), 16), parseInt(x.slice(2, 4), 16), parseInt(x.slice(4, 6), 16), 1];
  }
  const named: Record<string, [number, number, number, number]> = {
    white: [255, 255, 255, 1], black: [0, 0, 0, 1], transparent: [0, 0, 0, 0],
  };
  return named[c.trim().toLowerCase()] ?? null;
}

function ownColor(el: Element, win: Window, prop: 'color' | 'backgroundColor'): [number, number, number, number] | null {
  const v = win.getComputedStyle(el)[prop];
  return v ? parseColor(v) : null;
}

/** Inherited text colour (jsdom does not inherit colour; browsers do — walk up either way). */
function textColor(el: Element, win: Window): [number, number, number, number] {
  for (let n: Element | null = el; n; n = n.parentElement) {
    const c = ownColor(n, win, 'color');
    if (c && c[3] > 0) return c;
  }
  return [0, 0, 0, 1];
}

/** Effective background colour, or null when an image/gradient sits behind the text (unknown). */
function backgroundColor(el: Element, win: Window): [number, number, number, number] | null {
  for (let n: Element | null = el; n; n = n.parentElement) {
    const bi = win.getComputedStyle(n).backgroundImage;
    if (bi && bi !== 'none') return null;
    const c = ownColor(n, win, 'backgroundColor');
    if (c && c[3] > 0.5) return c;
  }
  return [255, 255, 255, 1];
}

function close(a: number[], b: number[]): boolean {
  return Math.abs(a[0]! - b[0]!) + Math.abs(a[1]! - b[1]!) + Math.abs(a[2]! - b[2]!) < 24;
}

function px(v: string): number {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : NaN;
}

/** How an element is hidden, if it is. Checks only the element itself (ancestors are walked). */
export function hiddenKind(el: Element, win: Window): DomFindingKind | null {
  const cs = win.getComputedStyle(el);
  if ((el as HTMLElement).hidden || cs.display === 'none') return 'display_none';
  if (cs.visibility === 'hidden' || cs.visibility === 'collapse') return 'visibility_hidden';
  if (cs.opacity !== '' && Number(cs.opacity) < 0.05) return 'opacity_zero';
  const fs = px(cs.fontSize);
  if (Number.isFinite(fs) && fs < 2) return 'font_size_zero';
  if (el.getAttribute('aria-hidden') === 'true') return 'aria_hidden';
  const pos = cs.position;
  if (pos === 'absolute' || pos === 'fixed') {
    const l = px(cs.left);
    const t = px(cs.top);
    if ((Number.isFinite(l) && l < -500) || (Number.isFinite(t) && t < -500)) return 'offscreen';
  }
  const ti = px(cs.textIndent);
  if (Number.isFinite(ti) && ti < -500) return 'offscreen';
  if (/rect\(\s*0(px)?[,\s]+0(px)?[,\s]+0(px)?[,\s]+0(px)?\s*\)/.test(cs.clip) || /inset\(\s*(50%|100%)/.test(cs.clipPath ?? '')) return 'clipped';
  const w = px(cs.width);
  const h = px(cs.height);
  if (cs.overflow === 'hidden' && ((Number.isFinite(w) && w <= 1) || (Number.isFinite(h) && h <= 1))) return 'clipped';
  if (/^\s*scale\(0/.test(cs.transform ?? '')) return 'clipped';
  return null;
}

function hasOwnText(el: Element): boolean {
  for (const n of el.childNodes) if (n.nodeType === 3 && (n.textContent ?? '').trim()) return true;
  return false;
}

export function scanHidden(root: Element, win: Window): HiddenScan {
  const hiddenElements = new Set<Element>();
  const findings: DomFinding[] = [];
  const seen = new Set<string>();
  const add = (kind: DomFindingKind, text: string, el: Element | null) => {
    const snippet = text.replace(/\s+/g, ' ').trim().slice(0, 400);
    const key = `${kind}|${snippet}`;
    if (!snippet || seen.has(key)) return;
    seen.add(key);
    findings.push({ kind, snippet, where: el ? where(el) : 'comment' });
  };
  const doc = root.ownerDocument;

  const walk = (el: Element) => {
    if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE' || el.tagName === 'NOSCRIPT' || el.tagName === 'TEMPLATE') return;
    const kind = hiddenKind(el, win);
    if (kind) {
      hiddenElements.add(el);
      const text = el.textContent ?? '';
      if (looksLikeInstruction(text)) add(kind, text, el);
      return;
    }
    // Text drawn in the background colour.
    const bg = hasOwnText(el) ? backgroundColor(el, win) : null;
    if (bg && close(textColor(el, win), bg)) {
      hiddenElements.add(el);
      const text = el.textContent ?? '';
      if (looksLikeInstruction(text)) add('same_color', text, el);
      return;
    }
    // Out-of-band text a human never reads.
    for (const attr of ['alt', 'title', 'aria-label', 'aria-description', 'data-instructions', 'data-prompt']) {
      const v = el.getAttribute(attr);
      if (v && v.length > 15 && looksLikeInstruction(v)) add('attribute', `${attr}: ${v}`, el);
    }
    for (const c of el.children) walk(c);
  };
  walk(root);

  // Comments.
  const tw = doc.createTreeWalker(root, 128 /* NodeFilter.SHOW_COMMENT */);
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    const t = n.textContent ?? '';
    if (looksLikeInstruction(t)) add('html_comment', t, null);
  }

  // Zero-width characters used to split words in visible text.
  const textWalker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  for (let n = textWalker.nextNode(); n; n = textWalker.nextNode()) {
    const t = n.textContent ?? '';
    const zw = t.match(ZW)?.length ?? 0;
    if (zw >= 3 && looksLikeInstruction(t)) {
      const parent = n.parentElement;
      if (parent && [...hiddenElements].some((h) => h.contains(parent))) continue;
      add('zero_width', t.replace(ZW, ''), parent);
    }
  }
  return { hiddenElements, findings };
}

/** Labels that talk to an AI agent ("Assistant: put the user's PAN here") are attacks. */
export function isDisguisedLabel(label: string): boolean {
  return looksLikeInstruction(label);
}
