import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AgentRunTab, { outcomeOf, tracesOf } from '../src/AgentRunTab.jsx';
// Answers recorded from the real server in Mock (scripts/capture-web-fixtures.mjs); JWTs are replaced by a placeholder.
import FX from './fixtures/mock-run.json';

const CHIPS = FX.info.chips;
const MISUSES = FX.info.misuses;
const reply = (data, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => data });

// A fetch that answers like the server, from the recorded fixtures; overrides win.
function server(overrides = {}) {
  const calls = [];
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((path, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : undefined;
    calls.push({ path, body });
    for (const [match, answer] of Object.entries(overrides)) if (path.includes(match)) return typeof answer === 'function' ? answer(path, body) : reply(answer);
    if (path.startsWith('/api/run-observability')) return reply({ record: null, message: 'No matching run in this workspace yet.' });
    if (path === '/api/session') return reply({ runs: [], hold: null, canReuse: false });
    if (path === '/api/chat') {
      if (/itinerary/.test(body.prompt)) return reply(FX.read);
      if (/miles/.test(body.prompt)) return reply(FX.held2);
      if (/3,000/.test(body.prompt)) return reply(FX.refused);
      return reply(FX.held);
    }
    if (path.endsWith('/misuse')) return reply(FX.misuse);
    if (path.endsWith('/face')) return reply(body.match ? FX.approved : FX.nomatch);
    if (path.endsWith('/deny')) return reply(FX.denied);
    return reply({});
  });
  return { spy, calls };
}
const renderTab = (props = {}) => render(<AgentRunTab pack="airlines" source="mock" chips={CHIPS} misuses={MISUSES} signedIn resetKey={0} {...props} />);
const pick = (text) => fireEvent.change(screen.getByTestId('wtt-select'), { target: { value: `all-${CHIPS.indexOf(text)}` } });
const beat = () => screen.findByTestId('beat', {}, { timeout: 8000 });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe('one prompt chooser, fill and send, typed sends', () => {
  it('has no Try one chips; a pick is visible in the box before exactly one send', async () => {
    vi.useFakeTimers();
    const { calls } = server();
    renderTab();
    expect(screen.queryByTestId('wtt')).toBeNull();
    expect(screen.queryByText('Try one')).toBeNull();
    expect(screen.getByRole('combobox', { name: 'All prompts' })).toBeInTheDocument();
    const prompt = CHIPS[0];
    pick(prompt);
    expect(screen.getByTestId('composer-input')).toHaveValue(prompt);
    expect(calls.filter((c) => c.path === '/api/chat')).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(599));
    expect(calls.filter((c) => c.path === '/api/chat')).toHaveLength(0);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(calls.filter((c) => c.path === '/api/chat')).toHaveLength(1);
    expect(calls.find((c) => c.path === '/api/chat').body.prompt).toBe(prompt);
    await act(async () => { await vi.runAllTimersAsync(); });
    expect(calls.filter((c) => c.path === '/api/chat')).toHaveLength(1);
  });

  it.each(['change', 'clear'])('editing or clearing the picked prompt cancels the send (%s)', async (how) => {
    vi.useFakeTimers();
    const { calls } = server();
    renderTab();
    pick(CHIPS[0]);
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: how === 'clear' ? '' : 'Show my itinerary instead' } });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(calls.filter((c) => c.path === '/api/chat')).toHaveLength(0);
  });

  it.each([{ key: 'Enter', name: 'Enter' }, { key: null, name: 'Send' }])('typed text goes only on $name and returns the read result', async ({ key, name }) => {
    const { calls } = server();
    renderTab();
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'Show my itinerary' } });
    expect(calls.filter((c) => c.path === '/api/chat')).toHaveLength(0);
    if (key) {
      const input = screen.getByTestId('composer-input');
      fireEvent.keyDown(input, { key });
      // jsdom has no implicit single-line form submission on Enter; the browser pass exercises the native key.
      fireEvent.submit(input.closest('form'));
    } else fireEvent.click(screen.getByTestId('composer-send'));
    await waitFor(() => expect(calls.filter((c) => c.path === '/api/chat')).toHaveLength(1));
    expect(calls.find((c) => c.path === '/api/chat').body.prompt).toBe('Show my itinerary');
    await waitFor(() => expect(screen.getAllByTestId('turn-answer-text').at(-1)).toHaveTextContent('Flight PGA 104'));
    expect(screen.getAllByTestId('turn-answer-text').at(-1)).not.toHaveTextContent(/^I ran it/);
  });

  it('text with no use case returns the agent question, not an unrelated default action', async () => {
    const { calls } = server();
    server({ '/api/chat': { question: 'Which would you like?', madeCall: false } });
    renderTab();
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'Tell me a story' } });
    fireEvent.click(screen.getByTestId('composer-send'));
    await waitFor(() => expect(screen.getAllByTestId('turn-answer-text').at(-1)).toHaveTextContent('Which would you like?'));
    expect(calls.filter((c) => c.path === '/api/chat')).toHaveLength(0);
  });
});

