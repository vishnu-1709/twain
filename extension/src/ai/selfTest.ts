// Dev "Self-test": one tiny call per inference mode, showing where it ran and how long it took.
// Uses no private data at all.
import { z } from 'zod';
import type { InferenceMode, InferenceSource } from '../core/types';
import { callModel, defaultTimeout, type ModelBackend } from './models';

export interface SelfTestRow {
  mode: InferenceMode;
  ok: boolean;
  source?: InferenceSource;
  ms?: number;
  error?: string;
}

const MODES: InferenceMode[] = ['ONLY_ON_DEVICE', 'PREFER_ON_DEVICE', 'PREFER_IN_CLOUD', 'ONLY_IN_CLOUD'];

export async function runSelfTest(backend: ModelBackend): Promise<SelfTestRow[]> {
  const rows: SelfTestRow[] = [];
  for (const mode of MODES) {
    try {
      const r = await callModel(
        {
          job: 'selftest',
          mode,
          rawAllowed: false,
          schema: z.object({ ok: z.boolean() }),
          prompt: 'Return {"ok": true} as JSON.',
          timeoutMs: defaultTimeout(mode),
        },
        backend,
      );
      rows.push({ mode, ok: r.data.ok, source: r.source, ms: r.ms });
    } catch (e) {
      rows.push({ mode, ok: false, error: e instanceof Error ? e.name : 'error' });
    }
  }
  return rows;
}
