import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createBackend } from '../ai/backend';
import type { Availability } from '../ai/models';
import { runSelfTest } from '../ai/selfTest';
import { AuditLog, type AuditTask } from '../core/audit';
import { mergeTasks, type TaskItem } from '../core/tasks';
import { MOCK_MODE } from '../firebase/config';
import { initFirebase, type FirebaseStatus } from '../firebase/init';
import { copy } from '../shared/copy';
import { PanelEventSchema } from '../shared/messages';
import { AutoLock, DEFAULT_AUTO_LOCK_MINUTES } from '../vault/autoLock';
import { chromeStore, Vault, type KeyValueStore } from '../vault/vault';
import { chromeBridge, compareBridge, isPdfUrl, requestSiteAccess, resolveTargetTab, type TargetTab } from './bridge';
import { runComparison } from './compare';
import { runNaiveAgent } from '../ai/naive';
import { privateVaultValues } from '@twain/core';
import { DEMO_PERSONA } from './screens/VaultScreens';
import { RADAR_DATA_KEY, RADAR_ENABLED_KEY, radarSummary, type RadarState, type RadarSummary } from '../core/radar';
import { ErrorBoundary } from './components/ErrorBoundary';
import { PersistedPlanCache } from './planCacheStore';
import { StatusLine, statusFor } from './components/StatusLine';
import { Header, needsSentence } from './components/panel';
import { typeField } from '../core/fieldTyper';
import { DiscoverResponseSchema } from '../shared/messages';
import { TaskController, type PageBridge, type StrictSetting } from './controller';
import { readPdfFile } from './pdf';
import { AuditScreen } from './screens/AuditScreen';
import { CompareScreen } from './screens/CompareScreen';
import { Onboarding } from './screens/Onboarding';
import { SettingsScreen, type Theme } from './screens/SettingsScreen';
import { downloadText, TasksScreen } from './screens/TasksScreen';
import { TaskScreen, type SurfaceHint } from './screens/TaskScreen';
import { UnlockScreen, VaultScreen } from './screens/VaultScreens';

type Tab = 'task' | 'tasks' | 'vault' | 'compare' | 'audit' | 'settings';
const TABS: Tab[] = ['task', 'tasks', 'vault', 'compare', 'audit', 'settings'];
const TAB_LABEL: Record<Tab, string> = {
  task: copy.nav.home,
  tasks: copy.nav.tasks,
  vault: copy.nav.vault,
  compare: copy.nav.compare,
  audit: copy.nav.audit,
  settings: copy.nav.settings,
};

const DEMO_ORIGIN = (import.meta.env.VITE_DEMO_SITE_ORIGIN as string | undefined)?.replace(/\/$/, '') || 'http://localhost:4173';

/** Bridge that resolves the target tab at the start of every task. */
function lazyBridge(onTab: (t: TargetTab | null) => void): PageBridge {
  let current: PageBridge | null = null;
  const need = () => {
    if (!current) throw new Error(copy.home.noPage);
    return current;
  };
  return {
    ping: async () => {
      const tab = await resolveTargetTab();
      onTab(tab);
      if (!tab) throw new Error(copy.home.noPage);
      current = chromeBridge(tab);
      return current.ping();
    },
    discover: () => need().discover(),
    fill: (f, k) => need().fill(f, k),
    readPage: () => need().readPage(),
    readEmail: () => need().readEmail(),
    insertDraft: (t) => need().insertDraft(t),
    readPdf: () => need().readPdf!(),
  };
}

function applyTheme(t: Theme): void {
  document.documentElement.dataset.theme = t;
}

/** "KYC update — Demo Bank" -> "KYC form". Shown on this laptop only. */
function shortTitle(title: string, isForm: boolean): string {
  const first = title.split(/\s+[—–|·-]\s+/)[0]!.trim();
  const name = isForm && /\bkyc\b/i.test(first) ? 'KYC form' : first;
  return name.length > 18 ? `${name.slice(0, 17).trim()}…` : name;
}

function leaksToday(tasks: AuditTask[]): number {
  const start = new Date().setHours(0, 0, 0, 0);
  return tasks.filter((t) => t.startedAt >= start).reduce((n, t) => n + (t.leakCount ?? 0), 0);
}

