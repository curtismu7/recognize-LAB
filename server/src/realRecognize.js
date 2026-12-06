// PingOne Recognize, Real: the settings the browser SDK needs, and the server's fetch of the Recognize key set (JWKS).
// None of the settings is a secret and the lab holds no Recognize API key. Real is off unless every setting is valid.
// The JWKS is fetched only by the server, only during a Real approval check (the netguard allows its host for that moment),
// https only, on *.keyless.technology only, no redirects, at most 64 KB, 5 s, cached 10 minutes.
// RECOGNIZE_JWKS_TEST_URL (http on a loopback host) is the tests' fake key set.
import { isLoopbackHost } from './safety.js';

export const SDK_VERSION = '3.2.0';
export const JWKS_TTL_MS = 10 * 60 * 1000;
const KEYLESS = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.keyless\.technology$/;
const CUSTOMER = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

export function recognizeConfig(env = {}) {
  if (env.RECOGNIZE !== '1') return { problem: 'RECOGNIZE (set it to 1)' };
  const customer = String(env.RECOGNIZE_CUSTOMER ?? '').trim();
  if (!CUSTOMER.test(customer) || /replace-me/i.test(customer)) return { problem: 'RECOGNIZE_CUSTOMER' };
  const origin = (raw, protocols) => {
    let u; try { u = new URL(String(raw ?? '').trim()); } catch { return null; }
    if (!protocols.includes(u.protocol) || u.username || u.password || u.search || u.hash) return null;
    return u;
  };
  const svc = origin(env.RECOGNIZE_SERVICE_URL, ['https:', 'wss:']);
  if (!svc || (svc.pathname && svc.pathname !== '/') || !KEYLESS.test(svc.hostname) || /replace-me/i.test(svc.href)) return { problem: 'RECOGNIZE_SERVICE_URL' };
  let jwksUrl;
  if (env.RECOGNIZE_JWKS_TEST_URL) {
    if (env.NODE_ENV !== 'test') return { problem: 'RECOGNIZE_JWKS_TEST_URL (tests only: remove it)' };
    const t = origin(env.RECOGNIZE_JWKS_TEST_URL, ['http:']);
    if (!t || !isLoopbackHost(t.hostname)) return { problem: 'RECOGNIZE_JWKS_TEST_URL' };
    jwksUrl = t;
  } else {
    jwksUrl = origin(env.RECOGNIZE_JWKS_URL, ['https:']);
    if (!jwksUrl || !KEYLESS.test(jwksUrl.hostname) || /replace-me/i.test(jwksUrl.href)) return { problem: 'RECOGNIZE_JWKS_URL' };
  }
  return { customer, serviceUrl: `${svc.protocol}//${svc.host}`, jwksUrl: jwksUrl.toString(), jwksHost: jwksUrl.hostname };
}

// Reads at most maxBytes bytes of the body; null when there is more.
async function readCapped(res, maxBytes) {
  if (!res.body?.getReader) { const t = await res.text().catch(() => ''); return Buffer.byteLength(t) > maxBytes ? null : t; }
  const reader = res.body.getReader(); const chunks = []; let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) { await reader.cancel().catch(() => {}); return null; }
      chunks.push(value);
    }
  } catch { return ''; }
  return Buffer.concat(chunks).toString('utf8');
}

export function createJwksCache({ url, fetchImpl = (...a) => globalThis.fetch(...a), now = Date.now, timeoutMs = 5000, maxBytes = 64 * 1024 }) {
  let cached = null;
  return async function getJwks() {
    if (cached && now() - cached.at < JWKS_TTL_MS) return { ok: true, jwks: cached.jwks, cached: true };
    let res;
    try { res = await fetchImpl(url, { headers: { accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) }); } catch {
      return { ok: false, error: 'jwks_unreachable', message: 'The Recognize key set did not answer (no connection or a timeout). No approval can be checked, so the call stays held.' };
    }
    if (res.status !== 200) return { ok: false, error: 'jwks_unavailable', message: `The Recognize key set answered HTTP ${res.status}. No approval can be checked, so the call stays held.` };
    const tooBig = { ok: false, error: 'jwks_unavailable', message: 'The Recognize key set was larger than the lab reads.' };
    if (Number(res.headers?.get?.('content-length')) > maxBytes) { res.body?.cancel?.().catch(() => {}); return tooBig; }
    const text = await readCapped(res, maxBytes);
    if (text === null) return tooBig;
    let jwks; try { jwks = JSON.parse(text); } catch { jwks = null; }
    if (!jwks || !Array.isArray(jwks.keys)) return { ok: false, error: 'jwks_unavailable', message: 'The Recognize key set was not a JWKS.' };
    const keys = jwks.keys.filter((k) => k && typeof k === 'object').slice(0, 20).map(({ kty, crv, x, y, n, e, kid, alg, use }) => ({ kty, crv, x, y, n, e, kid, alg, use }));
    cached = { at: now(), jwks: { keys } };
    return { ok: true, jwks: cached.jwks, cached: false };
  };
}
