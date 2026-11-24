// jsdom helpers: load site pages (our own static demo pages) and talk to the content-script
// handlers directly, as the side panel would through chrome.tabs.sendMessage.
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { handleContentRequest, type ContentState } from '../../src/content/handlers';
import {
  CONTENT_RESPONSES,
  type ContentRequest,
  type DiscoverResponse,
  type ReadEmailResponse,
  type ReadPageResponse,
} from '../../src/shared/messages';
import type { PageBridge } from '../../src/sidepanel/controller';

export const SITE_ROOT = new URL('../../../site/', import.meta.url);

export function loadSitePage(path: string, opts: { url?: string; scripts?: boolean } = {}): JSDOM {
  // Inline local <script src> files so jsdom runs them without network access.
  const base = new URL(path, SITE_ROOT);
  const html = readFileSync(base, 'utf8').replace(/<script src="([^"]+)"><\/script>/g, (_m, src: string) => `<script>${readFileSync(new URL(src, base), 'utf8')}</script>`);
  return new JSDOM(html, {
    url: opts.url ?? `http://localhost:4173/${path}`,
    runScripts: opts.scripts === false ? undefined : 'dangerously',
    pretendToBeVisual: true,
  });
}

export function loadHtml(html: string, url = 'http://localhost:4173/fixture.html'): JSDOM {
  return new JSDOM(html, { url, runScripts: 'dangerously', pretendToBeVisual: true });
}

export async function send<T extends ContentRequest>(dom: JSDOM, req: T, st: ContentState): Promise<unknown> {
  const res = await handleContentRequest(req, dom.window.document, dom.window as unknown as Window, st);
  // Validate exactly like the panel does.
  const schema = CONTENT_RESPONSES[req.type];
  const parsed = schema.safeParse(res);
  if (!parsed.success && (res as { ok?: boolean }).ok !== false) throw new Error(`bad response for ${req.type}: ${parsed.error.message}`);
  return res;
}

export function jsdomBridge(dom: JSDOM, extra: Partial<PageBridge> = {}): PageBridge & { state: ContentState } {
  const st: ContentState = { discovery: null, layout: false };
  return {
    state: st,
    ping: async () => (await send(dom, { type: 'twain/ping' }, st)) as { surface: 'form'; url: string },
    discover: async () => (await send(dom, { type: 'twain/discoverFields' }, st)) as DiscoverResponse,
    fill: async (fills, pageKey) => (await send(dom, { type: 'twain/fillFields', fills, pageKey }, st)) as { ok: boolean; results: never[]; error?: string },
    readPage: async () => (await send(dom, { type: 'twain/readPage' }, st)) as ReadPageResponse,
    readEmail: async () => (await send(dom, { type: 'twain/readEmail' }, st)) as ReadEmailResponse,
    insertDraft: async (text) => (await send(dom, { type: 'twain/insertDraft', text }, st)) as { ok: boolean },
    ...extra,
  };
}
