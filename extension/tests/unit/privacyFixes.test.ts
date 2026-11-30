import { describe, expect, it } from 'vitest';
import { FakeBackend } from '../../src/ai/fakeModels';
import { GoldenRuleError, guardCall } from '../../src/ai/models';
import { AuditLog } from '../../src/core/audit';
import { TaskController, type TaskState } from '../../src/sidepanel/controller';
import { copy } from '../../src/shared/copy';
import { MemoryStore, Vault } from '../../src/vault/vault';
import { vaultMatchers } from '@twain/core';
import { jsdomBridge, loadSitePage } from './dom';
import { PERSONA } from './helpers';

async function setup(fake: object, page: string, online = true) {
  const { vault } = await Vault.create(new MemoryStore(), 'correct horse battery staple', { iterations: 1000 });
  await vault.setMany(PERSONA as Record<string, string>);
  const backend = new FakeBackend(fake);
  const ctl = new TaskController({ backend, availability: () => backend.availability(), bridge: jsdomBridge(loadSitePage(page)), vault: () => vault, audit: new AuditLog(), online: () => online });
  return { backend, ctl };
}
const whenPending = (ctl: TaskController) =>
  new Promise<TaskState>((resolve) => {
    const off = ctl.subscribe((s) => {
      if (s?.pendingCloud) {
        off();
        resolve(s);
      }
    });
  });

describe('forms', () => {
  it('the planner is told the request, whether a document is open, and field types: nothing about the vault', async () => {
    const { backend, ctl } = await setup({}, 'demo/forms/kyc.html');
    await ctl.start('Fill this form from my vault');
    const plan = backend.calls.find((c) => c.job === 'plan')!;
    expect(plan.prompt).not.toMatch(/vault has/i);
    expect((plan.input as { vaultTypes: unknown[] }).vaultTypes).toEqual([]);
    const lines = plan.prompt.split('\n');
    expect(lines.slice(0, 4)).toEqual(['Request: Fill this form from my vault', 'Task type: fill_form', 'Sources open: none', 'Fields:']);
    for (const l of lines.slice(4)) expect(l).toMatch(/^f\d+: [A-Z_]+( required)?$/);
  });
});

describe('strict mode covers the typed request', () => {
  it('a typed request is previewed before the planner sees it; hidden words never leave', async () => {
    const { backend, ctl } = await setup({ onDevice: 'unavailable' }, 'demo/docs/offer-letter.html');
    const run = ctl.start('Summarise this page for Ravi Kumar');
    const st = await whenPending(ctl);
    expect(st.pendingCloud!.job).toBe('plan');
    expect(backend.calls).toEqual([]);
    st.pendingCloud!.instruction.forEach((t, i) => /^(Ravi|Kumar)$/.test(t.t) && ctl.toggleCloudWord('instruction', i));
    const next = whenPending(ctl);
    ctl.approveCloud();
    await next;
    ctl.approveCloud();
    await run;
    expect(backend.calls.map((c) => c.job)).toEqual(['plan', 'draft']);
    for (const c of backend.calls) expect(c.prompt).not.toMatch(/Ravi|Kumar/);
  });
  it('declining keeps the request on the laptop', async () => {
    const { backend, ctl } = await setup({ onDevice: 'unavailable' }, 'demo/forms/kyc.html');
    const run = ctl.start('Fill this form for Ravi Kumar');
    await whenPending(ctl);
    ctl.cancelCloud();
    const st = await run;
    expect(backend.calls).toEqual([]);
    expect(st.notes).toContain(copy.strict.planNotSent);
    expect(st.phase).toBe('review');
  });
});

describe('what the cloud saw', () => {
  it('offline: calls that ran on the laptop are not counted as reaching the cloud', async () => {
    const { ctl } = await setup({ online: false }, 'demo/forms/kyc.html', false);
    const st = await ctl.start('Fill this form from my vault');
    expect(st.cloud.some((c) => c.reached)).toBe(false);
  });
  it('online: the planning call reached the cloud', async () => {
    const { ctl } = await setup({}, 'demo/forms/kyc.html');
    const st = await ctl.start('Fill this form from my vault');
    expect(st.cloud.filter((c) => c.reached)).toHaveLength(1);
  });
});

describe('guard', () => {
  it('stops vault variants, not just exact values', () => {
    const m = vaultMatchers(PERSONA as never).map((x) => x.re);
    for (const p of ['from A. Raman', 'Raman, Asha', 'pan abcpr 1234 k', 'call 098765-43210', 'at Lake View Residency']) {
      expect(() => guardCall({ mode: 'PREFER_IN_CLOUD', rawAllowed: false, prompt: p }, [], m), p).toThrow(GoldenRuleError);
    }
    expect(() => guardCall({ mode: 'PREFER_IN_CLOUD', rawAllowed: false, prompt: 'from <PERSON_1>' }, [], m)).not.toThrow();
  });
});
