import { describe, expect, it, vi } from 'vitest';
import { buildSteps, createHost } from '../src/storyWiring.js';

describe('Story evidence targets', () => {
  it('requires an explicit browser context instead of silently swallowing its events', () => {
    expect(() => createHost()).toThrow('browser window and document');
    expect(() => createHost(window, document, {}, () => {})).toThrow('browser window and document');
  });
  it('waits for the held approval, the misuse result and the finished approval, each with the long frame timeout', () => {
    const steps = Object.fromEntries(buildSteps().map((step) => [step.key, step]));
    expect(steps.hold_result).toMatchObject({ trigger: 'frame', target: '[data-testid="beat"]' });
    for (const key of ['read_result', 'hold_result', 'misuse_prompt', 'misuse_result', 'approve_prompt', 'approve_result']) expect(steps[key]).toMatchObject({ trigger: 'frame', frameTimeoutMs: 15000 });
    expect(steps.misuse_prompt.prompt.press).toBe('[data-testid="misuse-changed_call"]');
    expect(steps.approve_prompt.prompt.press).toBe('[data-testid="beat-face-match"]');
    expect(steps.how_intro.tab).toBe('how');
  });
});


describe('Story responsive controls', () => {
  it('resolves the visible repeated control instead of an earlier hidden one', () => {
    const hidden = document.createElement('button');
    const shown = document.createElement('button');
    hidden.dataset.testid = 'composer-send'; shown.dataset.testid = 'composer-send';
    hidden.getClientRects = () => [{ width: 0, height: 0 }]; shown.getClientRects = () => [{ width: 10, height: 10 }];
    document.body.append(hidden, shown);
    const host = createHost({ win: window, doc: document });
    expect(host.query('[data-testid="composer-send"]')).toBe(shown);
    host.dispose(); hidden.remove(); shown.remove();
  });
  it('uses the visible Send button for automatic playback', () => {
    const hidden = document.createElement('button');
    const shown = document.createElement('button');
    hidden.dataset.testid = 'composer-send'; shown.dataset.testid = 'composer-send';
    hidden.getClientRects = () => [{ width: 0, height: 0 }]; shown.getClientRects = () => [{ width: 10, height: 10 }];
    const pressed = vi.fn(); shown.addEventListener('click', pressed);
    document.body.append(hidden, shown);
    const host = createHost({ win: window, doc: document });
    host.send({ prompt: { press: '[data-testid="composer-send"]' } });
    expect(pressed).toHaveBeenCalledOnce();
    host.dispose(); hidden.remove(); shown.remove();
  });
});


describe('Story run outcome', () => {
  it('treats an absent or scrolled-off header as an ordinary zero offset', () => {
    const header = document.createElement('header'); document.body.append(header);
    const host = createHost({ win: window, doc: document });
    expect(Number.isFinite(Number(host.headerBottom()))).toBe(true);
    expect(host.headerBottom()).toBe(0);
    header.getBoundingClientRect = () => ({ bottom: -100 });
    expect(host.headerBottom()).toBe(0);
    header.remove();
    expect(host.headerBottom()).toBe(0);
    host.dispose();
  });
  it('stops after a failed run and lets a successful run continue', async () => {
    const host = createHost({ win: window, doc: document, go: () => {} });
    const marker = host.mark();
    const waiting = host.waitForRun(marker, 500);
    window.dispatchEvent(new Event('rcg:run-start'));
    window.dispatchEvent(new CustomEvent('rcg:run-end', { detail: { ok: false, reason: 'unreachable' } }));
    await expect(waiting).resolves.toMatchObject({ ok: false });
    const next = host.waitForRun(host.mark(), 500);
    window.dispatchEvent(new CustomEvent('rcg:run-end', { detail: { ok: true } }));
    await expect(next).resolves.toEqual({ ok: true });
    host.dispose();
  });
  it('notifies live-proof observers on reset so stale counters are removed', () => {
    const host = createHost({ win: window, doc: document, hops: () => [] });
    let notified = 0;
    const off = host.onRun(() => { notified += 1; });
    window.dispatchEvent(new Event('rcg:reset'));
    expect(notified).toBe(1);
    off(); host.dispose();
  });
  it('does not mistake a reset for a finished successful run', async () => {
    const host = createHost({ win: window, doc: document, go: () => {} });
    const marker = host.mark();
    window.dispatchEvent(new Event('rcg:reset'));
    await expect(host.waitForRun(marker, 10)).resolves.toEqual({ ok: false, reason: 'The page was reset.' });
    host.dispose();
  });
});

describe('Story completion targets', () => {
  it('a result step waits until the evidence column shows every hop (N of N), never on a partial count', () => {
    const steps = Object.fromEntries(buildSteps().map((step) => [step.key, step]));
    document.body.innerHTML = '<span data-testid="evidence-count">3 of 9 hops</span>';
    const original = HTMLElement.prototype.getClientRects;
    HTMLElement.prototype.getClientRects = function () { return [{ width: 10, height: 10 }]; };
    try {
    expect(steps.read_result.target()).toBeNull();
    document.body.innerHTML = '<span data-testid="evidence-count">9 of 9 hops</span>';
    expect(steps.read_result.target()).not.toBeNull();
    document.body.innerHTML = '<div data-testid="beat"></div><span data-testid="evidence-count">5 of 5 hops</span>';
    expect(steps.approve_result.target()).toBeNull();
    } finally { HTMLElement.prototype.getClientRects = original; document.body.innerHTML = ''; }
  });
});
