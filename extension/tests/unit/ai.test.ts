import { describe, expect, it, beforeEach } from 'vitest';
import { z } from 'zod';
import { readFileSync } from 'node:fs';
import {
  callModel,
  canReachCloud,
  defaultTimeout,
  GoldenRuleError,
  guardCall,
  InvalidOutputError,
  ModelTimeoutError,
  parseJsonText,
  QuotaError,
  UnavailableError,
  type ModelBackend,
} from '../../src/ai/models';
import { FakeBackend, ExplodingBackend } from '../../src/ai/fakeModels';
import { FirebaseBackend, NoModelBackend } from '../../src/ai/firebaseBackend';
import { createBackend } from '../../src/ai/backend';
import { extractValues, findPrivateSpans, typeFields } from '../../src/ai/reader';
import { planTask } from '../../src/ai/planner';
import { draftText } from '../../src/ai/drafter';
import { applyPromptOverrides, getPrompt, PROMPT_DEFAULTS, remoteConfigTemplate, resetPromptOverrides } from '../../src/ai/prompts';
import { runSelfTest } from '../../src/ai/selfTest';
import type { AiContext } from '../../src/ai/context';
import { PlaceholderMap } from '../../src/core/placeholders';
import { PlanSchema } from '../../src/core/schemas';
import type { FieldDescriptor } from '../../src/shared/messages';
import { OFFER_EMAIL } from './helpers';

const OK = z.object({ ok: z.boolean() });

async function ctxFor(backend: ModelBackend, map = new PlaceholderMap()): Promise<AiContext> {
  return { backend, availability: await backend.availability(), rawValues: () => map.rawValues() };
}

function desc(id: string, label: string, extra: Partial<FieldDescriptor> = {}): FieldDescriptor {
  return { id, label, tag: 'input', inputType: 'text', name: '', autocomplete: '', placeholder: '', required: false, hasValue: false, ...extra };
}

describe('golden rule guard', () => {
  it('throws when raw content goes to a cloud-capable mode', () => {
    for (const mode of ['PREFER_ON_DEVICE', 'PREFER_IN_CLOUD', 'ONLY_IN_CLOUD'] as const) {
      expect(() => guardCall({ mode, rawAllowed: true, prompt: 'x' })).toThrow(GoldenRuleError);
    }
    expect(() => guardCall({ mode: 'ONLY_ON_DEVICE', rawAllowed: true, prompt: 'raw' })).not.toThrow();
  });
  it('throws when a raw value appears in a cloud-capable prompt, input or system text', () => {
    const raw = ['ABCPR1234K', '+91 98765 43210'];
    expect(() => guardCall({ mode: 'PREFER_IN_CLOUD', rawAllowed: false, prompt: 'fill abcpr1234k' }, raw)).toThrow(GoldenRuleError);
    expect(() => guardCall({ mode: 'PREFER_IN_CLOUD', rawAllowed: false, prompt: 'x', input: { phone: '9876543210' } }, raw)).toThrow(GoldenRuleError);
    expect(() => guardCall({ mode: 'PREFER_ON_DEVICE', rawAllowed: false, prompt: 'x', system: 'PAN ABCPR1234K' }, raw)).toThrow(GoldenRuleError);
    expect(() => guardCall({ mode: 'PREFER_IN_CLOUD', rawAllowed: false, prompt: 'fill <PAN_1>' }, raw)).not.toThrow();
  });
  it('callModel never reaches the backend when the guard fails', async () => {
    const fake = new FakeBackend();
    await expect(callModel({ job: 'plan', mode: 'PREFER_IN_CLOUD', rawAllowed: true, schema: OK, prompt: 'x', timeoutMs: 100 }, fake)).rejects.toThrow(GoldenRuleError);
    expect(fake.calls).toHaveLength(0);
  });
  it('an ONLY_ON_DEVICE call answered from the cloud is rejected', async () => {
    const liar: ModelBackend = { name: 'fake', availability: async () => ({ onDevice: 'available', cloud: true }), generate: async () => ({ text: '{"ok":true}', source: 'cloud' }) };
    await expect(callModel({ job: 'spans', mode: 'ONLY_ON_DEVICE', rawAllowed: true, schema: OK, prompt: 'raw', timeoutMs: 100 }, liar)).rejects.toThrow(GoldenRuleError);
  });
  it('mode helpers', () => {
    expect(canReachCloud('ONLY_ON_DEVICE')).toBe(false);
    expect(canReachCloud('PREFER_ON_DEVICE')).toBe(true);
    expect(defaultTimeout('ONLY_ON_DEVICE')).toBe(15000);
    expect(defaultTimeout('PREFER_IN_CLOUD')).toBe(10000);
  });
});

