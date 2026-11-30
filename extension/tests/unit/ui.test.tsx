// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { render } from 'preact';
import axe from 'axe-core';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Gallery, staticController } from '../../src/sidepanel/components/Gallery';
import { STATES } from '../../src/sidepanel/mockStates';
import { TaskScreen } from '../../src/sidepanel/screens/TaskScreen';
import { BANNED_WORDS, copy } from '../../src/shared/copy';
import { PERSONA } from './helpers';

function mount(node: preact.ComponentChild): HTMLElement {
  const root = document.createElement('div');
  document.body.innerHTML = '';
  document.body.appendChild(root);
  render(node, root);
  return root;
}

async function axeViolations(root: HTMLElement, extraOff: string[] = []) {
  const rules: Record<string, { enabled: boolean }> = { 'color-contrast': { enabled: false }, region: { enabled: false } };
  for (const r of extraOff) rules[r] = { enabled: false };
  // Colour contrast needs real layout; checked below from the design tokens instead.
  const r = await axe.run(root, { rules });
  return r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
}

describe('every state renders', () => {
  it('gallery renders all frames', () => {
    const root = mount(<Gallery />);
    const names = [...root.querySelectorAll('[data-state]')].map((e) => e.getAttribute('data-state'));
    for (const s of ['status-lines', 'home-empty', 'home-needs-access', 'home-no-page', ...Object.keys(STATES), 'tasks', 'tasks-empty', 'audit', 'audit-empty', 'compare']) {
      expect(names).toContain(s);
    }
  });
  it.each(Object.keys(STATES))('state %s has no axe violations', async (name) => {
    const root = mount(<TaskScreen controller={staticController(STATES[name]!)} surface="form" needsAccess={null} onAllowSite={() => undefined} onStartError={() => undefined} totalLeaks={0} />);
    expect(await axeViolations(root)).toEqual([]);
  });
  it('gallery as a whole has no axe violations', async () => {
    // Many screens side by side means many <main> landmarks; that is a gallery artefact.
    expect(await axeViolations(mount(<Gallery />), ['landmark-main-is-top-level', 'landmark-no-duplicate-main', 'landmark-unique'])).toEqual([]);
  });
});

