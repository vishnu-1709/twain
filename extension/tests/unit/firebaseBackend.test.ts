import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { DEFAULT_CLOUD_MODEL, FirebaseBackend, mapAiError, type FirebaseBackendDeps } from '../../src/ai/firebaseBackend';
import { callModel, GoldenRuleError } from '../../src/ai/models';
import { runSelfTest } from '../../src/ai/selfTest';

type Nano = 'none' | 'available' | 'downloadable' | 'downloading' | 'unavailable';

/** Stub of firebase/ai with the SDK's own constant values and routing rules. */
function setup(opts: { nano?: Nano; online?: boolean; error?: unknown; text?: string; state?: string; noAdapter?: boolean; wrongSource?: string } = {}) {
  const nano = opts.nano ?? 'none';
  const params: { mode: string; inCloudParams: { model: string; systemInstruction?: string; generationConfig: unknown }; onDeviceParams: { createOptions: unknown; promptOptions?: unknown } }[] = [];
  const prompts: string[] = [];
  const download = vi.fn(async (cb: (p: number) => void) => [0, 0.5, 1].forEach(cb));
  const mod = {
    getAI: vi.fn(() => ({})),
    GoogleAIBackend: class {},
    InferenceMode: { PREFER_ON_DEVICE: 'prefer_on_device', ONLY_ON_DEVICE: 'only_on_device', ONLY_IN_CLOUD: 'only_in_cloud', PREFER_IN_CLOUD: 'prefer_in_cloud' },
    InferenceSource: { ON_DEVICE: 'on_device', IN_CLOUD: 'in_cloud' },
    getGenerativeModel: (_ai: unknown, p: never) => {
      params.push(p);
      const mode = (p as { mode: string }).mode;
      return {
        chromeAdapter: nano === 'none' || opts.noAdapter ? undefined : {},
        initializeDeviceModel: download,
        generateContent: async (prompt: string) => {
          prompts.push(prompt);
          if (opts.error) throw opts.error;
          const ready = nano === 'available' && !opts.noAdapter;
          const device = ready && (mode === 'only_on_device' || mode === 'prefer_on_device' || (mode === 'prefer_in_cloud' && opts.online === false));
          return { response: { text: () => opts.text ?? '{"ok":true}', inferenceSource: opts.wrongSource ?? (device ? 'on_device' : 'in_cloud') } };
        },
      };
    },
  };
  const deps: Partial<FirebaseBackendDeps> = {
    init: async () => ({ state: opts.state ?? 'ready', uid: null, appCheck: true }) as never,
    app: () => ({}),
    loadAi: async () => mod as never,
    languageModel: () => (nano === 'none' ? undefined : { availability: async () => nano }),
    online: () => opts.online ?? true,
    cloudModel: DEFAULT_CLOUD_MODEL,
  };
  return { backend: new FirebaseBackend(deps), params, prompts, download };
}

