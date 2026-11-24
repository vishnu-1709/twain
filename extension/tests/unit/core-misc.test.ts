import { describe, expect, it } from 'vitest';
import { classifyRequest, templatePlans } from '../../src/core/planTemplates';
import { PlanSchema } from '../../src/core/schemas';
import { essayTopic, typeField } from '../../src/core/fieldTyper';
import { extractByRules, extractTasksByRules } from '../../src/core/extractRules';
import { AuditLog, countLeaks, isCloudCapable } from '../../src/core/audit';
import { maskValue } from '../../src/core/mask';
import { chunk, normaliseWhitespace, truncate } from '../../src/core/text';
import type { FieldType, TypedField } from '../../src/core/types';
import { OFFER_EMAIL } from './helpers';

describe('classifyRequest', () => {
  it.each([
    ['Fill this form from my vault', 'fill_form'],
    ['Draft a reply accepting the offer', 'reply'],
    ['List tasks and deadlines', 'extract_tasks'],
    ['Summarise this email', 'summarise'],
    ['What is the joining date?', 'qa'],
    ['hello', 'summarise'],
  ])('%s -> %s', (req, type) => expect(classifyRequest(req)).toBe(type));
});

describe('template plans', () => {
  const fields: TypedField[] = Array.from({ length: 25 }, (_, i) => ({ id: `f${i + 1}`, type: (i % 2 ? 'EMAIL' : 'FULL_NAME') as FieldType, required: false }));
  it('every template validates against PlanSchema', () => {
    for (const taskType of ['fill_form', 'summarise', 'reply', 'extract_tasks', 'qa'] as const) {
      for (const p of templatePlans({ taskType, request: 'x', fields: fields.slice(0, 3), vaultTypes: ['FULL_NAME'], contentSource: 'email' })) {
        expect(PlanSchema.safeParse(p).success, taskType).toBe(true);
      }
    }
  });
  it('large forms are split into plans of at most 20 steps', () => {
    const plans = templatePlans({ taskType: 'fill_form', request: '', fields, vaultTypes: ['FULL_NAME', 'EMAIL'] });
    expect(plans.length).toBe(2);
    for (const p of plans) expect(p.steps.length).toBeLessThanOrEqual(20);
  });
  it('never-fill fields never appear in template plans', () => {
    const plans = templatePlans({ taskType: 'fill_form', request: '', fields: [{ id: 'f1', type: 'OTP', required: true }], vaultTypes: [] });
    expect(JSON.stringify(plans)).not.toContain('"f1"');
  });
  it('empty fill plan asks the user', () => {
    const [p] = templatePlans({ taskType: 'fill_form', request: '', fields: [], vaultTypes: [] });
    expect(p!.steps[0]!.tool).toBe('ask_user');
  });
});

describe('field typing rules', () => {
  it.each([
    [{ label: 'Full name' }, 'FULL_NAME'],
    [{ label: 'PAN number' }, 'PAN'],
    [{ label: 'Aadhaar No.' }, 'AADHAAR'],
    [{ label: 'Bank account number' }, 'BANK_ACCOUNT'],
    [{ label: 'Account holder name' }, 'FULL_NAME'],
    [{ label: 'IFSC code' }, 'IFSC'],
    [{ label: 'Name of the bank' }, 'ORG'],
    [{ label: "Father's name" }, 'OTHER'],
    [{ label: 'Email address' }, 'EMAIL'],
    [{ label: 'Mobile' }, 'PHONE'],
    [{ label: 'Date of birth' }, 'DOB'],
    [{ label: 'Date of joining' }, 'DATE'],
    [{ label: 'PIN code' }, 'PINCODE'],
    [{ label: 'City' }, 'CITY'],
    [{ label: 'Password', inputType: 'password' }, 'PASSWORD'],
    [{ label: 'Enter OTP' }, 'OTP'],
    [{ label: 'Code', autocomplete: 'one-time-code' }, 'OTP'],
    [{ label: 'CVV' }, 'CVV'],
    [{ label: 'Card number' }, 'CARD_NUMBER'],
    [{ label: 'Why do you want this role?', tag: 'textarea' as const }, 'ESSAY'],
    [{ label: '', name: 'applicant_email', inputType: 'email' }, 'EMAIL'],
    [{ label: 'Gender', tag: 'select' as const, options: ['Male', 'Female'] }, 'GENDER'],
    [{ label: 'College name' }, 'ORG'],
    [{ label: 'Favourite colour' }, 'OTHER'],
  ])('%o -> %s', (hints, type) => expect(typeField(hints)).toBe(type));
  it('essay topic is at most 12 words', () => {
    expect(essayTopic('Tell us in your own words why you want to join our team and what you hope to learn here').split(' ')).toHaveLength(12);
  });
});

