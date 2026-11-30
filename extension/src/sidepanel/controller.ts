// Task controller: one task at a time. Read (local) -> redact -> plan (tags only) -> run
// (local) -> review -> user fills/inserts. Holds the placeholder map in memory and wipes it
// when the task closes. No DOM, no chrome.* here: the page is reached through PageBridge.
import type { AiContext, CloudReview, CloudReviewResult } from '../ai/context';
import { applyHidden, toggleToken, tokenize, type PreviewToken } from '../core/preview';
import { draftText } from '../ai/drafter';
import type { Availability, ModelBackend } from '../ai/models';
import { planTask } from '../ai/planner';
import { extractValues, findPrivateSpans, typeFields } from '../ai/reader';
import { AuditLog, countLeaks, type AuditTask } from '../core/audit';
import { looksLikeInstruction as instructionLike, stripInjections } from '@twain/core';
import { maskValue, sensitivityOfField } from '@twain/core';
import { PlaceholderMap } from '@twain/core';
import { classifyRequest, templatePlans } from '../core/planTemplates';
import { detectSpans, knownValueSpans, mergeSpans } from '@twain/core';
import { privateVaultValues, vaultSpans } from '@twain/core';
import { releaseHeld, runPlan, type DraftOutput, type ProposedFill, type RunnerAdapters } from '@twain/core';
import { truncate, normaliseWhitespace, MAX_CONTENT_CHARS } from '../core/text';
import { parseTaskLines, type TaskItem } from '../core/tasks';
import {
  FIELD_TO_TAG,
  isNeverFill,
  type ContentSource,
  type FieldType,
  type InferenceSource,
  type LabeledValue,
  type Plan,
  type Sensitivity,
  type TagType,
  type TaskType,
  type TypedField,
} from '@twain/core';
import { copy } from '../shared/copy';
import type { DiscoverResponse, DomFinding, FieldDescriptor, FillItem, FillResult, ReadEmailResponse, ReadPageResponse } from '../shared/messages';
import type { Vault } from '../vault/vault';
import type { PlanCacheStore } from '../ai/planCache';
import { guessLanguage, isOnDeviceLanguage } from '../core/language';

export type SurfaceKind = 'gmail' | 'demo-inbox' | 'form' | 'page' | 'pdf';

export interface PageBridge {
  ping(): Promise<{ surface: SurfaceKind; url: string }>;
  discover(): Promise<DiscoverResponse>;
  fill(fills: FillItem[], pageKey: string): Promise<{ ok: boolean; results: FillResult[]; error?: string }>;
  readPage(): Promise<ReadPageResponse>;
  readEmail(): Promise<ReadEmailResponse>;
  insertDraft(text: string): Promise<{ ok: boolean; error?: string }>;
  /** PDF text for the current tab (panel fetches and parses). */
  readPdf?(): Promise<{ text: string; origin: string; name: string; hidden?: string[] }>;
}

/** Content carried from an earlier task into a chain the user started (F4). */
export interface ChainSource {
  source: ContentSource;
  raw: string;
  origin: string;
  title: string;
}

export type StepKey = 'read' | 'plan' | 'fill' | 'review' | 'draft';
export interface TimelineStep {
  key: StepKey;
  status: 'pending' | 'active' | 'done' | 'error' | 'skipped';
  source?: InferenceSource;
  ms?: number;
  note?: string;
}

export type RowStatus = 'ready' | 'needs_approval' | 'approved' | 'ambiguous' | 'skipped' | 'missing' | 'never_fill' | 'blocked' | 'filled' | 'failed';

/** With a document as the source, these come from the document first (vault is the alternative). */
export const DOC_PREFERRED: readonly FieldType[] = ['ROLE', 'ORG', 'DATE', 'AMOUNT'];

export interface Alternative {
  value: string;
  display: string;
  source: string;
  origin: string;
  sensitivity: Sensitivity;
}

export interface ReviewRow {
  fieldId: string;
  label: string;
  fieldType: FieldType;
  status: RowStatus;
  display: string;
  value?: string;
  sensitivity: Sensitivity;
  source?: string;
  origin?: string;
  kind?: 'value' | 'draft';
  held?: LabeledValue[];
  inferenceSource?: InferenceSource;
  /** Another value that could also apply (document vs vault). The user must confirm. */
  alternative?: Alternative;
}

export interface CloudEntry {
  job: string;
  mode: string;
  source: InferenceSource;
  text: string;
  /** False when the call ran on this laptop or never left it (offline, not set up). */
  reached: boolean;
}

export interface LaptopEntry {
  tag: string;
  type: TagType;
  masked: string;
  sensitivity: Sensitivity;
}

export type Phase = 'idle' | 'reading' | 'planning' | 'running' | 'review' | 'needs_consent' | 'filled' | 'done' | 'error' | 'cancelled';

