import { useEffect, useRef, useState } from 'preact/hooks';
import { copy } from '../../shared/copy';
import type { TaskController, TaskState } from '../controller';
import { CloudPreview } from '../components/CloudPreview';
import { RadarCard } from '../components/RadarCard';
import type { RadarSummary } from '../../core/radar';
import { AttackBanner, PrivacyCard, ProgressLine, ReviewList } from '../components/flow';
import { Badge, SplitView, Spinner, TaggedText, Timeline } from '../components/ui';

export type SurfaceHint = 'form' | 'email' | 'page' | 'pdf' | 'none';

export interface TaskScreenProps {
  controller: TaskController;
  surface: SurfaceHint;
  needsAccess: string | null;
  onAllowSite: () => void;
  onStartError: (e: unknown) => void;
  onTasks?: (s: TaskState) => void;
  onChain?: () => void;
  chainTitle?: string | null;
  totalLeaks: number;
  radar?: RadarSummary | null;
  onOpenLink?: (href: string) => void;
  document?: { name: string } | null;
  onDropFile?: (file: File) => void;
  onClearDocument?: () => void;
  /** Technical layer: plan JSON, field types, tags, timings, inference badges. */
  details?: boolean;
  onToggleDetails?: () => void;
}

export function TaskScreen(props: TaskScreenProps) {
  const { controller } = props;
  const details = Boolean(props.details);
  const [state, setState] = useState<TaskState | null>(controller.state);
  const [request, setRequest] = useState('');
  const [startError, setStartError] = useState('');
  const [copied, setCopied] = useState(false);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => controller.subscribe(setState), [controller]);
  useEffect(() => {
    if (!state) input.current?.focus();
  }, [state === null]);

  const start = async (text = request) => {
    if (!text.trim()) return;
    setStartError('');
    try {
      const s = await controller.start(text.trim());
      if (s.tasks?.length) props.onTasks?.(s);
    } catch (e) {
      const m = e instanceof Error ? e.message : '';
      if (m === 'needs_access') props.onStartError(e);
      else setStartError(m || copy.errors.generic);
    }
  };
  const toggleDetails = () => props.onToggleDetails?.();

  // ---------------- home
  if (!state) {
    const sugg = props.surface === 'none' ? [] : copy.home.suggestions[props.surface].slice(0, 3);
    return (
      <main class="screen flow" data-testid="home">
        {props.needsAccess ? (
          <section class="banner">
            <p class="banner-text">{copy.home.needsAccess(props.needsAccess)}</p>
            <button class="btn primary block" onClick={props.onAllowSite}>
              {copy.home.allowSite}
            </button>
          </section>
        ) : null}
        {props.chainTitle ? (
          <p class="note-line ok" data-testid="chain">
            Using “{props.chainTitle}” for the next form.
          </p>
        ) : null}
        {props.document ? (
          <p class="note-line ok" data-testid="dropped-doc">
            {props.document.name} is open on this laptop.{' '}
            <button class="link-btn" onClick={props.onClearDocument}>
              {copy.common.close}
            </button>
          </p>
        ) : null}
        <form
          class="ask"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <label class="ask-label" for="request">
            {copy.home.requestLabel}
          </label>
          <textarea
            id="request"
            ref={input}
            class="ask-input"
            value={request}
            placeholder={copy.home.requestPlaceholder}
            onInput={(e) => setRequest((e.target as HTMLTextAreaElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void start();
              }
            }}
            data-testid="request"
          />
          {sugg.length ? (
            <div class="chips" aria-label="Suggestions">
              {sugg.map((s) => (
                <button
                  type="button"
                  class="chip"
                  key={s}
                  onClick={() => {
                    setRequest(s);
                    void start(s);
                  }}
                >
                  {s}
                </button>
              ))}
            </div>
          ) : (
            <p class="hint">{copy.home.noPage}</p>
          )}
          {startError ? (
            <p class="note-line error" role="alert">
              {startError}
            </p>
          ) : null}
          <button class="btn primary block" type="submit" disabled={!request.trim()} data-testid="start">
            {copy.home.start}
          </button>
          {props.onDropFile ? (
            <div
              class={`drop${over ? ' over' : ''}`}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(true);
              }}
              onDragLeave={() => setOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setOver(false);
                const f = e.dataTransfer?.files?.[0];
                if (f && /pdf$/i.test(f.type || f.name)) props.onDropFile!(f);
              }}
            >
              {copy.home.dropPdf}
            </div>
          ) : null}
        </form>
        {props.radar ? <RadarCard summary={props.radar} /> : null}
      </main>
    );
  }

  // ---------------- task
  const running = ['reading', 'planning', 'running'].includes(state.phase);
  const done = ['filled', 'done'].includes(state.phase);
  const fillable = state.review.some((r) => r.status === 'ready' || r.status === 'approved');

  return (
    <main class="screen flow" data-testid="task" data-phase={state.phase}>
      <header class="task-head">
        <h2 class="task-title">{state.request}</h2>
        <span class="badges">
          {state.reducedPrivacy ? <Badge source="reduced" /> : null}
          {state.strict ? (
            <span class="badge high" data-testid="badge-strict">
              {copy.strict.badge}
            </span>
          ) : null}
        </span>
      </header>

      <ProgressLine steps={state.timeline} surface={state.surface} />
      {running && !state.pendingCloud ? (
        <Spinner label={state.phase === 'reading' ? copy.steps.redacting : state.phase === 'planning' ? copy.steps.planning : copy.steps.running} />
      ) : null}

      <AttackBanner findings={state.blocked} />

      {state.notes.map((n, i) => (
        <p class="note-line warn" key={i}>
          {n}
        </p>
      ))}
      {state.error ? (
        <p class="note-line error" role="alert" data-testid="task-error">
          {state.error}
        </p>
      ) : null}

      {state.phase === 'needs_consent' && state.consent ? (
        <section class="banner" data-testid="consent">
          <p class="banner-text">{copy.status.language(state.consent.language)}</p>
          <p class="hint">{copy.status.languageRules(state.consent.language)}</p>
          <button class="btn primary block" data-testid="consent-continue" onClick={() => void controller.start(state.request, { allowReducedPrivacy: true }).catch(() => undefined)}>
            {copy.status.languageContinue}
          </button>
          <button class="btn ghost block" onClick={() => controller.close()}>
            {copy.common.cancel}
          </button>
        </section>
      ) : null}

      {state.pendingCloud ? (
        <CloudPreview
          pending={state.pendingCloud}
          onToggle={(s, i) => controller.toggleCloudWord(s, i)}
          onApprove={() => controller.approveCloud()}
          onCancel={() => controller.cancelCloud()}
        />
      ) : null}

      {state.taskType === 'fill_form' && state.review.length ? (
        <ReviewList
          rows={state.review}
          {...(state.contentTitle ? { docTitle: state.contentTitle } : {})}
          details={details}
          canFill={fillable}
          onToggle={(id, on) => controller.setIncluded(id, on)}
          onUseAlternative={(id) => controller.useAlternative(id)}
          {...(state.phase === 'review' ? { onFill: () => void controller.fill() } : {})}
        />
      ) : null}

      {state.summary ? (
        <section class="result" data-testid="summary">
          <h2>{state.taskType === 'extract_tasks' ? copy.tasks.title : state.taskType === 'qa' ? 'Answer' : copy.summary.title}</h2>
          <div class="result-text">{state.summary.text}</div>
          <p class="hint">
            {copy.summary.localOnly} {details ? <Badge source={state.summary.source} /> : null}
          </p>
          {props.onChain && state.contentTitle ? (
            <button class="btn ghost block" onClick={props.onChain} data-testid="chain-start">
              Use this to fill a form
            </button>
          ) : null}
        </section>
      ) : null}

      {state.reply ? (
        <section class="result" data-testid="reply">
          <h2>{copy.draft.ready}</h2>
          <div class="result-text" data-testid="reply-text">
            <TaggedText text={state.reply.text} />
          </div>
          {state.reply.held.length ? (
            <p class="note-line warn">
              {copy.draft.highHeld(state.reply.held.map((h) => h.type).join(', '))}{' '}
              <button class="link-btn" onClick={() => controller.approveReplyHeld()}>
                {copy.draft.restore}
              </button>
            </p>
          ) : null}
          <button class="btn primary block" disabled={state.reply.inserted} onClick={() => void controller.insertReply()} data-testid="insert-reply">
            {copy.flow.insertReply}
          </button>
          <button
            class="link-btn"
            onClick={() => {
              void navigator.clipboard?.writeText(state.reply!.text).then(() => setCopied(true));
            }}
          >
            {copied ? copy.draft.copied : copy.draft.copy}
          </button>
        </section>
      ) : null}

      {state.links?.length && props.onOpenLink ? (
        <section class="result" data-testid="links">
          <h3>Linked documents</h3>
          <ul class="link-list">
            {state.links.slice(0, 6).map((l) => (
              <li key={l.href}>
                <button class="link-btn" onClick={() => props.onOpenLink!(l.href)}>
                  Open {l.text || l.href}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {state.message ? (
        <p class="note-line ok" role="status" data-testid="task-message">
          {state.message}
        </p>
      ) : null}

      {!running && state.phase !== 'needs_consent' ? <PrivacyCard state={state} details={details} onToggleDetails={toggleDetails} /> : null}

      {details ? (
        <section class="details" data-testid="details" aria-label="Technical details">
          <div class="tech">{copy.app.taskHeader(state.id)}</div>
          <Timeline steps={state.timeline} />
          <SplitView laptop={state.laptop} cloud={state.cloud} />
          {state.plans?.length ? (
            <details>
              <summary>Plan JSON</summary>
              <pre class="cloud-text" data-testid="plan-json">
                {JSON.stringify(state.plans, null, 2)}
              </pre>
            </details>
          ) : null}
        </section>
      ) : null}

      <div class="footer-actions">
        {state.phase === 'review' && state.taskType !== 'fill_form' && !state.reply ? (
          <button class="btn primary block" onClick={() => controller.markReviewed()}>
            {copy.common.close}
          </button>
        ) : null}
        <button class="btn ghost block" onClick={() => controller.close()} disabled={running && !state.pendingCloud} data-testid="close-task">
          {done || state.phase === 'error' ? copy.flow.newTask : copy.flow.cancel}
        </button>
        <label class="details-toggle">
          <input type="checkbox" checked={details} onChange={toggleDetails} data-testid="details-toggle" />
          {copy.flow.showDetails}
        </label>
      </div>
    </main>
  );
}
