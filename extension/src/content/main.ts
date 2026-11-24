// Content script entry. Answers typed requests from the side panel only.
// It reads the page and writes field values; it never submits or sends anything.
import { ContentRequestSchema, isOwnExtension, type ContentRequest } from '../shared/messages';
import { handleContentRequest } from './handlers';

declare global {
  interface Window {
    __twainContentLoaded?: boolean;
  }
}

if (!window.__twainContentLoaded) {
  window.__twainContentLoaded = true;
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!isOwnExtension(sender.id, chrome.runtime.id)) return false;
    // Messages from content scripts in other tabs carry sender.tab; the panel does not.
    if (sender.tab) return false;
    const parsed = ContentRequestSchema.safeParse(msg);
    if (!parsed.success) return false;
    const req: ContentRequest = parsed.data;
    handleContentRequest(req, document, window)
      .then(sendResponse)
      .catch((e: unknown) => sendResponse({ ok: false, error: e instanceof Error ? e.message : 'error' }));
    return true;
  });
}
