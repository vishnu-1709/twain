// Service worker: opens the side panel, routes typed messages, runs the auto-lock timer.
// Vault keys never live here; they stay in the side panel's memory. On lock we tell the panel.
import { MOCK_MODE } from '../firebase/config';
import { routeBackgroundMessage } from './router';
import type { PanelEvent } from '../shared/messages';

const LOCK_ALARM = 'twain-auto-lock';
let autoLockMinutes = 15;
let lastActivity = Date.now();

chrome.sidePanel?.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => undefined);

chrome.storage.local.get('settings').then((r) => {
  const m = (r.settings as { autoLockMinutes?: number } | undefined)?.autoLockMinutes;
  if (typeof m === 'number') autoLockMinutes = m;
});

function broadcast(event: PanelEvent): void {
  chrome.runtime.sendMessage(event).catch(() => undefined);
}

function scheduleLockCheck(): void {
  chrome.alarms.create(LOCK_ALARM, { periodInMinutes: 1 });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== LOCK_ALARM) return;
  if (Date.now() - lastActivity >= autoLockMinutes * 60_000) {
    broadcast({ type: 'panel/lock' });
    chrome.alarms.clear(LOCK_ALARM);
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => broadcast({ type: 'panel/tabChanged', tabId }));

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Only handle background requests; panel events and content messages are for others.
  if (!msg || typeof msg !== 'object' || typeof (msg as { type?: unknown }).type !== 'string') return false;
  if (!(msg as { type: string }).type.startsWith('bg/')) return false;
  const result = routeBackgroundMessage(msg, sender, {
    ownId: chrome.runtime.id,
    mock: MOCK_MODE,
    now: () => Date.now(),
    onActivity: (at) => {
      lastActivity = at;
      scheduleLockCheck();
    },
    setAutoLockMinutes: (m) => {
      autoLockMinutes = m;
    },
    lockNow: () => broadcast({ type: 'panel/lock' }),
  });
  sendResponse(result);
  return false;
});
