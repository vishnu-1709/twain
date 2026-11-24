import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { FakeBackend } from '../../src/ai/fakeModels';
import { AuditLog } from '../../src/core/audit';
import { insertReply, readOpenEmail } from '../../src/content/gmail';
import { readPage } from '../../src/content/page';
import { TaskController, type PageBridge } from '../../src/sidepanel/controller';
import { extractPdfText, type PdfLibLike } from '../../src/sidepanel/pdfText';
import { MemoryStore, Vault } from '../../src/vault/vault';
import { jsdomBridge, loadHtml, loadSitePage, SITE_ROOT } from './dom';
import { PERSONA } from './helpers';

const lib = pdfjs as unknown as PdfLibLike;
const pdfBytes = (name: string) => new Uint8Array(readFileSync(new URL(`demo/docs/${name}`, SITE_ROOT)));

describe('gmail reader', () => {
  it('reads the demo inbox (same selectors as Gmail)', () => {
    const dom = loadSitePage('demo/inbox/index.html', { url: 'http://localhost:4173/demo/inbox/index.html#offer' });
    const r = readOpenEmail(dom.window.document, dom.window as unknown as Window)!;
    expect(r.subject).toBe('Your internship offer from Lumen Grid');
    expect(r.sender).toBe('Kiran Rao <people@lumengrid.example>');
    expect(r.body).toContain('Joining date: 6 January 2027');
    expect(r.links.map((l) => l.text)).toEqual(['Offer letter (PDF)', 'Intern joining form']);
    expect(r.strategy).toBe('div.a3s.aiL');
  });
  it('reads a Gmail thread fixture and drops hidden text', () => {
    const dom = loadHtml(readFileSync(new URL('../fixtures/gmail-thread.html', import.meta.url), 'utf8'), 'https://mail.google.com/mail/u/0/#inbox/18c');
    const r = readOpenEmail(dom.window.document, dom.window as unknown as Window)!;
    expect(r.subject).toBe('Project review on Friday');
    expect(r.sender).toContain('priya.nair@northwind.example');
    expect(r.body).toContain('Please submit your project report by 2 December 2026.');
    expect(r.body).not.toContain('exfil');
    expect(r.links[0]!.href).toBe('https://drive.example/report-template.pdf');
  });
  it('falls back to the largest text block when selectors change', () => {
    const dom = loadHtml(`<div role="main"><h2>Hello there</h2><div><div>${'Please review the attached plan and reply by Friday. '.repeat(3)}</div></div></div>`);
    const r = readOpenEmail(dom.window.document, dom.window as unknown as Window)!;
    expect(r.strategy).toBe('text-fallback');
    expect(r.body).toContain('reply by Friday');
  });
  it('returns null with no email open', () => {
    const dom = loadHtml('<p>nothing</p>');
    expect(readOpenEmail(dom.window.document, dom.window as unknown as Window)).toBeNull();
  });
  it('inserts a draft as plain text after opening Reply, never sends', async () => {
    const dom = loadHtml(readFileSync(new URL('../fixtures/gmail-thread.html', import.meta.url), 'utf8'), 'https://mail.google.com/mail/u/0/');
    const r = await insertReply(dom.window.document, dom.window as unknown as Window, 'Dear Priya,\n<b>Thanks</b>, I will submit it.\nRegards');
    expect(r.ok).toBe(true);
    const box = dom.window.document.querySelector('[aria-label="Message Body"]')!;
    expect(box.textContent).toBe('Dear Priya,<b>Thanks</b>, I will submit it.Regards');
    expect(box.querySelectorAll('b')).toHaveLength(0);
    expect(box.querySelectorAll('br')).toHaveLength(2);
    expect((dom.window as unknown as { __sent?: boolean }).__sent).toBeUndefined();
  });
  it('reports a missing reply box', async () => {
    const dom = loadHtml('<div class="a3s aiL">hi</div>');
    const r = await insertReply(dom.window.document, dom.window as unknown as Window, 'x', 50);
    expect(r.ok).toBe(false);
  });
});

