// Single entry point for every model call (CLAUDE.md rule 3). Enforces golden rule 1:
// raw private content only ever goes to ONLY_ON_DEVICE calls.
import { z, type ZodType } from 'zod';
import { knownValuePattern } from '@twain/core';
import type { InferenceMode, InferenceSource } from '@twain/core';

export type JobKind = 'spans' | 'field_typing' | 'extract' | 'plan' | 'draft' | 'naive' | 'selftest';

export interface ModelCall<T> {
  job: JobKind;
  mode: InferenceMode;
  schema: ZodType<T>;
  prompt: string;
  system?: string;
  /** True only for ONLY_ON_DEVICE calls that read raw content. */
  rawAllowed: boolean;
  timeoutMs: number;
  /**
   * The one user-approved exception to golden rule 1: comparison mode's naive agent on a page from
   * VITE_DEMO_SITE_ORIGIN with the demo persona. Set only by ai/naive.ts after checking the origin.
   */
  demoNaive?: boolean;
  /** Structured copy of what the prompt carries (fake models use it). Same privacy rules as prompt. */
  input?: unknown;
}

export interface ModelResult<T> {
  data: T;
  source: InferenceSource;
  ms: number;
}

export type OnDeviceState = 'available' | 'downloadable' | 'downloading' | 'unavailable';

export interface Availability {
  onDevice: OnDeviceState;
  cloud: boolean;
}

export interface GenerateRequest {
  job: JobKind;
  mode: InferenceMode;
  prompt: string;
  system?: string;
  input?: unknown;
  /** JSON Schema of the expected output (on-device responseConstraint). */
  jsonSchema?: object;
  signal: AbortSignal;
}

export interface ModelBackend {
  readonly name: 'fake' | 'firebase' | 'none';
  availability(): Promise<Availability>;
  generate(req: GenerateRequest): Promise<{ text: string; source: Exclude<InferenceSource, 'rules'> }>;
  /** Start on-device model download / session creation. Progress 0..1. */
  warmUp?(onProgress: (p: number) => void): Promise<void>;
}

// ---------- errors

export class GoldenRuleError extends Error {
  override name = 'GoldenRuleError';
}
export class ModelTimeoutError extends Error {
  override name = 'ModelTimeoutError';
}
export class InvalidOutputError extends Error {
  override name = 'InvalidOutputError';
}
export class QuotaError extends Error {
  override name = 'QuotaError';
  constructor(message = 'quota', public retryAfterMs = 0) {
    super(message);
  }
}
/** 401/403 or API not enabled: App Check, key or project setup. */
export class AccessDeniedError extends Error {
  override name = 'AccessDeniedError';
}
export class OfflineError extends Error {
  override name = 'OfflineError';
}
export class UnavailableError extends Error {
  override name = 'UnavailableError';
}
export class NotConfiguredError extends Error {
  override name = 'NotConfiguredError';
}

export const TIMEOUTS = { onDevice: 15_000, cloud: 10_000 } as const;

export function defaultTimeout(mode: InferenceMode): number {
  return mode === 'ONLY_ON_DEVICE' || mode === 'PREFER_ON_DEVICE' ? TIMEOUTS.onDevice : TIMEOUTS.cloud;
}

export function canReachCloud(mode: InferenceMode): boolean {
  return mode !== 'ONLY_ON_DEVICE';
}

/** Golden rule 1, checked before any call leaves this function. */
export function guardCall(call: Pick<ModelCall<unknown>, 'mode' | 'rawAllowed' | 'prompt' | 'system' | 'input' | 'demoNaive'> & { job?: JobKind }, rawValues: readonly string[] = [], vault: readonly RegExp[] = []): void {
  const demoException = call.demoNaive === true && call.job === 'naive' && call.mode === 'ONLY_IN_CLOUD';
  if (call.rawAllowed && call.mode !== 'ONLY_ON_DEVICE' && !demoException) {
    throw new GoldenRuleError(`raw content is only allowed in ONLY_ON_DEVICE calls (got ${call.mode})`);
  }
  // The demo exception still refuses any of the user's own (non-persona) values.
  if ((!call.rawAllowed || demoException) && canReachCloud(call.mode) && (rawValues.length || vault.length)) {
    const hay = `${call.system ?? ''}\n${call.prompt}\n${call.input === undefined ? '' : JSON.stringify(call.input)}`;
    for (const re of vault) {
      re.lastIndex = 0;
      if (re.test(hay)) throw new GoldenRuleError(`private vault value found in a ${call.mode} prompt`);
    }
    for (const raw of rawValues) {
      // Same matcher the redactor uses for known values: whole words, flexible digit spacing.
      const re = raw.trim().length >= 4 ? knownValuePattern(raw) : null;
      if (re && re.test(hay)) throw new GoldenRuleError(`raw private value found in a ${call.mode} prompt`);
    }
  }
}