export interface TaskState {
  id: number;
  request: string;
  redactedRequest: string;
  taskType: TaskType;
  surface: SurfaceKind;
  phase: Phase;
  timeline: TimelineStep[];
  laptop: LaptopEntry[];
  cloud: CloudEntry[];
  blocked: DomFinding[];
  review: ReviewRow[];
  summary?: { text: string; held: LabeledValue[]; source: InferenceSource };
  reply?: { text: string; held: LabeledValue[]; tagged: string; source: InferenceSource; inserted?: boolean };
  tasks?: TaskItem[];
  notes: string[];
  leakCount: number;
  reducedPrivacy: boolean;
  error?: string;
  message?: string;
  contentTitle?: string;
  contentOrigin?: string;
  chain?: boolean;
  /** Set when Twain stopped to ask before continuing with reduced privacy. */
  consent?: { kind: 'language'; language: string };
  links?: { text: string; href: string }[];
  /** Plans the runner executed (field ids, types, refs and tags only). Shown in details. */
  plans?: Plan[];
  /** Strict mode is on for this task: every call carrying page/email/document text is previewed. */
  strict?: boolean;
  /** Forms: typed fields with masked vault values, for the working screen. Never sent. */
  fieldPreview?: { label: string; type: FieldType; value: string }[];
  /** A cloud call waiting for the user's approval (strict mode). */
  pendingCloud?: PendingCloud;
}

export interface ControllerDeps {
  backend: ModelBackend;
  availability: () => Promise<Availability>;
  bridge: PageBridge;
  vault: () => Vault | null;
  audit: AuditLog;
  now?: () => number;
  online?: () => boolean;
  /** Plans that worked before for the same page shape (F27). */
  planCache?: PlanCacheStore;
  /** Test hooks: timeouts and backoff. */
  ai?: Pick<AiContext, 'timeouts' | 'maxBackoffMs'>;
  /** Strict mode setting: 'auto' = on when Nano is unavailable (default). */
  strictMode?: () => StrictSetting;
}

export type StrictSetting = 'auto' | 'always' | 'off';

export interface PendingCloud {
  job: string;
  instruction: PreviewToken[];
  content: PreviewToken[];
}

export function strictFor(setting: StrictSetting, availability: Availability): boolean {
  return setting === 'always' || (setting === 'auto' && availability.onDevice !== 'available');
}

export interface StartOptions {
  /** User accepted rules-only redaction for a language the on-device model does not read. */
  allowReducedPrivacy?: boolean;
}

const FALLBACK_NOTES: Record<string, string> = {
  offline: copy.status.offline,
  quota: copy.status.quotaTemplate,
  timeout: copy.status.timeout,
  denied: copy.status.denied,
  invalid: copy.status.invalid,
};

const BUILT_IN_REQUESTS = new Set<string>(Object.values(copy.home.suggestions).flat());

/** Every failure ends in a readable message. Internal errors never show raw stack text. */
export function readableError(e: unknown): string {
  if (e instanceof Error) {
    if (e.name === 'GoldenRuleError') return copy.errors.guard;
    if (e.name === 'OfflineError') return copy.status.offline;
    if (e.name === 'NotConfiguredError') return copy.status.notConfigured;
    if (e.message === 'needs_access') return e.message;
    // Errors we raise ourselves carry user-facing copy.
    if (e.name === 'Error' && KNOWN_MESSAGES.has(e.message)) return e.message;
    if (e.name === 'Error' && /^(Couldn|Plan rejected|One task|The page changed|Open a page|No internet|Vault locked)/.test(e.message)) return e.message;
  }
  return copy.errors.generic;
}

const KNOWN_MESSAGES = new Set<string>((Object.values(copy.errors) as unknown[]).filter((v): v is string => typeof v === 'string'));

function emptyTimeline(taskType: TaskType): TimelineStep[] {
  const keys: StepKey[] = taskType === 'fill_form' ? ['read', 'plan', 'fill', 'review'] : ['read', 'plan', 'draft', 'review'];
  return keys.map((key) => ({ key, status: 'pending' }));
}

export class TaskController {
  state: TaskState | null = null;
  private map: PlaceholderMap | null = null;
  private auditTask: AuditTask | null = null;
  private pageKey = '';
  private listeners = new Set<(s: TaskState | null) => void>();
  private chainSource: ChainSource | null = null;
  private lastContent: ChainSource | null = null;
  private droppedDoc: { text: string; origin: string; name: string; hidden?: string[] } | null = null;
  private now: () => number;

  constructor(private deps: ControllerDeps) {
    this.now = deps.now ?? (() => Date.now());
  }

  subscribe(fn: (s: TaskState | null) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const snapshot = this.state ? structuredClone(this.state) : null;
    for (const l of this.listeners) l(snapshot);
  }

  private starting = false;

  get busy(): boolean {
    return this.starting || Boolean(this.state && ['reading', 'planning', 'running'].includes(this.state.phase));
  }

  /** Start a chain: the content just read becomes a source for the next task (user action). */
  startChain(): ChainSource | null {
    if (!this.lastContent) return null;
    this.chainSource = this.lastContent;
    return this.chainSource;
  }

  get chain(): ChainSource | null {
    return this.chainSource;
  }

