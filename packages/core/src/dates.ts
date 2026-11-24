// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 The Twain authors
// Date parsing for fills (date inputs need yyyy-mm-dd) and calendar export.
// Numeric dates are read day-first (Indian convention): 06/01/2027 = 6 January 2027.

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

export interface YMD {
  y: number;
  m: number;
  d: number;
}

function valid({ y, m, d }: YMD): boolean {
  if (m < 1 || m > 12 || d < 1 || y < 1900 || y > 2200) return false;
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return d <= days;
}

export function parseDate(text: string): YMD | null {
  const s = text.trim().toLowerCase().replace(/,/g, ' ').replace(/\s+/g, ' ');
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return check({ y: +m[1]!, m: +m[2]!, d: +m[3]! });
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s);
  if (m) return check({ y: +m[3]!, m: +m[2]!, d: +m[1]! });
  m = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]+)\.? (\d{4})$/.exec(s);
  if (m) {
    const mon = MONTHS[m[2]!.slice(0, m[2]!.startsWith('sept') ? 4 : 3)];
    return mon ? check({ y: +m[3]!, m: mon, d: +m[1]! }) : null;
  }
  m = /^([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)? (\d{4})$/.exec(s);
  if (m) {
    const mon = MONTHS[m[1]!.slice(0, 3)];
    return mon ? check({ y: +m[3]!, m: mon, d: +m[2]! }) : null;
  }
  return null;
}

function check(x: YMD): YMD | null {
  return valid(x) ? x : null;
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function toISODate(x: YMD): string {
  return `${pad(x.y, 4)}-${pad(x.m)}-${pad(x.d)}`;
}

/** Value for an <input type=date>; null if the text is not a date. */
export function toDateInputValue(text: string): string | null {
  const d = parseDate(text);
  return d ? toISODate(d) : null;
}
