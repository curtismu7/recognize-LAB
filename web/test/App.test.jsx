import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App, { MODE_LINES } from '../src/App.jsx';
import FX from './fixtures/mock-run.json';

vi.mock('../src/StoryRoot.jsx', () => ({ default: ({ go }) => <div data-testid="story-root"><button onClick={() => go('how')}>Story advance</button></div> }));

const reply = (data, status = 200) => Promise.resolve({ ok: status < 400, status, json: async () => data });
function server({ info = FX.info, user = null, chat = { question: 'Itinerary ready.', madeCall: true, hops: FX.read.hops, runId: 'run-1', runTitle: 'Read the itinerary' } } = {}) {
  const state = { user, calls: [] };
  vi.spyOn(globalThis, 'fetch').mockImplementation((path, options = {}) => {
    const body = options.body ? JSON.parse(options.body) : undefined;
    state.calls.push({ path, body });
    if (path === '/api/info') return reply(info);
    if (path === '/api/session') return reply({ source: info.source, signedIn: Boolean(state.user), user: state.user, runs: [], hold: null, canReuse: false, realSigninUser: info.source === 'real' ? 'emma.real' : null });
    if (path === '/api/signin') { state.user = FX.signin.user; return reply(FX.signin); }
    if (path === '/api/signout') { state.user = null; return reply({ signedIn: false }); }
    if (path === '/api/chat') return reply(chat);
    if (path === '/api/mode') { info = { ...info, source: body.source }; return reply({ source: body.source }); }
    if (path === '/api/reset') return reply({ reset: true, source: info.source });
    if (path === '/api/recognize/jwks') return reply({ label: 'mock-issued key set', keys: [] });
    return reply({});
  });
  return state;
}
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });
afterEach(() => { vi.restoreAllMocks(); });

