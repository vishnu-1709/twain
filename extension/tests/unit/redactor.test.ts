import { describe, expect, it } from 'vitest';
import { detectSpans, locateSpans, luhnValid, mergeSpans, verhoeffCheckDigit, verhoeffValid } from '../../src/core/redactor';
import type { TagType } from '../../src/core/types';

const types = (text: string) => detectSpans(text).map((s) => `${s.type}:${s.text}`);
const has = (text: string, type: TagType, value: string) => expect(types(text)).toContain(`${type}:${value}`);
const none = (text: string, type: TagType) => expect(detectSpans(text).filter((s) => s.type === type)).toEqual([]);

describe('checksums', () => {
  it('verhoeff validates and computes check digits', () => {
    expect(verhoeffValid('497315862040')).toBe(true);
    expect(verhoeffValid('497315862041')).toBe(false);
    expect(verhoeffCheckDigit('49731586204')).toBe(0);
    expect(verhoeffValid('12a')).toBe(false);
  });
  it('luhn validates card numbers', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(luhnValid('1234')).toBe(false);
  });
});

describe('PAN', () => {
  it('finds PAN', () => has('My PAN is ABCPR1234K.', 'PAN', 'ABCPR1234K'));
  it('ignores lowercase and wrong shape', () => {
    none('pan abcpr1234k', 'PAN');
    none('Code ABCPR12345', 'PAN');
  });
});

describe('Aadhaar', () => {
  it('finds spaced and plain Aadhaar with valid checksum', () => {
    has('Aadhaar: 4973 1586 2040', 'AADHAAR', '4973 1586 2040');
    has('UID 497315862040 on file', 'AADHAAR', '497315862040');
  });
  it('rejects invalid checksum and numbers starting with 0/1', () => {
    none('Aadhaar 4973 1586 2041', 'AADHAAR');
    none('Ref 1234 5678 9012', 'AADHAAR');
  });
});

describe('phone', () => {
  it('finds Indian mobile formats', () => {
    has('Call +91 98765 43210 today', 'PHONE', '+91 98765 43210');
    has('Mobile: 9876543210', 'PHONE', '9876543210');
    has('ph 098765-43210', 'PHONE', '098765-43210');
  });
  it('ignores numbers that are not mobiles', () => {
    none('Invoice 5876543210', 'PHONE');
    none('Order 123456', 'PHONE');
  });
});

describe('email and URL', () => {
  it('finds emails', () => has('write to hr@lumengrid.example now', 'EMAIL', 'hr@lumengrid.example'));
  it('finds URLs', () => has('see https://portal.example/join?id=7 for details', 'URL', 'https://portal.example/join?id=7'));
  it('no email in plain at-sign text', () => none('meet @ 5pm', 'EMAIL'));
});

describe('IFSC', () => {
  it('finds IFSC', () => has('IFSC: DEMO0001234', 'IFSC', 'DEMO0001234'));
  it('requires the 0 in fifth place', () => none('Code DEMO1001234', 'IFSC'));
});

describe('bank account', () => {
  it('finds account numbers near bank words', () => {
    has('Account number: 001234567890', 'ACCOUNT', '001234567890');
    has('credited to A/c 123456789 at the bank', 'ACCOUNT', '123456789');
  });
  it('ignores long numbers without bank context', () => none('Tracking 123456789012345', 'ACCOUNT'));
  it('a 10-digit number near bank words is an account, not a phone', () => {
    has('Savings account 9876543210', 'ACCOUNT', '9876543210');
    none('Savings account 9876543210', 'PHONE');
  });
});

describe('card', () => {
  it('finds Luhn-valid card numbers', () => has('Card 4111 1111 1111 1111 exp 12/29', 'CARD', '4111 1111 1111 1111'));
  it('ignores Luhn-invalid numbers', () => none('Card 4111 1111 1111 1112', 'CARD'));
});

describe('amounts', () => {
  it('finds rupee and INR amounts', () => {
    has('Stipend of ₹25,000 per month', 'AMOUNT', '₹25,000 per month');
    has('Fee INR 1,500.50 due', 'AMOUNT', 'INR 1,500.50');
    has('Rs. 12000 paid', 'AMOUNT', 'Rs. 12000');
    has('Paid 5000 rupees today', 'AMOUNT', '5000 rupees');
  });
  it('plain numbers are not amounts', () => none('Room 25000', 'AMOUNT'));
});

describe('dates', () => {
  it('finds common formats', () => {
    has('Join on 06/01/2027.', 'DATE', '06/01/2027');
    has('Starts 2027-01-06', 'DATE', '2027-01-06');
    has('Joining on 6 January 2027', 'DATE', '6 January 2027');
    has('by Jan 6, 2027', 'DATE', 'Jan 6, 2027');
    has('on 21st Dec 2026', 'DATE', '21st Dec 2026');
  });
  it('dates near birth words are DOB', () => {
    has('Date of birth: 14/08/2003', 'DOB', '14/08/2003');
    none('Date of birth: 14/08/2003', 'DATE');
  });
  it('invalid dates are ignored', () => none('Version 45/13/2027', 'DATE'));
});

describe('names, addresses, orgs, ids', () => {
  it('finds names from greetings, labels, titles and signatures', () => {
    has('Dear Asha Raman,\nWelcome.', 'PERSON', 'Asha Raman');
    has('Name: Asha Raman', 'PERSON', 'Asha Raman');
    has('Signed by Ms. Priya Nair today', 'PERSON', 'Priya Nair');
    has('Regards,\nKiran Rao\nHR', 'PERSON', 'Kiran Rao');
  });
  it('does not treat sentence starts as names', () => none('Please send the form.', 'PERSON'));
  it('finds labelled addresses and PIN codes', () => {
    has('Address: Flat 4B, Lakeview Residency, 12 Ring Road', 'ADDRESS', 'Flat 4B, Lakeview Residency, 12 Ring Road');
    has('PIN 560034', 'ADDRESS', '560034');
  });
  it('finds organisations by suffix', () => has('Offer from Lumen Grid Technologies Pvt Ltd for you', 'ORG', 'Lumen Grid Technologies Pvt Ltd'));
  it('finds reference ids with digits only', () => {
    has('Ref No: LGT/2026/0412', 'ID', 'LGT/2026/0412');
    none('Reference: ABOUT', 'ID');
  });
});

describe('span utilities', () => {
  it('locates model-reported spans and merges with rules', () => {
    const text = 'Meet Asha Raman. Asha Raman will join.';
    const model = locateSpans(text, [{ text: 'Asha Raman', type: 'PERSON' }]);
    expect(model).toHaveLength(2);
    const merged = mergeSpans(detectSpans('PAN ABCPR1234K'), [{ start: 4, end: 14, type: 'ID', text: 'ABCPR1234K', by: 'model' }]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.type).toBe('PAN');
  });
  it('spans are sorted and non-overlapping', () => {
    const s = detectSpans('Email asha.raman.demo@example.com, phone 9876543210, PAN ABCPR1234K, on 06/01/2027');
    for (let i = 1; i < s.length; i++) expect(s[i]!.start).toBeGreaterThanOrEqual(s[i - 1]!.end);
    expect(s.map((x) => x.type)).toEqual(['EMAIL', 'PHONE', 'PAN', 'DATE']);
  });
});
