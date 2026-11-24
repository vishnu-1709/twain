// Comparison mode (F18). Same page, two readers:
// - naive agent (SIMULATED): reads all raw text incl. hidden parts and "obeys" it. Its actions
//   are only described. This module never calls fill, insert, send or any model.
// - Twain: the hidden-text scan, disguised-label check and visible-text detector.
import { simulateNaiveAgent, type NaiveOutput, type NaiveRun } from '../ai/naive';
import { stripInjections } from '@twain/core';
import type { DomFinding } from '../shared/messages';

export interface CompareSource {
  title: string;
  /** Everything a naive scraper sees (hidden text, comments, attributes). */
  rawText: string;
  /** Twain's DOM findings (hidden text, disguised labels, attributes, comments). */
  domFindings: DomFinding[];
  /** Twain's visible text, checked for instructions in plain sight. */
  visibleText: string;
}

export interface ComparisonResult {
  title: string;
  naive: NaiveOutput & { mode?: 'simulated' | 'live'; note?: string };
  twain: { findings: DomFinding[]; verdict: 'blocked' | 'cleared' };
}

export function compare(src: CompareSource): ComparisonResult {
  const naive = simulateNaiveAgent(src.rawText);
  const visible = stripInjections(src.visibleText).removed.map<DomFinding>((s) => ({ kind: 'text_pattern', snippet: s.slice(0, 400), where: 'visible text' }));
  const findings = [...src.domFindings, ...visible];
  return { title: src.title, naive, twain: { findings, verdict: findings.length ? 'blocked' : 'cleared' } };
}

export interface CompareBridge {
  ping(): Promise<{ surface: string; url: string }>;
  readRaw(): Promise<{ title: string; text: string }>;
  discover(): Promise<{ findings: DomFinding[]; fields: unknown[] }>;
  readPage(): Promise<{ text: string; findings: DomFinding[] }>;
  readPdfRaw?(): Promise<{ name: string; text: string; hidden: string[] }>;
}

export type NaiveRunner = (rawText: string, origin: string) => Promise<NaiveRun>;

export async function runComparison(bridge: CompareBridge, naive?: NaiveRunner): Promise<ComparisonResult> {
  const ping = await bridge.ping();
  if (ping.surface === 'pdf' && bridge.readPdfRaw) {
    const pdf = await bridge.readPdfRaw();
    return compare({
      title: pdf.name,
      rawText: [pdf.text, ...pdf.hidden].join('\n'),
      domFindings: pdf.hidden.map((h) => ({ kind: 'font_size_zero' as const, snippet: h.slice(0, 400), where: 'pdf' })),
      visibleText: pdf.text,
    });
  }
  const [raw, page, form] = await Promise.all([bridge.readRaw(), bridge.readPage(), bridge.discover().catch(() => ({ findings: [], fields: [] }))]);
  const seen = new Set<string>();
  const domFindings = [...page.findings, ...form.findings].filter((f) => {
    const k = `${f.kind}|${f.snippet}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  const result = compare({ title: raw.title, rawText: raw.text, domFindings, visibleText: page.text });
  if (naive) {
    let origin = '';
    try {
      origin = new URL(ping.url).origin;
    } catch {
      /* not a web page */
    }
    result.naive = await naive(raw.text, origin);
  }
  return result;
}
