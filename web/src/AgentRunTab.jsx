import { useCallback, useEffect, useRef, useState } from 'react';
import AgentColumn from './agent-run/AgentColumn.jsx';
import AgentRunLayout from './agent-run/AgentRunLayout.jsx';
import EvidenceColumn from './agent-run/EvidenceColumn.jsx';
import Beat from './agent-run/Beat.jsx';
import useRevealedHops from './agent-run/useRevealedHops.js';
import { nowOf } from './agent-run/nowLine.js';
import Json from './components/JsonPane.jsx';
import GatewayTrace from './gateway-trace/GatewayTrace.jsx';
import RunObservabilityPanel from './RunObservabilityPanel.jsx';
import FaceDialog from './FaceDialog.jsx';
import AgentSignInTurn from './AgentSignInTurn.jsx';
import './gateway-trace/gateway-trace.css';
import { get, post } from './api.js';
import graph from './diagram-data.js';

export const CAST = ['browser', 'agent', 'gateway', 'authorize', 'hitl', 'mcp'];
const BEAT_STEPS = ['Request', 'Policy', 'Face check', 'Signature and binding', 'Runs'];
const MOCK_THINK_MS = 900;
const AGENT = { airlines: 'PingAir travel assistant', finance: 'Example Bank account assistant', health: 'Example Health care assistant', retail: 'Example Retail order assistant' };
const fmt = (v) => (typeof v === 'number' ? v.toLocaleString('en-US') : String(v));

// The verdict of a run, read from the server's run status (never from the reply text).
export function outcomeOf(run) {
  if (!run) return null;
  return { allowed: 'PERMIT', approved: 'PERMIT', held: 'HOLD', refused: 'DENY', denied: 'DENY', lapsed: 'DENY' }[run.status] ?? null;
}
const OUTCOME_TO_STATUS = { allowed: 200, approved: 200, held: 428, refused: 403, denied: 403, lapsed: 403 };

// The lab gateway's decisions as GatewayTrace exchanges: the policy decision, then every approval presented to it (good or misuse).
export function tracesOf(run) {
  if (!run) return [];
  const out = [{ step: 1, title: `Policy: ${run.call.tool}`, status: run.status === 'held' || run.holdId ? 428 : OUTCOME_TO_STATUS[run.status], trace: { source: 'mock', request: { method: 'POST', url: '/mock-gateway/mcp', body: { tool: run.call.tool, arguments: run.call.args } }, response: { status: run.holdId ? 428 : OUTCOME_TO_STATUS[run.status], body: { effect: run.decision.effect, rule: run.decision.rule } }, decisions: [{ id: run.decision.rule, label: `Lab rule ${run.decision.rule}`, outcome: run.decision.effect === 'permit' ? 'pass' : run.decision.effect === 'hold' ? 'info' : 'fail', basis: 'checked', evidence: run.decision.reason }] } }];
  (run.attempts ?? []).filter((a) => a.check).forEach((a, i) => {
    out.push({ step: i + 2, title: a.misuse ? `Misuse: ${a.label}` : a.real ? 'Face approval (REAL Recognize result)' : 'Face approval (simulated Recognize result)', status: a.check.ok ? 200 : 403, trace: { source: 'mock', request: { method: 'POST', url: '/mock-gateway/mcp', headers: { 'x-recognize-approval': a.token?.jwt ?? '' }, body: a.presented ?? { tool: run.call.tool, arguments: run.call.args } }, response: { status: a.check.ok ? 200 : 403, body: a.check.ok ? { ok: true } : { error: 'approval_refused', field: a.check.field, message: a.check.reason } }, decisions: a.check.checks.map((c) => ({ id: c.id, label: c.label, outcome: c.outcome === 'skip' ? 'skipped' : c.outcome, basis: 'checked', evidence: c.evidence })) } });
  });
  return out;
}

function CallDetails({ hold }) {
  const rows = Object.entries(hold.args ?? {});
  return (
    <dl className="kv" data-testid="hold-details">
      <dt>Tool</dt><dd><code>{hold.tool}</code></dd>
      {rows.map(([k, v]) => <div key={k} style={{ display: 'contents' }}><dt>{k}</dt><dd><code>{fmt(v)}</code></dd></div>)}
      <dt>Agent</dt><dd><code>{hold.agent}</code></dd>
      <dt>For</dt><dd>{hold.person}</dd>
    </dl>
  );
}

