import type { PreviewToken } from '../../core/preview';
import { copy } from '../../shared/copy';
import type { PendingCloud } from '../controller';
import { TaggedText } from './ui';

function Tokens({ tokens, onToggle, label }: { tokens: PreviewToken[]; onToggle: (i: number) => void; label: string }) {
  return (
    <div class="preview-text" role="group" aria-label={label}>
      {tokens.map((tok, i) =>
        tok.word ? (
          <button
            type="button"
            key={i}
            class={`ptok${tok.hidden ? ' hidden' : ''}`}
            aria-pressed={tok.hidden}
            aria-label={tok.hidden ? `Show “${tok.t}”` : `Hide “${tok.t}”`}
            onClick={() => onToggle(i)}
            data-testid="ptok"
          >
            {tok.hidden ? '▇▇▇' : <TaggedText text={tok.t} />}
          </button>
        ) : (
          <span key={i}>{tok.t.includes('\n') ? <br /> : ' '}</span>
        ),
      )}
    </div>
  );
}

/** Strict mode: exactly what a cloud call carries. Nothing is sent until the user approves. */
export function CloudPreview({
  pending,
  onToggle,
  onApprove,
  onCancel,
}: {
  pending: PendingCloud;
  onToggle: (section: 'instruction' | 'content', i: number) => void;
  onApprove: () => void;
  onCancel: () => void;
}) {
  const hidden = [...pending.instruction, ...pending.content].filter((t) => t.hidden).length;
  return (
    <section class="card paper" data-testid="cloud-preview" aria-labelledby="cloud-preview-title">
      <div class="card-head">
        <h2 id="cloud-preview-title">{copy.strict.title}</h2>
        <span class="badge cloud">{pending.job.toUpperCase()}</span>
      </div>
      <p class="muted">{copy.strict.help}</p>
      <h3 class="kicker">{copy.strict.instruction}</h3>
      <Tokens tokens={pending.instruction} onToggle={(i) => onToggle('instruction', i)} label={copy.strict.instruction} />
      {pending.content.length ? (
        <>
          <h3 class="kicker">{copy.strict.content}</h3>
          <Tokens tokens={pending.content} onToggle={(i) => onToggle('content', i)} label={copy.strict.content} />
        </>
      ) : null}
      {hidden ? <p class="muted" role="status">{copy.strict.hiddenCount(hidden)}</p> : null}
      <div class="btn-row">
        <button class="btn primary" onClick={onApprove} data-testid="cloud-approve">
          {copy.strict.approve}
        </button>
        <button class="btn" onClick={onCancel} data-testid="cloud-cancel">
          {copy.strict.cancel}
        </button>
      </div>
    </section>
  );
}