describe('callModel: parsing, retry, timeout, errors', () => {
  it('parses fenced JSON', () => expect(parseJsonText('```json\n{"a":1}\n```')).toEqual({ a: 1 }));
  it('retries once on invalid JSON and succeeds', async () => {
    const fake = new FakeBackend({ fail: { selftest: 'invalid_once' } });
    const attempts: boolean[] = [];
    const r = await callModel({ job: 'selftest', mode: 'PREFER_IN_CLOUD', rawAllowed: false, schema: OK, prompt: 'x', timeoutMs: 1000 }, fake, { onAttempt: (a) => attempts.push(a.ok) });
    expect(r.data.ok).toBe(true);
    expect(attempts).toEqual([false, true]);
  });
  it('gives up after one retry', async () => {
    const fake = new FakeBackend({ fail: { selftest: 'invalid' } });
    await expect(callModel({ job: 'selftest', mode: 'PREFER_IN_CLOUD', rawAllowed: false, schema: OK, prompt: 'x', timeoutMs: 1000 }, fake)).rejects.toThrow(InvalidOutputError);
    expect(fake.calls).toHaveLength(2);
  });
  it('rejects output that fails the schema', async () => {
    const wrong: ModelBackend = { name: 'fake', availability: async () => ({ onDevice: 'available', cloud: true }), generate: async () => ({ text: '{"ok":"yes"}', source: 'cloud' }) };
    await expect(callModel({ job: 'selftest', mode: 'PREFER_IN_CLOUD', rawAllowed: false, schema: OK, prompt: 'x', timeoutMs: 100 }, wrong)).rejects.toThrow(InvalidOutputError);
  });
  it('times out', async () => {
    const fake = new FakeBackend({ fail: { selftest: 'timeout' } });
    await expect(callModel({ job: 'selftest', mode: 'PREFER_IN_CLOUD', rawAllowed: false, schema: OK, prompt: 'x', timeoutMs: 30 }, fake)).rejects.toThrow(ModelTimeoutError);
  });
  it('maps quota and unavailability to typed errors', async () => {
    await expect(
      callModel({ job: 'selftest', mode: 'ONLY_IN_CLOUD', rawAllowed: false, schema: OK, prompt: 'x', timeoutMs: 100 }, new FakeBackend({ fail: { selftest: 'quota' } })),
    ).rejects.toThrow(QuotaError);
    await expect(
      callModel({ job: 'selftest', mode: 'ONLY_ON_DEVICE', rawAllowed: false, schema: OK, prompt: 'x', timeoutMs: 100 }, new FakeBackend({ onDevice: 'unavailable' })),
    ).rejects.toThrow(UnavailableError);
  });
});

