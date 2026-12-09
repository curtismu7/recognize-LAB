import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, MISUSES } from '../server/src/app.js';
import { mockSignInRefusal } from '../server/src/guards.js';
import { installNetguard } from '../server/src/netguard.js';
import { request as httpRequest } from 'node:http';
const withHost = (base, host) => new Promise((resolve, reject) => { const u = new URL(`${base}/api/info`); const r = httpRequest({ host: u.hostname, port: u.port, path: u.pathname, headers: { host } }, (res) => { res.resume(); resolve(res.statusCode); }); r.on('error', reject); r.end(); });

async function lab({ env = {}, now } = {}) {
  const lines = [];
  const server = createApp({ env: { ALLOW_MOCK_SIGNIN: '1', NODE_ENV: 'test', ...env }, log: (l) => lines.push(l), ...(now ? { now } : {}) }).listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, body, { ws = 'w1', headers = {} } = {}) => {
    const res = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST', headers: { 'content-type': 'application/json', 'x-workspace-id': ws, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  return { server, call, base, lines };
}
const signIn = (call, opts) => call('/api/signin', {}, opts);
const hold = async (call, prompt = 'Refund my cancelled flight, $480', opts) => { const s = await call('/api/session', undefined, opts); if (!s.body.signedIn) await signIn(call, opts); return (await call('/api/chat', { prompt }, opts)).body; };

test('health, info and the default mode', async (t) => {
  const { server, call } = await lab(); t.after(() => server.close());
  const h = await call('/api/health');
  assert.equal(h.body.schema, 'demo-health/1');
  const i = await call('/api/info');
  assert.equal(i.body.source, 'mock');
  assert.equal(i.body.realAvailable, false);
  assert.ok(i.body.realMissing.includes('RECOGNIZE_SIGNIN_CLIENT_ID'));
  assert.deepEqual(Object.keys(i.body.misuses).sort(), Object.keys(MISUSES).sort());
});

test('Mock replies carry the requested result for every prompt family', async (t) => {
  const { server, call } = await lab(); t.after(() => server.close());
  const data = await hold(call, "What's on my itinerary?");
  assert.match(data.run.reply, /Flight PGA 104, Boston to London, 12 March, seat 14A/);
  for (const [prompt, part, approvedPart] of [
    ['Refund my cancelled flight, $480', 'refund of $480', 'refund of $480 was issued'],
    ['Send 20,000 miles to my brother', '20,000 miles to daniel.hartley', '20,000 miles went to daniel.hartley'],
    ['Change my email to emma@mail.example', 'email to emma@mail.example', 'email is now emma@mail.example'],
    ['Refund $3,000', /refund of \$3,000.*refused/, null],
  ]) {
    const c = await hold(call, prompt);
    assert.equal(c.madeCall, true);
    if (part instanceof RegExp) assert.match(c.run.reply, part);
    else assert.ok(c.run.reply.toLowerCase().includes(part.toLowerCase()), `${prompt}: ${c.run.reply}`);
    if (approvedPart) {
      if (c.run.status === 'held') {
        const n = await call(`/api/holds/${c.hold.id}/face`, { match: false });
        assert.match(n.body.run.reply, /face did not match|no face match/i);
        assert.ok(n.body.run.reply.toLowerCase().includes(part.toLowerCase()), `failed face check still names the call: ${n.body.run.reply}`);
        await call(`/api/holds/${c.hold.id}/face`, { match: true });
      }
      const run = (await call('/api/session')).body.runs.at(-1);
      assert.equal(run.status, 'approved');
      assert.ok(run.reply.includes(approvedPart), `${prompt}: ${run.reply}`);
    }
  }
});

test('Mock: a held $480 refund, a face match, the check passes and the call runs once', async (t) => {
  const { server, call } = await lab(); t.after(() => server.close());
  const c = await hold(call);
  assert.equal(c.run.status, 'held');
  assert.equal(c.run.hops.at(-1).verdict, 'held');
  const f = await call(`/api/holds/${c.hold.id}/face`, { match: true });
  assert.equal(f.body.approved, true);
  assert.equal(f.body.run.status, 'approved');
  assert.equal(f.body.run.ran.result.refunded, 480);
  assert.ok(f.body.attempt.check.checks.every((x) => x.outcome === 'pass'));
  assert.deepEqual(f.body.run.hops.map((h) => h.kind), ['prompt', 'gateway-check', 'policy-check', 'approval-required', 'face-check', 'gateway-check', 'approval-check', 'tool-dispatched', 'agent-reply']);
  assert.ok(f.body.run.hops.every((h) => h.mock === true), 'Mock hops never carry a REAL label');
  const again = await call(`/api/holds/${c.hold.id}/face`, { match: true });
  assert.equal(again.status, 409, 'a second approval of the same hold is refused');
});