/** Parse model text as JSON: tolerate code fences, nothing else. */
export function parseJsonText(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(t);
}

export interface CallOptions {
  /** Raw values of the current task; cloud-capable prompts must contain none. */
  rawValues?: readonly string[];
  /** Matchers for the user's vault values and their variants; the same ones redaction uses. */
  vaultMatchers?: readonly RegExp[];
  now?: () => number;
  /** Called once per attempt for the audit log. */
  onAttempt?: (info: { job: JobKind; mode: InferenceMode; source: InferenceSource; ms: number; ok: boolean; payload: string; note?: string }) => void;
}

function withTimeout<T>(p: (signal: AbortSignal) => Promise<T>, ms: number): Promise<T> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      ctrl.abort();
      reject(new ModelTimeoutError(`model call timed out after ${ms} ms`));
    }, ms);
  });
  return Promise.race([p(ctrl.signal), timeout]).finally(() => clearTimeout(timer));
}

const schemaCache = new WeakMap<object, object | null>();

/** JSON Schema for structured output. null when the zod schema cannot be expressed. */
function jsonSchemaOf(schema: ZodType<unknown>): object | null {
  const hit = schemaCache.get(schema);
  if (hit !== undefined) return hit;
  let out: object | null = null;
  try {
    out = z.toJSONSchema(schema, { unrepresentable: 'any' }) as object;
  } catch {
    out = null;
  }
  schemaCache.set(schema, out);
  return out;
}

/**
 * Run one model call: guard -> generate (with timeout) -> parse JSON -> zod.
 * One retry on invalid JSON / schema mismatch. Errors are typed so callers can fall back.
 */
export async function callModel<T>(call: ModelCall<T>, backend: ModelBackend, opts: CallOptions = {}): Promise<ModelResult<T>> {
  guardCall(call, opts.rawValues, call.demoNaive ? [] : opts.vaultMatchers);
  const now = opts.now ?? (() => Date.now());
  const payload = `${call.system ? `${call.system}\n---\n` : ''}${call.prompt}`;
  const jsonSchema = jsonSchemaOf(call.schema);
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt++) {
    const t0 = now();
    let source: InferenceSource = call.mode === 'ONLY_ON_DEVICE' ? 'on-device' : 'cloud';
    try {
      const res = await withTimeout(
        (signal) =>
          backend.generate({
            job: call.job,
            mode: call.mode,
            prompt: call.prompt,
            ...(call.system ? { system: call.system } : {}),
            ...(call.input === undefined ? {} : { input: call.input }),
            ...(jsonSchema ? { jsonSchema } : {}),
            signal,
          }),
        call.timeoutMs,
      );
      source = res.source;
      if (call.mode === 'ONLY_ON_DEVICE' && res.source !== 'on-device') {
        throw new GoldenRuleError('ONLY_ON_DEVICE call answered from the cloud');
      }
      let parsed: unknown;
      try {
        parsed = parseJsonText(res.text);
      } catch {
        throw new InvalidOutputError('model output is not JSON');
      }
      const r = call.schema.safeParse(parsed);
      if (!r.success) throw new InvalidOutputError(`model output failed schema: ${r.error.issues[0]?.message ?? ''}`);
      opts.onAttempt?.({ job: call.job, mode: call.mode, source, ms: now() - t0, ok: true, payload });
      return { data: r.data, source, ms: now() - t0 };
    } catch (e) {
      lastError = e;
      opts.onAttempt?.({ job: call.job, mode: call.mode, source, ms: now() - t0, ok: false, payload, note: e instanceof Error ? e.name : 'error' });
      if (e instanceof GoldenRuleError) throw e;
      if (!(e instanceof InvalidOutputError)) throw e;
    }
  }
  throw lastError;
}