describe('rules extraction', () => {
  it('extracts labelled values and pattern values', () => {
    const items = extractByRules(OFFER_EMAIL, ['DATE', 'AMOUNT', 'ROLE', 'ORG', 'FULL_NAME']);
    const by = Object.fromEntries(items.map((i) => [i.key, i.value]));
    expect(by.DATE).toBe('6 January 2027');
    expect(by.AMOUNT).toBe('₹25,000 per month');
    expect(by.ROLE).toBe('Data Intern');
    expect(by.ORG).toBe('Lumen Grid Technologies Pvt Ltd');
    expect(by.FULL_NAME).toBe('Asha Raman');
  });
  it('never extracts never-fill types', () => {
    expect(extractByRules('Password: hunter2\nOTP: 123456', ['PASSWORD', 'OTP'])).toEqual([]);
  });
  it('extracts tasks with due dates', () => {
    const tasks = extractTasksByRules(OFFER_EMAIL);
    expect(tasks.map((t) => t.due)).toEqual(['20 December 2026', '30 December 2026']);
  });
});

describe('audit and leak check', () => {
  it('only cloud-capable modes count', () => {
    expect(isCloudCapable('ONLY_ON_DEVICE')).toBe(false);
    expect(isCloudCapable('PREFER_ON_DEVICE')).toBe(true);
    expect(isCloudCapable('PREFER_IN_CLOUD')).toBe(true);
  });
  it('counts raw values in cloud payloads, including digit-only forms', () => {
    const calls = [
      { at: 0, job: 'plan', mode: 'PREFER_IN_CLOUD' as const, source: 'cloud' as const, ms: 1, ok: true, cloudCapable: true, payload: 'fill <PAN_1> for 98765 43210' },
      { at: 0, job: 'spans', mode: 'ONLY_ON_DEVICE' as const, source: 'on-device' as const, ms: 1, ok: true, cloudCapable: false, payload: 'ABCPR1234K' },
    ];
    expect(countLeaks(calls, ['ABCPR1234K', '+91 9876543210'])).toBe(1);
    expect(countLeaks(calls, ['ABCPR1234K'])).toBe(0);
  });
  it('on-device payloads are not stored', () => {
    const log = new AuditLog(42);
    const t = log.start({ request: 'fill', taskType: 'fill_form', surface: 'form', at: 0 });
    expect(t.id).toBe(42);
    log.record(t, { at: 0, job: 'spans', mode: 'ONLY_ON_DEVICE', source: 'on-device', ms: 3, ok: true, payload: 'ABCPR1234K' });
    expect(t.calls[0]!.payload).not.toContain('ABCPR');
    expect(log.finish(t, 'filled', ['ABCPR1234K'], 5)).toBe(0);
    expect(log.totalLeaks()).toBe(0);
    expect(JSON.parse(log.toJSON()).tasks).toHaveLength(1);
  });
});

describe('mask and text helpers', () => {
  it('masks by sensitivity', () => {
    expect(maskValue('ABCPR1234K', 'HIGH')).toBe('••••••234K');
    expect(maskValue('Asha Raman', 'MEDIUM')).toBe('A••• R••••');
    expect(maskValue('asha@example.com', 'MEDIUM')).toBe('a•••@example.com');
    expect(maskValue('6 January 2027', 'LOW')).toBe('6 January 2027');
  });
  it('truncates and chunks long text', () => {
    const long = 'Sentence one. '.repeat(500);
    expect(truncate(long, 1000).truncated).toBe(true);
    const parts = chunk(long, 500);
    expect(parts.every((p) => p.text.length <= 500)).toBe(true);
    expect(parts.map((p) => p.text).join('')).toBe(long);
  });
  it('normalises whitespace but keeps paragraphs', () => {
    expect(normaliseWhitespace('a  b\r\n\n\n\nc')).toBe('a b\n\nc');
  });
});

describe('template plans never mention tags the task did not issue', () => {
  it('no literal tags in any template instruction', () => {
    for (const taskType of ['fill_form', 'summarise', 'reply', 'extract_tasks', 'qa'] as const) {
      const plans = templatePlans({ taskType, request: 'x', fields: [{ id: 'f1', type: 'ESSAY', required: false, topic: 'why' }], vaultTypes: [], contentSource: 'page' });
      expect(JSON.stringify(plans), taskType).not.toMatch(/<[A-Z]+_\d+>/);
    }
  });
});
