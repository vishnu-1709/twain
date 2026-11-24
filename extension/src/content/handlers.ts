import type { ContentRequest } from '../shared/messages';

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

export async function handleContentRequest(req: ContentRequest, doc: Document, win: Window): Promise<unknown> {
  switch (req.type) {
    case 'twain/ping':
      return { ok: true, surface: detectSurface(doc, win), url: win.location.href };
    default:
      return { ok: false, error: 'not_implemented' };
  }
}
