// recognize-LAB server: a scripted agent whose risky tool calls are held until the person approves with a PingOne Recognize face
// check; the lab's own server (standing in for the gateway) checks the signed result against the held call before the call runs.
// Mock: everything simulated, zero outbound calls. Real: PingOne pi.flow sign-in and the Recognize face check are real; the
// agent, the gateway and the tools stay simulated (the mode modal says so).
import express from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { installNetguard } from './netguard.js';
import { defaultAllowedHosts, hostGuard, mockSignInRefusal, writeGuard } from './guards.js';
import { DEFAULT_PACK, PACKS, PACK_IDS, RULES, decide, riskyArgs, toolResult } from './packs.js';
import { chipsFor, planPrompt } from './agent.js';
import { APPROVAL_MAX_AGE_S, checkApproval, transactionFor } from './approvalCheck.js';
import { MOCK_LABEL, OTHER_PERSON, createMockRecognize } from './mockRecognize.js';
import { SDK_VERSION, createJwksCache, recognizeConfig } from './realRecognize.js';
import { createRealSignin, signinConfig } from './realSignin.js';
import { createHops, firstHops, mcpRequest } from './hops.js';
import { buildRecord, maskUser, observe, runEvents } from './runObs.js';
import { parseCaptions } from './story/captions.js';
import { mountShelfRoute } from './shelfLink.js';

export const VERSION = '0.1.0';
export const PORT = 7852;
const MOCK_USER = Object.freeze({ sub: 'emma.hartley', name: 'Emma Hartley', simulated: true });
const OTHER_AGENT = 'other-chat-agent';
const MAX_RUNS = 20;
const MAX_NONCES = 200;
const JSON_HEADERS = { 'content-type': 'application/json' };
// The app page's CSP: everything from this lab, nothing else (the Real scanner runs only inside its own frame page).
export const PAGE_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'; base-uri 'self'; object-src 'none'; form-action 'self'";
export const MISUSES = Object.freeze({
  reuse: 'Reuse the last approval',
  changed_call: 'Agent changes the call after you approved',
  other_agent: 'Another agent presents your approval',
  expired: 'Present it after 5 minutes',
  other_face: 'Someone else’s face',
  tampered: 'Tampered signature',
});

function storyOf() {
  try { return parseCaptions(readFileSync(new URL('../../video/captions.md', import.meta.url), 'utf8')); } catch { return null; }
}

