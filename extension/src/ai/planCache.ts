// Plan cache (F27). When the cloud is rate-limited, offline or slow, a plan that worked before
// for the same page shape is reused. Plans hold only field ids, types and value refs — never raw
// values — and anything that mentions a tag is not cached (tags are per task). Cached plans are
// still validated by PlanSchema and the policy before running.
import { PlanSchema } from '../core/schemas';
import { TAG_IN_TEXT_RE } from '../core/schemas';
import type { Plan } from '../core/types';
import type { PlannerInput } from './planner';

export interface PlanCacheStore {
  get(key: string): Plan | undefined;
  set(key: string, plan: Plan): void;
}

export class MemoryPlanCache implements PlanCacheStore {
  private m = new Map<string, Plan>();
  constructor(seed: Record<string, Plan> = {}) {
    for (const [k, v] of Object.entries(seed)) this.m.set(k, v);
  }
  get(k: string) {
    return this.m.get(k);
  }
  set(k: string, p: Plan) {
    this.m.set(k, p);
    if (this.m.size > 200) this.m.delete(this.m.keys().next().value!);
  }
  entries(): Record<string, Plan> {
    return Object.fromEntries(this.m);
  }
}

/** Page shape: task type, field ids+types, source and vault coverage. No text at all. */
export function planCacheKey(input: Pick<PlannerInput, 'taskType' | 'fields' | 'contentSource' | 'vaultTypes'>, scope = ''): string {
  const fields = input.fields.map((f) => `${f.id}:${f.type}${f.required ? '!' : ''}`).join(',');
  return [scope, input.taskType, input.contentSource ?? '-', [...input.vaultTypes].sort().join('+'), fields].join('|');
}

export function cacheable(plan: Plan): boolean {
  return PlanSchema.safeParse(plan).success && !new RegExp(TAG_IN_TEXT_RE.source).test(JSON.stringify(plan));
}
