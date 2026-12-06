import test from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, createPrivateKey, generateKeyPairSync, sign } from 'node:crypto';
import { APPROVAL_MAX_AGE_S, STEPS, checkApproval, recognizeClaims, transactionFor } from '../server/src/approvalCheck.js';

// Test keys: P-256 by createECDH (rulebook), RSA by generateKeyPairSync('rsa') (not the EC path that aborted on Node 20).
function ecKey(kid) {
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const pub = ecdh.getPublicKey();
  const x = pub.subarray(1, 33).toString('base64url'); const y = pub.subarray(33).toString('base64url');
  const key = createPrivateKey({ key: { kty: 'EC', crv: 'P-256', x, y, d: ecdh.getPrivateKey().toString('base64url') }, format: 'jwk' });
  return { jwk: { kty: 'EC', crv: 'P-256', x, y, kid }, signWith: (data) => sign('sha256', data, { key, dsaEncoding: 'ieee-p1363' }) };
}
function rsaKey(kid) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const { n, e } = publicKey.export({ format: 'jwk' });
  return { jwk: { kty: 'RSA', n, e, kid }, signWith: (data) => sign('sha256', data, privateKey) };
}
const EC = ecKey('ec-1'); const RSA = rsaKey('rsa-1');
const JWKS = { keys: [EC.jwk, RSA.jwk] };
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function jwt(payload, { key = EC, alg = 'ES256', kid = key.jwk.kid, header } = {}) {
  const h = enc(header ?? { alg, kid, typ: 'JWT' }); const p = enc(payload);
  return `${h}.${p}.${key.signWith(Buffer.from(`${h}.${p}`)).toString('base64url')}`;
}

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);
const hold = { id: 'hold-1', call: { tool: 'issue_refund', args: { amount: 480 } }, risky: { amount: 480 }, sub: 'emma', agent: 'passenger-chat-agent' };
const expected = { challengeId: 'hold-1', tool: 'issue_refund', args: { amount: 480 }, agent: 'passenger-chat-agent' };
function setup({ at = NOW, nonce = 'n1', issuedFor = 'hold-1', used = [] } = {}) {
  const td = transactionFor(hold, { now: at, nonce });
  const nonces = { issued: (n) => (n === nonce ? issuedFor : undefined), used: (n) => used.includes(n), text: (n) => (n === nonce ? td : undefined) };
  const payload = { username: 'emma', td, iat: Math.floor(at / 1000), exp: Math.floor(at / 1000) + 300 };
  return { td, nonces, payload };
}
const run = (token, opts = {}) => checkApproval(token, { jwks: JWKS, expected, username: 'emma', now: NOW, ...opts });

test('a valid ES256 approval passes every step, and names the nonce to spend', async () => {
  const { nonces, payload } = setup();
  const r = await run(jwt(payload), { nonces });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.nonce, 'n1');
  assert.deepEqual(r.checks.map((c) => c.id), STEPS.map(([id]) => id));
  assert.ok(r.checks.every((c) => c.outcome === 'pass'));
});

test('a valid RS256 approval passes too (the algorithm comes from the key)', async () => {
  const { nonces, payload } = setup();
  const r = await run(jwt(payload, { key: RSA, alg: 'RS256' }), { nonces });
  assert.equal(r.ok, true, r.reason);
});

const refusals = [
  ['not a JWT', () => 'not-a-jwt', 'token'],
  ['JSON garbage in the parts', () => 'e30.bm90anNvbg.c2ln', 'token'],
  ['alg none', ({ payload }) => `${enc({ alg: 'none' })}.${enc(payload)}.x`, 'alg'],
  ['HS256', ({ payload }) => `${enc({ alg: 'HS256', kid: 'ec-1' })}.${enc(payload)}.c2ln`, 'alg'],
  ['unknown kid', ({ payload }) => jwt(payload, { kid: 'other' }), 'kid'],
  ['ES256 header on the RSA key', ({ payload }) => jwt(payload, { kid: 'rsa-1' }), 'kid'],
  ['changed td after signing', ({ payload }) => { const t = jwt(payload).split('.'); return [t[0], enc({ ...payload, td: payload.td.replace('480', '4800') }), t[2]].join('.'); }, 'signature'],
  ['signed by another key with the same kid', ({ payload }) => jwt(payload, { key: ecKey('ec-1') }), 'signature'],
  ['expired', ({ payload }) => jwt({ ...payload, exp: Math.floor(NOW / 1000) - 120 }), 'exp'],
  ['another person’s face', ({ payload }) => jwt({ ...payload, username: 'alex' }), 'username'],
  ['td not JSON', ({ payload }) => jwt({ ...payload, td: 'hello' }), 'td'],
  ['td with an extra field', ({ payload }) => jwt({ ...payload, td: JSON.stringify({ ...JSON.parse(payload.td), extra: 1 }) }), 'td'],
  ['nonce the lab never issued', ({ payload }) => jwt({ ...payload, td: JSON.stringify({ ...JSON.parse(payload.td), nonce: 'zz' }) }), 'nonce'],
];
for (const [name, make, field] of refusals) {
  test(`refused on ${field}: ${name}`, async () => {
    const s = setup();
    const r = await run(make(s), { nonces: s.nonces });
    assert.equal(r.ok, false);
    assert.equal(r.field, field, r.reason);
    assert.ok(r.checks.some((c) => c.id === field && c.outcome === 'fail'));
  });
}

