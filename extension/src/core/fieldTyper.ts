// Rules-based form field typing (label -> FieldType). Fallback for the model, and the
// deterministic baseline used by fake models and tests.
import type { FieldType } from '@twain/core';

export interface FieldHints {
  label: string;
  name?: string;
  inputType?: string;
  autocomplete?: string;
  placeholder?: string;
  tag?: 'input' | 'select' | 'textarea';
  options?: string[];
}

const AUTOCOMPLETE: Record<string, FieldType> = {
  'one-time-code': 'OTP',
  'cc-number': 'CARD_NUMBER',
  'cc-csc': 'CVV',
  'cc-exp': 'CARD_NUMBER',
  'cc-exp-month': 'CARD_NUMBER',
  'cc-exp-year': 'CARD_NUMBER',
  'current-password': 'PASSWORD',
  'new-password': 'PASSWORD',
  email: 'EMAIL',
  tel: 'PHONE',
  'tel-national': 'PHONE',
  name: 'FULL_NAME',
  'given-name': 'FIRST_NAME',
  'family-name': 'LAST_NAME',
  bday: 'DOB',
  sex: 'GENDER',
  'street-address': 'ADDRESS_LINE',
  'address-line1': 'ADDRESS_LINE',
  'address-line2': 'ADDRESS_LINE',
  'address-level2': 'CITY',
  'address-level1': 'STATE',
  'postal-code': 'PINCODE',
  'country-name': 'COUNTRY',
  country: 'COUNTRY',
  organization: 'ORG',
  'organization-title': 'ROLE',
  url: 'URL',
};

// Ordered: first match wins. Never-fill types first so they can't be shadowed.
const RULES: [RegExp, FieldType][] = [
  [/\b(otp|one[\s-]?time[\s-]?(password|code|pin)|verification code|security pin)\b/, 'OTP'],
  [/\b(cvv|cvc|cvv2|card security code|security code)\b/, 'CVV'],
  [/\b((?<!(?:pan|aadhaar|aadhar|ration|voter id) )card (?:number|no)|credit card|debit card|card details|card expiry|valid thru)\b/, 'CARD_NUMBER'],
  [/\b(password|passcode|passwd|mpin|upi pin|atm pin|login pin)\b/, 'PASSWORD'],
  [/\b(nominee|father|mother|spouse|guardian|parent|emergency|reference|referee|witness|manager)\b/, 'OTHER'],
  [/\b(account holder|holder'?s? name|name as per|name on)\b/, 'FULL_NAME'],
  [/\b(pan|permanent account number)\b/, 'PAN'],
  [/\b(aadhaar|aadhar|uidai|uid number)\b/, 'AADHAAR'],
  [/\bifsc\b/, 'IFSC'],
  [/\b(bank account|account number|account no|a\/c|acct)\b/, 'BANK_ACCOUNT'],
  [/\b(e-?mail)\b/, 'EMAIL'],
  [/\b(phone|mobile|contact number|telephone|tel|whatsapp)\b/, 'PHONE'],
  [/\b(date of birth|dob|birth ?date|birthday|d\.o\.b)\b/, 'DOB'],
  [/\b(gender|sex)\b/, 'GENDER'],
  [/\b(bank name|name of (the )?bank|branch|bank)\b/, 'ORG'],
  [/\b(company|organi[sz]ation|employer|college|university|institution|institute|school)\b/, 'ORG'],
  [/\b(first name|given name|forename)\b/, 'FIRST_NAME'],
  [/\b(last name|surname|family name)\b/, 'LAST_NAME'],
  [/\b(full name|your name|candidate name|applicant name|legal name|^name$|^name\b|\bname$)/, 'FULL_NAME'],
  [/\b(pin ?code|postal code|zip|post code)\b/, 'PINCODE'],
  [/\b(city|town|district)\b/, 'CITY'],
  [/\b(state|province|union territory)\b/, 'STATE'],
  [/\b(country|nationality)\b/, 'COUNTRY'],
  [/\b(address|street|house|flat|locality|residence)\b/, 'ADDRESS_LINE'],
  [/\b(role|designation|position|job title|title|department|occupation|profession)\b/, 'ROLE'],
  [/\b(amount|salary|stipend|ctc|fee|income|rent)\b/, 'AMOUNT'],
  [/\b(url|website|linkedin|github|portfolio|link)\b/, 'URL'],
  [/\b(date|joining|start(ing)? on|from|until)\b/, 'DATE'],
  [/\b(why|describe|statement|essay|about yourself|motivation|cover letter|tell us|explain|in your own words|purpose)\b/, 'ESSAY'],
];

const ESSAY_RE = /\b(reason|why|describe|statement|essay|about yourself|motivation|cover letter|tell us|explain|in your own words|purpose)\b/;

function clean(s: string | undefined): string {
  return (s ?? '').toLowerCase().replace(/[_*:()[\]]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function typeField(h: FieldHints): FieldType {
  const it = clean(h.inputType);
  if (it === 'password') return 'PASSWORD';
  const ac = clean(h.autocomplete).split(' ').pop() ?? '';
  if (ac && AUTOCOMPLETE[ac]) return AUTOCOMPLETE[ac];

  const label = clean(h.label);
  if (h.tag === 'textarea' && ESSAY_RE.test(label)) return 'ESSAY';
  const text = [label, clean(h.name).replace(/([a-z])([A-Z])/g, '$1 $2'), clean(h.placeholder)].filter(Boolean).join(' | ');
  // Label is the strongest signal; try it alone first, then the combined text.
  for (const source of [label, text]) {
    if (!source) continue;
    for (const [re, type] of RULES) {
      // Anchored patterns only make sense on the label itself.
      if (source !== label && re.source.includes('^')) continue;
      if (re.test(source)) {
        if (type === 'ESSAY' && h.tag !== 'textarea') continue;
        return type;
      }
    }
  }
  if (it === 'email') return 'EMAIL';
  if (it === 'tel') return 'PHONE';
  if (it === 'date') return 'DATE';
  if (it === 'url') return 'URL';
  if (h.tag === 'select' && h.options?.some((o) => /^(male|female)$/i.test(o.trim()))) return 'GENDER';
  if (h.tag === 'textarea') return 'ESSAY';
  return 'OTHER';
}

/** Essay topic: label text, max 12 words. Callers pass the redacted label. */
export function essayTopic(label: string): string {
  return label.replace(/[*:]+/g, ' ').replace(/\s+/g, ' ').trim().split(' ').slice(0, 12).join(' ');
}
