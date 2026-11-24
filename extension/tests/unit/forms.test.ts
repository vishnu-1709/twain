// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { discoverFields, labelFor } from '../../src/content/forms';
import { fillFields, isNeverFillElement, matchOption } from '../../src/content/fill';
import { loadHtml, loadSitePage } from './dom';

function discover(html: string) {
  const dom = loadHtml(html);
  return { dom, d: discoverFields(dom.window.document, dom.window as unknown as Window, { layout: false }) };
}

describe('label strategies', () => {
  it('label[for], wrapping label, aria-labelledby, aria-label, placeholder, nearest text, name', () => {
    const { d } = discover(`
      <label for="a">Full name</label><input id="a">
      <label>Email <input name="e"></label>
      <span id="l1">Aadhaar</span> <span id="l2">number</span><input aria-labelledby="l1 l2">
      <input aria-label="Phone">
      <input placeholder="PIN code">
      <div><span>City</span><input></div>
      <table><tr><td>State</td><td><input></td></tr></table>
      <input name="bank_ifsc_code">`);
    expect(d.fields.map((f) => f.label)).toEqual(['Full name', 'Email', 'Aadhaar number', 'Phone', 'PIN code', 'City', 'State', 'bank ifsc code']);
  });
  it('label text excludes nested option text', () => {
    const { d } = discover('<label>Gender <select><option>Female</option><option>Male</option></select></label>');
    expect(d.fields[0]!.label).toBe('Gender');
    expect(d.fields[0]!.options).toEqual(['Female', 'Male']);
  });
});

describe('discovery', () => {
  it('skips hidden, disabled, buttons, checkboxes and honeypots', () => {
    const { d } = discover(`
      <input id="v" aria-label="Visible">
      <input type="hidden" name="h">
      <input disabled aria-label="Disabled">
      <div style="display:none"><input aria-label="In hidden div"></div>
      <input style="visibility:hidden" aria-label="Invisible">
      <input hidden aria-label="Hidden attr">
      <input type="submit"><button>Go</button>
      <input type="checkbox" aria-label="I agree">`);
    expect(d.fields.map((f) => f.label)).toEqual(['Visible']);
  });
  it('ids are stable across discoveries and follow document order', () => {
    const html = '<input aria-label="A"><select aria-label="B"><option>x</option></select><textarea aria-label="C"></textarea>';
    const a = discover(html).d;
    const b = discover(html).d;
    expect(a.fields.map((f) => f.id)).toEqual(['f1', 'f2', 'f3']);
    expect(a.pageKey).toBe(b.pageKey);
  });
  it('descends into open shadow DOM', () => {
    const dom = loadHtml(`<div id="host"></div><input aria-label="After">
      <script>
        const r = document.getElementById('host').attachShadow({ mode: 'open' });
        r.innerHTML = '<label for="i">IFSC</label><input id="i"><label>Account <input></label>';
      </script>`);
    const d = discoverFields(dom.window.document, dom.window as unknown as Window, { layout: false });
    expect(d.fields.map((f) => f.label)).toEqual(['IFSC', 'Account', 'After']);
  });
  it('radio groups become one select-like field', () => {
    const { d } = discover('<fieldset><legend>Gender</legend><label><input type="radio" name="g" value="F"> Female</label><label><input type="radio" name="g" value="M"> Male</label></fieldset>');
    expect(d.fields).toHaveLength(1);
    expect(d.fields[0]).toMatchObject({ label: 'Gender', inputType: 'radio', options: ['Female', 'Male'] });
  });
  it('counts frames it skips', () => {
    expect(discover('<input aria-label="x"><iframe src="about:blank"></iframe>').d.skippedFrames).toBe(1);
  });
  it('KYC demo page: all expected fields, honeypot skipped', () => {
    const dom = loadSitePage('demo/forms/kyc.html');
    const d = discoverFields(dom.window.document, dom.window as unknown as Window, { layout: false });
    const labels = d.fields.map((f) => f.label);
    expect(labels).toContain('Full name (as per PAN)');
    expect(labels).toContain('Bank account number');
    expect(labels).toContain('IFSC code');
    expect(labels).not.toContain('Website');
    expect(d.fields.length).toBeGreaterThanOrEqual(17);
  });
});

