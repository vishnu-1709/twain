import { describe, expect, it } from 'vitest';
import { FakeBackend, type FakeOptions } from '../../src/ai/fakeModels';
import { AuditLog } from '../../src/core/audit';
import { applyHidden, HIDDEN_MARK, toggleToken, tokenize } from '../../src/core/preview';
import { copy } from '../../src/shared/copy';
import { TaskController, type StrictSetting, type TaskState } from '../../src/sidepanel/controller';
import { jsdomBridge, loadHtml } from './dom';

// Rules cannot know that "Ravi Kumar" is a person (no cue word): this is the case strict mode is for.
const PAGE = '<main><p>Meet Ravi Kumar at the north gate on Friday. Bring the signed lease and two photos.</p></main>';

function setup(fake: FakeOptions, strict: StrictSetting = 'auto') {
  const backend = new FakeBackend(fake);
  const ctl = new TaskController({
    backend,
    availability: () => backend.availability(),
    bridge: jsdomBridge(loadHtml(PAGE)),
    vault: () => null,
    audit: new AuditLog(),
    strictMode: () => strict,
  });
  return { backend, ctl };
}

/** Resolves when the controller asks for approval. */
function whenPending(ctl: TaskController): Promise<TaskState> {
  return new Promise((resolve) => {
    const off = ctl.subscribe((s) => {
      if (s?.pendingCloud) {
        off();
        resolve(s);
      }
    });
  });
}

const draftCalls = (b: FakeBackend) => b.calls.filter((c) => c.job === 'draft');

describe('preview tokens', () => {
  it('hides chosen words, keeps spacing and punctuation, merges runs', () => {
    let t = tokenize('Meet Ravi Kumar, today.');
    const words = t.map((x, i) => [x.t, i] as const).filter(([w]) => /Ravi|Kumar/.test(w));
    for (const [, i] of words) t = toggleToken(t, i);
    expect(applyHidden(t)).toBe(`Meet ${HIDDEN_MARK}, today.`);
    expect(applyHidden(toggleToken(t, words[0]![1]))).toBe(`Meet Ravi ${HIDDEN_MARK}, today.`);
  });
  it('whitespace cannot be hidden', () => {
    const t = tokenize('a b');
    expect(toggleToken(t, 1)[1]!.hidden).toBe(false);
  });
});

describe('strict mode (default without Nano)', () => {
  it('nothing is sent until the user approves; hidden words never leave', async () => {
    const { backend, ctl } = setup({ onDevice: 'unavailable' });
    const run = ctl.start('Summarise this page');
    const pending = await whenPending(ctl);
    expect(pending.strict).toBe(true);
    expect(pending.reducedPrivacy).toBe(true);
    expect(draftCalls(backend)).toHaveLength(0);
    const p = pending.pendingCloud!;
    expect(p.content.map((t) => t.t).join('')).toContain('Ravi Kumar');
    for (const i of p.content.map((t, i) => (/^(Ravi|Kumar)$/.test(t.t) ? i : -1)).filter((i) => i >= 0)) ctl.toggleCloudWord('content', i);
    ctl.approveCloud();
    const st = await run;
    expect(st.phase).toBe('review');
    const sent = draftCalls(backend);
    expect(sent).toHaveLength(1);
    expect(sent[0]!.prompt).toContain(HIDDEN_MARK);
    expect(sent[0]!.prompt).not.toMatch(/Ravi|Kumar/);
    expect(JSON.stringify(sent[0]!.input)).not.toMatch(/Ravi|Kumar/);
    expect(st.cloud.map((c) => c.text).join('\n')).not.toMatch(/Ravi|Kumar/);
  });

  it('cancel: nothing sent, result made locally with rules', async () => {
    const { backend, ctl } = setup({ onDevice: 'unavailable' });
    const run = ctl.start('Summarise this page');
    await whenPending(ctl);
    ctl.cancelCloud();
    const st = await run;
    expect(draftCalls(backend)).toHaveLength(0);
    expect(st.notes).toContain(copy.strict.notSent);
    expect(st.summary!.source).toBe('rules');
  });

  it('closing the panel while a preview waits sends nothing', async () => {
    const { backend, ctl } = setup({ onDevice: 'unavailable' });
    const run = ctl.start('Summarise this page');
    await whenPending(ctl);
    ctl.close();
    await run;
    expect(draftCalls(backend)).toHaveLength(0);
  });

  it('with Nano and the default setting there is no preview', async () => {
    const { backend, ctl } = setup({});
    const st = await ctl.start('Summarise this page');
    expect(st.strict).toBe(false);
    expect(draftCalls(backend)).toHaveLength(1);
  });

  it('"always" turns it on with Nano; "off" turns it off without Nano', async () => {
    const a = setup({}, 'always');
    const run = a.ctl.start('Summarise this page');
    await whenPending(a.ctl);
    a.ctl.approveCloud();
    expect((await run).strict).toBe(true);
    const b = setup({ onDevice: 'unavailable' }, 'off');
    const st = await b.ctl.start('Summarise this page');
    expect(st.strict).toBe(false);
    expect(draftCalls(b.backend)).toHaveLength(1);
  });

  it('form filling needs no preview: nothing from the page goes to the cloud at all', async () => {
    const backend = new FakeBackend({ onDevice: 'unavailable' });
    const ctl = new TaskController({
      backend,
      availability: () => backend.availability(),
      bridge: jsdomBridge(loadHtml('<form><label>Full name <input></label><label>Why do you want this role? <textarea></textarea></label></form>')),
      vault: () => null,
      audit: new AuditLog(),
    });
    const st = await ctl.start('Fill this form from my vault');
    expect(st.pendingCloud).toBeUndefined();
    expect(draftCalls(backend)).toHaveLength(0);
  });
});
