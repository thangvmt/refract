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
| **Chutes** | **SN64** | `https://llm.chutes.ai/v1/chat/completions` (`Qwen/Qwen4-35B-A3B-TEE`) | [`src/lib/subnets/sn64-chutes.ts:102-288`](src/lib/subnets/sn64-chutes.ts#L102-L288) | Verdict layer: extracts structured OCR/claim fields and generates citation-bound verdict summary without mutating deterministic verdicts. Toggling off fails closed to `UNVERIFIED`. |
| **Desearch** | **SN22** | `https://api.desearch.ai/web` | [`src/lib/subnets/sn22-desearch.ts:68-164`](src/lib/subnets/sn22-desearch.ts#L68-L164) | Verdict layer: discovers official announcements and filters hits strictly against `OFFICIAL_PRIMARY_ALLOWLIST`. Toggling off prevents source verification (`UNVERIFIED`). |
| **Data Universe** | **SN13** | `https://constellation.api.cloud.macrocosmos.ai/sn13.v1.Sn13Service/OnDemandData` (HTTP/2 Connect) | [`src/lib/subnets/sn13-macrocosmos.ts:148-263`](src/lib/subnets/sn13-macrocosmos.ts#L148-L263) | Context layer only (`8s` timeout): retrieves X earliest spread posts & `sampleSizeN`. Strictly isolated from `evaluateClaim` — toggling off or timing out reports `UNAVAILABLE` without changing the verdict. |
| **Deterministic Rule Engine** | Local | `local://rule-engine/evaluateClaim` | [`src/lib/rule-engine.ts:363-545`](src/lib/rule-engine.ts#L363-L545) | Fail-closed comparator: catches scope inflation (`ALL_SPOT` vs `SPECIFIC_PAIR`), action inflation (`DELISTING` vs `PAIR_REMOVAL`), missing/mismatched dates (`null` fails closed to `UNVERIFIED`), and missing sources. |
| **SSRF Allowlist & WAF Router** | Local | Allowlisted official domains + Binance CMS Detail API | [`src/lib/allowlist.ts:45-327`](src/lib/allowlist.ts#L45-L327) | Blocks private IPs, HTTP redirects, and >200 KB responses; routes Binance announcement links to Binance's JSON CMS endpoint (`HTTP 200`). |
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

## Preregistered Evaluation Benchmark

- **Document:** [`docs/PREREGISTRATION_BENCHMARK_v1.md`](docs/PREREGISTRATION_BENCHMARK_v1.md) (Immutable)
- **Public Timestamped Gist:** `https://gist.github.com/thangvmt/fb0e80aab3ca4082ec6a2c8851ff7ef9`
- **SHA-256 Lock:** `03d1f6c08d2234cf7ffebf66fc003041b8545c288f47819ca8ce58a232e36f19`
- **Design:** `40` consecutive crypto announcement events (`15` tune split locked prior to running the frozen `25` out-of-sample test split) + `20` controlled falsification cases + Wilson 95% confidence intervals vs. a budget-matched single-LLM+search baseline.
- **Current Honest Status:** Preregistration lock and deterministic rule/ablation harness are live for Milestone 1 (`CP#2`). The full 40-event + 20-control benchmark and live community moderator rollout execute in Milestone 2 (`2026-12-23` – `2027-01-11`).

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
