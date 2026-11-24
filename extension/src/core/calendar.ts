// Tasks -> calendar events, with a preview of exactly what the .ics adds.
import type { CalEvent } from './ics';
import type { TaskItem } from './tasks';

export interface CalendarPreview {
  events: CalEvent[];
  skipped: { title: string; reason: 'no_date' | 'done' }[];
}

export function tasksToEvents(tasks: TaskItem[]): CalendarPreview {
  const events: CalEvent[] = [];
  const skipped: CalendarPreview['skipped'] = [];
  for (const t of tasks) {
    if (t.done) {
      skipped.push({ title: t.title, reason: 'done' });
      continue;
    }
    if (!t.dueISO) {
      skipped.push({ title: t.title, reason: 'no_date' });
      continue;
    }
    events.push({
      uid: t.id,
      title: t.title,
      date: t.dueISO,
      description: t.sourceTitle ? `From: ${t.sourceTitle}` : 'Added by Twain',
      alarmMinutes: 24 * 60,
    });
  }
  return { events, skipped };
}
