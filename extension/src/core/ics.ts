// Calendar export (F22): RFC 5545 iCalendar. Deadlines are all-day events (VALUE=DATE), which
// are "floating": they land on the same calendar day in any timezone. Optional times are
// floating local times (no TZID), i.e. the user's local timezone when imported.
// Built locally; the file is downloaded by the user, never uploaded.

export interface CalEvent {
  uid: string;
  title: string;
  /** yyyy-mm-dd */
  date: string;
  /** Optional local time hh:mm (24h). */
  time?: string;
  description?: string;
  /** Minutes before the event for a reminder. */
  alarmMinutes?: number;
}

const CRLF = '\r\n';

export function escapeText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

/** Fold lines longer than 75 octets (RFC 5545 3.1), never splitting a UTF-8 sequence. */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let cur = '';
  let curLen = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    const limit = parts.length === 0 ? 75 : 74; // continuation lines start with a space
    if (curLen + n > limit) {
      parts.push(cur);
      cur = '';
      curLen = 0;
    }
    cur += ch;
    curLen += n;
  }
  parts.push(cur);
  return parts.join(`${CRLF} `);
}

function ymd(date: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`bad date ${date}`);
  return date.replace(/-/g, '');
}

/** Next calendar day, computed in UTC so local timezone never shifts it. */
export function nextDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

function stamp(now: Date): string {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

export function buildIcs(events: CalEvent[], opts: { now?: Date; calName?: string } = {}): string {
  const now = opts.now ?? new Date();
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Twain//Deadlines//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  if (opts.calName) lines.push(`X-WR-CALNAME:${escapeText(opts.calName)}`);
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}@twain.local`, `DTSTAMP:${stamp(now)}`);
    if (e.time && /^\d{2}:\d{2}$/.test(e.time)) {
      const t = e.time.replace(':', '');
      lines.push(`DTSTART:${ymd(e.date)}T${t}00`, `DURATION:PT1H`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${ymd(e.date)}`, `DTEND;VALUE=DATE:${ymd(nextDay(e.date))}`, 'TRANSP:TRANSPARENT');
    }
    lines.push(`SUMMARY:${escapeText(e.title)}`);
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    if (e.alarmMinutes) {
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escapeText(e.title)}`, `TRIGGER:-PT${Math.round(e.alarmMinutes)}M`, 'END:VALARM');
    }
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join(CRLF) + CRLF;
}

// ---------- minimal parser (tests + preview round-trip)

export interface ParsedEvent {
  uid: string;
  summary: string;
  dtstart: string;
  dtend?: string;
  allDay: boolean;
  description?: string;
}

function unescapeText(s: string): string {
  return s.replace(/\\n/gi, '\n').replace(/\\([\\;,])/g, '$1');
}

export function parseIcs(text: string): { events: ParsedEvent[]; valid: boolean } {
  const unfolded = text.replace(/\r\n[ \t]/g, '').split(/\r\n/).filter((l) => l.length);
  const valid = unfolded[0] === 'BEGIN:VCALENDAR' && unfolded.at(-1) === 'END:VCALENDAR' && unfolded.includes('VERSION:2.0') && unfolded.some((l) => l.startsWith('PRODID:'));
  const events: ParsedEvent[] = [];
  let cur: Partial<ParsedEvent> | null = null;
  let inAlarm = false;
  for (const line of unfolded) {
    if (line === 'BEGIN:VEVENT') cur = {};
    else if (line === 'BEGIN:VALARM') inAlarm = true;
    else if (line === 'END:VALARM') inAlarm = false;
    else if (line === 'END:VEVENT' && cur) {
      events.push(cur as ParsedEvent);
      cur = null;
    } else if (cur && !inAlarm) {
      const i = line.indexOf(':');
      const [name, ...params] = line.slice(0, i).split(';');
      const value = line.slice(i + 1);
      if (name === 'UID') cur.uid = value;
      if (name === 'SUMMARY') cur.summary = unescapeText(value);
      if (name === 'DESCRIPTION') cur.description = unescapeText(value);
      if (name === 'DTSTART') {
        cur.dtstart = value;
        cur.allDay = params.includes('VALUE=DATE');
      }
      if (name === 'DTEND') cur.dtend = value;
    }
  }
  return { events, valid };
}