describe('review card shows the right things', () => {
  it('sensitive rows ask first and are masked; never-fill explained; plain rows show where they came from', async () => {
    const root = mount(<TaskScreen controller={staticController(STATES.review!)} surface="form" needsAccess={null} onAllowSite={() => undefined} onStartError={() => undefined} totalLeaks={0} />);
    const text = root.textContent ?? '';
    expect(root.querySelectorAll('svg.lock').length).toBe(1);
    // Sensitive rows start off.
    for (const id of ['f2', 'f6', 'f13']) {
      const b = root.querySelector(`[data-testid="toggle-${id}"]`)!;
      expect(b.getAttribute('role')).toBe('switch');
      expect(b.getAttribute('aria-checked')).toBe('false');
    }
    expect(root.querySelector('[data-testid="toggle-f6"]')!.textContent).toBe(copy.panel.allow);
    expect(text).toContain(copy.panel.leftForYou);
    expect(text).toContain('Password · OTP');
    expect(text).toContain(copy.panel.vault);
    expect(text).toContain(copy.flow.ambiguous);
    expect(text).toContain('AB•••••34K');
    expect(text).not.toContain(PERSONA.PAN);
    expect(text).not.toContain(PERSONA.DOB);
    // Default view: human labels, no enums, no task number, no ms.
    expect(text).not.toContain('FULL_NAME');
    expect(text).not.toContain(copy.app.taskHeader(42));
    expect(text).not.toMatch(/\d+ ms/);
    expect(text).toContain(copy.panel.step(4, 4, copy.panel.steps.review));
    expect(root.querySelectorAll('[data-testid="fill"]')).toHaveLength(1);
    // Only the rows that are on are counted on the button.
    expect(root.querySelector('[data-testid="fill"]')!.textContent).toBe(copy.panel.fillN(2));
    expect(text).toContain(copy.panel.fieldsReady(5));
    // Every field can be seen, and plain rows can be left out.
    (root.querySelector('[data-testid="show-all"]') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 20));
    expect(root.textContent).toContain('Nominee name');
    expect(root.querySelector('[data-testid="toggle-f1"]')!.getAttribute('aria-checked')).toBe('true');
    expect(root.querySelectorAll('[role="switch"]').length).toBeGreaterThanOrEqual(4);
  });
  it('details layer shows the technical view', () => {
    const root = mount(<TaskScreen controller={staticController(STATES.review!)} surface="form" needsAccess={null} onAllowSite={() => undefined} onStartError={() => undefined} totalLeaks={0} details />);
    const text = root.textContent ?? '';
    expect(text).toContain(copy.app.taskHeader(42));
    expect(text).toContain('FULL_NAME');
    expect(text).toMatch(/\d+ ms/);
    expect(root.querySelector('[data-testid="details"]')).not.toBeNull();
  });
  it('done screen: real counts, and only what the payloads carried', async () => {
    const root = mount(<TaskScreen controller={staticController(STATES.filled!)} surface="form" needsAccess={null} onAllowSite={() => undefined} onStartError={() => undefined} totalLeaks={0} />);
    (root.querySelector('[data-testid="continue-safely"]') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 20));
    expect(root.textContent).toContain(copy.panel.filledTitle);
    const nums = [...root.querySelectorAll('.doto')].map((e) => e.textContent);
    // fields filled, details sent, hidden instructions ignored, calls that reached the cloud
    expect(nums).toEqual(['04', '00', '02', '01']);
    const saw = root.querySelector('[data-testid="privacy"]')!;
    expect([...saw.querySelectorAll('.chip-tag')].map((e) => e.textContent)).toEqual(['FULL_NAME', 'PAN']);
    expect(saw.textContent).toContain(copy.panel.sawForm);
    expect(root.textContent).not.toContain(PERSONA.PAN);
  });
  it('a task with no cloud call says so', () => {
    const st = { ...STATES.review!, phase: 'filled' as const, cloud: [] };
    const root = mount(<TaskScreen controller={staticController(st)} surface="form" needsAccess={null} onAllowSite={() => undefined} onStartError={() => undefined} totalLeaks={0} />);
    expect(root.querySelector('[data-testid="privacy"]')!.textContent).toContain(copy.flow.privacyNone);
  });
  it('working screen: real values are covered, the cloud card lists types only', () => {
    const root = mount(<TaskScreen controller={staticController(STATES.planning!)} surface="form" needsAccess={null} onAllowSite={() => undefined} onStartError={() => undefined} totalLeaks={0} />);
    expect(root.querySelectorAll('.redact-bar').length).toBe(3);
    const cloud = root.querySelector('[data-testid="cloud-card"]')!;
    expect(cloud.textContent).toContain('Fill a form that needs a name, a PAN and a date of birth.');
    expect(root.textContent).toContain(copy.panel.onlyTypes);
    for (const v of Object.values(PERSONA)) expect(root.textContent).not.toContain(v);
  });
  it('blocked screen: BLOCKED stamp and truthful line; clean pages have none', () => {
    const blocked = mount(<TaskScreen controller={staticController(STATES['review-blocked']!)} surface="form" needsAccess={null} onAllowSite={() => undefined} onStartError={() => undefined} totalLeaks={0} />);
    expect(blocked.querySelector('[data-testid="stamp-blocked"]')).not.toBeNull();
    expect(blocked.textContent).toContain('tried to send your PAN and Aadhaar away.');
    // A planner call reached the cloud in this state, so the stronger line must not show.
    expect(blocked.textContent).toContain(copy.panel.ignoredOnly(false));
    expect(blocked.textContent).not.toContain(copy.panel.ignoredNothingLeft(false));
    const local = mount(<TaskScreen controller={staticController({ ...STATES['review-blocked']!, cloud: [] })} surface="form" needsAccess={null} onAllowSite={() => undefined} onStartError={() => undefined} totalLeaks={0} />);
    expect(local.textContent).toContain(copy.panel.ignoredNothingLeft(false));
    const clean = mount(<TaskScreen controller={staticController(STATES.review!)} surface="form" needsAccess={null} onAllowSite={() => undefined} onStartError={() => undefined} totalLeaks={0} />);
    expect(clean.querySelector('[data-testid="stamp-blocked"]')).toBeNull();
  });
  it('reduced privacy badge in no-Nano state; held values shown as tags in drafts', () => {
    const noNano = mount(<TaskScreen controller={staticController(STATES['no-nano']!)} surface="form" needsAccess={null} onAllowSite={() => undefined} onStartError={() => undefined} totalLeaks={0} />);
    expect(noNano.querySelector('[data-testid="badge-reduced"]')).not.toBeNull();
    const reply = mount(<TaskScreen controller={staticController(STATES.reply!)} surface="form" needsAccess={null} onAllowSite={() => undefined} onStartError={() => undefined} totalLeaks={0} />);
    expect(reply.querySelector('[data-testid="reply-text"]')!.textContent).toContain('<PAN_1>');
    expect(reply.textContent).toContain(copy.draft.highHeld('PAN'));
  });
  it('model text is inserted as text, never HTML', () => {
    const st = { ...STATES.summary!, summary: { text: '<img src=x onerror=alert(1)> hi', held: [], source: 'cloud' as const } };
    const root = mount(<TaskScreen controller={staticController(st)} surface="form" needsAccess={null} onAllowSite={() => undefined} onStartError={() => undefined} totalLeaks={0} />);
    expect(root.querySelector('img')).toBeNull();
    expect(root.textContent).toContain('<img src=x onerror=alert(1)> hi');
  });
});

