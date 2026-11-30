import { describe, expect, it } from 'vitest';
import { FakeBackend, type FakeOptions } from '../../src/ai/fakeModels';
import { GoldenRuleError } from '../../src/ai/models';
import { cacheable, MemoryPlanCache, planCacheKey } from '../../src/ai/planCache';
import { AuditLog } from '../../src/core/audit';
import { guessLanguage, isOnDeviceLanguage } from '../../src/core/language';
import { copy } from '../../src/shared/copy';
import { readableError, TaskController } from '../../src/sidepanel/controller';
import { MemoryStore, Vault } from '../../src/vault/vault';
import { jsdomBridge, loadHtml, loadSitePage } from './dom';
import { PERSONA } from './helpers';

async function vault() {
  const { vault: v } = await Vault.create(new MemoryStore(), 'correct horse battery staple', { iterations: 1000 });
  await v.setMany(PERSONA as Record<string, string>);
  return v;
}

async function kyc(fake: FakeOptions, extra: { online?: boolean; planCache?: MemoryPlanCache } = {}) {
  const dom = loadSitePage('demo/forms/kyc.html');
  const backend = new FakeBackend(fake);
  const v = await vault();
  const ctl = new TaskController({
    backend,
    availability: () => backend.availability(),
    bridge: jsdomBridge(dom),
    vault: () => v,
    audit: new AuditLog(),
    online: () => extra.online ?? true,
    ...(extra.planCache ? { planCache: extra.planCache } : {}),
    ai: { timeouts: { onDevice: 60, cloud: 60 }, maxBackoffMs: 0 },
  });
  return { dom, backend, ctl };
}

const step = (st: { timeline: { key: string; source?: string }[] }, key: string) => st.timeline.find((t) => t.key === key)!;

describe('offline (F24)', () => {
  it('no internet: plan and drafts run on the device; task completes', async () => {
    const { ctl } = await kyc({ online: false }, { online: false });
    const st = await ctl.start('Fill this form from my vault');
    expect(st.phase).toBe('review');
    expect(st.notes).toContain(copy.status.offline);
    expect(step(st, 'plan').source).toBe('on-device');
    expect(st.review.find((r) => r.fieldType === 'ESSAY')!.inferenceSource).toBe('on-device');
  });
  it('a failed network call mid-task falls back to a template plan', async () => {
    const { ctl } = await kyc({ fail: { plan: 'offline' } });
    const st = await ctl.start('Fill this form from my vault');
    expect(st.phase).toBe('review');
    expect(st.notes).toContain(copy.status.offline);
    expect(step(st, 'plan').source).toBe('rules');
  });
});

describe('no Nano (F25)', () => {
  it('rules-only redaction and field typing (labels never go to the cloud), reduced-privacy badge', async () => {
    const { ctl, backend } = await kyc({ onDevice: 'unavailable' });
    const st = await ctl.start('Fill this form from my vault');
    expect(st.reducedPrivacy).toBe(true);
    expect(st.notes).toContain(copy.status.noNano);
    expect(backend.calls.some((c) => c.mode === 'ONLY_ON_DEVICE')).toBe(false);
    expect(backend.calls.some((c) => c.job === 'field_typing')).toBe(false);
    expect(st.review.find((r) => r.label.startsWith('PAN'))!.fieldType).toBe('PAN');
    for (const c of st.cloud) for (const v of [PERSONA.PAN!, PERSONA.FULL_NAME!]) expect(c.text).not.toContain(v);
    expect(st.leakCount).toBe(0);
  });
  it('model still downloading: rules until ready', async () => {
    const { ctl } = await kyc({ onDevice: 'downloading' });
    const st = await ctl.start('Fill this form from my vault');
    expect(st.notes).toContain(copy.status.downloadingTask);
    expect(st.reducedPrivacy).toBe(true);
  });
});