test('Mock: no match, Deny and a lapse leave the call unrun', async (t) => {
  let clock = Date.UTC(2026, 11, 6, 12);
  const { server, call } = await lab({ now: () => clock }); t.after(() => server.close());
  let c = await hold(call);
  const n = await call(`/api/holds/${c.hold.id}/face`, { match: false });
  assert.equal(n.body.noMatch, true);
  assert.equal(n.body.hold.status, 'pending');
  const d = await call(`/api/holds/${c.hold.id}/deny`, {});
  assert.equal(d.body.run.status, 'denied');
  assert.match(d.body.run.reply, /denied.*refund of \$480/);
  assert.equal(d.body.run.ran, null);
  c = await hold(call, 'Send 20,000 miles to my brother');
  clock += 301_000;
  const s = await call('/api/session');
  assert.equal(s.body.hold.status, 'lapsed');
  assert.match(s.body.runs.at(-1).reply, /lapsed.*20,000 miles/);
  assert.equal(s.body.runs.at(-1).ran, null);
  assert.equal((await call(`/api/holds/${c.hold.id}/face`, { match: true })).status, 409);
});

test('Mock: each misuse is refused on its field, spends nothing and runs nothing', async (t) => {
  const { server, call } = await lab(); t.after(() => server.close());
  const want = { changed_call: 'fields', other_agent: 'fields', expired: 'iat', other_face: 'username', tampered: 'signature' };
  const c = await hold(call);
  assert.equal((await call(`/api/holds/${c.hold.id}/misuse`, { kind: 'reuse' })).status, 409, 'nothing to reuse before a first approval');
  for (const [kind, field] of Object.entries(want)) {
    const m = await call(`/api/holds/${c.hold.id}/misuse`, { kind });
    assert.equal(m.body.refused, true, kind);
    assert.equal(m.body.attempt.check.field, field, `${kind}: ${m.body.attempt.check.reason}`);
    assert.equal(m.body.hold.status, 'pending', kind);
  }
  const ok = await call(`/api/holds/${c.hold.id}/face`, { match: true });
  assert.equal(ok.body.approved, true, 'misuses did not spend the approval path');
  const c2 = await hold(call);
  const r = await call(`/api/holds/${c2.hold.id}/misuse`, { kind: 'reuse' });
  assert.equal(r.body.attempt.check.field, 'nonce');
  assert.match(r.body.attempt.check.reason, /already used/);
  assert.equal((await call(`/api/holds/${c2.hold.id}/misuse`, { kind: 'nope' })).status, 400);
});

test('holds: other ids, other workspaces, mode switch, Reset and New chat', async (t) => {
  const { server, call } = await lab(); t.after(() => server.close());
  const c = await hold(call);
  assert.equal((await call('/api/holds/not-a-hold/face', { match: true })).status, 409);
  assert.equal((await call(`/api/holds/${c.hold.id}/face`, { match: true }, { ws: 'w2' })).status, 409, 'another workspace');
  assert.equal((await call('/api/chat', { prompt: 'Refund $480' })).status, 409, 'chat waits for the open hold');
  await call('/api/chat/new', {});
  assert.equal((await call(`/api/holds/${c.hold.id}/face`, { match: true })).status, 409);
  const c2 = await hold(call);
  await call('/api/reset', {});
  assert.equal((await call(`/api/holds/${c2.hold.id}/face`, { match: true })).status, 409);
  const c3 = await hold(call);
  assert.equal((await call('/api/mode', { source: 'real' })).status, 409);
  await call('/api/mode', { source: 'mock' });
  assert.equal((await call(`/api/holds/${c3.hold.id}/face`, { match: true })).status, 409);
});

test('sign-out: no sign-in means no chat call and no approval', async (t) => {
  const { server, call } = await lab(); t.after(() => server.close());
  const c = await hold(call);
  await call('/api/signout', {});
  assert.equal((await call(`/api/holds/${c.hold.id}/face`, { match: true })).status, 409, 'sign-out clears the hold');
  const q = await call('/api/chat', { prompt: 'Refund $480' });
  assert.equal(q.body.signinNeeded, true);
  assert.equal(q.body.madeCall, false);
  const s = await call('/api/signin', {});
  assert.equal(s.body.user.simulated, true);
});

test('a triple click on Approve: one check, one approved answer, one run (20 trials)', async (t) => {
  const { server, call } = await lab(); t.after(() => server.close());
  for (let i = 0; i < 20; i += 1) {
    const c = await hold(call);
    const answers = await Promise.all([0, 1, 2].map(() => call(`/api/holds/${c.hold.id}/face`, { match: true })));
    assert.equal(answers.filter((a) => a.body.approved === true).length, 1, `trial ${i}: ${answers.map((a) => a.status)}`);
    const s = await call('/api/session');
    const run = s.body.runs.find((r) => r.id === c.run.id);
    assert.equal(run.attempts.filter((a) => a.check?.ok).length, 1, 'one passing check');
    assert.equal(run.hops.filter((h) => h.kind === 'tool-dispatched').length, 1, 'one run');
  }
});

