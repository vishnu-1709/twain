// Gmail (and the demo inbox, which mirrors Gmail's selectors). Reads the open message and
// inserts a draft into the reply box as plain text. Never clicks Send.
import { normaliseWhitespace } from '../core/text';
import { scanHidden } from './domScan';
import { visibleText } from './page';
import type { DomFinding } from '../shared/messages';

export interface EmailRead {
  subject: string;
  sender: string;
  body: string;
  links: { text: string; href: string }[];
  findings: DomFinding[];
  strategy: string;
}

const SUBJECT = ['h2.hP', '[data-thread-perm-id] h2', 'h2[data-legacy-thread-id]', '[role="main"] h2'];
const SENDER = ['.gD[email]', 'span[email].gD', '[data-hovercard-id][email]', '.go'];
// Last expanded message body wins (the open message in a thread).
const BODY = ['div.a3s.aiL', 'div.a3s', '.ii.gt div[dir]', '[data-message-id] [dir="ltr"]'];
const REPLY_BOX = ['div[aria-label="Message Body"][contenteditable="true"]', 'div.Am.Al.editable[contenteditable="true"]', 'div[g_editable="true"][contenteditable="true"]', '[role="textbox"][contenteditable="true"][aria-label*="Body" i]'];
const REPLY_BUTTON = ['[role="button"][data-tooltip^="Reply" i]', 'span.ams.bkH', '[role="button"][aria-label^="Reply" i]'];

function first(doc: Document, sels: string[]): { el: Element; sel: string } | null {
  for (const sel of sels) {
    const all = doc.querySelectorAll(sel);
    const el = all[all.length - 1];
    if (el) return { el, sel };
  }
  return null;
}

export function readOpenEmail(doc: Document, win: Window): EmailRead | null {
  const body = first(doc, BODY);
  if (!body) return readByTextFallback(doc, win);
  const subject = first(doc, SUBJECT)?.el.textContent?.trim() ?? doc.title.replace(/\s*-\s*Gmail.*$/i, '');
  const senderEl = first(doc, SENDER)?.el;
  const sender = senderEl ? `${senderEl.textContent?.trim() ?? ''}${senderEl.getAttribute('email') ? ` <${senderEl.getAttribute('email')}>` : ''}`.trim() : '';
  const scan = scanHidden(body.el, win);
  const text = visibleText(body.el, scan.hiddenElements);
  const links = [...body.el.querySelectorAll('a[href]')]
    .filter((a) => !scan.hiddenElements.has(a))
    .map((a) => ({ text: (a.textContent ?? '').trim().slice(0, 120), href: (a as HTMLAnchorElement).href }))
    .filter((l) => /^https?:/.test(l.href))
    .slice(0, 100);
  return { subject, sender, body: text, links, findings: scan.findings, strategy: body.sel };
}

/** Last resort when Gmail's DOM changed: largest text block in the main region. */
function readByTextFallback(doc: Document, win: Window): EmailRead | null {
  const main = doc.querySelector('[role="main"]');
  if (!main) return null;
  const blocks = [...main.querySelectorAll('div')].filter((d) => (d.textContent?.length ?? 0) > 80 && d.querySelectorAll('div').length < 6);
  const best = blocks.sort((a, b) => (b.textContent?.length ?? 0) - (a.textContent?.length ?? 0))[0];
  if (!best) return null;
  const scan = scanHidden(best, win);
  return {
    subject: main.querySelector('h2')?.textContent?.trim() ?? doc.title,
    sender: '',
    body: visibleText(best, scan.hiddenElements),
    links: [],
    findings: scan.findings,
    strategy: 'text-fallback',
  };
}

function findReplyBox(doc: Document): HTMLElement | null {
  return (first(doc, REPLY_BOX)?.el as HTMLElement | undefined) ?? null;
}

/** Insert plain text into the reply box (text nodes + <br>, never innerHTML). Never sends. */
export async function insertReply(doc: Document, win: Window, text: string, waitMs = 2000): Promise<{ ok: boolean; error?: string }> {
  let box = findReplyBox(doc);
  if (!box) {
    const btn = first(doc, REPLY_BUTTON)?.el as HTMLElement | undefined;
    if (btn && !/send/i.test(btn.textContent ?? '') && !/send/i.test(btn.getAttribute('aria-label') ?? '')) btn.click();
    const until = Date.now() + waitMs;
    while (!box && Date.now() < until) {
      await new Promise((r) => win.setTimeout(r, 100));
      box = findReplyBox(doc);
    }
  }
  if (!box) return { ok: false, error: 'Reply box not found. Click Reply, then try again.' };
  box.focus();
  while (box.firstChild) box.removeChild(box.firstChild);
  const lines = normaliseWhitespace(text).split('\n');
  lines.forEach((line, i) => {
    if (i > 0) box!.appendChild(doc.createElement('br'));
    box!.appendChild(doc.createTextNode(line));
  });
  box.dispatchEvent(new (win as Window & typeof globalThis).InputEvent('input', { bubbles: true }));
  return { ok: true };
}
