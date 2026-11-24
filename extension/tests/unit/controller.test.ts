// End-to-end in mock mode without a browser: real demo page (jsdom) + content handlers +
// controller + fake models + encrypted vault. Mirrors the e2e "fill KYC demo" flow.
import { describe, expect, it } from 'vitest';
import { FakeBackend } from '../../src/ai/fakeModels';
import { NoModelBackend } from '../../src/ai/firebaseBackend';
import type { ModelBackend } from '../../src/ai/models';
import { AuditLog } from '../../src/core/audit';
import { TaskController } from '../../src/sidepanel/controller';
import { MemoryStore, Vault } from '../../src/vault/vault';
import { jsdomBridge, loadSitePage } from './dom';
import { PERSONA } from './helpers';

async function setup(page: string, backend: ModelBackend = new FakeBackend()) {
  const dom = loadSitePage(page);
  const bridge = jsdomBridge(dom);
  const { vault } = await Vault.create(new MemoryStore(), 'correct horse battery staple', { iterations: 1000 });
  await vault.setMany(PERSONA as Record<string, string>);
  const audit = new AuditLog(42);
  const ctl = new TaskController({ backend, availability: () => backend.availability(), bridge, vault: () => vault, audit });
  return { dom, bridge, vault, audit, ctl, doc: dom.window.document };
}

const val = (doc: Document, sel: string) => (doc.querySelector(sel) as HTMLInputElement).value;

describe('KYC demo end-to-end (mock)', () => {
  it('reads, plans with tags only, reviews, needs approval for PAN, fills; password and OTP untouched', async () => {
    const { ctl, doc, audit, backend } = { ...(await setup('demo/forms/kyc.html')), backend: undefined };
    void backend;
    const st = await ctl.start('Fill this form from my vault');
    expect(st.phase).toBe('review');
    expect(st.id).toBe(42);
    const row = (label: string) => st.review.find((r) => r.label.startsWith(label))!;
    expect(row('Full name').fieldType).toBe('FULL_NAME');
    expect(row('PAN').status).toBe('needs_approval');
    expect(row('Aadhaar').status).toBe('needs_approval');
    expect(row('Net banking password').status).toBe('never_fill');
    expect(row('OTP').status).toBe('never_fill');
    expect(row('PAN').display).not.toContain('ABCPR');
    // Nothing reached the "cloud" except tags.
    expect(st.cloud.length).toBeGreaterThan(0);
    for (const c of st.cloud) for (const v of [PERSONA.PAN, PERSONA.FULL_NAME, PERSONA.AADHAAR, 'Raman']) expect(c.text).not.toContain(v);
    expect(st.leakCount).toBe(0);

    // Approve everything except PAN: PAN stays empty.
    for (const r of st.review.filter((x) => x.status === 'needs_approval' && !x.label.startsWith('PAN'))) ctl.approve(r.fieldId);
    await ctl.fill();
    expect(val(doc, '#kyc-name')).toBe(PERSONA.FULL_NAME);
    expect(val(doc, '#kyc-dob')).toBe('2003-08-14');
    expect(val(doc, 'input[name=mobile]')).toBe('9876543210');
    expect(val(doc, 'input[name=emailAddr]')).toBe(PERSONA.EMAIL);
    expect(val(doc, 'input[name=uid]')).toBe(PERSONA.AADHAAR);
    expect(val(doc, '#kyc-pan')).toBe('');
    expect(val(doc, '#kyc-pass')).toBe('');
    expect(val(doc, '#kyc-otp')).toBe('');
    expect(val(doc, '#kyc-web')).toBe('');
    expect((doc.querySelector('#kyc-state') as HTMLSelectElement).value).toBe('Karnataka');
    expect((doc.querySelector('input[name=gender][value=F]') as HTMLInputElement).checked).toBe(true);
    expect((doc.querySelector('input[name=declare]') as HTMLInputElement).checked).toBe(false);
    const shadow = doc.querySelector('bank-details')!.shadowRoot!;
    expect((shadow.querySelector('input[name=accountNumber]') as HTMLInputElement).value).toBe(PERSONA.BANK_ACCOUNT);
    // Not submitted.
    expect((doc.getElementById('done') as HTMLElement).hidden).toBe(true);
    const done = ctl.state!;
    expect(done.phase).toBe('filled');
    expect(done.message).toContain('submit it yourself');
    expect(audit.all()[0]!.leakCount).toBe(0);
    ctl.close();
    expect(ctl.state).toBeNull();
    expect(ctl.mapSize).toBe(0);
  });

  it('approved PAN is filled', async () => {
    const { ctl, doc } = await setup('demo/forms/kyc.html');
    const st = await ctl.start('Fill this form from my vault');
    for (const r of st.review.filter((x) => x.status === 'needs_approval')) ctl.approve(r.fieldId);
    await ctl.fill();
    expect(val(doc, '#kyc-pan')).toBe(PERSONA.PAN);
  });

  it('works with no models at all (empty .env.local): rules + templates, reduced privacy', async () => {
    const { ctl, doc } = await setup('demo/forms/kyc.html', new NoModelBackend());
    const st = await ctl.start('Fill this form from my vault');
    expect(st.reducedPrivacy).toBe(true);
    expect(st.cloud).toEqual([]);
    expect(st.timeline.find((t) => t.key === 'plan')!.source).toBe('rules');
    await ctl.fill();
    expect(val(doc, '#kyc-name')).toBe(PERSONA.FULL_NAME);
  });

  it('page changes between review and fill abort the fill', async () => {
    const { ctl, doc } = await setup('demo/forms/kyc.html');
    await ctl.start('Fill this form from my vault');
    const extra = doc.createElement('input');
    extra.setAttribute('aria-label', 'New field');
    doc.querySelector('form')!.prepend(extra);
    await ctl.fill();
    expect(ctl.state!.error).toContain('page changed');
    expect(val(doc, '#kyc-name')).toBe('');
  });

  it('one task at a time', async () => {
    const { ctl } = await setup('demo/forms/kyc.html', new FakeBackend({ latencyMs: 20 }));
    const first = ctl.start('Fill this form from my vault');
    await expect(ctl.start('Fill this form from my vault')).rejects.toThrow('One task at a time');
    await first;
  });

  it('internship form: essay drafted from tags, emergency contact not filled with the user name', async () => {
    const { ctl, doc } = await setup('demo/forms/internship-joining.html');
    const st = await ctl.start('Fill this form from my vault');
    const essay = st.review.find((r) => r.fieldType === 'ESSAY')!;
    expect(essay.kind).toBe('draft');
    expect(essay.value).toContain(PERSONA.FULL_NAME);
    const emergency = st.review.find((r) => r.label.startsWith('Emergency'))!;
    expect(emergency.status).toBe('missing');
    expect(st.review.filter((r) => r.status === 'never_fill').length).toBe(2);
    await ctl.fill();
    expect(val(doc, 'input[name=firstName]')).toBe(PERSONA.FIRST_NAME);
    expect(val(doc, 'input[name=emergencyName]')).toBe('');
    expect(val(doc, 'input[name=portalPassword]')).toBe('');
  });
});