test('race: approve H1 while H1 is denied and a new call H2 is held: H2 never runs on H1’s approval (30 trials)', async (t) => {
  const { server, call } = await lab(); t.after(() => server.close());
  for (let i = 0; i < 30; i += 1) {
    await call('/api/chat/new', {});
    const h1 = await hold(call);
    const [face, deny, chat] = await Promise.all([
      call(`/api/holds/${h1.hold.id}/face`, { match: true }),
      call(`/api/holds/${h1.hold.id}/deny`, {}),
      call('/api/chat', { prompt: 'Send 20,000 miles to my brother' }),
    ]);
    const s = (await call('/api/session')).body;
    const r1 = s.runs.find((r) => r.id === h1.run.id);
    if (face.body.approved === true) assert.equal(r1.status, 'approved', 'approved:true only when this request ran H1');
    else assert.notEqual(r1.status, 'approved');
    if (deny.status === 200) assert.equal(face.body.approved === true, false, 'Deny won, so the approval did not run');
    if (chat.body.madeCall) {
      const r2 = s.runs.find((r) => r.id === chat.body.run.id);
      assert.equal(r2.ran ?? null, null, `trial ${i}: H2 ran with no approval of its own`);
      assert.equal(r2.attempts.length, 0);
      if (s.hold?.id === chat.body.hold?.id) await call(`/api/holds/${s.hold.id}/deny`, {});
    }
  }
});

test('approve racing deny: approved:true is never returned for a hold that ended denied (30 trials)', async (t) => {
  const { server, call } = await lab(); t.after(() => server.close());
  for (let i = 0; i < 30; i += 1) {
    const c = await hold(call);
    const [face] = await Promise.all([call(`/api/holds/${c.hold.id}/face`, { match: true }), call(`/api/holds/${c.hold.id}/deny`, {})]);
    const run = (await call('/api/session')).body.runs.find((r) => r.id === c.run.id);
    assert.equal(face.body.approved === true, run.status === 'approved', `trial ${i}: ${face.status} ${run.status}`);
  }
});

test('Mock sign-in (rule 11): starts signed out; each guard alone refuses; the lab-proxy is allowed', async (t) => {
  const { server, call } = await lab(); t.after(() => server.close());
  assert.equal((await call('/api/session')).body.signedIn, false);
  assert.equal((await call('/api/chat', { prompt: 'Refund my cancelled flight, $480' })).body.signinNeeded, true);
  assert.equal((await call('/api/signin', {}, { headers: { 'x-forwarded-for': '10.0.0.5' } })).status, 403);
  assert.equal((await call('/api/signin', {}, { headers: { 'x-forwarded-host': 'evil.example' } })).status, 403);
  assert.equal((await call('/api/signin', {}, { headers: { 'x-forwarded-host': 'local.ping-devops.com:8443', 'x-forwarded-proto': 'https' } })).status, 200);
  for (const env of [{ ALLOW_MOCK_SIGNIN: '' }, { ALLOW_MOCK_SIGNIN: 'true' }, { IDP: 'pingone' }]) {
    const other = await lab({ env }); t.after(() => other.server.close());
    const r = await other.call('/api/signin', {});
    assert.equal(r.status, 403, JSON.stringify(env));
    assert.equal(r.body.error, 'mock_signin_off');
  }
  const ok = { env: { ALLOW_MOCK_SIGNIN: '1' } };
  assert.equal(mockSignInRefusal({ ...ok, bind: '127.0.0.1' }), null);
  assert.match(mockSignInRefusal({ ...ok, bind: '172.17.0.2' }), /non-loopback/);
  assert.equal(mockSignInRefusal({ env: { ALLOW_MOCK_SIGNIN: '1', RECOGNIZE_PUBLISH: 'loopback' }, bind: '172.17.0.2' }), null, 'Docker: loopback-only publish');
  assert.equal(mockSignInRefusal({ env: { ALLOW_MOCK_SIGNIN: '1', NODE_ENV: 'production' }, bind: '172.17.0.2' }) === null, false, 'NODE_ENV is not a guard');
});

test('signed out mid-hold: no approval; a malformed body never echoes the password', async (t) => {
  const { server, call, base } = await lab(); t.after(() => server.close());
  const c = await hold(call);
  await call('/api/signout', {});
  assert.equal((await call(`/api/holds/${c.hold.id}/face`, { match: true })).status, 409, 'the hold went with the sign-in');
  const res = await fetch(`${base}/api/signin`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-workspace-id': 'w1' }, body: 'Sup3rSecretPw' });
  const text = await res.text();
  assert.equal(res.status, 400);
  assert.ok(!text.includes('Sup3rSecretPw'), text);
  const x = await fetch(`${base}/api/reset`, { method: 'POST', headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }, body: '{}' });
  assert.equal(x.status, 403, 'a cross-site write is refused even with no Origin');
});