describe('quota / 429 (F27)', () => {
  it('retries once after backoff, then uses a saved plan for the same page shape', async () => {
    const cache = new MemoryPlanCache();
    const first = await kyc({}, { planCache: cache });
    await first.ctl.start('Fill this form from my vault');
    expect(Object.keys(cache.entries()).length).toBeGreaterThan(0);
    const { ctl, backend } = await kyc({ fail: { plan: 'quota' } }, { planCache: cache });
    const st = await ctl.start('Fill this form from my vault');
    // KYC has 16 plannable fields (password and OTP are never sent): one call + one retry.
    expect(backend.calls.filter((c) => c.job === 'plan')).toHaveLength(2);
    expect(st.notes).toContain(copy.status.quota);
    expect(st.phase).toBe('review');
    expect(st.review.find((r) => r.label.startsWith('Full name'))!.status).toBe('ready');
  });
  it('no saved plan: safe template plan', async () => {
    const { ctl } = await kyc({ fail: { plan: 'quota', draft: 'quota' } });
    const st = await ctl.start('Fill this form from my vault');
    expect(st.notes).toContain(copy.status.quotaTemplate);
    expect(st.phase).toBe('review');
  });
  it('plans with tags are never cached; keys depend only on page shape', () => {
    expect(cacheable({ taskType: 'reply', steps: [{ tool: 'draft_text', target: 'reply', instruction: 'Write to <PERSON_1>', uses: ['<PERSON_1>'] }] })).toBe(false);
    expect(cacheable({ taskType: 'fill_form', steps: [{ tool: 'fill_field', field: 'f1', value: 'vault.FULL_NAME' }] })).toBe(true);
    const a = planCacheKey({ taskType: 'fill_form', fields: [{ id: 'f1', type: 'EMAIL', required: true }], vaultTypes: ['EMAIL'] }, 'x');
    const b = planCacheKey({ taskType: 'fill_form', fields: [{ id: 'f1', type: 'PHONE', required: true }], vaultTypes: ['EMAIL'] }, 'x');
    expect(a).not.toBe(b);
  });
});

describe('timeout', () => {
  it('a slow cloud planner times out and the task still completes', async () => {
    const { ctl } = await kyc({ fail: { plan: 'timeout' } });
    const st = await ctl.start('Fill this form from my vault');
    expect(st.notes).toContain(copy.status.timeout);
    expect(st.phase).toBe('review');
  });
});

describe('language (F26)', () => {
  const HINDI = '<main><p>प्रिय आशा रमन, आपका प्रस्ताव पत्र संलग्न है। कृपया 20 दिसंबर तक हस्ताक्षर करके लौटाएँ। संपर्क: 9876543210</p></main>';
  it('guesses scripts and supported languages', () => {
    expect(guessLanguage('Hello there, please sign.').code).toBe('en');
    expect(guessLanguage('प्रिय आशा रमन, कृपया हस्ताक्षर करें').name).toBe('Hindi');
    expect(guessLanguage('வணக்கம், தயவுசெய்து கையொப்பமிடுங்கள்').code).toBe('ta');
    expect(isOnDeviceLanguage(guessLanguage('1234 5678'))).toBe(true);
  });
  it('stops before anything leaves the laptop and asks; continuing uses rules only', async () => {
    const dom = loadHtml(HINDI);
    const backend = new FakeBackend();
    const ctl = new TaskController({ backend, availability: () => backend.availability(), bridge: jsdomBridge(dom), vault: () => null, audit: new AuditLog() });
    const st = await ctl.start('Summarise this page');
    expect(st.phase).toBe('needs_consent');
    expect(st.consent).toEqual({ kind: 'language', language: 'Hindi' });
    expect(st.cloud).toEqual([]);
    expect(backend.calls).toEqual([]);
    const go = await ctl.start('Summarise this page', { allowReducedPrivacy: true });
    expect(go.error).toBeUndefined();
    expect(go.phase).toBe('review');
    expect(go.reducedPrivacy).toBe(true);
    expect(go.notes).toContain(copy.status.languageRules('Hindi'));
    expect(backend.calls.some((c) => c.job === 'spans')).toBe(false);
    for (const c of go.cloud) expect(c.text).not.toContain('9876543210');
  });
});

describe('readable errors', () => {
  it('maps internal errors to calm messages', () => {
    expect(readableError(new GoldenRuleError('raw value in prompt'))).toBe(copy.errors.guard);
    expect(readableError(new TypeError("Cannot read properties of undefined (reading 'x')"))).toBe(copy.errors.generic);
    expect(readableError(new Error(copy.errors.noForm))).toBe(copy.errors.noForm);
    expect(readableError('weird')).toBe(copy.errors.generic);
  });
  it('a crashed bridge ends the task with a readable error, and the map is wiped on close', async () => {
    const backend = new FakeBackend();
    const dom = loadHtml('<p>x</p>');
    const bridge = { ...jsdomBridge(dom), readPage: async () => { throw new TypeError('boom'); } };
    const ctl = new TaskController({ backend, availability: () => backend.availability(), bridge, vault: () => null, audit: new AuditLog() });
    const st = await ctl.start('Summarise this page');
    expect(st.phase).toBe('error');
    expect(st.error).toBe(copy.errors.generic);
    ctl.close();
    expect(ctl.mapSize).toBe(0);
  });
});
