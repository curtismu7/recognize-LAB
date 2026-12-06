export const LAB_NAME = 'recognize-lab';
const PROXY_DOMAIN = 'local.ping-devops.com';
// The shared lab-proxy sends Host <container-name>.local.ping-devops.com:<container port> on
// every hop (map $cookie_lab $lab_host), so the :7852 pair is allowed beside the browser-facing
// :8443 forms. Loopback names keep their port check via hostGuard's loopback rule.
export function defaultAllowedHosts(port) { return [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`, `${LAB_NAME}.${PROXY_DOMAIN}:8443`, `${LAB_NAME}.${PROXY_DOMAIN}:${port}`]; }
export function hostGuard(allowed, port = process.env.PORT || 7852) { return (req, res, next) => {
  const host = String(req.headers.host).toLowerCase();
  const name = host.startsWith('[') ? host.slice(0, host.indexOf(']') + 1) : host.split(':')[0];
  const loopback = (name === 'localhost' || name === '127.0.0.1' || name === '[::1]') && host.endsWith(`:${req.socket.localPort || port}`);
  if (!allowed.has(host) && !loopback) return res.status(421).json({ error: 'bad_host', message: 'This Host is not allowed.' }); next();
}; }
export function writeGuard(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const origin = req.headers.origin;
  if (origin) {
    // Behind the shared lab-proxy the browser's origin is local.ping-devops.com:8443 while Host is the
    // lab's own container name: trust X-Forwarded-Host, which only the proxy sets, when it is there.
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').toLowerCase();
    let same = false;
    try { same = new URL(origin).host.toLowerCase() === host; } catch { same = false; }
    if (!same) return res.status(403).json({ error: 'cross_origin', message: 'Writes must come from the same origin.' });
  }
  if (req.headers['sec-fetch-site'] === 'cross-site') return res.status(403).json({ error: 'cross_origin', message: 'Cross-site writes are refused.' });
  if (!String(req.headers['content-type'] || '').toLowerCase().startsWith('application/json')) return res.status(415).json({ error: 'json_required', message: 'Writes require application/json.' });
  next();
}

// Rule 11 hard guards for the Mock persona sign-in. Every one alone refuses: IDP set to another provider, ALLOW_MOCK_SIGNIN not
// exactly 1, a proxy other than the local lab-proxy (which adds only X-Forwarded-Host local.ping-devops.com:8443 and -Proto), or a
// non-loopback bind unless the compose file publishes on loopback only (RECOGNIZE_PUBLISH=loopback). NODE_ENV is not a guard.
const FORWARDED = ['forwarded', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip'];
const LAB_PROXY_HOST = `${PROXY_DOMAIN}:8443`;
const LOOPBACK_BIND = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
export function mockSignInRefusal({ env, bind, headers = {} }) {
  if (env.IDP && env.IDP !== 'mock') return 'Mock sign-in is off on this machine: IDP is set to another provider.';
  if (env.ALLOW_MOCK_SIGNIN !== '1') return 'Mock sign-in is off on this machine. Start the lab with ALLOW_MOCK_SIGNIN=1 (npm start and the Docker compose file set it).';
  const forwarded = FORWARDED.filter((h) => headers[h] !== undefined);
  const labProxy = String(headers['x-forwarded-host'] ?? '').toLowerCase() === LAB_PROXY_HOST && forwarded.every((h) => h === 'x-forwarded-host' || h === 'x-forwarded-proto');
  if (forwarded.length && !labProxy) return 'Mock sign-in is refused behind a proxy other than the local lab-proxy.';
  if (!LOOPBACK_BIND.has(bind) && env.RECOGNIZE_PUBLISH !== 'loopback') return 'Mock sign-in is refused on a non-loopback address.';
  return null;
}