describe('fake backend routing', () => {
  it('routes by mode and availability', async () => {
    const rows = await runSelfTest(new FakeBackend({ onDevice: 'available', online: true }));
    expect(rows.map((r) => r.source)).toEqual(['on-device', 'on-device', 'cloud', 'cloud']);
    const offline = await runSelfTest(new FakeBackend({ onDevice: 'available', online: false }));
    expect(offline.map((r) => r.source ?? r.error)).toEqual(['on-device', 'on-device', 'on-device', 'OfflineError']);
    const noNano = await runSelfTest(new FakeBackend({ onDevice: 'unavailable', online: true }));
    expect(noNano.map((r) => r.source ?? r.error)).toEqual(['UnavailableError', 'cloud', 'cloud', 'cloud']);
  });
  it('warm-up reports download progress', async () => {
    const fake = new FakeBackend({ onDevice: 'downloading' });
    const seen: number[] = [];
    await fake.warmUp((p) => seen.push(p));
    expect(seen[0]).toBe(0);
    expect(seen.at(-1)).toBe(1);
    expect((await fake.availability()).onDevice).toBe('available');
  });
  it('backend selection: mock -> fake; empty env -> none; firebase stub not wired', async () => {
    expect(createBackend({ mock: true }).name).toBe('fake');
    expect(createBackend({ mock: false }).name).toBe('none');
    await expect(new FirebaseBackend().generate({} as never)).rejects.toThrow(/TODO\(setup\)/);
    expect((await new NoModelBackend().availability()).cloud).toBe(false);
  });
});

describe('reader', () => {
  it('finds spans on-device and merges with rules', async () => {
    const fake = new FakeBackend();
    const r = await findPrivateSpans('Lunch with Priya Nair on 6 January 2027. PAN ABCPR1234K.', await ctxFor(fake));
    expect(r.source).toBe('on-device');
    expect(r.spans.map((s) => s.type)).toEqual(['PERSON', 'DATE', 'PAN']);
    expect(fake.calls[0]!.mode).toBe('ONLY_ON_DEVICE');
  });
  it('falls back to rules without Nano and never calls the cloud with raw text', async () => {
    const fake = new FakeBackend({ onDevice: 'unavailable' });
    const r = await findPrivateSpans('PAN ABCPR1234K', await ctxFor(fake));
    expect(r.source).toBe('rules');
    expect(fake.calls).toHaveLength(0);
  });
  it('types fields with redacted labels; never-fill from rules always wins', async () => {
    const fake = new FakeBackend();
    const map = new PlaceholderMap();
    const r = await typeFields(
      [desc('f1', 'Full name'), desc('f2', 'Password', { inputType: 'password' }), desc('f3', 'Why join? e.g. ABCPR1234K', { tag: 'textarea' })],
      map,
      { origin: 'http://localhost:4173' },
      await ctxFor(fake, map),
    );
    expect(r.fields.map((f) => f.type)).toEqual(['FULL_NAME', 'PASSWORD', 'ESSAY']);
    expect(r.fields[2]!.topic).toContain('<PAN_1>');
    expect(JSON.stringify(fake.calls)).not.toContain('ABCPR1234K');
    expect(fake.calls[0]!.mode).toBe('PREFER_ON_DEVICE');
  });
  it('types fields by rules with no models at all', async () => {
    const r = await typeFields([desc('f1', 'Email')], new PlaceholderMap(), { origin: 'x' }, await ctxFor(new NoModelBackend()));
    expect(r.source).toBe('rules');
    expect(r.fields[0]!.type).toBe('EMAIL');
  });
  it('extracts values on-device and drops invented ones', async () => {
    const map = new PlaceholderMap();
    const liar: ModelBackend = {
      name: 'fake',
      availability: async () => ({ onDevice: 'available', cloud: true }),
      generate: async () => ({ text: JSON.stringify({ values: [{ key: 'DATE', value: '6 January 2027' }, { key: 'AMOUNT', value: '₹99,99,999' }] }), source: 'on-device' }),
    };
    const r = await extractValues(OFFER_EMAIL, ['DATE', 'AMOUNT', 'PASSWORD'], { source: 'email', origin: 'https://mail.google.com' }, map, await ctxFor(liar, map));
    const by = Object.fromEntries(r.values.map((v) => [v.fieldType ?? v.type, v.raw]));
    expect(by.DATE).toBe('6 January 2027');
    expect(by.AMOUNT).toBe('₹25,000 per month'); // invented value dropped; rules filled the gap
    expect(r.values.every((v) => v.source === 'email')).toBe(true);
  });
});

