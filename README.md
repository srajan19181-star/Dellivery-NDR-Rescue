# Dellivery NDR Rescue

**Save failed cash-on-delivery shipments over chat, before they turn into returns.**

When a delivery fails, the agent messages the customer in English, Hinglish, Hindi or Tamil, fixes the problem, confirms it, and writes the result back to the transport management system (TMS).

**Live app:** https://dellivery-ndr-rescue-1gw9.onrender.com

![Sign-in page](docs/landing.png)

## Try it in one minute
1. Open the [live app](https://dellivery-ndr-rescue-1gw9.onrender.com) and sign in.

   | Username | Password |
   |---|---|
   | `ops` | `Sraj1234` |

2. Choose a reason and language, then select **New test NDR**.
3. Select **Open customer chat**, send `tomorrow evening`, then `yes`. (Deliveries are not made on Sundays, so pick another day if tomorrow is one.)
4. Return to the console to see the outcome, timeline and metrics.

## Features
| Area | What it does |
|---|---|
| Conversation agent | A different opening for each failure reason; new slot, address fix with pincode check, prepaid switch or return; confirms before writing |
| Languages | English, Hinglish, Hindi and Tamil; follows the customer's language |
| TMS integration | Retries with backoff, 30 requests/minute limit, pagination, idempotent write-backs |
| Ops console | Filters, conversation view, human takeover, per-shipment timeline, metrics |
| Safety | No refund or discount promises; `STOP` opts out; phone numbers and addresses kept out of logs and LLM prompts |
| Voice call | If a reminder gets no reply, the chat page rings, speaks and listens |

## Architecture
```mermaid
flowchart LR
  TMS[Dellivery TMS] -- webhook / polling --> S[Server]
  S --> A[Agent<br/>state machine]
  C[Customer chat<br/>and voice call] <--> S
  A --> N[Rules]
  N -. unclear message, masked .-> G[Gemini]
  A --> T[TMS client<br/>limit, retry, idempotency]
  T -- write-back --> TMS
  O[Ops console] <--> S
```
Replies are fixed templates, so the agent cannot invent an offer. Data model and trade-offs are in [ARCHITECTURE.md](ARCHITECTURE.md).

**Stack:** Node.js 22+, plain HTML and JavaScript, no third-party packages.

## Getting started
```bash
git clone <this repository>
cd <repository folder>
cp .env.example .env    # Windows PowerShell: copy .env.example .env
```
In `.env`, set `TMS_BASE_URL=http://localhost:4000`, `TMS_API_KEY=x` and `OPS_PASSWORD`. Then:
```bash
npm run mock            # terminal 1: imitation TMS with random failures
npm run dev             # terminal 2: app on http://localhost:3000
```

## Testing
| Command | Purpose |
|---|---|
| `npm test` | 27 unit and end-to-end tests |
| `node scripts/live-check.js` | Five conversations against the real TMS sandbox, verified by reading each shipment back |
| `node scripts/eval.js <samples.jsonl> --flaky` | Outcome accuracy on sample conversations |

**Evaluation result:** 300/300 on the pilot samples against the imitation TMS, with 20% errors and 20% lost responses. The rules were tuned on these samples, so this is a regression check and not expected accuracy on new conversations. The pilot pack is not included in this repository.

## Configuration
All settings are listed in [.env.example](.env.example). Per-brand tone, languages and allowed actions are in [config/brands.json](config/brands.json).

## Test hooks
Enabled with `EVAL_HOOKS=1`. The supplied TMS key is held in memory only.

| Request | Body |
|---|---|
| `POST /api/eval/conversations` | `{"awb", "tms_api_key"}` |
| `POST /api/eval/conversations/{id}/messages` | `{"text"}` |

## Deployment
Runs on Render as a Node web service (build `npm install`, start `npm start`, health check `/health`). Set `TMS_API_KEY`, `OPS_PASSWORD`, `GEMINI_API_KEY`, `EVAL_HOOKS=1`, `POLL=1`, `POLL_SECONDS=600` and `POLL_MAX_NEW=2`.

## Feature status
| Requirement | Status | Verification |
|---|---|---|
| M1 Discovery note | Complete | [docs/discovery.md](docs/discovery.md) |
| M2 TMS integration | Complete | Automated tests; real sandbox check |
| M3 Conversation agent | Complete | Automated tests and 300 samples |
| M4 Write-back and timeline | Complete | Real sandbox check and live test hooks |
| M5 Ops console | Complete | Used on the live app |
| M6 Safety | Complete | Automated tests |
| G1 Evaluation and cost | Complete | Cost uses an assumed price per chat |
| G2 Per-brand settings | Basic | Tone changes only the greeting |
| Bonus: script replies, pincode check | Complete | Tests and samples |
| Bonus: voice call | Complete | Call and playback tried on the live app |
| Gemini fallback | Complete | Verified on the live app  |
| TMS webhook | Complete | Registered with the sandbox; a new NDR arrived on the live app |

## Known limitations
- State is kept in memory and a JSON file. Free hosting loses it on restart; production needs a database.
- The voice call runs inside the web chat. It is not a phone network call.
- Voice quality depends on the voices available in the customer's browser.
- "Rescued" means the TMS accepted a fix, not that the parcel was delivered.

## AI usage log
| Date | Tool | Used for |
|---|---|---|
| 24 Dec | Claude | Read the pilot pack; wrote the TMS client, agent, rules, UI, tests and docs |
| 25 Dec | Claude | Voice call, restart protection, live sandbox check, sign-in page, fixes and documentation |
| 26 Dec | Claude | Bug fixes for ruled-out days, weekday names, stop requests and TMS errors; test NDR fallback; submission checks |

My part: supplied the brief and API docs, ran the tests and sandbox checks, deployed the app, tested it and reported problems.

## Documentation
[Architecture](ARCHITECTURE.md) · [Discovery note](docs/discovery.md) · [Walkthrough preparation](docs/walkthrough.md)
