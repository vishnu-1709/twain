// Default-view building blocks: plain language, one card level, mono only inside tag chips.
import { useState } from 'preact/hooks';
import { FIELD_TO_TAG, isNeverFill, type FieldType } from '@twain/core';
import { copy } from '../../shared/copy';
import type { DomFinding } from '../../shared/messages';
import type { LaptopEntry, ReviewRow, SurfaceKind, TaskState, TimelineStep } from '../controller';
import { LockIcon, Stamp } from './ui';

/** Small seal in the header: personal details sent to the cloud. */
export function SealPill({ count }: { count: number }) {
  return (
    <span class={`seal-pill${count === 0 ? ' ok' : ' bad'}`} data-testid="leak-seal" title={copy.leak.label}>
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="2 1.5" />
        <circle cx="8" cy="8" r="3" fill="currentColor" />
      </svg>
      <span data-testid="leak-count">{copy.flow.sentToCloud(count)}</span>
    </span>
  );
}

/** A tag chip: the only place the default view uses a monospace font. */
export function TagChip({ tag, animate = false }: { tag: string; animate?: boolean }) {
  return (
    <span class={`tag-chip${animate ? ' animate' : ''}`}>
      <span class="chip-bar" aria-hidden="true" />
      <span class="chip-text">{tag}</span>
    </span>
  );
}

function readLabel(surface: SurfaceKind): string {
  if (surface === 'gmail' || surface === 'demo-inbox') return copy.flow.steps.read.email;
  if (surface === 'pdf') return copy.flow.steps.read.pdf;
  if (surface === 'form') return copy.flow.steps.read.form;
  return copy.flow.steps.read.page;
}

/** One horizontal 4-step line with plain labels. */
export function ProgressLine({ steps, surface }: { steps: TimelineStep[]; surface: SurfaceKind }) {
  const label = (s: TimelineStep) =>
    s.key === 'read' ? readLabel(surface) : s.key === 'plan' ? copy.flow.steps.plan : s.key === 'review' ? copy.flow.steps.review : s.key === 'fill' ? copy.flow.steps.fill : copy.flow.steps.draft;
  const doneCount = steps.filter((s) => s.status === 'done').length;
  const activeIdx = steps.findIndex((s) => s.status === 'active');
  const progress = ((activeIdx >= 0 ? activeIdx + 0.5 : doneCount) / steps.length) * 100;
  return (
    <div class="progress" role="group" aria-label="Progress">
      <div class="progress-track" aria-hidden="true">
        <div class="progress-fill" style={{ width: `${Math.min(100, progress)}%` }} />
      </div>
      <ol class="progress-steps">
        {steps.map((s) => (
          <li key={s.key} class={s.status} aria-current={s.status === 'active' ? 'step' : undefined}>
            <span class="dot" aria-hidden="true" />
            {label(s)}
          </li>
        ))}
      </ol>
    </div>
  );
}