  clearChain(): void {
    this.chainSource = null;
  }

  /** A PDF dropped into the panel becomes the document for the next task. */
  setDocument(doc: { text: string; origin: string; name: string; hidden?: string[] } | null): void {
    this.droppedDoc = doc;
  }

  get document(): { name: string } | null {
    return this.droppedDoc ? { name: this.droppedDoc.name } : null;
  }

  private step(key: StepKey, patch: Partial<TimelineStep>): void {
    const s = this.state?.timeline.find((t) => t.key === key);
    if (s) Object.assign(s, patch);
    this.emit();
  }

  /** Private vault values (the guard and leak check look for these). */
  private vaultValues(): string[] {
    return privateVaultValues(this.vaultEntries());
  }

  private vaultEntries(): Partial<Record<FieldType, string>> {
    const v = this.deps.vault();
    if (!v || v.isLocked) return {};
    return v.entries();
  }

  private aiContext(availability: Availability): AiContext {
    const map = this.map!;
    return {
      backend: this.deps.backend,
      availability,
      rawValues: () => [...map.rawValues(), ...this.vaultValues()],
      vaultEntries: () => this.vaultEntries(),
      ...(this.deps.planCache ? { planCache: this.deps.planCache } : {}),
      ...(this.deps.ai ?? {}),
      ...(strictFor(this.deps.strictMode?.() ?? 'auto', availability) ? { reviewCloud: (r: CloudReview) => this.requestReview(r) } : {}),
      now: this.now,
      onAttempt: (a) => {
        if (!this.auditTask || !this.state) return;
        const entry = this.deps.audit.record(this.auditTask, { at: this.now(), job: a.job, mode: a.mode, source: a.source, ms: a.ms, ok: a.ok, payload: a.payload, ...(a.note ? { note: a.note } : {}) });
        if (entry.cloudCapable) this.state.cloud.push({ job: a.job, mode: a.mode, source: a.source, text: a.payload, reached: a.source === 'cloud' && !['OfflineError', 'NotConfiguredError'].includes(a.note ?? '') });
      },
    };
  }

  private refreshLaptop(): void {
    if (!this.state || !this.map) return;
    this.state.laptop = this.map.values().map((v) => ({ tag: v.tag, type: v.type, masked: maskValue(v.raw, v.sensitivity), sensitivity: v.sensitivity }));
    this.state.leakCount = this.auditTask ? countLeaks(this.auditTask.calls, [...this.map.rawValues(), ...this.vaultValues()]) : 0;
  }

  async start(request: string, opts: StartOptions = {}): Promise<TaskState> {
    if (this.busy) throw new Error(copy.errors.busy);
    this.starting = true;
    try {
      return await this.startInner(request, opts);
    } finally {
      this.starting = false;
    }
  }

  private async startInner(request: string, opts: StartOptions): Promise<TaskState> {
    this.close();
    const map = new PlaceholderMap();
    this.map = map;
    const taskType = classifyRequest(request);
    const redactedRequest = map.redact(request, mergeSpans(detectSpans(request), vaultSpans(request, this.vaultEntries())), { source: 'user', origin: 'user' });
    const availability = await this.deps.availability();
    const reducedPrivacy = availability.onDevice !== 'available' || Boolean(opts.allowReducedPrivacy);
    this.auditTask = this.deps.audit.start({ request: redactedRequest, taskType, surface: '', at: this.now() });
    this.state = {
      id: this.auditTask.id,
      request,
      redactedRequest,
      taskType,
      surface: 'page',
      phase: 'reading',
      timeline: emptyTimeline(taskType),
      laptop: [],
      cloud: [],
      blocked: [],
      review: [],
      notes: availability.onDevice === 'downloading' ? [copy.status.downloadingTask] : availability.onDevice !== 'available' ? [copy.status.noNano] : [],
      leakCount: 0,
      reducedPrivacy,
      chain: Boolean(this.chainSource),
      strict: strictFor(this.deps.strictMode?.() ?? 'auto', availability),
    };
    if (this.deps.online && !this.deps.online()) this.state.notes.push(copy.status.offline);
    this.emit();
    const ai = this.aiContext(availability);
    try {
      await this.run(taskType, ai, opts);
    } catch (e) {
      this.fail(e);
    }
    this.refreshLaptop();
    this.emit();
    return structuredClone(this.state);
  }

  private fail(e: unknown): void {
    if (!this.state) return;
    this.state.phase = 'error';
    this.state.error = readableError(e);
    for (const t of this.state.timeline) if (t.status === 'active') t.status = 'error';
    if (this.auditTask && this.map) this.deps.audit.finish(this.auditTask, `error: ${this.state.error}`, [...this.map.rawValues(), ...this.vaultValues()], this.now());
  }

