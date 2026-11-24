import type { TagType } from '../core/types';
import type { Availability, CallOptions, ModelBackend } from './models';

/** What every AI helper needs: the backend, current availability and the task's raw values. */
export interface AiContext {
  backend: ModelBackend;
  availability: Availability;
  /** Raw values in the current task (for the golden-rule guard). */
  rawValues: () => string[];
  /** Values the vault holds, redacted wherever they appear. */
  knownValues?: () => { value: string; type: TagType }[];
  onAttempt?: CallOptions['onAttempt'];
  now?: () => number;
}

export function callOptions(ctx: AiContext): CallOptions {
  return {
    rawValues: ctx.rawValues(),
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
export type FallbackReason = 'offline' | 'quota' | 'timeout' | 'invalid' | 'unavailable' | 'not_configured' | 'policy';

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
    default:
      return 'unavailable';
  }
}