export default function AgentRunTab({ pack = 'airlines', source = 'mock', chips = [], misuses = {}, signedIn = false, onSignIn, resetKey = 0, onRun }) {
  const [turns, setTurns] = useState([]);
  const [hold, setHold] = useState(null);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState(null);
  const [faceOpen, setFaceOpen] = useState(false);
  const [misuseBusy, setMisuseBusy] = useState(false);
  const [canReuse, setCanReuse] = useState(false);
  const [beatError, setBeatError] = useState('');
  const generation = useRef(0);
  const history = useRef([]);
  const run = turns.at(-1)?.run ?? null;
  const hops = run?.hops ?? [];
  // A pending hold pauses at its held hop. Once answered, historical obligations are
  // fulfilled: reveal the complete run instead of stopping at the old approval steps.
  const live = useRevealedHops({ hops, runKey: run?.id ?? '', holds: hold ? 'pause' : 'terminal' });

  useEffect(() => {
    generation.current += 1; setTurns([]); setHold(null); setBusy(false); setSelected(null); setFaceOpen(false); setCanReuse(false); history.current = []; onRun?.([]);
    // A reload or a remount keeps the server's work: show its runs again, and the pending hold's card, so the person can still answer it.
    const g = generation.current;
    get('/api/session').then((r) => {
      if (g !== generation.current || !r.ok || !Array.isArray(r.data.runs) || !r.data.runs.length) return;
      const restored = r.data.runs.filter((x) => x.pack === undefined || x.pack === pack).map((x) => ({ id: x.id, you: x.prompt, run: x, text: x.reply, outcome: outcomeOf(x) }));
      setTurns((old) => (old.length ? old : restored));   // a send made before this answer wins
      setHold(r.data.hold?.status === 'pending' ? r.data.hold : null);
      setCanReuse(Boolean(r.data.canReuse));
    });
  }, [resetKey, pack, source]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (live.done || live.held) onRun?.(hops); }, [live.done, live.held, hops, onRun]);

  // Every answer about a hold carries the run and the hold: replace the turn's run, close the card when the hold is over.
  const apply = useCallback((data) => {
    if (data?.run) setTurns((old) => old.map((t) => (t.run?.id === data.run.id ? { ...t, run: data.run, text: data.run.reply, outcome: outcomeOf(data.run) } : t)));
    if (data?.hold) setHold(data.hold.status === 'pending' ? data.hold : null);
    if (data?.run?.status === 'approved') setCanReuse(true);
  }, []);
  const refresh = useCallback(async () => {
    const g = generation.current;
    const r = await get('/api/session');
    if (g !== generation.current || !r.ok) return;
    const latest = r.data.runs.at(-1);
    if (latest) apply({ run: latest, hold: r.data.hold ?? { ...(hold ?? {}), status: 'closed' } });
    setCanReuse(r.data.canReuse);
  }, [apply, hold]);

  const send = async (prompt) => {
    if (busy || hold || !String(prompt).trim()) return;
    setBusy(true); setSelected(null);
    const g = generation.current;
    const id = crypto.randomUUID(); history.current.push(prompt);
    setTurns((old) => [...old, { id, you: prompt, working: true, steps: [] }]);
    window.dispatchEvent(new Event('rcg:run-start'));
    const r = await post('/api/chat', { prompt, pack });
    // Mock is instantaneous locally; let the presenter see the official working mark.
    // Unit tests and Real retain their own timing. The generation check follows the wait.
    if (source === 'mock' && import.meta.env.MODE !== 'test') await new Promise((done) => setTimeout(done, MOCK_THINK_MS));
    if (g !== generation.current) { setBusy(false); return; }
    // The server's flag, not the words: a required sign-in opens the shared
    // dialog in both modes. Submission remains explicit (Mock uses its persona).
    if (r.ok && r.data.signinNeeded === true) onSignIn?.();
    setTurns((old) => old.map((t) => {
      if (t.id !== id) return t;
      if (!r.ok) return { ...t, working: false, text: r.data.message || 'The agent request failed. Try again.', outcome: 'ERROR', refused: r.status === 409 && r.data.error === 'hold_pending' };
      if (r.data.question) return { ...t, working: false, text: r.data.question, signinNeeded: r.data.signinNeeded === true, outcome: r.data.signinNeeded === true ? 'ERROR' : undefined };
      return { ...t, working: false, text: r.data.run.reply, run: r.data.run, outcome: outcomeOf(r.data.run) };
    }));
    if (r.ok && r.data.hold) setHold(r.data.hold);
    setBusy(false);
    window.dispatchEvent(new CustomEvent('rcg:run-end', { detail: { ok: r.ok } }));
  };

  // Every answer to a hold is a run for the Story engine (rcg:run-start / rcg:run-end), like a chat send.
  const act = async (path, body = {}) => {
    const g = generation.current;
    window.dispatchEvent(new Event('rcg:run-start'));
    let ok = false;
    try {
      const r = await post(path, body);
      if (g !== generation.current) return false;
      if (!r.ok) { if (r.status === 409) await refresh(); throw new Error(r.data.message ?? 'The lab refused the answer.'); }
      apply(r.data);
      ok = true;
      return r.data;
    } finally { window.dispatchEvent(new CustomEvent('rcg:run-end', { detail: { ok } })); }
  };
  const face = async (match) => { const d = await act(`/api/holds/${hold.id}/face`, { match }); if (d && d.noMatch) throw new Error('The face did not match, so nothing was signed. The call is still held.'); if (d && d.attempt?.check && !d.approved) throw new Error(`Refused on ${d.attempt.check.field}: ${d.attempt.check.reason}`); return d; };
  const deny = () => act(`/api/holds/${hold.id}/deny`);
  const expire = () => act(`/api/holds/${hold.id}/expire`);
  const misuse = async (kind) => { if (misuseBusy) return; setMisuseBusy(true); setBeatError(''); try { await act(`/api/holds/${hold.id}/misuse`, { kind }); } catch (e) { setBeatError(e.message); } finally { setMisuseBusy(false); } };

  // The countdown ends on the server too: when the hold's time is up, tell the server (it also lapses by itself on the next read).
  useEffect(() => {
    if (!hold) return undefined;
    const ms = Date.parse(hold.expiresAt) - Date.now();
    const t = setTimeout(() => { expire().catch(() => refresh()); }, Math.max(0, ms) + 250);
    return () => clearTimeout(t);
  }, [hold?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const [beatBusy, setBeatBusy] = useState(false);
  const guarded = (fn) => async () => { if (beatBusy) return; setBeatBusy(true); setBeatError(''); try { await fn(); } catch (e) { setBeatError(e.message); } finally { setBeatBusy(false); } };
  useEffect(() => { setBeatError(''); }, [hold?.id]);

  const awaiting = Boolean(hold && live.held);
  const attempts = hold?.attempts ?? [];
  const beat = awaiting && (
    <Beat title="Approve with your face" phase="pending" steps={BEAT_STEPS} currentStep={2} expiresAt={Date.parse(hold.expiresAt)} generation={hold.id}
      actions={
        <div className="beat__actions">
          {source === 'real'
            ? <button type="button" className="primary" data-testid="beat-face" aria-disabled={beatBusy || undefined} onClick={() => { if (!beatBusy) setFaceOpen(true); }}>Approve with your face</button>
            : <>
              <button type="button" className="primary" data-testid="beat-face-match" aria-disabled={beatBusy || undefined} onClick={guarded(() => face(true))}>Face matches (simulated)</button>
              <button type="button" data-testid="beat-face-nomatch" aria-disabled={beatBusy || undefined} onClick={guarded(() => face(false))}>Face does not match</button>
            </>}
          <button type="button" className="danger" data-testid="beat-deny" aria-disabled={beatBusy || undefined} onClick={guarded(deny)}>Deny</button>
        </div>
      }
      misuse={source === 'mock' && (
        <details className="misuse" data-testid="misuse">
          <summary>Try to misuse an approval</summary>
          <p>Each button presents a signed approval that the check must refuse. The call stays held and nothing runs.</p>
          <div className="misuse__buttons">
            {Object.entries(misuses).map(([kind, label]) => {
              const off = kind === 'reuse' && !canReuse;
              return <button type="button" key={kind} data-testid={`misuse-${kind}`} aria-disabled={misuseBusy || off || undefined} title={off ? 'Approve one call first; then its spent approval can be replayed.' : undefined} onClick={() => !off && misuse(kind)}>{label}</button>;
            })}
          </div>
          {attempts.filter((a) => a.misuse).length > 0 && (
            <ul className="misuse__results" data-testid="misuse-results">
              {attempts.filter((a) => a.misuse).map((a, i) => <li key={`${i}-${a.misuse}`}><span className="chip" data-tone={a.check?.ok ? 'warn' : 'deny'}>{a.check?.ok ? 'Passed (unexpected)' : `Refused: ${a.check?.field}`}</span> {a.label}. {a.check?.reason}</li>)}
            </ul>
          )}
        </details>
      )}>
      <p>{hold.reason}</p>
      <CallDetails hold={hold} />
      {!signedIn && <div className="notice" data-tone="warn"><p className="notice__body">Sign in first: the face check is tied to the signed-in person.</p></div>}
      {beatError && <div className="notice" data-tone="error" role="alert" data-testid="beat-message"><p className="notice__body">{beatError}</p></div>}
    </Beat>
  );

  const decision = (() => {
    const o = outcomeOf(run);
    const settled = live.shown.some((h) => h.kind === 'agent-reply' || h.verdict === 'held');
    // The card says how the run ended: a held call's reason is no longer the verdict once the person answered.
    const ended = { approved: `You approved it with a face check, so it ran. ${run?.decision.reason ?? ''}`, denied: 'You denied it, so the call did not run.', lapsed: 'Nobody approved it within the approval window, so the call did not run.' }[run?.status];
    return o && settled ? { outcome: o, text: ended ?? run.decision.reason } : null;
  })();
  const traces = tracesOf(run);
  const evidence = (
    <EvidenceColumn hops={hops} shown={live.shown} selected={selected} onSelect={setSelected} onCloseDetail={() => setSelected(null)} decision={decision} started={hops.length > 0} runKey={run?.id ?? ''} working={live.playing} onReplay={live.replay} onSkip={live.skip} saveTurns={turns.length ? [turns.at(-1)] : []} graph={graph} JsonView={Json} views={['sequence', 'reel', 'topology']} holds={hold ? 'pause' : 'terminal'} starterCast={CAST} hint="Select a step to see its exact request and response.">
      <details className="run-details">
        <summary>What the lab gateway checked</summary>
        {traces.length ? <GatewayTrace exchanges={traces} source="mock" basisNote={source === 'real' ? 'This lab’s own server stands in for the gateway and computed every decision here. In Real the face approval it checked was signed by PingOne Recognize; the agent, the policy and the tool are simulated.' : 'This lab’s own server stands in for the gateway and computed every decision here. Every response is simulated; the face approvals are signed by the lab’s simulated Recognize key.'} /> : <p>No call yet.</p>}
      </details>
    </EvidenceColumn>
  );
  const last = turns.at(-1);
  const status = awaiting ? 'held' : busy ? 'running' : last?.signinNeeded || last?.refused || (last?.run === run && outcomeOf(run) === 'DENY') ? 'refused' : last?.outcome === 'ERROR' ? 'waiting' : last && !last.run ? 'ready' : turns.length ? 'done' : 'ready';
  return (
    <>
      <section className="agent-tab" aria-label="Agent chat">
        <h2 className="sr-only">Agent chat and evidence</h2>
        <AgentRunLayout
          agent={<AgentColumn agent={{ initials: 'AG', name: AGENT[pack] ?? 'Assistant', actingFor: 'you' }} status={status} now={nowOf(live)}
            starter={{ title: 'What would you like to do?', blurb: `Reads go straight through. A refund over $200, a ${pack === 'airlines' ? 'miles' : 'points'} transfer or an email change waits for your face. This is a scripted agent, not an LLM.` }}
            turns={turns.map((t) => ({ ...t, steps: t.run?.id === run?.id ? live.shown : t.run?.hops ?? [] }))}
            renderTurn={(t, { thinking, ...slots }) => <AgentSignInTurn key={t.id} turn={t} newest={t.id === last?.id} thinking={thinking} {...slots} />}
            scrollKey={turns.length} beat={beat}
            picker={{ label: 'All prompts', fillInput: true, groups: [{ label: 'Story prompts', items: chips.map((text, i) => ({ id: `all-${i}`, text })) }] }}
            composer={{ kind: 'chat', onSubmit: send, running: busy, maxLength: 1024, history: history.current, placeholder: `Ask the ${AGENT[pack] ?? 'assistant'}…` }} />}
          evidence={evidence} />
      </section>
      <RunObservabilityPanel runId={run && run.status !== 'held' ? run.id : ''} source={source} resetKey={`${resetKey}-${run?.status ?? ''}-${attempts.length}`} />
      {source === 'real' && hold && <FaceDialog isOpen={faceOpen} holdId={hold.id} onClose={() => setFaceOpen(false)} onVerdict={async (v) => { await refresh(); if (v.approved) setFaceOpen(false); }} />}
    </>
  );
}
