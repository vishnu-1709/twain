import type { ContentRequest } from '../shared/messages';
import { discoverFields, type Discovery } from './forms';
import { fillFields } from './fill';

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
    default:
      return { ok: false, error: 'not_implemented' };
  }
}