export function createApp({ env = process.env, fetchImpl, now = Date.now, log = console.log } = {}) {
  const guard = installNetguard();
  const port = Number(env.PORT || PORT);
  const signinCfg = signinConfig(env, env);
  const signin = createRealSignin({ config: signinCfg, ...(fetchImpl ? { fetchImpl } : {}), now });
  const recognize = recognizeConfig(env);
  const jwks = recognize.problem ? null : createJwksCache({ url: recognize.jwksUrl, ...(fetchImpl ? { fetchImpl } : {}), now });
  const realMissing = [signinCfg.problem, recognize.problem].filter(Boolean);
  const realAvailable = realMissing.length === 0;
  const mock = createMockRecognize();
  const STORY = storyOf();

  const app = express();
  app.disable('x-powered-by');
  const extra = String(env.LAB_ALLOWED_HOSTS || '').split(',').map((h) => h.trim().toLowerCase()).filter(Boolean);
  // Docker may publish the container port on another host port (HOST_PORT): compose passes it as PUBLISHED_PORT so direct loopback still works.
  const published = /^\d{2,5}$/.test(String(env.PUBLISHED_PORT || '')) && Number(env.PUBLISHED_PORT) !== Number(port) ? [`localhost:${env.PUBLISHED_PORT}`, `127.0.0.1:${env.PUBLISHED_PORT}`, `[::1]:${env.PUBLISHED_PORT}`] : [];
  app.use(hostGuard(new Set([...defaultAllowedHosts(port), ...published, ...extra.flatMap((h) => [`${h}:8443`, `${h}:${port}`])]), port));
  app.use('/api', writeGuard, express.json({ limit: '24kb', strict: true }));

  // Netguard's Real allowance is process-wide; Real outbound work runs one at a time.
  let realQueue = Promise.resolve();
  const serializeReal = (fn) => { const r = realQueue.then(fn, fn); realQueue = r.catch(() => {}); return r; };
  const withHosts = async (hosts, fn) => serializeReal(async () => { const release = guard.addRealHosts(hosts); try { return await fn(); } finally { release(); } });

  const workspaces = new Map();
  const fresh = (source) => ({ source, pack: DEFAULT_PACK, generation: 0, user: null, runs: [], hold: null, issued: new Map(), used: new Set(), lastSpent: null, obs: new Map() });
  const ws = (req) => {
    const id = req.headers['x-workspace-id'] || 'default';
    if (typeof id !== 'string' || !/^[A-Za-z0-9._-]{1,64}$/.test(id)) throw Object.assign(new Error('Workspace ids contain only letters, digits, dot, underscore and dash.'), { status: 400, code: 'bad_workspace' });
    if (!workspaces.has(id)) { if (workspaces.size >= 500) workspaces.delete(workspaces.keys().next().value); workspaces.set(id, fresh(realAvailable ? 'real' : 'mock')); }
    const w = workspaces.get(id);
    w.id = id;
    return w;
  };
  const clearWork = (w) => { w.generation += 1; w.runs = []; w.hold = null; w.issued = new Map(); w.used = new Set(); w.lastSpent = null; w.obs = new Map(); };

  function mockSigninSteps() {
    return [
      { step: 'authorize (response_mode=pi.flow, PKCE S256) — simulated', request: { method: 'GET', url: 'https://auth.pingone.invalid/<environment>/as/authorize', query: { response_mode: 'pi.flow', code_challenge_method: 'S256' } }, response: { status: 200, body: { status: 'USERNAME_PASSWORD_REQUIRED' } } },
      { step: 'flows API: username and password — simulated', request: { method: 'POST', body: { username: 'emma.hartley', password: '[simulated: no password in Mock]' } }, response: { status: 200, body: { status: 'COMPLETED' } } },
      { step: "token: the code for the user's tokens — simulated", request: { method: 'POST', body: { grant_type: 'authorization_code' } }, response: { status: 200, body: { id_token: '[simulated]', sub: 'emma.hartley' } } },
    ];
  }

  // ---- hold helpers -------------------------------------------------------------------------------------------
  const nowMs = () => now();
  const lapseIfDue = (w) => {
    const h = w.hold;
    if (h && h.status === 'pending' && nowMs() > h.expiresAt) finish(w, h, 'lapsed');
  };
  const publicHold = (h) => h && ({ id: h.id, status: h.status, tool: h.call.tool, args: h.call.args, risky: h.risky, agent: h.agent, person: h.person, createdAt: new Date(h.createdAt).toISOString(), expiresAt: new Date(h.expiresAt).toISOString(), seconds: APPROVAL_MAX_AGE_S, reason: h.reason, attempts: h.attempts.map(publicAttempt) });
  const publicAttempt = (a) => ({ at: a.at, kind: a.kind, misuse: a.misuse ?? null, label: a.label, real: a.real, face: a.face ? { match: a.face.match, simulated: a.face.simulated } : null, check: a.check ? { ok: a.check.ok, field: a.check.field, reason: a.check.reason, checks: a.check.checks } : null, presented: a.presented ?? null, token: a.token ?? null });
  const publicRun = (r) => ({ id: r.id, source: r.source, pack: r.pack, prompt: r.prompt, call: r.call, decision: r.decision, status: r.status, reply: r.reply, holdId: r.holdId ?? null, hops: r.hops, attempts: (r.attempts ?? []).map(publicAttempt), ran: r.ran ?? null });
  const runOf = (w, id) => w.runs.find((r) => r.id === id) ?? null;

  async function record(w, run) {
    try { const events = runEvents(run); run.logged ??= new Set(); const fresh = events.filter((e) => { const k = `${e.at}|${e.layer}|${e.stage}|${e.outcome}|${e.message}`; if (run.logged.has(k)) return false; run.logged.add(k); return true; }); observe(run, fresh, log); const rec = await buildRecord(run); if (rec) { w.obs.set(run.id, rec); if (w.obs.size > MAX_RUNS) w.obs.delete(w.obs.keys().next().value); } } catch { /* observability never breaks a run */ }
  }

  // Ends THIS hold (never whatever hold is current): approved (the call runs), denied or lapsed. Returns true only when this
  // call ended it. Rewrites the held hop and appends what followed; every nonce issued for the hold dies with it.
  function finish(w, h, status, { attempt, jwt } = {}) {
    if (!h || w.hold !== h || h.status !== 'pending') return false;
    const run = runOf(w, h.runId);
    h.status = status;
    for (const [n, v] of w.issued) if (v.holdId === h.id) w.issued.delete(n);
    if (!run) return true;
    if (!run) return;
    const add = createHops(run);
    const held = run.hops.find((x) => x.verdict === 'held');
    const cast = PACKS[run.pack];
    run.endedAt = new Date().toISOString();
    if (status === 'approved') {
      if (held) { held.verdict = 'obligation'; held.fact = `${held.fact} The person approved it with a face check.`; }
      add({ kind: 'approval-required', from: 'gateway', to: 'agent', verdict: 'obligation', title: 'Ask for a face approval', fact: `The gateway answers 428 with challenge ${h.id}: the call runs only with a face approval bound to it.`, request: {}, response: { status: 428, headers: JSON_HEADERS, body: { error: 'approval_required', challengeId: h.id, method: 'pingone_recognize' } }, mockLeg: true });
      add({ kind: 'face-check', from: 'browser', to: 'hitl', verdict: 'ok', title: run.source === 'real' ? 'Check the face (PingOne Recognize)' : 'Check the face (PingOne Recognize, simulated)', fact: `${run.source === 'real' ? 'PingOne Recognize' : MOCK_LABEL} matched ${cast.personName}’s face and signed the transaction the lab issued for this hold.`, request: { component: 'kl-auth', username: maskUser(h.sub), 'transaction-data': attempt.transactionData }, response: { status: 200, body: { jwt, label: run.source === 'real' ? 'REAL: signed by PingOne Recognize' : 'mock-issued: signed by this lab’s simulated Recognize key' } }, mockLeg: run.source !== 'real' });
      add({ kind: 'gateway-check', from: 'agent', to: 'gateway', verdict: 'ok', title: 'Retry the call with the approval', fact: 'The agent sends the same call again with the face approval in a header.', request: mcpRequest(run.call, { approval: jwt }), response: { status: null, headers: {}, body: null }, mockLeg: true });
      add({ kind: 'approval-check', from: 'gateway', to: 'authorize', verdict: 'ok', title: 'Check the face approval', fact: attempt.check.reason, note: 'checked by this lab’s server, standing in for the gateway', request: { jwt, expected: attempt.expected }, response: { ok: true, checks: attempt.check.checks }, mockLeg: run.source !== 'real' });
      const result = toolResult(run.pack, run.call);
      run.ran = { at: new Date().toISOString(), result };
      run.reply = `Done: ${replyDone(run, result)} You approved it with your face.`;
      add({ kind: 'tool-dispatched', from: 'gateway', to: 'mcp', verdict: 'ok', title: 'Run the tool', fact: 'The mock MCP tool runs and answers. Its reply is simulated.', request: mcpRequest(run.call), response: { status: 200, headers: JSON_HEADERS, body: { result } }, mockLeg: true });
      add({ kind: 'agent-reply', from: 'agent', to: 'browser', verdict: 'ok', title: 'Answer in the chat', fact: run.reply, request: {}, response: { status: 200, headers: JSON_HEADERS, body: { reply: run.reply } }, mockLeg: true });
    } else {
      if (held) held.verdict = 'deny';
      run.reply = status === 'denied' ? `Not done: you denied the ${replyCall(run)}, so it did not run.` : `Not done: the hold lapsed after ${APPROVAL_MAX_AGE_S} seconds without approval for the ${replyCall(run)}, so the call did not run.`;
      add({ kind: 'tool-refused', from: 'gateway', to: 'agent', verdict: 'deny', title: status === 'denied' ? 'The person denied it' : 'The hold lapsed', fact: run.reply, request: {}, response: { status: 403, headers: JSON_HEADERS, body: { error: status === 'denied' ? 'approval_denied' : 'approval_lapsed', challengeId: h.id } }, mockLeg: true });
      add({ kind: 'agent-reply', from: 'agent', to: 'browser', verdict: 'ok', title: 'Answer in the chat', fact: run.reply, request: {}, response: { status: 200, headers: JSON_HEADERS, body: { reply: run.reply } }, mockLeg: true });
    }
    run.status = status;
    record(w, run);
    return true;
  }

  function replyCall(run) {
    const c = PACKS[run.pack];
    const args = run.call.args;
    if (run.call.tool === 'issue_refund') return `refund of $${Number(args.amount).toLocaleString('en-US')}`;
    if (run.call.tool === 'transfer_miles') return `transfer of ${Number(args.amount).toLocaleString('en-US')} ${c.transferUnit} to ${args.to}`;
    return `change of contact email to ${args.email}`;
  }

  function replyDone(run, result) {
    const c = PACKS[run.pack];
    if (run.call.tool === 'get_itinerary') return `your ${c.summaryLabel}: ${c.summary}.`;
    if (run.call.tool === 'issue_refund') return `a refund of $${result.refunded.toLocaleString('en-US')} was issued (simulated).`;
    if (run.call.tool === 'transfer_miles') return `${result.transferred.toLocaleString('en-US')} ${c.transferUnit} went to ${result.to} (simulated).`;
    return `your contact email is now ${result.contactEmail} (simulated).`;
  }

  // Issues the transaction a face check must sign: from the hold, never from a request; a fresh time and nonce every time.
  function issue(w, h, { at = nowMs() } = {}) {
    const nonce = randomBytes(12).toString('hex');
    const transactionData = transactionFor(h, { now: at, nonce });
    w.issued.set(nonce, { holdId: h.id, td: transactionData });
    if (w.issued.size > MAX_NONCES) w.issued.delete(w.issued.keys().next().value);
    return { nonce, transactionData };
  }

  // Presents an approval with the call the agent presents now; runs the check; on success spends the nonce and finishes THIS hold,
  // but only if it is still the live, pending hold of the same generation when the check returns (the check awaits WebCrypto, so
  // a Deny, a new chat, a Reset or a mode switch can land in between). One check per hold at a time: a second request gets 409.
  async function present(w, h, jwt, { keySet, presented = { call: h.call, agent: h.agent }, at = nowMs(), misuse = null, label, face, transactionData, real = false }) {
    if (h.checking) return null;
    h.checking = true;
    const generation = w.generation;
    const expected = { challengeId: h.id, tool: presented.call.tool, args: riskyArgs(presented.call), agent: presented.agent };
    const issued = w.issued; const used = w.used;
    const nonces = { issued: (n) => issued.get(n)?.holdId, text: (n) => issued.get(n)?.td, used: (n) => used.has(n) };
    let check;
    try { check = await checkApproval(jwt, { jwks: keySet, expected, username: w.user?.sub ?? null, nonces, now: at }); } finally { h.checking = false; }
    const live = w.generation === generation && w.hold === h && h.status === 'pending';
    const attempt = { at: new Date(at).toISOString(), kind: misuse ? 'misuse' : 'approval', misuse, label, real, face, check, expected, transactionData, presented: misuse ? { tool: presented.call.tool, args: presented.call.args, agent: presented.agent } : null, token: { jwt, label: real ? 'REAL: signed by PingOne Recognize' : 'mock-issued' }, finished: false, superseded: !live };
    if (!live) return attempt;
    h.attempts.push(attempt); if (h.attempts.length > 30) h.attempts.shift();
    const run = runOf(w, h.runId); if (run) run.attempts = h.attempts;
    if (check.ok && !misuse) {
      used.add(check.nonce);
      w.lastSpent = { jwt };
      attempt.finished = finish(w, h, 'approved', { attempt, jwt });
    } else if (run) record(w, run);
    return attempt;
  }

  const holdFor = (req, res, w) => {
    lapseIfDue(w);
    const h = w.hold;
    if (!h || h.id !== req.params.id) { res.status(409).json({ error: 'no_hold', message: 'No call is waiting for approval with that id. Start a new request.' }); return null; }
    if (h.status !== 'pending') { res.status(409).json({ error: `hold_${h.status}`, message: h.status === 'lapsed' ? 'This hold lapsed; ask the agent again.' : `This hold is already ${h.status}.`, hold: publicHold(h) }); return null; }
    if (!w.user) { res.status(401).json({ error: 'signin_required', message: 'Sign in first: the face check is tied to the signed-in person.' }); return null; }
    if (w.user.sub !== h.sub) { res.status(403).json({ error: 'other_user', message: 'This call was held for another person. Sign in as that person.' }); return null; }
    return h;
  };
  // approved is true only when THIS request ended the hold by running the call.
  const answer = (res, w, h, attempt) => {
    if (!attempt) return res.status(409).json({ error: 'check_running', message: 'A face approval for this call is already being checked.' });
    if (attempt.superseded) return res.status(409).json({ error: 'superseded', message: 'The held call changed while the approval was checked (denied, lapsed, reset or a new chat). Nothing ran.', hold: publicHold(h) });
    return res.json({ approved: attempt.finished === true, refused: attempt.check ? !attempt.check.ok : false, attempt: publicAttempt(attempt), hold: publicHold(h), run: publicRun(runOf(w, h.runId)) });
  };

  // ---- routes ------------------------------------------------------------------------------------------------
  app.get('/api/health', (_req, res) => res.json({ schema: 'demo-health/1', id: 'recognize-lab', name: 'Face approval for agent actions', version: VERSION, state: 'ready', connectivity: 'offline', checkedAt: new Date().toISOString() }));
  app.get('/api/info', (req, res) => {
    const w = ws(req);
    res.json({ source: w.source, realAvailable, realMissing, realHelp: 'Owner: add the RECOGNIZE_* settings to this lab’s own .env (see .env.example) and restart.', pack: w.pack, packs: PACK_IDS.map((id) => ({ id, label: PACKS[id].label })), chips: chipsFor(w.pack), rules: RULES, maxAgeS: APPROVAL_MAX_AGE_S, misuses: MISUSES, version: VERSION });
  });
  app.get('/api/story', (_req, res) => (STORY ? res.json(STORY) : res.status(404).json({ error: 'no_story', message: 'This lab has no story file.' })));
  app.post('/api/mode', (req, res) => {
    const w = ws(req);
    const source = req.body?.source;
    if (!['mock', 'real'].includes(source) || Object.keys(req.body ?? {}).length !== 1) return res.status(400).json({ error: 'bad_mode', message: 'Send exactly { source: "mock" | "real" }.' });
    if (source === 'real' && !realAvailable) return res.status(409).json({ error: 'real_unavailable', message: `Real is not set up. Missing or invalid: ${realMissing.join(', ')}.` });
    const pack = w.pack;
    Object.assign(w, fresh(source), { pack, generation: w.generation + 1 });
    signin.signOut(w.id);
    res.json({ source: w.source });
  });
  app.post('/api/pack', (req, res) => {
    const w = ws(req);
    if (!PACK_IDS.includes(req.body?.pack)) return res.status(400).json({ error: 'bad_pack', message: 'Unknown story pack.' });
    w.pack = req.body.pack; clearWork(w);
    res.json({ pack: w.pack, chips: chipsFor(w.pack) });
  });
  app.post('/api/reset', (req, res) => {
    const w = ws(req);
    signin.signOut(w.id);
    Object.assign(w, fresh(w.source === 'real' && realAvailable ? 'real' : 'mock'), { generation: w.generation + 1 });
    res.json({ reset: true, source: w.source, diagramPositions: {} });
  });
  app.post('/api/chat/new', (req, res) => { const w = ws(req); clearWork(w); res.json({ cleared: true }); });

  app.get('/api/session', (req, res) => {
    const w = ws(req);
    lapseIfDue(w);
    res.json({ source: w.source, pack: w.pack, signedIn: Boolean(w.user), user: w.user ? { sub: w.user.sub, name: w.user.name, simulated: Boolean(w.user.simulated) } : null, signinSteps: w.user?.steps ?? [], hold: publicHold(w.hold), runs: w.runs.map(publicRun), canReuse: Boolean(w.lastSpent), realSigninUser: w.source === 'real' ? signin.username() : null });
  });
  app.post('/api/signin', async (req, res) => {
    const w = ws(req);
    if (w.source === 'mock') {
      const refusal = mockSignInRefusal({ env, bind: req.socket.localAddress, headers: req.headers });
      if (refusal) return res.status(403).json({ error: 'mock_signin_off', message: refusal });
      clearWork(w); w.user = { ...MOCK_USER, steps: mockSigninSteps() }; return res.json({ ok: true, user: { sub: w.user.sub, name: w.user.name, simulated: true }, steps: w.user.steps }); }
    const password = req.body?.password;
    if (typeof password !== 'string' || !password || password.length > 256) return res.status(400).json({ error: 'bad_password', message: 'Type the password (1 to 256 characters).' });
    const generation = w.generation;
    try {
      const out = await withHosts(signin.hosts(), () => signin.signIn(w.id, password, typeof req.body?.username === 'string' ? req.body.username.trim() : undefined));
      if (generation !== w.generation) return res.status(409).json({ error: 'superseded', message: 'The mode changed or the lab was reset during sign-in.' });
      if (!out.ok) return res.status(out.status).json({ error: out.error, message: out.message, steps: out.steps });
      if (!out.user?.sub) return res.status(502).json({ error: 'signin_refused', message: 'The sign-in gave no user id.' });
      clearWork(w);
      w.user = { sub: out.user.sub, name: out.user.name, steps: out.steps };
      return res.json({ ok: true, user: { sub: out.user.sub, name: out.user.name, simulated: false }, steps: out.steps, tokens: out.tokens });
    } catch (e) {
      return res.status(e.status || 502).json({ error: e.code || 'signin_failed', message: e.code ? e.message : 'The sign-in failed safely.' });
    }
  });
  app.post('/api/signout', (req, res) => { const w = ws(req); signin.signOut(w.id); w.user = null; clearWork(w); res.json({ signedIn: false }); });

  app.post('/api/chat', async (req, res) => {
    const w = ws(req);
    lapseIfDue(w);
    if (w.hold?.status === 'pending') return res.status(409).json({ error: 'hold_pending', message: 'Respond to the approval request first.' });
    const pack = req.body?.pack ?? w.pack;
    if (!PACK_IDS.includes(pack)) return res.status(400).json({ error: 'bad_pack', message: 'Unknown story pack.' });
    if (pack !== w.pack) { w.pack = pack; clearWork(w); }
    const plan = planPrompt(req.body?.prompt, pack);
    if (plan.error) return res.status(400).json({ error: plan.error, message: plan.message });
    if (plan.question) return res.json({ question: plan.question, madeCall: false });
    if (!w.user) return res.json({ question: 'Please sign in first (Sign in, at the top). The face approval is tied to the person who is signed in.', madeCall: false, signinNeeded: true });
    const cast = PACKS[pack];
    const decision = decide(plan.call);
    const run = { id: randomUUID(), source: w.source, pack, prompt: String(req.body.prompt), call: plan.call, decision, status: decision.effect === 'permit' ? 'allowed' : decision.effect === 'refuse' ? 'refused' : 'held', startedAt: new Date(nowMs()).toISOString(), hops: [], attempts: [] };
    let result = null;
    if (decision.effect === 'permit') { result = toolResult(pack, plan.call); run.ran = { at: run.startedAt, result }; run.reply = `Done: ${replyDone(run, result)}`; }
    else if (decision.effect === 'refuse') run.reply = `I can’t issue the ${replyCall(run)}: ${decision.reason}`;
    else run.reply = `Waiting for your face to approve the ${replyCall(run)}. ${decision.reason} Approve it with your face, or deny it.`;
    if (decision.effect === 'hold') {
      const h = { id: randomUUID(), runId: run.id, call: plan.call, risky: riskyArgs(plan.call), agent: cast.agent, sub: w.user.sub, person: cast.personName, createdAt: nowMs(), expiresAt: nowMs() + APPROVAL_MAX_AGE_S * 1000, status: 'pending', reason: decision.reason, attempts: [] };
      w.hold = h; run.holdId = h.id;
    }
    firstHops(run, { prompt: run.prompt, decision, result, holdId: run.holdId, pack, agent: cast.agent });
    w.runs.push(run); if (w.runs.length > MAX_RUNS) w.runs.shift();
    await record(w, run);
    res.json({ run: publicRun(run), hold: publicHold(w.hold?.runId === run.id ? w.hold : null), madeCall: true });
  });

  // Real: the scanner page asks what to sign. Mock: the simulated face buttons sign on the server (POST .../face { match }).
  app.post('/api/holds/:id/start', (req, res) => {
    const w = ws(req);
    const h = holdFor(req, res, w); if (!h) return;
    const { transactionData } = issue(w, h);
    res.set('Cache-Control', 'no-store');
    res.json({ source: w.source, transactionData, username: w.user.sub, ...(w.source === 'real' ? { recognize: { customer: recognize.customer, serviceUrl: recognize.serviceUrl, sdkVersion: SDK_VERSION } } : { simulated: true }) });
  });

  app.post('/api/holds/:id/face', async (req, res) => {
    const w = ws(req);
    const h = holdFor(req, res, w); if (!h) return;
    const generation = w.generation;
    if (w.source === 'mock') {
      if (typeof req.body?.match !== 'boolean') return res.status(400).json({ error: 'bad_face', message: 'Send { match: true | false }.' });
      const { transactionData } = issue(w, h);
      const face = mock.faceCheck({ transactionData, username: w.user.sub, match: req.body.match, now: nowMs() });
      if (!face.match) {
        const attempt = { at: new Date(nowMs()).toISOString(), kind: 'approval', label: 'Face does not match', real: false, face: { match: false, simulated: true }, check: null, transactionData };
        h.attempts.push(attempt); const run = runOf(w, h.runId); if (run) { run.attempts = h.attempts; run.reply = `The face did not match: the ${replyCall(run)} is still held and nothing ran. Try the face check again or deny it.`; await record(w, run); }
        return res.json({ approved: false, refused: false, noMatch: true, attempt: publicAttempt(attempt), hold: publicHold(h), run: publicRun(runOf(w, h.runId)) });
      }
      const attempt = await present(w, h, face.jwt, { keySet: mock.jwks(), label: 'Face matches', face: { match: true, simulated: true }, transactionData });
      return answer(res, w, h, attempt);
    }
    const jwt = req.body?.jwt;
    if (typeof jwt !== 'string' || jwt.length > 16384) return res.status(400).json({ error: 'bad_jwt', message: 'Send { jwt } from the face check.' });
    const keys = await withHosts([recognize.jwksHost], () => jwks());
    if (generation !== w.generation || w.hold !== h || h.status !== 'pending') return res.status(409).json({ error: 'superseded', message: 'The hold changed while the key set was fetched.' });
    if (!keys.ok) return res.status(503).json({ error: keys.error, message: keys.message, hold: publicHold(h) });
    let td = null; try { td = JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString('utf8')).td ?? null; } catch { td = null; }
    const attempt = await present(w, h, jwt, { keySet: keys.jwks, label: 'Face check (PingOne Recognize)', face: { match: true, simulated: false }, transactionData: typeof td === 'string' ? td : null, real: true });
    answer(res, w, h, attempt);
  });

  app.post('/api/holds/:id/deny', (req, res) => { const w = ws(req); const h = holdFor(req, res, w); if (!h) return; finish(w, h, 'denied'); res.json({ hold: publicHold(h), run: publicRun(runOf(w, h.runId)) }); });
  app.post('/api/holds/:id/expire', (req, res) => {
    const w = ws(req); lapseIfDue(w);
    const h = w.hold;
    if (!h || h.id !== req.params.id) return res.status(409).json({ error: 'no_hold', message: 'No such hold.' });
    if (h.status === 'pending') finish(w, h, 'lapsed');
    res.json({ hold: publicHold(h), run: publicRun(runOf(w, h.runId)) });
  });

  // Mock only: present an approval the check must refuse. The hold stays pending; nothing runs; no nonce is spent.
  app.post('/api/holds/:id/misuse', async (req, res) => {
    const w = ws(req);
    if (w.source !== 'mock') return res.status(409).json({ error: 'mock_only', message: 'The misuse buttons run in Mock only.' });
    const h = holdFor(req, res, w); if (!h) return;
    const kind = req.body?.kind;
    if (!Object.hasOwn(MISUSES, kind)) return res.status(400).json({ error: 'bad_misuse', message: `kind must be one of ${Object.keys(MISUSES).join(', ')}.` });
    const { transactionData } = issue(w, h);
    const signFor = (username) => mock.faceCheck({ transactionData, username, match: true, now: nowMs() }).jwt;
    let jwt = signFor(w.user.sub); let presented = { call: h.call, agent: h.agent }; let at = nowMs();
    if (kind === 'reuse') { if (!w.lastSpent) return res.status(409).json({ error: 'nothing_to_reuse', message: 'Approve one call first; then its spent approval can be replayed here.' }); jwt = w.lastSpent.jwt; }
    if (kind === 'other_face') jwt = signFor(OTHER_PERSON);
    if (kind === 'tampered') { const [a, b, s] = jwt.split('.'); const i = Math.floor(s.length / 2); jwt = `${a}.${b}.${s.slice(0, i)}${s[i] === 'A' ? 'B' : 'A'}${s.slice(i + 1)}`; }
    if (kind === 'other_agent') presented = { call: h.call, agent: OTHER_AGENT };
    if (kind === 'expired') at = nowMs() + (APPROVAL_MAX_AGE_S + 1) * 1000;
    if (kind === 'changed_call') {
      const a = h.call.args;
      const args = h.call.tool === 'issue_refund' ? { ...a, amount: a.amount + 1000 } : h.call.tool === 'transfer_miles' ? { ...a, amount: a.amount * 5 } : h.call.tool === 'change_contact_email' ? { ...a, email: 'attacker@mail.example' } : a;
      presented = { call: { ...h.call, args }, agent: h.agent };
    }
    const attempt = await present(w, h, jwt, { keySet: mock.jwks(), presented, at, misuse: kind, label: MISUSES[kind], face: { match: true, simulated: true }, transactionData });
    answer(res, w, h, attempt);
  });

  app.get('/api/recognize/jwks', (req, res) => { const w = ws(req); res.json(w.source === 'mock' ? { label: 'mock-issued key set (this lab’s simulated Recognize)', ...mock.jwks() } : { label: 'Real: the server fetches the PingOne Recognize key set during each check', url: recognize.jwksUrl ?? null }); });
  app.get('/api/run-observability', (req, res) => {
    const w = ws(req);
    const runId = req.query.runId;
    if (runId !== undefined && (typeof runId !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(runId))) return res.status(400).json({ error: 'bad_run_id', message: 'runId must be a run id.' });
    const rec = runId ? w.obs.get(runId) : [...w.obs.values()].at(-1);
    res.json({ record: rec ?? null, message: 'No matching run in this workspace yet.' });
  });

  const shelfRouter = express.Router(); mountShelfRoute(shelfRouter, { env }); app.use('/api', shelfRouter);
  app.use('/api', (_req, res) => res.status(404).json({ error: 'not_found', message: 'This API endpoint does not exist.' }));
  const dist = new URL('../../dist/', import.meta.url);
  if (existsSync(dist)) {
    // The face-check frame page sets its own CSP (meta); the scanner may reach only its CDN and Recognize. It is same-origin
    // with the app page, so the app page carries its own CSP too: a script in the frame that reached into the parent still
    // cannot call out (no Datadog), and neither page can be framed by another site.
    app.use(express.static(dist.pathname, { index: false, fallthrough: true, setHeaders: (res, file) => { if (file.endsWith('face-approve.html')) res.set('Content-Security-Policy', "frame-ancestors 'self'"); else if (file.endsWith('index.html')) res.set('Content-Security-Policy', PAGE_CSP); } }));
    app.get('/{*splat}', (req, res, next) => ((req.method === 'GET' || req.method === 'HEAD') && req.accepts('html') ? res.set('Content-Security-Policy', PAGE_CSP).sendFile('index.html', { root: dist.pathname }) : next()));
  }
  app.use((_req, res) => res.status(404).json({ error: 'not_found', message: 'This resource does not exist.' }));
  // eslint-disable-next-line no-unused-vars
  app.use((error, _req, res, _next) => res.status(error.status || 400).json({ error: error.code || (error.type === 'entity.too.large' ? 'too_large' : 'bad_request'), message: error.type === 'entity.parse.failed' ? 'The body is not valid JSON.' : error.status >= 500 ? 'Unexpected server error.' : error.expose === false ? 'Bad request.' : String(error.message).slice(0, 200) }));
  return app;
}
