import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import TopMenu, { applyFontSize } from './top-menu/TopMenu.jsx';
import ModeModal from './mode-modal/ModeModal.jsx';
import StoryToggle, { readView, storyKey } from './story/StoryToggle.jsx';
import HelpDialog from './help-dialog/HelpDialog.jsx';
import TalkTrackDialog from './talk-track/TalkTrackDialog.jsx';
import SignInDialog from './signin-dialog/SignInDialog.jsx';
import AgentRunTab from './AgentRunTab.jsx';
import HowItWorks from './HowItWorks.jsx';
import { HELP_SECTIONS, TALK_TRACK } from './helpContent.js';
import { get, post } from './api.js';
import { VERSION } from './version.js';

const StoryRoot = lazy(() => import('./StoryRoot.jsx'));
const SECTIONS = [['agent', 'Agent chat'], ['how', 'How it works']];
export const MODE_LINES = {
  mock: 'Everything is simulated: the agent, the gateway, the tools and the face check (two buttons; approvals signed by a lab-made key, labelled mock-issued). Nothing leaves this machine.',
  real: 'Real: you sign in with PingOne and PingOne Recognize checks your face. The lab’s server verifies the signed result. The agent, the policy and the tools stay simulated. The scanner talks to Recognize and its CDN; its log call to Datadog is refused.',
};