describe('application shell', () => {
  it('names the demo, opens on the Mock pop-up, and explains why Real is off', async () => {
    server();
    render(<App />);
    expect(screen.getByRole('heading', { level: 1, name: 'Face approval for agent actions' })).toBeInTheDocument();
    expect(await screen.findByTestId('mode-modal')).toHaveTextContent('Nothing leaves this machine.');
    await waitFor(() => expect(screen.getByTestId('mode-real')).toHaveAttribute('aria-disabled', 'true'));
    expect(screen.getByTestId('mode-real')).toHaveAttribute('title', expect.stringContaining('RECOGNIZE_'));
    expect(screen.getByRole('link', { name: 'Agent chat' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('heading', { level: 2, name: 'Agent chat and evidence' })).toBeInTheDocument();
  });

  it('the Real pop-up says exactly which parts are real', () => {
    expect(MODE_LINES.real).toContain('PingOne Recognize checks your face');
    expect(MODE_LINES.real).toContain('The agent, the policy and the tools stay simulated.');
    expect(MODE_LINES.mock).toContain('Nothing leaves this machine.');
  });

  it('Mock: an agent sign-in request opens the shared dialog and explicit login submits an empty object', async () => {
    sessionStorage.setItem('rcg-mode-seen-mock', '1');
    const state = server({ chat: { question: 'Please sign in first (Sign in, at the top).', madeCall: false, signinNeeded: true } });
    render(<App />);
    fireEvent.change(await screen.findByTestId('wtt-select'), { target: { value: 'all-0' } });
    await waitFor(() => expect(state.calls.filter((call) => call.path === '/api/chat')).toHaveLength(1), { timeout: 4000 });
    const dialog = await screen.findByTestId('signin-dialog');
    expect(dialog).toHaveTextContent('Mock stays simulated');
    const answer = await screen.findByTestId('turn-answer-text');
    expect(answer).toHaveClass('turn--error');
    expect(answer).toHaveAttribute('role', 'alert');
    expect(state.calls.filter((call) => call.path === '/api/signin')).toHaveLength(0);
    fireEvent.change(screen.getByTestId('signin-username'), { target: { value: 'Any simulated name' } });
    fireEvent.submit(screen.getByTestId('signin-submit').closest('form'));
    await waitFor(() => expect(state.calls.find((call) => call.path === '/api/signin')?.body).toEqual({}));
    await waitFor(() => expect(screen.queryByTestId('signin-dialog')).not.toBeInTheDocument());
  });

  it('Real: an agent sign-in request opens the shared dialog and submits the entered credentials', async () => {
    const info = { ...FX.info, source: 'real', realMode: true, blockReal: false };
    sessionStorage.setItem('rcg-mode-seen-real', '1');
    const state = server({ info, chat: { question: 'Please sign in first.', madeCall: false, signinNeeded: true } });
    render(<App />);
    fireEvent.change(await screen.findByTestId('wtt-select'), { target: { value: 'all-0' } });
    await waitFor(() => expect(state.calls.filter((call) => call.path === '/api/chat')).toHaveLength(1), { timeout: 4000 });
    await screen.findByTestId('signin-dialog');
    fireEvent.change(screen.getByTestId('signin-username'), { target: { value: 'demo.user' } });
    fireEvent.change(screen.getByTestId('signin-password'), { target: { value: 'test-only-password' } });
    fireEvent.submit(screen.getByTestId('signin-submit').closest('form'));
    await waitFor(() => expect(state.calls.find((call) => call.path === '/api/signin')?.body).toEqual({ username: 'demo.user', password: 'test-only-password' }));
    await waitFor(() => expect(screen.queryByTestId('signin-dialog')).not.toBeInTheDocument());
  });

  it('Mock: Log in opens the shared dialog, and submission uses the simulated persona', async () => {
    sessionStorage.setItem('rcg-mode-seen-mock', '1');
    const state = server();
    render(<App />);
    fireEvent.click(await screen.findByTestId('sign-in'));
    const dialog = await screen.findByTestId('signin-dialog');
    expect(dialog).toHaveTextContent('Mock stays simulated');
    const submit = screen.getByTestId('signin-submit');
    expect(submit).toHaveTextContent('Log in');
    expect(submit).toHaveClass('primary');
    expect(state.calls.filter((c) => c.path === '/api/signin')).toHaveLength(0);
    fireEvent.change(screen.getByTestId('signin-username'), { target: { value: 'Any simulated name' } });
    fireEvent.click(submit);
    await waitFor(() => expect(state.calls.some((c) => c.path === '/api/signin')).toBe(true));
    expect(state.calls.find((c) => c.path === '/api/signin').body).toEqual({});
    expect(await screen.findByTestId('who')).toHaveTextContent('Emma Hartley (simulated)');
    await waitFor(() => expect(screen.queryByTestId('signin-dialog')).toBeNull());
  });

  it('signing in from the Menu sheet closes the sheet so the chat is in view', async () => {
    sessionStorage.setItem('rcg-mode-seen-mock', '1');
    server();
    render(<App />);
    const menu = await screen.findByTestId('menu-button');
    fireEvent.click(menu);
    expect(menu).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click((await screen.findAllByTestId('sheet-sign-in')).at(-1));
    await screen.findByTestId('signin-dialog');
    fireEvent.change(screen.getByTestId('signin-username'), { target: { value: 'Any simulated name' } });
    fireEvent.click(screen.getByTestId('signin-submit'));
    await waitFor(() => expect(menu).toHaveAttribute('aria-expanded', 'false'));
  });

  it('Real: Sign in opens the PingOne dialog and never pre-fills a password', async () => {
    sessionStorage.setItem('rcg-mode-seen-real', '1');
    server({ info: { ...FX.info, source: 'real', realAvailable: true, realMissing: [] } });
    render(<App />);
    fireEvent.click(await screen.findByTestId('sign-in'));
    const dialog = await screen.findByTestId('signin-dialog');
    expect(dialog).toHaveTextContent('Log in with PingOne');
    expect(dialog).toHaveTextContent('The demo user is emma.real.');
    const password = screen.getByTestId('signin-password');
    expect(password).not.toBeNull();
    expect(password.value).toBe('');
  });

  it('How it works lists the check in order and shows the mock key set', async () => {
    sessionStorage.setItem('rcg-mode-seen-mock', '1');
    server();
    render(<App />);
    fireEvent.click(await screen.findByRole('link', { name: 'How it works' }));
    const steps = await screen.findByTestId('how-steps');
    expect(steps.querySelectorAll('li')).toHaveLength(10);
    expect(steps).toHaveTextContent('The face belongs to the signed-in person');
    expect(await screen.findByTestId('how-jwks')).toHaveTextContent('mock-issued');
  });

  it('Reset asks the server and keeps the page usable', async () => {
    sessionStorage.setItem('rcg-mode-seen-mock', '1');
    const state = server();
    render(<App />);
    fireEvent.click(await screen.findByTestId('reset'));
    await waitFor(() => expect(state.calls.some((c) => c.path === '/api/reset')).toBe(true));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Story is Mock: entering it from Real switches the lab to Mock', async () => {
    localStorage.setItem('rcg.story.view', 'story');
    const state = server({ info: { ...FX.info, source: 'real', realAvailable: true, realMissing: [] } });
    render(<App />);
    await screen.findByTestId('story-root');
    await waitFor(() => expect(state.calls.find((c) => c.path === '/api/mode')?.body).toEqual({ source: 'mock' }));
    expect(document.querySelector('[data-testid="mode-modal"]')).toBeNull();
  });
});
