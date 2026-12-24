// Gemini is a fallback for messages the rules cannot read. It only classifies:
// it never writes a reply, so it cannot invent a refund or a discount.
import { config } from './config.js';
import { maskPII, addDays, todayIST, log } from './util.js';
import { mightContainAddress } from './nlu.js';

const INTENTS = ['slot', 'rto', 'prepaid', 'yes', 'no', 'opt_out', 'abuse', 'demand', 'off_topic', 'address_problem', 'unknown'];

export async function classifyWithLlm(text, customer) {
  // Addresses and long numbers are never sent to a third party.
  if (!config.geminiKey || mightContainAddress(text)) return null;
  const prompt = `A courier company messaged a customer in India about a failed delivery. Classify the customer's reply.
Return JSON only: {"intent": one of ${JSON.stringify(INTENTS)}, "day_offset": 0-3 or null, "slot": "morning"|"afternoon"|"evening"|null}
"slot" intent = they want delivery and mention when. "demand" = asks for refund/discount/free item.
Reply: ${JSON.stringify(maskPII(text, customer))}`;
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${config.geminiModel}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.geminiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json' },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) throw new Error(`Gemini ${res.status}`);
    const data = await res.json();
    const out = JSON.parse(data.candidates[0].content.parts[0].text);
    if (!INTENTS.includes(out.intent)) return null;
    const usage = {
      input: data.usageMetadata?.promptTokenCount || 0,
      output: (data.usageMetadata?.candidatesTokenCount || 0) + (data.usageMetadata?.thoughtsTokenCount || 0),
    };
    const date = Number.isInteger(out.day_offset) && out.day_offset >= 0 && out.day_offset <= 3 ? addDays(todayIST(), out.day_offset) : null;
    const slot = ['morning', 'afternoon', 'evening'].includes(out.slot) ? out.slot : null;
    return { intent: out.intent, slot: { date, slot }, usage };
  } catch (err) {
    log('llm_failed', { error: err.message });
    return null; // the agent still works without the LLM
  }
}
