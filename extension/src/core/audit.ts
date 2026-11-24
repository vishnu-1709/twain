// Audit log per task (F11). Records every model call: where it ran and, for calls that can
// reach the cloud, exactly what was sent (tags only). The leak check (F13) counts raw private
// values found in any cloud-capable payload. It must be 0.
import { knownValuePattern } from '@twain/core';
import type { InferenceMode, InferenceSource } from '@twain/core';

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

/**
 * Count distinct raw values that appear in any cloud-capable payload. Uses the same matcher
 * as the redactor and the golden-rule guard: whole words, digits with any spacing.
 */
export function countLeaks(calls: AuditCall[], rawValues: string[]): number {
  const payloads = calls.filter((c) => c.cloudCapable).map((c) => c.payload);
  let n = 0;
  for (const raw of new Set(rawValues)) {
    if (raw.trim().length < 4) continue;
    const re = knownValuePattern(raw);
    if (re && payloads.some((p) => (re.lastIndex = 0, re.test(p)))) n++;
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

  /** Load saved tasks (decrypted from the vault); ids continue after the highest one. */
  restore(saved: AuditTask[]): void {
    const ids = new Set(this.tasks.map((t) => t.id));
    for (const t of saved) if (!ids.has(t.id)) this.tasks.push(t);
    this.tasks.sort((a, b) => a.id - b.id);
    this.nextId = Math.max(this.nextId, ...this.tasks.map((t) => t.id + 1));
  }

  clear(): void {
    this.tasks = [];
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
