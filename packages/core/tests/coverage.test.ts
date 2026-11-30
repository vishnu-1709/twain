// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import { detectSpans, vaultSpans, type FieldType } from '../src/index';

const V: Partial<Record<FieldType, string>> = { FULL_NAME: 'Asha Raman', FIRST_NAME: 'Asha', LAST_NAME: 'Raman', DOB: '14/08/2003', ADDRESS_LINE: 'Flat 4B, Lakeview Residency, 12 Ring Road' };

describe('formats the first rules missed', () => {
  it.each([
    ['Call +1 415 555 0132 now', 'PHONE:+1 415 555 0132'],
    ['Call +44 20 7946 0958', 'PHONE:+44 20 7946 0958'],
    ['Landline 080 4567 8900', 'PHONE:080 4567 8900'],
    ['Ref 123456789012 paid', 'ID:123456789012'],
    ['Aadhaar 4973 1586 2041', 'ID:4973 1586 2041'],
    ['Passport N1234567', 'ID:N1234567'],
    ['SSN 123-45-6789', 'ID:123-45-6789'],
    ['mail a.b [at] site.com', 'EMAIL:a.b [at] site.com'],
  ])('%s', (text, want) => expect(detectSpans(text).map((s) => s.type + ':' + s.text)).toEqual([want]));
  it.each(['In 2026 we hired 25 people', 'Room 204, block 4B', 'Version 10.4.2', 'Order 123456'])('leaves ordinary numbers: %s', (t) => expect(detectSpans(t)).toEqual([]));
});

describe('more vault variants', () => {
  it.each([
    ['user asharaman signed up', 'asharaman'],
    ['user asha_raman signed up', 'asha_raman'],
    ['signed A.R. today', 'A.R.'],
    ['at Lake View Residency gate', 'Lake View Residency'],
    ['born in August 2003', 'August 2003'],
  ])('%s', (text, want) => expect(vaultSpans(text, V).map((s) => s.text)).toEqual([want]));
  it('still misses typos and nicknames (documented limit)', () => {
    expect(vaultSpans('Ashaa wrote this', V)).toEqual([]);
  });
});
