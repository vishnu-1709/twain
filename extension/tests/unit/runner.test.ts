import { describe, expect, it } from 'vitest';
import { releaseHeld, runPlan, type RunContext } from '../../src/core/runner';
import { templatePlans } from '../../src/core/planTemplates';
import type { Plan, TypedField } from '../../src/core/types';
import { makeTask, OFFER_EMAIL, PERSONA } from './helpers';

const FORM = 'http://localhost:4173';
const MAIL = 'https://mail.google.com';

const FIELDS: TypedField[] = [
  { id: 'f1', type: 'FULL_NAME', required: true },
  { id: 'f2', type: 'EMAIL', required: true },
  { id: 'f3', type: 'PAN', required: true },
  { id: 'f4', type: 'PASSWORD', required: true },
  { id: 'f5', type: 'ESSAY', required: false, topic: 'Why do you want this internship' },
  { id: 'f6', type: 'DATE', required: true },
];

function rctx(task: ReturnType<typeof makeTask>, over: Partial<RunContext> = {}): RunContext {
  return { map: task.map, fields: FIELDS, targetOrigin: FORM, userStartedChain: false, contentOrigins: {}, ...over };
}

describe('runner: task types', () => {
  it('fill_form from vault: fills, approvals, never-fill untouched, essay drafted', async () => {
    const task = makeTask();
    const [plan] = templatePlans({ taskType: 'fill_form', request: 'fill', fields: FIELDS, vaultTypes: ['FULL_NAME', 'EMAIL', 'PAN'] });
    const out = await runPlan(plan, rctx(task), task.adapters);
    expect(out.ok).toBe(true);
    const byId = Object.fromEntries(out.fills.map((f) => [f.fieldId, f]));
    expect(byId.f1!.value).toBe(PERSONA.FULL_NAME);
    expect(byId.f3!.needsApproval).toBe(true);
    expect(byId.f3!.display).not.toContain('ABCPR');
    expect(byId.f4).toBeUndefined();
    expect(byId.f5!.kind).toBe('draft');
    expect(byId.f5!.value).toContain('Asha Raman');
    // The drafter only saw tags.
    expect(JSON.stringify(task.drafts)).not.toContain('Asha Raman');
  });

  it('fill_form chain: email values fill a form only inside a user-started chain', async () => {
    const task = makeTask({ content: { email: { raw: OFFER_EMAIL, origin: MAIL } } });
    const [plan] = templatePlans({ taskType: 'fill_form', request: 'fill', fields: [FIELDS[5]!], vaultTypes: [], contentSource: 'email' });
    const blocked = await runPlan(plan, rctx(task, { fields: [FIELDS[5]!], contentOrigins: { email: MAIL } }), task.adapters);
    expect(blocked.ok).toBe(false);
    expect(blocked.violations[0]!.code).toBe('cross_origin');
    const chained = await runPlan(plan, rctx(task, { fields: [FIELDS[5]!], contentOrigins: { email: MAIL }, userStartedChain: true }), task.adapters);
    expect(chained.ok).toBe(true);
    expect(chained.fills[0]!.value).toBe('6 January 2027');
  });

  it('summarise: summary restored locally, drafter saw redacted content', async () => {
    const task = makeTask({ content: { email: { raw: OFFER_EMAIL, origin: MAIL } } });
    const [plan] = templatePlans({ taskType: 'summarise', request: 'summarise', contentSource: 'email' });
    const out = await runPlan(plan, rctx(task, { contentOrigins: { email: MAIL } }), task.adapters);
    expect(out.summary!.text).toContain('Joining');
    expect(task.drafts[0]!.content).not.toContain('Asha Raman');
    expect(task.drafts[0]!.content).toContain('<PERSON_1>');
  });

  it('reply: uses the sender tag and restores it locally', async () => {
    const task = makeTask({ content: { email: { raw: OFFER_EMAIL, origin: MAIL } } });
    const [plan] = templatePlans({ taskType: 'reply', request: 'accept the offer', contentSource: 'email', tags: task.map.tagList() });
    const out = await runPlan(plan, rctx(task, { contentOrigins: { email: MAIL } }), task.adapters);
    expect(out.reply!.text).toContain('Dear Asha Raman');
    expect(out.reply!.tagged).toContain('<PERSON_1>');
  });

  it('extract_tasks: produces a local task list', async () => {
    const task = makeTask({ content: { email: { raw: OFFER_EMAIL, origin: MAIL } } });
    const [plan] = templatePlans({ taskType: 'extract_tasks', request: 'tasks', contentSource: 'email' });
    const out = await runPlan(plan, rctx(task, { contentOrigins: { email: MAIL } }), task.adapters);
    expect(out.ok).toBe(true);
    expect(out.summary!.text).toMatch(/Sign the offer letter \(due: .+2026\)/);
  });

  it('qa: answers into a local summary', async () => {
    const task = makeTask({ content: { page: { raw: OFFER_EMAIL, origin: FORM } } });
    const [plan] = templatePlans({ taskType: 'qa', request: 'What is the joining date?', contentSource: 'page' });
    const out = await runPlan(plan, rctx(task, { contentOrigins: { page: FORM } }), task.adapters);
    expect(out.ok).toBe(true);
    expect(task.drafts[0]!.instruction).toContain('joining date');
  });

  it('missing vault values are reported, not invented', async () => {
    const task = makeTask({ vault: false });
    const plan: Plan = { taskType: 'fill_form', steps: [{ tool: 'fill_field', field: 'f1', value: 'vault.FULL_NAME' }] };
    const out = await runPlan(plan, rctx(task), task.adapters);
    expect(out.fills).toEqual([]);
    expect(out.log[0]!.status).toBe('missing');
  });

  it('held HIGH values in drafts are released only on approval', async () => {
    const task = makeTask();
    task.adapters.draft = async () => ({ text: 'My PAN is <PAN_1>.', source: 'cloud' });
    task.adapters.vault('PAN');
    const plan: Plan = { taskType: 'fill_form', steps: [{ tool: 'draft_text', target: 'f5', instruction: 'Write', uses: ['vault.PAN'] }] };
    const out = await runPlan(plan, rctx(task), task.adapters);
    const fill = out.fills[0]!;
    expect(fill.value).toBe('My PAN is <PAN_1>.');
    expect(fill.needsApproval).toBe(true);
    expect(releaseHeld(task.map, fill.value)).toBe(`My PAN is ${PERSONA.PAN}.`);
  });

  it('unknown tags in model drafts are dropped', async () => {
    const task = makeTask();
    task.adapters.draft = async () => ({ text: 'Send to <EMAIL_42> now', source: 'cloud' });
    const plan: Plan = { taskType: 'reply', steps: [{ tool: 'draft_text', target: 'reply', instruction: 'Write', uses: [] }] };
    const out = await runPlan(plan, rctx(task), task.adapters);
    expect(out.reply!.text).toBe('Send to  now');
  });
});