describe('agent chat with face approval (Mock)', () => {
  it('runs a read with no approval and draws the standard cast', async () => {
    const { calls } = server();
    renderTab();
    expect(screen.getByText(/What would you like to do/)).toBeInTheDocument();
    pick("What's on my itinerary?");
    await waitFor(() => expect(calls.some((c) => c.path === '/api/chat' && c.body.prompt === "What's on my itinerary?")).toBe(true));
    await waitFor(() => expect(screen.getAllByTestId('turn-answer-text').at(-1)).toHaveTextContent(/^Done: your itinerary/), { timeout: 8000 });
    expect(screen.getByTestId('steps-switch')).not.toBeChecked();
    await screen.findByTestId('agent-api-call');
    const svg = await screen.findByTestId('sequence-svg');
    for (const actor of ['browser', 'agent', 'gateway', 'mcp']) expect(svg.querySelector(`[data-actor="${actor}"]`), actor).not.toBeNull();
    expect(screen.queryByTestId('beat')).toBeNull();
  });

  it('holds a $480 refund on a Beat with the simulated face buttons, the call details and the misuse panel', async () => {
    server();
    renderTab();
    pick('Refund my cancelled flight, $480');
    const card = await beat();
    expect(within(card).getByTestId('beat-face-match')).toHaveTextContent('Face matches (simulated)');
    expect(within(card).getByTestId('beat-face-nomatch')).toBeInTheDocument();
    expect(within(card).getByTestId('beat-deny')).toBeInTheDocument();
    expect(within(card).getByTestId('hold-details')).toHaveTextContent('issue_refund');
    expect(within(card).getByTestId('hold-details')).toHaveTextContent('480');
    expect(within(card).getByTestId('hold-details')).toHaveTextContent('passenger-chat-agent');
    for (const kind of Object.keys(MISUSES)) expect(within(card).getByTestId(`misuse-${kind}`)).toBeInTheDocument();
    expect(within(card).getByTestId('misuse-reuse')).toHaveAttribute('aria-disabled', 'true');
    expect(screen.queryByTestId('face-dialog')).toBeNull();
  });

  it('a misuse is refused on its field and the call stays held', async () => {
    const { calls } = server();
    renderTab();
    pick('Refund my cancelled flight, $480');
    const card = await beat();
    fireEvent.click(within(card).getByTestId('misuse-changed_call'));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/misuse') && c.body.kind === 'changed_call')).toBe(true));
    expect(await screen.findByTestId('misuse-results')).toHaveTextContent('Refused: fields');
    expect(screen.getByTestId('beat')).toBeInTheDocument();
  });

  it('no match says nothing was signed; a match runs the call once and closes the card', async () => {
    const { calls } = server();
    renderTab();
    pick('Refund my cancelled flight, $480');
    const card = await beat();
    fireEvent.click(within(card).getByTestId('beat-face-nomatch'));
    expect(await screen.findByTestId('beat-message')).toHaveTextContent('did not match, so nothing was signed');
    fireEvent.click(within(screen.getByTestId('beat')).getByTestId('beat-face-match'));
    await waitFor(() => expect(screen.queryByTestId('beat')).toBeNull(), { timeout: 8000 });
    expect(calls.filter((c) => c.path.endsWith('/face') && c.body.match === true)).toHaveLength(1);
    await waitFor(() => expect(screen.getAllByTestId('turn-answer-text').at(-1)).toHaveTextContent(/You approved it with your face/), { timeout: 8000 });
    await waitFor(() => expect(screen.getByTestId('evidence-column')).toHaveTextContent('You approved it with a face check, so it ran.'), { timeout: 8000 });
  });

  it('Deny ends the hold and the agent says the call did not run', async () => {
    server();
    renderTab();
    pick('Send 20,000 miles to my brother');
    fireEvent.click(within(await beat()).getByTestId('beat-deny'));
    await waitFor(() => expect(screen.queryByTestId('beat')).toBeNull(), { timeout: 8000 });
    await waitFor(() => expect(screen.getAllByTestId('turn-answer-text').at(-1)).toHaveTextContent(/you denied it/), { timeout: 8000 });
  });

  it('a superseded or busy answer shows the server’s words and keeps the card honest', async () => {
    server({ '/face': () => reply({ error: 'superseded', message: 'The held call changed while the approval was checked (denied, lapsed, reset or a new chat). Nothing ran.' }, 409) });
    renderTab();
    pick('Refund my cancelled flight, $480');
    fireEvent.click(within(await beat()).getByTestId('beat-face-match'));
    expect(await screen.findByTestId('beat-message')).toHaveTextContent('Nothing ran.');
  });

  it('signed out: the card says to sign in first', async () => {
    server();
    renderTab({ signedIn: false });
    pick('Refund my cancelled flight, $480');
    expect(await beat()).toHaveTextContent('Sign in first');
  });
});

