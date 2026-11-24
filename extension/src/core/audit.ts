// Audit log per task (F11). Records every model call: where it ran and, for calls that can
// reach the cloud, exactly what was sent (tags only). The leak check (F13) counts raw private
// values found in any cloud-capable payload. It must be 0.
import type { InferenceMode, InferenceSource } from './types';

export interface AuditCall {
  at: number;
  job: string;
  mode: InferenceMode | 'NONE';
  source: InferenceSource;
  ms: number;
  ok: boolean;
  /** True when the call's mode can reach the cloud. */
  cloudCapable: boolean;
  /** What was sent. For ONLY_ON_DEVICE calls this is not stored. */
  payload: string;
  note?: string;
}

export interface AuditTask {
  id: number;
  startedAt: number;
  endedAt?: number;
  request: string; // redacted
  taskType: string;
  surface: string;
  calls: AuditCall[];
  blocked: { kind: string; snippet: string }[];
  outcome?: string;
  leakCount?: number;
}

export function isCloudCapable(mode: InferenceMode | 'NONE'): boolean {
  return mode === 'PREFER_ON_DEVICE' || mode === 'PREFER_IN_CLOUD' || mode === 'ONLY_IN_CLOUD';
}

function variants(raw: string): string[] {
  const t = raw.trim();
  const out = new Set<string>([t.toLowerCase()]);
  const digits = t.replace(/\D/g, '');
  if (digits.length >= 6 && digits.length >= t.replace(/\s/g, '').length - 4) {
    out.add(digits);
    if (digits.length > 10) out.add(digits.slice(-10)); // phone without country code
  }
  return [...out].filter((v) => v.length >= 4);
}

/** Count distinct raw values that appear in any cloud-capable payload. */
export function countLeaks(calls: AuditCall[], rawValues: string[]): number {
  const payloads = calls.filter((c) => c.cloudCapable).map((c) => c.payload.toLowerCase());
  const payloadDigits = payloads.map((p) => p.replace(/\D/g, ''));
  let n = 0;
  for (const raw of new Set(rawValues)) {
    const vs = variants(raw);
    const hit = vs.some((v) => (/^\d+$/.test(v) ? payloadDigits.some((p) => p.includes(v)) : payloads.some((p) => p.includes(v))));
    if (hit) n++;
  }
  return n;
}

export class AuditLog {
  private tasks: AuditTask[] = [];
  private nextId: number;

  constructor(startId = 1, existing: AuditTask[] = []) {
    this.nextId = startId;
    this.tasks = existing;
  }

  start(input: { request: string; taskType: string; surface: string; at: number }): AuditTask {
    const task: AuditTask = { id: this.nextId++, startedAt: input.at, request: input.request, taskType: input.taskType, surface: input.surface, calls: [], blocked: [] };
    this.tasks.push(task);
    return task;
  }

  record(task: AuditTask, call: Omit<AuditCall, 'cloudCapable'>): AuditCall {
    const cloudCapable = isCloudCapable(call.mode);
    const entry: AuditCall = { ...call, cloudCapable, payload: cloudCapable ? call.payload : '[raw content stayed on this device]' };
    task.calls.push(entry);
    return entry;
  }

  finish(task: AuditTask, outcome: string, rawValues: string[], at: number): number {
    task.endedAt = at;
    task.outcome = outcome;
    task.leakCount = countLeaks(task.calls, rawValues);
    return task.leakCount;
  }

  all(): AuditTask[] {
    return [...this.tasks];
  }

  get currentId(): number {
    return this.nextId;
  }

  /** Total raw values sent to cloud across all tasks (the leak seal). */
  totalLeaks(): number {
    return this.tasks.reduce((n, t) => n + (t.leakCount ?? 0), 0);
  }

  toJSON(): string {
    return JSON.stringify({ version: 1, tasks: this.tasks }, null, 2);
  }
}
