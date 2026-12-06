import { useEffect, useState } from 'react';
import Json from './components/JsonPane.jsx';
import { get } from './api.js';

const STEPS = [
  ['The result is a well-formed JWT', 'Three base64url parts with a JSON header and payload.'],
  ['Signed with ES256 or RS256', 'Never alg none, never a shared-secret HMAC.'],
  ['The signing key is in the Recognize key set', 'By kid, from the JWKS the server fetched (Real) or the lab’s own mock key set (Mock).'],
  ['The signature verifies', 'With the algorithm the key states.'],
  ['Not expired', 'The exp claim, when present.'],
  ['The face belongs to the signed-in person', 'The JWT’s user claim equals the PingOne user id from the pi.flow sign-in.'],
  ['The signed transaction is the one the lab issued', 'td holds exactly the fields the server built from the hold: never from the browser.'],
  ['Issued for this hold, never used', 'The nonce inside td; it is spent only when the call runs.'],
  ['Bound to the call presented now', 'Tool, the risky details (amount, recipient, email), the person (sub) and the agent; and the signed text is exactly the one the lab issued with that nonce.'],
  ['Fresh', 'Signed in the last 300 seconds.'],
];

export default function HowItWorks({ source = 'mock', info }) {
  const [jwks, setJwks] = useState(null);
  useEffect(() => { get('/api/recognize/jwks').then((r) => setJwks(r.ok ? r.data : null)); }, [source]);
  const rules = info?.rules;
  return (
    <section className="page-section how" aria-labelledby="how-title">
      <p className="kicker">How it works</p>
      <h2 id="how-title">What makes a face match an approval</h2>
      <p className="how__lede">A face match proves someone was in front of the camera. It becomes an approval only when the signed result is bound to one call, one person, one agent and one use. The lab’s server checks all of that before a held call runs.</p>
      <div className="how__grid">
        <section className="card">
          <h3>The check, in order</h3>
          <ol className="how__steps" data-testid="how-steps">{STEPS.map(([title, body]) => <li key={title}><strong>{title}.</strong> {body}</li>)}</ol>
          <p className="muted">The lab’s server runs this check, standing in for the gateway. The Privilege gateway does not run it today.</p>
        </section>
        <section className="card">
          <h3>Lab rules (not product defaults)</h3>
          {rules ? <dl className="kv"><dt>Refund, no approval</dt><dd>up to ${rules.refundHoldOver}</dd><dt>Refund, face check</dt><dd>${rules.refundHoldOver + 1} to ${rules.refundRefuseOver.toLocaleString('en-US')}</dd><dt>Refund, refused</dt><dd>over ${rules.refundRefuseOver.toLocaleString('en-US')}</dd><dt>Miles or points transfer</dt><dd>always a face check</dd><dt>Contact email change</dt><dd>always a face check</dd><dt>Approval window</dt><dd>{info.maxAgeS} seconds</dd></dl> : <p>Loading…</p>}
        </section>
        <section className="card">
          <h3>What the face check signs</h3>
          <p>The server builds this when you start a face check, from the held call. A fresh time and nonce every time.</p>
          <Json value={{ v: 1, purpose: 'approve_agent_call', challengeId: '<the hold id>', tool: 'issue_refund', args: { amount: 480 }, sub: '<the signed-in person’s id>', agent: 'passenger-chat-agent', iat: '<now>', nonce: '<random, one use>' }} />
        </section>
        <section className="card" data-testid="how-jwks">
          <h3>{source === 'real' ? 'The Recognize key set (Real)' : 'The key set (Mock)'}</h3>
          {jwks ? <Json value={jwks} /> : <p>Loading…</p>}
          <p className="muted">{source === 'real' ? 'Fetched by the lab server during each check, cached 10 minutes. The address and claim names are UNVERIFIED until an owner run confirms them.' : 'mock-issued: made by this lab when it starts, never a Recognize key.'}</p>
        </section>
      </div>
    </section>
  );
}