describe('FirebaseBackend routing', () => {
  it('no Nano: on-device calls refuse before the SDK sees the prompt; the rest run in the cloud', async () => {
    const s = setup();
    expect(await s.backend.availability()).toEqual({ onDevice: 'unavailable', cloud: true });
    const rows = await runSelfTest(s.backend);
    expect(rows.map((r) => r.source ?? r.error)).toEqual(['UnavailableError', 'cloud', 'cloud', 'cloud']);
    expect(s.prompts).toHaveLength(3);
  });
  it('Nano ready: ONLY/PREFER_ON_DEVICE run on the device with an on-device badge', async () => {
    const rows = await runSelfTest(setup({ nano: 'available' }).backend);
    expect(rows.map((r) => r.source)).toEqual(['on-device', 'on-device', 'cloud', 'cloud']);
  });
  it('offline with Nano: PREFER_IN_CLOUD runs on the device; ONLY_IN_CLOUD fails as offline', async () => {
    const rows = await runSelfTest(setup({ nano: 'available', online: false }).backend);
    expect(rows.map((r) => r.source ?? r.error)).toEqual(['on-device', 'on-device', 'on-device', 'OfflineError']);
  });
  it.each<Nano>(['downloadable', 'downloading', 'unavailable'])('Nano %s: ONLY_ON_DEVICE never waits and never reaches the SDK', async (nano) => {
    const s = setup({ nano });
    const rows = await runSelfTest(s.backend);
    expect(rows[0]!.error).toBe('UnavailableError');
    expect(s.prompts).toHaveLength(3);
  });
  it('ONLY_ON_DEVICE is refused if the SDK has no on-device adapter (it would go to the cloud)', async () => {
    const s = setup({ nano: 'available', noAdapter: true });
    await expect(callModel({ job: 'spans', mode: 'ONLY_ON_DEVICE', rawAllowed: true, schema: z.object({ ok: z.boolean() }), prompt: 'RAW', timeoutMs: 500 }, s.backend)).rejects.toThrow('no on-device adapter');
    expect(s.prompts).toEqual([]);
  });
  it('a cloud answer to an ONLY_ON_DEVICE call is rejected', async () => {
    const s = setup({ nano: 'available', wrongSource: 'in_cloud' });
    await expect(callModel({ job: 'spans', mode: 'ONLY_ON_DEVICE', rawAllowed: true, schema: z.object({ ok: z.boolean() }), prompt: 'x', timeoutMs: 500 }, s.backend)).rejects.toThrow(GoldenRuleError);
  });
  it('an unknown inference source is shown as cloud, never as on-device', async () => {
    const s = setup({ nano: 'available', wrongSource: 'somewhere' });
    const r = await callModel({ job: 'plan', mode: 'PREFER_IN_CLOUD', rawAllowed: false, schema: z.object({ ok: z.boolean() }), prompt: 'x', timeoutMs: 500 }, s.backend);
    expect(r.source).toBe('cloud');
  });
  it('passes mode, model, system text and structured output to both sides; reuses models', async () => {
    const s = setup({ nano: 'available' });
    const call = { job: 'extract' as const, mode: 'ONLY_ON_DEVICE' as const, rawAllowed: true, schema: z.object({ ok: z.boolean() }), system: 'SYS', prompt: 'x', timeoutMs: 500 };
    await callModel(call, s.backend);
    await callModel(call, s.backend);
    expect(s.params).toHaveLength(1);
    const p = s.params[0]!;
    expect(p.mode).toBe('only_on_device');
    expect(p.inCloudParams.model).toBe('gemini-3.5-flash-lite');
    expect(p.inCloudParams.systemInstruction).toBe('SYS');
    expect(JSON.stringify(p.inCloudParams.generationConfig)).toContain('application/json');
    expect(JSON.stringify(p.onDeviceParams.createOptions)).toContain('"languages":["en"]');
    expect(JSON.stringify(p.onDeviceParams.createOptions)).toContain('SYS');
    expect(JSON.stringify(p.onDeviceParams.promptOptions)).toContain('"ok"');
  });
  it('firebase not ready: not configured, no call', async () => {
    const s = setup({ state: 'error' });
    await expect(s.backend.generate({ job: 'plan', mode: 'PREFER_IN_CLOUD', prompt: 'x', signal: new AbortController().signal })).rejects.toThrow('firebase error');
    expect(s.prompts).toEqual([]);
  });
  it('model download runs only when Chrome says it is needed, and reports progress', async () => {
    const seen: number[] = [];
    const a = setup({ nano: 'downloadable' });
    await a.backend.warmUp((p) => seen.push(p));
    expect(a.download).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([0, 0.5, 1, 1]);
    for (const nano of ['none', 'available', 'unavailable'] as Nano[]) {
      const b = setup({ nano });
      await b.backend.warmUp(() => undefined);
      expect(b.download).not.toHaveBeenCalled();
    }
  });
});

describe('error mapping', () => {
  const ai = (status: number, message = '') => ({ name: 'AIError', code: 'fetch-error', message, customErrorData: { status } });
  it.each([
    [ai(429, '[{"retryDelay":"12s"}]'), 'QuotaError'],
    [ai(500), 'QuotaError'],
    [ai(503), 'QuotaError'],
    [ai(401), 'AccessDeniedError'],
    [ai(403), 'AccessDeniedError'],
    [{ code: 'api-not-enabled', message: 'x' }, 'AccessDeniedError'],
    [{ name: 'AbortError', message: 'x' }, 'ModelTimeoutError'],
    [{ code: 'error', message: 'Error fetching from https://x.test: Failed to fetch' }, 'OfflineError'],
    [{ code: 'unsupported', message: 'x' }, 'UnavailableError'],
    [ai(404), 'UnavailableError'],
  ])('%o -> %s', (e, name) => expect(mapAiError(e, true).name).toBe(name));
  it('reads retryDelay; messages never carry URLs or response text', () => {
    expect((mapAiError(ai(429, '"retryDelay": "12s"'), true) as { retryAfterMs?: number }).retryAfterMs).toBe(12000);
    expect(mapAiError(ai(403, 'https://secret.example/key=abc leaked'), true).message).toBe('cloud refused the request (403)');
    expect(mapAiError({ message: 'x' }, false).name).toBe('OfflineError');
  });
});
