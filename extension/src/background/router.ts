// Background message router. Validates every message with zod and checks the sender.
import { BackgroundRequestSchema, isExtensionPage, isOwnExtension, type BackgroundRequest, type DomFinding } from '../shared/messages';

export interface RouterDeps {
  ownId: string;
  mock: boolean;
  now: () => number;
  onActivity: (at: number) => void;
  setAutoLockMinutes: (m: number) => void;
  lockNow: () => void;
  onRadar?: (report: { origin: string; findings: DomFinding[]; at: number }) => void;
}

export interface SenderLike {
  id?: string;
  url?: string;
  /** Present when the sender is a content script in a tab. */
  tab?: unknown;
}

export type RouterResult = { ok: true; mock?: boolean } | { ok: false; error: string };

function originOf(url: string | undefined): string {
  try {
    return url ? new URL(url).origin : '';
  } catch {
    return '';
  }
}

export function routeBackgroundMessage(raw: unknown, sender: SenderLike, deps: RouterDeps): RouterResult {
  if (!isOwnExtension(sender.id, deps.ownId)) return { ok: false, error: 'sender_rejected' };
  const parsed = BackgroundRequestSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'invalid_message' };
  const msg: BackgroundRequest = parsed.data;
  if (msg.type === 'bg/radarReport') {
    // Only a content script may report, and only for the page it actually runs in.
    if (!sender.tab) return { ok: false, error: 'sender_not_content_script' };
    if (originOf(sender.url) !== msg.origin) return { ok: false, error: 'origin_mismatch' };
    deps.onRadar?.({ origin: msg.origin, findings: msg.findings, at: deps.now() });
    return { ok: true };
  }
  if (!isExtensionPage(sender.url, deps.ownId)) return { ok: false, error: 'sender_not_extension_page' };
  switch (msg.type) {
    case 'bg/ping':
      return { ok: true, mock: deps.mock };
    case 'bg/activity':
      deps.onActivity(deps.now());
      return { ok: true };
    case 'bg/setAutoLock':
      deps.setAutoLockMinutes(msg.minutes);
      return { ok: true };
    case 'bg/lockNow':
      deps.lockNow();
      return { ok: true };
  }
}
