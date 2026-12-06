import test from 'node:test';
import assert from 'node:assert/strict';
import { assertRunObservability } from '../server/src/runObservability.js';
import { buildRecord, decisionLine, runEvents } from '../server/src/runObs.js';

const base = (source) => ({ id: 'run-1', source, call: { tool: 'issue_refund', args: { amount: 480 } }, decision: { effect: 'hold', rule: 'refund-face-check' }, startedAt: '2026-12-06T12:00:00.000Z', endedAt: '2026-12-06T12:00:20.000Z', status: 'approved', ran: { at: '2026-12-06T12:00:20.000Z' }, attempts: [{ at: '2026-12-06T12:00:10.000Z', real: source === 'real', face: { match: true }, check: { ok: true } }, { at: '2026-12-06T12:00:05.000Z', real: false, misuse: 'tampered', face: { match: true }, check: { ok: false, field: 'signature' } }] });

test('a Mock record has simulated rows only and passes the shared assertion', async () => {
  const rec = await buildRecord(base('mock'));
  assert.deepEqual(assertRunObservability(rec), []);
  assert.equal(rec.coverage.gateway, 'simulated');
  assert.equal(rec.coverage.person, 'simulated');
  assert.equal(rec.coverage.privilege, 'not-logged');
});

test('a Real record has only the Recognize answer as a response row; the simulated layers are not logged', async () => {
  const rec = await buildRecord(base('real'));
  assert.deepEqual(assertRunObservability(rec), []);
  assert.equal(rec.coverage.person, 'response');
  assert.equal(rec.coverage.gateway, 'not-logged');
  assert.match(rec.reasons.gateway, /Simulated in Real too/);
});

test('decision lines are one bounded line with no free text from the caller', () => {
  const line = decisionLine({ at: 'T', runId: 'r <script>', layer: 'gateway', stage: 'approval-check', outcome: 'allowed' });
  assert.equal(line, 'T recognize-lab decision run=r__script_ layer=gateway stage=approval-check result=allowed');
  assert.ok(runEvents(base('mock')).some((e) => e.stage === 'approval-check' && e.outcome === 'refused'));
});
