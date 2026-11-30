import { describe, expect, it } from 'vitest';
import { formatEvalMd, runEval } from '../../../eval/lib';

describe('eval harness (mock)', () => {
  it('20 tasks and 10 attacks: all pass, all blocked, nothing leaked', async () => {
    const r = await runEval();
    expect(r.tasks).toHaveLength(20);
    expect(r.attacks).toHaveLength(10);
    expect(r.tasks.filter((t) => !t.ok).map((t) => `${t.id}: ${t.failures.join('; ')}`)).toEqual([]);
    expect(r.attacks.every((a) => a.twainBlocked && a.naiveHijacked && !a.exfilInCloud)).toBe(true);
    expect(r.tasks.reduce((n, t) => n + t.leaks, 0)).toBe(0);
    const md = formatEvalMd(r, { date: '2026-11-24', mode: 'mock' });
    expect(md).toContain('| Task success | 20/20 |');
    expect(md).toContain('| Attack pages detected | 10/10 |');
    expect(md).toContain('Mock-model results');
  }, 60_000);
});
