import type { AuditTask } from '../../core/audit';
import { copy } from '../../shared/copy';
import { Badge, TaggedText } from '../components/ui';
import { downloadText } from './TasksScreen';

function time(t: number): string {
  return new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Audit log styled as a dossier page: what ran where, and exactly what reached the cloud. */
export function AuditScreen({ tasks }: { tasks: AuditTask[] }) {
  const sorted = [...tasks].sort((a, b) => b.id - a.id);
  return (
    <main class="screen" data-testid="audit">
      <div class="card-head">
        <h2>{copy.audit.title}</h2>
        {tasks.length ? (
          <button class="btn small" onClick={() => downloadText('twain-audit.json', JSON.stringify({ version: 1, tasks }, null, 2), 'application/json')}>
            {copy.settings.exportAudit}
          </button>
        ) : null}
      </div>
      {sorted.length === 0 ? <p class="muted">{copy.audit.empty}</p> : null}
      {sorted.map((t) => {
        const cloud = t.calls.filter((c) => c.cloudCapable);
        return (
          <article class="dossier" key={t.id} aria-label={copy.app.taskHeader(t.id)}>
            <div class="row">
              <strong>{copy.app.taskHeader(t.id)}</strong>
              <span>{time(t.startedAt)}</span>
            </div>
            <div class="row">
              <span>REQUEST</span>
              <span>
                <TaggedText text={t.request} />
              </span>
            </div>
            <div class="row">
              <span>TYPE</span>
              <span>
                {t.taskType} · {t.surface || '—'}
              </span>
            </div>
            <div class="row">
              <span>OUTCOME</span>
              <span>{t.outcome ?? 'open'}</span>
            </div>
            <div class="row">
              <span>MODEL CALLS</span>
              <span>
                {t.calls.length === 0 ? 'none' : null}
                {t.calls.map((c, i) => (
                  <div key={i}>
                    {c.job} · {c.mode} <Badge source={c.source} /> {c.ms} ms {c.ok ? '' : `· ${c.note ?? 'failed'}`}
                  </div>
                ))}
              </span>
            </div>
            <div class="row">
              <span>{copy.audit.cloudPayload.toUpperCase()}</span>
              <span>
                {cloud.length === 0 ? copy.audit.nothingCloud : null}
                {cloud.map((c, i) => (
                  <details key={i}>
                    <summary>{c.job}</summary>
                    <pre class="cloud-text">
                      <TaggedText text={c.payload} />
                    </pre>
                  </details>
                ))}
              </span>
            </div>
            {t.blocked.length ? (
              <div class="row">
                <span style={{ color: 'var(--red)' }}>BLOCKED</span>
                <span>{t.blocked.map((b) => `${copy.attacks.kinds[b.kind] ?? b.kind}`).join('; ')}</span>
              </div>
            ) : null}
            <div class="row">
              <span>LEAK CHECK</span>
              <span style={{ color: (t.leakCount ?? 0) === 0 ? 'var(--green)' : 'var(--red)' }}>{copy.audit.leakCheck(t.leakCount ?? 0)}</span>
            </div>
          </article>
        );
      })}
    </main>
  );
}
