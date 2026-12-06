// The approval check: the one code path, in Mock and Real, that decides whether a PingOne Recognize result approves THIS held call.
// The lab's own server runs it, standing in for the gateway; the Privilege gateway does not run this check (spec, out of scope).
// Never throws. Returns { ok, field, reason, checks } where checks lists every step with pass, fail or not reached, for the trace.
//
// Order (each step only if the one before passed):
//   token      three base64url parts with a JSON header and payload
//   alg        ES256 or RS256 only (never none, never an HMAC)
//   kid        a key with that id (or the only key of the right type) is in the JWKS
//   signature  WebCrypto verify with the algorithm the key states
//   exp        not passed (when present)
//   username   the face belongs to the signed-in user (the JWT's user claim, see recognizeClaims)
//   td         the transaction data is a JSON object with exactly the issued keys
//   nonce      issued by this lab for this hold, and not used before
//   fields     v, purpose, challengeId, tool, each risky argument, sub and agent equal the call presented now and the signed-in
//              person, and td is exactly the string this lab issued with that nonce
//   iat        issued within APPROVAL_MAX_AGE_S, and the JWT's own iat (when present) is not before the issue or in the future
import { webcrypto } from 'node:crypto';

export const APPROVAL_MAX_AGE_S = 300;
export const CLOCK_SKEW_S = 30;
const subtle = webcrypto.subtle;
const ALGS = {
  ES256: { kty: 'EC', crv: 'P-256', import: { name: 'ECDSA', namedCurve: 'P-256' }, verify: { name: 'ECDSA', hash: 'SHA-256' } },
  RS256: { kty: 'RSA', import: { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, verify: { name: 'RSASSA-PKCS1-v1_5' } },
};
export const STEPS = [
  ['token', 'The result is a well-formed JWT'],
  ['alg', 'Signed with ES256 or RS256'],
  ['kid', 'The signing key is in the Recognize key set (JWKS)'],
  ['signature', 'The signature verifies'],
  ['exp', 'The result has not expired'],
  ['username', 'The face belongs to the signed-in person'],
  ['td', 'The signed transaction is the one this lab issued'],
  ['nonce', 'Issued for this hold and not used before'],
  ['fields', 'Bound to this call: tool, details and agent'],
  ['iat', `Signed within the last ${APPROVAL_MAX_AGE_S} seconds`],
];
const TD_KEYS = ['v', 'purpose', 'challengeId', 'tool', 'args', 'sub', 'agent', 'iat', 'nonce'];
const b64json = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
const B64URL = /^[A-Za-z0-9_-]+$/;

// Where a Recognize result keeps what the check needs. The Web SDK puts the transaction data in `td` (Mobile SDK docs) and the
// user in `username` or `sub`; neither name is confirmed by an owner run yet (spike S3), so a correction is one edit here.
export function recognizeClaims(payload) {
  const username = typeof payload?.username === 'string' ? payload.username : typeof payload?.sub === 'string' ? payload.sub : null;
  return { td: payload?.td, username, exp: payload?.exp, iat: payload?.iat };
}

function pickKey(jwks, header, spec) {
  const keys = Array.isArray(jwks?.keys) ? jwks.keys.filter((k) => k && typeof k === 'object') : [];
  if (typeof header.kid === 'string') return keys.find((k) => k.kid === header.kid) ?? null;
  const same = keys.filter((k) => k.kty === spec.kty);
  return same.length === 1 ? same[0] : null;
}

// expected: { challengeId, tool, args, agent } built by the server from the call presented NOW and the hold id in the path.
// nonces: { issued(nonce) -> holdId | undefined, used(nonce) -> boolean, text(nonce) -> the exact td string issued with it }. username: the signed-in user's id. now: ms.
export async function checkApproval(jwt, { jwks, expected, username, nonces, now = Date.now(), maxAgeS = APPROVAL_MAX_AGE_S } = {}) {
  const checks = [];
  const pass = (id, evidence) => checks.push({ id, outcome: 'pass', evidence });
  const fail = (id, reason) => {
    checks.push({ id, outcome: 'fail', evidence: reason });
    for (const [rest] of STEPS.slice(STEPS.findIndex(([s]) => s === id) + 1)) checks.push({ id: rest, outcome: 'skip', evidence: 'not reached' });
    return { ok: false, field: id, reason, checks: label(checks) };
  };
  const label = (list) => list.map((c) => ({ ...c, label: STEPS.find(([s]) => s === c.id)?.[1] ?? c.id }));
  try {
    const parts = typeof jwt === 'string' && jwt.length <= 16384 ? jwt.split('.') : [];
    if (parts.length !== 3 || !parts.every((p) => p.length && B64URL.test(p))) return fail('token', 'The result is not a JWT.');
    let header; let payload;
    try { header = b64json(parts[0]); payload = b64json(parts[1]); } catch { return fail('token', 'The JWT header or payload is not JSON.'); }
    if (!header || typeof header !== 'object' || !payload || typeof payload !== 'object' || Array.isArray(payload)) return fail('token', 'The JWT header or payload is not a JSON object.');
    pass('token', 'Three parts, JSON header and payload.');
    const spec = Object.hasOwn(ALGS, header.alg) ? ALGS[header.alg] : null;
    if (!spec) return fail('alg', `Algorithm ${String(header.alg).slice(0, 20)} is refused: only ES256 and RS256 are accepted.`);
    pass('alg', header.alg);
    const jwk = pickKey(jwks, header, spec);
    if (!jwk) return fail('kid', 'No key in the key set matches this result.');
    if (jwk.kty !== spec.kty || (spec.crv && jwk.crv !== spec.crv)) return fail('kid', `The key ${String(jwk.kid ?? '').slice(0, 40)} is not a ${spec.kty} key for ${header.alg}.`);
    pass('kid', `Key ${String(jwk.kid ?? '(no id)').slice(0, 60)}`);
    let ok = false;
    try {
      const { kty, crv, x, y, n, e } = jwk;
      const key = await subtle.importKey('jwk', spec.kty === 'EC' ? { kty, crv, x, y } : { kty, n, e }, spec.import, false, ['verify']);
      ok = await subtle.verify(spec.verify, key, Buffer.from(parts[2], 'base64url'), Buffer.from(`${parts[0]}.${parts[1]}`));
    } catch { ok = false; }
    if (!ok) return fail('signature', 'The signature does not verify with that key: the result was changed or signed by someone else.');
    pass('signature', `Verified with ${header.alg}.`);
    const claims = recognizeClaims(payload);
    const nowS = Math.floor(now / 1000);
    if (claims.exp != null && (!Number.isFinite(claims.exp) || claims.exp + CLOCK_SKEW_S < nowS)) return fail('exp', 'The result has expired.');
    pass('exp', claims.exp == null ? 'No exp claim.' : `Expires at ${new Date(claims.exp * 1000).toISOString()}.`);
    if (!username || claims.username !== username) return fail('username', 'The face in this result belongs to a different person than the one signed in.');
    pass('username', 'Same person as the signed-in user.');
    let td;
    try { td = typeof claims.td === 'string' ? JSON.parse(claims.td) : null; } catch { td = null; }
    if (!td || typeof td !== 'object' || Array.isArray(td)) return fail('td', 'The result carries no transaction data this lab issued.');
    const keys = Object.keys(td).sort();
    if (keys.length !== TD_KEYS.length || !TD_KEYS.every((k) => keys.includes(k))) return fail('td', 'The signed transaction has other fields than the ones this lab issues.');
    pass('td', 'The fields this lab issues, and no others.');
    if (typeof td.nonce !== 'string') return fail('nonce', 'The lab never issued this approval.');
    if (nonces?.used?.(td.nonce)) return fail('nonce', 'This approval was already used: an approval runs one call, once.');
    if (nonces?.issued?.(td.nonce) === undefined) return fail('nonce', 'The lab never issued this approval, or the call it was issued for has ended.');
    if (nonces.issued(td.nonce) !== expected.challengeId) return fail('nonce', 'This approval was issued for another held call.');
    pass('nonce', 'Issued for this hold; not used before.');
    const want = { v: 1, purpose: 'approve_agent_call', challengeId: expected.challengeId, tool: expected.tool, sub: username, agent: expected.agent };
    for (const [k, v] of Object.entries(want)) if (td[k] !== v) return fail('fields', `The approval's ${k} does not match the call presented now.`);
    const args = td.args && typeof td.args === 'object' && !Array.isArray(td.args) ? td.args : null;
    const wantArgs = expected.args ?? {};
    if (!args || Object.keys(args).length !== Object.keys(wantArgs).length) return fail('fields', 'The approval covers different call details than the call presented now.');
    for (const [k, v] of Object.entries(wantArgs)) if (args[k] !== v) return fail('fields', `The approval's ${k} (${String(args[k]).slice(0, 60)}) does not match the call presented now (${String(v).slice(0, 60)}).`);
    if (typeof nonces.text !== 'function' || nonces.text(td.nonce) !== claims.td) return fail('fields', 'The signed transaction is not exactly the one this lab issued with that nonce.');
    pass('fields', 'Tool, details, person and agent match; the exact transaction this lab issued.');
    const age = nowS - td.iat;
    if (!Number.isFinite(age) || age < -CLOCK_SKEW_S) return fail('iat', 'The approval claims to be signed in the future.');
    if (age > maxAgeS) return fail('iat', `The approval is ${age} seconds old; the limit is ${maxAgeS}.`);
    if (claims.iat != null && (!Number.isFinite(claims.iat) || claims.iat > nowS + CLOCK_SKEW_S || claims.iat + CLOCK_SKEW_S < td.iat)) return fail('iat', 'The result was signed at a time outside this approval’s window.');
    pass('iat', `${Math.max(0, age)} seconds old.`);
    return { ok: true, field: null, reason: 'Bound to this call, this person and this agent; fresh; not used before.', checks: label(checks), nonce: td.nonce };
  } catch {
    return fail('token', 'The result could not be read.');
  }
}

// The transaction data the face check is asked to sign. Built by the server from the hold, never from a request. A fresh time
// and nonce on every Start, so each attempt has its own 300 s window and can be used once.
export function transactionFor(hold, { now = Date.now(), nonce }) {
  return JSON.stringify({ v: 1, purpose: 'approve_agent_call', challengeId: hold.id, tool: hold.call.tool, args: hold.risky, sub: hold.sub, agent: hold.agent, iat: Math.floor(now / 1000), nonce });
}