export default function App() {
  const [info, setInfo] = useState(null);
  const [session, setSession] = useState(null);
  const [source, setSource] = useState(null);
  const [pack, setPack] = useState('airlines');
  const [chips, setChips] = useState([]);
  const [section, setSection] = useState(() => (SECTIONS.some(([id]) => id === location.hash.slice(1)) ? location.hash.slice(1) : 'agent'));
  const [resetKey, setResetKey] = useState(0);
  const [theme, setTheme] = useState(() => localStorage.getItem('rcg-theme') || 'auto');
  const [fontSize, setFontSize] = useState('M');
  const [presenter, setPresenter] = useState(false);
  const [help, setHelp] = useState(false);
  const [talk, setTalk] = useState(false);
  const [signinOpen, setSigninOpen] = useState(false);
  const [error, setError] = useState('');
  const [storyOn, setStoryOn] = useState(() => readView('rcg') === 'story');
  const [storyKeyValue, setStoryKeyValue] = useState(0);
  const [runHops, setRunHops] = useState([]);
  const storyActive = useRef(storyOn);
  const enterStory = useRef(() => {});

  const loadSession = useCallback(async () => { const r = await get('/api/session'); if (r.ok) setSession(r.data); }, []);
  const load = useCallback(async () => {
    const r = await get('/api/info');
    if (!r.ok) { setError(r.data.message); return; }
    setInfo(r.data); setSource(r.data.source); setPack(r.data.pack); setChips(r.data.chips);
    await loadSession();
  }, [loadSession]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (theme === 'auto') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme; localStorage.setItem('rcg-theme', theme); }, [theme]);
  useEffect(() => { applyFontSize(fontSize); }, [fontSize]);
  useEffect(() => { const key = (e) => { if (e.altKey && e.key.toLowerCase() === 'p') setPresenter((o) => !o); if (e.key === 'Escape') setPresenter(false); }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, []);

  const go = (id) => { setSection(id); history.replaceState(null, '', `#${id}`); };
  const goFromMenu = (id) => { go(id); const menu = document.querySelector('[data-testid="menu-button"]'); if (menu?.getAttribute('aria-expanded') === 'true') menu.click(); };
  const afterChange = async () => { setRunHops([]); setResetKey((n) => n + 1); setError(''); await load(); };
  const mode = async (value) => { const r = await post('/api/mode', { source: value }); if (r.ok) await afterChange(); else setError(r.data.message); };
  const reset = async () => { const r = await post('/api/reset'); if (r.ok) { await afterChange(); window.dispatchEvent(new Event('rcg:reset')); } else setError(r.data.message); };
  const changePack = async (value) => { const r = await post('/api/pack', { pack: value }); if (r.ok) { setPack(r.data.pack); setChips(r.data.chips); setRunHops([]); setResetKey((n) => n + 1); } else setError(r.data.message); };
  const signIn = async ({ username, password }) => {
    window.dispatchEvent(new Event('rcg:run-start'));
    let ok = false;
    try {
      const r = await post('/api/signin', source === 'real' ? { username, password } : {});
      if (!r.ok) throw new Error(r.data.message || 'Sign-in failed.');
      ok = true;
      // Signed in from the Menu sheet (narrow screens, or Story): close the sheet so the chat is in view.
      const menu = document.querySelector('[data-testid="menu-button"]'); if (menu?.getAttribute('aria-expanded') === 'true') menu.click();
      setResetKey((n) => n + 1);
      await loadSession();
    } finally { window.dispatchEvent(new CustomEvent('rcg:run-end', { detail: { ok } })); }
  };
  const signOut = async () => { await post('/api/signout'); setResetKey((n) => n + 1); await loadSession(); };
  const openSignIn = () => setSigninOpen(true);

  useEffect(() => { const choose = (e) => { if (e.detail?.on === true) enterStory.current(); }; window.addEventListener('story:view', choose); return () => window.removeEventListener('story:view', choose); }, []);
  const toggleStory = useCallback((on) => {
    const leaving = storyActive.current && !on;
    storyActive.current = on; setStoryOn(on);
    if (!leaving) return;
    try { localStorage.setItem(storyKey('rcg'), 'demo'); } catch { /* storage blocked */ }
    setStoryKeyValue((n) => n + 1);
    const url = new URL(window.location.href); url.searchParams.delete('story');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);
  // The walk-through is Mock: entering it in Real switches the lab to Mock, visibly (the header shows Mock).
  useEffect(() => { if (storyOn && source === 'real') mode('mock'); }, [storyOn, source]); // eslint-disable-line react-hooks/exhaustive-deps
  enterStory.current = () => { try { localStorage.setItem(storyKey('rcg'), 'story'); } catch { /* storage blocked */ } storyActive.current = true; setStoryOn(true); setStoryKeyValue((n) => n + 1); };

  const realHint = info?.realAvailable === false ? `Real is not set up. Missing: ${info.realMissing?.join(', ') || 'settings'}. ${info.realHelp || ''}` : 'Real: PingOne sign-in and a PingOne Recognize face check.';
  const user = session?.user;
  const subject = user ? `${user.name || user.sub}${user.simulated ? ' (simulated)' : ''}` : null;
  const navigation = <>
    <nav className="shell-nav shell-bar__nav" aria-label="Sections">{SECTIONS.map(([id, label]) => <a href={`#${id}`} key={id} aria-current={section === id ? 'page' : undefined} onClick={(e) => { e.preventDefault(); goFromMenu(id); }}>{label}</a>)}</nav>
    <div className="app-story-mobile"><StoryToggle key={`mobile-${storyKeyValue}`} prefix="rcg" onChange={toggleStory} /></div>
    {/* Below 600px the bar has no room for sign-in, so the sheet carries it. */}
    <div className="app-signin">{user
      ? <>Signed in as <strong>{subject}</strong> <button type="button" onClick={signOut} data-testid="sheet-sign-out">Sign out</button></>
      : <button type="button" className="primary" onClick={openSignIn} data-testid="sheet-sign-in">Sign in</button>}</div>
    {/* The story pack lives in the Menu sheet (as cimd-LAB's verticals), keeping the bar to one row. */}
    <label className="app-pack">Story pack
      <select data-testid="pack-select" value={pack} onChange={(e) => changePack(e.target.value)}>{(info?.packs ?? []).map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select>
    </label>
  </>;
  return (
    <div className={`app ${presenter ? 'presenter' : ''}`}>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="shell-bar">
        <div className="shell-brand"><span className="brand-mark" aria-hidden="true">◆</span><span className="shell-brand__text"><h1>Face approval for agent actions</h1><span className="shell-brand__tag">PingOne Recognize</span></span></div>
        <TopMenu mode={{ value: source === 'real' ? 'real' : 'mock', onChange: (v) => { if (!storyOn) mode(v); }, realAvailable: info ? info.realAvailable : null, realHint }}
          theme={{ value: theme, onChange: setTheme }} fontSize={{ value: fontSize, onChange: setFontSize }}
          present={{ active: presenter, onToggle: () => setPresenter((o) => !o), label: 'Present (Alt+P)' }} talkTrack={{ active: talk, onToggle: () => setTalk((o) => !o) }}
          help={{ onClick: () => setHelp(true) }} version={`v${VERSION}`} onReset={reset} shelf
          showSignIn signedIn={{ subject, onSignIn: openSignIn, onSignOut: signOut }}
          extra={<StoryToggle key={storyKeyValue} prefix="rcg" onChange={toggleStory} />}>{navigation}</TopMenu>
      </header>
      {error && <div className="page-error notice" data-tone="error" role="alert"><p className="notice__body">{error}</p></div>}
      <main id="main">
        {section === 'agent' && source && <AgentRunTab pack={pack} source={source} chips={chips} misuses={info?.misuses ?? {}} signedIn={Boolean(user)} onSignIn={openSignIn} resetKey={resetKey} onRun={setRunHops} />}
        {section === 'how' && <HowItWorks source={source} info={info} />}
      </main>
      <footer className="lab-footer">Scripted agent · lab rules · {source === 'real' ? 'Real PingOne sign-in and Recognize face check; agent, policy and tools simulated' : 'everything simulated'} · the lab’s server stands in for the gateway</footer>
      <ModeModal mode={source} suppress={storyOn} storageKey="rcg-mode" lines={MODE_LINES} />
      <SignInDialog isOpen={signinOpen} onClose={() => setSigninOpen(false)} onSignIn={signIn} title={source === 'real' ? 'Log in with PingOne' : 'Log in (Mock)'} submitLabel="Log in" usernameLabel={source === 'real' ? 'Username' : 'Simulated username (anything works)'} storageKey="rcg-signin">
        <p className="muted">{source === 'real'
          ? <>pi.flow: the password goes to PingOne once and is never stored or shown. {session?.realSigninUser ? `The demo user is ${session.realSigninUser}.` : ''}</>
          : 'Mock stays simulated: Log in uses Emma Hartley’s lab persona. Nothing is sent to PingOne.'}</p>
      </SignInDialog>
      <HelpDialog isOpen={help} onClose={() => setHelp(false)} sections={HELP_SECTIONS} storageKey="rcg-help" />
      <TalkTrackDialog isOpen={talk || presenter} onClose={() => { setTalk(false); setPresenter(false); }} talk={TALK_TRACK} storageKey="rcg-talk" />
      {storyOn && <Suspense fallback={<p role="status">Loading story…</p>}><StoryRoot section={section} go={goFromMenu} hops={runHops} onExit={() => toggleStory(false)} /></Suspense>}
    </div>
  );
}
