import { describe, expect, it } from 'vitest';
import { parseDate, toDateInputValue, toISODate } from '../../src/core/dates';
import { mergeTasks, parseTaskLines, toMarkdownChecklist } from '../../src/core/tasks';

describe('dates', () => {
  it.each([
    ['06/01/2027', '2027-01-06'],
    ['6-1-2027', '2027-01-06'],
    ['2027-01-06', '2027-01-06'],
    ['6 January 2027', '2027-01-06'],
    ['21st Dec 2026', '2026-12-21'],
    ['Jan 6, 2027', '2027-01-06'],
    ['14/08/2003', '2003-08-14'],
  ])('%s -> %s', (text, iso) => expect(toDateInputValue(text)).toBe(iso));
  it('rejects impossible dates and junk', () => {
    expect(parseDate('31/02/2027')).toBeNull();
    expect(parseDate('soon')).toBeNull();
    expect(parseDate('6 Smarch 2027')).toBeNull();
    expect(toISODate({ y: 2027, m: 1, d: 6 })).toBe('2027-01-06');
  });
});

describe('tasks', () => {
  const meta = { origin: 'https://mail.google.com', title: 'Offer' };
  it('parses drafted task lines with due dates', () => {
    const t = parseTaskLines('- Sign the offer letter (due: 20 December 2026)\n- Bring ID\nNo tasks found.', meta, 1);
    expect(t.map((x) => [x.title, x.dueISO])).toEqual([
      ['Sign the offer letter', '2026-12-20'],
      ['Bring ID', undefined],
    ]);
  });
  it('dedupes by title and due date', () => {
    const a = parseTaskLines('- Sign the offer letter (due: 20/12/2026)', meta);
    const b = parseTaskLines('- sign the offer letter. (due: 20 December 2026)\n- Pay fee', meta);
    expect(mergeTasks(a, b).map((x) => x.title)).toEqual(['Sign the offer letter', 'Pay fee']);
  });
  it('exports a markdown checklist', () => {
    const t = parseTaskLines('- Sign (due: 20/12/2026)', meta);
    t[0]!.done = true;
    expect(toMarkdownChecklist(t)).toBe('- [x] Sign (due: 2026-12-20)\n');
  });
});
