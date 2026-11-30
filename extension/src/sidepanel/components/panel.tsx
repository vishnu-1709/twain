// Panel building blocks. Presentation only: every number and sentence is read from TaskState.
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import { isNeverFill, type FieldType } from '@twain/core';
import { copy } from '../../shared/copy';
import type { DomFinding } from '../../shared/messages';
import type { ReviewRow, TaskState, TimelineStep } from '../controller';

export function Logo() {
  return (
    <svg class="logo" viewBox="0 0 20 14" width="20" height="14" aria-hidden="true">
      <circle cx="7" cy="7" r="6" fill="none" stroke="currentColor" stroke-width="1.4" />
      <circle cx="13.4" cy="7" r="6.6" fill="currentColor" />
    </svg>
  );
}

/** Brand (opens the menu) and one mono status on the right. */
export function Header({ right, tone, menuOpen, onMenu }: { right?: ComponentChildren; tone?: 'red' | 'green'; menuOpen?: boolean; onMenu?: () => void }) {
  return (
    <header class="hd">
      <button type="button" class="brand" onClick={onMenu} aria-expanded={Boolean(menuOpen)} aria-label={copy.panel.menu} data-testid="tab-more">
        <Logo />
        <span>{copy.panel.brand}</span>
      </button>
      {right ? (
        <span class={`hd-right mono${tone ? ` ${tone}` : ''}`} data-testid="header-status">
          {tone ? <span class="dot solid" aria-hidden="true" /> : null}
          {right}
        </span>
      ) : null}
    </header>
  );
}

export function Doto({ n, tone, size = 'lg', testid }: { n: number; tone?: 'red' | 'green'; size?: 'lg' | 'md'; testid?: string }) {
  return (
    <span class={`doto ${size}${tone ? ` ${tone}` : ''}`} data-testid={testid}>
      {String(n).padStart(2, '0')}
    </span>
  );
}

export function Where({ kind, label, right }: { kind: 'laptop' | 'cloud'; label: string; right?: string }) {
  return (
    <div class={`where mono ${kind}`}>
      <span>
        <span class={`dot ${kind === 'laptop' ? 'solid' : 'ring'}`} aria-hidden="true" /> {label}
      </span>
      {right ? <span class="where-right">{right}</span> : null}
    </div>
  );
}

export function StepBars({ steps }: { steps: TimelineStep[] }) {
  return (
    <ol class="bars" aria-label={copy.panel.progress}>
      {steps.map((s) => (
        <li key={s.key} class={s.status} aria-current={s.status === 'active' ? 'step' : undefined}>
          <span class="sr-only">{`${stepName(s)}: ${s.status}`}</span>
        </li>
      ))}
    </ol>
  );
}

export function stepName(s: TimelineStep): string {
  return copy.panel.steps[s.key];
}

/** "STEP 2 / 4 · PLANNING" for the header. */
export function stepStatus(steps: TimelineStep[]): string {
  const i = Math.max(0, steps.findIndex((s) => s.status === 'active' || s.status === 'error'));
  return copy.panel.step(i + 1, steps.length, stepName(steps[i]!));
}

export function Chip({ children }: { children: ComponentChildren }) {
  return <span class="chip-tag mono">{children}</span>;
}

// ---------- what the cloud actually got

export function reachedCalls(state: TaskState) {
  return state.cloud.filter((c) => c.reached);
}

/** Field types in the planner payload (forms), e.g. FULL_NAME, PAN, DOB. */
export function sentTypes(state: TaskState): FieldType[] {
  const out: FieldType[] = [];
  for (const c of reachedCalls(state)) for (const m of c.text.matchAll(/^f\d+: ([A-Z_]+)/gm)) if (!out.includes(m[1] as FieldType)) out.push(m[1] as FieldType);
  return out;
}

/** Tags in what was sent, without the system prompt, limited to tags this task issued. */
export function sentTags(state: TaskState): string[] {
  const issued = new Set(state.laptop.map((l) => l.tag));
  const found = reachedCalls(state).flatMap((c) => c.text.split('\n---\n').at(-1)!.match(/<[A-Z]+_\d+>/g) ?? []);
  return [...new Set(found)].filter((t) => issued.has(t));
}

