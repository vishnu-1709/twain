import { useState } from 'preact/hooks';
import { tasksToEvents } from '../../core/calendar';
import { buildIcs } from '../../core/ics';
import { toMarkdownChecklist, type TaskItem } from '../../core/tasks';
import { copy } from '../../shared/copy';

/** Local download via a Blob URL. Nothing is uploaded. */
export function downloadText(name: string, text: string, type: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function TasksScreen({ tasks, onChange }: { tasks: TaskItem[]; onChange: (t: TaskItem[]) => void }) {
  const [preview, setPreview] = useState(false);
  const cal = tasksToEvents(tasks);
  const toggle = (id: string) => onChange(tasks.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
  const remove = (id: string) => onChange(tasks.filter((t) => t.id !== id));

  return (
    <main class="screen" data-testid="tasks">
      <h2>{copy.tasks.title}</h2>
      {tasks.length === 0 ? <p class="muted">{copy.tasks.empty}</p> : null}
      {tasks.length ? (
        <ul class="card" style={{ listStyle: 'none', margin: 0 }}>
          {tasks.map((t) => (
            <li key={t.id} class="btn-row" style={{ justifyContent: 'space-between' }}>
              <label style={{ display: 'flex', gap: '8px', alignItems: 'baseline' }}>
                <input type="checkbox" checked={t.done} onChange={() => toggle(t.id)} aria-label={`${copy.tasks.markDone}: ${t.title}`} />
                <span style={{ textDecoration: t.done ? 'line-through' : 'none' }}>
                  {t.title}
                  {t.due ? <span class="muted mono"> · {t.dueISO ?? t.due}</span> : null}
                  {t.sourceTitle ? <div class="muted">{t.sourceTitle}</div> : null}
                </span>
              </label>
              <button class="btn small link" onClick={() => remove(t.id)} aria-label={`Remove ${t.title}`}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {tasks.length ? (
        <div class="btn-row">
          <button class="btn primary" onClick={() => setPreview(!preview)} disabled={!cal.events.length} data-testid="calendar">
            {copy.tasks.addCalendar}
          </button>
          <button class="btn" onClick={() => downloadText('twain-tasks.md', toMarkdownChecklist(tasks), 'text/markdown')}>
            {copy.tasks.exportMd}
          </button>
        </div>
      ) : null}
      {tasks.length && !cal.events.length ? <p class="muted">{copy.tasks.noDeadlines}</p> : null}
      {preview && cal.events.length ? (
        <section class="card paper" data-testid="ics-preview">
          <h3>{copy.tasks.calendarPreview}</h3>
          <table class="review">
            <thead>
              <tr>
                <th>Date</th>
                <th>Event</th>
              </tr>
            </thead>
            <tbody>
              {cal.events.map((e) => (
                <tr key={e.uid}>
                  <td class="value">{e.date}</td>
                  <td>
                    {e.title}
                    <div class="muted">All day. Reminder 1 day before.</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {cal.skipped.length ? <p class="muted">Not added: {cal.skipped.map((s) => `${s.title} (${s.reason === 'done' ? 'done' : 'no date'})`).join('; ')}</p> : null}
          <div class="btn-row">
            <button class="btn primary" onClick={() => downloadText('twain-deadlines.ics', buildIcs(cal.events, { calName: 'Twain deadlines' }), 'text/calendar')} data-testid="download-ics">
              {copy.tasks.downloadIcs}
            </button>
          </div>
        </section>
      ) : null}
    </main>
  );
}
