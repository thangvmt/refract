# Refract: Verifiable Primary-Source Proof Engine on Bittensor

> **"Does this viral crypto exchange-listing, delisting, trading-halt, or regulator screenshot match an official primary announcement?"**

- **Live Production App:** https://refract-dusky.vercel.app *(defaults to zero-cost deterministic `SNAPSHOT` replay via [`?source=snapshot`](https://refract-dusky.vercel.app/?source=snapshot))*
- **CP#2 Demo Video (`1m 53s`, `1440x900`, uncached live PNG OCR):** [Watch / Download MP4 (`v0.2.0-cp2-ready`)](https://github.com/thangvmt/refract/releases/tag/v0.2.0-cp2-ready)

Refract is a fail-closed verification web application, JSON proof API (`POST /api/verify`), and cryptographic RFC 6376 payout verifier built for **Track 3: Build with Bittensor Subnets** of the **2026 Bittensor Global Hackathon**.

Rather than summarizing social chatter, Refract extracts structured claim fields (`exchange`, `asset`, `pair`, `scope`, `action`, `effectiveDate`), discovers allowlisted official primary notices, routes Binance announcements cleanly through the Binance CMS Detail API, compares claimed vs. official clauses deterministically, anchors receipts on Bittensor Finney Mainnet, and publishes PII-redacted shareable proof links (`/proof/[id]`) plus `1200x675` PNG Proof Cards.

---

## Bittensor Subnet Architecture (`Subnet -> Endpoint -> File:Line -> Output Impact`)

