import { describe, expect, it } from 'vitest';
import {
  BackgroundRequestSchema,
  ContentRequestSchema,
  DiscoverResponseSchema,
  FillItemSchema,
  isExtensionPage,
  isOwnExtension,
} from '../../src/shared/messages';
import { routeBackgroundMessage, type RouterDeps } from '../../src/background/router';

const OWN = 'cmfpblhcfmkmcgejadcllpciaccdpikm';

function deps(over: Partial<RouterDeps> = {}): RouterDeps {
  return {
    ownId: OWN,
    mock: true,
    now: () => 1000,
    onActivity: () => undefined,
    setAutoLockMinutes: () => undefined,
    lockNow: () => undefined,
    ...over,
  };
}
const panelSender = { id: OWN, url: `chrome-extension://${OWN}/src/sidepanel/index.html` };

describe('content messages', () => {
  it('accepts known requests', () => {
    expect(ContentRequestSchema.safeParse({ type: 'twain/ping' }).success).toBe(true);
    expect(ContentRequestSchema.safeParse({ type: 'twain/insertDraft', text: 'hi' }).success).toBe(true);
    expect(
      ContentRequestSchema.safeParse({ type: 'twain/fillFields', pageKey: 'k', fills: [{ fieldId: 'f1', value: 'x' }] }).success,
    ).toBe(true);
  });
  it('rejects unknown types and bad payloads', () => {
    expect(ContentRequestSchema.safeParse({ type: 'twain/submitForm' }).success).toBe(false);
    expect(ContentRequestSchema.safeParse({ type: 'twain/insertDraft' }).success).toBe(false);
    expect(FillItemSchema.safeParse({ fieldId: 'email', value: 'x' }).success).toBe(false);
  });
  it('validates discover responses', () => {
    const ok = DiscoverResponseSchema.safeParse({
      ok: true,
      pageKey: 'k',
      origin: 'http://localhost:4173',
      skippedFrames: 0,
      findings: [],
      fields: [
        { id: 'f1', label: 'Name', tag: 'input', inputType: 'text', name: 'n', autocomplete: '', placeholder: '', required: true, hasValue: false },
      ],
    });
    expect(ok.success).toBe(true);
  });
});

describe('background router', () => {
  it('rejects other extensions and content scripts', () => {
    expect(routeBackgroundMessage({ type: 'bg/ping' }, { id: 'other', url: panelSender.url }, deps())).toEqual({
      ok: false,
      error: 'sender_rejected',
    });
    expect(routeBackgroundMessage({ type: 'bg/ping' }, { id: OWN, url: 'https://evil.example/' }, deps())).toEqual({
      ok: false,
      error: 'sender_not_extension_page',
    });
  });
  it('rejects invalid messages', () => {
    expect(routeBackgroundMessage({ type: 'bg/nope' }, panelSender, deps())).toEqual({ ok: false, error: 'invalid_message' });
    expect(routeBackgroundMessage({ type: 'bg/setAutoLock', minutes: 0 }, panelSender, deps()).ok).toBe(false);
  });
  it('routes ping, activity, auto-lock and lock', () => {
    let activity = 0;
    let minutes = 0;
    let locked = false;
    const d = deps({ onActivity: (t) => (activity = t), setAutoLockMinutes: (m) => (minutes = m), lockNow: () => (locked = true) });
    expect(routeBackgroundMessage({ type: 'bg/ping' }, panelSender, d)).toEqual({ ok: true, mock: true });
    routeBackgroundMessage({ type: 'bg/activity' }, panelSender, d);
    routeBackgroundMessage({ type: 'bg/setAutoLock', minutes: 5 }, panelSender, d);
    routeBackgroundMessage({ type: 'bg/lockNow' }, panelSender, d);
    expect([activity, minutes, locked]).toEqual([1000, 5, true]);
  });
  it('sender helpers', () => {
    expect(isOwnExtension(undefined, OWN)).toBe(false);
    expect(isExtensionPage(undefined, OWN)).toBe(false);
    expect(BackgroundRequestSchema.safeParse({ type: 'bg/activity' }).success).toBe(true);
  });
});
