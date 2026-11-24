// Chrome bridge: finds the target tab, makes sure the content script is there (asking for a
// per-site permission when needed), and validates every response with zod.
import contentScript from '../content/main.ts?script';
import {
  CONTENT_RESPONSES,
  type ContentRequest,
  type DiscoverResponse,
  type ReadEmailResponse,
  type ReadPageResponse,
} from '../shared/messages';
import type { PageBridge, SurfaceKind } from './controller';
import { readPdfFromUrl } from './pdf';

export interface TargetTab {
  id: number;
  url: string;
  origin: string;
  title: string;
}

export async function resolveTargetTab(): Promise<TargetTab | null> {
  const target = new URLSearchParams(location.search).get('target');
  let tab: chrome.tabs.Tab | undefined;
  if (target) [tab] = await chrome.tabs.query({ url: target });
  else [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab?.id || !tab.url) return null;
  let origin = '';
  try {
    origin = new URL(tab.url).origin;
  } catch {
    return null;
  }
  if (!/^https?:/.test(tab.url)) return null;
  return { id: tab.id, url: tab.url, origin, title: tab.title ?? '' };
}

export function isPdfUrl(url: string): boolean {
  try {
    return /\.pdf$/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

export async function hasSiteAccess(origin: string): Promise<boolean> {
  return chrome.permissions.contains({ origins: [`${origin}/*`] });
}

/** Must be called from a user gesture (click). */
export async function requestSiteAccess(origin: string): Promise<boolean> {
  return chrome.permissions.request({ origins: [`${origin}/*`] });
}

async function send<T extends ContentRequest>(tabId: number, req: T): Promise<unknown> {
  const res = await chrome.tabs.sendMessage(tabId, req);
  const parsed = CONTENT_RESPONSES[req.type].safeParse(res);
  if (parsed.success) return parsed.data;
  if (res && typeof res === 'object' && (res as { ok?: unknown }).ok === false) return res;
  throw new Error('Unexpected reply from the page.');
}

/** Ping, injecting the content script if this site was granted at runtime. */
export async function ensureContent(tab: TargetTab): Promise<{ surface: SurfaceKind; url: string } | 'needs_access'> {
  if (isPdfUrl(tab.url)) return { surface: 'pdf', url: tab.url };
  try {
    return (await send(tab.id, { type: 'twain/ping' })) as { surface: SurfaceKind; url: string };
  } catch {
    if (!(await hasSiteAccess(tab.origin))) return 'needs_access';
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: [contentScript] });
    return (await send(tab.id, { type: 'twain/ping' })) as { surface: SurfaceKind; url: string };
  }
}

export function chromeBridge(tab: TargetTab): PageBridge {
  return {
    ping: async () => {
      const r = await ensureContent(tab);
      if (r === 'needs_access') throw new Error('needs_access');
      return r;
    },
    discover: async () => (await send(tab.id, { type: 'twain/discoverFields' })) as DiscoverResponse,
    fill: async (fills, pageKey) => (await send(tab.id, { type: 'twain/fillFields', fills, pageKey })) as { ok: boolean; results: never[]; error?: string },
    readPage: async () => (await send(tab.id, { type: 'twain/readPage' })) as ReadPageResponse,
    readEmail: async () => (await send(tab.id, { type: 'twain/readEmail' })) as ReadEmailResponse,
    insertDraft: async (text) => (await send(tab.id, { type: 'twain/insertDraft', text })) as { ok: boolean; error?: string },
    readPdf: async () => readPdfFromUrl(tab.url),
  };
}

/** Bridge for comparison mode: read-only requests. */
export function compareBridge(tab: TargetTab): import('./compare').CompareBridge {
  const base = chromeBridge(tab);
  return {
    ping: base.ping,
    readRaw: async () => (await send(tab.id, { type: 'twain/readRaw' })) as { title: string; text: string },
    discover: base.discover,
    readPage: base.readPage,
    readPdfRaw: async () => {
      const r = await readPdfFromUrl(tab.url);
      return { name: r.name, text: r.text, hidden: r.hidden };
    },
  };
}
