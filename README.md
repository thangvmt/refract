# Refract — Verifiable Primary-Source Proof Engine on Bittensor

> **"Does this viral crypto exchange-listing, delisting, trading-halt, or regulator screenshot match an official primary announcement?"**

- **Live Production App:** https://refract-dusky.vercel.app *(defaults to zero-cost deterministic `SNAPSHOT` replay via [`?source=snapshot`](https://refract-dusky.vercel.app/?source=snapshot))*
- **CP#2 Demo Video (`1m 53s`, `1440×900`, uncached live PNG OCR):** [Watch / Download MP4 (`v0.2.0-cp2-ready`)](https://github.com/thangvmt/refract/releases/tag/v0.2.0-cp2-ready)

Refract is a fail-closed verification web application and JSON proof API (`POST /api/verify`) built for **Track 3 — Build with Bittensor Subnets** of the **2026 Bittensor Global Hackathon**.

Rather than summarizing social media chatter, Refract extracts structured claim fields (`exchange`, `asset`, `pair`, `scope`, `action`, `effectiveDate`), discovers allowlisted official primary notices, resolves the Binance announcement AWS WAF cleanly via the Binance CMS Detail API, compares claimed vs. official clauses deterministically, and issues a cryptographically hashed `ProofReceipt` (`SHA-256`) plus downloadable PNG Proof Card.

---

## Bittensor Subnet Architecture (`Subnet → Endpoint → File:Line → Output Impact`)

