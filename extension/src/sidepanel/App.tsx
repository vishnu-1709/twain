import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import { createBackend } from '../ai/backend';
import type { Availability } from '../ai/models';
import { AuditLog, type AuditTask } from '../core/audit';
import { mergeTasks, type TaskItem } from '../core/tasks';
import { TasksScreen } from './screens/TasksScreen';
import { initFirebase, type FirebaseStatus } from '../firebase/init';
import { copy } from '../shared/copy';
import { PanelEventSchema } from '../shared/messages';
import { chromeStore, Vault, type KeyValueStore } from '../vault/vault';
import { AutoLock, DEFAULT_AUTO_LOCK_MINUTES } from '../vault/autoLock';
import { chromeBridge, compareBridge, isPdfUrl, requestSiteAccess, resolveTargetTab, type TargetTab } from './bridge';
import { TaskController, type PageBridge } from './controller';
import { readPdfFile } from './pdf';
import { TaskScreen, type SurfaceHint } from './screens/TaskScreen';
import { SetupScreen, UnlockScreen, VaultScreen } from './screens/VaultScreens';
import { CompareScreen } from './screens/CompareScreen';
import { runComparison } from './compare';

type Tab = 'task' | 'tasks' | 'vault' | 'compare';

function statusLine(fb: FirebaseStatus | null, av: Availability | null): { text: string; warn: boolean } {
  if (!fb || !av) return { text: copy.common.loading, warn: false };
  if (fb.state === 'mock') {
    if (!av.cloud) return { text: copy.status.offline, warn: true };
    if (av.onDevice !== 'available') return { text: copy.status.noNano, warn: true };
    return { text: copy.status.mock, warn: false };
  }
  if (fb.state === 'not-configured') return { text: copy.status.notConfigured, warn: true };
  if (fb.state === 'error') return { text: copy.status.firebaseError(fb.message), warn: true };
  return { text: copy.status.ready, warn: false };
}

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

