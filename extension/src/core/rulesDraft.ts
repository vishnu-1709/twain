// Deterministic drafting from redacted text. Used as the last fallback (no model at all)
// and by the fake models. Input and output contain tags only.
import { extractTasksByRules } from './extractRules';
import type { DraftRequest } from '@twain/core';

const STOP = new Set('the a an and or of to in on for is are was be by with this that it at as from your you my we our what when how who where which does do please'.split(' '));

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 12 && !/^(dear|hi|hello|regards|thanks|sincerely|best)\b/i.test(s));
}

function words(s: string): string[] {
  return s.toLowerCase().match(/[a-z0-9<>_]+/g)?.filter((w) => !STOP.has(w) && w.length > 2) ?? [];
}

export function rulesDraft(req: DraftRequest): string {
  const content = req.content;
  if (req.taskType === 'extract_tasks') {
    const tasks = extractTasksByRules(content);
    if (!tasks.length) return 'No tasks found.';
    return tasks.map((t) => `- ${t.title}${t.due ? ` (due: ${t.due})` : ''}`).join('\n');
  }
  if (req.target === 'reply') {
    const to = req.uses.find((t) => t.startsWith('<PERSON_'));
    const intent = /intent:\s*([^.]+)/i.exec(req.instruction)?.[1]?.trim();
    const accept = intent && /\baccept/i.test(intent);
    const body = accept
      ? 'Thank you for the offer. I am happy to accept it and will complete the next steps on time.'
      : `Thank you for your email.${intent ? ` About your note: ${intent}.` : ''} I will get back to you shortly.`;
    return `Dear ${to ?? 'team'},\n\n${body}\n\nRegards`;
  }
  if (req.field) {
    const topic = req.field.topic ?? 'this question';
    const me = req.uses.find((t) => t.startsWith('<PERSON_'));
    return `${me ? `I am ${me}. ` : ''}I am applying because ${topic.replace(/\?$/, '').toLowerCase()} matters to me. I learn quickly, I work carefully, and I want to contribute from the first week.`;
  }
  if (req.taskType === 'qa' || /^answer/i.test(req.instruction)) {
    const q = words(req.instruction.replace(/^answer using only the content:\s*/i, ''));
    let best = '';
    let score = 0;
    for (const s of sentences(content)) {
      const w = new Set(words(s));
      const sc = q.filter((x) => w.has(x)).length;
      if (sc > score) {
        score = sc;
        best = s;
      }
    }
    return best ? best : 'The content does not say.';
  }
  const picked = sentences(content).slice(0, 5);
  return picked.length ? picked.map((s) => `- ${s}`).join('\n') : 'Nothing to summarise.';
}
