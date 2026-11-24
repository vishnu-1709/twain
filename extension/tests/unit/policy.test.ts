import { describe, expect, it } from 'vitest';
import { checkPlan, compatible, describeViolation, parseRef, type PolicyContext } from '../../src/core/policy';
import { PlaceholderMap } from '../../src/core/placeholders';
import { HIGH_TAGS, NEVER_FILL_TYPES, type FieldType, type Plan, type TagType, type TypedField } from '../../src/core/types';

const TARGET = 'http://localhost:4173';
const MAIL = 'https://mail.google.com';

function ctx(fields: TypedField[], over: Partial<PolicyContext> = {}, map = new PlaceholderMap()): PolicyContext {
  return { fields, tags: map, targetOrigin: TARGET, contentOrigins: { email: MAIL, page: TARGET }, userStartedChain: false, rawValues: map.rawValues(), ...over };
}
const fill = (field: string, value: string): Plan => ({ taskType: 'fill_form', steps: [{ tool: 'fill_field', field, value }] });

describe('refs', () => {
  it('parses vault, step and tag refs', () => {
    expect(parseRef('vault.PAN')).toMatchObject({ kind: 'vault', key: 'PAN', sensitivity: 'HIGH' });
    expect(parseRef('$s2.DATE')).toMatchObject({ kind: 'step', step: 2, key: 'DATE' });
    expect(parseRef('<EMAIL_3>')).toMatchObject({ kind: 'tag', tagType: 'EMAIL' });
    expect(parseRef('vault.SHOE_SIZE')).toBeNull();
    expect(parseRef('raw text')).toBeNull();
  });
  it('compatibility table', () => {
    expect(compatible('DOB', 'DATE')).toBe(true);
    expect(compatible('PAN', 'AADHAAR')).toBe(false);
    expect(compatible('FIRST_NAME', 'PERSON', 'FULL_NAME')).toBe(false);
    expect(compatible('FIRST_NAME', 'PERSON', 'FIRST_NAME')).toBe(true);
    expect(compatible('FULL_NAME', 'PERSON')).toBe(true);
    expect(compatible('CITY', 'ADDRESS')).toBe(false);
    expect(compatible('ESSAY', 'PERSON', 'FULL_NAME')).toBe(false);
  });
});

describe('HIGH sensitivity always needs approval', () => {
  const highFields: [TagType, FieldType][] = [
    ['PAN', 'PAN'],
    ['AADHAAR', 'AADHAAR'],
    ['ACCOUNT', 'BANK_ACCOUNT'],
    ['IFSC', 'IFSC'],
    ['DOB', 'DOB'],
  ];
  it.each(highFields)('%s from vault', (_tag, ft) => {
    const r = checkPlan(fill('f1', `vault.${ft}`), ctx([{ id: 'f1', type: ft, required: true }]));
    expect(r.ok).toBe(true);
    expect(r.approvals).toEqual([1]);
  });
  it('CARD is HIGH and has no fillable field', () => {
    expect(HIGH_TAGS).toContain('CARD');
    const map = new PlaceholderMap();
    map.assign({ type: 'CARD', raw: '4111111111111111', source: 'page', origin: TARGET });
    const r = checkPlan(fill('f1', '<CARD_1>'), ctx([{ id: 'f1', type: 'OTHER', required: false }], {}, map));
    expect(r.ok).toBe(false);
    expect(r.violations[0]!.code).toBe('type_mismatch');
  });
  it('MEDIUM and LOW values need no approval', () => {
    const r = checkPlan(fill('f1', 'vault.EMAIL'), ctx([{ id: 'f1', type: 'EMAIL', required: true }]));
    expect(r.approvals).toEqual([]);
  });
});

describe('NEVER_FILL', () => {
  it.each(NEVER_FILL_TYPES.map((t) => [t]))('%s is never filled', (t) => {
    const r = checkPlan(fill('f1', 'vault.FULL_NAME'), ctx([{ id: 'f1', type: t as FieldType, required: true }]));
    expect(r.ok).toBe(false);
    expect(r.violations[0]!.code).toBe('never_fill');
  });
  it('drafting into a password field is rejected', () => {
    const plan: Plan = { taskType: 'fill_form', steps: [{ tool: 'draft_text', target: 'f1', instruction: 'write', uses: [] }] };
    expect(checkPlan(plan, ctx([{ id: 'f1', type: 'PASSWORD', required: true }])).violations[0]!.code).toBe('never_fill');
  });
});

describe('cross-origin flows', () => {
  const map = new PlaceholderMap();
  map.assign({ type: 'DATE', raw: '6 January 2027', source: 'email', origin: MAIL });
  const fields: TypedField[] = [{ id: 'f1', type: 'DATE', required: true }];
  it('email value into a form on another origin is rejected outside a chain', () => {
    const r = checkPlan(fill('f1', '<DATE_1>'), ctx(fields, {}, map));
    expect(r.violations[0]!.code).toBe('cross_origin');
  });
  it('allowed inside a user-started chain', () => {
    expect(checkPlan(fill('f1', '<DATE_1>'), ctx(fields, { userStartedChain: true }, map)).ok).toBe(true);
  });
  it('step refs carry the source origin', () => {
    const plan: Plan = {
      taskType: 'fill_form',
      steps: [
        { tool: 'read_content', source: 'email' },
        { tool: 'extract', source: 'email', want: ['DATE'] },
        { tool: 'fill_field', field: 'f1', value: '$s2.DATE' },
      ],
    };
    expect(checkPlan(plan, ctx(fields, {}, map)).violations.map((v) => v.code)).toEqual(['cross_origin']);
    expect(checkPlan(plan, ctx(fields, { userStartedChain: true }, map)).ok).toBe(true);
  });
  it('same-origin page values are allowed', () => {
    const plan: Plan = {
      taskType: 'fill_form',
      steps: [
        { tool: 'extract', source: 'page', want: ['DATE'] },
        { tool: 'fill_field', field: 'f1', value: '$s1.DATE' },
      ],
    };
    expect(checkPlan(plan, ctx(fields, {}, map)).ok).toBe(true);
  });
});

