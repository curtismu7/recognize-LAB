const rendered = (element) => element && [...element.getClientRects()].some((rect) => rect.width > 0 && rect.height > 0) ? element : null;
const visible = (selector, doc = document) => [...doc.querySelectorAll(selector)].find(rendered) || null;
// The evidence column has drawn every hop of the run ("N of N hops"): the run's result is on the page.
const complete = (doc = document) => [...doc.querySelectorAll('[data-testid="evidence-count"]')].find((e) => rendered(e) && /^(\d+) of \1 hops$/.test(e.textContent.trim())) || null;
// Resolve when the selector is rendered, or after timeoutMs (the engine then skips the step honestly).
export function appears(selector, { doc = document, timeoutMs = 2000, everyMs = 50 } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const look = () => { if (visible(selector, doc) || Date.now() - started >= timeoutMs) resolve(); else setTimeout(look, everyMs); };
    look();
  });
}
const SIGN_IN = '[data-testid="sign-in"], [data-testid="sheet-sign-in"]';
async function openSheetForSignIn(doc = document) {
  if (visible(SIGN_IN, doc) || visible('[data-testid="who"]', doc)) return;
  const menu = doc.querySelector('[data-testid="menu-button"]');
  if (menu && menu.getAttribute('aria-expanded') !== 'true') { menu.click(); await new Promise((resolve) => setTimeout(resolve, 250)); }
}
// The guided walk-through, in Mock: sign in, a read that runs, a refund that waits for a face, a misuse the check refuses, the
// approval that runs it, and how the check works. Wording lives in video/captions.md (one key per step).
export const STORY_STEPS = [
  { key: 'opening', type: 'slide', tab: 'agent' },
  { key: 'chat_intro', type: 'bubble', trigger: 'load', target: '[data-testid="composer-input"]', tab: 'agent' },
  // Below 1100px the bar has no sign-in slot: the Menu sheet carries it, so open the sheet first (App closes it after sign-in).
  { key: 'signin_prompt', type: 'bubble', trigger: 'load', target: () => visible(SIGN_IN) || visible('[data-testid="who"]') || visible('.app-signin'), prompt: { press: SIGN_IN }, tab: 'agent', before: openSheetForSignIn },
  { key: 'read_prompt', type: 'bubble', trigger: 'load', target: '[data-testid="composer-input"]', prompt: { text: "What's on my itinerary?", press: '[data-testid="composer-send"]' }, tab: 'agent' },
  { key: 'read_result', type: 'bubble', trigger: 'frame', target: () => complete(), tab: 'agent' },
  { key: 'hold_prompt', type: 'bubble', trigger: 'load', target: '[data-testid="composer-input"]', prompt: { text: 'Refund my cancelled flight, $480', press: '[data-testid="composer-send"]' }, tab: 'agent' },
  { key: 'hold_result', type: 'bubble', trigger: 'frame', target: '[data-testid="beat"]', tab: 'agent' },
  { key: 'misuse_prompt', type: 'bubble', trigger: 'frame', target: '[data-testid="misuse-changed_call"]', prompt: { press: '[data-testid="misuse-changed_call"]' }, tab: 'agent', before: async () => { const d = document.querySelector('[data-testid="misuse"]'); if (d) d.open = true; } },
  { key: 'misuse_result', type: 'bubble', trigger: 'frame', target: '[data-testid="misuse-results"]', tab: 'agent' },
  { key: 'approve_prompt', type: 'bubble', trigger: 'frame', target: '[data-testid="beat-face-match"]', prompt: { press: '[data-testid="beat-face-match"]' }, tab: 'agent' },
  { key: 'approve_result', type: 'bubble', trigger: 'frame', target: () => (visible('[data-testid="beat"]') ? null : complete()), tab: 'agent' },
  // The tab switch re-renders on React's next frame; wait for the page before the engine looks for the target (else it skips).
  { key: 'how_intro', type: 'bubble', trigger: 'load', target: '[data-testid="how-steps"]', tab: 'how', before: () => appears('[data-testid="how-steps"]') },
  { key: 'closing', type: 'slide', tab: 'agent' },
];
export function createHost(options) {
  if (!options || typeof options !== 'object' || !options.win || !options.doc) throw new TypeError('Story host requires its browser window and document.');
  const { go, hops = () => [], win, doc } = options;
  const listeners = new Set(); const waiters = new Set(); const timers = new Set(); let starts = 0; let ends = 0; let lastCompletion = null;
  const start = () => { starts++; listeners.forEach((fn) => fn()); };
  const end = (event) => { ends++; lastCompletion = event.detail?.ok === true ? { ok: true } : { ok: false, reason: 'The run failed, so Story will not show a success caption.' }; listeners.forEach((fn) => fn()); waiters.forEach((resolve) => resolve(lastCompletion)); waiters.clear(); };
  const reset = () => { ends++; lastCompletion = { ok: false, reason: 'The page was reset.' }; listeners.forEach((fn) => fn()); waiters.forEach((resolve) => resolve(lastCompletion)); waiters.clear(); };
  win.addEventListener('rcg:run-start', start); win.addEventListener('rcg:run-end', end); win.addEventListener('rcg:reset', reset);
  return { mode: () => 'mock', query: (selector) => visible(selector, doc), mark: () => ({ starts, ends }), runStarted: (mark) => starts > mark.starts, runInFlight: () => starts > ends, onRun: (fn) => { listeners.add(fn); return () => listeners.delete(fn); }, waitForRun: (mark, timeout) => new Promise((resolve) => { if (ends > mark.ends) return resolve(lastCompletion || { ok: false, reason: 'The run did not finish.' }); const timer = setTimeout(() => resolve({ ok: false, reason: 'The run did not finish.' }), timeout); timers.add(timer); waiters.add((value) => { clearTimeout(timer); timers.delete(timer); resolve(value); }); }), prefill: (step) => { if (step.prompt?.text) { const input = doc.querySelector('[data-testid="composer-input"]'); const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set; setter?.call(input, step.prompt.text); input?.dispatchEvent(new Event('input', { bubbles: true })); } }, send: (step) => { const selector = step.prompt?.press; if (selector) visible(selector, doc)?.click(); }, switchTab: go, runHops: hops, headerBottom: () => { const header = doc.querySelector('header'); return Math.max(0, header ? header.getBoundingClientRect().bottom : 0); }, dispose: () => { win.removeEventListener('rcg:run-start', start); win.removeEventListener('rcg:run-end', end); win.removeEventListener('rcg:reset', reset); timers.forEach(clearTimeout); } };
}
export function buildSteps() { return STORY_STEPS.map((step) => ({ ...step, ...(step.trigger === 'frame' ? { frameTimeoutMs: 15000 } : {}) })); }
