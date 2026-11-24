import { describe, expect, it } from 'vitest';
import { normaliseValue, PlaceholderMap, resolveOverlaps } from '../../src/core/placeholders';
import { detectSpans } from '../../src/core/redactor';

const meta = { source: 'email' as const, origin: 'https://mail.google.com' };

describe('PlaceholderMap', () => {
  it('assigns sequential tags per type', () => {
    const m = new PlaceholderMap();
    expect(m.assign({ type: 'PAN', raw: 'ABCPR1234K', ...meta }).tag).toBe('<PAN_1>');
    expect(m.assign({ type: 'PERSON', raw: 'Asha Raman', ...meta }).tag).toBe('<PERSON_1>');
    expect(m.assign({ type: 'PERSON', raw: 'Kiran Rao', ...meta }).tag).toBe('<PERSON_2>');
  });
  it('same raw value gets the same tag (after normalisation)', () => {
    const m = new PlaceholderMap();
    const a = m.assign({ type: 'PHONE', raw: '+91 98765 43210', ...meta });
    const b = m.assign({ type: 'PHONE', raw: '9876543210', ...meta });
    const c = m.assign({ type: 'PERSON', raw: 'asha  RAMAN', ...meta });
    const d = m.assign({ type: 'PERSON', raw: 'Asha Raman', ...meta });
    expect(a.tag).toBe(b.tag);
    expect(c.tag).toBe(d.tag);
    expect(m.size).toBe(2);
  });
  it('different spellings get different tags (documented behaviour)', () => {
    const m = new PlaceholderMap();
    expect(m.assign({ type: 'PERSON', raw: 'Asha Raman', ...meta }).tag).not.toBe(m.assign({ type: 'PERSON', raw: 'A. Raman', ...meta }).tag);
  });
  it('labels sensitivity from type', () => {
    const m = new PlaceholderMap();
    expect(m.assign({ type: 'AADHAAR', raw: '4973 1586 2040', ...meta }).sensitivity).toBe('HIGH');
    expect(m.assign({ type: 'EMAIL', raw: 'a@b.example', ...meta }).sensitivity).toBe('MEDIUM');
    expect(m.assign({ type: 'DATE', raw: '06/01/2027', ...meta }).sensitivity).toBe('LOW');
  });
  it('redacts text consistently and restores it', () => {
    const m = new PlaceholderMap();
    const text = 'Dear Asha Raman,\nYour PAN ABCPR1234K is verified. Asha Raman, call 9876543210.';
    const red = m.redact(text, detectSpans(text), meta);
    expect(red).not.toContain('ABCPR1234K');
    expect(red).not.toContain('9876543210');
    expect(red).toContain('<PAN_1>');
    const restored = m.restore(red, { allowHigh: true });
    expect(restored.text).toBe(text);
    expect(restored.held).toEqual([]);
  });
  it('holds HIGH tags unless allowed or approved', () => {
    const m = new PlaceholderMap();
    m.assign({ type: 'PAN', raw: 'ABCPR1234K', ...meta });
    m.assign({ type: 'PERSON', raw: 'Asha Raman', ...meta });
    const r = m.restore('<PERSON_1> has PAN <PAN_1>', { allowHigh: false });
    expect(r.text).toBe('Asha Raman has PAN <PAN_1>');
    expect(r.held.map((v) => v.tag)).toEqual(['<PAN_1>']);
    expect(m.restore('<PAN_1>', { allowHigh: false, approved: new Set(['<PAN_1>']) }).text).toBe('ABCPR1234K');
  });
  it('drops unknown tags on restore', () => {
    const m = new PlaceholderMap();
    const r = m.restore('Send to <EMAIL_9>', { allowHigh: true });
    expect(r.text).toBe('Send to ');
    expect(r.unknown).toEqual(['<EMAIL_9>']);
  });
  it('wipe clears raw values and blocks reuse', () => {
    const m = new PlaceholderMap();
    const v = m.assign({ type: 'PAN', raw: 'ABCPR1234K', ...meta });
    m.wipe();
    expect(v.raw).toBe('');
    expect(m.size).toBe(0);
    expect(m.isWiped).toBe(true);
    expect(() => m.assign({ type: 'PAN', raw: 'X', ...meta })).toThrow();
  });
  it('tag list exposes tags and types only', () => {
    const m = new PlaceholderMap();
    m.assign({ type: 'PAN', raw: 'ABCPR1234K', ...meta });
    expect(JSON.stringify(m.tagList())).not.toContain('ABCPR1234K');
  });
});

describe('normalisation and overlaps', () => {
  it('normalises by type', () => {
    expect(normaliseValue('AADHAAR', '4973-1586-2040')).toBe('497315862040');
    expect(normaliseValue('PAN', 'abcpr1234k')).toBe('ABCPR1234K');
    expect(normaliseValue('AMOUNT', '₹25,000')).toBe('₹25000');
  });
  it('longer spans win overlaps', () => {
    const kept = resolveOverlaps([
      { start: 0, end: 10, type: 'PHONE', text: 'x', by: 'rules' },
      { start: 0, end: 14, type: 'ACCOUNT', text: 'y', by: 'rules' },
      { start: 20, end: 25, type: 'DATE', text: 'z', by: 'rules' },
    ]);
    expect(kept.map((k) => k.type)).toEqual(['ACCOUNT', 'DATE']);
  });
});
