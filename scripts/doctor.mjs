#!/usr/bin/env node
// Non-Real preflight on an isolated port: safety, health, one Mock face approval (with one misuse) and Reset.
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

let failures = 0;
const check = (name, condition, detail = '') => {
  console.log(`${condition ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  if (!condition) failures += 1;
};
const major = Number(process.versions.node.split('.')[0]);
check('Node 26 or later', major >= 26, process.version);
if (major < 26) process.exit(1);

const netguard = await import(new URL('../server/src/netguard.js', import.meta.url));
const guard = netguard.installNetguard();
const selfTest = guard.selfTest();
check('netguard self-test refuses a non-loopback attempt', selfTest.ok === true && guard.attempts().length === 0);
guard.restore();

const port = Number(process.env.DOCTOR_PORT || 17852);
const base = `http://127.0.0.1:${port}`;
// A non-Real preflight: the owner's Real settings are never passed to the doctor's server.
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('RECOGNIZE')));
const server = spawn(process.execPath, ['server/src/index.js'], {
  env: { ...env, PORT: String(port), ALLOW_MOCK_SIGNIN: '1', LAB_ALLOWED_HOSTS: `127.0.0.1:${port},localhost:${port}` },
  stdio: 'ignore'
});
const request = async (path, body) => {
  const response = await fetch(base + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', Origin: base, 'X-Workspace-Id': 'doctor' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
};
try {
  let ready = false;
  for (let attempt = 0; attempt < 40 && !ready; attempt += 1) {
    await sleep(250);
    try { ready = (await fetch(`${base}/api/health`)).ok; } catch { /* still starting */ }
  }
  check('server starts on a doctor-only loopback port', ready);
  if (ready) {
    const health = await request('/api/health');
    check('health is demo-health/1 and ready', health.status === 200 && health.body.schema === 'demo-health/1' && health.body.state === 'ready' && health.body.connectivity === 'offline');
    const info = await request('/api/info');
    check('Mock is default and Real is unavailable without owner settings', info.status === 200 && info.body.source === 'mock' && info.body.realAvailable === false && info.body.realMissing.some((name) => name.startsWith('RECOGNIZE_')));
    const real = await request('/api/mode', { source: 'real' });
    check('Real rejects with structured 409 JSON', real.status === 409 && real.body.error === 'real_unavailable');
    const signin = await request('/api/signin', {});
    check('Mock sign-in is the simulated persona', signin.status === 200 && signin.body.user?.simulated === true);
    const held = await request('/api/chat', { prompt: 'Refund my cancelled flight, $480' });
    check('a $480 refund is held for a face approval', held.status === 200 && held.body.run?.status === 'held' && Boolean(held.body.hold?.id));
    if (held.body.hold?.id) {
      const id = held.body.hold.id;
      const misuse = await request(`/api/holds/${id}/misuse`, { kind: 'changed_call' });
      check('a changed amount is refused on its fields and the call stays held', misuse.body.refused === true && misuse.body.attempt?.check?.field === 'fields' && misuse.body.hold?.status === 'pending');
      const face = await request(`/api/holds/${id}/face`, { match: true });
      check('a simulated face match passes every check and runs the call once', face.body.approved === true && face.body.run?.status === 'approved' && face.body.attempt?.check?.checks?.every((c) => c.outcome === 'pass'));
      const again = await request(`/api/holds/${id}/face`, { match: true });
      check('the same hold cannot be approved twice', again.status === 409);
    }
    const reset = await request('/api/reset', {});
    check('Reset returns a cleared workspace and diagram positions', reset.status === 200 && reset.body.reset === true && reset.body.diagramPositions && Object.keys(reset.body.diagramPositions).length === 0);
  }
} finally {
  server.kill('SIGTERM');
  await Promise.race([new Promise((resolve) => server.once('exit', resolve)), sleep(2000)]);
}
console.log(failures ? `doctor: ${failures} FAIL` : 'doctor: all checks PASS');
process.exit(failures ? 1 : 0);
