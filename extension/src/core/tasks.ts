// Tasks list (F23): parsed from drafted task lines, de-duplicated, exported as a checklist.
import { parseDate, toISODate } from '@twain/core';

export interface TaskItem {
  id: string;
  title: string;
  due?: string;
  dueISO?: string;
  done: boolean;
  origin: string;
  sourceTitle: string;
  createdAt: number;
}

const LINE = /^\s*(?:[-*•]|\d+[.)])?\s*(?:\[[ xX]?\]\s*)?(.+?)\s*(?:\((?:due|by)[:\s]+([^)]+)\))?\s*$/;

function key(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function taskId(title: string, due?: string): string {
  let h = 5381;
  const s = `${key(title)}|${due ?? ''}`;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return `t${h.toString(36)}`;
}

export function parseTaskLines(text: string, meta: { origin: string; title: string }, now = Date.now()): TaskItem[] {
  const out: TaskItem[] = [];
  for (const line of text.split('\n')) {
    if (!line.trim() || /^no tasks/i.test(line.trim())) continue;
    const m = LINE.exec(line);
    if (!m) continue;
    const title = m[1]!.replace(/[.;]+$/, '').trim();
    if (title.length < 3) continue;
    const due = m[2]?.trim();
    const d = due ? parseDate(due) : null;
    out.push({
      id: taskId(title, due),
      title,
      ...(due ? { due } : {}),
      ...(d ? { dueISO: toISODate(d) } : {}),
      done: false,
      origin: meta.origin,
      sourceTitle: meta.title,
      createdAt: now,
    });
  }
  return mergeTasks([], out);
}

/** Add new tasks to a list; duplicates (same title, same due date) are dropped. */
export function mergeTasks(existing: TaskItem[], incoming: TaskItem[]): TaskItem[] {
  const seen = new Set(existing.map((t) => `${key(t.title)}|${t.dueISO ?? t.due ?? ''}`));
  const out = [...existing];
  for (const t of incoming) {
    const k = `${key(t.title)}|${t.dueISO ?? t.due ?? ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(t);
  }
  return out;
}

export function toMarkdownChecklist(tasks: TaskItem[]): string {
  return tasks.map((t) => `- [${t.done ? 'x' : ' '}] ${t.title}${t.due ? ` (due: ${t.dueISO ?? t.due})` : ''}`).join('\n') + '\n';
}