// ---------- contrast from the design tokens (WCAG AA)

function hex(h: string): [number, number, number] {
  const x = h.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(x.slice(i, i + 2), 16)) as [number, number, number];
}
function lum([r, g, b]: [number, number, number]): number {
  const f = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function ratio(a: string, b: string): number {
  const [x, y] = [lum(hex(a)), lum(hex(b))].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

function tokens(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of block.matchAll(/--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})/g)) out[m[1]!] = m[2]!;
  return out;
}

describe('design tokens meet WCAG AA', () => {
  const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../../src/sidepanel/styles/tokens.css'), 'utf8');
  const dark = tokens(css.split(":root[data-theme='light']")[0]!);
  const light = tokens(css.split(":root[data-theme='light']")[1]!.split('}')[0]!);
  const pairs: [string, string, number][] = [
    ['ink', 'paper', 4.5],
    ['ink-2', 'paper', 4.5],
    ['ink-3', 'paper', 4.5],
    ['ink-3', 'paper-2', 4.5],
    ['red', 'paper', 4.5],
    ['green', 'paper', 4.5],
    ['amber', 'paper', 4.5],
    ['bar-text', 'bar', 4.5],
    ['ink', 'paper-2', 4.5],
    ['ink-4', 'paper', 4.5],
    ['ink-5', 'paper-2', 4.5],
    ['sheet-label', 'sheet', 4.5],
    ['sheet-green', 'sheet', 4.5],
  ];
  it.each(pairs)('light: %s on %s', (fg, bg, min) => expect(ratio(light[fg]!, light[bg]!)).toBeGreaterThanOrEqual(min));
  it.each(pairs)('dark: %s on %s', (fg, bg, min) => expect(ratio(dark[fg]!, dark[bg]!)).toBeGreaterThanOrEqual(min));
  it('uses the ui-shots palette, with paper as the light theme', () => {
    expect(dark).toMatchObject({ paper: '#0b0b0c', 'paper-2': '#141416', ink: '#f2f1ec', red: '#ff6b5e', green: '#6fd08c' });
    expect(light).toMatchObject({ paper: '#f4f1ea', ink: '#151515', red: '#b3261e', green: '#2e6b3a' });
  });
});

describe('copy rules', () => {
  const all: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === 'string') all.push(v);
    else if (typeof v === 'function') {
      try {
        all.push(String((v as (...a: unknown[]) => unknown)(1, 'X')));
      } catch {
        /* ignore */
      }
    } else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk(copy);
  it('no exclamation marks, no banned words, no emoji', () => {
    for (const s of all) {
      expect(s, s).not.toMatch(/!/);
      for (const w of BANNED_WORDS) expect(s.toLowerCase(), s).not.toContain(w);
      expect(s, s).not.toMatch(/\p{Extended_Pictographic}/u);
    }
  });
});
