# BusinessOS

> A WhatsApp-native AI operating system for Indian SMBs. It turns unstructured WhatsApp
> communication — Hindi/Hinglish text and voice notes — into structured business operations
> (orders, payments, reminders), with the owner confirming every action before it's taken.

**Status:** Phase 1 core is built, tested, and running against real infrastructure (Meta
WhatsApp Cloud API, Supabase, OpenAI, Upstash Redis). The full loop works:

```
message (text or voice) → understand → confirm on WhatsApp → owner taps 1/2/3 → order logged + remembered
```

## How it works (30 seconds)

1. A vendor/customer WhatsApps the business (text or a Hindi voice note).
2. The webhook verifies it (HMAC), dedups it, and drops it on a Redis queue.
3. A worker transcribes voice → classifies intent → extracts entities (qty, date, amount)
   → enriches with contact history → proposes an action.
4. The owner gets a Hindi confirmation with **[Confirm] [Edit] [Skip]** buttons.
5. On **Confirm**, the order is written to the DB (with a number, contact stats, and a payment
   reminder) and the message is remembered for future context.

Deep dive: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** (full file-by-file walkthrough).
Project rules + current status: **[CLAUDE.md](CLAUDE.md)**. Full spec: `CLAUDE_CODE_CONTEXT.md`.

## Beyond the core loop

- **Ask your business anything** — the owner can text the business line a question
  ("aaj ki sales kitni hui?", "kiska udhaar baaki hai?") and get an answer from their
  own data, not the order pipeline: a tool-calling agent runs read-only queries (sales,
  pending udhaar, recent orders) and replies in Hindi/Hinglish, never inventing numbers.
  Query it from the CLI: `python scripts/ask.py "aaj ki sales kitni hui?"`
- **Multi-item orders + direction** — an order carries a list of line items, and a
  `direction`: incoming orders are customer **sales** (receivables). Purchases from
  vendors arrive via outgoing messages and aren't captured yet.
- **Concierge call-order tester** — `scripts/concierge_call_orders.py` turns a folder of
  call recordings → Whisper → grocery-order extraction → a per-customer khata (udhaar) rollup.
  Formats Whisper rejects (`.amr`, `.3gp`) are converted with ffmpeg first. Pass
  `--truth truth.json` (what was really said per call) to score the extraction. It has only
  been run on three clean voice notes so far, not on real calls.

- **Khata by voice** — `web/khata` is a phone web app where the owner says each udhaar, payment
  and sale in Hindi or Hinglish, hears it read back, and says "haan". It works offline and saves
  to the shop's account. Served at `/khata`; create a shop's private link with
  `python scripts/khata_link.py <owner phone> --base https://your-host`. The mic needs Chrome
  and `https` (or localhost), and has not been tested on a real phone yet.

## Quick start

```bash
# 1. Setup
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env            # then fill in your credentials (see below)

# 2. Deploy the database schema (needs SUPABASE_DB_URL in .env)
python scripts/setup_db.py

# 3. Run — TWO processes
uvicorn app.main:app --reload --port 8000     # terminal 1: the web server
python -m app.queue.consumer                  # terminal 2: the queue worker

# 4. (optional) Expose for Meta webhooks + simulate an inbound message
ngrok http 8000
python scripts/test_webhook_local.py --type text --message "50 piece bhejo kal tak"
```

## Configuration

All settings live in `.env` (see `.env.example`). Key groups:

| Var(s) | Where to get it |
|---|---|
| `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN`, `WHATSAPP_APP_SECRET` | Meta → WhatsApp → API Setup / App Settings |
| `OPENAI_API_KEY` | OpenAI dashboard (GPT-4o mini + Whisper) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | Supabase → Settings → API (REST client) |
| `SUPABASE_DB_URL` | Supabase → Settings → Database → direct URI (migrations) |
| `UPSTASH_REDIS_URL`, `UPSTASH_REDIS_TOKEN` | Upstash → your Redis DB (use the `rediss://` native URL) |

## Testing

```bash
pytest tests/                    # fast, mocked — no API calls (CI default)
RUN_LIVE_EVAL=1 pytest tests/    # also runs the live model accuracy eval (uses OpenAI)
```

Test corpus: 50 labeled Hindi/Hinglish messages + 3 `.ogg` voice notes in `tests/fixtures/`.

## Deploy

**Going live? See [docs/GO_LIVE.md](docs/GO_LIVE.md)** — the full public-URL + Meta setup walkthrough.

Two options for the public URL:
- **Cloudflare Tunnel (free, self-host)** — `scripts/run_with_tunnel.ps1` (Windows) or `scripts/run_with_tunnel.sh` (Mac/Linux) runs server + consumer + tunnel together and prints a public URL. Uses `--protocol http2` for a stable edge connection.
- **Railway** — auto-deploying from `main` (needs a paid/active plan).

`/health` reports dependency status (used as the health check).

**Two processes** — the consumer is separate from the web server. The `Procfile` defines both:
```
web:    uvicorn app.main:app --host 0.0.0.0 --port $PORT
worker: python -m app.queue.consumer
```

**Production checklist:**
- **Permanent WhatsApp token** — the temp API-Setup token expires every 24h; use a Meta *System User* token.
- **⚠️ Do NOT run production on free Supabase/Upstash tiers.** Both auto-pause after ~1 week idle — a paused DB/Redis means an incoming order is silently dropped. Use paid tiers (or a keep-warm ping) before onboarding real businesses.
- **Migrations** — run `python scripts/setup_db.py` on deploy (idempotent; applies `app/db/migrations/*.sql` in order).
- **RLS is on** — server access uses the service key (bypasses RLS); add per-business policies before any client/dashboard reads the data.

## Stack

FastAPI · Supabase (Postgres + pgvector) · Meta WhatsApp Cloud API (direct) · OpenAI GPT-4o mini
+ Whisper · Upstash Redis (queue + cache) · Railway.
