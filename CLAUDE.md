# BusinessOS — Claude Code Project Guide

> WhatsApp-native AI Operating System for Indian SMBs.
> The full technical bible is `CLAUDE_CODE_CONTEXT.md`. This file is the always-loaded summary — read it first, every session.

**Note on naming:** Internal docs may say "Dhaaga." The project's real name is **BusinessOS**. Use BusinessOS in code, commits, and user-facing text.

---

## Current status (updated 2026-08-27)

**Phase 1 MVP is COMPLETE** — all 24 tickets (LAK-5 through LAK-28) built, tested, and marked Done in
Linear. The full loop works end to end against real infra (Meta, Supabase, OpenAI, Upstash):
**message (text or voice) → understand (with contact context) → confirm on WhatsApp → owner taps
1/2/3 → order logged + remembered**, plus proactive **daily summaries (8 PM IST)** and **payment
reminders (9 AM IST)** via APScheduler in the lifespan.

**Test suite:** `pytest tests/` = 31 passing (unit + mocked webhook/health + integration flows).
Opt-in live model eval: `RUN_LIVE_EVAL=1 pytest tests/`. Integration tests skip without DB/Redis creds.

**Remaining = external only:** Meta **Business Verification** to unblock the live phone demo (see
blocker below). Phase 2 ideas: PDF/image parsing, embeddings + semantic search, autopilot, dashboard.

**✅ Live WhatsApp demo achieved (2026-09-21).** Permanent System-User token set (LAK-30 done, never
expires). Full loop ran on a real phone: simulated vendor order → AI understood → Confirm/Edit/Skip
card delivered to owner's WhatsApp → Confirm → order logged (ORD-2026-002). Two dev-mode caveats
learned: (1) **outbound free-form messages need an open 24-h window** — the owner must message the
business first (or a template opens it); (2) **proactive messages (8 PM summary, 9 AM reminders) will
need pre-approved WhatsApp templates**, not free-form text. Owner button taps still don't route back
in dev mode (simulated via `test_webhook_local.py --type interactive`); real taps need Live mode
(LAK-32). Demo run locally on port 8010 (port 8000 is a separate Django "inventory" app on this Mac).

**Known blocker — live phone demo:** everything is wired, but Meta only delivers real webhooks in
**Live mode** (needs Privacy Policy URL + Business Verification review). Dev mode delivers only
dashboard "Test" webhooks. Full go-live walkthrough: **[docs/GO_LIVE.md](docs/GO_LIVE.md)**.
To resume: add privacy URL → verify business → flip App Mode to Live → restart server/consumer/tunnel
→ update the Meta callback URL. See memory note `businessos-meta-live-blocker`. Also onboard a fresh
`businesses` row (DB was wiped).

**Public URL — Cloudflare Tunnel (free self-host).** `scripts/run_with_tunnel.ps1` (Windows PC, the
always-on host) or `scripts/run_with_tunnel.sh` (Mac/Linux) starts server + consumer + tunnel and
prints an `https://<random>.trycloudflare.com` URL (pins `--protocol http2` — quic/UDP drops on NAT'd
networks). URL is random per run; a stable URL needs a domain on Cloudflare (named tunnel). Replaces
ngrok. Railway is still an option but needs a paid/active plan (trial expired).

---

## How to work in this repo

