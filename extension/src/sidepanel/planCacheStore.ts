// Plan cache persisted in chrome.storage.local. Plans hold only field ids, types and value
// references (tag-bearing plans are never cached), so they carry no private data.
import { MemoryPlanCache } from '../ai/planCache';
import type { Plan } from '../core/types';

const KEY = 'planCache';

export class PersistedPlanCache extends MemoryPlanCache {
  constructor() {
    super();
    void chrome.storage.local.get(KEY).then((r) => {
      const saved = r[KEY] as Record<string, Plan> | undefined;
      if (saved) for (const [k, v] of Object.entries(saved)) super.set(k, v);
    });
  }

  override set(k: string, p: Plan): void {
    super.set(k, p);
    void chrome.storage.local.set({ [KEY]: this.entries() });
  }
}