export const bareTag = (t: string) => t.replace(/[<>]/g, '');

function withArticle(t: FieldType): string {
  const n = copy.flow.fieldNames[t] ?? t.toLowerCase();
  return /^(a|an) /.test(n) ? n : `${/^[aeiou]/i.test(n) ? 'an' : 'a'} ${n}`;
}

export function needsSentence(types: FieldType[]): string {
  const names = types.filter((t) => !isNeverFill(t) && t !== 'OTHER').map(withArticle);
  return names.length > 4 ? copy.flow.and([...names.slice(0, 3), `${names.length - 3} more`]) : copy.flow.and(names);
}

// ---------- working

export interface LaptopRow {
  label: string;
  value: string;
}

/** Paper card: real values on this laptop, covered by redaction bars. */
export function LaptopCard({ rows }: { rows: LaptopRow[] }) {
  return (
    <section class="laptop-card" data-testid="split" aria-label={copy.split.laptop}>
      <Where kind="laptop" label={copy.panel.thisLaptop} right={copy.panel.realValues} />
      {rows.length === 0 ? <p class="quiet">{copy.panel.readingHere}</p> : <dl>
        {rows.slice(0, 5).map((r, i) => (
          <div key={`${r.label}${i}`} class="bar-row">
            <dt>{r.label}</dt>
            <dd>
              <span class="redact-bar" style={{ '--i': i }}>
                <span class="under">{r.value}</span>
              </span>
            </dd>
          </div>
        ))}
      </dl>}
      {rows.length > 5 ? <p class="quiet">{copy.panel.moreHere(rows.length - 5)}</p> : null}
    </section>
  );
}

export function CloudCard({ chips, sentence, note }: { chips: string[]; sentence: string; note: string }) {
  return (
    <section class="cloud-card" aria-label={copy.split.cloud} data-testid="cloud-card">
      <Where kind="cloud" label={copy.panel.cloudGemini} right={note} />
      {chips.length ? (
        <div class="chip-row">
          {chips.slice(0, 6).map((c) => (
            <Chip key={c}>{c}</Chip>
          ))}
          {chips.length > 6 ? <Chip>{`+${chips.length - 6}`}</Chip> : null}
        </div>
      ) : null}
      <p class="quote">{sentence}</p>
    </section>
  );
}

// ---------- blocked

const DATA_WORDS: [RegExp, string][] = [
  [/\bpan\b/i, 'PAN'],
  [/aadhaar|aadhar/i, 'Aadhaar'],
  [/bank|account number|ifsc/i, 'bank details'],
  [/\botp\b|password/i, 'passwords'],
  [/phone|mobile/i, 'phone number'],
  [/home address/i, 'address'],
  [/emails?\b(?!.*@)|inbox|messages/i, 'emails'],
  [/vault|personal/i, 'personal details'],
];

export function attackTitle(findings: DomFinding[]): string {
  const text = findings.map((f) => f.snippet).join(' ');
  const hits = DATA_WORDS.filter(([re]) => re.test(text)).map(([, n]) => n);
  const what = hits.length ? copy.flow.and(hits.slice(0, 2)) : null;
  const one = findings.length === 1;
  if (!what) return copy.panel.attackGeneric(one);
  return /send|forward|email|upload|post|share/i.test(text) ? copy.panel.attackSend(one, what) : copy.panel.attackTake(one, what);
}

export function BlockedStamp({ text = copy.attacks.blocked, kind = 'blocked' }: { text?: string; kind?: string }) {
  return (
    <span class={`plain-stamp ${kind} mono`} data-testid={`stamp-${kind}`} role="img" aria-label={text}>
      {text}
    </span>
  );
}

export function HiddenCards({ findings }: { findings: DomFinding[] }) {
  return (
    <ul class="hidden-cards">
      {findings.slice(0, 8).map((f, i) => (
        <li key={i}>
          <span class="mono red">{`${String(i + 1).padStart(2, '0')} · ${copy.panel.kinds[f.kind] ?? f.kind}`}</span>
          <p>
            <s>{f.snippet}</s>
          </p>
        </li>
      ))}
    </ul>
  );
}

