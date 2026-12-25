# Dellivery NDR Rescue

A chat agent for failed cash-on-delivery shipments. It reaches the customer in English, Hinglish, Hindi or Tamil, collects a new slot, corrected address, prepaid switch or return, confirms it, and writes it to the transport management system (TMS).

```
TMS --webhook / polling--> server --> agent (rules, Gemini fallback) <--> web chat
                                        |  retries, rate limit, idempotency
                                        +--> TMS write-back
                                        +--> ops console (takeover, timeline, metrics)
```

Node 22, no third-party packages.

## Run locally
```bash
node scripts/mock-tms.js                      # terminal 1: flaky imitation TMS on :4000
cp .env.example .env                          # set TMS_BASE_URL=http://localhost:4000 TMS_API_KEY=x POLL=0
npm run dev                                   # terminal 2
```
Open http://localhost:3000/console (user `ops`, password `OPS_PASSWORD`) and press **New test NDR**.

## Check the real sandbox first
The API docs do not show response shapes, and the mock assumes them. Run:
```bash
node scripts/probe.js
```
It prints each response's structure with values hidden. Then run real conversations against the sandbox and verify what was written:
```bash
node scripts/live-check.js
```

## Test
```bash
npm test
node scripts/eval.js path/to/sample_conversations.jsonl --flaky
```
On the 300 pilot samples against the mock TMS (with 20% errors and 20% lost responses) the outcome accuracy was 300/300. The rules were tuned on these samples, so treat this as a regression check, not as expected accuracy on new conversations. The pilot pack is not included in this repository.

## Deploy (Render)
1. Push this folder to a public GitHub repository.
2. In Render, create a Blueprint (or Web Service) from the repository; `render.yaml` holds the settings.
3. Set `OPS_PASSWORD`, `TMS_API_KEY` and optionally `GEMINI_API_KEY`.
4. Check `https://<your-app>/health`.
5. Optional webhook, with the app's URL and `WEBHOOK_SECRET`:
   ```bash
   curl -X POST "$TMS/v1/webhooks" -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
     -d '{"url":"https://<your-app>/api/webhooks/tms/<WEBHOOK_SECRET>"}'
   ```
6. Set `POLL=1` to start conversations for open NDRs automatically.

Free hosting may sleep when idle and may not keep files across restarts. Open `/health` before a demo; use a persistent disk or a database for real use.

## Test hooks (`EVAL_HOOKS=1`)
- `POST /api/eval/conversations` `{"awb","tms_api_key"}`
- `POST /api/eval/conversations/{id}/messages` `{"text"}`

The supplied TMS key is held in memory only and never logged or written to disk.

## Other docs
- [Discovery note](docs/discovery.md)
- [Walkthrough preparation](docs/walkthrough.md)

## Settings
See `.env.example`. Brand tone, languages and allowed actions are in `config/brands.json`.

## Bonus features
- Hindi and Tamil script replies.
- Pincode serviceability check before any address write.
- Outbound voice call: if the one reminder gets no reply, the conversation goes to the desk and the customer's chat page rings. It speaks in their language and listens (speech recognition needs a supporting browser such as Chrome). The desk can also ring from the console with **Voice call**. This is a call inside the web chat, not a phone network call, and the page must be open. Addresses are typed, never spoken, so browser speech services do not receive them.
