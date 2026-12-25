# Architecture

## Diagram
```mermaid
flowchart LR
  TMS[Dellivery TMS] -- webhook or polling --> S[server.js]
  S --> A[agent.js<br/>state machine]
  C[Customer web chat<br/>and in-browser call] <--> S
  A --> N[nlu.js rules]
  N -. unknown message, masked .-> G[Gemini]
  A --> M[messages.js<br/>fixed replies]
  A --> T[tms.js<br/>rate limit, retry, idempotency]
  T -- write-back --> TMS
  O[Ops console] <--> S
  A --> D[(store.js<br/>memory and JSON file)]
```

## Data model
**Conversation** (one per failed delivery attempt)
| Field | Meaning |
|---|---|
| `id` | Random id; also the secret in the chat link |
| `tenant` | Hash of the TMS key (the key itself stays in memory) |
| `awb`, `ndrId`, `attemptNo` | Which failed delivery |
| `brand`, `reason`, `lang` | Chooses settings and wording |
| `status` | `open`, `confirm`, `pending_write`, `resolved`, `needs_ops`, `closed`, `opted_out` |
| `outcome` | `reattempt`, `address_update`, `prepaid`, `rto`, `opt_out`, `close_politely`, `no_reply` |
| `draft`, `pending` | Details being collected; action awaiting "yes" |
| `done`, `retries` | Writes saved; writes with an unknown result |
| `messages`, `timeline` | Chat, and every event with a time |
| `takeover`, `reminded`, `call` | Human control, reminder and voice call state |

**Opt-outs:** a set of hashes of tenant and phone number.

## One write, safely
1. Ask the customer to confirm.
2. Build the key from tenant, NDR, attempt, operation and body.
3. Send; on 500, 429 or a lost connection, retry with the same key.
4. If still unknown, mark `pending_write`, block any different write of that type, and retry in the background.

STOP is the exception to step 1: it is written immediately.

## Trade-offs
| Choice | Gain | Cost |
|---|---|---|
| Rules first, fixed replies | No invented promises, cheap, testable | Weaker with unusual phrasing |
| No third-party packages | Little code to explain and secure | Hand-written routing |
| JSON file, not a database | No setup | Lost on free-host restarts; one server only |
| Confirm before writing | Fewer wrong reschedules | One extra message |
| One re-attempt per failed delivery | No double booking | Changes go to the desk |
| Call inside the web chat | Free, needs no phone numbers | Not a real phone call |