| Component | NetUID | Production Endpoint | Implementation (`File:Line`) | Output Impact |
| :--- | :--- | :--- | :--- | :--- |
| **Chutes** | **SN64** | `https://llm.chutes.ai/v1/chat/completions` (`Qwen/Qwen4-35B-A3B-TEE`) | [`src/lib/subnets/sn64-chutes.ts:110-322`](src/lib/subnets/sn64-chutes.ts#L110-L322) | Verdict layer: extracts structured OCR/claim fields with bounded prose-to-JSON repair and generates citation-bound verdict summary without mutating deterministic verdicts. Toggling off fails closed to `UNVERIFIED`. |
| **Desearch** | **SN22** | `https://api.desearch.ai/web` | [`src/lib/subnets/sn22-desearch.ts:45-295`](src/lib/subnets/sn22-desearch.ts#L45-L295) | Verdict layer: runs action-neutral primary-source discovery with instrument disambiguation and promo-filtering fallback strictly constrained to `OFFICIAL_PRIMARY_ALLOWLIST`. Toggling off blocks source verification (`UNVERIFIED`). |
| **Data Universe** | **SN13** | `https://constellation.api.cloud.macrocosmos.ai/sn13.v1.Sn13Service/OnDemandData` (HTTP/2 Connect) | [`src/lib/subnets/sn13-macrocosmos.ts:169-285`](src/lib/subnets/sn13-macrocosmos.ts#L169-L285) | Context layer only (decoupled `POST /api/spread`, `14/15` tune hit rate -> `KEEP_CORE_SUBNET`): retrieves X earliest spread posts & `sampleSizeN` without delaying or altering the deterministic verdict. |
| **Finney RPC** | Mainnet | `https://entrypoint-finney.opentensor.ai:443` (`chain_getHeader`) | [`src/lib/finney-anchor.ts:34-77`](src/lib/finney-anchor.ts#L34-L77) | Zero-cost (`$0`) on-chain proof timestamping: stamps every live `ProofReceipt`, DKIM receipt, and PNG Proof Card with the live Bittensor Finney block height and block hash. |
| **Deterministic Rule Engine** | Local | `local://rule-engine/evaluateClaim` | [`src/lib/rule-engine.ts:350-1068`](src/lib/rule-engine.ts#L350-L1068) | Fail-closed comparator: catches scope inflation (`ALL_SPOT` vs `SPECIFIC_PAIR`), quote-currency delist bait (`TRY` on `CELO/TRY`), action inflation (`DELISTING` vs `PAIR_REMOVAL`), missing/mismatched dates (`null` fails closed to `UNVERIFIED`), and missing sources. |
| **SSRF Allowlist & WAF Router** | Local | Allowlisted official domains + Binance CMS Detail API | [`src/lib/allowlist.ts:407-614`](src/lib/allowlist.ts#L407-L614) | Blocks private IPs, HTTP redirects, and >200 KB responses; routes Binance links via Binance CMS API and parses OKX/Bybit/`__NEXT_DATA__`/SEC/CFTC releases. |
| **Public Proof & DKIM Verifier** | Infra / Crypto | `POST /api/proof`, `/proof/[id]`, `POST /api/verify-email` | [`src/lib/proof-store.ts:1-239`](src/lib/proof-store.ts#L1-L239) | Persists strictly sanitized, PII-redacted `CLAIM` & RFC 6376 `EMAIL` receipts (`30`-day Redis TTL, rejecting raw `.eml`/email addresses) and resolves deterministic `/proof/snap-*` presets. |
| **Mod Bots & Alerts** | Integration | `POST /api/telegram/webhook` & `POST /api/webhook/discord-test` | [`src/lib/bot-formatters.ts:38-187`](src/lib/bot-formatters.ts#L38-L187) | Community moderator `/verify` replies on Telegram (`timingSafeEqual` + PUBLIC budget guard) and SSRF-allowlisted `$0` Discord Rich Embed webhook testing. |
| **Atomic Budget & Cache Guard** | Infra | Upstash Redis Lua `RESERVE_LUA` / `SETTLE_LUA` | [`src/lib/budget-guard.ts:108-355`](src/lib/budget-guard.ts#L108-L355) | Enforces `$25` global hard cap, isolates `$8` Judge Reserve Pool, enforces Turnstile fail-closed on public live, limits BYOK/public IPs (`3/IP/day`, `max_in_flight=3`), isolates server keys from BYOK, and supports instant kill-switch. |

---

## Why Refract instead of `@grok`?

| Dimension | Generic AI Reply (`@grok`) | Refract Proof Engine |
| :--- | :--- | :--- |
| **Verdict Logic** | Probabilistic free-form prose; easily confused by cropped or partial truths | Deterministic field-by-field comparator (`ALL_SPOT` != `CHR/BTC` -> `REFUTED`) |
| **Source Hygiene** | Mixes X echo chamber replies with secondary news articles | Strict primary-domain allowlist; `SN13` social spread isolated from verdict |
| **Anti-F12 Proof Links** | Transient chat reply | Public `/proof/[id]` SSR receipt + `SHA-256` + verbatim decisive clause + `1200x675` PNG Card |
| **Payout Self-Proof** | Cannot verify private email provenance | Cryptographic RFC 6376 DKIM verification against live `_domainkey` DNS (`0` server PII storage) |

---

## Honest Status Badge Contract

Every execution row in `SubnetTrace` and in the UI drawer emits one of four mutually exclusive statuses:

- `LIVE_SUBNET`: Real network call to a Bittensor subnet API returned HTTP 2xx in this execution.
- `SNAPSHOT_REPLAY`: Deterministic replay of a verbatim recorded Binance CMS fixture / Gate 1 payload (`0` live network calls).
- `LOCAL_RULE`: Deterministic in-process computation (Rule Engine, manual OCR override, illustrative counter-example fixture, or explicit primary URL hint).
- `UNAVAILABLE`: Subnet key absent, disabled via **Decision-Flip / Toggle Ablation**, timed out, or returned non-2xx. Refract never mislabels local fallbacks or catalog checks as `LIVE_SUBNET`.

---

## Empirical Benchmarks (Frozen v1 `40+20` & Prospective v2 `Post-Dec-14`)

- **Preregistration Lock (v1):** [`docs/PREREGISTRATION_BENCHMARK_v1.md`](docs/PREREGISTRATION_BENCHMARK_v1.md) (Immutable · SHA-256 `03d1f6c08d2234cf7ffebf66fc003041b8545c288f47819ca8ce58a232e36f19` · [Gist](https://gist.github.com/thangvmt/fb0e80aab3ca4082ec6a2c8851ff7ef9))
- **Study A (Frozen v1 `e00fc9f`, `40` real + `20` controls, `$0.750`):** [`docs/BENCHMARK_REPORT_v1.md`](docs/BENCHMARK_REPORT_v1.md) · [`fixtures/benchmark/benchmark-results.json`](fixtures/benchmark/benchmark-results.json)
  - **`false-VERIFIED` Rate (`n = 14`):** **`0 / 14` (`0.0%`, Wilson 95% UB `21.5%`)**, `14 / 14` (`100%`) tampered/rumor rejection.
  - **Tune / Test Real Accuracy:** `14 / 15` (`93.3%`) `tune`; `17 / 25` (`68.0%`) holdout `test` vs. `18 / 25` (`72.0%`) Baseline (Baseline emitted 1 false-`REFUTED` on `ev_21_bybit`; Refract abstained fail-closed).
  - **Media Forensics (`n = 6`):** **`6 / 6` (`100%`)** (`3/3 UNKNOWN`, `3/3 SIGNAL_DETECTED`, `0/6` verdict leakage).
  - **Subnet Health & SN13 Utility:** `SN64 15/15 tune`, `SN22 15/15 tune`, **`SN13 14/15 (93.33%) tune -> KEEP_CORE_SUBNET`** (`37/45` = `82.22%` holdout), anchored Finney `#9726449-#9726478`.
- **Study B (Prospective Holdout v2 `cbde527`, `19` fresh post-`2026-12-14` cases, `$0.2803`):** [`docs/BENCHMARK_REPORT_v2_PROSPECTIVE.md`](docs/BENCHMARK_REPORT_v2_PROSPECTIVE.md) · [`fixtures/benchmark/benchmark-v2-results.json`](fixtures/benchmark/benchmark-v2-results.json)
  - **`false-VERIFIED` Rate (`n = 12`):** **`0 / 12` (`0.0%`, UB `24.3%`)** vs. **`1 / 12` (`8.3%`)** leaked by Baseline (`ctrl_v2_refuted_08_quote_currency_bait`), giving Refract **`0 / 26` (`0.0%`) combined `false-VERIFIED`** across both empirical studies.
  - **Adversarial & Fail-Closed Controls:** `6 / 8` (`75.0%`) subtle-edit `REFUTED` recall (`8/8` non-VERIFIED), `4 / 4` (`100%`) missing-source fail-closed, `3 / 7` (`42.9%`) on <28h-old live events due to primary-source search indexing lag vs. Baseline's secondary news aggregators (`6/7`), plus `SN64 19/19`, `SN22 19/19`, `SN13 15/19`.

---

## Commercial V3 UI, Inline Decision-Flip, & Cryptographic Email Self-Proof

- **4-Tab Forensic Workspace (`/?source=snapshot`):**
  1. **Check Screenshot:** Unified Command Box with drag-and-drop / `Ctrl+V` screenshot dropzone, 5 zero-cost presets (`?case=...&tab=...` URL persistence), exposed inline **Decision-Flip Controls** (`Simulate F12 Scope Tamper ($0)` / `Restore Authentic CHR/BTC ($0)` + 1-click `SN64`/`SN22`/`SN13` ablation pills), `Publish /proof Link` (`/proof/[id]`), `1200x675` Proof Card, and collapsible 6-field **OCR Field Editor**.
  2. **Prove My Payout (`POST /api/verify-email`):** Pure-Node RFC 6376 DKIM verifier for **X Creator Revenue Share (`x.com`)**, **Stripe (`stripe.com`)**, and major exchanges (`binance.com`, `okx.com`, `bybit.com`, `coinbase.com`, `kraken.com`, `upbit.com`, `paypal.com`). Verifies `bh=` + live DNS `_domainkey` RSA (`$0`), rejects `l=` tags, redacts recipient PII in RAM, publishes `/proof/[id]`, and provides 1-click anti-F12 tamper demos.
  3. **Benchmark (40+20):** Side-by-side Study A (Frozen v1) and Study B (Prospective v2) telemetry vs. single-LLM baseline, including itemized failure disclosures.
  4. **Bots & API:** Telegram moderator `/verify` preview (`POST /api/telegram/webhook` with `timingSafeEqual`) + SSRF-safe Discord Rich Embed webhook tester (`POST /api/webhook/discord-test`) + Phase 2 zkTLS roadmap.

---

## Quickstart & Offline Reproducible Verification

```bash
# 1. Install dependencies & configure .env.local from .env.example
npm install

# 2. Run static typecheck, lint, unit tests, and 11-mutant rule-engine gate
npm run typecheck
npm run lint
npm test
npm run test:mutation

# 3. Verify deterministic offline replay & Toggle Ablation (2 consecutive runs, identical SHA-256)
npm run verify:retest

# 4. Verify preregistration SHA-256 lock, source line references, and git secret hygiene
npm run verify:claims
npm run verify:secrets

# 5. Build, run Playwright Desktop (1440x900) + Mobile (390x844) E2E, and start server
npm run build
npm run test:e2e
npm start
```

### Example API Calls

```bash
# Zero-cost deterministic Snapshot Replay (Edited "ALL_SPOT" screenshot -> REFUTED)
curl -sS -X POST "http://127.0.0.1:3000/api/verify" \
  -H "Content-Type: application/json" \
  -d '{"mode":"SNAPSHOT","snapshotId":"binance_chr_all_spot_refuted"}'

# Fetch a built-in deterministic public proof record
curl -sS "http://127.0.0.1:3000/api/proof?id=snap-refuted"

# Live Bittensor verification (requires configured keys or Judge/BYOK token)
curl -sS -X POST "http://127.0.0.1:3000/api/verify" \
  -H "Content-Type: application/json" \
  -H "x-judge-token: <JUDGE_ACCESS_TOKEN>" \
  -d '{"mode":"LIVE","claimText":"Binance will remove and cease trading on spot pairs at 2025-12-12 03:00 (UTC): CHR/BTC."}'
```

---

## Known Limitations & Honest Scope

- **Exchange WAFs & Search Index Lag:** Binance HTML announcement pages return AWS WAF `HTTP 202` empty bodies, so Refract automatically resolves Binance URLs via `BINANCE_CMS_API`. Newly published exchange notices (<24h old) may experience search-engine indexing lag in `SN22` and fail closed to `UNVERIFIED`. Coinbase Blog (`blog.coinbase.com`) is gated by Cloudflare `HTTP 403` and fails closed unless an accessible allowlisted URL is retrieved.
- **Media Forensics (`UNKNOWN`, never `"clean"`):** Browser `F12` edits and social re-encoding strip EXIF/C2PA headers. `src/lib/media-forensics.ts` reports `SIGNAL_DETECTED` only on explicit editing software/C2PA markers and `UNKNOWN` otherwise; primary-source verification remains the authoritative truth check.
- **SN13 OnDemand Latency:** Under concurrent serverless live load, `SN13 Data Universe OnDemand` can exceed its timeout and degrade cleanly to `UNAVAILABLE` (`sampleSizeN: 0`) without blocking or mutating the primary-source verdict.
- **Turnstile & BYOK Isolation:** Public live verification fails closed (`403 TURNSTILE_VERIFICATION_FAILED`) in production unless Cloudflare Turnstile is configured and solved. BYOK requests never touch server env keys, enforce `max_in_flight = 3` and per-IP rate limits, and honor the `LIVE_VERIFY_ENABLED` kill-switch.
