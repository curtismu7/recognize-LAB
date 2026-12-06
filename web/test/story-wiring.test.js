import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCaptions, parity } from '../../server/src/story/captions.js';
import { STORY_STEPS } from '../src/storyWiring.js';
const captionsPath = resolve(process.cwd(), 'video/captions.md');
describe('Story wording', () => {
  it('uses the required opening header and has exact caption parity', () => {
    const captions = parseCaptions(readFileSync(captionsPath, 'utf8'));
    expect(captions.opening.header).toBe('Face approval for agent actions');
    expect(parity(captions, { steps: STORY_STEPS.filter((s) => s.type === 'bubble').map((s) => s.key), slides: STORY_STEPS.filter((s) => s.type === 'slide').map((s) => s.key) })).toEqual([]);
  });
  it('says what is simulated and never claims the Privilege gateway runs the check', () => {
    const text = readFileSync(captionsPath, 'utf8');
    expect(text).toContain('Everything in this walk-through is simulated.');
    expect(text).toContain('The agent, the policy and the tools stay simulated.');
    expect(text).toContain('The Privilege gateway does not run this check today.');
  });
});

describe('Story sign-in below 1100px (review fix)', () => {
  it('opens the Menu sheet when the bar has no sign-in, then targets and presses the sheet button', async () => {
    document.body.innerHTML = '<button data-testid="menu-button" aria-expanded="false"></button><div class="sheet" hidden><div class="app-signin"><button data-testid="sheet-sign-in">Sign in</button></div></div><span data-testid="sign-in" hidden>Sign in</span>';
    const menu = document.querySelector('[data-testid="menu-button"]');
    const sheet = document.querySelector('.sheet');
    menu.addEventListener('click', () => { menu.setAttribute('aria-expanded', 'true'); sheet.hidden = false; });
    // jsdom has no layout: an element is "rendered" when it and its ancestors are not hidden.
    const real = Element.prototype.getClientRects;
    Element.prototype.getClientRects = function rects() { return this.closest('[hidden]') ? [] : [{ width: 10, height: 10 }]; };
    try {
      const step = STORY_STEPS.find((s) => s.key === 'signin_prompt');
      expect(step.target()).toBeNull();
      await step.before();
      expect(menu.getAttribute('aria-expanded')).toBe('true');
      expect(step.target()).toBe(document.querySelector('[data-testid="sheet-sign-in"]'));
      const pressed = [...document.querySelectorAll(step.prompt.press)].find((e) => e.getClientRects().length);
      expect(pressed).toBe(document.querySelector('[data-testid="sheet-sign-in"]'));
    } finally { Element.prototype.getClientRects = real; document.body.innerHTML = ''; }
  });
});

describe('Story waits for the How it works page (review fix)', () => {
  it('how_intro waits until the tab has drawn its steps before the engine looks for them', async () => {
    const real = Element.prototype.getClientRects;
    Element.prototype.getClientRects = function rects() { return [{ width: 10, height: 10 }]; };
    try {
      const step = STORY_STEPS.find((s) => s.key === 'how_intro');
      expect(typeof step.before).toBe('function');
      setTimeout(() => { document.body.innerHTML = '<ol data-testid="how-steps"><li>x</li></ol>'; }, 120);
      await step.before();
      expect(document.querySelector('[data-testid="how-steps"]')).not.toBeNull();
    } finally { Element.prototype.getClientRects = real; document.body.innerHTML = ''; }
  });
});

