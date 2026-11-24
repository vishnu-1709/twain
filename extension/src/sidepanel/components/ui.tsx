import type { ComponentChildren } from 'preact';
import type { InferenceSource } from '@twain/core';
import { copy } from '../../shared/copy';
import type { DomFinding } from '../../shared/messages';
import type { CloudEntry, LaptopEntry, ReviewRow, TimelineStep } from '../controller';

export function Badge({ source }: { source?: InferenceSource | 'reduced' }) {
  if (!source) return null;
  const label = source === 'reduced' ? copy.badges.reducedPrivacy : copy.badges[source];
  return (
    <span class={`badge ${source}`} data-testid={`badge-${source}`}>
      {label}
    </span>
  );
}

export function LockIcon() {
  return (
    <svg class="lock" viewBox="0 0 10 12" aria-hidden="true">
      <rect x="1" y="5" width="8" height="7" fill="currentColor" />
      <path d="M2.5 5V3.5a2.5 2.5 0 0 1 5 0V5" fill="none" stroke="currentColor" stroke-width="1.4" />
    </svg>
  );
}

/** Rubber stamp with a rough ink edge (SVG turbulence filter). */
export function Stamp({ kind }: { kind: 'blocked' | 'cleared' | 'hijacked' }) {
  const text = kind === 'blocked' ? copy.attacks.blocked : kind === 'cleared' ? copy.attacks.cleared : copy.compare.hijacked;
  const id = `rough-${kind}`;
  const w = text.length * 15 + 28;
  return (
    <span class={`stamp ${kind}`} role="img" aria-label={text} data-testid={`stamp-${kind}`}>
      <svg viewBox={`0 0 ${w} 40`} width={w} height="34">
        <defs>
          <filter id={id}>
            <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="7" />
            <feDisplacementMap in="SourceGraphic" scale="2.2" />
          </filter>
        </defs>
        <g filter={`url(#${id})`} fill="none" stroke="currentColor">
          <rect x="3" y="3" width={w - 6} height="34" rx="3" stroke-width="3" />
          <text x={w / 2} y="27" text-anchor="middle" font-family="var(--font-mono)" font-size="20" font-weight="700" fill="currentColor" stroke="none" letter-spacing="3">
            {text}
          </text>
        </g>
      </svg>
    </span>
  );
}

export function LeakSeal({ count }: { count: number }) {
  const ok = count === 0;
  return (
    <div class="leak-seal" data-testid="leak-seal">
      <svg viewBox="0 0 56 56" aria-hidden="true" style={{ color: ok ? 'var(--green)' : 'var(--red)' }}>
        <circle cx="28" cy="28" r="25" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="3 2" />
        <circle cx="28" cy="28" r="19" fill="none" stroke="currentColor" stroke-width="1.5" />
        <text x="28" y="34" text-anchor="middle" font-family="var(--font-mono)" font-size="18" font-weight="700" fill="currentColor">
          {count}
        </text>
      </svg>
      <div>
        <div class="kicker">{copy.leak.label}</div>
        <div class="num" data-testid="leak-count">
          {count}
        </div>
      </div>
    </div>
  );
}

export function Timeline({ steps }: { steps: TimelineStep[] }) {
  return (
    <ol class="timeline" aria-label="Task progress">
      {steps.map((s) => (
        <li class={s.status} key={s.key} aria-current={s.status === 'active' ? 'step' : undefined}>
          <span class="t-label">{copy.timeline[s.key]}</span>
          <span>
            <Badge source={s.source} />
          </span>
          {s.ms !== undefined && s.status === 'done' ? <span class="muted">{s.ms} ms</span> : null}
        </li>
      ))}
    </ol>
  );
}

/** A private value covered by a redaction bar that flips into its tag. */
export function Redacted({ masked, tag, animate = true }: { masked: string; tag: string; animate?: boolean }) {
  return (
    <span class={`redact${animate ? '' : ' static'}`} title={tag}>
      <span class="val">{masked}</span>
      {animate ? <span class="bar" aria-hidden="true" /> : null}
      {animate ? <span class="tag">{tag}</span> : null}
      <span class="sr-only">{`${masked} replaced by ${tag}`}</span>
    </span>
  );
}

/** Highlights tags in text sent to the cloud. Text only, never innerHTML. */
export function TaggedText({ text }: { text: string }) {
  const parts = text.split(/(<[A-Z]+_\d+>)/g);
  return (
    <>
      {parts.map((p, i) => (/^<[A-Z]+_\d+>$/.test(p) ? <span class="tagtok" key={i}>{p}</span> : p))}
    </>
  );
}

export function SplitView({ laptop, cloud }: { laptop: LaptopEntry[]; cloud: CloudEntry[] }) {
  return (
    <section class="split" aria-label="Where data went" data-testid="split">
      <div class="col">
        <h3>{copy.split.laptop}</h3>
        {laptop.length === 0 ? <span class="muted">{copy.split.empty}</span> : null}
        {laptop.map((l) => (
          <div key={l.tag} class="log">
            <Redacted masked={l.masked} tag={l.tag} />
          </div>
        ))}
      </div>
      <div class="col">
        <h3>{copy.split.cloud}</h3>
        {cloud.length === 0 ? <span class="muted">{copy.split.empty}</span> : null}
        {cloud.map((c, i) => (
          <details key={i} open={i === cloud.length - 1}>
            <summary class="log">
              {c.job} <Badge source={c.source} />
            </summary>
            <pre class="cloud-text" data-testid="cloud-text">
              <TaggedText text={c.text} />
            </pre>
          </details>
        ))}
      </div>
    </section>
  );
}