| Component | NetUID | Production Endpoint | Implementation (`File:Line`) | Output Impact |
| :--- | :--- | :--- | :--- | :--- |
| **Chutes** | **SN64** | `https://llm.chutes.ai/v1/chat/completions` (`Qwen/Qwen4-35B-A3B-TEE`) | [`src/lib/subnets/sn64-chutes.ts:111-304`](src/lib/subnets/sn64-chutes.ts#L111-L304) | Verdict layer: extracts structured OCR/claim fields and generates citation-bound verdict summary without mutating deterministic verdicts. Toggling off fails closed to `UNVERIFIED`. |
| **Desearch** | **SN22** | `https://api.desearch.ai/web` | [`src/lib/subnets/sn22-desearch.ts:43-219`](src/lib/subnets/sn22-desearch.ts#L43-L219) | Verdict layer: discovers official announcements and filters hits strictly against `OFFICIAL_PRIMARY_ALLOWLIST`. Toggling off prevents source verification (`UNVERIFIED`). |
| **Data Universe** | **SN13** | `https://constellation.api.cloud.macrocosmos.ai/sn13.v1.Sn13Service/OnDemandData` (HTTP/2 Connect) | [`src/lib/subnets/sn13-macrocosmos.ts:169-285`](src/lib/subnets/sn13-macrocosmos.ts#L169-L285) | Context layer only (decoupled `POST /api/spread`, `14/15` tune hit rate -> `KEEP_CORE_SUBNET`): retrieves X earliest spread posts & `sampleSizeN` without delaying or altering the deterministic verdict. |
| **Finney RPC** | Mainnet | `https://entrypoint-finney.opentensor.ai:443` (`chain_getHeader`) | [`src/lib/finney-anchor.ts:34-77`](src/lib/finney-anchor.ts#L34-L77) | Zero-cost (`$0`) on-chain proof timestamping: stamps every live `ProofReceipt` and PNG Proof Card with the live Bittensor Finney block height and block hash. |
| **Deterministic Rule Engine** | Local | `local://rule-engine/evaluateClaim` | [`src/lib/rule-engine.ts:350-1008`](src/lib/rule-engine.ts#L350-L1008) | Fail-closed comparator: catches scope inflation (`ALL_SPOT` vs `SPECIFIC_PAIR`), action inflation (`DELISTING` vs `PAIR_REMOVAL`), missing/mismatched dates (`null` fails closed to `UNVERIFIED`), and missing sources. |
| **SSRF Allowlist & WAF Router** | Local | Allowlisted official domains + Binance CMS Detail API | [`src/lib/allowlist.ts:407-614`](src/lib/allowlist.ts#L407-L614) | Blocks private IPs, HTTP redirects, and >200 KB responses; routes Binance links via Binance CMS API and parses OKX/Bybit/`__NEXT_DATA__`/SEC/CFTC releases. |
| **Mod Bots & Alerts** | Integration | `POST /api/telegram/webhook` & `POST /api/webhook/discord-test` | [`src/lib/bot-formatters.ts:38-187`](src/lib/bot-formatters.ts#L38-L187) | Community moderator `/verify` replies on Telegram (`timingSafeEqual` + PUBLIC budget guard) and SSRF-allowlisted `$0` Discord Rich Embed webhook testing. |
| **Atomic Budget & Cache Guard** | Infra | Upstash Redis Lua `RESERVE_LUA` / `SETTLE_LUA` | [`src/lib/budget-guard.ts:108-355`](src/lib/budget-guard.ts#L108-L355) | Enforces `$25` global hard cap, isolates `$8` Judge Reserve Pool, enforces Turnstile fail-closed on public live, limits BYOK/public IPs (`3/IP/day`, `max_in_flight=3`), isolates server keys from BYOK, and supports instant kill-switch. |

---

## Why Refract instead of `@grok`?

| Dimension | Generic AI Reply (`@grok`) | Refract Proof Engine |
| :--- | :--- | :--- |
| **Verdict Logic** | Probabilistic free-form prose; easily confused by cropped or partial truths | Deterministic field-by-field comparator (`ALL_SPOT` ≠ `CHR/BTC` ⇒ `REFUTED`) |
| **Source Hygiene** | Mixes X echo chamber replies with news articles | Strict primary-domain allowlist; `SN13` social spread isolated from verdict |
| **Auditability** | Transient reply with no machine hash | Immutable `SHA-256` `ProofReceipt`, verbatim decisive clause, `SubnetTrace`, downloadable `1200×675` PNG Card |
| **Integration** | Human social mention only | `POST /api/verify` JSON API for trading bots, moderator webhooks, and zero-cost `SNAPSHOT` replay |

---

## Honest Status Badge Contract

Every execution row in `SubnetTrace` and in the UI drawer emits one of four mutually exclusive statuses:

- `LIVE_SUBNET` — Real network call to a Bittensor subnet API returned HTTP 2xx in this execution.
- `SNAPSHOT_REPLAY` — Deterministic replay of a verbatim recorded Binance CMS fixture / Gate 1 payload (`0` live network calls).
- `LOCAL_RULE` — Deterministic in-process computation (Rule Engine, manual OCR override, illustrative counter-example fixture, or explicit primary URL hint).
- `UNAVAILABLE` — Subnet key absent, disabled via **Toggle Ablation**, timed out, or returned non-2xx. Refract never mislabels local fallbacks or catalog checks as `LIVE_SUBNET`.

---

## Preregistered Evaluation Benchmark (`40 Real Events + 20 Controls`)

- **Preregistration Lock:** [`docs/PREREGISTRATION_BENCHMARK_v1.md`](docs/PREREGISTRATION_BENCHMARK_v1.md) (Immutable · SHA-256 `03d1f6c08d2234cf7ffebf66fc003041b8545c288f47819ca8ce58a232e36f19` · [Gist](https://gist.github.com/thangvmt/fb0e80aab3ca4082ec6a2c8851ff7ef9))
- **Empirical Report & Raw Artifact:** [`docs/BENCHMARK_REPORT_v1.md`](docs/BENCHMARK_REPORT_v1.md) · [`fixtures/benchmark/benchmark-results.json`](fixtures/benchmark/benchmark-results.json) (Engine frozen at commit `e00fc9f` prior to `test` + `control` run)
- **Measured Frozen Holdout Results (`$0.750` total empirical benchmark cost):**
  - **Negative `false-VERIFIED` Rate (`n = 14`):** **`0 / 14` (`0.0%`, Wilson 95% UB `21.5%`)** — `14 / 14` (`100%`) tampered/rumor claims rejected (`5 REFUTED + 9 UNVERIFIED`), matching or outperforming zero-false-positive safety of the single-LLM+search baseline (`72.0%` baseline real accuracy vs `68.0%` Refract where Baseline issued 1 false-`REFUTED` on `ev_21_bybit`).
  - **Tune / Test Real Accuracy:** `14 / 15` (`93.3%`, CI `70.2%–98.8%`) on `tune`; `17 / 25` (`68.0%`, CI `48.4%–82.8%`) on chronological out-of-sample `test` (with all misses openly itemized in [`BENCHMARK_REPORT_v1.md`](docs/BENCHMARK_REPORT_v1.md)).
  - **Media Forensics (`n = 6`):** **`6 / 6` (`100%`)** (`3/3 UNKNOWN` stripped PNG/JPEG/WebP, `3/3 SIGNAL_DETECTED` Photoshop/GIMP/Canva C2PA, `0/6` claim verdict leakage).
  - **Subnet Report Card & SN13 Decision:** `SN64` `15/15` tune (`42/42` HTTP 200 on test+control, `p50 3,792ms`), `SN22` `15/15` tune (`42/42` HTTP 200, `p50 3,101ms`), **`SN13` `14/15` (`93.33%`) tune / `37/45` (`82.22%`) holdout (`p50 8,763ms`) -> `KEEP_CORE_SUBNET`**, anchored to Finney `#9726449–#9726478` (`$0`).

---

## Community Moderator Bots, Self-Prove Payouts & 4-Tab Forensic UI

- **4-Tab Human-First UI (`/?source=snapshot`):**
  1. **Check Screenshot:** Direct upload/paste input right above the fold + 5 multi-source presets across Binance, OKX, SEC, and Missing-Source controls + plain-language diff + collapsible **Bittensor Technical Inspector** (`Toggle Ablation`, `Zero-Call OCR Editor`, `SN13 Spread`).
  2. **Prove My Payout (`POST /api/verify-email`):** Cryptographic RFC 6376 DKIM email verifier (`src/lib/dkim-verify.ts`) for **X Creator Revenue Share (`x.com`)**, **Stripe (`stripe.com`)**, and major exchanges (`binance.com`, `okx.com`, `bybit.com`, `coinbase.com`, `kraken.com`, `upbit.com`, `paypal.com`). Verifies `bh=` SHA-256 + RSA DNS `_domainkey` signature (`$0`), rejects `l=` tags, redacts personal email addresses in RAM, anchors Finney block height, includes an interactive F12 tamper demo, and exports `1200×675` PNG Proof Cards.
  3. **Benchmark (40+20):** Live telemetry from `benchmark-results.json` vs. single-LLM+search baseline.
  4. **Bots & API:** Telegram preview + SSRF-safe `$0` Discord webhook tester (`POST /api/webhook/discord-test`) + Phase 2 zkTLS roadmap for web dashboards.
- **Telegram Moderator Webhook (`POST /api/telegram/webhook`):** Validates `X-Telegram-Bot-Api-Secret-Token` via SHA-256 `timingSafeEqual`; `/start` & `/help` execute at `$0`, while `/verify` routes cleanly through the isolated `PUBLIC` budget pool.
- **Discord Alert Tester (`POST /api/webhook/discord-test`):** Strictly restricted to HTTPS `discord.com/api/webhooks/` URLs (`10/IP/day`) and dispatches deterministic Rich Embeds from recorded `$0` snapshots.

---

## 6-Layer Anti-Abuse & Budget Guard

1. **Snapshot-First Default (`?source=snapshot`):** Visitors and automated previews replay recorded proofs at `$0.00`.
2. **Prepaid Provider Ceilings & Kill-Switch:** Auto-reload disabled on provider accounts; `LIVE_VERIFY_ENABLED=false` switches live calls to `503` + `SNAPSHOT` fallback immediately.
3. **Judge Pool Isolation (`?judge=<token>`):** Judges receive zero-login access to a ring-fenced **`$8.00` Judge Reserve Pool** inside the `$25.00` global hard cap (`BUDGET_HARD_CAP_USD - JUDGE_RESERVE_USD` caps public spend at `$17.00`).
4. **Atomic Upstash Redis Lua Guard:** Pre-reserves `$0.05` per live call with `max_in_flight = 3`, refunds unused remainder atomically in `finally`, and rate-limits public IPs to `3/day`.
5. **Strict Input & Fetch Caps:** `<= 2 MB` image upload with client resize (`<= 1280px`), `max_tokens: 1200` (reasoning-model headroom), `redirect: "error"`, `200 KB` response cap, `8–16s` timeouts.
6. **24h Receipt Deduplication Cache:** Repeated identical requests return `cacheHit: true` at `$0.00`.

---

## Quickstart & Reproducible Verification

```bash
# 1. Install dependencies & configure .env.local from .env.example
npm install

# 2. Run static typecheck, lint, unit tests, and mutation gate
npm run typecheck
npm run lint
npm test
npm run test:mutation

# 3. Verify deterministic offline replay & Toggle Ablation (two consecutive SHA-256 runs)
npm run verify:retest

# 4. Verify preregistration SHA-256 lock, source line references, and git secret hygiene
npm run verify:claims
npm run verify:secrets

# 5. Build, run Playwright Desktop (1440x900) + Mobile (390x844) E2E, and start server
npm run build
npm run test:e2e
npm start
```

### Example API Calls (`POST /api/verify`)

```bash
# Zero-cost deterministic Snapshot Replay (Edited "ALL_SPOT" screenshot -> REFUTED)
curl -sS -X POST "http://127.0.0.1:3000/api/verify" \
  -H "Content-Type: application/json" \
  -d '{"mode":"SNAPSHOT","snapshotId":"binance_chr_all_spot_refuted"}'

# Live Bittensor verification (requires configured keys or Judge/BYOK token)
curl -sS -X POST "http://127.0.0.1:3000/api/verify" \
  -H "Content-Type: application/json" \
  -H "x-judge-token: <JUDGE_ACCESS_TOKEN>" \
  -d '{"mode":"LIVE","claimText":"Binance will remove and cease trading on spot pairs at 2025-12-12 03:00 (UTC): CHR/BTC."}'
```

---

## Known Limitations & Honest Scope

- **Exchange WAFs:** Binance HTML announcement pages return AWS WAF `HTTP 202` empty bodies, so Refract automatically resolves Binance URLs via the public Binance CMS Detail API (`BINANCE_CMS_API`). Coinbase Blog (`blog.coinbase.com`) is protected by Cloudflare `HTTP 403` bot challenges and fails closed to `UNVERIFIED` unless an accessible allowlisted mirror/text source is retrieved.
- **Media Forensics (`UNKNOWN`, never `"clean"`):** Browser `F12` DOM edits and social platform re-encoding strip EXIF/C2PA headers. `src/lib/media-forensics.ts` reports `SIGNAL_DETECTED` only when explicit editing software/C2PA markers appear and returns `UNKNOWN` otherwise — primary-source verification is the authoritative defense.
- **SN13 OnDemand Latency:** Under concurrent or serverless live requests, `SN13 Data Universe OnDemand` frequently exceeds its `8s` timeout and reports `UNAVAILABLE` (`sampleSizeN: 0`) gracefully while preserving the deterministic primary-source verdict (offline snapshots also omit live X spread posts honestly rather than synthesizing sample tweets).
- **Turnstile & BYOK Isolation:** Public live verification fails closed (`403 TURNSTILE_VERIFICATION_FAILED`) unless Cloudflare Turnstile is configured and solved. BYOK requests never fall back to server env keys, still respect `max_in_flight = 3` and per-IP rate limits, and honor the `LIVE_VERIFY_ENABLED` kill-switch.
