// Background message router. Validates every message with zod and checks the sender.
import { BackgroundRequestSchema, isExtensionPage, isOwnExtension, type BackgroundRequest } from '../shared/messages';

export interface RouterDeps {
  ownId: string;
  mock: boolean;
  now: () => number;
  onActivity: (at: number) => void;
  setAutoLockMinutes: (m: number) => void;
  lockNow: () => void;
}

export interface SenderLike {
  id?: string;
  url?: string;
}

export type RouterResult = { ok: true; mock?: boolean } | { ok: false; error: string };

export function routeBackgroundMessage(raw: unknown, sender: SenderLike, deps: RouterDeps): RouterResult {
  if (!isOwnExtension(sender.id, deps.ownId)) return { ok: false, error: 'sender_rejected' };
  if (!isExtensionPage(sender.url, deps.ownId)) return { ok: false, error: 'sender_not_extension_page' };
  const parsed = BackgroundRequestSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'invalid_message' };
  const msg: BackgroundRequest = parsed.data;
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
