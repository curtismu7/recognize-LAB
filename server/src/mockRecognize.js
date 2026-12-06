// PingOne Recognize, simulated. No camera, no SDK, no network: a face match is a button, and the result is a JWT signed ES256 by a
// key this lab makes when it starts (mock-issued, labelled everywhere). Its JWKS is served by the lab, so the approval check runs
// exactly as it does in Real; only the key set differs.
// Keys are built with createECDH + createPrivateKey (rulebook: never the EC key-pair generator, which aborted on Node 20).
import { createECDH, createPrivateKey, sign } from 'node:crypto';

export const MOCK_ISSUER = 'https://recognize.mock.invalid';
export const MOCK_KID = 'mock-recognize-1';
export const MOCK_LABEL = 'PingOne Recognize (simulated)';
export const OTHER_PERSON = 'alex.morgan';

export function createMockRecognize() {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const pub = ecdh.getPublicKey(); // 0x04 || x || y
  const x = pub.subarray(1, 33).toString('base64url');
  const y = pub.subarray(33, 65).toString('base64url');
  const d = ecdh.getPrivateKey().toString('base64url');
  const key = createPrivateKey({ key: { kty: 'EC', crv: 'P-256', x, y, d }, format: 'jwk' });
  const jwks = Object.freeze({ keys: [Object.freeze({ kty: 'EC', crv: 'P-256', x, y, kid: MOCK_KID, alg: 'ES256', use: 'sig' })] });

  // A simulated face check: match -> a signed result over the transaction data it was given; no match -> nothing to present.
  function faceCheck({ transactionData, username, match, now = Date.now() }) {
    if (match !== true) return { simulated: true, match: false, jwt: null };
    const iat = Math.floor(now / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'ES256', kid: MOCK_KID, typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ iss: MOCK_ISSUER, username, td: transactionData, iat, exp: iat + 300, mock: true })).toString('base64url');
    const sig = sign('sha256', Buffer.from(`${header}.${payload}`), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url');
    return { simulated: true, match: true, jwt: `${header}.${payload}.${sig}` };
  }
  return { jwks: () => jwks, faceCheck };
}
