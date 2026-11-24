import { describe, expect, it } from 'vitest';
import { PlaceholderMap } from '../../src/core/placeholders';
import { PRIVATE_VAULT_FIELDS, privateVaultValues, vaultSpans } from '../../src/core/vaultMatch';
import type { FieldType } from '../../src/core/types';
import { PERSONA } from './helpers';

const V = PERSONA as unknown as Partial<Record<FieldType, string>>;
const found = (text: string) => vaultSpans(text, V).map((s) => s.text);
const redact = (text: string) => new PlaceholderMap().redact(text, vaultSpans(text, V), { source: 'doc', origin: 'x' });

describe('names', () => {
  it.each([
    ['Asha Raman signed it.', 'Asha Raman'],
    ['ASHA   RAMAN signed it.', 'ASHA   RAMAN'],
    ['asha raman signed it.', 'asha raman'],
    ['Raman Asha signed it.', 'Raman Asha'],
    ['Raman, Asha signed it.', 'Raman, Asha'],
    ['A. Raman signed it.', 'A. Raman'],
    ['A Raman signed it.', 'A Raman'],
    ['Asha R. signed it.', 'Asha R.'],
    ['Raman, A. signed it.', 'Raman, A.'],
  ])('%s', (text, hit) => expect(found(text)).toEqual([hit]));
  it('first or last name alone', () => {
    expect(found('Thanks Asha, see you.')).toEqual(['Asha']);
    expect(found('Ms Raman will attend.')).toEqual(['Raman']);
  });
  it('does not match inside other words', () => {
    expect(found('Ashanti and Ramanujan met.')).toEqual([]);
  });
});

describe('addresses', () => {
  it('full line with changed spacing and each part', () => {
    expect(found('Lives at Flat 4B,  Lakeview Residency,12 Ring Road now.')).toEqual(['Flat 4B,  Lakeview Residency,12 Ring Road']);
    expect(found('Parcel left at Lakeview Residency gate.')).toEqual(['Lakeview Residency']);
    expect(found('Turn left on 12 ring road.')).toEqual(['12 ring road']);
    expect(found('Office in Bengaluru, PIN 560034.')).toEqual(['Bengaluru', '560034']);
  });
});

describe('phones', () => {
  it.each(['+91 98765 43210', '+919876543210', '9876543210', '98765-43210', '098765 43210', '(+91) 98765.43210', '0091 98765 43210'])('%s', (p) => {
    expect(found(`Call ${p} today`)).toHaveLength(1);
    expect(redact(`Call ${p} today`)).toBe('Call <PHONE_1> today');
  });
  it('does not match a longer number containing it', () => {
    expect(found('Ref 198765432109')).toEqual([]);
  });
});

describe('IDs', () => {
  it.each([
    ['Aadhaar 4973 1586 2040', '4973 1586 2040'],
    ['Aadhaar 497315862040', '497315862040'],
    ['Aadhaar 4973-1586-2040', '4973-1586-2040'],
    ['PAN abcpr1234k', 'abcpr1234k'],
    ['PAN ABCPR 1234 K', 'ABCPR 1234 K'],
    ['A/c 0012 3456 7890', '0012 3456 7890'],
    ['A/c 001234567890', '001234567890'],
    ['IFSC demo0001234', 'demo0001234'],
  ])('%s', (text, hit) => expect(found(text)).toEqual([hit]));
});

describe('email and date of birth', () => {
  it('email in any case', () => expect(found('Mail ASHA.RAMAN.DEMO@EXAMPLE.COM now')).toEqual(['ASHA.RAMAN.DEMO@EXAMPLE.COM']));
  it.each(['14/08/2003', '14-08-2003', '14.8.2003', '2003-08-14', '14 Aug 2003', '14th August 2003', 'August 14, 2003', 'Aug. 14 2003'])('DOB %s', (d) => {
    expect(found(`Born ${d}.`)).toEqual([d]);
  });
});

describe('scope', () => {
  it('generic vault words (gender, country, state, role) are not private', () => {
    expect(found('A Female student from Karnataka, India.')).toEqual([]);
    for (const f of ['GENDER', 'COUNTRY', 'STATE', 'ROLE'] as FieldType[]) expect(PRIVATE_VAULT_FIELDS).not.toContain(f);
  });
  it('guard values are exactly the private fields', () => {
    expect(privateVaultValues(V)).toContain(PERSONA.PAN);
    expect(privateVaultValues(V)).not.toContain(PERSONA.COUNTRY);
  });
  it('a document full of variants is fully tagged', () => {
    const doc = 'Dear A. Raman (Raman, Asha), your PAN abcpr 1234 k, phone 98765-43210 and DOB 14 Aug 2003 at Lakeview Residency are on file. Email asha.raman.demo@example.com.';
    const out = redact(doc);
    for (const v of ['Raman', 'Asha', 'abcpr', '98765', '2003', 'Lakeview', 'example.com']) expect(out).not.toContain(v);
  });
});
