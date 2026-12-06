// The run's evidence as demo-hop/1 steps for the shared evidence column (Sequence, Movie reel, Topology, step detail). Nothing is
// invented: titles name the call, facts are the lab's own reasons, requests and responses are the records the server made.
// Cast: browser, agent, gateway (the lab's gateway), authorize (the lab's policy), hitl (the person and PingOne Recognize), mcp.
import { createHash } from 'node:crypto';
import { renderText, TOOLS } from './packs.js';

const JSON_HEADERS = { 'content-type': 'application/json' };
const NONE = { status: null, headers: {}, body: null };
export const CAST = ['browser', 'agent', 'gateway', 'authorize', 'hitl', 'mcp'];

export const traceparentOf = (runId, n) => `00-${createHash('sha256').update(runId).digest('hex').slice(0, 32)}-${createHash('sha256').update(`${runId}:${n}`).digest('hex').slice(0, 16)}-01`;

export function createHops(run) {
  const out = run.hops ?? (run.hops = []);
  return (hop) => {
    const n = out.length + 1;
    out.push({ schema: 'demo-hop/1', mock: run.source !== 'real' || hop.mockLeg === true, ...hop, n, id: `${run.id}-h${n}`, at: new Date().toISOString(), traceparent: traceparentOf(run.id, n) });
    return out[n - 1];
  };
}

export function toolTitle(tool, pack) { return renderText(TOOLS[tool]?.title ?? tool, pack); }

export function mcpRequest(call, { approval } = {}) {
  return { method: 'POST', url: '/mock-gateway/mcp', headers: { ...JSON_HEADERS, ...(approval ? { 'x-recognize-approval': approval } : {}) }, body: { jsonrpc: '2.0', method: 'tools/call', params: { name: call.tool, arguments: call.args } } };
}

// The first part of every run: the prompt, the call, the policy, and one of run / refuse / hold.
export function firstHops(run, { prompt, decision, result, holdId, pack, agent }) {
  const add = createHops(run);
  add({ kind: 'prompt', from: 'browser', to: 'agent', verdict: 'ok', title: 'Send the request', fact: 'The visitor’s words go to the scripted agent. It picks one tool call; it cannot change a rule or a verdict.', request: { method: 'POST', url: '/api/chat', headers: JSON_HEADERS, body: { prompt } }, response: NONE, mockLeg: true });
  add({ kind: 'gateway-check', from: 'agent', to: 'gateway', verdict: 'ok', title: toolTitle(run.call.tool, pack), fact: `${agent} asks for ${run.call.tool}; the gateway checks it before any tool sees it.`, request: mcpRequest(run.call), response: NONE, mockLeg: true });
  const policyVerdict = decision.effect === 'permit' ? 'ok' : decision.effect === 'hold' ? 'held' : 'deny';
  const policy = add({ kind: 'policy-check', from: 'gateway', to: 'authorize', verdict: policyVerdict, title: decision.effect === 'hold' ? 'Hold for a face check' : 'Check the lab rules', fact: `Rule ${decision.rule}: ${decision.reason}`, note: 'in-process evaluation by the lab’s simulated gateway, not an HTTP call', request: { call: run.call }, response: { effect: decision.effect, rule: decision.rule, ...(holdId ? { challengeId: holdId } : {}) }, rule: decision.rule, mockLeg: true });
  if (decision.effect === 'permit') {
    add({ kind: 'tool-dispatched', from: 'gateway', to: 'mcp', verdict: 'ok', title: 'Run the tool', fact: 'The mock MCP tool runs and answers. Its reply is simulated.', request: mcpRequest(run.call), response: { status: 200, headers: JSON_HEADERS, body: { result } }, mockLeg: true });
    add({ kind: 'agent-reply', from: 'agent', to: 'browser', verdict: 'ok', title: 'Answer in the chat', fact: run.reply, request: {}, response: { status: 200, headers: JSON_HEADERS, body: { reply: run.reply } }, mockLeg: true });
  } else if (decision.effect === 'refuse') {
    add({ kind: 'tool-refused', from: 'gateway', to: 'agent', verdict: 'deny', title: 'Refuse the call', fact: decision.reason, request: {}, response: { status: 403, headers: JSON_HEADERS, body: { error: 'policy_refused', rule: decision.rule, message: decision.reason } }, mockLeg: true });
    add({ kind: 'agent-reply', from: 'agent', to: 'browser', verdict: 'ok', title: 'Answer in the chat', fact: run.reply, request: {}, response: { status: 200, headers: JSON_HEADERS, body: { reply: run.reply } }, mockLeg: true });
    add({ kind: 'tool-dispatched', from: 'gateway', to: 'mcp', verdict: 'skip', ran: false, title: 'Run the tool', note: 'not reached: the gateway refused the call', request: {}, response: {}, mockLeg: true });
  }
  return policy;
}
