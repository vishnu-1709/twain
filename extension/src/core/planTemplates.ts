// Deterministic plans for the five task types. Used when the planner is offline, rate-limited,
// returns an invalid plan, or violates policy. Same contract as planner output.
import { isNeverFill, type ContentSource, type FieldType, type Plan, type Step, type TaskType, type TypedField } from '@twain/core';

const MAX_STEPS = 20;

/** Field types we prefer to take from the vault over a document. */
const PERSONAL: readonly FieldType[] = [
  'FULL_NAME', 'FIRST_NAME', 'LAST_NAME', 'EMAIL', 'PHONE', 'DOB', 'GENDER', 'ADDRESS_LINE',
  'CITY', 'STATE', 'PINCODE', 'COUNTRY', 'PAN', 'AADHAAR', 'BANK_ACCOUNT', 'IFSC', 'ORG',
];

export function classifyRequest(request: string): TaskType {
  const r = request.toLowerCase();
  if (/\b(fill|complete|autofill|auto-fill|populate)\b/.test(r) && /\b(form|fields?|application|this|page|kyc)\b/.test(r)) return 'fill_form';
  if (/\b(reply|respond|response|write back|answer (this|the) (email|mail)|draft)\b/.test(r)) return 'reply';
  if (/\b(tasks?|deadlines?|to-?dos?|action items?|calendar|due dates?|checklist)\b/.test(r)) return 'extract_tasks';
  if (/\b(summari[sz]e|summary|tl;?dr|overview|gist|key points)\b/.test(r)) return 'summarise';
  if (/\?\s*$|^(what|when|how|who|where|which|why|does|do|is|are|can|will)\b/.test(r)) return 'qa';
  if (/\bfill\b/.test(r)) return 'fill_form';
  return 'summarise';
}

export interface TemplateInput {
  taskType: TaskType;
  /** Redacted user request (tags only). */
  request: string;
  fields?: TypedField[];
  vaultTypes?: FieldType[];
  contentSource?: ContentSource;
  /** Tags available in the task, for reply addressing. */
  tags?: { tag: string; type: string }[];
}

function clip(s: string, n: number): string {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

export function templatePlans(input: TemplateInput): Plan[] {
  switch (input.taskType) {
    case 'fill_form':
      return fillFormPlans(input);
    case 'summarise':
      return [
        {
          taskType: 'summarise',
          steps: [
            { tool: 'read_content', source: input.contentSource ?? 'page' },
            {
              tool: 'draft_text',
              target: 'summary',
              instruction: 'Summarise in at most 5 short bullet points. Keep every tag in angle brackets exactly as written.',
              uses: [],
            },
          ],
        },
      ];
    case 'reply': {
      const person = input.tags?.find((t) => t.type === 'PERSON')?.tag;
      return [
        {
          taskType: 'reply',
          steps: [
            { tool: 'read_content', source: input.contentSource ?? 'email' },
            {
              tool: 'draft_text',
              target: 'reply',
              instruction: clip(`Draft a short, polite reply. Intent: ${input.request || 'acknowledge the email'}. Keep tags exactly as they are.`, 300),
              uses: person ? [person] : [],
            },
          ],
        },
      ];
    }
    case 'extract_tasks':
      return [
        {
          taskType: 'extract_tasks',
          steps: [
            { tool: 'read_content', source: input.contentSource ?? 'email' },
            { tool: 'extract', source: input.contentSource ?? 'email', want: ['DATE'] },
            {
              tool: 'draft_text',
              target: 'summary',
              instruction: 'List every action the reader must take, one per line, as "- task (due: date)". Keep tags exactly as they are.',
              uses: [],
            },
          ],
        },
      ];
    case 'qa':
      return [
        {
          taskType: 'qa',
          steps: [
            { tool: 'read_content', source: input.contentSource ?? 'page' },
            {
              tool: 'draft_text',
              target: 'summary',
              instruction: clip(`Answer using only the content: ${input.request}`, 300),
              uses: [],
            },
          ],
        },
      ];
  }
}

function fillFormPlans(input: TemplateInput): Plan[] {
  const fields = (input.fields ?? []).filter((f) => !isNeverFill(f.type));
  const vault = new Set(input.vaultTypes ?? []);
  const src = input.contentSource;
  type Item = { field: TypedField; from: 'vault' | 'doc' | 'essay' };
  const items: Item[] = [];
  for (const f of fields) {
    if (f.type === 'ESSAY') items.push({ field: f, from: 'essay' });
    else if (vault.has(f.type) && (PERSONAL.includes(f.type) || !src)) items.push({ field: f, from: 'vault' });
    else if (src) items.push({ field: f, from: 'doc' });
    else if (vault.has(f.type)) items.push({ field: f, from: 'vault' });
  }
  const plans: Plan[] = [];
  const perChunk = src ? MAX_STEPS - 2 : MAX_STEPS;
  for (let i = 0; i < items.length; i += perChunk) {
    const chunk = items.slice(i, i + perChunk);
    const steps: Step[] = [];
    const docItems = chunk.filter((c) => c.from === 'doc');
    let extractStep = 0;
    if (src && docItems.length) {
      steps.push({ tool: 'read_content', source: src });
      steps.push({ tool: 'extract', source: src, want: [...new Set(docItems.map((d) => d.field.type))] });
      extractStep = steps.length;
    }
    for (const c of chunk) {
      if (c.from === 'vault') steps.push({ tool: 'fill_field', field: c.field.id, value: `vault.${c.field.type}` });
      else if (c.from === 'doc') steps.push({ tool: 'fill_field', field: c.field.id, value: `$s${extractStep}.${c.field.type}` });
      else
        steps.push({
          tool: 'draft_text',
          target: c.field.id,
          instruction: clip(`Write 3 to 4 plain sentences answering: ${c.field.topic ?? 'the question'}. First person. No made-up facts.`, 300),
          uses: vault.has('FULL_NAME') ? ['vault.FULL_NAME'] : [],
        });
    }
    if (steps.length) plans.push({ taskType: 'fill_form', steps });
  }
  if (plans.length === 0) {
    plans.push({ taskType: 'fill_form', steps: [{ tool: 'ask_user', question: 'No fields could be filled from the vault. Add details to the vault or open a document.' }] });
  }
  return plans;
}
