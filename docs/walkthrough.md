# Walkthrough preparation

## Follow one message through the code
1. `server.js` receives `POST .../messages` and calls `handleMessage`.
2. `agent.js` takes a per-conversation lock, records the message and picks the reply language.
3. `nlu.js` `understand()` returns an intent. Order matters: opt-out, abuse, money demand, off-topic, address, return, prepaid, pincode, slot, no, yes.
4. Only if the intent is unknown, `llm.js` asks Gemini to classify masked text.
5. `agent.js` collects what is missing, then `propose()` asks for confirmation.
6. On "yes", `writeToTms()` calls `tms.js`, which rate-limits, retries and sends the Idempotency-Key.
7. The reply comes from `messages.js`.

## Questions to be ready for
- **What if the TMS saves the write but the response is lost?** The retry carries the same key, `sha(tenant, ndr id, attempt, operation, body)`, so the TMS returns the earlier result. If all six tries fail, the customer is told it is pending and the background sweep retries with the same key.
- **Why not let the LLM run the conversation?** Fixed replies cannot promise a refund, cost nothing, can be tested, and keep addresses on our server. The trade-off is weaker understanding of unusual phrasing.
- **Why is "stop wasting my time" not an opt-out?** The opt-out patterns need STOP alone or "stop" near a messaging word.
- **What is weak?** The 300 samples are templated and the rules were tuned on them, so 100% there does not predict hidden conversations. State is a JSON file. The limiter is per process, so two servers would exceed 30 per minute.

## Role play: explaining a wrong reschedule to the ops head
1. **Own it:** "A re-attempt was booked for a day the customer did not want. That costs a courier visit."
2. **Show evidence:** open the shipment's timeline: what the customer wrote, the intent we read, what we asked them to confirm, their answer, and the TMS write with its key.
3. **Find the cause:** misread message, confirmation the customer did not understand, stale date, or a duplicate write.
4. **Fix this one:** take over in the console and tell the customer. A second booking is blocked on purpose, so ask the TMS team to move the existing one.
5. **Prevent:** add the exact sentence as a test, fix the rule, run the eval. State how many other conversations used the same phrasing.
6. **Do not** promise it can never happen again.

## Week 1 of a real rollout: what to measure
- Delivery success of the re-attempts we booked, by reason and language (the real outcome).
- Reply rate, and time from NDR to first message.
- Share of messages the rules could not read, and share handed to the desk.
- Wrong writes found by hand-checking 50 conversations a day.
- Guardrails: duplicate bookings, messages after STOP, complaints.
- Cost per rescue, against a control group still handled by phone so the lift is measurable.