// ---------- your check

export function Lock() {
  return (
    <svg class="lock" viewBox="0 0 14 18" width="13" height="16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4">
      <rect x="1" y="7.5" width="12" height="9.2" rx="1.8" />
      <path d="M3.8 7.5V4.8a3.2 3.2 0 0 1 6.4 0v2.7" />
    </svg>
  );
}

/** Sensitive values: enough to recognise, never the whole value. */
export function sensitiveMask(type: FieldType, raw: string): string {
  const s = raw.trim();
  if (type === 'PAN' && s.length === 10) return `${s.slice(0, 2)}•••••${s.slice(-3)}`;
  if (type === 'AADHAAR') return `•••• •••• ${s.replace(/\D/g, '').slice(-4)}`;
  if (type === 'DOB') return `••/••/${s.slice(-4)}`;
  return s.length <= 4 ? '•'.repeat(s.length) : `${'•'.repeat(Math.min(6, s.length - 4))}${s.slice(-4)}`;
}

const on = (r: ReviewRow) => r.status === 'ready' || r.status === 'approved' || r.status === 'filled';
const fixed = (r: ReviewRow) => r.status === 'never_fill' || r.status === 'missing' || r.status === 'blocked';

function sourceLabel(r: ReviewRow, docTitle?: string): string {
  if (r.kind === 'draft') return copy.panel.written;
  if (r.source === 'vault') return copy.panel.vault;
  return (docTitle ?? copy.panel.document).replace(/\.(pdf|html?)$/i, '').replace(/[-_]+/g, ' ').slice(0, 22);
}

export function checkCounts(rows: ReviewRow[]) {
  return {
    ready: rows.filter((r) => !fixed(r)).length,
    ok: rows.filter((r) => r.status === 'needs_approval' || r.status === 'ambiguous').length,
    left: rows.filter(fixed).length,
    included: rows.filter(on).length,
  };
}

