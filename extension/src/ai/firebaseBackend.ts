// Live Firebase AI Logic backend: hybrid inference with all four inference modes.
// API verified against firebase 13.4.0 (@firebase/ai 3.1.0) types and source and the hybrid web
// docs on 2026-11-30; see docs/NOTES.md for what has and has not run live.
import type { AI, GenerativeModel, HybridParams } from 'firebase/ai';
import type { InferenceMode } from '@twain/core';
import { initFirebase, getFirebaseApp, type FirebaseStatus } from '../firebase/init';
import { readFirebaseEnv } from '../firebase/config';
import {
  AccessDeniedError,
  ModelTimeoutError,
  NotConfiguredError,
  OfflineError,
  QuotaError,
  UnavailableError,
  type Availability,
  type GenerateRequest,
  type ModelBackend,
  type OnDeviceState,
} from './models';

/** Stable, fast, no shutdown date; also the SDK's own hybrid default. Override: VITE_CLOUD_MODEL. */
export const DEFAULT_CLOUD_MODEL = 'gemini-3.5-flash-lite';

/** Text in, text out, English: what the on-device session is created for. */
const LANG = [{ type: 'text' as const, languages: ['en'] }];
const CREATE_OPTIONS = { expectedInputs: LANG, expectedOutputs: LANG };

/** The slice of Chrome's Prompt API we need to ask whether Nano is ready. */
interface LanguageModelGlobal {
  availability(options?: unknown): Promise<string>;
}

type AiModule = Pick<typeof import('firebase/ai'), 'getAI' | 'getGenerativeModel' | 'GoogleAIBackend' | 'InferenceMode' | 'InferenceSource'>;

export interface FirebaseBackendDeps {
  init: () => Promise<FirebaseStatus>;
  app: () => unknown;
  loadAi: () => Promise<AiModule>;
  languageModel: () => LanguageModelGlobal | undefined;
  online: () => boolean;
  cloudModel: string;
}

function defaultDeps(): FirebaseBackendDeps {
  return {
    init: initFirebase,
    app: getFirebaseApp,
    loadAi: () => import('firebase/ai'),
    languageModel: () => (globalThis as { LanguageModel?: LanguageModelGlobal }).LanguageModel,
    online: () => typeof navigator === 'undefined' || navigator.onLine !== false,
    cloudModel: readFirebaseEnv().cloudModel || DEFAULT_CLOUD_MODEL,
  };
}

/** Map SDK / Prompt API errors to our typed errors. Never includes the request URL or body. */
export function mapAiError(e: unknown, online: boolean): Error {
  const err = e as { name?: string; code?: string; message?: string; customErrorData?: { status?: number; errorDetails?: unknown } };
  const status = err?.customErrorData?.status;
  const msg = (err?.message ?? '').replace(/https?:\/\/\S+/g, '');
  if (err?.name === 'AbortError' || err?.name === 'TimeoutError') return new ModelTimeoutError('model call aborted');
  if (status === 429) return new QuotaError('429', retryDelayMs(err.message ?? ''));
  if (status !== undefined && status >= 500) return new QuotaError(`cloud busy (${status})`, 800);
  if (status === 401 || status === 403 || err?.code === 'api-not-enabled') return new AccessDeniedError(`cloud refused the request (${status ?? err.code})`);
  if (!online || /failed to fetch|networkerror|network request failed|load failed/i.test(msg)) return new OfflineError('network error');
  if (err?.code === 'unsupported') return new UnavailableError('not supported here');
  return new UnavailableError(status ? `cloud error ${status}` : `model error ${err?.code ?? err?.name ?? ''}`.trim());
}

/** Google APIs report `retryDelay: "12s"` inside error details on 429. */
function retryDelayMs(message: string): number {
  const m = /"retryDelay"\s*:\s*"([\d.]+)s"/.exec(message);
  return m ? Math.round(Number(m[1]) * 1000) : 1000;
}

export class FirebaseBackend implements ModelBackend {
  readonly name = 'firebase' as const;
  private ai: Promise<{ mod: AiModule; ai: AI }> | null = null;
  private models = new Map<string, GenerativeModel>();
  private downloading = false;
  private deps: FirebaseBackendDeps;

  constructor(deps: Partial<FirebaseBackendDeps> = {}) {
    this.deps = { ...defaultDeps(), ...deps };
  }

  private async load(): Promise<{ mod: AiModule; ai: AI }> {
    this.ai ??= (async () => {
      const status = await this.deps.init();
      if (status.state !== 'ready') throw new NotConfiguredError(`firebase ${status.state}`);
      const mod = await this.deps.loadAi();
      return { mod, ai: mod.getAI(this.deps.app() as never, { backend: new mod.GoogleAIBackend() }) };
    })();
    try {
      return await this.ai;
    } catch (e) {
      this.ai = null; // allow a retry later
      throw e;
    }
  }