describe('planner and drafter', () => {
  it('planner sends tags and typed fields only and returns a valid plan', async () => {
    const map = new PlaceholderMap();
    map.assign({ type: 'PERSON', raw: 'Asha Raman', source: 'email', origin: 'https://mail.google.com' });
    const fake = new FakeBackend();
    const out = await planTask(
      { request: 'Fill this form', taskType: 'fill_form', fields: [{ id: 'f1', type: 'FULL_NAME', required: true }], tags: map.tagList(), vaultTypes: ['FULL_NAME'] },
      await ctxFor(fake, map),
    );
    expect(out.source).toBe('cloud');
    expect(PlanSchema.safeParse(out.plans[0]).success).toBe(true);
    expect(out.sent[0]).toContain('<PERSON_1> PERSON');
    expect(JSON.stringify(fake.calls)).not.toContain('Asha');
  });
  it('planner falls back to templates on quota, invalid output and no models', async () => {
    for (const backend of [new FakeBackend({ fail: { plan: 'quota' } }), new FakeBackend({ fail: { plan: 'invalid' } }), new NoModelBackend()]) {
      const out = await planTask({ request: 'Summarise', taskType: 'summarise', fields: [], tags: [], vaultTypes: [], contentSource: 'page' }, await ctxFor(backend));
      expect(out.source).toBe('rules');
      expect(out.fallback).toBeDefined();
      expect(out.plans[0]!.taskType).toBe('summarise');
    }
  });
  it('planner splits large forms', async () => {
    const fields = Array.from({ length: 40 }, (_, i) => ({ id: `f${i + 1}`, type: 'EMAIL' as const, required: false }));
    const out = await planTask({ request: 'fill', taskType: 'fill_form', fields, tags: [], vaultTypes: ['EMAIL'] }, await ctxFor(new FakeBackend()));
    expect(out.plans.length).toBe(3);
  });
  it('planner refuses to run if a raw value slipped into the request', async () => {
    const map = new PlaceholderMap();
    map.assign({ type: 'PAN', raw: 'ABCPR1234K', source: 'user', origin: 'user' });
    await expect(planTask({ request: 'fill PAN ABCPR1234K', taskType: 'fill_form', fields: [], tags: [], vaultTypes: [] }, await ctxFor(new FakeBackend(), map))).rejects.toThrow(GoldenRuleError);
  });
  it('drafter runs in the cloud online, on Nano offline, rules with nothing', async () => {
    const req = { taskType: 'summarise' as const, target: 'summary', instruction: 'Summarise', uses: [], content: 'The joining date is <DATE_1>. Bring documents to the office.' };
    expect((await draftText(req, await ctxFor(new FakeBackend()))).source).toBe('cloud');
    expect((await draftText(req, await ctxFor(new FakeBackend({ online: false })))).source).toBe('on-device');
    const none = await draftText(req, await ctxFor(new NoModelBackend()));
    expect(none.source).toBe('rules');
    expect(none.text).toContain('<DATE_1>');
  });
  it('code paths that must not call models can use the exploding backend', async () => {
    const ex = new ExplodingBackend();
    await expect(ex.generate()).rejects.toThrow('ExplodingBackend');
  });
});

describe('prompts and remote config', () => {
  beforeEach(() => resetPromptOverrides());
  it('local defaults, overrides ignore unknown or empty values', () => {
    expect(getPrompt('planner_system')).toBe(PROMPT_DEFAULTS.planner_system);
    expect(applyPromptOverrides({ planner_system: 'A new planner prompt that is long enough.', unknown: 'x', drafter_system: '' })).toBe(1);
    expect(getPrompt('planner_system')).toContain('new planner prompt');
  });
  it('remoteconfig.template.json matches the local defaults', () => {
    const file = JSON.parse(readFileSync(new URL('../../../firebase/remoteconfig.template.json', import.meta.url), 'utf8'));
    expect(file).toEqual(remoteConfigTemplate());
  });
});