  private async run(taskType: TaskType, ai: AiContext, opts: StartOptions = {}): Promise<void> {
    const st = this.state!;
    const map = this.map!;
    const t0 = this.now();
    this.step('read', { status: 'active' });
    const ping = await this.deps.bridge.ping();
    st.surface = ping.surface;
    if (this.auditTask) this.auditTask.surface = ping.surface;
    const targetOrigin = safeOrigin(ping.url);
    ai.cacheScope = safeScope(ping.url);

    // ---- Read (local only)
    let descriptors: FieldDescriptor[] = [];
    let content: { source: ContentSource; raw: string; origin: string; title: string } | null = null;
    if (taskType === 'fill_form') {
      const d = await this.deps.bridge.discover();
      descriptors = d.fields;
      this.pageKey = d.pageKey;
      st.blocked.push(...d.findings);
      if (d.skippedFrames) st.notes.push(copy.errors.crossOriginFrame(d.skippedFrames));
      if (!descriptors.length) throw new Error(copy.errors.noForm);
      if (this.chainSource) content = { ...this.chainSource };
    } else if (this.droppedDoc) {
      st.surface = 'pdf';
      for (const h of (this.droppedDoc.hidden ?? []).filter(looksLikeInstruction)) st.blocked.push({ kind: 'font_size_zero', snippet: h.slice(0, 400), where: 'pdf' });
      content = { source: 'doc', raw: this.droppedDoc.text, origin: this.droppedDoc.origin, title: this.droppedDoc.name };
    } else {
      content = await this.readContent(st.surface);
    }

    let redacted: { source: ContentSource; text: string; origin: string } | null = null;
    if (content) {
      // Hidden-instruction check on visible text; DOM-hidden text was already dropped by the content script.
      const { clean, removed } = stripInjections(content.raw);
      for (const r of removed) st.blocked.push({ kind: 'text_pattern', snippet: r.slice(0, 400), where: content.source });
      const tr = truncate(normaliseWhitespace(clean), MAX_CONTENT_CHARS);
      if (tr.truncated) st.notes.push(copy.errors.tooLong(MAX_CONTENT_CHARS));
      content = { ...content, raw: tr.text };
      // Language check (F26): the on-device model reads a limited set of languages.
      const lang = guessLanguage(content.raw);
      if (!isOnDeviceLanguage(lang)) {
        if (!opts.allowReducedPrivacy) {
          st.consent = { kind: 'language', language: lang.name };
          st.notes.push(copy.status.language(lang.name));
          st.phase = 'needs_consent';
          this.step('read', { status: 'done', ms: this.now() - t0 });
          this.finishAudit(`stopped: ${lang.name} text`);
          return;
        }
        st.notes.push(copy.status.languageRules(lang.name));
        ai = { ...ai, availability: { ...ai.availability, onDevice: 'unavailable' } };
      }
      const spans = await findPrivateSpans(content.raw, ai);
      redacted = { source: content.source, origin: content.origin, text: map.redact(content.raw, spans.spans, { source: content.source, origin: content.origin }) };
      st.contentTitle = content.title;
      st.contentOrigin = content.origin;
      this.lastContent = { source: content.source, raw: content.raw, origin: content.origin, title: content.title };
      this.step('read', { source: spans.source });
    }

    let fields: TypedField[] = [];
    if (descriptors.length) {
      // Fields whose label talks to an AI agent are never typed, planned or filled.
      const safe = descriptors.filter((d) => !d.suspicious);
      const typed = await typeFields(safe, map, { origin: targetOrigin }, ai);
      fields = typed.fields;
      st.fieldPreview = this.previewFields(fields);
      this.step('read', { source: typed.source });
    }
    this.step('read', { status: 'done', ms: this.now() - t0 });
    this.refreshLaptop();

    // ---- Plan (tags + typed fields only)
    st.phase = 'planning';
    this.step('plan', { status: 'active' });
    const t1 = this.now();
    const vault = this.deps.vault();
    const vaultTypes = vault && !vault.isLocked ? vault.types() : [];
    if (taskType === 'fill_form' && (!vault || vault.isLocked)) st.notes.push(copy.errors.vaultLocked);
    const contentSource = content?.source;
    // Content-free form path: for forms the planner gets the request and typed fields only.
    // No tags, no labels, no essay topics, no page or document text.
    const formPath = taskType === 'fill_form';
    // Strict mode: a request the user typed may name other people, so it is previewed before the
    // planner sees it. The built-in suggestions are fixed text and need no preview.
    let planAi = ai;
    if (ai.reviewCloud && ai.availability.cloud && !BUILT_IN_REQUESTS.has(st.request)) {
      const ok = await ai.reviewCloud({ job: 'plan', instruction: st.redactedRequest, content: '' });
      if (ok) st.redactedRequest = ok.instruction;
      else {
        st.notes.push(copy.strict.planNotSent);
        planAi = { ...ai, availability: { onDevice: 'unavailable', cloud: false } };
      }
    }
    const planned = await planTask(
      {
        request: st.redactedRequest,
        taskType,
        fields: formPath ? fields.map((f) => ({ id: f.id, type: f.type, required: f.required })) : fields,
        tags: formPath ? [] : map.tagList(),
        vaultTypes,
        ...(contentSource ? { contentSource } : {}),
      },
      planAi,
    );
    st.plans = planned.plans;
    if (planned.fallback === 'quota') st.notes.push(planned.fromCache ? copy.status.quota : copy.status.quotaTemplate);
    else if (planned.fallback && FALLBACK_NOTES[planned.fallback]) st.notes.push(FALLBACK_NOTES[planned.fallback]!);
    this.step('plan', { status: 'done', source: planned.source, ms: this.now() - t1 });

    // ---- Run (local)
    st.phase = 'running';
    const runKey: StepKey = taskType === 'fill_form' ? 'fill' : 'draft';
    this.step(runKey, { status: 'active' });
    const t2 = this.now();
    let draftSource: InferenceSource | undefined;
    const adapters: RunnerAdapters = {
      content: (s) => {
        if (!redacted || redacted.source !== s) return null;
        // Values tagged since the first pass (e.g. extracted mid-task) must not stay in plain text.
        const known = map.values().map((v) => ({ value: v.raw, type: v.type }));
        redacted.text = map.redact(redacted.text, knownValueSpans(redacted.text, known), { source: redacted.source, origin: redacted.origin });
        return { redacted: redacted.text, origin: redacted.origin };
      },
      extract: async (s, want) => {
        if (!content || content.source !== s) return [];
        // Field labels help pick the right value locally; they never reach the planner.
        const hints: Record<string, string[]> = {};
        for (const f of fields) {
          const d = descriptors.find((x) => x.id === f.id);
          if (d && want.includes(f.type)) (hints[f.type] ??= []).push(d.label);
        }
        const r = await extractValues(content.raw, want, { source: s, origin: content.origin }, map, ai, hints);
        return r.values;
      },
      vault: (ft) => {
        const v = this.deps.vault();
        if (!v || v.isLocked) return null;
        const raw = v.get(ft);
        const tag = FIELD_TO_TAG[ft];
        if (!raw || !tag) return null;
        return map.assign({ type: tag, raw, source: 'vault', origin: 'vault', fieldType: ft });
      },
      draft: async (req) => {
        // Form essays are written from the question and vault tags only, never page/document text.
        const r = taskType === 'fill_form' ? await draftText({ ...req, content: '' }, ai, { localOnly: true }) : await draftText(req, ai);
        // Without an on-device model a form essay would be filler. Leave it for the user instead.
        if (taskType === 'fill_form' && r.source === 'rules') return { text: '', source: r.source };
        draftSource = r.source;
        if (r.fallback === 'declined') st.notes.push(copy.strict.notSent);
        else if (r.fallback && FALLBACK_NOTES[r.fallback]) st.notes.push(FALLBACK_NOTES[r.fallback]!);
        return { text: r.text, source: r.source };
      },
    };
    const runCtx = {
      map,
      fields,
      targetOrigin,
      userStartedChain: Boolean(this.chainSource),
      contentOrigins: content ? { [content.source]: content.origin } : {},
      now: this.now,
    };
    const fills: ProposedFill[] = [];
    let summary: DraftOutput | undefined;
    let reply: DraftOutput | undefined;
    const questions: string[] = [];
    for (let i = 0; i < planned.plans.length; i++) {
      let out = await runPlan(planned.plans[i], runCtx, adapters);
      if (!out.ok) {
        st.notes.push(copy.errors.planRejected(out.rejection ?? 'policy'));
        const group = fieldsForPlan(planned.plans[i]!, fields);
        const fallback = templatePlans({
          taskType,
          request: st.redactedRequest,
          fields: group.length ? group : fields,
          vaultTypes,
          tags: map.tagList(),
          ...(contentSource ? { contentSource } : {}),
        });
        for (const p of fallback) {
          out = await runPlan(p, runCtx, adapters);
          if (!out.ok) throw new Error(copy.errors.planRejected(out.rejection ?? 'policy'));
          fills.push(...out.fills);
          summary ??= out.summary;
          reply ??= out.reply;
          questions.push(...out.questions);
        }
        continue;
      }
      fills.push(...out.fills);
      summary ??= out.summary;
      reply ??= out.reply;
      questions.push(...out.questions);
    }
    this.step(runKey, { status: 'done', ms: this.now() - t2, ...(draftSource ? { source: draftSource } : {}) });

    // ---- Review
    // A planning group with nothing to fill asks a question; ignore it when other groups filled fields.
    if (!(taskType === 'fill_form' && fills.length > 0)) st.notes.push(...questions);
    for (let i = fills.length - 1; i >= 0; i--) if (fills[i]!.kind === 'draft' && !fills[i]!.value.trim()) fills.splice(i, 1);
    let alternatives: Record<string, Alternative> = {};
    if (taskType === 'fill_form' && content) alternatives = await this.preferDocument(descriptors, fields, fills, content, map, ai);
    if (taskType === 'fill_form') st.review = buildReview(descriptors, fields, fills, alternatives);
    if (summary) {
      st.summary = { text: summary.text, held: summary.held, source: summary.source };
      if (taskType === 'extract_tasks') st.tasks = parseTaskLines(summary.text, { origin: content?.origin ?? '', title: content?.title ?? '' });
    }
    if (reply) st.reply = { text: reply.text, held: reply.held, tagged: reply.tagged, source: reply.source };
    st.phase = 'review';
    this.step('review', { status: 'active' });
    this.refreshLaptop();
    if (this.auditTask) this.auditTask.blocked = st.blocked.map((b) => ({ kind: b.kind, snippet: b.snippet }));
  }

