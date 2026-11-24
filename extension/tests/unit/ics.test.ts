import { afterEach, describe, expect, it } from 'vitest';
import { tasksToEvents } from '../../src/core/calendar';
import { buildIcs, escapeText, foldLine, nextDay, parseIcs, type CalEvent } from '../../src/core/ics';
import { mergeTasks, parseTaskLines } from '../../src/core/tasks';
import { AuditLog } from '../../src/core/audit';

const NOW = new Date(Date.UTC(2026, 10, 24, 10, 30, 0));
const EVENTS: CalEvent[] = [
  { uid: 't1', title: 'Sign and return the offer letter', date: '2026-12-20', description: 'From: offer-letter.pdf', alarmMinutes: 1440 },
  { uid: 't2', title: 'Project review, Room 204; bring slides', date: '2026-12-04', time: '10:00' },
  { uid: 't3', title: 'Pay rent', date: '2026-12-31' },
];

describe('ics generation', () => {
  it('is valid and parses back to the same events', () => {
    const ics = buildIcs(EVENTS, { now: NOW, calName: 'Twain deadlines' });
    const { events, valid } = parseIcs(ics);
    expect(valid).toBe(true);
    expect(events.map((e) => [e.uid, e.summary, e.dtstart, e.allDay])).toEqual([
      ['t1@twain.local', 'Sign and return the offer letter', '20261220', true],
      ['t2@twain.local', 'Project review, Room 204; bring slides', '20261204T100000', false],
      ['t3@twain.local', 'Pay rent', '20261231', true],
    ]);
    expect(events[0]!.dtend).toBe('20261221');
    expect(events[2]!.dtend).toBe('20270101');
    expect(events[0]!.description).toBe('From: offer-letter.pdf');
  });
  it('uses CRLF, required properties and UTC DTSTAMP', () => {
    const ics = buildIcs(EVENTS, { now: NOW });
    expect(ics.endsWith('\r\n')).toBe(true);
    expect(ics.split('\r\n').filter(Boolean).every((l) => !l.includes('\n'))).toBe(true);
    expect(ics).toContain('PRODID:-//Twain//Deadlines//EN');
    expect(ics).toContain('DTSTAMP:20261124T103000Z');
    expect(ics).toContain('TRIGGER:-PT1440M');
    expect((ics.match(/BEGIN:VEVENT/g) ?? []).length).toBe(3);
  });
  it('escapes text and folds long lines at 75 octets', () => {
    expect(escapeText('a,b;c\\d\ne')).toBe('a\\,b\\;c\\\\d\\ne');
    const long = `SUMMARY:${'₹'.repeat(40)}${'x'.repeat(60)}`;
    const folded = foldLine(long);
    for (const line of folded.split('\r\n')) expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, '')).toBe(long);
  });
  it('timezone does not shift all-day dates', () => {
    const before = process.env.TZ;
    try {
      process.env.TZ = 'Asia/Kolkata';
      const a = buildIcs(EVENTS, { now: NOW });
      process.env.TZ = 'America/Los_Angeles';
      const b = buildIcs(EVENTS, { now: NOW });
      process.env.TZ = 'Pacific/Kiritimati';
      const c = buildIcs(EVENTS, { now: NOW });
      expect(a).toBe(b);
      expect(b).toBe(c);
    } finally {
      process.env.TZ = before;
    }
  });
  it('next day across month, year and leap boundaries', () => {
    expect(nextDay('2026-12-31')).toBe('2027-01-01');
    expect(nextDay('2028-02-28')).toBe('2028-02-29');
    expect(nextDay('2027-02-28')).toBe('2027-03-01');
  });
  it('rejects malformed dates', () => {
    expect(() => buildIcs([{ uid: 'x', title: 'x', date: '20/12/2026' }])).toThrow();
  });
});

describe('tasks -> calendar preview', () => {
  const meta = { origin: 'https://mail.google.com', title: 'Offer email' };
  afterEach(() => undefined);
  it('previews exactly the dated, open tasks', () => {
    const tasks = parseTaskLines('- Sign the offer letter (due: 20 December 2026)\n- Bring ID\n- Pay deposit (due: 28/11/2026)', meta);
    tasks[2]!.done = true;
    const p = tasksToEvents(tasks);
    expect(p.events.map((e) => [e.title, e.date])).toEqual([['Sign the offer letter', '2026-12-20']]);
    expect(p.skipped.map((s) => s.reason)).toEqual(['no_date', 'done']);
    expect(parseIcs(buildIcs(p.events)).events).toHaveLength(1);
  });
  it('dedupes tasks found twice (same email read again)', () => {
    const a = parseTaskLines('- Sign the offer letter (due: 20 December 2026)', meta);
    const b = parseTaskLines('- Sign the offer letter (due: 2026-12-20)\n- Complete the joining form (due: 30 December 2026)', meta);
    const merged = mergeTasks(a, b);
    expect(merged).toHaveLength(2);
    expect(mergeTasks(merged, b)).toHaveLength(2);
  });
});

describe('audit restore', () => {
  it('continues ids after restored tasks', () => {
    const a = new AuditLog(42);
    a.start({ request: 'x', taskType: 'qa', surface: 'page', at: 1 });
    const saved = a.all();
    const b = new AuditLog(42);
    b.restore(saved);
    expect(b.start({ request: 'y', taskType: 'qa', surface: 'page', at: 2 }).id).toBe(43);
  });
});
