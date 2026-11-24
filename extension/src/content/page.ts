// Main-content extraction for web pages: visible text of <main>/<article> (or body), without
// nav, header, footer, ads, scripts, forms or hidden elements. Links are kept for chains.
import { normaliseWhitespace, truncate, MAX_CONTENT_CHARS } from '../core/text';
import { scanHidden, type HiddenScan } from './domScan';

const NOISE = 'script, style, noscript, template, svg, canvas, iframe, nav, header, footer, aside, form, button, select, textarea, input, [role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"]';
const AD_RE = /(^|[\s_-])(ad|ads|advert|advertisement|sponsor|sponsored|promo|cookie|banner|newsletter|share|social)([\s_-]|$)/i;

export interface PageRead {
  title: string;
  text: string;
  truncated: boolean;
  links: { text: string; href: string }[];
  scan: HiddenScan;
}

export function pickMainRoot(doc: Document): Element {
  const candidates = [...doc.querySelectorAll('main, [role="main"], article')];
  if (candidates.length) {
    return candidates.sort((a, b) => (b.textContent?.length ?? 0) - (a.textContent?.length ?? 0))[0]!;
  }
  return doc.body ?? doc.documentElement;
}

function isNoise(el: Element): boolean {
  if (el.matches(NOISE)) return true;
  const idc = `${el.id} ${typeof el.className === 'string' ? el.className : ''}`;
  return AD_RE.test(idc);
}

const BLOCK = new Set(['P', 'DIV', 'LI', 'TR', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'SECTION', 'ARTICLE', 'BR', 'TABLE', 'UL', 'OL', 'BLOCKQUOTE', 'PRE', 'DD', 'DT']);

/** Visible text of an element, skipping noise and anything the hidden-text scan marked. */
export function visibleText(root: Element, hidden: Set<Element>): string {
  const out: string[] = [];
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      out.push(node.textContent ?? '');
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (hidden.has(el) || (el !== root && isNoise(el))) return;
    if (el.tagName === 'BR') {
      out.push('\n');
      return;
    }
    const block = BLOCK.has(el.tagName);
    if (block) out.push('\n');
    if (el.tagName === 'TD' || el.tagName === 'TH') out.push(' ');
    for (const c of el.childNodes) walk(c);
    if (block) out.push('\n');
  };
  walk(root);
  return normaliseWhitespace(out.join('').replace(/[​-‍⁠﻿]/g, '')).replace(/\n{2,}/g, '\n');
}

export function readPage(doc: Document, win: Window): PageRead {
  const root = pickMainRoot(doc);
  const scan = scanHidden(root, win);
  const text = visibleText(root, scan.hiddenElements);
  const t = truncate(text, MAX_CONTENT_CHARS);
  const links = [...root.querySelectorAll('a[href]')]
    .filter((a) => !scan.hiddenElements.has(a) && !a.closest('[hidden]'))
    .map((a) => ({ text: (a.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 120), href: (a as HTMLAnchorElement).href }))
    .filter((l) => /^https?:/.test(l.href))
    .slice(0, 100);
  return { title: doc.title, text: t.text, truncated: t.truncated, links, scan };
}