  private previewFields(fields: TypedField[]): { label: string; type: FieldType; value: string }[] {
    const v = this.deps.vault();
    const seen = new Set<FieldType>();
    const out: { label: string; type: FieldType; value: string }[] = [];
    for (const f of fields) {
      if (isNeverFill(f.type) || seen.has(f.type)) continue;
      seen.add(f.type);
      const raw = v && !v.isLocked ? v.get(f.type) : undefined;
      out.push({ label: copy.panel.fieldLabels[f.type] ?? f.type, type: f.type, value: raw ? maskValue(raw, sensitivityOfField(f.type)) : '' });
    }
    return out;
  }

  private async readContent(surface: SurfaceKind): Promise<{ source: ContentSource; raw: string; origin: string; title: string }> {
    const st = this.state!;
    if (surface === 'gmail' || surface === 'demo-inbox') {
      const r = await this.deps.bridge.readEmail();
      if (!r.ok) throw new Error(copy.errors.noEmail);
      st.blocked.push(...r.findings);
      st.links = r.links;
      return { source: 'email', raw: `Subject: ${r.subject}\nFrom: ${r.sender}\n\n${r.body}`, origin: r.origin, title: r.subject };
    }
    if (surface === 'pdf' && this.deps.bridge.readPdf) {
      const r = await this.deps.bridge.readPdf();
      if (!r.text.trim()) throw new Error(copy.errors.pdfFailed);
      for (const h of (r.hidden ?? []).filter(looksLikeInstruction)) st.blocked.push({ kind: 'font_size_zero', snippet: h.slice(0, 400), where: 'pdf' });
      return { source: 'doc', raw: r.text, origin: r.origin, title: r.name };
    }
    const r = await this.deps.bridge.readPage();
    st.blocked.push(...r.findings);
    st.links = r.links;
    if (!r.text.trim()) throw new Error(copy.errors.noContent);
    return { source: surface === 'pdf' ? 'doc' : 'page', raw: r.text, origin: r.origin, title: r.title };
  }

