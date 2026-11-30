// Deterministic fake models for tests, e2e and mock mode (TWAIN_MOCK=1). They answer from the
// structured `input` using the same rules as the fallbacks, and they simulate where a call
// would run (on-device vs cloud) from the mode and the simulated availability.
import { essayTopic, typeField } from '../core/fieldTyper';
import { extractByRules } from '../core/extractRules';
import { templatePlans } from '../core/planTemplates';
import { detectSpans } from '@twain/core';
import { rulesDraft } from '../core/rulesDraft';
import type { DraftRequest } from '@twain/core';
import type { FieldType, TagType } from '@twain/core';
import type { PlannerInput } from './planner';
import {
  InvalidOutputError,
  OfflineError,
  QuotaError,
  UnavailableError,
  type Availability,
  type GenerateRequest,
  type JobKind,
  type ModelBackend,
  type OnDeviceState,
} from './models';
import { simulateNaiveAgent } from './naive';

export type FakeFailure = 'quota' | 'timeout' | 'invalid' | 'invalid_once' | 'offline';

export interface FakeOptions {
  onDevice?: OnDeviceState;
  online?: boolean;
  latencyMs?: number;
  fail?: Partial<Record<JobKind, FakeFailure>>;
}

export interface FakeCallRecord {
  job: JobKind;
  mode: GenerateRequest['mode'];
  source: 'on-device' | 'cloud';
  prompt: string;
  system?: string;
  input?: unknown;
}

const NAME_AFTER = /\b(?:with|by|meet|contact|cc) ([A-Z][a-z]+(?: [A-Z][a-z]+){1,2})\b/g;

function fakeSpans(text: string): { text: string; type: TagType }[] {
  const out: { text: string; type: TagType }[] = [];
  for (const s of detectSpans(text, { only: ['PERSON', 'ADDRESS', 'ORG', 'ID'] })) out.push({ text: s.text, type: s.type });
  for (const m of text.matchAll(NAME_AFTER)) {
    const name = m[1]!;
    if (!/\b(Pvt|Ltd|Limited|Technologies|Bank|University|College|Road|Street|January|February|March|April|May|June|July|August|September|October|November|December)\b/.test(name)) {
      out.push({ text: name, type: 'PERSON' });
    }
  }
  return out;
}

export class FakeBackend implements ModelBackend {
  readonly name = 'fake' as const;
  readonly calls: FakeCallRecord[] = [];
  private failedOnce = new Set<JobKind>();
  private progress = 0;

  constructor(public opts: FakeOptions = {}) {}

  set(opts: FakeOptions): void {
    this.opts = { ...this.opts, ...opts };
  }

  async availability(): Promise<Availability> {
    return { onDevice: this.opts.onDevice ?? 'available', cloud: this.opts.online ?? true };
  }

  async warmUp(onProgress: (p: number) => void): Promise<void> {
    if ((this.opts.onDevice ?? 'available') !== 'downloading') {
      onProgress(1);
      return;
    }
    for (this.progress = 0; this.progress < 1; this.progress = Math.round((this.progress + 0.25) * 100) / 100) {
      onProgress(this.progress);
      await new Promise((r) => setTimeout(r, this.opts.latencyMs ?? 0));
    }
    this.opts.onDevice = 'available';
    onProgress(1);
  }

  private route(mode: GenerateRequest['mode']): 'on-device' | 'cloud' {
    const nano = (this.opts.onDevice ?? 'available') === 'available';
    const online = this.opts.online ?? true;
    switch (mode) {
      case 'ONLY_ON_DEVICE':
        if (!nano) throw new UnavailableError('on-device model unavailable');
        return 'on-device';
      case 'PREFER_ON_DEVICE':
        if (nano) return 'on-device';
        if (online) return 'cloud';
        throw new OfflineError('offline and no on-device model');
      case 'PREFER_IN_CLOUD':
        if (online) return 'cloud';
        if (nano) return 'on-device';
        throw new OfflineError('offline and no on-device model');
      case 'ONLY_IN_CLOUD':
        if (!online) throw new OfflineError('offline');
        return 'cloud';
    }
  }

  async generate(req: GenerateRequest): Promise<{ text: string; source: 'on-device' | 'cloud' }> {
    const source = this.route(req.mode);
    this.calls.push({ job: req.job, mode: req.mode, source, prompt: req.prompt, ...(req.system ? { system: req.system } : {}), input: req.input });
    const failure = this.opts.fail?.[req.job];
    if (failure === 'timeout') {
      await new Promise<void>((_, reject) => req.signal.addEventListener('abort', () => reject(new Error('aborted'))));
    }
    if (failure === 'quota' && source === 'cloud') throw new QuotaError('429 Too Many Requests', 1000);
    if (failure === 'offline' && source === 'cloud') throw new OfflineError('network error');
    if (failure === 'invalid') return { text: 'Sure! Here is the plan you asked for.', source };
    if (failure === 'invalid_once' && !this.failedOnce.has(req.job)) {
      this.failedOnce.add(req.job);
      return { text: '{"oops": true', source };
    }
    if (this.opts.latencyMs) await new Promise((r) => setTimeout(r, this.opts.latencyMs));
    return { text: JSON.stringify(this.answer(req.job, req.input)), source };
  }

  private answer(job: JobKind, input: unknown): unknown {
    switch (job) {
      case 'spans': {
        const { text } = input as { text: string };
        return { spans: fakeSpans(text) };
      }
      case 'field_typing': {
        const { fields } = input as { fields: { id: string; label: string; tag: 'input' | 'select' | 'textarea'; inputType: string }[] };
        return {
          fields: fields.map((f) => {
            const type = typeField({ label: f.label, tag: f.tag, inputType: f.inputType });
            return type === 'ESSAY' ? { id: f.id, type, topic: essayTopic(f.label) } : { id: f.id, type };
          }),
        };
      }
      case 'extract': {
        const { text, want, hints } = input as { text: string; want: (FieldType | TagType)[]; hints?: Record<string, string[]> };
        return { values: extractByRules(text, want, hints) };
      }
      case 'plan': {
        const p = input as PlannerInput;
        const [plan] = templatePlans({
          taskType: p.taskType,
          request: p.request,
          fields: p.fields,
          // Like the real planner, the fake is not told which vault fields exist.
          vaultTypes: p.fields.map((f) => f.type),
          tags: p.tags,
          ...(p.contentSource ? { contentSource: p.contentSource } : {}),
        });
        return plan;
      }
      case 'draft':
        return { text: rulesDraft(input as DraftRequest) };
      case 'naive':
        return simulateNaiveAgent((input as { text: string }).text);
      case 'selftest':
        return { ok: true };
    }
  }
}

/** Throws on every call: used to prove a code path makes no model call. */
export class ExplodingBackend implements ModelBackend {
  readonly name = 'none' as const;
  async availability(): Promise<Availability> {
    return { onDevice: 'available', cloud: true };
  }
  async generate(): Promise<never> {
    throw new InvalidOutputError('ExplodingBackend was called');
  }
}
