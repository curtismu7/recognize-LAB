import dns from 'node:dns';
import net from 'node:net';
import { isLoopbackHost } from './safety.js';
let active;
const realHosts = new Set();
export function installNetguard() {
  if (active) return active;
  const attempts = [];
  const originalConnect = net.Socket.prototype.connect;
  const originalLookup = dns.lookup;
  const originalFetch = globalThis.fetch;
  const allowed = (host) => isLoopbackHost(host) || [...realHosts].some((predicate) => predicate(host));
  net.Socket.prototype.connect = function (...args) {
    const normalized = Array.isArray(args[0]) ? args[0] : args;
    const options = normalized[0]; const host = typeof options === 'object' ? options.host : normalized[1];
    if (host && !isLoopbackHost(host) && ![...realHosts].some((allowed) => allowed(host))) { attempts.push({ kind: 'connect', host: 'non-loopback' }); throw Object.assign(new Error('Outbound network is disabled in this lab.'), { code: 'LAB_NETGUARD' }); }
    return originalConnect.apply(this, args);
  };
  dns.lookup = function (host, ...args) { if (!isLoopbackHost(host) && ![...realHosts].some((allowed) => allowed(host))) { attempts.push({ kind: 'dns' }); const callback = args.at(-1); return callback(Object.assign(new Error('Outbound DNS is disabled in this lab.'), { code: 'LAB_NETGUARD' })); } return originalLookup.call(this, host, ...args); };
  globalThis.fetch = async function (input, init) {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (!allowed(url.hostname)) { attempts.push({ kind: 'fetch', host: 'non-loopback' }); throw Object.assign(new Error('Outbound fetch is disabled in this lab.'), { code: 'LAB_NETGUARD' }); }
    return originalFetch(input, init);
  };
  active = { attempts: () => [...attempts], selfTest: () => {
    try { const socket = new net.Socket(); socket.connect({ host: '192.0.2.1', port: 9 }); socket.destroy(); return { ok: false }; }
    catch (error) { attempts.pop(); return { ok: error.code === 'LAB_NETGUARD' }; }
  }, addRealHosts(hosts) {
    const normalized = hosts.map((host) => String(host).toLowerCase());
    const allowed = (host) => normalized.includes(String(host).toLowerCase());
    realHosts.add(allowed);
    return () => realHosts.delete(allowed);
  }, restore: () => { net.Socket.prototype.connect = originalConnect; dns.lookup = originalLookup; globalThis.fetch = originalFetch; realHosts.clear(); active = null; } };
  return active;
}