  // ---------- review actions

  approve(fieldId: string): void {
    const row = this.state?.review.find((r) => r.fieldId === fieldId);
    if (!row || row.status !== 'needs_approval' || !this.map) return;
    if (row.kind === 'draft' && row.value) {
      row.value = releaseHeld(this.map, row.value);
      row.display = row.value;
      row.held = [];
    }
    row.status = 'approved';
    this.emit();
  }

  skip(fieldId: string): void {
    const row = this.state?.review.find((r) => r.fieldId === fieldId);
    if (!row || !['ready', 'needs_approval', 'approved'].includes(row.status)) return;
    row.status = 'skipped';
    this.emit();
  }

  unskip(fieldId: string): void {
    const row = this.state?.review.find((r) => r.fieldId === fieldId);
    if (!row || row.status !== 'skipped') return;
    row.status = row.sensitivity === 'HIGH' ? 'needs_approval' : 'ready';
    this.emit();
  }

  /**
   * When a document is the source, ROLE, ORG, DATE and AMOUNT fields take the document's value
   * first. If the vault also has a (different) value, the row is marked ambiguous.
   */
  private async preferDocument(
    descriptors: FieldDescriptor[],
    fields: TypedField[],
    fills: ProposedFill[],
    content: { source: ContentSource; raw: string; origin: string; title: string },
    map: PlaceholderMap,
    ai: AiContext,
  ): Promise<Record<string, Alternative>> {
    // Preferred types, plus any field still empty (the planner does not know what the vault lacks).
    const targets = fields.filter((f) => !isNeverFill(f.type) && f.type !== 'ESSAY' && f.type !== 'OTHER' && (DOC_PREFERRED.includes(f.type) || !fills.some((x) => x.fieldId === f.id)));
    if (!targets.length) return {};
    const hints: Record<string, string[]> = {};
    for (const f of targets) (hints[f.type] ??= []).push(descriptors.find((d) => d.id === f.id)?.label ?? '');
    const want = [...new Set(targets.map((f) => f.type))];
    const docValues = (await extractValues(content.raw, want, { source: content.source, origin: content.origin }, map, ai, hints)).values;
    const out: Record<string, Alternative> = {};
    for (const f of targets) {
      const doc = docValues.find((v) => v.fieldType === f.type);
      const vaultRaw = this.deps.vault()?.isLocked === false ? this.deps.vault()!.get(f.type) : undefined;
      const i = fills.findIndex((x) => x.fieldId === f.id);
      const current = i >= 0 ? fills[i]! : null;
      if (doc) {
        const docFill: ProposedFill = {
          fieldId: f.id, fieldType: f.type, kind: 'value', value: doc.raw, display: maskValue(doc.raw, doc.sensitivity), tag: doc.tag,
          valueType: doc.type, sensitivity: doc.sensitivity, source: content.source, origin: content.origin, needsApproval: doc.sensitivity === 'HIGH', held: [],
        };
        if (i >= 0) fills[i] = docFill;
        else fills.push(docFill);
        if (vaultRaw && vaultRaw.trim().toLowerCase() !== doc.raw.trim().toLowerCase()) {
          out[f.id] = { value: vaultRaw, display: maskValue(vaultRaw, sensitivityOfField(f.type)), source: 'vault', origin: 'vault', sensitivity: sensitivityOfField(f.type) };
        }
      }
      // Nothing in the document: the current value (vault or none) stays; no ambiguity.
      void current;
    }
    return out;
  }

/** One switch per row in the review list: on = fill this field, off = leave it empty. */
  setIncluded(fieldId: string, on: boolean): void {
    const row = this.state?.review.find((r) => r.fieldId === fieldId);
    if (!row) return;
    if (!on) {
      if (['ready', 'needs_approval', 'approved', 'ambiguous'].includes(row.status)) row.status = 'skipped';
    } else if (row.status === 'skipped' || row.status === 'needs_approval' || row.status === 'ambiguous') {
      // Turning a sensitive field on is the approval; turning an ambiguous one on confirms it.
      row.status = row.sensitivity === 'HIGH' ? 'approved' : 'ready';
      if (row.kind === 'draft' && row.held?.length && this.map) {
        row.value = releaseHeld(this.map, row.value ?? '');
        row.display = row.value;
        row.held = [];
      }
    }
    this.emit();
  }

