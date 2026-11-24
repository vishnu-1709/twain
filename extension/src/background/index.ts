// Service worker: opens the side panel, routes typed messages, runs the auto-lock timer.
// Vault keys never live here; they stay in the side panel's memory. On lock we tell the panel.
import { MOCK_MODE } from '../firebase/config';
import { AutoLock } from '../vault/autoLock';
import { routeBackgroundMessage } from './router';
import type { PanelEvent } from '../shared/messages';

const LOCK_ALARM = 'twain-auto-lock';
const lock = new AutoLock();

chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);

chrome.storage.local.get('settings').then((r) => {
  const m = (r.settings as { autoLockMinutes?: number } | undefined)?.autoLockMinutes;
  if (typeof m === 'number') lock.setMinutes(m);
});

function broadcast(event: PanelEvent): void {
  chrome.runtime.sendMessage(event).catch(() => undefined);
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== LOCK_ALARM) return;
  if (lock.shouldLock()) {
    broadcast({ type: 'panel/lock' });
    void chrome.alarms.clear(LOCK_ALARM);
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => broadcast({ type: 'panel/tabChanged', tabId }));
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (info.status === 'complete') broadcast({ type: 'panel/tabChanged', tabId });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Only handle background requests; panel events and content messages are for others.
  if (!msg || typeof msg !== 'object' || typeof (msg as { type?: unknown }).type !== 'string') return false;
  if (!(msg as { type: string }).type.startsWith('bg/')) return false;
  const result = routeBackgroundMessage(msg, sender, {
    ownId: chrome.runtime.id,
    mock: MOCK_MODE,
    now: () => Date.now(),
    onActivity: (at) => {
      lock.touch(at);
      void chrome.alarms.create(LOCK_ALARM, { periodInMinutes: 1 });
    },
    setAutoLockMinutes: (m) => {
      lock.setMinutes(m);
      void chrome.storage.local.set({ settings: { autoLockMinutes: lock.minutes } });
    },
    lockNow: () => broadcast({ type: 'panel/lock' }),
  });
  sendResponse(result);
  return false;
});