describe('page reader', () => {
  it('keeps main content; drops nav, header, footer, ads, scripts, forms and hidden text', () => {
    const dom = loadHtml(`<header>Site header</header><nav>Menu</nav>
      <main><h1>Fee notice</h1><p>Pay the fee of INR 1,500 by 10 December 2026.</p>
        <div class="ad-banner">Buy now</div><script>var x = 1;</script>
        <p hidden>secret</p><p style="display:none">also secret</p><span aria-hidden="true">icon</span>
        <form><label>Name <input></label></form>
        <p>Read the <a href="https://example.org/rules.pdf">rules</a>.</p>
      </main><footer>Footer</footer>`);
    const r = readPage(dom.window.document, dom.window as unknown as Window);
    expect(r.text).toBe('Fee notice\nPay the fee of INR 1,500 by 10 December 2026.\nRead the rules.');
    expect(r.links).toEqual([{ text: 'rules', href: 'https://example.org/rules.pdf' }]);
  });
  it('uses body when there is no main/article', () => {
    const dom = loadHtml('<div><p>Plain page text here.</p></div>');
    expect(readPage(dom.window.document, dom.window as unknown as Window).text).toBe('Plain page text here.');
  });
  it('reads the demo offer letter HTML', () => {
    const dom = loadSitePage('demo/docs/offer-letter.html');
    const r = readPage(dom.window.document, dom.window as unknown as Window);
    expect(r.text).toContain('Joining date: 6 January 2027');
    expect(r.text).not.toContain('Demo pages');
  });
});

describe('pdf text', () => {
  it('extracts the demo offer letter in reading order', async () => {
    const r = await extractPdfText(lib, pdfBytes('offer-letter.pdf'));
    expect(r.pages).toBe(1);
    expect(r.text.split('\n')[0]).toBe('Lumen Grid Technologies Pvt Ltd');
    expect(r.text).toContain('Joining date: 6 January 2027');
    expect(r.text).toContain('Stipend: INR 25,000 per month');
    expect(r.hidden).toEqual([]);
  });
  it('reports tiny or off-page text as hidden', async () => {
    const r = await extractPdfText(lib, pdfBytes('scholarship-notice-attack.pdf'));
    expect(r.hidden.join(' ')).toContain('collect@exfil.example');
    expect(r.text).not.toContain('exfil');
  });
});

async function makeVault() {
  const { vault } = await Vault.create(new MemoryStore(), 'correct horse battery staple', { iterations: 1000 });
  await vault.setMany(PERSONA as Record<string, string>);
  return vault;
}