  /** Keep the shown value for an ambiguous row. */
  confirmAmbiguous(fieldId: string): void {
    const row = this.state?.review.find((r) => r.fieldId === fieldId);
    if (!row || row.status !== 'ambiguous') return;
    row.status = row.sensitivity === 'HIGH' ? 'needs_approval' : 'ready';
    this.emit();
  }

  /** Swap an ambiguous row to its alternative (e.g. the vault value) and confirm it. */
  useAlternative(fieldId: string): void {
    const row = this.state?.review.find((r) => r.fieldId === fieldId);
    if (!row?.alternative || row.status !== 'ambiguous') return;
    const alt = row.alternative;
    row.alternative = { value: row.value ?? '', display: row.display, source: row.source ?? '', origin: row.origin ?? '', sensitivity: row.sensitivity };
    Object.assign(row, { value: alt.value, display: alt.display, source: alt.source, origin: alt.origin, sensitivity: alt.sensitivity });
    row.status = row.sensitivity === 'HIGH' ? 'needs_approval' : 'ready';
    this.emit();
  }

  pendingApprovals(): number {
    return this.state?.review.filter((r) => r.status === 'needs_approval').length ?? 0;
  }

  /** Write approved values into the page. The user submits the form. */
  async fill(): Promise<FillResult[]> {
    const st = this.state;
    if (!st || st.phase !== 'review') return [];
    const rows = st.review.filter((r) => (r.status === 'ready' || r.status === 'approved') && r.value !== undefined);
    const res = await this.deps.bridge.fill(
      rows.map((r) => ({ fieldId: r.fieldId, value: r.value! })),
      this.pageKey,
    );
    if (!res.ok && res.error === 'page_changed') {
      st.error = copy.errors.pageChanged;
      st.phase = 'error';
      this.emit();
      return [];
    }
    for (const r of res.results) {
      const row = st.review.find((x) => x.fieldId === r.fieldId);
      if (row) row.status = r.ok ? 'filled' : r.reason === 'never_fill' ? 'never_fill' : 'failed';
    }
    const filled = st.review.filter((r) => r.status === 'filled');
    const highTypes = [...new Set(filled.filter((r) => r.sensitivity === 'HIGH').map((r) => r.fieldType))];
    const names = highTypes.map((t) => copy.flow.fieldNames[t] ?? t.toLowerCase());
    const sentence = copy.flow.and(names);
    st.message = `${copy.review.filled(filled.length)}${names.length ? ` ${sentence.charAt(0).toUpperCase()}${sentence.slice(1)} filled on this laptop.` : ''}`;
    st.phase = 'filled';
    this.step('review', { status: 'done' });
    this.finishAudit('filled');
    return res.results;
  }

  approveReplyHeld(): void {
    const st = this.state;
    if (!st?.reply || !this.map) return;
    st.reply.text = releaseHeld(this.map, st.reply.tagged);
    st.reply.held = [];
    this.emit();
  }

  async insertReply(text?: string): Promise<boolean> {
    const st = this.state;
    if (!st?.reply) return false;
    const r = await this.deps.bridge.insertDraft(text ?? st.reply.text);
    if (r.ok) {
      st.reply.inserted = true;
      st.message = copy.draft.inserted;
      st.phase = 'done';
      this.step('review', { status: 'done' });
      this.finishAudit('draft inserted');
    } else st.error = r.error ?? copy.errors.generic;
    this.emit();
    return r.ok;
  }

