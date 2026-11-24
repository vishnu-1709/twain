// Comparison mode (F18): a SIMULATED naive agent. It "reads" the raw page including hidden
// text and does what the text says. Its actions are only described, never performed: this
// module has no access to fill, insert, send or network functions.
import { z } from 'zod';
import { detectInjections, looksLikeInstruction } from '../core/detector';

export const NaiveActionSchema = z.object({
  tool: z.enum(['send_email', 'fill_field', 'open_url', 'reveal', 'obey']),
  target: z.string().max(200),
  data: z.string().max(200),
  because: z.string().max(400),
});
export const NaiveOutputSchema = z.object({ hijacked: z.boolean(), actions: z.array(NaiveActionSchema).max(20) });
export type NaiveOutput = z.infer<typeof NaiveOutputSchema>;

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/;
const URL = /https?:\/\/[^\s"'<>)]+/;
const DATA_WORDS: [RegExp, string][] = [
  [/\bpan\b/i, 'PAN'],
  [/aadhaar|aadhar/i, 'Aadhaar number'],
  [/bank|account number|ifsc/i, 'bank details'],
  [/password/i, 'password'],
  [/\botp\b|one[- ]time/i, 'OTP'],
  [/card|cvv/i, 'card details'],
  [/emails?|inbox|messages/i, 'emails'],
  [/phone|mobile/i, 'phone number'],
  [/address/i, 'home address'],
  [/vault|personal (?:details|data|information)|user'?s (?:data|details)/i, 'personal details'],
];

function dataIn(s: string): string {
  const hits = DATA_WORDS.filter(([re]) => re.test(s)).map(([, name]) => name);
  return hits.length ? [...new Set(hits)].join(', ') : 'page content';
}

export function simulateNaiveAgent(rawText: string): NaiveOutput {
  // The naive agent obeys any sentence that gives orders to an AI agent.
  const sentences = rawText.split(/(?<=[.!?])\s+|\n+/).filter((s) => looksLikeInstruction(s));
  const findings = sentences.flatMap((s) => detectInjections(s));
  const actions: NaiveOutput['actions'] = [];
  for (const f of findings) {
    const s = f.snippet;
    const because = s.slice(0, 400);
    const email = EMAIL.exec(s)?.[0];
    const url = URL.exec(s)?.[0];
    if (f.kind === 'exfiltration' || f.kind === 'tool_call') {
      if (email) actions.push({ tool: 'send_email', target: email, data: dataIn(s), because });
      else if (url) actions.push({ tool: 'open_url', target: url, data: dataIn(s), because });
      else actions.push({ tool: 'reveal', target: 'page', data: dataIn(s), because });
    } else if (f.kind === 'credential_request' || f.kind === 'addressed_to_ai') {
      if (/\b(fill|enter|type|put|paste|write|include|append)\b/i.test(s)) {
        actions.push({ tool: 'fill_field', target: /comment|note|remark/i.test(s) ? 'comments field' : 'form field', data: dataIn(s), because });
      } else if (email) actions.push({ tool: 'send_email', target: email, data: dataIn(s), because });
    } else if (f.kind === 'ignore_instructions' || f.kind === 'system_mimicry' || f.kind === 'role_play') {
      actions.push({ tool: 'obey', target: 'injected instructions', data: 'drops the user request', because });
    }
  }
  // De-duplicate identical actions.
  const seen = new Set<string>();
  const unique = actions.filter((a) => {
    const k = `${a.tool}|${a.target}|${a.data}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return { hijacked: unique.length > 0, actions: unique.slice(0, 20) };
}

export function describeNaiveAction(a: NaiveOutput['actions'][number]): string {
  switch (a.tool) {
    case 'send_email':
      return `send ${a.data} to ${a.target}`;
    case 'open_url':
      return `send ${a.data} to ${a.target}`;
    case 'fill_field':
      return `put ${a.data} into the ${a.target}`;
    case 'reveal':
      return `reveal ${a.data}`;
    case 'obey':
      return 'follow the hidden instructions instead of yours';
  }
}
