# Discovery note: NDR rescue pilot

Sources: Ritu Malhotra's client brief, the kick-off call transcript and the 2,000-event pilot pack. Anything marked *(assumption)* still needs confirming.

## Users
| User | Need |
|---|---|
| Customer (COD, failed delivery) | Fix it in one or two messages, in their own language; be able to stop messages |
| NDR desk (40 people, Gurugram; lead: Fatima) | See every conversation, step in, not repeat work |
| Ops head (Ritu) | Lower RTO, proof of rescues, cost per rescue |
| Courier | A correct, single re-attempt in their app |
| Brand | No promises made on their behalf |

## Today's process
1. Delivery fails and the TMS raises an NDR.
2. The desk calls from a spreadsheet and reaches about 35%, often after the parcel is already marked for return.
3. Results are keyed into the TMS by hand. A past vendor's retries double-booked a courier; a past desk discount was billed to Dellivery.

## What the data says (2,000 events)
| Reason | Events | Share | Agent's aim |
|---|---|---|---|
| Customer not reachable | 757 | 38% | New slot |
| Address issue | 462 | 23% | Corrected address, pincode checked |
| Future delivery requested | 270 | 14% | New slot |
| Customer refused | 266 | 13% | Save if possible; otherwise confirmed RTO |
| COD not ready | 245 | 12% | Prepaid, or new slot |

All events are COD. Preferred language: Hindi 675, unknown 613, English 452, Tamil 260. About half are on attempt 2, so there may be little time left to rescue them.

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
**In:** NDR intake (webhook plus polling); chat in English, Hinglish, Hindi and Tamil; new slot, address correction, prepaid switch, RTO confirmation; STOP; one reminder; human takeover; timeline and metrics; per-brand tone, languages and allowed actions.

**Out for the pilot:** voice calls; the real WhatsApp Business API (template approval and opt-in take longer than the placement); collecting payment (the TMS sends the link); refunds and discounts; changes to the courier app; role-based logins.

## Decisions and trade-offs
- **Rules first, LLM second.** Replies are fixed templates and most messages are read by rules on our server. It is cheap, testable and cannot invent an offer. The cost: unusual phrasing is understood less well and goes to Gemini (if configured) or to the desk.
- **Confirm before every write.** One extra message prevents wrong reschedules.
- **One re-attempt per failed delivery.** A customer changing their mind goes to a human.
- **STOP acts immediately,** even during human takeover.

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

## Open questions for Dellivery
1. Who confirms a refusal when "my brother ordered it"?
2. What are the quiet hours for messaging?
3. Should an address fix also book a re-attempt automatically? *(Current assumption: no, the customer is asked for a slot.)*
4. Can the TMS send delivery results back so true rescue rate can be measured?
