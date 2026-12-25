# Discovery note: NDR rescue pilot

Sources: Ritu Malhotra's client brief, the kick-off call transcript and the 2,000-event pilot pack. Anything marked *(assumption)* still needs confirming.

## Users
- **Customer** (COD, failed delivery): fix it in one or two messages, in their language, and be able to stop messages.
- **NDR desk** (40 people, lead Fatima): see every conversation and step in.
- **Ops head** (Ritu): lower RTO, proof of rescues, cost per rescue.
- **Courier** needs one correct re-attempt; **brands** need no promises made for them.

## Today's process
The TMS raises an NDR; the desk calls from a spreadsheet, reaches about 35% (often after return is already marked) and keys results in by hand. Past vendor retries double-booked a courier.

## What the data says (2,000 events, all COD)
| Reason | Share | Agent's aim |
|---|---|---|
| Customer not reachable | 38% | New slot |
| Address issue | 23% | Corrected address, pincode checked |
| Future delivery requested | 14% | New slot |
| Customer refused | 13% | Save if possible, else confirmed RTO |
| COD not ready | 12% | Prepaid, or new slot |

Preferred language: Hindi 675, unknown 613, English 452, Tamil 260. About half are on attempt 2.

## Success metrics
| Metric | Today | 4-week target | Definition |
|---|---|---|---|
| RTO rate, pilot brands | 31% | below 24% | RTO shipments / shipments shipped COD |
| Re-attempt success | not stated | above 70% | Delivered on a re-attempt we booked / booked |
| Median time to resolve | not stated | under 2 h | NDR raised to TMS write accepted |
| Time to first message | hours | under 30 min | NDR raised to first chat message |
| Cost per rescued shipment | not stated | at most ₹10 | (LLM + messaging cost) / rescued |
| Guardrails | | zero | Double bookings; messages after STOP; promises of money |

"Rescued" on the console means a re-attempt, address fix or prepaid switch was accepted by the TMS. It is **not** proof of delivery. Real success needs delivery status fed back from the TMS.

## Scope
**In:** webhook and polling intake; chat in English, Hinglish, Hindi and Tamil; new slot, address fix, prepaid, RTO; STOP; one reminder; takeover, timeline, metrics; per-brand settings; in-browser voice call after an unanswered reminder.

**Out:** phone network calls (the voice call runs inside the web chat), the real WhatsApp API, collecting payment (the TMS sends the link), refunds and discounts, courier app changes, role-based logins.

## Decisions and trade-offs
- **Rules first, Gemini second; replies are fixed templates.** Cheap, testable, cannot invent an offer. Unusual phrasing is understood less well and may go to the desk.
- **Confirm before booking, address, payment or return writes.** One extra message prevents wrong reschedules. STOP acts immediately.
- **One re-attempt per failed delivery.** A change of mind goes to a human.

## Risks
| Risk | Mitigation | Remaining gap |
|---|---|---|
| Lost response leads to double booking | Same Idempotency-Key on every retry; no second, different write while one is unsaved | Relies on the TMS honouring the key |
| Rules misread a message | Confirmation step; hand-off after three unclear messages | A confident but wrong reading the customer approves |
| "Tomorrow" is a Sunday or out of range | Refuse and offer the allowed dates | |
| Phone or address reaches a third-party AI | Address-like text is never sent; numbers and names are masked; logs omit message text | A name or landmark phrased unusually could slip through. Check the LLM provider's data-use terms, especially on free tiers |
| State lost on restart, including opt-outs | Snapshot to disk; opt-outs also written to the TMS | Needs a persistent disk or database before real use |
| TMS rate limit (30/min) | Shared limiter; polling capped at two thirds | 2,000 events cannot all be handled within 30 minutes on one key; ask for a higher limit |
| Anyone with the chat link can reply | Long random link | Real WhatsApp ties replies to a phone number |

## Open questions
Who decides when "my brother ordered it"? What are the quiet hours? Should an address fix also book a re-attempt *(assumed no; we ask for a slot)*? Can the TMS send delivery results back?