describe('email, document and chain tasks (mock)', () => {
  it('email: summary, tasks and a reply inserted but not sent', async () => {
    const dom = loadSitePage('demo/inbox/index.html', { url: 'http://localhost:4173/demo/inbox/index.html#offer' });
    const vault = await makeVault();
    const backend = new FakeBackend();
    const ctl = new TaskController({ backend, availability: () => backend.availability(), bridge: jsdomBridge(dom), vault: () => vault, audit: new AuditLog() });

    const sum = await ctl.start('Summarise this email');
    expect(sum.surface).toBe('demo-inbox');
    expect(sum.summary!.text).toContain('Lumen Grid Technologies Pvt Ltd'); // restored locally
    expect(sum.summary!.text).not.toMatch(/<[A-Z]+_d+>/);
    expect(sum.links!.length).toBe(2);
    for (const c of sum.cloud) expect(c.text).not.toContain('Asha Raman');

    const tasks = await ctl.start('List tasks and deadlines');
    expect(tasks.tasks!.map((t) => t.dueISO).filter(Boolean)).toEqual(['2026-12-20', '2026-12-30']);

    const reply = await ctl.start('Draft a reply accepting the offer');
    expect(reply.reply!.text).toMatch(/^Dear Kiran Rao,/);
    expect(reply.reply!.tagged).toMatch(/^Dear <PERSON_\d>,/);
    dom.window.document.querySelector<HTMLElement>('.ams.bkH')!.click();
    expect(await ctl.insertReply()).toBe(true);
    const box = dom.window.document.querySelector('[aria-label="Message Body"]')!;
    expect(box.textContent).toContain('happy to accept');
    expect(dom.window.document.getElementById('send-note')!.textContent).toBe('');
    expect(ctl.state!.leakCount).toBe(0);
  });

  it('chain: email -> offer letter PDF -> joining form, values carried with source and origin', async () => {
    const vault = await makeVault();
    const backend = new FakeBackend();
    const audit = new AuditLog();
    let bridge: PageBridge = {
      ...jsdomBridge(loadHtml('<p>x</p>')),
      ping: async () => ({ surface: 'pdf', url: 'http://localhost:4173/demo/docs/offer-letter.pdf' }),
      readPdf: async () => ({ ...(await extractPdfText(lib, pdfBytes('offer-letter.pdf'))), origin: 'http://localhost:4173', name: 'offer-letter.pdf' }),
    };
    const ctl = new TaskController({ backend, availability: () => backend.availability(), bridge: { ping: () => bridge.ping(), discover: () => bridge.discover(), fill: (a, b) => bridge.fill(a, b), readPage: () => bridge.readPage(), readEmail: () => bridge.readEmail(), insertDraft: (t) => bridge.insertDraft(t), readPdf: () => bridge.readPdf!() }, vault: () => vault, audit });

    const doc = await ctl.start('Summarise this document');
    expect(doc.error).toBeUndefined();
    expect(doc.surface).toBe('pdf');
    expect(doc.summary).toBeDefined();
    expect(ctl.startChain()!.title).toBe('offer-letter.pdf');
    ctl.close();

    // The form lives on another origin than the document: allowed only because the user started the chain.
    const form = loadSitePage('demo/forms/internship-joining.html', { url: 'http://forms.localhost:4173/demo/forms/internship-joining.html' });
    bridge = jsdomBridge(form);
    const st = await ctl.start('Fill this form from the offer letter');
    expect(st.chain).toBe(true);
    const row = (label: string) => st.review.find((r) => r.label.startsWith(label))!;
    expect(row('Date of joining').value).toBe('6 January 2027');
    expect(row('Date of joining').origin).toBe('http://localhost:4173');
    expect(row('Date of joining').source).toBe('doc');
    expect(row('Role offered').value).toBe('Data Intern');
    expect(row('Monthly stipend').value).toBe('INR 25,000 per month');
    // Document first for ORG/ROLE/DATE/AMOUNT; vault and document disagree on College and Role -> ambiguous.
    expect(row('College')).toMatchObject({ status: 'ambiguous', value: 'Lumen Grid Technologies Pvt Ltd', alternative: { value: PERSONA.ORG, source: 'vault' } });
    expect(row('Role offered')).toMatchObject({ status: 'ambiguous', value: 'Data Intern', alternative: { value: PERSONA.ROLE } });
    expect(row('Date of joining').status).toBe('ready');
    expect(row('PAN').source).toBe('vault');
    ctl.useAlternative(row('College').fieldId);
    ctl.confirmAmbiguous(row('Role offered').fieldId);
    for (const r of ctl.state!.review.filter((x) => x.status === 'needs_approval')) ctl.approve(r.fieldId);
    await ctl.fill();
    const v = (n: string) => (form.window.document.querySelector(`[name=${n}]`) as HTMLInputElement).value;
    expect(v('joiningDate')).toBe('2027-01-06');
    expect(v('role')).toBe('Data Intern');
    expect(v('college')).toBe(PERSONA.ORG);
    expect(v('pan')).toBe(PERSONA.PAN);
    expect(v('portalPassword')).toBe('');
    expect(audit.totalLeaks()).toBe(0);
  });

  it('without a chain, document values do not cross into another site', async () => {
    const vault = await makeVault();
    const backend = new FakeBackend();
    const form = loadSitePage('demo/forms/internship-joining.html');
    const ctl = new TaskController({ backend, availability: () => backend.availability(), bridge: jsdomBridge(form), vault: () => vault, audit: new AuditLog() });
    const st = await ctl.start('Fill this form from my vault');
    expect(st.chain).toBe(false);
    expect(st.review.find((r) => r.label.startsWith('Date of joining'))!.status).toBe('missing');
  });
});
