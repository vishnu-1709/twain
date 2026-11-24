import type { ContentRequest } from '../shared/messages';
import { discoverFields, type Discovery } from './forms';
import { fillFields } from './fill';
import { insertReply, readOpenEmail } from './gmail';
import { readPage } from './page';
import { scanHidden } from './domScan';

export type Surface = 'gmail' | 'demo-inbox' | 'form' | 'page' | 'pdf';

export function detectSurface(doc: Document, win: Window): Surface {
  const host = win.location.hostname;
  if (host === 'mail.google.com') return 'gmail';
  if (doc.querySelector('[data-twain-inbox]')) return 'demo-inbox';
  if (doc.contentType === 'application/pdf' || /\.pdf($|\?)/i.test(win.location.pathname)) return 'pdf';
  const inputs = doc.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=button]), select, textarea');
  if (inputs.length >= 2) return 'form';
  return 'page';
}

/** Content-script state: the last discovery, so fills hit the same elements. */
export interface ContentState {
  discovery: Discovery | null;
  layout: boolean;
}

export const state: ContentState = { discovery: null, layout: true };

export async function handleContentRequest(req: ContentRequest, doc: Document, win: Window, st: ContentState = state): Promise<unknown> {
  switch (req.type) {
    case 'twain/ping':
      return { ok: true, surface: detectSurface(doc, win), url: win.location.href };
    case 'twain/discoverFields': {
      st.discovery = discoverFields(doc, win, { layout: st.layout });
      return {
        ok: true,
        fields: st.discovery.fields,
        pageKey: st.discovery.pageKey,
        origin: win.location.origin,
        skippedFrames: st.discovery.skippedFrames,
        findings: [],
      };
    }
    case 'twain/fillFields': {
      // The page must still be the one the user reviewed.
      const now = discoverFields(doc, win, { layout: st.layout });
      if (!st.discovery || now.pageKey !== req.pageKey || st.discovery.pageKey !== req.pageKey) {
        return { ok: false, results: [], error: 'page_changed' };
      }
      const results = fillFields(req.fills, st.discovery.registry, win);
      return { ok: results.every((r) => r.ok || r.reason === 'never_fill'), results };
    }
    case 'twain/readPage': {
      const r = readPage(doc, win);
      return { ok: true, url: win.location.href, origin: win.location.origin, title: r.title, text: r.text, truncated: r.truncated, findings: r.scan.findings.slice(0, 50), links: r.links };
    }
    case 'twain/readEmail': {
      const r = readOpenEmail(doc, win);
      if (!r) return { ok: false, error: 'no_email' };
      return { ok: true, origin: win.location.origin, subject: r.subject, sender: r.sender, body: r.body, links: r.links, findings: r.findings.slice(0, 50), strategy: r.strategy };
    }
    case 'twain/insertDraft':
      return insertReply(doc, win, req.text);
    case 'twain/scanDom':
      return { ok: true, findings: scanHidden(doc.body ?? doc.documentElement, win).findings.slice(0, 50) };
  }
}