export function App() {
  const store: KeyValueStore = useMemo(() => chromeStore(), []);
  const backend = useMemo(() => createBackend(), []);
  const audit = useMemo(() => new AuditLog(42), []);
  const [fb, setFb] = useState<FirebaseStatus | null>(null);
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [vaultExists, setVaultExists] = useState<boolean | null>(null);
  const [vault, setVault] = useState<Vault | null>(null);
  const [tab, setTab] = useState<Tab>('task');
  const [surface, setSurface] = useState<SurfaceHint>('none');
  const [needsAccess, setNeedsAccess] = useState<string | null>(null);
  const [targetTab, setTargetTab] = useState<TargetTab | null>(null);
  const [autoLock] = useState(DEFAULT_AUTO_LOCK_MINUTES);
  const idle = useMemo(() => new AutoLock(DEFAULT_AUTO_LOCK_MINUTES), []);
  const [leaks, setLeaks] = useState(0);
  const [droppedDoc, setDroppedDoc] = useState<{ name: string } | null>(null);
  const [chainTitle, setChainTitle] = useState<string | null>(null);

  const controller = useMemo(
    () =>
      new TaskController({
        backend,
        availability: () => backend.availability(),
        bridge: lazyBridge(setTargetTab),
        vault: () => vaultRef.current,
        audit,
        online: () => navigator.onLine,
      }),
    [backend, audit],
  );

  // Keep a ref-like holder so the controller always sees the current vault.
  const vaultRef = useMemo(() => ({ current: null as Vault | null }), []);
  vaultRef.current = vault;

  const [tasks, setTasksState] = useState<TaskItem[]>([]);

  // Tasks and the audit log are stored encrypted with the vault key.
  useEffect(() => {
    if (!vault) return;
    void (async () => {
      const savedTasks = await vault.openBlob<TaskItem[]>('tasks').catch(() => null);
      if (savedTasks) setTasksState(savedTasks);
      const savedAudit = await vault.openBlob<AuditTask[]>('audit').catch(() => null);
      if (savedAudit) audit.restore(savedAudit);
      setLeaks(audit.totalLeaks());
    })();
  }, [vault]);

  const setTasks = (next: TaskItem[]) => {
    setTasksState(next);
    void vaultRef.current?.sealBlob('tasks', next).catch(() => undefined);
  };

  useEffect(
    () =>
      controller.subscribe((s) => {
        setLeaks(audit.totalLeaks());
        if (!s || ['filled', 'done', 'error', 'cancelled'].includes(s.phase)) {
          void vaultRef.current?.sealBlob('audit', audit.all().slice(-200)).catch(() => undefined);
        }
      }),
    [controller, audit],
  );

  const refreshSurface = useCallback(async () => {
    const t = await resolveTargetTab().catch(() => null);
    setTargetTab(t);
    if (!t) return setSurface('none');
    if (isPdfUrl(t.url)) return setSurface('pdf');
    if (t.origin === 'https://mail.google.com' || /\/demo\/inbox\//.test(t.url)) return setSurface('email');
    try {
      const r = (await chrome.tabs.sendMessage(t.id, { type: 'twain/ping' })) as { surface?: string } | undefined;
      setSurface(r?.surface === 'form' ? 'form' : r?.surface === 'gmail' || r?.surface === 'demo-inbox' ? 'email' : 'page');
    } catch {
      setSurface('page');
    }
  }, []);

  useEffect(() => {
    void initFirebase().then(setFb);
    void backend.availability().then(setAvailability);
    void Vault.exists(store).then(setVaultExists);
    void refreshSurface();
    backend.warmUp?.(() => undefined).catch(() => undefined);
    const onNet = () => void backend.availability().then(setAvailability);
    window.addEventListener('online', onNet);
    window.addEventListener('offline', onNet);
    const onMsg = (msg: unknown) => {
      const ev = PanelEventSchema.safeParse(msg);
      if (!ev.success) return;
      if (ev.data.type === 'panel/lock') {
        vaultRef.current?.lock();
        setVault(null);
        controller.close();
      }
      if (ev.data.type === 'panel/tabChanged') void refreshSurface();
    };
    chrome.runtime.onMessage.addListener(onMsg);
    let last = 0;
    // Panel-side fallback: lock even if the service worker was stopped.
    const idleCheck = window.setInterval(() => {
      if (vaultRef.current && idle.shouldLock()) {
        vaultRef.current.lock();
        setVault(null);
        controller.close();
      }
    }, 30_000);
    const activity = () => {
      idle.touch();
      if (Date.now() - last < 30_000) return;
      last = Date.now();
      chrome.runtime.sendMessage({ type: 'bg/activity' }).catch(() => undefined);
    };
    window.addEventListener('pointerdown', activity);
    window.addEventListener('keydown', activity);
    return () => {
      window.clearInterval(idleCheck);
      window.removeEventListener('online', onNet);
      window.removeEventListener('offline', onNet);
      chrome.runtime.onMessage.removeListener(onMsg);
      window.removeEventListener('pointerdown', activity);
      window.removeEventListener('keydown', activity);
    };
  }, []);

  const lock = () => {
    vault?.lock();
    setVault(null);
    controller.close();
  };

  const line = statusLine(fb, availability);
  let body;
  if (vaultExists === null) body = <main class="screen">{copy.common.loading}</main>;
  else if (!vaultExists && !vault)
    body = (
      <SetupScreen
        store={store}
        onReady={(v) => {
          setVault(v);
          setVaultExists(true);
          setTab('vault');
        }}
      />
    );
  else if (!vault) body = <UnlockScreen store={store} onUnlock={setVault} />;
  else if (tab === 'vault') body = <VaultScreen vault={vault} onLock={lock} autoLockMinutes={autoLock} />;
  else if (tab === 'tasks') body = <TasksScreen tasks={tasks} onChange={setTasks} />;
  else if (tab === 'compare')
    body = (
      <CompareScreen
        run={async () => {
          const t = await resolveTargetTab();
          setTargetTab(t);
          if (!t) throw new Error(copy.home.noPage);
          return runComparison(compareBridge(t));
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

  return (
    <div class="shell" data-testid="panel">
      <header class="top">
        <span class="brand">{copy.app.name}</span>
        <span class="muted">{targetTab ? new URL(targetTab.url).host : copy.surfaces.none}</span>
      </header>
      <div class={`status-line${line.warn ? ' warn' : ''}`} data-testid="status" role="status">
        {line.text}
      </div>
      <div>
        {vault ? (
          <nav class="tabs" role="tablist">
            {(['task', 'tasks', 'vault', 'compare'] as Tab[]).map((t) => (
              <button role="tab" aria-selected={tab === t} key={t} onClick={() => setTab(t)} data-testid={`tab-${t}`}>
                {copy.nav[t === 'task' ? 'home' : t]}
              </button>
            ))}
          </nav>
        ) : null}
        {body}
      </div>
    </div>
  );
}