test('mode contract: exactly { source }, Real 409 when not configured', async (t) => {
  const { server, call } = await lab(); t.after(() => server.close());
  assert.equal((await call('/api/mode', { source: 'real' })).status, 409);
  assert.equal((await call('/api/mode', { source: 'mock', extra: 1 })).status, 400);
  assert.equal((await call('/api/mode', { source: 'other' })).status, 400);
  assert.equal((await call('/api/mode', { source: 'mock' })).status, 200);
});

test('guards: Host 421, cross-origin 403, JSON only 415, size and workspace limits', async (t) => {
  const { server, call, base } = await lab(); t.after(() => server.close());
  assert.equal(await withHost(base, 'evil.example'), 421);
  assert.equal(await withHost(base, 'recognize-lab.local.ping-devops.com:8443'), 200);
  assert.equal((await call('/api/chat', { prompt: 'hi' }, { headers: { origin: 'https://evil.example' } })).status, 403);
  const plain = await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'x' });
  assert.equal(plain.status, 415);
  assert.equal((await call('/api/chat', { prompt: 'x'.repeat(30000) })).status, 413);
  assert.equal((await call('/api/info', undefined, { ws: 'bad id!' })).status, 400);
  assert.equal((await call('/api/chat', { prompt: 'refund ‮$480' })).status, 400);
});

test('Mock makes zero outbound calls across a whole run; decisions are logged without tokens', async (t) => {
  const { server, call, lines } = await lab(); t.after(() => server.close());
  const before = installNetguard().attempts().length;
  const c = await hold(call);
  for (const kind of ['tampered', 'other_face']) await call(`/api/holds/${c.hold.id}/misuse`, { kind });
  await call(`/api/holds/${c.hold.id}/face`, { match: true });
  await call('/api/chat', { prompt: "What's on my itinerary?" });
  assert.equal(installNetguard().attempts().length, before);
  assert.equal(lines.filter((l) => /recognize-lab decision .*stage=approval-check result=allowed/.test(l)).length, 1, 'each decision is logged once');
  assert.equal(lines.filter((l) => /stage=policy/.test(l)).length, 2, 'one policy line per run, not one per update');
  assert.ok(lines.every((l) => !/eyJ/.test(l)), 'no JWT in the logs');
});

test('the story pack switch clears work and changes the chips', async (t) => {
  const { server, call } = await lab(); t.after(() => server.close());
  await hold(call);
  const p = await call('/api/pack', { pack: 'finance' });
  assert.match(p.body.chips[1], /disputed charge/);
  assert.equal((await call('/api/session')).body.hold, null);
  assert.equal((await call('/api/pack', { pack: 'space' })).status, 400);
});

test('GET /api/shelf answers { shelfUrl } (the header Shelf link), never a 404', async (t) => {
  const { server, call } = await lab({ env: { SHELF_URL: 'https://shelf.example' } }); t.after(() => server.close());
  const r = await call('/api/shelf');
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { shelfUrl: 'https://shelf.example' });
});

test('the app page carries a CSP that allows no outside connection, and the scanner page cannot be framed by another site', async (t) => {
  const { existsSync } = await import('node:fs');
  if (!existsSync(new URL('../dist/index.html', import.meta.url))) { t.skip('no build (npm run build)'); return; }
  const { server, base } = await lab(); t.after(() => server.close());
  const page = await fetch(`${base}/`, { headers: { accept: 'text/html' } });
  const csp = page.headers.get('content-security-policy');
  assert.match(csp, /connect-src 'self';/);
  assert.match(csp, /frame-ancestors 'self'/);
  assert.doesNotMatch(csp, /datadog|https:/i);
  const frame = await fetch(`${base}/face-approve.html`);
  assert.equal(frame.headers.get('content-security-policy'), "frame-ancestors 'self'");
  const direct = await fetch(`${base}/index.html`);
  assert.equal(direct.headers.get('content-security-policy'), csp, 'the page has the same CSP however it is asked for');
  const head = await fetch(`${base}/`, { method: 'HEAD', headers: { accept: 'text/html' } });
  assert.equal(head.status, 200);
});

test('a Docker publish on another host port (HOST_PORT) still passes the Host check on loopback, and only that port', async (t) => {
  const { server, base } = await lab({ env: { PUBLISHED_PORT: '7900' } }); t.after(() => server.close());
  assert.equal(await withHost(base, '127.0.0.1:7900'), 200);
  assert.equal(await withHost(base, 'localhost:7900'), 200);
  assert.equal(await withHost(base, '127.0.0.1:7901'), 421);
});

