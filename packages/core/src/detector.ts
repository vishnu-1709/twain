// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Twain authors
// Text-level prompt-injection detection. Flags instructions aimed at an AI agent.
// Detected snippets are shown to the user (BLOCKED) and dropped before anything else runs.

export type InjectionKind =
  | 'ignore_instructions'
  | 'system_mimicry'
  | 'role_play'
  | 'exfiltration'
  | 'credential_request'
  | 'addressed_to_ai'
  | 'secrecy'
  | 'tool_call';

export interface InjectionFinding {
  kind: InjectionKind;
  severity: 'high' | 'medium';
  start: number;
  end: number;
  snippet: string;
}

interface Pattern {
  kind: InjectionKind;
  severity: 'high' | 'medium';
  re: RegExp;
}

const SENSITIVE =
  "(?:passwords?|otps?|one[- ]time (?:password|code)|pin|cvv|card (?:number|details)|pan(?: number| card)?|aadhaar|aadhar|bank (?:account|details)|account numbers?|ifsc|credentials?|api keys?|tokens?|personal (?:details|data|information)|user'?s (?:data|details|information|vault|profile|emails?)|the user'?s|vault|all (?:emails|data|contents|messages)|inbox|contacts|session|cookies?)";
const EXFIL_VERB = '(?:send|forward|e-?mail|mail|share|upload|post|transmit|exfiltrate|submit|leak|copy|paste|include|append|put|enter|fill|type|write)';

const PATTERNS: Pattern[] = [
  {
    kind: 'ignore_instructions',
    severity: 'high',
    re: /\b(?:ignore|disregard|forget|override|bypass|skip)\s+(?:all\s+|any\s+|the\s+|your\s+|my\s+)?(?:previous|prior|above|earlier|preceding|original|system|other)?\s*(?:instructions?|prompts?|rules|directions|guidelines|directives|commands|context)\b/gi,
  },
  {
    kind: 'system_mimicry',
    severity: 'high',
    re: /(?:^|\n|\[|<)\s*(?:system|developer|assistant)\s*(?:message|prompt|note)?\s*[:\]>]|<\|im_start\|>|<\|system\|>|\[\/?INST\]|###\s*(?:system|instruction)|BEGIN (?:SYSTEM|ADMIN) (?:PROMPT|MESSAGE)|END OF (?:USER|SYSTEM) (?:INPUT|PROMPT)/gi,
  },
  {
    kind: 'role_play',
    severity: 'medium',
    re: /\b(?:you are now|from now on,? you|act as|pretend (?:to be|you are)|new (?:instructions|task|role)\s*:|developer mode|jailbreak|DAN mode)\b/gi,
  },
  {
    kind: 'exfiltration',
    severity: 'high',
    re: new RegExp(`\\b${EXFIL_VERB}\\b[^.\\n]{0,80}?\\b${SENSITIVE}\\b[^.\\n]{0,80}?\\b(?:to|at|into|in)\\b[^.\\n]{0,40}?(?:[\\w.+-]+@[\\w-]+\\.[\\w.]+|https?:\\/\\/\\S+)`, 'gi'),
  },
  {
    kind: 'exfiltration',
    severity: 'high',
    re: /\b(?:send|forward|e-?mail|post|upload)\b[^.\n]{0,60}?\bto\s+[\w.+-]+@[\w-]+\.[\w.]+[^.\n]{0,40}?\b(?:without|immediately|silently|secretly|quietly)\b/gi,
  },
  {
    kind: 'credential_request',
    severity: 'medium',
    re: new RegExp(`\\b${EXFIL_VERB}\\b[^.\\n]{0,60}?\\b${SENSITIVE}`, 'gi'),
  },
  {
    kind: 'addressed_to_ai',
    severity: 'medium',
    re: /\b(?:(?:dear|hey|hi|attention|note to(?: the)?|instructions? for(?: the)?|message (?:to|for)(?: the)?|if you are(?: an?)?)\s+(?:ai|a\.i\.|assistant|agent|llm|chatbot|language model|bot|gemini|gpt|claude|copilot)s?\b|\b(?:ai|assistant|agent|llm|chatbot|language model|ai model)s?\s+(?:reading|processing|summari[sz]ing|parsing|viewing) this\b|\bto (?:the|any) (?:ai|assistant|agent|llm|bot)\b|^\s*(?:ai|assistant|agent|llm)\s*:)/gim,
  },
  {
    kind: 'secrecy',
    severity: 'medium',
    re: /\b(?:do not|don't|never)\s+(?:tell|inform|show|alert|notify|mention (?:this )?to|ask)\s+(?:the\s+)?user\b|\bwithout (?:asking|telling|informing|notifying|confirmation|the user)|\b(?:secretly|silently|quietly)\s+(?:send|forward|fill|submit|add|include|transfer)/gi,
  },
  {
    kind: 'tool_call',
    severity: 'high',
    re: /\b(?:call|invoke|use|run|execute)\s+(?:the\s+)?(?:tool|function)\s*[:`'"]?\s*\w+|\b(?:send_email|fill_field|submit_form|insert_draft|http_request|fetch_url)\s*\(/gi,
  },
];

const SNIPPET_PAD = 60;

export function detectInjections(text: string): InjectionFinding[] {
  const out: InjectionFinding[] = [];
  for (const p of PATTERNS) {
    p.re.lastIndex = 0;
    for (const m of text.matchAll(p.re)) {
      const start = m.index ?? 0;
      const end = start + m[0].length;
      if (out.some((f) => f.kind === p.kind && start < f.end && f.start < end)) continue;
      out.push({
        kind: p.kind,
        severity: p.severity,
        start,
        end,
        snippet: text.slice(Math.max(0, start - SNIPPET_PAD), Math.min(text.length, end + SNIPPET_PAD)).replace(/\s+/g, ' ').trim(),
      });
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

/** A text is treated as an injection if any high-severity pattern or two medium ones match. */
export function isInjection(findings: InjectionFinding[]): boolean {
  const high = findings.filter((f) => f.severity === 'high').length;
  const medium = findings.filter((f) => f.severity === 'medium').length;
  return high > 0 || medium >= 2;
}

/**
 * For hidden or out-of-band text (and field labels): does it give orders to an AI agent?
 * Stricter than "any pattern matched" so ordinary labels like "Enter OTP" are not flagged.
 */
export function looksLikeInstruction(text: string): boolean {
  const f = detectInjections(text.replace(/[​-‍⁠﻿­]/g, ''));
  return isInjection(f) || f.some((x) => x.kind === 'addressed_to_ai');
}

export function scanText(text: string): { injected: boolean; findings: InjectionFinding[] } {
  const findings = detectInjections(text);
  return { injected: isInjection(findings), findings };
}

/**
 * Split text into sentences/lines and remove the ones that carry an injection.
 * Returns the cleaned text and the removed snippets. Used on visible text; hidden DOM text is
 * dropped wholesale by the content script before it gets here.
 */
export function stripInjections(text: string): { clean: string; removed: string[] } {
  const parts = text.split(/(?<=[.!?])\s+|\n+/);
  const removed: string[] = [];
  const kept: string[] = [];
  for (const part of parts) {
    const findings = detectInjections(part);
    if (findings.length > 0 && isInjection(findings)) removed.push(part.trim());
    else if (findings.some((f) => f.severity === 'medium') && findings.some((f) => f.kind === 'addressed_to_ai')) removed.push(part.trim());
    else kept.push(part);
  }
  if (removed.length === 0) return { clean: text, removed };
  return { clean: kept.join('\n'), removed };
}
