// Document values first for ROLE, ORG, DATE, AMOUNT when a document is the task source;
// "Ambiguous: confirm" when the vault also has a different value.
import { describe, expect, it } from 'vitest';
import { FakeBackend } from '../../src/ai/fakeModels';
import { AuditLog } from '../../src/core/audit';
import { DOC_PREFERRED, TaskController, type PageBridge } from '../../src/sidepanel/controller';
import { MemoryStore, Vault } from '../../src/vault/vault';
import { jsdomBridge, loadHtml } from './dom';
import { PERSONA } from './helpers';

const DOC = 'Offer letter\nOrganisation: Lumen Grid Technologies Pvt Ltd\nRole: Data Intern\nJoining date: 6 January 2027\nStipend: INR 25,000 per month';
const FORM = `<form>
  <label>Full name <input name="name"></label>
  <label>Company <input name="org"></label>
  <label>Role <input name="role"></label>
  <label>Start date <input name="start"></label>
  <label>Monthly stipend <input name="amount"></label>
</form>`;

async function run(withVault: Record<string, string>) {
  const { vault } = await Vault.create(new MemoryStore(), 'correct horse battery staple', { iterations: 1000 });
  await vault.setMany(withVault);
  const backend = new FakeBackend();
  const form = loadHtml(FORM, 'http://forms.localhost:4173/join.html');
  const docUrl = 'http://localhost:4173/offer.html';
  let bridge: PageBridge = {
    ...jsdomBridge(loadHtml('<p></p>')),
    ping: async () => ({ surface: 'page', url: docUrl }),
    readPage: async () => ({ ok: true, url: docUrl, origin: 'http://localhost:4173', title: 'Offer letter', text: DOC, truncated: false, findings: [], links: [] }),
  };
  const proxy: PageBridge = {
    ping: () => bridge.ping(),
    discover: () => bridge.discover(),
    fill: (a, b) => bridge.fill(a, b),
    readPage: () => bridge.readPage(),
    readEmail: () => bridge.readEmail(),
    insertDraft: (t) => bridge.insertDraft(t),
  };
  const ctl = new TaskController({ backend, availability: () => backend.availability(), bridge: proxy, vault: () => vault, audit: new AuditLog() });
  await ctl.start('Summarise this page');
  ctl.startChain();
  ctl.close();
  bridge = jsdomBridge(form);
  const st = await ctl.start('Fill this form from the offer letter');
  const row = (label: string) => st.review.find((r) => r.label === label)!;
  return { ctl, st, row, form };
}

describe('document-preferred values', () => {
  it('covers exactly ROLE, ORG, DATE, AMOUNT', () => expect([...DOC_PREFERRED].sort()).toEqual(['AMOUNT', 'DATE', 'ORG', 'ROLE']));

  it('document wins; differing vault values make the row ambiguous', async () => {
    const { row } = await run({ FULL_NAME: PERSONA.FULL_NAME!, ORG: PERSONA.ORG!, ROLE: PERSONA.ROLE! });
    expect(row('Company')).toMatchObject({ status: 'ambiguous', value: 'Lumen Grid Technologies Pvt Ltd', source: 'page', alternative: { value: PERSONA.ORG, source: 'vault' } });
    expect(row('Role')).toMatchObject({ status: 'ambiguous', value: 'Data Intern' });
    expect(row('Start date')).toMatchObject({ status: 'ready', value: '6 January 2027' });
    expect(row('Monthly stipend')).toMatchObject({ status: 'ready', value: 'INR 25,000 per month' });
    expect(row('Full name')).toMatchObject({ status: 'ready', source: 'vault' });
  });

  it('no vault value for the type: no ambiguity', async () => {
    const { row } = await run({ FULL_NAME: PERSONA.FULL_NAME! });
    expect(row('Company')).toMatchObject({ status: 'ready', value: 'Lumen Grid Technologies Pvt Ltd' });
    expect(row('Role').alternative).toBeUndefined();
  });

  it('same value in vault and document: no ambiguity', async () => {
    const { row } = await run({ ORG: 'lumen grid technologies pvt ltd' });
    expect(row('Company').status).toBe('ready');
  });

  it('ambiguous rows stay empty until the user confirms or switches', async () => {
    const { ctl, row, form } = await run({ FULL_NAME: PERSONA.FULL_NAME!, ORG: PERSONA.ORG!, ROLE: PERSONA.ROLE! });
    ctl.useAlternative(row('Company').fieldId);
    expect(ctl.state!.review.find((r) => r.label === 'Company')).toMatchObject({ status: 'ready', value: PERSONA.ORG, alternative: { value: 'Lumen Grid Technologies Pvt Ltd' } });
    await ctl.fill();
    const v = (n: string) => (form.window.document.querySelector(`[name=${n}]`) as HTMLInputElement).value;
    expect(v('org')).toBe(PERSONA.ORG);
    expect(v('role')).toBe(''); // never confirmed
    expect(v('start')).toBe('6 January 2027');
  });

  it('without a document the vault fills as before (no ambiguity)', async () => {
    const { vault } = await Vault.create(new MemoryStore(), 'correct horse battery staple', { iterations: 1000 });
    await vault.setMany({ ORG: PERSONA.ORG! });
    const backend = new FakeBackend();
    const ctl = new TaskController({ backend, availability: () => backend.availability(), bridge: jsdomBridge(loadHtml(FORM)), vault: () => vault, audit: new AuditLog() });
    const st = await ctl.start('Fill this form from my vault');
    expect(st.review.find((r) => r.label === 'Company')).toMatchObject({ status: 'ready', value: PERSONA.ORG, source: 'vault' });
  });
});
