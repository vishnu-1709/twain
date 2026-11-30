// Content-free form path: when filling forms, no page or document text ever reaches a
// cloud-capable call — with or without Nano, with or without a document chain.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { FakeBackend, type FakeOptions } from '../../src/ai/fakeModels';
import { AuditLog } from '../../src/core/audit';
import { TaskController, type PageBridge } from '../../src/sidepanel/controller';
import { extractPdfText, type PdfLibLike } from '../../src/sidepanel/pdfText';
import { MemoryStore, Vault } from '../../src/vault/vault';
import { jsdomBridge, loadHtml, loadSitePage, SITE_ROOT } from './dom';
import { PERSONA } from './helpers';

async function vault() {
  const { vault: v } = await Vault.create(new MemoryStore(), 'correct horse battery staple', { iterations: 1000 });
  await v.setMany(PERSONA as Record<string, string>);
  return v;
}

/** Fragments (4+ letter words in runs of 3) from a text, to search for in payloads. */
function fragments(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split('\n')) {
    const words = line.match(/[A-Za-z][A-Za-z']{3,}/g) ?? [];
    for (let i = 0; i + 3 <= words.length; i++) out.push(words.slice(i, i + 3).join(' '));
  }
  return [...new Set(out)];
}

function cloudPayloads(backend: FakeBackend): string[] {
  return backend.calls.filter((c) => c.mode !== 'ONLY_ON_DEVICE').map((c) => `${c.prompt}\n${JSON.stringify(c.input ?? '')}`);
}

describe.each<[string, FakeOptions]>([
  ['with Nano', {}],
  ['without Nano', { onDevice: 'unavailable' }],
])('form filling %s', (_name, fake) => {
  it('planner input is the request and typed fields only', async () => {
    const dom = loadSitePage('demo/forms/internship-joining.html');
    const backend = new FakeBackend(fake);
    const v = await vault();
    const ctl = new TaskController({ backend, availability: () => backend.availability(), bridge: jsdomBridge(dom), vault: () => v, audit: new AuditLog() });
    await ctl.start('Fill this form from my vault');
    const plan = backend.calls.find((c) => c.job === 'plan')!;
    const input = plan.input as { request: string; fields: Record<string, unknown>[]; tags: unknown[] };
    expect(input.request).toBe('Fill this form from my vault');
    expect(input.tags).toEqual([]);
    for (const f of input.fields) expect(Object.keys(f).sort()).toEqual(['id', 'required', 'type']);
    expect(plan.prompt).not.toMatch(/PASSWORD|OTP|CARD_NUMBER|CVV/);
    // No label text from the page in any cloud-capable call.
    const labels = [...dom.window.document.querySelectorAll('label')].map((l) => l.textContent!.trim().split('\n')[0]!.trim());
    for (const p of cloudPayloads(backend)) for (const l of labels.filter((x) => x.length > 12)) expect(p).not.toContain(l);
  });

  it('document chain: no document text reaches the cloud, values still filled locally', async () => {
    const data = new Uint8Array(readFileSync(new URL('demo/docs/offer-letter.pdf', SITE_ROOT)));
    const pdf = await extractPdfText(pdfjs as unknown as PdfLibLike, data);
    const v = await vault();
    let bridge: PageBridge = {
      ...jsdomBridge(loadHtml('<p></p>')),
      ping: async () => ({ surface: 'pdf', url: 'http://localhost:4173/demo/docs/offer-letter.pdf' }),
      readPdf: async () => ({ ...pdf, origin: 'http://localhost:4173', name: 'offer-letter.pdf' }),
    };
    const summaryBackend = new FakeBackend(fake);
    const proxy: PageBridge = {
      ping: () => bridge.ping(),
      discover: () => bridge.discover(),
      fill: (a, b) => bridge.fill(a, b),
      readPage: () => bridge.readPage(),
      readEmail: () => bridge.readEmail(),
      insertDraft: (t) => bridge.insertDraft(t),
      readPdf: () => bridge.readPdf!(),
    };
    // The summary step is not under test here; strict preview is covered in strict.test.ts.
    const ctl1 = new TaskController({ backend: summaryBackend, availability: () => summaryBackend.availability(), bridge: proxy, vault: () => v, audit: new AuditLog(), strictMode: () => 'off' });
    await ctl1.start('Summarise this document');
    ctl1.startChain();
    ctl1.close();

    // Fresh backend so only the form task's calls are inspected.
    const backend = new FakeBackend(fake);
    (ctl1 as unknown as { deps: { backend: FakeBackend } }).deps.backend = backend;
    const form = loadSitePage('demo/forms/internship-joining.html');
    bridge = jsdomBridge(form);
    const st = await ctl1.start('Fill this form from the offer letter');
    expect(st.review.find((r) => r.label.startsWith('Date of joining'))!.value).toBe('6 January 2027');
    const docFragments = fragments(pdf.text);
    expect(docFragments.length).toBeGreaterThan(20);
    for (const p of cloudPayloads(backend)) for (const f of docFragments) expect(p, f).not.toContain(f);
    const essay = backend.calls.find((c) => c.job === 'draft');
    if (essay) expect((essay.input as { content: string }).content).toBe('');
  });
});
