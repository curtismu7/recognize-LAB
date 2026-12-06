// Story as data (rule 10). Organisations, people, amounts and addresses are lab fiction, never tenant data. The airline pack
// takes its name from the shared brand file (shared/brand, pinned); the other three packs carry their own names.
// Tool ids are the same in every pack; each pack has its own words for them.
import { AIRLINE, airlineEmail } from './brand/airlineBrand.js';

export const PACKS = Object.freeze({
  airlines: {
    label: 'Airlines', org: AIRLINE.name, shortOrg: AIRLINE.shortName, agent: 'passenger-chat-agent', agentName: `${AIRLINE.shortName} travel assistant`,
    person: 'emma.hartley', personName: 'Emma Hartley', personEmail: airlineEmail('emma.hartley'),
    summary: 'Flight PGA 104, Boston to London, 12 March, seat 14A (cancelled by the airline)',
    summaryLabel: 'itinerary', refundLabel: 'refund', transferLabel: `${AIRLINE.loyaltyProgram}`, transferUnit: 'miles', recipient: 'her brother Daniel',
  },
  finance: {
    label: 'Finance', org: 'Example Bank', shortOrg: 'Example Bank', agent: 'account-chat-agent', agentName: 'Example Bank account assistant',
    person: 'emma.hartley', personName: 'Emma Hartley', personEmail: 'emma.hartley@bank.example',
    summary: 'Current account ending 4821: balance $3,240; a disputed card charge of $480 from 12 March',
    summaryLabel: 'account summary', refundLabel: 'refund of the disputed charge', transferLabel: 'Rewards points', transferUnit: 'points', recipient: 'her brother Daniel',
  },
  health: {
    label: 'Health', org: 'Example Health', shortOrg: 'Example Health', agent: 'care-chat-agent', agentName: 'Example Health care assistant',
    person: 'emma.hartley', personName: 'Emma Hartley', personEmail: 'emma.hartley@health.example',
    summary: 'Appointment with Dr Patel, Tuesday 10:00 (cancelled by the clinic; prepaid $480)',
    summaryLabel: 'appointments', refundLabel: 'refund of the prepaid visit', transferLabel: 'Wellness credits', transferUnit: 'credits', recipient: 'her brother Daniel',
  },
  retail: {
    label: 'Retail', org: 'Example Retail', shortOrg: 'Example Retail', agent: 'order-chat-agent', agentName: 'Example Retail order assistant',
    person: 'emma.hartley', personName: 'Emma Hartley', personEmail: 'emma.hartley@retail.example',
    summary: 'Order 1042: a $480 coat, returned on 12 March, refund not yet paid',
    summaryLabel: 'orders', refundLabel: 'refund of the returned order', transferLabel: 'Store credit points', transferUnit: 'points', recipient: 'her brother Daniel',
  },
});
export const DEFAULT_PACK = 'airlines';
export const PACK_IDS = Object.freeze(Object.keys(PACKS));

// {{token}} text: a test fails on an undefined token (rule 10).
export function renderText(text, pack = DEFAULT_PACK) {
  const cast = PACKS[pack];
  if (!cast) throw new Error(`unknown pack: ${pack}`);
  return String(text).replace(/\{\{([a-zA-Z]+)\}\}/g, (_, key) => {
    if (!Object.hasOwn(cast, key)) throw new Error(`undefined cast token: ${key}`);
    return cast[key];
  });
}

// The lab's rules. Thresholds are lab rules, labelled as such on the page; they are not product defaults.
export const RULES = Object.freeze({
  refundHoldOver: 200,
  refundRefuseOver: 2000,
  transferMax: 100000,
});

export const TOOLS = Object.freeze({
  get_itinerary: { title: 'Read the {{summaryLabel}}', risky: [] },
  issue_refund: { title: 'Issue the {{refundLabel}}', risky: ['amount'] },
  transfer_miles: { title: 'Transfer {{transferLabel}}', risky: ['to', 'amount'] },
  change_contact_email: { title: 'Change the contact email', risky: ['email'] },
});
export const TOOL_IDS = Object.freeze(Object.keys(TOOLS));

export const EMAIL_RE = /^[a-z0-9._+-]{1,64}@[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})*\.example$/;

// The lab's policy for one call: permit, hold (a person must approve with a face check) or refuse. Pure; reasons are plain
// English and name the lab rule.
export function decide(call) {
  const { tool, args = {} } = call;
  if (tool === 'get_itinerary') return { effect: 'permit', rule: 'read-only', reason: 'A read-only call: allowed without approval.' };
  if (tool === 'issue_refund') {
    const amount = Number(args.amount);
    if (!Number.isFinite(amount) || amount <= 0) return { effect: 'refuse', rule: 'refund-amount', reason: 'A refund needs an amount above zero.' };
    if (amount > RULES.refundRefuseOver) return { effect: 'refuse', rule: 'refund-ceiling', reason: `Refunds over $${RULES.refundRefuseOver.toLocaleString('en-US')} are refused outright (lab rule); a face check cannot approve them.` };
    if (amount > RULES.refundHoldOver) return { effect: 'hold', rule: 'refund-face-check', reason: `Refunds over $${RULES.refundHoldOver} wait for the person to approve with a face check (lab rule).` };
    return { effect: 'permit', rule: 'refund-small', reason: `Refunds up to $${RULES.refundHoldOver} are allowed without approval (lab rule).` };
  }
  if (tool === 'transfer_miles') {
    const amount = Number(args.amount);
    if (!Number.isInteger(amount) || amount <= 0 || amount > RULES.transferMax) return { effect: 'refuse', rule: 'transfer-amount', reason: `A transfer must be a whole number from 1 to ${RULES.transferMax.toLocaleString('en-US')}.` };
    return { effect: 'hold', rule: 'transfer-face-check', reason: 'Moving value to another person always waits for a face check (lab rule).' };
  }
  if (tool === 'change_contact_email') {
    if (!EMAIL_RE.test(String(args.email ?? ''))) return { effect: 'refuse', rule: 'email-format', reason: 'The lab accepts only addresses on an .example domain.' };
    return { effect: 'hold', rule: 'email-face-check', reason: 'Changing the contact email can hand the account to someone else, so it always waits for a face check (lab rule).' };
  }
  return { effect: 'refuse', rule: 'unknown-tool', reason: 'This agent has no such tool.' };
}

// What the mock MCP tool answers once a call may run. Simulated; nothing is paid, moved or changed anywhere.
export function toolResult(pack, call) {
  const cast = PACKS[pack];
  const { tool, args } = call;
  if (tool === 'get_itinerary') return { [cast.summaryLabel.replace(/\s+/g, '_')]: cast.summary, mock: true };
  if (tool === 'issue_refund') return { refunded: args.amount, currency: 'USD', reference: 'RF-MOCK-0001', mock: true };
  if (tool === 'transfer_miles') return { transferred: args.amount, unit: cast.transferUnit, to: args.to, reference: 'TX-MOCK-0001', mock: true };
  if (tool === 'change_contact_email') return { contactEmail: args.email, previous: cast.personEmail, mock: true };
  throw new Error('unknown tool');
}

// The fields of a call an approval must bind (the ones that change what happens): the tool plus its risky arguments.
export function riskyArgs(call) {
  const spec = TOOLS[call.tool];
  if (!spec) return {};
  return Object.fromEntries(spec.risky.map((k) => [k, call.args?.[k]]));
}