- **Plan first, point to learning (don't lecture).** At the start of a task, state the plan — what we're about to do — before acting. The user learns by watching videos on their own, so do NOT teach inline. When new concepts come up, surface a concise list of topic names to go study (grouped, prioritized) rather than explaining them, and tag them inline with **📺 worth a video**. Routine/familiar work can move fast.
- **Proactively suggest relevant skills.** When a request maps to an available skill, name it and offer to run it instead of doing it ad hoc. Map: code changes / "is this safe to merge" → `/code-review`; pre-onboarding or webhook/auth work → `/security-review`; a bug or stack trace → `/engineering:debug`; before a Railway deploy → `/engineering:deploy-checklist`; standup / progress summary → `/engineering:standup`; production incident → `/engineering:incident-response`. Type `/` to see the full menu.
- **Run `/code-review` on any non-trivial diff before committing** (per Critical Rules — webhook security, SQL injection, idempotency).
- Don't commit or push unless asked.

---

## What this is

An AI layer over the Meta WhatsApp Cloud API that converts unstructured SMB communication (voice notes, Hindi/Hinglish text, PDFs, invoice images) into structured operations: orders, payments, tasks, reminders.

Pipeline: `incoming message → type detector → parser (text/voice/pdf/image) → intent classifier → entity extractor → context enricher → action generator → confirm-before-act → executor → response sender`.

**Owner assistant (BOS-49):** when the *owner* texts the business line a free-form question (sender == `businesses.phone_number`), `message_router` routes it to `app/core/assistant.py` instead of the order pipeline — a tool-calling agent (`openai_client.complete_with_tools`) over read-only repo queries (`sales_summary`, `pending_udhaar`, `recent_orders`; stock/reorder tools land with BOS-50/51). Answers in Hindi/Hinglish from real data; never invents numbers.

**Khata (spoken ledger):** `web/khata` is a phone web app where the owner speaks udhaar / jama / sale
entries. Each shop opens it with a private link (`python scripts/khata_link.py <owner phone> --base <url>`;
needs the business row and migration 004). The phone saves first, then syncs to `khata_entries`;
entries are voided, never deleted, and balances are always computed from them. The parser is
rule-based (`public/parser.js`): when unsure it must ask, never pick. Tests: `cd web/khata && npm test`,
and `KHATA_TEST_DB_URL=<empty scratch Postgres> pytest tests/test_khata.py` for the SQL.
The WhatsApp order pipeline does not write to the khata yet.

---

## Stack

- **Backend:** Python + FastAPI (async — required for webhook handling)
- **DB:** Supabase (Postgres + pgvector for conversation embeddings)
- **Messaging:** Meta WhatsApp Cloud API, direct (no BSP)
- **Voice:** OpenAI Whisper API (Hindi/Hinglish)
- **NLP:** GPT-4o mini (intent + entity extraction)
- **PDF:** pdfplumber (digital) + GPT-4 Vision (scanned) — *Phase 2*
- **Queue + cache:** Upstash Redis
- **Hosting:** Railway (auto-deploys from GitHub `main`)

---

## Critical rules (do not violate)

1. **Never log raw WhatsApp message content** — privacy risk.
2. **Always validate webhook signatures** (`X-Hub-Signature-256`) — the endpoint is public.
3. **Respond to webhooks in <1s** — ack immediately, push to Redis, process async. Meta retries aggressively.
4. **Deduplicate by `whatsapp_message_id`** — Meta resends.
5. **Never auto-execute actions** — Phase 1 is always confirm-before-act, no exceptions.
6. **Normalize all Indian phone formats** (+91…, 91…, 0…, bare 10-digit) → `+91XXXXXXXXXX`.
7. **Default language is Hindi/Hinglish** — all prompts must handle code-switching.
8. **Confidence threshold 0.70** — below it, escalate to the owner instead of guessing.
9. **Rate limit** WhatsApp sends to 80 msg/s with backoff.
10. **All DB writes idempotent** — safe to retry.

---

## Project layout

```
app/
  main.py            FastAPI app (lifespan) + router mounts
  config.py          pydantic-settings (all env vars; source of truth for names)
  api/               webhook.py (GET verify + signed POST), health.py, khata.py (POST /api/khata/sync)
  core/              message_router · intent_classifier · entity_extractor · context_enricher
                     action_generator · action_executor · confirm_engine
                     assistant (owner "ask your business anything" — tool-calling over repos)
  parsers/           text_parser · voice_parser (Whisper)     (pdf/image = Phase 2)
  whatsapp/          client (send + media download) · sender · templates · message_types
  ai/                openai_client · whisper · prompts/*.txt   (embeddings = later)
  db/                supabase_client · migrations/001_initial.sql
     repositories/   business · contact · message · order · payment · task · pending_confirmation
  queue/             redis_client · producer · consumer (SEPARATE worker process)
  scheduler/         jobs.py (expire_confirmations; daily-summary + reminders TBD = LAK-21/22)
  utils/             phone · logger
web/khata/           the khata web app (voice entry, works offline), served at /khata; public/ + tests/
tests/               unit tests + conftest + fixtures/ (50-msg corpus + 3 .ogg voice notes)
scripts/             setup_db · test_webhook_local
docs/ARCHITECTURE.md   full file-by-file code walkthrough (read this to understand the code)
```

---

## Schema (core tables)

`businesses`, `contacts`, `messages`, `orders`, `payments`, `tasks`, `pending_confirmations`, `daily_summaries`. Full DDL in `CLAUDE_CODE_CONTEXT.md` §3. Key points: every table keys off `business_id`; `messages.entities` is JSONB; `messages.embedding` is `vector(1536)`; dedup on `messages.whatsapp_message_id`.

---

## Workflow conventions

- **Branches:** `main` (prod, deployable) ← `dev` (integration) ← `feature/xxx` / `fix/xxx`.
- **Commits:** `feat:` / `fix:` / `test:` prefix, imperative.
- **Local dev — TWO processes** (the consumer is separate; uvicorn does NOT start it):
  - server: `uvicorn app.main:app --reload --port 8000`
  - consumer: `python -m app.queue.consumer`
  - tunnel: `ngrok http 8000` · simulate inbound: `python scripts/test_webhook_local.py`
- **Tests:** `pytest tests/` (fast, mocked — no API). Live model eval: `RUN_LIVE_EVAL=1 pytest tests/` (uses OpenAI).
- **DB migrations:** `python scripts/setup_db.py` (needs `SUPABASE_DB_URL`).
- **Deploy:** `railway up` (or push to `main`).

## Before merging / shipping
- Run `/code-review` on the diff (webhook security, SQL injection, idempotency).
- Run `/security-review` before onboarding any real business.
- Run `/engineering:deploy-checklist` before a Railway deploy.

---

## Phase 1 MVP scope (weeks 1–6)

**In:** webhook receive/send · text intent (orders + payments) · voice → transcript → intent · order extraction → confirm → record · payment reminder scheduling · daily summary (8 PM) · auto-create contacts · health check + logging.

**Out (Phase 2+):** PDF parsing · multi-language beyond Hindi · autopilot/full-auto · dashboard UI · UPI links · credit scoring · mobile app · multi-business mgmt.

**Default when unsure:** ship the simpler version, validate with real users, then improve.