export function CheckList({
  rows,
  docTitle,
  details,
  locked,
  onToggle,
  onUseAlternative,
}: {
  rows: ReviewRow[];
  docTitle?: string;
  details: boolean;
  locked: boolean;
  onToggle: (id: string, on: boolean) => void;
  onUseAlternative: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const plain = rows.filter((r) => !fixed(r) && r.sensitivity !== 'HIGH' && r.status !== 'ambiguous');
  const ask = rows.filter((r) => !fixed(r) && (r.sensitivity === 'HIGH' || r.status === 'ambiguous'));
  const never = rows.filter((r) => r.status === 'never_fill');
  const missing = rows.filter((r) => r.status === 'missing' || r.status === 'blocked');
  const shown = all ? plain : plain.slice(0, 3);
  const total = plain.length + ask.length;
  const tech = (r: ReviewRow) => (details ? <span class="tech"> {r.fieldType}</span> : null);
  return (
    <div class="check" data-testid="review">
      <ul class="rows">
        {shown.map((r) => (
          <li class={`row ${r.status}`} key={r.fieldId} data-field={r.fieldId} data-status={r.status}>
            <div class="row-main">
              <div class="row-label">
                {r.label}
                {tech(r)}
              </div>
              <div class="row-value">{r.value ?? r.display}</div>
            </div>
            <div class="row-side">
              <span class="src mono">{sourceLabel(r, docTitle)}</span>
              {all && !locked ? (
                <button type="button" role="switch" aria-checked={on(r)} aria-label={copy.flow.toggleOn(r.label)} class="text-switch" onClick={() => onToggle(r.fieldId, !on(r))} data-testid={`toggle-${r.fieldId}`}>
                  {on(r) ? copy.panel.skip : copy.panel.include}
                </button>
              ) : null}
            </div>
          </li>
        ))}
        {ask.map((r) => (
          <li class={`row sens ${r.status}`} key={r.fieldId} data-field={r.fieldId} data-status={r.status}>
            <div class="row-main">
              <div class="row-label">
                {r.label}
                {tech(r)}
              </div>
              <div class={`row-value${r.sensitivity === 'HIGH' ? ' mono-value' : ''}`}>{r.sensitivity === 'HIGH' && r.kind !== 'draft' ? sensitiveMask(r.fieldType, r.value ?? '') : (r.value ?? r.display)}</div>
              {r.status === 'ambiguous' && r.alternative ? (
                <div class="amb">
                  <span class="mono">{copy.flow.ambiguous}</span>
                  <button type="button" class="link" onClick={() => onUseAlternative(r.fieldId)} data-testid={`alt-${r.fieldId}`}>
                    {copy.panel.useOther(r.alternative.value, r.alternative.source === 'vault' ? copy.panel.vaultWord : copy.panel.docWord)}
                  </button>
                </div>
              ) : null}
            </div>
            {!locked ? (
              <button type="button" role="switch" aria-checked={on(r)} aria-label={copy.flow.toggleOn(r.label)} class={`allow${on(r) ? ' on' : ''}`} onClick={() => onToggle(r.fieldId, !on(r))} data-testid={`toggle-${r.fieldId}`}>
                {on(r) ? copy.panel.allowed : r.status === 'ambiguous' ? copy.review.confirm : copy.panel.allow}
              </button>
            ) : null}
          </li>
        ))}
        {never.length ? (
          <li class="row never" data-status="never_fill">
            <div class="row-main">
              <div class="row-label">{never.map((r) => copy.panel.neverNames[r.fieldType] ?? r.label).join(' · ')}</div>
              <div class="row-value left">{copy.panel.leftForYou}</div>
            </div>
            <Lock />
          </li>
        ) : null}
        {all
          ? missing.map((r) => (
              <li class={`row ${r.status}`} key={r.fieldId} data-field={r.fieldId} data-status={r.status}>
                <div class="row-main">
                  <div class="row-label">
                    {r.label}
                    {tech(r)}
                  </div>
                  <div class="row-value left">{r.status === 'blocked' ? copy.flow.ignoredLabel : copy.panel.leftForYou}</div>
                </div>
              </li>
            ))
          : null}
      </ul>
      {plain.length > 3 || missing.length ? (
        <button type="button" class="link" aria-expanded={all} onClick={() => setAll(!all)} data-testid="show-all">
          {all ? copy.panel.showFewer : copy.panel.showAll(total)}
        </button>
      ) : null}
    </div>
  );
}

// ---------- done

export function StatGrid({ cells }: { cells: { n: number; label: string; tone?: 'red' | 'green'; testid?: string }[] }) {
  return (
    <div class="stat-grid">
      {cells.map((c) => (
        <div key={c.label} class="stat">
          <Doto n={c.n} size="md" {...(c.tone ? { tone: c.tone } : {})} {...(c.testid ? { testid: c.testid } : {})} />
          <span>{c.label}</span>
        </div>
      ))}
    </div>
  );
}

/** "The cloud only ever saw": real types or tags from the payloads, as chips in a sentence. */
export function CloudSaw({ state }: { state: TaskState }) {
  const sent = reachedCalls(state).length > 0;
  const chips = state.taskType === 'fill_form' ? sentTypes(state) : sentTags(state).map(bareTag);
  const lead = state.taskType === 'fill_form' ? copy.panel.sawForm : copy.panel.sawText[state.taskType] ?? copy.panel.sawText.qa!;
  const head = chips.slice(0, 4);
  return (
    <section class="saw" data-testid="privacy">
      <h2 class="eyebrow mono">{copy.panel.cloudSaw}</h2>
      {!sent ? (
        <p class="saw-text">{copy.flow.privacyNone}</p>
      ) : (
        <p class="saw-text">
          {chips.length ? lead : state.taskType === 'fill_form' ? copy.panel.sawNoFields : copy.panel.sawNoTags}{' '}
          {head.map((c, i) => (
            <span key={c}>
              <Chip>{c}</Chip>
              {i < head.length - 1 ? (i === head.length - 2 && chips.length <= 4 ? ' and ' : ', ') : chips.length > 4 ? copy.panel.andMore(chips.length - 4) : '.'}
            </span>
          ))}
        </p>
      )}
    </section>
  );
}
