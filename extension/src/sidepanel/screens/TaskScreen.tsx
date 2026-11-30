import { useEffect, useRef, useState } from 'preact/hooks';
import { copy } from '../../shared/copy';
import type { TaskController, TaskState } from '../controller';
import { CloudPreview } from '../components/CloudPreview';
import { RadarCard } from '../components/RadarCard';
import type { RadarSummary } from '../../core/radar';
import {
  attackTitle,
  bareTag,
  BlockedStamp,
  CheckList,
  checkCounts,
  CloudCard,
  CloudSaw,
  Doto,
  Header,
  HiddenCards,
  LaptopCard,
  needsSentence,
  reachedCalls,
  sentTags,
  sentTypes,
  StatGrid,
  StepBars,
  stepStatus,
  Where,
  type LaptopRow,
} from '../components/panel';
import { Badge, SplitView, TaggedText, Timeline } from '../components/ui';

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
  /** Header and menu. */
  menuOpen?: boolean;
  onMenu?: () => void;
  onSeeLog?: () => void;
  /** "KYC FORM · 18 FIELDS" */
  context?: string;
  /** What the open form asks for, worked out on this laptop. */
  formNeeds?: string | null;
  /** "REDACTION: … · CLOUD: …" */
  footer?: string;
  /** Offline, not set up, downloading: one calm line. */
  status?: string | null;
}

function Details({ state }: { state: TaskState }) {
  return (
    <section class="details" data-testid="details" aria-label={copy.panel.technical}>
      <div class="tech">{copy.app.taskHeader(state.id)}</div>
      <Timeline steps={state.timeline} />
      {state.notes.map((n, i) => (
        <p class="tech" key={i}>
          {n}
        </p>
      ))}
      <SplitView laptop={state.laptop} cloud={state.cloud} />
      {state.plans?.length ? (
        <details>
          <summary>{copy.panel.planJson}</summary>
          <pre class="cloud-text" data-testid="plan-json">
            {JSON.stringify(state.plans, null, 2)}
          </pre>
        </details>
      ) : null}
    </section>
  );
}