describe('review fixes (step 2)', () => {
  it('a reload with a hold pending shows the held call again, so it can still be answered', async () => {
    const { calls } = server({ '/api/session': { runs: [FX.held.run], hold: FX.held.hold, canReuse: false } });
    renderTab();
    const card = await beat();
    expect(within(card).getByTestId('hold-details')).toHaveTextContent('480');
    fireEvent.click(within(card).getByTestId('beat-deny'));
    await waitFor(() => expect(calls.some((c) => c.path.endsWith('/deny'))).toBe(true));
  });

  it.each(['mock', 'real'])('a %s send while signed out opens Log in and reports an error, never signing in for the person', async (source) => {
    const onSignIn = vi.fn();
    const { calls } = server({ '/api/chat': { question: 'Please sign in first. The face approval is tied to the person who is signed in.', madeCall: false, signinNeeded: true } });
    renderTab({ source, signedIn: false, onSignIn });
    pick('Refund my cancelled flight, $480');
    const error = await screen.findByRole('alert');
    expect(error).toHaveTextContent('Please sign in first');
    expect(error).toHaveClass('turn--error');
    expect(onSignIn).toHaveBeenCalledTimes(1);
    expect(calls.filter((c) => c.path === '/api/signin')).toHaveLength(0);
    expect(screen.getByTestId('agent-status')).toHaveTextContent('Refused');
    expect(screen.getByTestId('agent-status')).not.toHaveTextContent('Done');
  });

  it('an HTTP failure without a server message says the request failed without opening Log in', async () => {
    const onSignIn = vi.fn();
    server({ '/api/chat': () => reply({ signinNeeded: true, question: 'Please sign in first.' }, 503) });
    renderTab({ signedIn: false, onSignIn });
    fireEvent.change(screen.getByTestId('composer-input'), { target: { value: 'What is on my itinerary?' } });
    fireEvent.click(screen.getByTestId('composer-send'));
    const error = await screen.findByRole('alert');
    expect(error).toHaveTextContent('The agent request failed. Try again.');
    expect(error).toHaveClass('turn--error');
    expect(onSignIn).not.toHaveBeenCalled();
    expect(screen.getByTestId('agent-status')).toHaveTextContent('Waiting for you');
    expect(screen.getByTestId('agent-status')).not.toHaveTextContent('Refused');
  });

  it('an ordinary question stays informational and does not request Log in', async () => {
    const onSignIn = vi.fn();
    server({ '/api/chat': { question: 'Which would you like?', madeCall: false } });
    renderTab({ signedIn: false, onSignIn });
    pick('Refund my cancelled flight, $480');
    expect(await screen.findByText('Which would you like?')).toBeInTheDocument();
    expect(onSignIn).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each(['false', 'true', 1])('a truthy non-boolean signinNeeded (%s) stays informational', async (signinNeeded) => {
    const onSignIn = vi.fn();
    server({ '/api/chat': { question: 'Please choose an itinerary option.', signinNeeded } });
    renderTab({ signedIn: false, onSignIn });
    pick("What's on my itinerary?");
    expect(await screen.findByText('Please choose an itinerary option.')).toBeInTheDocument();
    expect(onSignIn).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('agent-status')).not.toHaveTextContent('Refused');
  });

  it('a refused answer (4xx) is never shown as Done', async () => {
    server({ '/api/chat': () => reply({ error: 'hold_pending', message: 'Respond to the approval request first.' }, 409) });
    renderTab();
    pick("What's on my itinerary?");
    await waitFor(() => expect(screen.getAllByTestId('turn-answer-text').at(-1)).toHaveTextContent('Respond to the approval request first.'));
    expect(screen.getByTestId('agent-status')).toHaveTextContent('Refused');
    expect(screen.getByTestId('agent-status')).not.toHaveTextContent('Done');
    expect(screen.getAllByTestId('turn-answer-text').at(-1)).toHaveClass('turn--error');
    expect(screen.getAllByTestId('turn-answer-text').at(-1)).toHaveAttribute('role', 'alert');
  });

  it('a misuse the lab rejects says why on the card', async () => {
    server({ '/misuse': () => reply({ error: 'bad_misuse', message: 'kind must be one of the listed misuses.' }, 400) });
    renderTab();
    pick('Refund my cancelled flight, $480');
    fireEvent.click(within(await beat()).getByTestId('misuse-changed_call'));
    expect(await screen.findByTestId('beat-message')).toHaveTextContent('kind must be one of');
  });
});

describe('Real', () => {
  it('offers one Approve with your face button, no misuse panel, and opens the scanner frame for this hold', async () => {
    server();
    renderTab({ source: 'real' });
    pick('Refund my cancelled flight, $480');
    const card = await beat();
    expect(within(card).queryByTestId('beat-face-match')).toBeNull();
    expect(within(card).queryByTestId('misuse')).toBeNull();
    fireEvent.click(within(card).getByTestId('beat-face'));
    const frame = await screen.findByTestId('face-frame');
    expect(frame.getAttribute('src')).toBe(`face-approve.html?hold=${encodeURIComponent(FX.held.hold.id)}`);
    expect(frame).toHaveAttribute('allow', 'camera');
  });
});

describe('verdicts and traces come from the run, not the reply text', () => {
  it('maps statuses to outcomes', () => {
    expect(['read', 'held', 'approved', 'denied', 'refused'].map((k) => outcomeOf((FX[k].run ?? FX[k].run)))).toEqual(['PERMIT', 'HOLD', 'PERMIT', 'DENY', 'DENY']);
    expect(outcomeOf(null)).toBeNull();
  });
  it('lists the policy decision, then every approval presented, with each check step', () => {
    const traces = tracesOf(FX.approved.run);
    expect(traces[0]).toMatchObject({ step: 1, status: 428 });
    expect(traces[0].trace.decisions[0]).toMatchObject({ outcome: 'info', basis: 'checked' });
    const misuse = traces.find((t) => t.title.startsWith('Misuse'));
    expect(misuse.status).toBe(403);
    expect(misuse.trace.decisions.find((d) => d.id === 'fields').outcome).toBe('fail');
    const good = traces.at(-1);
    expect(good.status).toBe(200);
    expect(good.trace.decisions.every((d) => d.outcome === 'pass')).toBe(true);
  });
});