export function App() {
  const store: KeyValueStore = useMemo(() => chromeStore(), []);
  const backend = useMemo(() => createBackend(), []);
  const audit = useMemo(() => new AuditLog(42), []);
  const idle = useMemo(() => new AutoLock(DEFAULT_AUTO_LOCK_MINUTES), []);
  const vaultRef = useRef<Vault | null>(null);
  const planCache = useMemo(() => new PersistedPlanCache(), []);

  const [fb, setFb] = useState<FirebaseStatus | null>(null);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [online, setOnline] = useState(navigator.onLine);
  const [vaultExists, setVaultExists] = useState<boolean | null>(null);
  const [vault, setVaultState] = useState<Vault | null>(null);
  const [tab, setTab] = useState<Tab>('task');
  const [surface, setSurface] = useState<SurfaceHint>('none');
  const [form, setForm] = useState<{ fields: number; needs: string } | null>(null);
  const [needsAccess, setNeedsAccess] = useState<string | null>(null);
  const [targetTab, setTargetTab] = useState<TargetTab | null>(null);
  const [autoLock, setAutoLock] = useState(DEFAULT_AUTO_LOCK_MINUTES);
  const [theme, setTheme] = useState<Theme>('dark');
  const [strict, setStrict] = useState<StrictSetting>('auto');
  const [details, setDetails] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const uiRef = useRef<{ theme: Theme; strict: StrictSetting; details: boolean }>({ theme: 'dark', strict: 'auto', details: false });
  const saveUi = (patch: Partial<{ theme: Theme; strict: StrictSetting; details: boolean }>) => {
    uiRef.current = { ...uiRef.current, ...patch };
    void chrome.storage.local.set({ ui: uiRef.current });
  };
  const [radarOn, setRadarOn] = useState(false);
  const [radar, setRadar] = useState<RadarSummary | null>(null);
  const strictRef = useRef<StrictSetting>('auto');
  const [leaks, setLeaks] = useState(0);
  const [droppedDoc, setDroppedDoc] = useState<{ name: string } | null>(null);
  const [chainTitle, setChainTitle] = useState<string | null>(null);
  const [tasks, setTasksState] = useState<TaskItem[]>([]);
  const [auditTasks, setAuditTasks] = useState<AuditTask[]>([]);

  const setVault = (v: Vault | null) => {
    vaultRef.current = v;
    setVaultState(v);
  };

  const controller = useMemo(
    () =>
      new TaskController({
        backend,
        availability: () => backend.availability(),
        bridge: lazyBridge(setTargetTab),
        vault: () => vaultRef.current,
        audit,
        online: () => navigator.onLine,
        planCache,
        strictMode: () => strictRef.current,
      }),
    [backend, audit],
  );

  /** Download Gemini Nano (must run from a click on the live backend). */
  const downloadModel = () => {
    backend
      .warmUp?.((p) => setProgress(p < 1 ? p : null))
      .then(() => backend.availability().then(setAvailability))
      .catch(() => undefined)
      .finally(() => setProgress(null));
  };

  const lock = useCallback(() => {
    vaultRef.current?.lock();
    setVault(null);
    controller.close();
    setTasksState([]);
  }, [controller]);

  // Tasks and the audit log are stored encrypted with the vault key.
  useEffect(() => {
    if (!vault) return;
    void (async () => {
      const savedTasks = await vault.openBlob<TaskItem[]>('tasks').catch(() => null);
      if (savedTasks) setTasksState(savedTasks);
      const savedAudit = await vault.openBlob<AuditTask[]>('audit').catch(() => null);
      if (savedAudit) audit.restore(savedAudit);
      setLeaks(leaksToday(audit.all()));
      setAuditTasks(audit.all());
    })();
  }, [vault]);

  const setTasks = (next: TaskItem[]) => {
    setTasksState(next);
    void vaultRef.current?.sealBlob('tasks', next).catch(() => undefined);
  };

  useEffect(
    () =>
      controller.subscribe((s) => {
        setLeaks(leaksToday(audit.all()));
        if (!s || ['filled', 'done', 'error', 'cancelled'].includes(s.phase)) {
          setAuditTasks(audit.all());
          void vaultRef.current?.sealBlob('audit', audit.all().slice(-200)).catch(() => undefined);
        }
      }),
    [controller, audit],
  );

  const refreshSurface = useCallback(async () => {
    const t = await resolveTargetTab().catch(() => null);
    setTargetTab(t);
    setNeedsAccess(null);
    setForm(null);
    if (!t) return setSurface('none');
    if (isPdfUrl(t.url)) return setSurface('pdf');
    if (t.origin === 'https://mail.google.com' || /\/demo\/inbox\//.test(t.url)) return setSurface('email');
    try {
      const r = (await chrome.tabs.sendMessage(t.id, { type: 'twain/ping' })) as { surface?: string } | undefined;
      setSurface(r?.surface === 'form' ? 'form' : r?.surface === 'gmail' || r?.surface === 'demo-inbox' ? 'email' : 'page');
      // Field count and needed types for the header and chip. Rules only, on this laptop, between tasks.
      if (r?.surface === 'form' && !controller.state) {
        const d = DiscoverResponseSchema.safeParse(await chrome.tabs.sendMessage(t.id, { type: 'twain/discoverFields' }));
        if (d.success) {
          const safe = d.data.fields.filter((f) => !f.suspicious);
          const types = [...new Set(safe.map((f) => typeField({ label: f.label, name: f.name, inputType: f.inputType, autocomplete: f.autocomplete, placeholder: f.placeholder, tag: f.tag, ...(f.options ? { options: f.options } : {}) })))];
          setForm({ fields: d.data.fields.length, needs: needsSentence(types) });
        }
      }
    } catch {
      setSurface('page');
    }
  }, [controller]);

  useEffect(() => {
    void initFirebase().then(setFb);
    void backend.availability().then(setAvailability);
    void Vault.exists(store).then(setVaultExists);
    void refreshSurface();
    const loadRadar = () =>
      void chrome.storage.local.get([RADAR_ENABLED_KEY, RADAR_DATA_KEY]).then((r) => {
        const on = Boolean(r[RADAR_ENABLED_KEY]);
        setRadarOn(on);
        setRadar(on ? radarSummary(r[RADAR_DATA_KEY] as RadarState | undefined, Date.now()) : null);
      });
    loadRadar();
    const onStorage = (changes: Record<string, unknown>) => {
      if (RADAR_ENABLED_KEY in changes || RADAR_DATA_KEY in changes) loadRadar();
    };
    chrome.storage.onChanged.addListener(onStorage);
    void chrome.storage.local.get(['ui', 'settings']).then((r) => {
      const ui = r.ui as { theme?: Theme; strict?: StrictSetting; details?: boolean } | undefined;
      uiRef.current = { theme: ui?.theme ?? 'dark', strict: ui?.strict ?? 'auto', details: Boolean(ui?.details) };
      setDetails(uiRef.current.details);
      const t = ui?.theme ?? 'dark';
      strictRef.current = ui?.strict ?? 'auto';
      setStrict(strictRef.current);
      setTheme(t);
      applyTheme(t);
      const m = (r.settings as { autoLockMinutes?: number } | undefined)?.autoLockMinutes;
      if (typeof m === 'number') {
        setAutoLock(m);
        idle.setMinutes(m);
      }
    });
    // Warm up the on-device model on panel open; show download progress.
    // Chrome needs a click before a real model download; the mock backend simulates it on open.
    if (backend.name === 'fake') downloadModel();
    const onNet = () => {
      setOnline(navigator.onLine);
      void backend.availability().then(setAvailability);
    };
    window.addEventListener('online', onNet);
    window.addEventListener('offline', onNet);
    const onMsg = (msg: unknown) => {
      const ev = PanelEventSchema.safeParse(msg);
      if (!ev.success) return;
      if (ev.data.type === 'panel/lock') lock();
      if (ev.data.type === 'panel/tabChanged') void refreshSurface();
    };
    chrome.runtime.onMessage.addListener(onMsg);
    // Panel-side fallback: lock even if the service worker was stopped.
    const idleCheck = window.setInterval(() => {
      if (vaultRef.current && idle.shouldLock()) lock();
    }, 30_000);
    let last = 0;
    const activity = () => {
      idle.touch();
      if (Date.now() - last < 30_000) return;
      last = Date.now();
      chrome.runtime.sendMessage({ type: 'bg/activity' }).catch(() => undefined);
    };
    window.addEventListener('pointerdown', activity);
    window.addEventListener('keydown', activity);
    // Panel closed mid-task: cancel cleanly and wipe the placeholder map.
    const onHide = () => controller.close();
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('pagehide', onHide);
      chrome.storage.onChanged.removeListener(onStorage);
      window.clearInterval(idleCheck);
      window.removeEventListener('online', onNet);
      window.removeEventListener('offline', onNet);
      chrome.runtime.onMessage.removeListener(onMsg);
      window.removeEventListener('pointerdown', activity);
      window.removeEventListener('keydown', activity);
    };
  }, []);

  const status = statusFor({ fb, availability, online, progress });
  const canDownload = backend.name === 'firebase' && availability?.onDevice === 'downloadable';
  const cloudName = MOCK_MODE || fb?.state === 'mock' ? copy.panel.cloudMock : availability?.cloud && online ? copy.panel.cloudGeminiName : copy.panel.cloudOff;
  const footer = availability ? copy.panel.footer(availability.onDevice === 'available' ? copy.panel.redactionNano : copy.panel.redactionRules, cloudName) : '';
  const context = targetTab ? (form ? copy.panel.contextFields(shortTitle(targetTab.title, true), form.fields) : shortTitle(targetTab.title, false)) : '';
  // Shown on the home screen when it changes what Start can do; the footer already says rules or Nano.
  const homeStatus = status.key === 'no-nano' || status.key === 'ready' || status.key === 'mock' || status.key === 'loading' ? null : status.text;

  let body;
  if (vaultExists === null) body = <main class="screen">{copy.common.loading}</main>;
  else if (!vaultExists && !vault)
    body = (
      <Onboarding
        availability={availability}
        mock={MOCK_MODE}
        progress={progress}
        {...(canDownload ? { onDownload: downloadModel } : {})}
        store={store}
        demoUrl={`${DEMO_ORIGIN}/demo/forms/kyc.html`}
        onDone={(v, openDemo) => {
          setVault(v);
          setVaultExists(true);
          setTab('vault');
          if (openDemo) void chrome.tabs.create({ url: `${DEMO_ORIGIN}/demo/forms/kyc.html` });
        }}
      />
    );
  else if (!vault) body = <UnlockScreen store={store} onUnlock={setVault} />;
  else if (tab === 'vault') body = <VaultScreen vault={vault} onLock={lock} autoLockMinutes={autoLock} />;
  else if (tab === 'tasks') body = <TasksScreen tasks={tasks} onChange={setTasks} />;
  else if (tab === 'audit') body = <AuditScreen tasks={auditTasks} />;
  else if (tab === 'compare')
    body = (
      <CompareScreen
        run={async () => {
          const t = await resolveTargetTab();
          setTargetTab(t);
          if (!t) throw new Error(copy.home.noPage);
          // Live naive call only with a real backend and only on the configured demo site.
          const liveOrigin = (import.meta.env.VITE_DEMO_SITE_ORIGIN as string | undefined) ?? '';
          const live = backend.name === 'firebase' && liveOrigin;
          return runComparison(
            compareBridge(t),
            live
              ? (raw, origin) =>
                  runNaiveAgent(raw, origin, {
                    backend,
                    demoOrigin: liveOrigin,
                    persona: DEMO_PERSONA as Record<string, string>,
                    userVaultValues: privateVaultValues(vaultRef.current?.entries() ?? {}),
                  })
              : undefined,
          );
        }}
      />
    );
  else if (tab === 'settings')
    body = (
      <SettingsScreen
        theme={theme}
        onTheme={(t) => {
          setTheme(t);
          applyTheme(t);
          saveUi({ theme: t });
        }}
        strict={strict}
        onStrict={(s) => {
          strictRef.current = s;
          setStrict(s);
          saveUi({ strict: s });
        }}
        autoLockMinutes={autoLock}
        onAutoLock={(m) => {
          setAutoLock(m);
          idle.setMinutes(m);
          void chrome.runtime.sendMessage({ type: 'bg/setAutoLock', minutes: Math.min(240, Math.max(1, m)) }).catch(() => undefined);
        }}
        onExportAudit={() => downloadText('twain-audit.json', audit.toJSON(), 'application/json')}
        onClearData={() => {
          lock();
          audit.clear();
          void chrome.storage.local.clear().then(() => {
            setVaultExists(false);
            setAuditTasks([]);
          });
        }}
        onSelfTest={() => runSelfTest(backend)}
        {...(canDownload ? { onDownload: downloadModel } : {})}
        status={status.text}
        details={details}
        onDetails={(on) => {
          setDetails(on);
          saveUi({ details: on });
        }}
        radarEnabled={radarOn}
        onRadar={(on) => void chrome.storage.local.set({ [RADAR_ENABLED_KEY]: on })}
        onClearRadar={() => void chrome.storage.local.remove(RADAR_DATA_KEY)}
        listSites={async () => {
          const p = await chrome.permissions.getAll();
          return (p.origins ?? []).filter((o) => o !== '<all_urls>');
        }}
        removeSite={async (o) => {
          await chrome.permissions.remove({ origins: [o] });
        }}
      />
    );
  else
    body = (
      <TaskScreen
        controller={controller}
        surface={surface}
        needsAccess={needsAccess}
        totalLeaks={leaks}
        radar={radar}
        details={details}
        menuOpen={moreOpen}
        onMenu={() => setMoreOpen(!moreOpen)}
        onSeeLog={() => {
          controller.close();
          setTab('audit');
        }}
        {...(context ? { context } : {})}
        {...(form?.needs ? { formNeeds: copy.panel.needsList(form.needs) } : {})}
        {...(footer ? { footer } : {})}
        status={homeStatus}
        onToggleDetails={() => {
          setDetails(!details);
          saveUi({ details: !details });
        }}
        onAllowSite={async () => {
          if (!needsAccess) return;
          const ok = await requestSiteAccess(needsAccess);
          if (ok) setNeedsAccess(null);
        }}
        onStartError={() => setNeedsAccess(targetTab?.origin ?? null)}
        onOpenLink={(href) => void chrome.tabs.create({ url: href })}
        onTasks={(s) => {
          if (s.tasks?.length) setTasks(mergeTasks(tasks, s.tasks));
        }}
        onChain={() => {
          const c = controller.startChain();
          setChainTitle(c?.title ?? null);
          controller.close();
        }}
        chainTitle={chainTitle}
        document={droppedDoc}
        onDropFile={async (file) => {
          const d = await readPdfFile(file);
          controller.setDocument(d);
          setDroppedDoc({ name: d.name });
        }}
        onClearDocument={() => {
          controller.setDocument(null);
          setDroppedDoc(null);
        }}
      />
    );

  const onTask = Boolean(vault) && tab === 'task';
  return (
    <div class="shell" data-testid="panel">
      {!onTask ? (
        <>
          <Header right={vault ? TAB_LABEL[tab] : undefined} menuOpen={Boolean(vault)} {...(vault ? { onMenu: () => (setTab('task'), setMoreOpen(true)) } : {})} />
          {status.tone !== 'ok' ? <StatusLine status={status} progress={progress} /> : null}
        </>
      ) : null}
      {vault && (moreOpen || !onTask) ? (
        <nav class="menu mono" aria-label="Sections">
          {TABS.map((t) => (
            <button
              type="button"
              aria-current={tab === t ? 'page' : undefined}
              key={t}
              onClick={() => {
                setTab(t);
                setMoreOpen(false);
              }}
              data-testid={`tab-${t}`}
            >
              {TAB_LABEL[t]}
            </button>
          ))}
        </nav>
      ) : null}
      <ErrorBoundary onReset={() => controller.close()}>{body}</ErrorBoundary>
    </div>
  );
}
