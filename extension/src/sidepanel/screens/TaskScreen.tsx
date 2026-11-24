import { useEffect, useState } from 'preact/hooks';
import { copy } from '../../shared/copy';
import type { TaskController, TaskState } from '../controller';
import { CloudPreview } from '../components/CloudPreview';
import { RadarCard } from '../components/RadarCard';
import type { RadarSummary } from '../../core/radar';
import { Badge, Findings, LeakSeal, ReviewCard, SplitView, Spinner, Stamp, TaggedText, Timeline } from '../components/ui';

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
}

export function TaskScreen(props: TaskScreenProps) {
  const { controller } = props;
  const [state, setState] = useState<TaskState | null>(controller.state);
  const [request, setRequest] = useState('');
  const [startError, setStartError] = useState('');
  const [copied, setCopied] = useState(false);
  const [over, setOver] = useState(false);

  useEffect(() => controller.subscribe(setState), [controller]);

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

  if (!state) {
    const sugg = props.surface === 'none' ? [] : copy.home.suggestions[props.surface];
    return (
      <main class="screen" data-testid="home">
        <LeakSeal count={props.totalLeaks} />
        {props.radar ? <RadarCard summary={props.radar} /> : null}
        {props.chainTitle ? (
          <p class="notice ok" data-testid="chain">
            Chain started from “{props.chainTitle}”. Values from it may fill the next form.
          </p>
        ) : null}
        {props.needsAccess ? (
          <div class="notice warn">
            <p>{copy.home.needsAccess(props.needsAccess)}</p>
            <button class="btn primary" onClick={props.onAllowSite}>
              {copy.home.allowSite}
            </button>
          </div>
        ) : null}
        {props.document ? (
          <p class="notice ok" data-testid="dropped-doc">
            Document: {props.document.name}. Read on this laptop.{' '}
            <button class="btn small link" onClick={props.onClearDocument}>
              {copy.common.close}
            </button>
          </p>
        ) : null}
        <form
          class="card"
          onSubmit={(e) => {
            e.preventDefault();
            void start();
          }}
        >
          <label class="field">
            <span class="kicker">{copy.home.requestLabel}</span>
            <textarea class="text" value={request} placeholder={copy.home.requestPlaceholder} onInput={(e) => setRequest((e.target as HTMLTextAreaElement).value)} data-testid="request" />
          </label>
          {sugg.length ? (
            <div class="chips">
              {sugg.map((s) => (
                <button type="button" class="chip" key={s} onClick={() => { setRequest(s); void start(s); }}>
                  {s}
                </button>
              ))}
            </div>
          ) : (
            <p class="muted">{copy.home.noPage}</p>
          )}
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
          {startError ? <p class="notice error">{startError}</p> : null}
          <div class="btn-row">
            <button class="btn primary" type="submit" disabled={!request.trim()} data-testid="start">
              {copy.home.start}
            </button>
          </div>
        </form>
      </main>
    );
  }

  const running = ['reading', 'planning', 'running'].includes(state.phase);
  const pending = state.review.filter((r) => r.status === 'needs_approval').length;
  const fillable = state.review.some((r) => r.status === 'ready' || r.status === 'approved');
  const done = ['filled', 'done'].includes(state.phase);

  return (
    <main class="screen" data-testid="task" data-phase={state.phase}>
      <div class="card-head">
        <div>
          <div class="kicker" data-testid="task-id">
            {copy.app.taskHeader(state.id)}
          </div>
          <h2>{state.request}</h2>
        </div>
        <span class="btn-row">
          {state.reducedPrivacy ? <Badge source="reduced" /> : null}
          {state.strict ? <span class="badge high" data-testid="badge-strict">{copy.strict.badge}</span> : null}
        </span>
      </div>
      <Timeline steps={state.timeline} />
      {state.pendingCloud ? (
        <CloudPreview
          pending={state.pendingCloud}
          onToggle={(s, i) => controller.toggleCloudWord(s, i)}
          onApprove={() => controller.approveCloud()}
          onCancel={() => controller.cancelCloud()}
        />
      ) : null}
      {running && !state.pendingCloud ? <Spinner label={state.phase === 'reading' ? copy.steps.redacting : state.phase === 'planning' ? copy.steps.planning : copy.steps.running} /> : null}
      {state.notes.map((n, i) => (
        <p class="notice warn" key={i}>
          {n}
        </p>
      ))}
      {state.error ? (
        <p class="notice error" role="alert" data-testid="task-error">
          {state.error}
        </p>
      ) : null}
      {state.phase === 'needs_consent' && state.consent ? (
        <section class="card" data-testid="consent">
          <h3>{copy.status.language(state.consent.language)}</h3>
          <p class="muted">{copy.status.languageRules(state.consent.language)}</p>
          <div class="btn-row">
            <button
              class="btn primary"
              data-testid="consent-continue"
              onClick={() => void controller.start(state.request, { allowReducedPrivacy: true }).catch(() => undefined)}
            >
              {copy.status.languageContinue}
            </button>
            <button class="btn" onClick={() => controller.close()}>
              {copy.common.cancel}
            </button>
          </div>
        </section>
      ) : null}
      <Findings findings={state.blocked} />
      {!running && !state.blocked.length && state.phase !== 'error' && state.phase !== 'needs_consent' ? (
        <div class="btn-row">
          <Stamp kind="cleared" /> <span class="muted">{copy.attacks.none}</span>
        </div>
      ) : null}
      <SplitView laptop={state.laptop} cloud={state.cloud} />

      {state.taskType === 'fill_form' && state.review.length ? (
        <ReviewCard
          rows={state.review}
          onApprove={(id) => controller.approve(id)}
          onSkip={(id) => controller.skip(id)}
          onUnskip={(id) => controller.unskip(id)}
          onConfirm={(id) => controller.confirmAmbiguous(id)}
          onUseAlternative={(id) => controller.useAlternative(id)}
          {...(state.phase === 'review' ? { onFill: () => void controller.fill() } : {})}
          canFill={fillable}
        >
          {pending ? <p class="muted">{copy.review.pendingApprovals(pending)} Unapproved fields stay empty.</p> : null}
        </ReviewCard>
      ) : null}

      {state.summary ? (
        <section class="card" data-testid="summary">
          <div class="card-head">
            <h2>{state.taskType === 'extract_tasks' ? copy.tasks.title : copy.summary.title}</h2>
            <Badge source={state.summary.source} />
          </div>
          <pre class="cloud-text" style={{ maxHeight: 'none' }}>
            {state.summary.text}
          </pre>
          <span class="muted">{copy.summary.localOnly}</span>
          {props.onChain && state.contentTitle ? (
            <div class="btn-row">
              <button class="btn" onClick={props.onChain} data-testid="chain-start">
                Use this to fill a form
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      {state.reply ? (
        <section class="card" data-testid="reply">
          <div class="card-head">
            <h2>{copy.draft.ready}</h2>
            <Badge source={state.reply.source} />
          </div>
          <pre class="cloud-text" style={{ maxHeight: 'none' }} data-testid="reply-text">
            <TaggedText text={state.reply.text} />
          </pre>
          {state.reply.held.length ? (
            <p class="notice warn">
              {copy.draft.highHeld(state.reply.held.map((h) => h.type).join(', '))}{' '}
              <button class="btn small" onClick={() => controller.approveReplyHeld()}>
                {copy.draft.restore}
              </button>
            </p>
          ) : null}
          <div class="btn-row">
            <button class="btn primary" disabled={state.reply.inserted} onClick={() => void controller.insertReply()} data-testid="insert-reply">
              {copy.draft.insert}
            </button>
            <button
              class="btn"
              onClick={() => {
                void navigator.clipboard?.writeText(state.reply!.text).then(() => setCopied(true));
              }}
            >
              {copied ? copy.draft.copied : copy.draft.copy}
            </button>
          </div>
        </section>
      ) : null}

      {state.links?.length && props.onOpenLink ? (
        <section class="card" data-testid="links">
          <h3>Linked documents</h3>
          <div class="btn-row">
            {state.links.slice(0, 6).map((l) => (
              <button class="btn small" key={l.href} onClick={() => props.onOpenLink!(l.href)}>
                Open {l.text || l.href}
              </button>
            ))}
          </div>
          <span class="muted">Opens in a new tab. Run a task there; the chain keeps values on this laptop.</span>
        </section>
      ) : null}

      {state.message ? (
        <p class="notice ok" role="status" data-testid="task-message">
          {state.message}
        </p>
      ) : null}

      <LeakSeal count={state.leakCount} />

      <div class="btn-row">
        {state.phase === 'review' && state.taskType !== 'fill_form' && !state.reply ? (
          <button class="btn primary" onClick={() => controller.markReviewed()}>
            {copy.common.close}
          </button>
        ) : null}
        <button class="btn" onClick={() => controller.close()} disabled={running} data-testid="close-task">
          {done || state.phase === 'error' ? 'New task' : copy.common.cancel}
        </button>
      </div>
    </main>
  );
}