test('refused on nonce: already used, or issued for another hold', async () => {
  const used = setup({ used: ['n1'] });
  assert.equal((await run(jwt(used.payload), { nonces: used.nonces })).field, 'nonce');
  const other = setup({ issuedFor: 'hold-2' });
  assert.equal((await run(jwt(other.payload), { nonces: other.nonces })).field, 'nonce');
});

test('refused on fields: the presented call or agent differs from what was signed', async () => {
  const s = setup();
  for (const exp of [{ ...expected, args: { amount: 1480 } }, { ...expected, agent: 'other-chat-agent' }, { ...expected, tool: 'transfer_miles' }, { ...expected, challengeId: 'hold-2' }]) {
    const r = await run(jwt(s.payload), { nonces: { ...s.nonces, issued: () => exp.challengeId }, expected: exp });
    assert.equal(r.field, 'fields', JSON.stringify(exp));
  }
});

test('refused on iat: older than the limit, or from the future', async () => {
  const s = setup();
  const late = await run(jwt(s.payload), { nonces: s.nonces, now: NOW + (APPROVAL_MAX_AGE_S + 1) * 1000 });
  assert.equal(late.field, 'iat');
  const early = await run(jwt(s.payload), { nonces: s.nonces, now: NOW - 120_000 });
  assert.equal(early.field, 'iat');
});

test('never throws on hostile input', async () => {
  for (const bad of [null, undefined, 42, {}, '', '.', '..', 'a.b.c', 'x'.repeat(20000), `${enc([])}.${enc([])}.x`, `${enc({ alg: 'ES256' })}.${enc({})}.!!`]) {
    const r = await checkApproval(bad, { jwks: { keys: 'nope' }, expected, username: 'emma', nonces: { issued: () => undefined, used: () => false } });
    assert.equal(r.ok, false);
  }
});

test('recognizeClaims reads username, falling back to sub', () => {
  assert.equal(recognizeClaims({ username: 'a', sub: 'b' }).username, 'a');
  assert.equal(recognizeClaims({ sub: 'b' }).username, 'b');
  assert.equal(recognizeClaims({}).username, null);
});

// Re-signs a setup's payload with td changed by fn (a fresh object, keys kept unless fn changes them).
const withTd = (s, fn) => ({ ...s.payload, td: JSON.stringify(fn(JSON.parse(s.td))) });

test('fields: the person is bound in the signed data (td.sub), and td must be exactly the issued string', async () => {
  const s = setup();
  assert.equal(JSON.parse(s.td).sub, 'emma');
  const otherSub = await run(jwt(withTd(s, (t) => ({ ...t, sub: 'alex' }))), { nonces: s.nonces });
  assert.equal(otherSub.field, 'fields');
  const reordered = await run(jwt(withTd(s, (t) => { const { v, ...rest } = t; return { ...rest, v }; })), { nonces: s.nonces });
  assert.equal(reordered.field, 'fields', 'same values in another order are not the issued string');
  const noText = await run(jwt(s.payload), { nonces: { issued: s.nonces.issued, used: s.nonces.used } });
  assert.equal(noText.field, 'fields', 'no issued string to compare means no approval');
});

test('fields: v, purpose and an extra or missing risky argument are refused', async () => {
  const s = setup();
  for (const fn of [(t) => ({ ...t, v: 2 }), (t) => ({ ...t, purpose: 'login' }), (t) => ({ ...t, args: { amount: 480, to: 'x' } }), (t) => ({ ...t, args: {} })]) {
    const r = await run(jwt(withTd(s, fn)), { nonces: s.nonces });
    assert.equal(r.field, 'fields', fn.toString());
  }
});

test('exp that is not a number, a key of the wrong curve, and a JWT iat outside the window are refused', async () => {
  const s = setup();
  assert.equal((await run(jwt({ ...s.payload, exp: 'soon' }), { nonces: s.nonces })).field, 'exp');
  const wrongCurve = { keys: [{ ...EC.jwk, crv: 'P-384' }] };
  assert.equal((await run(jwt(s.payload), { nonces: s.nonces, jwks: wrongCurve })).field, 'kid');
  assert.equal((await run(jwt({ ...s.payload, iat: Math.floor(NOW / 1000) + 600 }), { nonces: s.nonces })).field, 'iat', 'signed in the future');
  assert.equal((await run(jwt({ ...s.payload, iat: Math.floor(NOW / 1000) - 600 }), { nonces: s.nonces })).field, 'iat', 'signed before the transaction was issued');
  assert.equal((await run(jwt({ ...s.payload, iat: 'x' }), { nonces: s.nonces })).field, 'iat');
});