  /** Nano state straight from Chrome's Prompt API. Never triggers a download. */
  private async onDeviceState(): Promise<OnDeviceState> {
    const lm = this.deps.languageModel();
    if (!lm) return 'unavailable';
    try {
      const s = await lm.availability(CREATE_OPTIONS);
      return s === 'available' || s === 'downloadable' || s === 'downloading' ? s : 'unavailable';
    } catch {
      return 'unavailable';
    }
  }

  async availability(): Promise<Availability> {
    return { onDevice: await this.onDeviceState(), cloud: this.deps.online() };
  }

  private async model(mode: InferenceMode, system: string | undefined, jsonSchema: object | undefined): Promise<GenerativeModel> {
    const { mod, ai } = await this.load();
    const key = `${mode}|${system ?? ''}|${jsonSchema ? JSON.stringify(jsonSchema) : ''}`;
    let m = this.models.get(key);
    if (!m) {
      const params: HybridParams = {
        mode: mod.InferenceMode[mode],
        inCloudParams: {
          model: this.deps.cloudModel,
          generationConfig: { responseMimeType: 'application/json', temperature: 0 },
          ...(system ? { systemInstruction: system } : {}),
        },
        onDeviceParams: {
          createOptions: {
            ...CREATE_OPTIONS,
            ...(system ? { initialPrompts: [{ role: 'system' as const, content: [{ type: 'text' as const, value: system }] }] } : {}),
          },
          ...(jsonSchema ? { promptOptions: { responseConstraint: jsonSchema } } : {}),
        },
      };
      m = mod.getGenerativeModel(ai, params);
      this.models.set(key, m);
    }
    return m;
  }

  async generate(req: GenerateRequest): Promise<{ text: string; source: 'on-device' | 'cloud' }> {
    const nano = await this.onDeviceState();
    if (req.mode === 'ONLY_ON_DEVICE' && nano !== 'available') {
      // The SDK would wait for a download, or (with no Prompt API) have no adapter and go to the
      // cloud. Golden rule 2: refuse here, before the SDK sees the prompt.
      throw new UnavailableError(`on-device model ${nano}`);
    }
    if (req.mode !== 'ONLY_ON_DEVICE' && !this.deps.online() && nano !== 'available') throw new OfflineError('offline and no on-device model');
    if (req.mode === 'ONLY_IN_CLOUD' && !this.deps.online()) throw new OfflineError('offline');
    try {
      const model = await this.model(req.mode, req.system, req.jsonSchema);
      // SDK detail (callCloudOrDevice): without a Chrome adapter every mode goes to the cloud,
      // ONLY_ON_DEVICE included. Check before the prompt is handed over.
      if (req.mode === 'ONLY_ON_DEVICE' && !(model as unknown as { chromeAdapter?: unknown }).chromeAdapter) {
        throw new UnavailableError('no on-device adapter');
      }
      const r = await model.generateContent(req.prompt, { signal: req.signal });
      const { mod } = await this.load();
      // Anything the SDK does not explicitly report as on-device is treated as cloud.
      const source = r.response.inferenceSource === mod.InferenceSource.ON_DEVICE ? 'on-device' : 'cloud';
      return { text: r.response.text(), source };
    } catch (e) {
      if (e instanceof NotConfiguredError || e instanceof UnavailableError) throw e;
      const mapped = mapAiError(e, this.deps.online());
      console.warn('[twain] model call failed:', req.job, req.mode, mapped.name, mapped.message);
      throw mapped;
    }
  }

  /**
   * Start the Nano download. Chrome requires a user gesture, so this is called from a click
   * (onboarding / Settings), never on panel open.
   */
  async warmUp(onProgress: (p: number) => void): Promise<void> {
    const state = await this.onDeviceState();
    if (state === 'unavailable' || state === 'available' || this.downloading) return;
    this.downloading = true;
    try {
      const model = await this.model('PREFER_ON_DEVICE', undefined, undefined);
      await model.initializeDeviceModel((p) => onProgress(p));
      onProgress(1);
    } catch (e) {
      throw mapAiError(e, this.deps.online());
    } finally {
      this.downloading = false;
    }
  }
}

/** No models at all (empty .env.local, not mock). Every helper falls back to rules/templates. */
export class NoModelBackend implements ModelBackend {
  readonly name = 'none' as const;
  async availability(): Promise<Availability> {
    return { onDevice: 'unavailable', cloud: false };
  }
  async generate(): Promise<never> {
    throw new NotConfiguredError('no model backend');
  }
}