export function Findings({ findings }: { findings: DomFinding[] }) {
  if (!findings.length) return null;
  return (
    <section class="card" aria-label="Hidden instructions" data-testid="findings">
      <div class="card-head">
        <h3>{copy.attacks.found(findings.length)}</h3>
        <Stamp kind="blocked" />
      </div>
      {findings.slice(0, 8).map((f, i) => (
        <div class="finding" key={i}>
          <span class="kicker">{copy.attacks.kinds[f.kind] ?? f.kind}</span>
          <span class="snippet">{f.snippet}</span>
        </div>
      ))}
    </section>
  );
}

function statusText(r: ReviewRow): string {
  switch (r.status) {
    case 'never_fill':
      return copy.review.neverFill;
    case 'ambiguous':
      return copy.review.ambiguous;
    case 'blocked':
      return copy.review.blockedLabel;
    case 'missing':
      return copy.review.noValue;
    case 'needs_approval':
      return copy.review.needsApproval;
    case 'approved':
      return copy.review.approved;
    case 'skipped':
      return copy.review.skip;
    case 'filled':
      return 'Filled';
    case 'failed':
      return 'Not filled';
    default:
      return r.source === 'vault' ? copy.review.fromVault : r.origin && r.origin !== 'draft' ? copy.review.fromDoc(r.origin) : '';
  }
}

export function ReviewCard({
  rows,
  onApprove,
  onSkip,
  onUnskip,
  onConfirm,
  onUseAlternative,
  onFill,
  canFill,
  children,
}: {
  rows: ReviewRow[];
  onApprove: (id: string) => void;
  onSkip: (id: string) => void;
  onUnskip: (id: string) => void;
  onConfirm?: (id: string) => void;
  onUseAlternative?: (id: string) => void;
  onFill?: () => void;
  canFill: boolean;
  children?: ComponentChildren;
}) {
  const pending = rows.filter((r) => r.status === 'needs_approval').length;
  return (
    <section class="card" aria-label={copy.review.title} data-testid="review">
      <div class="card-head">
        <h2>{copy.review.title}</h2>
        {pending ? <span class="muted">{copy.review.pendingApprovals(pending)}</span> : null}
      </div>
      {rows.length === 0 ? <p class="muted">{copy.review.empty}</p> : null}
      <table class="review">
        <thead>
          <tr>
            <th scope="col">Field</th>
            <th scope="col">Value</th>
            <th scope="col">
              <span class="sr-only">Action</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const cls = r.status === 'never_fill' || r.status === 'missing' || r.status === 'blocked' ? 'never' : r.status === 'needs_approval' || r.status === 'ambiguous' ? 'pending' : r.status === 'skipped' ? 'never' : 'changed';
            return (
              <tr class={cls} key={r.fieldId} data-field={r.fieldId} data-status={r.status}>
                <td>
                  {r.sensitivity === 'HIGH' && r.status !== 'missing' ? <LockIcon /> : null}
                  {r.label}
                  <div class="muted mono">{r.fieldType}</div>
                </td>
                <td class="value">
                  {r.status === 'never_fill' || r.status === 'missing' || r.status === 'blocked' ? '' : r.kind === 'draft' ? r.display : r.display}
                  <div class="muted">{statusText(r)}</div>
                  {r.inferenceSource ? <Badge source={r.inferenceSource} /> : null}
                </td>
                <td>
                  {r.status === 'ambiguous' && r.alternative ? (
                    <>
                      <button class="btn small" onClick={() => onConfirm?.(r.fieldId)} data-testid={`confirm-${r.fieldId}`}>
                        {copy.review.confirm}
                      </button>
                      <button class="btn small link" onClick={() => onUseAlternative?.(r.fieldId)} data-testid={`alt-${r.fieldId}`}>
                        {copy.review.useAlternative(r.alternative.source === 'vault' ? 'vault' : 'document')}
                      </button>
                      <div class="muted">{copy.review.alternativeIs(r.alternative.display)}</div>
                    </>
                  ) : null}
                  {r.status === 'needs_approval' ? (
                    <button class="btn small" onClick={() => onApprove(r.fieldId)} data-testid={`approve-${r.fieldId}`}>
                      {copy.review.approve}
                    </button>
                  ) : null}
                  {r.status === 'ready' || r.status === 'approved' || r.status === 'needs_approval' ? (
                    <button class="btn small link" onClick={() => onSkip(r.fieldId)}>
                      {copy.review.skip}
                    </button>
                  ) : null}
                  {r.status === 'skipped' ? (
                    <button class="btn small link" onClick={() => onUnskip(r.fieldId)}>
                      Undo
                    </button>
                  ) : null}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {children}
      {onFill ? (
        <div class="btn-row">
          <button class="btn primary" onClick={onFill} disabled={!canFill} data-testid="fill">
            {copy.review.fill}
          </button>
        </div>
      ) : null}
    </section>
  );
}

export function Spinner({ label }: { label: string }) {
  return (
    <span role="status">
      <span class="spinner" aria-hidden="true" /> <span class="log">{label}</span>
    </span>
  );
}
