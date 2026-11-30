import { vaultMatchers, type FieldType } from '@twain/core';
import { QuotaError, TIMEOUTS, type Availability, type CallOptions, type ModelBackend } from './models';
import type { PlanCacheStore } from './planCache';

/** What every AI helper needs: the backend, current availability and the task's raw values. */
export interface AiContext {
  backend: ModelBackend;
  availability: Availability;
  /** Raw values in the current task (for the golden-rule guard). */
  rawValues: () => string[];
  /** The unlocked vault: its private values are redacted wherever they appear, with variants. */
  vaultEntries?: () => Partial<Record<FieldType, string>>;
  onAttempt?: CallOptions['onAttempt'];
  now?: () => number;
  /** Override model timeouts (tests). */
  timeouts?: { onDevice: number; cloud: number };
  /** Cap on the wait before retrying a 429 (default 2000 ms). */
  maxBackoffMs?: number;
  /** Plans that worked before for the same page shape (F27). */
  planCache?: PlanCacheStore;
  /** Page scope for the plan cache, e.g. origin + path. */
  cacheScope?: string;
  /**
   * Strict mode: called before any cloud-capable call that carries page, email or document text.
   * Returns the (possibly edited) text to send, or null if the user cancelled.
   */
  reviewCloud?: (r: CloudReview) => Promise<CloudReviewResult | null>;
}

export interface CloudReview {
  job: string;
  instruction: string;
  content: string;
}

export interface CloudReviewResult {
  instruction: string;
  content: string;
}

export function timeoutsOf(ctx: AiContext): { onDevice: number; cloud: number } {
  return ctx.timeouts ?? TIMEOUTS;
}

/** One retry after a short backoff when the cloud says 429. */
export async function withQuotaRetry<T>(ctx: AiContext, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (!(e instanceof QuotaError)) throw e;
    const wait = Math.min(e.retryAfterMs || 500, ctx.maxBackoffMs ?? 2000);
    await new Promise((r) => setTimeout(r, wait));
    return fn();
  }
}

export function callOptions(ctx: AiContext): CallOptions {
  return {
    rawValues: ctx.rawValues(),
    ...(ctx.vaultEntries ? { vaultMatchers: vaultMatchers(ctx.vaultEntries()).map((m) => m.re) } : {}),
    ...(ctx.onAttempt ? { onAttempt: ctx.onAttempt } : {}),
    ...(ctx.now ? { now: ctx.now } : {}),
  };
}

export function canUseOnDevice(ctx: AiContext): boolean {
  return ctx.availability.onDevice === 'available';
}

export function canUseAny(ctx: AiContext): boolean {
  return ctx.availability.cloud || canUseOnDevice(ctx);
}

/** Short reason for a fallback, for the UI and audit. */
export type FallbackReason = 'offline' | 'quota' | 'timeout' | 'invalid' | 'unavailable' | 'not_configured' | 'policy' | 'declined' | 'denied';

export function reasonOf(e: unknown): FallbackReason {
  const n = e instanceof Error ? e.name : '';
  switch (n) {
    case 'OfflineError':
      return 'offline';
    case 'QuotaError':
      return 'quota';
    case 'ModelTimeoutError':
      return 'timeout';
    case 'InvalidOutputError':
      return 'invalid';
    case 'NotConfiguredError':
      return 'not_configured';
    case 'AccessDeniedError':
      return 'denied';
    default:
      return 'unavailable';
  }
}
