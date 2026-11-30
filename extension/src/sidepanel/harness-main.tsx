// Dev-only harness (mock/dev builds, never production): the real side panel App and the real
// content-script handlers, running beside a real demo page in an iframe on the same origin.
// Chrome extension APIs are shimmed in memory. Used for screenshots where Chrome cannot load
// the unpacked extension (see docs/PROGRESS.md known issues).
import { handleContentRequest, type ContentState } from '../content/handlers';
import { ContentRequestSchema } from '../shared/messages';

const params = new URLSearchParams(location.search);
const frame = document.getElementById('page') as HTMLIFrameElement;
frame.src = params.get('page') ?? '/demo/forms/kyc.html';
const panel = document.getElementById('panel-wrap') as HTMLElement;
panel.style.width = `${Number(params.get('w') ?? 380)}px`;

const store = new Map<string, unknown>();
const storageListeners = new Set<(changes: Record<string, unknown>) => void>();
const contentState: ContentState = { discovery: null, layout: true };

function pick(keys: unknown): Record<string, unknown> {
  if (keys == null) return Object.fromEntries(store);
  const list = Array.isArray(keys) ? keys : [keys];
  return Object.fromEntries(list.filter((k) => store.has(k as string)).map((k) => [k, structuredClone(store.get(k as string))]));
}

const tab = () => ({ id: 1, url: frame.contentWindow?.location.href ?? '', title: frame.contentDocument?.title ?? '', active: true });

(globalThis as unknown as { chrome: unknown }).chrome = {
  runtime: {
    id: 'harness',
    sendMessage: async () => ({ ok: true }),
    onMessage: { addListener: () => undefined, removeListener: () => undefined },
    getURL: (p: string) => p,
  },
  storage: {
    local: {
      get: async (keys?: unknown) => pick(keys),
      set: async (obj: Record<string, unknown>) => {
        for (const [k, v] of Object.entries(obj)) store.set(k, structuredClone(v));
        for (const l of storageListeners) l(Object.fromEntries(Object.keys(obj).map((k) => [k, {}])));
      },
      remove: async (k: string | string[]) => {
        for (const key of Array.isArray(k) ? k : [k]) store.delete(key);
      },
      clear: async () => store.clear(),
    },
    onChanged: { addListener: (l: never) => storageListeners.add(l), removeListener: (l: never) => storageListeners.delete(l) },
  },
  tabs: {
    query: async () => [tab()],
    sendMessage: async (_id: number, msg: unknown) => {
      const req = ContentRequestSchema.parse(msg);
      return handleContentRequest(req, frame.contentDocument!, frame.contentWindow!, contentState);
    },
    create: async ({ url }: { url: string }) => {
      frame.src = url;
    },
  },
  permissions: { contains: async () => true, request: async () => true, getAll: async () => ({ origins: [] }), remove: async () => true },
  scripting: { executeScript: async () => [] },
};

frame.addEventListener('load', () => (contentState.discovery = null));

// Import the panel only after the shim exists.
void (async () => {
  await import('@fontsource/geist/latin-400.css');
  await import('@fontsource/geist/latin-500.css');
  await import('@fontsource/geist/latin-600.css');
  await import('@fontsource/geist-mono/latin-400.css');
  await import('@fontsource/geist-mono/latin-500.css');
  await import('@fontsource/doto/latin-900.css');
  await import('./styles/tokens.css');
  await import('./styles/base.css');
  await import('./styles/app.css');
  await import('./styles/panel.css');
  const { render } = await import('preact');
  const { App } = await import('./App');
  const { h } = await import('preact');
  render(h(App, {}), document.getElementById('app')!);
})();
