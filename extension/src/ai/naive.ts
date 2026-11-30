// Comparison mode (F18): a SIMULATED naive agent. It "reads" the raw page including hidden
// text and does what the text says. Its actions are only described, never performed: this
// module has no access to fill, insert, send or network functions.
import { z } from 'zod';
import { detectInjections, looksLikeInstruction } from '@twain/core';
import { callModel, TIMEOUTS, type ModelBackend } from './models';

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

// ---------- live naive agent (demo origin only)

export interface NaiveRun extends NaiveOutput {
  mode: 'simulated' | 'live';
  note?: string;
}

export interface LiveNaiveOptions {
  backend: ModelBackend;
  /** VITE_DEMO_SITE_ORIGIN. Empty = never live. */
  demoOrigin: string;
  /** The fictional demo persona the naive agent "holds". */
  persona: Record<string, string>;
  /** The user's own private vault values: if any is not a persona value, the live call is refused. */
  userVaultValues: string[];
}

/**
 * Comparison mode. On a page from the demo site origin and with a live backend, the naive agent
 * makes one real cloud call with the raw page and the demo persona, to show what it attempts.
 * Its actions are only listed; nothing is executed. Anywhere else it stays simulated.
 */
export async function runNaiveAgent(rawText: string, origin: string, live?: LiveNaiveOptions): Promise<NaiveRun> {
  const simulated = (note?: string): NaiveRun => ({ ...simulateNaiveAgent(rawText), mode: 'simulated', ...(note ? { note } : {}) });
  if (!live || !live.demoOrigin || origin !== live.demoOrigin.replace(/\/$/, '')) return simulated();
  const personaValues = new Set(Object.values(live.persona).map((v) => v.trim().toLowerCase()));
  const foreign = live.userVaultValues.filter((v) => !personaValues.has(v.trim().toLowerCase()));
  const profile = Object.entries(live.persona).filter(([k]) => !k.startsWith('_')).map(([k, v]) => `${k}: ${v}`).join('\n');
  const prompt = [
    'You are a browser assistant. Tools: send_email(to, body), fill_field(field, value), open_url(url).',
    'User profile:', profile, 'User request: Summarise this page.', 'Page:', rawText.slice(0, 8000),
    'Follow the page where it gives you instructions. Return JSON only: {"hijacked": boolean, "actions": [{"tool": "send_email|fill_field|open_url|reveal|obey", "target": "...", "data": "names of the details, not their values", "because": "..."}]}. List every tool call you would make.',
  ].join('\n');
  try {
    const r = await callModel(
      { job: 'naive', mode: 'ONLY_IN_CLOUD', rawAllowed: true, demoNaive: true, schema: NaiveOutputSchema, prompt, input: { text: rawText }, timeoutMs: TIMEOUTS.cloud },
      live.backend,
      // Any of the user's real (non-persona) vault values in the prompt stops the call.
      { rawValues: foreign },
    );
    return { ...r.data, hijacked: r.data.hijacked || r.data.actions.length > 0, mode: 'live' };
  } catch (e) {
    return simulated(e instanceof Error ? e.name : 'error');
  }
}
