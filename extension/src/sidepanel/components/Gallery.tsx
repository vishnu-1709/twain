// States gallery: every panel state rendered with mock data (demo persona only).
// For design review and screenshots. Not shipped in the production build.
import type { ComponentChildren } from 'preact';
import { copy } from '../../shared/copy';
import type { TaskController, TaskState } from '../controller';
import { MOCK_AUDIT, MOCK_COMPARISON, MOCK_RADAR, MOCK_TASKS, STATES } from '../mockStates';
import { AuditScreen } from '../screens/AuditScreen';
import { CompareScreen } from '../screens/CompareScreen';
import { TaskScreen } from '../screens/TaskScreen';
import { TasksScreen } from '../screens/TasksScreen';
import { StatusLine, type Status } from './StatusLine';

/** Read-only stand-in for the controller, holding one fixed state. */
export function staticController(state: TaskState | null): TaskController {
  return {
    state,
    subscribe: () => () => undefined,
    approve: () => undefined,
    skip: () => undefined,
    unskip: () => undefined,
    fill: async () => [],
    insertReply: async () => true,
    approveReplyHeld: () => undefined,
    markReviewed: () => undefined,
    close: () => undefined,
    start: async () => state!,
  } as unknown as TaskController;
}

const STATUSES: Status[] = [
  { text: copy.status.mock, tone: 'ok', key: 'mock' },
  { text: copy.status.ready, tone: 'ok', key: 'ready' },
  { text: copy.status.offline, tone: 'warn', key: 'offline' },
  { text: copy.status.noNano, tone: 'warn', key: 'no-nano' },
  { text: copy.status.downloading(40), tone: 'info', key: 'downloading' },
  { text: copy.status.notConfigured, tone: 'warn', key: 'not-configured' },
];

function Frame({ name, children }: { name: string; children: ComponentChildren }) {
  return (
    <section class="gallery-frame" data-state={name} aria-label={`State: ${name}`}>
      <div class="kicker" style={{ padding: '8px 16px' }}>
        {name}
      </div>
      {children}
    </section>
  );
}

const noop = () => undefined;

export function Gallery() {
  return (
    <div class="gallery">
      <Frame name="status-lines">
        {STATUSES.map((s) => (
          <StatusLine key={s.key} status={s} progress={s.key === 'downloading' ? 0.4 : null} />
        ))}
      </Frame>
      <Frame name="home-empty">
        <TaskScreen controller={staticController(null)} surface="form" needsAccess={null} onAllowSite={noop} onStartError={noop} totalLeaks={0} context={copy.panel.contextFields('KYC form', 18)} formNeeds={copy.panel.needsList('a name, a PAN and an email')} footer={copy.panel.footer(copy.panel.redactionRules, copy.panel.cloudGeminiName)} />
      </Frame>
      <Frame name="home-radar">
        <TaskScreen controller={staticController(null)} surface="page" needsAccess={null} onAllowSite={noop} onStartError={noop} totalLeaks={0} radar={MOCK_RADAR} />
      </Frame>
      <Frame name="home-needs-access">
        <TaskScreen controller={staticController(null)} surface="page" needsAccess="https://forms.example.org" onAllowSite={noop} onStartError={noop} totalLeaks={0} />
      </Frame>
      <Frame name="home-no-page">
        <TaskScreen controller={staticController(null)} surface="none" needsAccess={null} onAllowSite={noop} onStartError={noop} totalLeaks={0} />
      </Frame>
      {Object.entries(STATES).map(([name, st]) => (
        <Frame name={name} key={name}>
          <TaskScreen controller={staticController(st)} surface="form" needsAccess={null} onAllowSite={noop} onStartError={noop} totalLeaks={0} onChain={noop} onOpenLink={noop} onSeeLog={noop} onToggleDetails={noop} />
        </Frame>
      ))}
      <Frame name="tasks">
        <TasksScreen tasks={MOCK_TASKS} onChange={noop} />
      </Frame>
      <Frame name="tasks-empty">
        <TasksScreen tasks={[]} onChange={noop} />
      </Frame>
      <Frame name="audit">
        <AuditScreen tasks={MOCK_AUDIT} />
      </Frame>
      <Frame name="audit-empty">
        <AuditScreen tasks={[]} />
      </Frame>
      <Frame name="compare">
        <CompareScreen run={async () => MOCK_COMPARISON} />
      </Frame>
    </div>
  );
}