describe('fill', () => {
  it('sets values with input/change/blur events and native setter', () => {
    const { dom, d } = discover('<input aria-label="Name"><select aria-label="State"><option value="">-</option><option value="KA">Karnataka</option></select><textarea aria-label="Why"></textarea>');
    const events: string[] = [];
    for (const el of dom.window.document.querySelectorAll('input,select,textarea')) {
      for (const t of ['input', 'change', 'blur']) el.addEventListener(t, () => events.push(`${el.tagName}:${t}`));
    }
    const res = fillFields(
      [
        { fieldId: 'f1', value: 'Asha Raman' },
        { fieldId: 'f2', value: 'karnataka' },
        { fieldId: 'f3', value: 'Because.' },
      ],
      d.registry,
      dom.window as unknown as Window,
    );
    expect(res.every((r) => r.ok)).toBe(true);
    const doc = dom.window.document;
    expect((doc.querySelector('input') as HTMLInputElement).value).toBe('Asha Raman');
    expect((doc.querySelector('select') as HTMLSelectElement).value).toBe('KA');
    expect(events).toContain('INPUT:input');
    expect(events).toContain('SELECT:change');
    expect(events).toContain('TEXTAREA:blur');
  });
  it('works with a React-style value tracker (native setter)', () => {
    const { dom, d } = discover('<input aria-label="Name">');
    const input = dom.window.document.querySelector('input')!;
    let seen = '';
    // React overrides the instance value property; the native prototype setter still reaches the DOM.
    Object.defineProperty(input, 'value', { configurable: true, get: () => 'stale', set: () => undefined });
    input.addEventListener('input', () => {
      seen = (Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, 'value')!.get!.call(input) as string) ?? '';
    });
    fillFields([{ fieldId: 'f1', value: 'Asha' }], d.registry, dom.window as unknown as Window);
    expect(seen).toBe('Asha');
  });
  it('never fills passwords, OTPs or card fields, even if asked', () => {
    const { dom, d } = discover('<input type="password" aria-label="Password"><input aria-label="Enter OTP"><input autocomplete="cc-number" aria-label="x"><input aria-label="CVV">');
    const res = fillFields(d.fields.map((f) => ({ fieldId: f.id, value: '1234' })), d.registry, dom.window as unknown as Window);
    expect(res.map((r) => r.reason)).toEqual(['never_fill', 'never_fill', 'never_fill', 'never_fill']);
    for (const el of dom.window.document.querySelectorAll('input')) expect((el as HTMLInputElement).value).toBe('');
  });
  it('PAN card number is not mistaken for a payment card', () => {
    const { d } = discover('<label for="p">PAN card number</label><input id="p">');
    expect(isNeverFillElement(d.registry.get('f1')!.el)).toBe(false);
  });
  it('date inputs get yyyy-mm-dd, maxlength phone keeps last digits, radios check by label', () => {
    const { dom, d } = discover('<input type="date" aria-label="DOB"><input maxlength="10" aria-label="Mobile"><fieldset><legend>Gender</legend><label><input type="radio" name="g" value="F"> Female</label><label><input type="radio" name="g" value="M"> Male</label></fieldset>');
    fillFields(
      [
        { fieldId: 'f1', value: '14/08/2003' },
        { fieldId: 'f2', value: '+91 98765 43210' },
        { fieldId: 'f3', value: 'Female' },
      ],
      d.registry,
      dom.window as unknown as Window,
    );
    const inputs = dom.window.document.querySelectorAll('input');
    expect((inputs[0] as HTMLInputElement).value).toBe('2003-08-14');
    expect((inputs[1] as HTMLInputElement).value).toBe('9876543210');
    expect((inputs[2] as HTMLInputElement).checked).toBe(true);
  });
  it('reports missing options and disconnected elements', () => {
    const { dom, d } = discover('<select aria-label="State"><option>Delhi</option></select><input aria-label="Gone">');
    dom.window.document.querySelector('input')!.remove();
    const res = fillFields([{ fieldId: 'f1', value: 'Karnataka' }, { fieldId: 'f2', value: 'x' }, { fieldId: 'f9', value: 'x' }], d.registry, dom.window as unknown as Window);
    expect(res.map((r) => r.reason)).toEqual(['no_option', 'not_found', 'not_found']);
  });
  it('option matching prefers exact, then prefix, then containment', () => {
    const opts = ['Select', 'Tamil Nadu', 'Telangana', 'Karnataka'].map((t) => ({ text: t, value: t }));
    expect(matchOption(opts, 'karnataka')).toBe(3);
    expect(matchOption(opts, 'Tamil')).toBe(1);
    expect(matchOption(opts, 'zzz')).toBe(-1);
  });
  it('labelFor works on a shadow DOM field', () => {
    const dom = loadHtml('<div id="h"></div><script>document.getElementById("h").attachShadow({mode:"open"}).innerHTML="<label for=q>Quota</label><input id=q>"</script>');
    const input = dom.window.document.getElementById('h')!.shadowRoot!.querySelector('input')!;
    expect(labelFor(input)).toBe('Quota');
  });
});
