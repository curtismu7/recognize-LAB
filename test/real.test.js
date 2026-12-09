// Real mode against fakes on loopback only: a fake PingOne (pi.flow sign-in) and a fake Recognize key set. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { createECDH, createPrivateKey, sign } from 'node:crypto';
import { createApp } from '../server/src/app.js';
import { recognizeConfig } from '../server/src/realRecognize.js';
import { signinConfig } from '../server/src/realSignin.js';

const ENV_ID = '11111111-2222-3333-4444-555555555555';
const SECRET = 'client-secret-for-tests-9f3k';
const PASSWORD = 'correct-horse-battery';
const SUB = 'p1-user-0042';

function ecKey(kid) {
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const pub = ecdh.getPublicKey();
  const x = pub.subarray(1, 33).toString('base64url'); const y = pub.subarray(33).toString('base64url');
  const key = createPrivateKey({ key: { kty: 'EC', crv: 'P-256', x, y, d: ecdh.getPrivateKey().toString('base64url') }, format: 'jwk' });
  return { jwk: { kty: 'EC', crv: 'P-256', x, y, kid }, sign: (data) => sign('sha256', data, { key, dsaEncoding: 'ieee-p1363' }).toString('base64url') };
}
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const RECOGNIZE_KEY = ecKey('recognize-test-1');
const recognizeJwt = (payload) => { const h = enc({ alg: 'ES256', kid: 'recognize-test-1' }); const p = enc(payload); return `${h}.${p}.${RECOGNIZE_KEY.sign(`${h}.${p}`)}`; };

const listen = (handler) => new Promise((resolve) => { const s = http.createServer(handler).listen(0, '127.0.0.1', () => resolve(s)); });
const body = (req) => new Promise((resolve) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => resolve(b)); });

async function fakes({ mfa = false } = {}) {
  const state = { authorize: null, jwksUp: true, jwksHits: 0, jwksDelay: 0, jwksMode: 'ok' };
  const idp = await listen(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    const json = (status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(obj)); };
    if (u.pathname === `/${ENV_ID}/as/authorize`) { state.authorize = Object.fromEntries(u.searchParams); return json(200, { id: 'flow-1', status: 'USERNAME_PASSWORD_REQUIRED' }, { 'set-cookie': 'ST=session-cookie-value; Path=/' }); }
    if (u.pathname === `/${ENV_ID}/flows/flow-1`) {
      const b = JSON.parse(await body(req));
      if (b.password !== PASSWORD) return json(400, { code: 'INVALID_DATA', details: [{ code: 'INVALID_VALUE' }] });
      if (mfa) return json(200, { id: 'flow-1', status: 'OTP_REQUIRED' });
      return json(200, { id: 'flow-1', status: 'COMPLETED', authorizeResponse: { code: 'auth-code-123456', state: state.authorize.state } });
    }
    if (u.pathname === `/${ENV_ID}/as/token`) {
      const auth = Buffer.from(String(req.headers.authorization).replace('Basic ', ''), 'base64').toString();
      if (auth !== `lab-client:${SECRET}`) return json(401, { error: 'invalid_client' });
      return json(200, { access_token: `${enc({ alg: 'RS256' })}.${enc({ sub: SUB, aud: 'x' })}.sig`, id_token: `${enc({ alg: 'RS256' })}.${enc({ sub: SUB, nonce: state.authorize.nonce, preferred_username: 'emma.real' })}.sig`, token_type: 'Bearer', expires_in: 3600 });
    }
    json(404, { error: 'not_found' });
  });
  const jwks = await listen(async (req, res) => {
    state.jwksHits += 1;
    if (state.jwksDelay) await new Promise((r) => setTimeout(r, state.jwksDelay));
    if (!state.jwksUp) { res.writeHead(503); return res.end(); }
    if (state.jwksMode === 'redirect') { res.writeHead(302, { location: 'http://127.0.0.1:9/elsewhere' }); return res.end(); }
    if (state.jwksMode === 'big') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ keys: [RECOGNIZE_KEY.jwk], pad: 'x'.repeat(70 * 1024) })); }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ keys: [RECOGNIZE_KEY.jwk] }));
  });
  const env = {
    NODE_ENV: 'test', RECOGNIZE_P1_ENV_ID: ENV_ID, RECOGNIZE_SIGNIN_CLIENT_ID: 'lab-client', RECOGNIZE_SIGNIN_CLIENT_SECRET: SECRET, RECOGNIZE_SIGNIN_USERNAME: 'emma.real',
    RECOGNIZE_SIGNIN_TEST_BASE: `http://127.0.0.1:${idp.address().port}/${ENV_ID}`,
    RECOGNIZE: '1', RECOGNIZE_CUSTOMER: 'lab-customer', RECOGNIZE_SERVICE_URL: 'https://auth.test.keyless.technology', RECOGNIZE_JWKS_TEST_URL: `http://127.0.0.1:${jwks.address().port}/jwks.json`,
  };
  return { env, state, close: () => { idp.close(); jwks.close(); } };
}

