// Run observability (rule 27) for one chat run. This lab reads no product logs: its own server writes one line per decision to
// stdout (decisionLine), and the record says what each layer left behind. Mock: simulated rows. Real: only the sign-in and the face
// check are real, and they are `response` rows (what PingOne and PingOne Recognize answered); the agent, gateway and tool stay this
// lab's simulation in Real too, so those layers are not logged, with the reason. The username is masked in every row.
import { createRunObservability } from './runObservability.js';

const PRODUCT = 'recognize lab';
const text = (value) => String(value ?? '-').replace(/[^A-Za-z0-9._:/@-]/g, '_').slice(0, 80);
export function decisionLine({ at, runId, layer = '-', stage = '-', outcome = 'info' }) {
  return `${at} recognize-lab decision run=${text(runId)} layer=${text(layer)} stage=${text(stage)} result=${text(outcome)}`;
}
export const maskUser = (s) => (typeof s === 'string' && s.length > 8 ? `${s.slice(0, 3)}…${s.slice(-3)}` : '(user)');

// The events of a run, in time order: [{ at, layer, stage, outcome, message, real }].
export function runEvents(run) {
  const ev = [];
  const outcome = (o) => (['allowed', 'refused', 'blocked', 'info'].includes(o) ? o : 'info');
  ev.push({ at: run.startedAt, layer: 'gateway', stage: 'policy', outcome: outcome(run.decision.effect === 'permit' ? 'allowed' : run.decision.effect === 'refuse' ? 'refused' : 'info'), message: `The lab gateway ${run.decision.effect === 'permit' ? 'allowed' : run.decision.effect === 'refuse' ? 'refused' : 'held'} ${run.call.tool} (rule ${run.decision.rule}).` });
  for (const a of run.attempts ?? []) {
    if (a.face) ev.push({ at: a.at, layer: 'person', stage: 'face-check', outcome: a.face.match ? 'allowed' : 'refused', message: a.face.match ? 'The face check matched and signed the transaction.' : 'The face check did not match; nothing was signed.', real: a.real });
    if (a.check) ev.push({ at: a.at, layer: 'gateway', stage: 'approval-check', outcome: a.check.ok ? 'allowed' : 'refused', message: a.check.ok ? 'The approval check passed: bound to this call, person and agent; fresh; unused.' : `The approval check refused the approval on ${a.check.field}${a.misuse ? ` (misuse: ${a.misuse})` : ''}.` });
  }
  if (run.status === 'denied') ev.push({ at: run.endedAt, layer: 'person', stage: 'deny', outcome: 'refused', message: 'The person denied the held call.' });
  if (run.status === 'lapsed') ev.push({ at: run.endedAt, layer: 'person', stage: 'lapse', outcome: 'info', message: 'Nobody approved within 300 seconds; the hold lapsed.' });
  if (run.ran) ev.push({ at: run.ran.at, layer: 'resource', stage: 'tool', outcome: 'allowed', message: `The mock tool ran ${run.call.tool}.` });
  return ev;
}

export function observe(run, events = runEvents(run), log = console.log) {
  for (const e of events) log(decisionLine({ at: e.at, runId: run.id, layer: e.layer, stage: e.stage, outcome: e.outcome }));
}

const REASONS = {
  person: 'No person-approval event in this run.',
  agent: 'The agent is scripted; it exchanges no token in this lab.',
  authorize: 'No PingOne Authorize call is part of this lab.',
  privilege: 'No Privilege gateway is part of this lab: the lab’s own server stands in for the gateway.',
  gateway: 'No gateway decision in this run.',
  resource: 'The tool did not run in this run.',
};

export async function buildRecord(run) {
  const events = runEvents(run);
  const times = events.map((e) => Date.parse(e.at)).filter(Number.isFinite);
  if (!times.length) return null;
  const real = run.source === 'real';
  const by = (layer) => events.filter((e) => e.layer === layer).map(({ at, outcome, message }) => ({ at, product: PRODUCT, outcome, message, detail: { runId: run.id } }));
  const layers = real
    ? [
      { layer: 'person', responses: events.filter((e) => e.layer === 'person' && e.real).map(({ at, outcome, message }) => ({ at, product: 'PingOne Recognize response', outcome, message, detail: { runId: run.id } })), reason: 'No face-check answer was received in this run. PingOne Recognize keeps its own logs; this lab does not read them.' },
      { layer: 'agent', reason: REASONS.agent },
      { layer: 'authorize', reason: REASONS.authorize },
      { layer: 'privilege', reason: REASONS.privilege },
      { layer: 'gateway', reason: 'Simulated in Real too: the lab’s own server checks the policy and the approval and logs each decision to its stdout only.' },
      { layer: 'resource', reason: 'Simulated in Real too: the mock tool’s answer is not a product log.' },
    ]
    : ['person', 'agent', 'authorize', 'privilege', 'gateway', 'resource'].map((layer) => ({ layer, products: [], reason: REASONS[layer], simulated: by(layer) }));
  const record = await createRunObservability().collectRun({ runId: run.id, startedAt: Math.min(...times), endedAt: Math.max(...times), source: real ? 'real' : 'mock', layers });
  return { ...record, correlation: { runId: run.id } };
}