/** One dismissible banner for blocked hidden instructions. */
export function AttackBanner({ findings }: { findings: DomFinding[] }) {
  const [open, setOpen] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  if (!findings.length || dismissed) return null;
  return (
    <section class="banner attack" role="status" data-testid="findings">
      <div class="banner-row">
        <Stamp kind="blocked" />
        <p class="banner-text">{copy.flow.attackBanner(findings.length)}</p>
        <button class="icon-btn" onClick={() => setDismissed(true)} aria-label={copy.flow.dismiss}>
          ×
        </button>
      </div>
      <button class="link-btn" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? copy.flow.hideHidden : copy.flow.showHidden}
      </button>
      {open ? (
        <ul class="hidden-list">
          {findings.slice(0, 8).map((f, i) => (
            <li key={i}>
              <span class="hint">{copy.attacks.kinds[f.kind] ?? f.kind}</span>
              <span class="struck">{f.snippet}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function sourceHint(r: ReviewRow, docTitle?: string): string {
  if (r.kind === 'draft') return copy.flow.written;
  if (r.source === 'vault') return copy.flow.fromVault;
  if (r.source && r.source !== 'draft') return copy.flow.fromDoc(docTitle || r.origin || 'the document');
  return '';
}

function included(r: ReviewRow): boolean {
  return r.status === 'ready' || r.status === 'approved';
}

function Switch({ on, label, onChange, id }: { on: boolean; label: string; onChange: (v: boolean) => void; id: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} class={`switch${on ? ' on' : ''}`} onClick={() => onChange(!on)} data-testid={`toggle-${id}`}>
      <span class="knob" aria-hidden="true" />
    </button>
  );
}

/** Review list: human labels, masked values, a switch per field, one primary button. */
export function ReviewList({
  rows,
  docTitle,
  details,
  canFill,
  onToggle,
  onUseAlternative,
  onFill,
}: {
  rows: ReviewRow[];
  docTitle?: string;
  details: boolean;
  canFill: boolean;
  onToggle: (id: string, on: boolean) => void;
  onUseAlternative: (id: string) => void;
  onFill?: () => void;
}) {
  const count = rows.filter(included).length;
  return (
    <section class="review" aria-labelledby="review-title" data-testid="review">
      <h2 id="review-title">{copy.flow.reviewTitle}</h2>
      <ul class="rows">
        {rows.map((r) => {
          const fixed = r.status === 'never_fill' || r.status === 'missing' || r.status === 'blocked';
          const done = r.status === 'filled' || r.status === 'failed';
          const sensitive = r.sensitivity === 'HIGH' && !fixed;
          return (
            <li key={r.fieldId} class={`row ${r.status}`} data-field={r.fieldId} data-status={r.status}>
              <div class="row-main">
                <div class="row-label">
                  {sensitive ? <LockIcon /> : null}
                  {r.label}
                  {details ? <span class="tech"> {r.fieldType}</span> : null}
                </div>
                {fixed ? (
                  <div class="row-hint">{r.status === 'never_fill' ? copy.flow.youFill : r.status === 'blocked' ? copy.flow.ignoredLabel : copy.flow.notFound}</div>
                ) : (
                  <>
                    <div class={`row-value${r.kind === 'draft' ? ' draft' : ''}`}>{r.display}</div>
                    <div class="row-hint">
                      {sourceHint(r, docTitle)}
                      {sensitive && r.status === 'needs_approval' ? ` · ${copy.flow.sensitiveOff}` : ''}
                    </div>
                    {r.status === 'ambiguous' && r.alternative ? (
                      <div class="ambiguous">
                        <span class="marker">{copy.flow.ambiguous}</span>
                        <button class="link-btn" onClick={() => onUseAlternative(r.fieldId)} data-testid={`alt-${r.fieldId}`}>
                          {copy.flow.chooseDoc(`${r.alternative.display} (${r.alternative.source === 'vault' ? copy.flow.fromVault : copy.flow.fromDoc(docTitle || 'the document')})`)}
                        </button>
                      </div>
                    ) : null}
                  </>
                )}
              </div>
              {!fixed && !done && onFill ? <Switch id={r.fieldId} on={included(r)} label={copy.flow.toggleOn(r.label)} onChange={(v) => onToggle(r.fieldId, v)} /> : null}
              {r.status === 'filled' ? <span class="row-done">Filled</span> : null}
            </li>
          );
        })}
      </ul>
      {onFill ? (
        <div class="actions">
          <p class="hint" role="status">
            {copy.flow.filledCount(count)}
          </p>
          <button class="btn primary block" onClick={onFill} disabled={!canFill || count === 0} data-testid="fill">
            {copy.flow.fillForm}
          </button>
        </div>
      ) : null}
    </section>
  );
}

function humanFields(rows: ReviewRow[]): string {
  const types: FieldType[] = [];
  for (const r of rows) if (!isNeverFill(r.fieldType) && r.status !== 'blocked' && FIELD_TO_TAG[r.fieldType] !== undefined && !types.includes(r.fieldType)) types.push(r.fieldType);
  const names = types.map((t) => copy.flow.fieldNames[t] ?? t.toLowerCase());
  if (names.length > 4) return copy.flow.and([...names.slice(0, 3), `${names.length - 3} more`]);
  return copy.flow.and(names);
}

/** What the cloud saw, in one human sentence, plus what stayed on this laptop. */
export function PrivacyCard({ state, details, onToggleDetails }: { state: TaskState; details: boolean; onToggleDetails: () => void }) {
  const reached = state.cloud.filter((c) => c.reached);
  const sentSomething = reached.length > 0;
  // Tags in what was actually sent (the part after the system prompt), and only tags this task issued.
  const issued = new Set(state.laptop.map((l) => l.tag));
  const tagsSent = [...new Set(reached.flatMap((c) => c.text.split('\n---\n').slice(-1)[0]!.match(/<[A-Z]+_\d+>/g) ?? []))].filter((t) => issued.has(t));
  const sentence = !sentSomething
    ? copy.flow.privacyNone
    : state.taskType === 'fill_form'
      ? copy.flow.privacyForm(humanFields(state.review) || 'field types')
      : copy.flow.privacyText(copy.flow.jobs[state.taskType] ?? 'a task', state.laptop.length);
  return (
    <section class="privacy" aria-label="Privacy" data-testid="privacy">
      <div class="privacy-head">
        <p class="privacy-sentence">{sentence}</p>
        {!state.blocked.length && state.phase !== 'error' ? <Stamp kind="cleared" /> : null}
      </div>
      {tagsSent.length ? (
        <div class="chips-row">
          {tagsSent.slice(0, 12).map((t) => (
            <TagChip key={t} tag={t} />
          ))}
        </div>
      ) : null}
      {state.laptop.length ? <LaptopList entries={state.laptop} /> : null}
      <button class="link-btn" onClick={onToggleDetails} data-testid="toggle-technical">
        {details ? copy.flow.hideTechnical : copy.flow.showTechnical}
      </button>
    </section>
  );
}

/** Real masked values, each turning into its tag with the redaction bar. */
export function LaptopList({ entries }: { entries: LaptopEntry[] }) {
  return (
    <div class="laptop" data-testid="split">
      <div class="hint">{copy.flow.onlyHere}</div>
      <ul>
        {entries.slice(0, 12).map((e) => (
          <li key={e.tag}>
            <span class="masked">{e.masked}</span>
            <span class="arrow" aria-hidden="true">
              →
            </span>
            <TagChip tag={e.tag} animate />
          </li>
        ))}
      </ul>
    </div>
  );
}