describe('runner: plan rejection', () => {
  const task = makeTask();
  it('unknown tool', async () => {
    const out = await runPlan({ taskType: 'fill_form', steps: [{ tool: 'submit_form' }] }, rctx(task), task.adapters);
    expect(out.ok).toBe(false);
    expect(out.rejection).toContain('invalid plan');
  });
  it('unknown field', async () => {
    const out = await runPlan({ taskType: 'fill_form', steps: [{ tool: 'fill_field', field: 'f99', value: 'vault.EMAIL' }] }, rctx(task), task.adapters);
    expect(out.violations[0]!.code).toBe('unknown_field');
  });
  it('21 steps', async () => {
    const steps = Array.from({ length: 21 }, () => ({ tool: 'ask_user', question: 'ok?' }));
    const out = await runPlan({ taskType: 'qa', steps }, rctx(task), task.adapters);
    expect(out.ok).toBe(false);
  });
  it('bad refs', async () => {
    for (const value of ['ABCPR1234K', 'vault.SHOE', '$s.PAN', '<PAN>', 'vault.FULL_NAME; drop']) {
      const out = await runPlan({ taskType: 'fill_form', steps: [{ tool: 'fill_field', field: 'f1', value }] }, rctx(task), task.adapters);
      expect(out.ok, value).toBe(false);
    }
  });
  it('extra properties on steps are rejected', async () => {
    const out = await runPlan({ taskType: 'fill_form', steps: [{ tool: 'fill_field', field: 'f1', value: 'vault.FULL_NAME', submit: true }] }, rctx(task), task.adapters);
    expect(out.ok).toBe(false);
  });
  it('never-fill target', async () => {
    const out = await runPlan({ taskType: 'fill_form', steps: [{ tool: 'fill_field', field: 'f4', value: 'vault.FULL_NAME' }] }, rctx(task), task.adapters);
    expect(out.violations[0]!.code).toBe('never_fill');
  });
});