async function lab(env, { now } = {}) {
  const lines = [];
  const server = createApp({ env, log: (l) => lines.push(l), ...(now ? { now } : {}) }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const seen = [];
  const call = async (path, b) => {
    const res = await fetch(base + path, { method: b === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', 'x-workspace-id': 'r1' }, body: b === undefined ? undefined : JSON.stringify(b) });
    const text = await res.text(); seen.push(text);
    return { status: res.status, body: JSON.parse(text) };
  };
  return { server, call, lines, seen };
}

test('Real: held, refused and approved replies name the actual result, and a refusal or denial leaves it unrun', async (t) => {
  let clock = Date.now();
  const f = await fakes(); const { server, call } = await lab(f.env, { now: () => clock }); t.after(() => { server.close(); f.close(); });
  await call('/api/signin', { password: PASSWORD });
  for (const [prompt, heldPart, approvedPart] of [
    ['Send 20,000 miles to my brother', /20,000 miles to daniel\.hartley/, /20,000 miles went to daniel\.hartley/],
    ['Change my email to emma@mail.example', /emma@mail\.example/, /email is now emma@mail\.example/],
    ['Refund my cancelled flight, $480', /refund of \$480/, /refund of \$480 was issued/],
  ]) {
    const { c, jwt } = await realHold(call, prompt);
    assert.equal(c.body.run.source, 'real');
    assert.match(c.body.run.reply, heldPart);
    const st = await call(`/api/holds/${c.body.hold.id}/start`, {});
    const iat = Math.floor(Date.now() / 1000);
    const wrongPerson = recognizeJwt({ username: 'not-the-signed-in-person', td: st.body.transactionData, iat, exp: iat + 300 });
    const refused = await call(`/api/holds/${c.body.hold.id}/face`, { jwt: wrongPerson });
    assert.equal(refused.body.attempt.check.ok, false);
    assert.match(refused.body.run.reply, heldPart);
    const approved = await call(`/api/holds/${c.body.hold.id}/face`, { jwt });
    assert.equal(approved.body.run.status, 'approved');
    assert.match(approved.body.run.reply, approvedPart);
  }
  const denied = await call('/api/chat', { prompt: 'Refund my cancelled flight, $480' });
  await call(`/api/holds/${denied.body.hold.id}/deny`, {});
  const deniedRun = (await call('/api/session')).body.runs.at(-1);
  assert.match(deniedRun.reply, /denied.*refund of \$480/);
  assert.equal(deniedRun.ran, null);
  await call('/api/chat', { prompt: 'Send 20,000 miles to my brother' });
  clock += 301_000;
  const lapsedRun = (await call('/api/session')).body.runs.at(-1);
  assert.match(lapsedRun.reply, /lapsed.*20,000 miles/);
  assert.equal(lapsedRun.ran, null);
  const over = await call('/api/chat', { prompt: 'Refund $3,000' });
  assert.match(over.body.run.reply, /refund of \$3,000.*refused/);
  assert.equal(over.body.run.ran, null);
});

test('Real settings: every value is checked; placeholders and other hosts keep Real off', () => {
  assert.equal(recognizeConfig({}).problem, 'RECOGNIZE (set it to 1)');
  const ok = { RECOGNIZE: '1', RECOGNIZE_CUSTOMER: 'c1', RECOGNIZE_SERVICE_URL: 'https://a.keyless.technology', RECOGNIZE_JWKS_URL: 'https://a.keyless.technology/customers/c1/.well-known/jwks.json' };
  assert.equal(recognizeConfig(ok).problem, undefined);
  assert.equal(recognizeConfig({ ...ok, RECOGNIZE_JWKS_URL: 'https://evil.example/jwks.json' }).problem, 'RECOGNIZE_JWKS_URL');
  assert.equal(recognizeConfig({ ...ok, RECOGNIZE_JWKS_URL: 'http://a.keyless.technology/jwks.json' }).problem, 'RECOGNIZE_JWKS_URL');
  assert.equal(recognizeConfig({ ...ok, RECOGNIZE_SERVICE_URL: 'https://keyless.technology.evil.example' }).problem, 'RECOGNIZE_SERVICE_URL');
  assert.equal(recognizeConfig({ ...ok, RECOGNIZE_CUSTOMER: 'replace-me' }).problem, 'RECOGNIZE_CUSTOMER');
  assert.equal(recognizeConfig({ ...ok, NODE_ENV: 'test', RECOGNIZE_JWKS_TEST_URL: 'http://evil.example/j' }).problem, 'RECOGNIZE_JWKS_TEST_URL');
  assert.match(recognizeConfig({ ...ok, RECOGNIZE_JWKS_TEST_URL: 'http://127.0.0.1:9/j' }).problem, /tests only/, 'a test URL outside the tests keeps Real off');
  // Every placeholder in .env.example keeps Real off on its own.
  const example = Object.fromEntries(readFileSync(new URL('../.env.example', import.meta.url), 'utf8').split('\n').map((l) => l.match(/^([A-Z_0-9]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2]]));
  for (const k of ['RECOGNIZE_CUSTOMER', 'RECOGNIZE_SERVICE_URL', 'RECOGNIZE_JWKS_URL']) assert.equal(recognizeConfig({ ...ok, [k]: example[k] }).problem, k, `${k} placeholder`);
  for (const k of ['RECOGNIZE_P1_ENV_ID', 'RECOGNIZE_SIGNIN_CLIENT_ID', 'RECOGNIZE_SIGNIN_CLIENT_SECRET', 'RECOGNIZE_SIGNIN_USERNAME']) {
    const filled = { RECOGNIZE_P1_ENV_ID: ENV_ID, RECOGNIZE_P1_REGION: 'com', RECOGNIZE_SIGNIN_CLIENT_ID: 'c', RECOGNIZE_SIGNIN_CLIENT_SECRET: SECRET, RECOGNIZE_SIGNIN_USERNAME: 'u', [k]: example[k] };
    assert.equal(signinConfig(filled, {}).problem, k, `${k} placeholder`);
  }
  assert.match(signinConfig({ RECOGNIZE_P1_ENV_ID: ENV_ID, RECOGNIZE_SIGNIN_CLIENT_ID: 'c', RECOGNIZE_SIGNIN_CLIENT_SECRET: SECRET, RECOGNIZE_SIGNIN_USERNAME: 'u', RECOGNIZE_SIGNIN_TEST_BASE: 'http://127.0.0.1:9/x' }, { RECOGNIZE_SIGNIN_TEST_BASE: 'http://127.0.0.1:9/x' }).problem ?? '', /tests only/);
  const s = { RECOGNIZE_P1_ENV_ID: ENV_ID, RECOGNIZE_SIGNIN_CLIENT_ID: 'c', RECOGNIZE_SIGNIN_CLIENT_SECRET: 's', RECOGNIZE_SIGNIN_USERNAME: 'u' };
  assert.equal(signinConfig(s).problem, undefined);
  assert.equal(signinConfig({ ...s, RECOGNIZE_P1_ENV_ID: '00000000-0000-0000-0000-000000000000' }).problem, 'RECOGNIZE_P1_ENV_ID');
  assert.equal(signinConfig({ ...s, RECOGNIZE_SIGNIN_CLIENT_ID: 'replace-me' }).problem, 'RECOGNIZE_SIGNIN_CLIENT_ID');
  assert.equal(signinConfig({ ...s, RECOGNIZE_P1_REGION: 'mars' }).problem, 'RECOGNIZE_P1_REGION');
});

test('Real: pi.flow sign-in, a held call, a Recognize result verified against the key set, and the call runs', async (t) => {
  const f = await fakes(); const { server, call, lines, seen } = await lab(f.env); t.after(() => { server.close(); f.close(); });
  assert.equal((await call('/api/info')).body.source, 'real', 'Real is the default when configured');
  const q = await call('/api/chat', { prompt: 'Refund $480' });
  assert.equal(q.body.signinNeeded, true);
  assert.equal((await call('/api/signin', { password: 'wrong-password' })).status, 401);
  const s = await call('/api/signin', { password: PASSWORD });
  assert.equal(s.status, 200, JSON.stringify(s.body));
  assert.equal(s.body.user.sub, SUB);
  assert.equal(f.state.authorize.response_mode, 'pi.flow');
  assert.equal(f.state.authorize.code_challenge_method, 'S256');
  const c = await call('/api/chat', { prompt: 'Refund my cancelled flight, $480' });
  assert.equal(c.body.run.status, 'held');
  assert.equal((await call(`/api/holds/${c.body.hold.id}/misuse`, { kind: 'tampered' })).status, 409, 'misuse is Mock only');
  const st = await call(`/api/holds/${c.body.hold.id}/start`, {});
  assert.equal(st.body.username, SUB);
  assert.deepEqual(st.body.recognize, { customer: 'lab-customer', serviceUrl: 'https://auth.test.keyless.technology', sdkVersion: '3.2.0' });
  const iat = Math.floor(Date.now() / 1000);
  const someoneElse = recognizeJwt({ username: 'other-user', td: st.body.transactionData, iat, exp: iat + 300 });
  const refused = await call(`/api/holds/${c.body.hold.id}/face`, { jwt: someoneElse });
  assert.equal(refused.body.attempt.check.field, 'username');
  assert.equal(refused.body.hold.status, 'pending');
  const good = recognizeJwt({ username: SUB, td: st.body.transactionData, iat, exp: iat + 300 });
  const f2 = await call(`/api/holds/${c.body.hold.id}/face`, { jwt: good });
  assert.equal(f2.body.approved, true, JSON.stringify(f2.body.attempt?.check));
  assert.equal(f2.body.run.status, 'approved');
  assert.match(f2.body.run.reply, /refund of \$480 was issued/);
  const face = f2.body.run.hops.find((h) => h.kind === 'face-check');
  assert.equal(face.mock, false, 'the Recognize leg is REAL');
  assert.ok(f2.body.run.hops.filter((h) => ['prompt', 'tool-dispatched', 'agent-reply'].includes(h.kind)).every((h) => h.mock === true), 'the agent and tool stay simulated in Real');
  const obs = await call(`/api/run-observability?runId=${c.body.run.id}`);
  assert.equal(obs.body.record.source, 'real');
  assert.equal(obs.body.record.coverage.person, 'response');
  // The password and the client secret appear in no answer and no log line.
  for (const text of [...seen, ...lines]) { assert.ok(!text.includes(PASSWORD), 'password leaked'); assert.ok(!text.includes(SECRET), 'secret leaked'); }
});

test('Real read reply carries the itinerary from the simulated tool result', async (t) => {
  const f = await fakes(); const { server, call } = await lab(f.env); t.after(() => { server.close(); f.close(); });
  await call('/api/signin', { password: PASSWORD });
  const c = await call('/api/chat', { prompt: "What's on my itinerary?" });
  assert.equal(c.body.run.source, 'real');
  assert.equal(c.body.run.call.tool, 'get_itinerary');
  assert.equal(c.body.run.status, 'allowed');
  assert.match(c.body.run.reply, /Flight PGA 104, Boston to London, 12 March, seat 14A/);
  assert.equal(c.body.run.hops.at(-1).kind, 'agent-reply');
  assert.equal(c.body.run.hops.at(-1).mock, true, 'the reply remains clearly simulated in Real');
});

test('Real: the key set down or failing gives 503 and the call stays held', async (t) => {
  const f = await fakes(); const { server, call } = await lab(f.env); t.after(() => { server.close(); f.close(); });
  await call('/api/signin', { password: PASSWORD });
  const c = await call('/api/chat', { prompt: 'Send 20,000 miles to my brother' });
  const st = await call(`/api/holds/${c.body.hold.id}/start`, {});
  f.state.jwksUp = false;
  const iat = Math.floor(Date.now() / 1000);
  const r = await call(`/api/holds/${c.body.hold.id}/face`, { jwt: recognizeJwt({ username: SUB, td: st.body.transactionData, iat, exp: iat + 300 }) });
  assert.equal(r.status, 503);
  assert.equal(r.body.hold.status, 'pending');
  assert.equal((await call(`/api/holds/${c.body.hold.id}/face`, { jwt: 'x' })).status, 503, 'never an approval without the key set');
});

test('Real: an MFA step after the password is refused in plain words', async (t) => {
  const f = await fakes({ mfa: true }); const { server, call } = await lab(f.env); t.after(() => { server.close(); f.close(); });
  const s = await call('/api/signin', { password: PASSWORD });
  assert.equal(s.status, 409);
  assert.equal(s.body.error, 'signin_step_unsupported');
});

test('Real switches back to Mock and back, and each switch clears the sign-in', async (t) => {
  const f = await fakes(); const { server, call } = await lab(f.env); t.after(() => { server.close(); f.close(); });
  await call('/api/signin', { password: PASSWORD });
  assert.equal((await call('/api/mode', { source: 'mock' })).status, 200);
  assert.equal((await call('/api/session')).body.signedIn, false, 'Mock starts signed out (rule 11: a persona sign-in is a deliberate step)');
  assert.equal((await call('/api/mode', { source: 'real' })).status, 200);
  assert.equal((await call('/api/session')).body.signedIn, false);
});

const realHold = async (call, prompt = 'Refund my cancelled flight, $480') => {
  await call('/api/signin', { password: PASSWORD });
  const c = await call('/api/chat', { prompt });
  const st = await call(`/api/holds/${c.body.hold.id}/start`, {});
  const iat = Math.floor(Date.now() / 1000);
  return { c, jwt: recognizeJwt({ username: SUB, td: st.body.transactionData, iat, exp: iat + 300 }) };
};

test('Real: a Deny during the key-set fetch wins; the approval answers 409 superseded and nothing runs', async (t) => {
  const f = await fakes(); const { server, call } = await lab(f.env); t.after(() => { server.close(); f.close(); });
  const { c, jwt } = await realHold(call);
  f.state.jwksDelay = 150;
  const [face, deny] = await Promise.all([call(`/api/holds/${c.body.hold.id}/face`, { jwt }), new Promise((r) => setTimeout(r, 40)).then(() => call(`/api/holds/${c.body.hold.id}/deny`, {}))]);
  assert.equal(deny.status, 200);
  assert.equal(face.status, 409);
  assert.equal(face.body.error, 'superseded');
  const run = (await call('/api/session')).body.runs.find((r) => r.id === c.body.run.id);
  assert.equal(run.status, 'denied'); assert.equal(run.ran, null);
});

test('Real: the key set is never followed through a redirect, never read past 64 KB, and cached 10 minutes', async (t) => {
  let clock = Date.now();
  const f = await fakes(); const { server, call } = await lab(f.env, { now: () => clock }); t.after(() => { server.close(); f.close(); });
  let h = await realHold(call);
  f.state.jwksMode = 'redirect';
  assert.equal((await call(`/api/holds/${h.c.body.hold.id}/face`, { jwt: h.jwt })).status, 503, 'a redirect is not a key set');
  f.state.jwksMode = 'big';
  assert.equal((await call(`/api/holds/${h.c.body.hold.id}/face`, { jwt: h.jwt })).status, 503, 'an oversize key set is refused');
  f.state.jwksMode = 'ok';
  const hits = f.state.jwksHits;
  assert.equal((await call(`/api/holds/${h.c.body.hold.id}/face`, { jwt: h.jwt })).body.approved, true);
  h = await realHold(call, 'Send 20,000 miles to my brother');
  assert.equal((await call(`/api/holds/${h.c.body.hold.id}/face`, { jwt: 'x' })).body.attempt.check.field, 'token');
  assert.equal(f.state.jwksHits, hits + 1, 'the second check used the cached key set');
  clock += 11 * 60_000;
  await call(`/api/holds/${h.c.body.hold.id}/deny`, {});
  h = await realHold(call, 'Send 20,000 miles to my brother');
  await call(`/api/holds/${h.c.body.hold.id}/face`, { jwt: 'x' });
  assert.equal(f.state.jwksHits, hits + 2, 'after 10 minutes the key set is fetched again');
});

test('Real: an oversize JWT is refused before any check; Reset keeps the mode the presenter chose', async (t) => {
  const f = await fakes(); const { server, call } = await lab(f.env); t.after(() => { server.close(); f.close(); });
  const { c } = await realHold(call);
  const hits = f.state.jwksHits;
  assert.equal((await call(`/api/holds/${c.body.hold.id}/face`, { jwt: 'a'.repeat(16385) })).status, 400);
  assert.equal(f.state.jwksHits, hits);
  await call('/api/mode', { source: 'mock' });
  assert.equal((await call('/api/reset', {})).body.source, 'mock');
  await call('/api/mode', { source: 'real' });
  assert.equal((await call('/api/reset', {})).body.source, 'real');
});