export function TaskScreen(props: TaskScreenProps) {
  const { controller } = props;
  const details = Boolean(props.details);
  const [state, setState] = useState<TaskState | null>(controller.state);
  const [request, setRequest] = useState('');
  const [startError, setStartError] = useState('');
  const [hint, setHint] = useState('');
  const [copied, setCopied] = useState(false);
  const [over, setOver] = useState(false);
  /** Task id whose blocked screen was dismissed. */
  const [safe, setSafe] = useState<number | null>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const menu = { menuOpen: Boolean(props.menuOpen), ...(props.onMenu ? { onMenu: props.onMenu } : {}) };

  useEffect(() => controller.subscribe(setState), [controller]);
  useEffect(() => {
    if (!state) input.current?.focus();
  }, [state === null]);

  // Empty box: the placeholder is the request.
  const fallback = props.surface === 'none' ? '' : copy.home.suggestions[props.surface][0]!;
  const start = async (text = request.trim() || fallback) => {
    if (!text.trim()) return;
    setStartError('');
    setHint('');
    try {
      const s = await controller.start(text.trim());
      if (s?.tasks?.length) props.onTasks?.(s);
    } catch (e) {
      const m = e instanceof Error ? e.message : '';
      if (m === 'needs_access') props.onStartError(e);
      else setStartError(m || copy.errors.generic);
    }
  };

  // ---------------- home
  if (!state) {
    const sugg = props.surface === 'none' ? [] : copy.home.suggestions[props.surface].slice(0, 3);
    const pick = (s: string) => {
      if (s === copy.home.fromDocument && !props.chainTitle) return setHint(copy.panel.chainHint);
      setRequest(s);
      void start(s);
    };
    return (
      <div class="view" data-testid="home">
        <Header right={props.context} {...menu} />
        <main class="body">
          <section class="counter">
            <Doto n={props.totalLeaks} testid="leak-count" {...(props.totalLeaks > 0 ? { tone: 'red' as const } : {})} />
            <p data-testid="leak-seal">{copy.panel.sentToday}</p>
          </section>
          <section class="two">
            <div>
              <Where kind="laptop" label={copy.panel.thisLaptop} />
              <p>{copy.panel.laptopDoes}</p>
            </div>
            <div>
              <Where kind="cloud" label={copy.panel.cloud} />
              <p>{copy.panel.cloudDoes}</p>
            </div>
          </section>
          <form
            id="ask"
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
              placeholder={fallback || copy.home.requestPlaceholder}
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
              <div class="chips">
                {sugg.map((s) => (
                  <button type="button" class="chip" key={s} onClick={() => pick(s)}>
                    {copy.home.chipLabels[s] ?? s}
                  </button>
                ))}
                {props.surface === 'form' && props.formNeeds ? (
                  <button type="button" class="chip" onClick={() => setHint(props.formNeeds!)} data-testid="needs">
                    {copy.home.needs}
                  </button>
                ) : null}
              </div>
            ) : (
              <p class="quiet">{copy.home.noPage}</p>
            )}
            {hint ? (
              <p class="note" role="status" data-testid="hint">
                {hint}
              </p>
            ) : null}
            {props.chainTitle ? (
              <p class="note green" data-testid="chain">
                {copy.panel.chainOn(props.chainTitle)}
              </p>
            ) : null}
            {props.document ? (
              <p class="note green" data-testid="dropped-doc">
                {copy.panel.docOpen(props.document.name)}{' '}
                <button type="button" class="link" onClick={props.onClearDocument}>
                  {copy.common.close}
                </button>
              </p>
            ) : null}
            {props.onDropFile && props.surface !== 'form' ? (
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
        <footer class="foot">
          {props.status ? (
            <p class="note" role="status">
              {props.status}
            </p>
          ) : null}
          {startError ? (
            <p class="note red" role="alert">
              {startError}
            </p>
          ) : null}
          {props.needsAccess ? (
            <>
              <p class="note">{copy.home.needsAccess(props.needsAccess)}</p>
              <button type="button" class="btn primary block" onClick={props.onAllowSite}>
                {copy.home.allowSite}
              </button>
            </>
          ) : (
            <button class="btn primary block" type="submit" form="ask" disabled={!(request.trim() || fallback)} data-testid="start">
              {copy.home.start}
              <span class="enter" aria-hidden="true">
                ↵
              </span>
            </button>
          )}
          {props.footer ? <p class="footline mono">{props.footer}</p> : null}
        </footer>
      </div>
    );
  }

  // ---------------- task
  const running = ['reading', 'planning', 'running'].includes(state.phase);
  const form = state.taskType === 'fill_form';
  const detailsLink = props.onToggleDetails ? (
    <button type="button" class="link" aria-expanded={details} onClick={props.onToggleDetails} data-testid="details-toggle">
      {details ? copy.panel.hideTechnical : copy.panel.technical}
    </button>
  ) : null;

  // strict preview / language consent: one decision, nothing else on screen
  if (state.pendingCloud || (state.phase === 'needs_consent' && state.consent)) {
    return (
      <div class="view" data-testid="task" data-phase={state.phase}>
        <Header right={copy.panel.yourOk} {...menu} />
        <StepBars steps={state.timeline} />
        <main class="body pad">
          <div class="badges">
            {state.reducedPrivacy ? <Badge source="reduced" /> : null}
            {state.strict ? (
              <span class="badge high" data-testid="badge-strict">
                {copy.strict.badge}
              </span>
            ) : null}
          </div>
          {state.pendingCloud ? (
            <CloudPreview pending={state.pendingCloud} onToggle={(s, i) => controller.toggleCloudWord(s, i)} onApprove={() => controller.approveCloud()} onCancel={() => controller.cancelCloud()} />
          ) : (
            <section class="ask" data-testid="consent">
              <h1 class="title">{copy.status.language(state.consent!.language)}</h1>
              <p class="sub">{copy.status.languageRules(state.consent!.language)}</p>
              <button type="button" class="btn primary block" data-testid="consent-continue" onClick={() => void controller.start(state.request, { allowReducedPrivacy: true }).catch(() => undefined)}>
                {copy.status.languageContinue}
              </button>
            </section>
          )}
          {details ? <Details state={state} /> : null}
        </main>
        <footer class="foot row-foot">
          {detailsLink ?? <span />}
          <button type="button" class="btn outline" onClick={() => controller.close()} data-testid="close-task">
            {copy.flow.cancel}
          </button>
        </footer>
      </div>
    );
  }

  // working
  if (running) {
    const rows: LaptopRow[] = form ? (state.fieldPreview ?? []).filter((p) => p.value) : state.laptop.map((l) => ({ label: copy.panel.tagNames[l.type] ?? l.type, value: l.masked }));
    const types = form ? (state.fieldPreview ?? []).map((p) => p.type) : [];
    const chips = form ? [...new Set(types)] : state.laptop.map((l) => bareTag(l.tag));
    const sentence = form ? (types.length ? `"${copy.panel.formNeeds(needsSentence([...new Set(types)]))}"` : copy.panel.cloudWaits) : chips.length ? `"${copy.panel.textWith(copy.flow.jobs[state.taskType] ?? '', chips.length)}"` : copy.panel.cloudWaits;
    const used = state.phase === 'reading' ? copy.panel.notYet : sentTypes(state).length || sentTags(state).length || reachedCalls(state).length ? copy.panel.whatItSaw : copy.panel.whatItSees;
    return (
      <div class="view" data-testid="task" data-phase={state.phase}>
        <Header
          right={
            <>
              {stepStatus(state.timeline)}
              <span class="caret" aria-hidden="true">
                _
              </span>
            </>
          }
          {...menu}
        />
        <StepBars steps={state.timeline} />
        <main class="body cards" aria-busy="true">
          <h1 class="sr-only">{state.request}</h1>
          <LaptopCard rows={rows} />
          <div class="cross mono">
            <span>{form ? copy.panel.onlyTypes : copy.panel.onlyTags}</span>
          </div>
          <CloudCard chips={state.phase === 'reading' ? [] : chips} sentence={state.phase === 'reading' ? copy.panel.cloudWaits : sentence} note={used} />
          {details ? <Details state={state} /> : null}
        </main>
        <footer class="foot row-foot">
          {detailsLink ?? <span />}
          <button type="button" class="btn outline" onClick={() => controller.close()} data-testid="close-task">
            {copy.flow.cancel}
          </button>
        </footer>
      </div>
    );
  }

  // blocked
  if (state.blocked.length && safe !== state.id) {
    return (
      <div class="view" data-testid="task" data-phase={state.phase}>
        <Header right={copy.panel.attackIgnored} tone="red" {...menu} />
        <main class="body" data-testid="findings">
          <section class="blocked-head">
            <div class="blocked-count">
              <Doto n={state.blocked.length} tone="red" />
              <BlockedStamp />
            </div>
            <h1 class="title">{attackTitle(state.blocked)}</h1>
            <p class="sub">{state.leakCount ? copy.panel.ignoredLeak(state.blocked.length === 1) : reachedCalls(state).length ? copy.panel.ignoredOnly(state.blocked.length === 1) : copy.panel.ignoredNothingLeft(state.blocked.length === 1)}</p>
          </section>
          <section class="hid">
            <h2 class="eyebrow mono">{copy.panel.whatHid}</h2>
            <HiddenCards findings={state.blocked} />
          </section>
        </main>
        <footer class="foot">
          <p class="quiet">{copy.panel.plannerNever(state.blocked.length === 1)}</p>
          <button type="button" class="btn primary block" onClick={() => setSafe(state.id)} data-testid="continue-safely">
            {copy.panel.continueSafely}
          </button>
        </footer>
      </div>
    );
  }

  const notes = state.notes.filter((n) => n !== copy.status.noNano && n !== copy.status.downloadingTask);
  const notesView = (
    <>
      {state.reducedPrivacy || state.strict ? (
        <div class="badges">
          {state.reducedPrivacy ? <Badge source="reduced" /> : null}
          {state.strict ? (
            <span class="badge high" data-testid="badge-strict">
              {copy.strict.badge}
            </span>
          ) : null}
        </div>
      ) : null}
      {notes.map((n, i) => (
        <p class="note" key={i}>
          {n}
        </p>
      ))}
    </>
  );

  // error
  if (state.phase === 'error') {
    return (
      <div class="view" data-testid="task" data-phase={state.phase}>
        <Header right={copy.panel.stopped} {...menu} />
        <main class="body pad">
          <div role="alert">
            <h1 class="title" data-testid="task-error">
              {state.error}
            </h1>
          </div>
          <p class="sub">{reachedCalls(state).length ? copy.panel.errorNothingFilled : copy.panel.errorNothingSent}</p>
          {notesView}
          {details ? <Details state={state} /> : null}
        </main>
        <footer class="foot">
          {detailsLink}
          <button type="button" class="btn outline block" onClick={() => controller.close()} data-testid="close-task">
            {copy.flow.newTask}
          </button>
        </footer>
      </div>
    );
  }

  // done (form)
  if (form && state.phase === 'filled') {
    const filled = state.review.filter((r) => r.status === 'filled').length;
    const failed = state.review.filter((r) => r.status === 'failed').length;
    const calls = reachedCalls(state).length;
    return (
      <div class="view" data-testid="task" data-phase={state.phase}>
        <Header right={copy.panel.done} tone="green" {...menu} />
        <main class="body">
          <section class="pad done-head">
            <h1 class="title big">{copy.panel.filledTitle}</h1>
            <p class="sub">{copy.panel.filledSub}</p>
            {failed ? <p class="note red">{copy.panel.notAccepted(failed)}</p> : null}
            <p class="sr-only" role="status" data-testid="task-message">
              {state.message}
            </p>
          </section>
          <StatGrid
            cells={[
              { n: filled, label: copy.panel.statFilled(filled) },
              { n: state.leakCount, label: copy.panel.statSent(state.leakCount), tone: state.leakCount ? 'red' : 'green', testid: 'leak-count' },
              { n: state.blocked.length, label: copy.panel.statIgnored(state.blocked.length), ...(state.blocked.length ? { tone: 'red' as const } : {}) },
              { n: calls, label: copy.panel.statCalls(calls) },
            ]}
          />
          <div class="pad">
            <CloudSaw state={state} />
            {props.onSeeLog ? (
              <button type="button" class="link" onClick={props.onSeeLog} data-testid="see-log">
                {copy.panel.seeLog}
              </button>
            ) : null}
            {details ? <Details state={state} /> : null}
          </div>
        </main>
        <footer class="foot">
          <button type="button" class="btn outline block" onClick={() => controller.close()} data-testid="close-task">
            {copy.flow.newTask}
          </button>
        </footer>
      </div>
    );
  }

  // your check (form)
  if (form) {
    const c = checkCounts(state.review);
    return (
      <div class="view" data-testid="task" data-phase={state.phase}>
        <Header right={stepStatus(state.timeline)} {...menu} />
        <main class="body pad">
          <h1 class="title check-title">{copy.panel.fieldsReady(c.ready)}</h1>
          <p class="sub">{copy.panel.needOk(c.ok, c.left)}</p>
          {notesView}
          <CheckList
            rows={state.review}
            {...(state.contentTitle ? { docTitle: state.contentTitle } : {})}
            details={details}
            locked={state.phase !== 'review'}
            onToggle={(id, v) => controller.setIncluded(id, v)}
            onUseAlternative={(id) => controller.useAlternative(id)}
          />
          {details ? (
            <>
              <CloudSaw state={state} />
              <Details state={state} />
            </>
          ) : null}
          <div class="row-foot thin">
            {detailsLink}
            <button type="button" class="link" onClick={() => controller.close()} data-testid="close-task">
              {copy.flow.cancel}
            </button>
          </div>
        </main>
        {state.phase === 'review' ? (
          <footer class="foot">
            <p class="quiet">{copy.panel.youSubmit}</p>
            <button type="button" class="btn primary block" onClick={() => void controller.fill()} disabled={c.included === 0} data-testid="fill">
              {copy.panel.fillN(c.included)}
            </button>
          </footer>
        ) : null}
      </div>
    );
  }

  // your check (summary, answer, tasks, reply)
  const title = state.reply ? copy.panel.replyTitle : state.taskType === 'extract_tasks' ? copy.tasks.title : state.taskType === 'qa' ? copy.panel.answerTitle : copy.summary.title;
  return (
    <div class="view" data-testid="task" data-phase={state.phase}>
      <Header right={state.phase === 'done' ? copy.panel.done : stepStatus(state.timeline)} {...(state.phase === 'done' ? { tone: 'green' as const } : {})} {...menu} />
      <main class="body pad">
        <h1 class="title check-title">{title}</h1>
        <p class="sub">{state.reply ? copy.draft.ready : copy.summary.localOnly}</p>
        {notesView}
        {state.summary ? (
          <div class="result-text" data-testid="summary">
            {state.summary.text}
          </div>
        ) : null}
        {state.reply ? (
          <section data-testid="reply">
            <div class="result-text" data-testid="reply-text">
              <TaggedText text={state.reply.text} />
            </div>
            {state.reply.held.length ? (
              <p class="note">
                {copy.draft.highHeld(state.reply.held.map((h) => h.type).join(', '))}{' '}
                <button type="button" class="link" onClick={() => controller.approveReplyHeld()}>
                  {copy.draft.restore}
                </button>
              </p>
            ) : null}
            <button type="button" class="link" onClick={() => void navigator.clipboard?.writeText(state.reply!.text).then(() => setCopied(true))}>
              {copied ? copy.draft.copied : copy.draft.copy}
            </button>
          </section>
        ) : null}
        {state.links?.length && props.onOpenLink ? (
          <ul class="link-list" data-testid="links">
            {state.links.slice(0, 6).map((l) => (
              <li key={l.href}>
                <button type="button" class="link" onClick={() => props.onOpenLink!(l.href)}>
                  {copy.panel.open(l.text || l.href)}
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {state.message ? (
          <p class="note green" role="status" data-testid="task-message">
            {state.message}
          </p>
        ) : null}
        <CloudSaw state={state} />
        <div class="row-foot thin">
          {detailsLink}
          <button type="button" class="link" onClick={() => controller.close()} data-testid="close-task">
            {state.phase === 'done' ? copy.flow.newTask : copy.flow.cancel}
          </button>
        </div>
        {details ? <Details state={state} /> : null}
      </main>
      <footer class="foot">
        {state.reply ? (
          <button type="button" class="btn primary block" disabled={state.reply.inserted} onClick={() => void controller.insertReply()} data-testid="insert-reply">
            {copy.flow.insertReply}
          </button>
        ) : props.onChain && state.contentTitle ? (
          <button type="button" class="btn primary block" onClick={props.onChain} data-testid="chain-start">
            {copy.panel.useForForm}
          </button>
        ) : null}
        {state.phase === 'review' && !state.reply ? (
          <button type="button" class="btn outline block" onClick={() => controller.markReviewed()} data-testid="mark-done">
            {copy.panel.doneButton}
          </button>
        ) : null}
      </footer>
    </div>
  );
}
