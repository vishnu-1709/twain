// Hidden-instruction radar: local counts of hidden AI instructions found on pages the user
// visits, per site and per ISO week. Pure aggregation; storage lives in chrome.storage.local.
// Nothing here talks to a model or the network.

export interface RadarFinding {
  kind: string;
  snippet: string;
}

export interface RadarSite {
  /** Distinct hidden instructions seen on this site this week. */
  count: number;
  snippets: { kind: string; snippet: string; at: number }[];
  lastSeen: number;
  /** Distinct finding keys this week (dedupes reloads). */
  keys?: string[];
}

export interface RadarState {
  version: 1;
  weeks: Record<string, Record<string, RadarSite>>;
}

export const MAX_SNIPPETS_PER_SITE = 5;
export const KEEP_WEEKS = 8;

export function emptyRadar(): RadarState {
  return { version: 1, weeks: {} };
}

/** ISO-8601 week key, e.g. "2026-W48" (weeks start on Monday, in UTC). */
export function isoWeekKey(ms: number): string {
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7; // Mon=0
  const thursday = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3));
  const firstThursday = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
  const week = 1 + Math.round(((thursday.getTime() - firstThursday.getTime()) / 86_400_000 - 3 + ((firstThursday.getUTCDay() + 6) % 7)) / 7);
  return `${thursday.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

function clean(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** Record one page scan. Reloading the same page does not inflate the count. */
export function recordRadar(state: RadarState, report: { origin: string; findings: RadarFinding[]; at: number }): RadarState {
  if (!report.findings.length || !/^https?:\/\//.test(report.origin)) return state;
  const week = isoWeekKey(report.at);
  const next: RadarState = { version: 1, weeks: { ...state.weeks, [week]: { ...(state.weeks[week] ?? {}) } } };
  const site: RadarSite = structuredClone(next.weeks[week]![report.origin] ?? { count: 0, snippets: [], lastSeen: 0 });
  const seen = new Set(site.snippets.map((s) => `${s.kind}|${s.snippet}`));
  const keys = new Set<string>(site.keys ?? []);
  for (const f of report.findings) {
    // Dedupe on the full snippet; only the stored copy is shortened.
    const key = `${f.kind}|${f.snippet.replace(/\s+/g, ' ').trim()}`;
    if (keys.has(key)) continue;
    keys.add(key);
    site.count++;
    if (!seen.has(`${f.kind}|${clean(f.snippet)}`) && site.snippets.length < MAX_SNIPPETS_PER_SITE) site.snippets.push({ kind: f.kind, snippet: clean(f.snippet), at: report.at });
  }
  site.lastSeen = report.at;
  site.keys = [...keys].slice(-200);
  next.weeks[week]![report.origin] = site;
  // Keep the last few weeks only.
  const weeks = Object.keys(next.weeks).sort();
  for (const w of weeks.slice(0, Math.max(0, weeks.length - KEEP_WEEKS))) delete next.weeks[w];
  return next;
}

export interface RadarSummary {
  week: string;
  total: number;
  sites: { origin: string; count: number; snippets: { kind: string; snippet: string }[] }[];
}

export function radarSummary(state: RadarState | null | undefined, now: number): RadarSummary {
  const week = isoWeekKey(now);
  const sites = Object.entries(state?.weeks[week] ?? {})
    .map(([origin, s]) => ({ origin, count: s.count, snippets: s.snippets.map(({ kind, snippet }) => ({ kind, snippet })) }))
    .sort((a, b) => b.count - a.count || a.origin.localeCompare(b.origin));
  return { week, total: sites.reduce((n, s) => n + s.count, 0), sites };
}

/** chrome.storage.local keys (local only, never synced). */
export const RADAR_ENABLED_KEY = 'radar:enabled';
export const RADAR_DATA_KEY = 'radar:data';