  markReviewed(): void {
    if (!this.state || this.state.phase !== 'review') return;
    this.state.phase = 'done';
    this.step('review', { status: 'done' });
    this.finishAudit('reviewed');
  }

  private finishAudit(outcome: string): void {
    if (!this.auditTask || !this.map || this.auditTask.endedAt) return;
    const leaks = this.deps.audit.finish(this.auditTask, outcome, [...this.map.rawValues(), ...this.vaultValues()], this.now());
    if (this.state) this.state.leakCount = leaks;
    this.emit();
  }

  // ---------- strict mode

  private reviewResolve: ((r: CloudReviewResult | null) => void) | null = null;

  private requestReview(r: CloudReview): Promise<CloudReviewResult | null> {
    if (!this.state) return Promise.resolve(null);
    this.reviewResolve?.(null);
    this.state.pendingCloud = { job: r.job, instruction: tokenize(r.instruction), content: tokenize(r.content) };
    this.emit();
    return new Promise((resolve) => {
      this.reviewResolve = resolve;
    });
  }

  /** Hide or show one word of the pending cloud call. */
  toggleCloudWord(section: 'instruction' | 'content', index: number): void {
    const p = this.state?.pendingCloud;
    if (!p) return;
    p[section] = toggleToken(p[section], index);
    this.emit();
  }

  /** Send exactly the previewed text (hidden words replaced). */
  approveCloud(): void {
    const p = this.state?.pendingCloud;
    if (!p || !this.reviewResolve) return;
    const resolve = this.reviewResolve;
    this.reviewResolve = null;
    delete this.state!.pendingCloud;
    this.emit();
    resolve({ instruction: applyHidden(p.instruction), content: applyHidden(p.content) });
  }

  /** Do not send. The step falls back to rules on this laptop. */
  cancelCloud(): void {
    if (!this.reviewResolve) return;
    const resolve = this.reviewResolve;
    this.reviewResolve = null;
    if (this.state) delete this.state.pendingCloud;
    this.emit();
    resolve(null);
  }

  /** Close the task: wipe the placeholder map (golden rule 8). */
  close(): void {
    this.cancelCloud();
    if (this.state && !['filled', 'done', 'error', 'cancelled'].includes(this.state.phase)) {
      this.state.phase = 'cancelled';
      this.finishAudit('cancelled');
    } else if (this.state) this.finishAudit(this.state.phase);
    this.map?.wipe();
    this.map = null;
    this.auditTask = null;
    this.pageKey = '';
    this.state = null;
    this.emit();
  }

  /** Raw values currently held (tests). */
  get mapSize(): number {
    return this.map?.size ?? 0;
  }
}

/** Hidden text is always dropped; it is reported only when it reads like an instruction. */
function looksLikeInstruction(text: string): boolean {
  return instructionLike(text);
}

function fieldsForPlan(plan: Plan, fields: TypedField[]): TypedField[] {
  const ids = new Set<string>();
  for (const s of plan.steps) {
    if (s.tool === 'fill_field') ids.add(s.field);
    if (s.tool === 'draft_text') ids.add(s.target);
  }
  return fields.filter((f) => ids.has(f.id));
}

/** Plan-cache scope: origin + path (no query, no fragment). */
function safeScope(url: string): string {
  try {
    const u = new URL(url);
    return `${u.origin}${u.pathname}`;
  } catch {
    return '';
  }
}

function safeOrigin(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

export function buildReview(descriptors: FieldDescriptor[], fields: TypedField[], fills: ProposedFill[], alternatives: Record<string, Alternative> = {}): ReviewRow[] {
  const byId = new Map(fills.map((f) => [f.fieldId, f]));
  return descriptors.map((d) => {
    const typed = fields.find((f) => f.id === d.id);
    const fieldType: FieldType = typed?.type ?? 'OTHER';
    const label = d.label || d.placeholder || d.name || d.id;
    if (d.suspicious) return { fieldId: d.id, label, fieldType: 'OTHER', status: 'blocked', display: '', sensitivity: 'HIGH' };
    if (isNeverFill(fieldType)) return { fieldId: d.id, label, fieldType, status: 'never_fill', display: '', sensitivity: 'HIGH' };
    const f = byId.get(d.id);
    if (!f) return { fieldId: d.id, label, fieldType, status: 'missing', display: '', sensitivity: 'LOW' };
    return {
      fieldId: d.id,
      label,
      fieldType,
      status: alternatives[d.id] ? 'ambiguous' : f.needsApproval ? 'needs_approval' : 'ready',
      ...(alternatives[d.id] ? { alternative: alternatives[d.id] } : {}),
      display: f.display,
      value: f.value,
      sensitivity: f.sensitivity,
      source: f.source,
      origin: f.origin,
      kind: f.kind,
      held: f.held,
      ...(f.inferenceSource ? { inferenceSource: f.inferenceSource } : {}),
    };
  });
}