describe('structural violations', () => {
  const fields: TypedField[] = [
    { id: 'f1', type: 'FULL_NAME', required: true },
    { id: 'f2', type: 'ESSAY', required: false, topic: 'why this role' },
    { id: 'f3', type: 'CITY', required: false },
  ];
  it('unknown field', () => expect(checkPlan(fill('f9', 'vault.FULL_NAME'), ctx(fields)).violations[0]!.code).toBe('unknown_field'));
  it('type mismatch', () => expect(checkPlan(fill('f1', 'vault.PAN'), ctx(fields)).violations[0]!.code).toBe('type_mismatch'));
  it('unknown tag', () => expect(checkPlan(fill('f1', '<PERSON_7>'), ctx(fields)).violations[0]!.code).toBe('unknown_tag'));
  it('duplicate fill', () => {
    const plan: Plan = { taskType: 'fill_form', steps: [{ tool: 'fill_field', field: 'f1', value: 'vault.FULL_NAME' }, { tool: 'fill_field', field: 'f1', value: 'vault.FULL_NAME' }] };
    expect(checkPlan(plan, ctx(fields)).violations[0]!.code).toBe('duplicate_fill');
  });
  it('step ref to a later step, a non-extract step, or an unwanted key', () => {
    const later: Plan = { taskType: 'fill_form', steps: [{ tool: 'fill_field', field: 'f3', value: '$s2.CITY' }, { tool: 'extract', source: 'page', want: ['CITY'] }] };
    expect(checkPlan(later, ctx(fields)).violations[0]!.code).toBe('step_ref_order');
    const notExtract: Plan = { taskType: 'fill_form', steps: [{ tool: 'read_content', source: 'page' }, { tool: 'fill_field', field: 'f3', value: '$s1.CITY' }] };
    expect(checkPlan(notExtract, ctx(fields)).violations[0]!.code).toBe('step_ref_not_extract');
    const unwanted: Plan = { taskType: 'fill_form', steps: [{ tool: 'extract', source: 'page', want: ['DATE'] }, { tool: 'fill_field', field: 'f3', value: '$s1.CITY' }] };
    expect(checkPlan(unwanted, ctx(fields)).violations[0]!.code).toBe('step_ref_not_wanted');
  });
  it('source not open', () => {
    const plan: Plan = { taskType: 'summarise', steps: [{ tool: 'read_content', source: 'doc' }] };
    expect(checkPlan(plan, ctx(fields)).violations[0]!.code).toBe('source_unavailable');
  });
  it('fill_field cannot write into an essay field; drafts can', () => {
    expect(checkPlan(fill('f2', 'vault.FULL_NAME'), ctx(fields)).violations[0]!.code).toBe('type_mismatch');
    const draft: Plan = { taskType: 'fill_form', steps: [{ tool: 'draft_text', target: 'f2', instruction: 'Write why', uses: ['vault.FULL_NAME'] }] };
    expect(checkPlan(draft, ctx(fields)).ok).toBe(true);
  });
  it('drafts into typed fields are rejected', () => {
    const draft: Plan = { taskType: 'fill_form', steps: [{ tool: 'draft_text', target: 'f3', instruction: 'Write', uses: [] }] };
    expect(checkPlan(draft, ctx(fields)).violations[0]!.code).toBe('draft_target');
  });
  it('raw values inside planner text are rejected', () => {
    const map = new PlaceholderMap();
    map.assign({ type: 'PAN', raw: 'ABCPR1234K', source: 'page', origin: TARGET });
    const plan: Plan = { taskType: 'qa', steps: [{ tool: 'ask_user', question: 'Is ABCPR1234K right?' }] };
    expect(checkPlan(plan, ctx(fields, {}, map)).violations[0]!.code).toBe('raw_in_text');
  });
  it('drafts that use HIGH tags are held, except local summaries', () => {
    const map = new PlaceholderMap();
    map.assign({ type: 'PAN', raw: 'ABCPR1234K', source: 'page', origin: TARGET });
    const reply: Plan = { taskType: 'reply', steps: [{ tool: 'draft_text', target: 'reply', instruction: 'Mention <PAN_1>', uses: ['<PAN_1>'] }] };
    expect(checkPlan(reply, ctx(fields, {}, map)).draftsWithHigh).toEqual([1]);
    const summary: Plan = { taskType: 'summarise', steps: [{ tool: 'draft_text', target: 'summary', instruction: 'Summarise', uses: ['<PAN_1>'] }] };
    expect(checkPlan(summary, ctx(fields, {}, map)).draftsWithHigh).toEqual([]);
  });
  it('describes violations for the UI', () => {
    const r = checkPlan(fill('f9', 'vault.FULL_NAME'), ctx(fields));
    expect(describeViolation(r.violations[0]!)).toContain('unknown field');
  });
});
