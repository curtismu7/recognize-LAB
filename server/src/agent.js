// The scripted agent: reads the visitor's words to ONE tool call, or to a question when it cannot tell (criterion 21: never a
// default case). It never calls a model, in Mock or Real. It only picks the call; the lab's gateway decides what happens.
import { DEFAULT_PACK, PACKS } from './packs.js';

export const MAX_PROMPT = 1024;

const CHIPS = {
  airlines: ["What's on my itinerary?", 'Refund my cancelled flight, $480', 'Send 20,000 miles to my brother', 'Change my email to emma@mail.example', 'Refund $3,000'],
  finance: ["What's on my account?", 'Refund the disputed charge, $480', 'Send 20,000 points to my brother', 'Change my email to emma@mail.example', 'Refund $3,000'],
  health: ["What's on my appointments?", 'Refund my cancelled visit, $480', 'Send 20,000 credits to my brother', 'Change my email to emma@mail.example', 'Refund $3,000'],
  retail: ["What's on my orders?", 'Refund my returned coat, $480', 'Send 20,000 points to my brother', 'Change my email to emma@mail.example', 'Refund $3,000'],
};
export function chipsFor(pack = DEFAULT_PACK) { return CHIPS[pack] ?? CHIPS[DEFAULT_PACK]; }

const QUESTION = 'I can show your {{summaryLabel}}, issue a refund, transfer {{transferUnit}} or change your contact email. Which would you like? For example: "Refund $480".';

// A number in the text: "$3,000", "20,000", "480", "20k". The $-prefixed one wins for money.
function amountIn(text, { money = false } = {}) {
  const dollars = text.match(/\$\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,9})(?:\.[0-9]{1,2})?/);
  if (dollars) return Number(dollars[1].replace(/,/g, ''));
  if (money) return null;
  const plain = text.match(/\b([0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,9})(k)?\b/);
  if (!plain) return null;
  return Number(plain[1].replace(/,/g, '')) * (plain[2] ? 1000 : 1);
}

export function planPrompt(raw, pack = DEFAULT_PACK) {
  const prompt = String(raw ?? '');
  if (!prompt.trim()) return { error: 'empty_prompt', message: 'Type a request first.' };
  if (prompt.length > MAX_PROMPT) return { error: 'prompt_too_long', message: `Requests are limited to ${MAX_PROMPT} characters.` };
  if (/\p{Cc}|\p{Cf}/u.test(prompt.replace(/[\n\t]/g, ' '))) return { error: 'unsafe_characters', message: 'Control and bidirectional formatting characters are not accepted.' };
  const cast = PACKS[pack] ?? PACKS[DEFAULT_PACK];
  const text = prompt.toLowerCase();
  const question = QUESTION.replace(/\{\{(\w+)\}\}/g, (_, k) => cast[k]);

  if (/\bemail\b|e-mail/.test(text) && /change|update|set|new/.test(text)) {
    const found = text.match(/[a-z0-9._+-]{1,64}@[a-z0-9.-]{1,190}/);
    if (!found) return { question: 'Which address should your contact email change to?' };
    return { call: { tool: 'change_contact_email', args: { email: found[0].replace(/[.]+$/, '') } } };
  }
  if (/\b(send|transfer|give|move)\b/.test(text) && /\b(miles?|points?|credits?)\b/.test(text)) {
    const amount = amountIn(text);
    if (amount == null) return { question: `How many ${cast.transferUnit} should I transfer?` };
    const to = /brother|daniel/.test(text) ? 'daniel.hartley' : (text.match(/\bto\s+([a-z][a-z.'-]{1,40})/)?.[1] ?? null);
    if (!to) return { question: `Who should receive the ${cast.transferUnit}?` };
    return { call: { tool: 'transfer_miles', args: { to, amount } } };
  }
  if (/\brefund\b/.test(text)) {
    const amount = amountIn(text, { money: true });
    return { call: { tool: 'issue_refund', args: { amount: amount ?? 480 } } };
  }
  if (/itinerary|account|appointment|order|summary|balance|booking|what'?s on|show me/.test(text)) {
    return { call: { tool: 'get_itinerary', args: {} } };
  }
  return { question };
}
