# Refract: Verifiable Primary-Source Proof Engine on Bittensor

> **"Does this viral crypto exchange-listing, delisting, trading-halt, or regulator screenshot match an official primary announcement?"**

- **Live Production App:** https://refract-dusky.vercel.app *(defaults to zero-cost deterministic `SNAPSHOT` replay via [`?source=snapshot`](https://refract-dusky.vercel.app/?source=snapshot); **4 live core Bittensor subnets** (`SN64`, `SN28`, `SN22`, `SN19`) + optional `SN13` social context + `finney-testnet` `system.remark`; flagship proof: [`89167df33e7d`](https://refract-dusky.vercel.app/proof/89167df33e7d))*
- **Core Differentiator:** **Primary-Source + Dual-Subnet Verbatim Quote Grounding** (`v4.0.4`). Both `SN64` (Qwen) and `SN28` (DeepSeek) inspect the allowlisted official notice independently and blind; neither can promote or refute a claim without citing an exact verbatim substring verified deterministically against the fetched primary document.
- **Pitch Deck PDF (8 Slides, v3):** [`docs/REFRACT_PITCH_DECK.pdf`](docs/REFRACT_PITCH_DECK.pdf) *(commercial Optical Bench v4 deck with clickable verification links, Study G erratum, honest 4+1 subnet framing, and measured unit economics)*
- **CP#2 Demo Video (`1m 53s`, V2 interface):** [Watch / Download MP4 (`v0.2.0-cp2-ready`)](https://github.com/thangvmt/refract/releases/tag/v0.2.0-cp2-ready) *(Final V3 walkthrough video `<= 90s` will be recorded next)*

Refract is a fail-closed verification web application, JSON proof API (`POST /api/verify`), and cryptographic RFC 6376 payout verifier built for **Track 3: Build with Bittensor Subnets** of the **2026 Bittensor Global Hackathon**.

Rather than summarizing social chatter, Refract extracts structured claim fields (`exchange`, `asset`, `pair`, `scope`, `action`, `effectiveDate`), queries allowlisted official primary notices in parallel (Direct Official Feeds + SN22 Desearch), compares claimed vs. official clauses deterministically, stamps receipts with the live Bittensor Finney Mainnet block header reference, and publishes HMAC-signed redacted proof links (`/proof/[id]`) plus `1200x675` PNG Proof Cards.

---

## Bittensor Subnet Architecture (`Subnet -> Endpoint -> File:Line -> Output Impact`)

| Component | NetUID | Production Endpoint | Implementation (`File:Line`) | Output Impact |
| :--- | :--- | :--- | :--- | :--- |
| **Chutes** | **SN64** | `https://llm.chutes.ai/v1/chat/completions` (`Qwen/Qwen4-35B-A3B-TEE`) | [`src/lib/subnets/sn64-chutes.ts:110-432`](src/lib/subnets/sn64-chutes.ts#L110-L432) | Verdict layer: extracts structured OCR/claim fields with `38s` + `22s` bounded retry, `8s` JSON repair, and generates citation-bound English verdict summary (`[SRC-1]`) without mutating deterministic verdicts. Toggling off fails closed to `UNVERIFIED`. |
| **Desearch** | **SN22** | `https://api.desearch.ai/web` | [`src/lib/subnets/sn22-desearch.ts:45-289`](src/lib/subnets/sn22-desearch.ts#L45-L289) | Verdict layer: runs action-neutral primary-source discovery with instrument disambiguation in parallel with Direct Official Feeds, strictly constrained to `OFFICIAL_PRIMARY_ALLOWLIST`. Toggling off blocks source verification (`UNVERIFIED`). |
| **Direct Official Feeds** | Local | Binance CMS `48/161`, OKX API, Bybit API, Upbit API, SEC RSS | [`src/lib/official-feeds.ts:310-509`](src/lib/official-feeds.ts#L310-L509) | Zero-lag official notice discovery (`$0`) with Binance `pageSize=30`, bounded 1-edit ticker fallback (`>=4` chars), and strict zero-score gate on unrelated notices running in parallel when SN22 is enabled. |
| **Data Universe** | **SN13** | `https://constellation.api.cloud.macrocosmos.ai/sn13.v1.Sn13Service/OnDemandData` (HTTP/2 Connect) | [`src/lib/subnets/sn13-macrocosmos.ts:169-259`](src/lib/subnets/sn13-macrocosmos.ts#L169-L259) | Context layer only (decoupled `POST /api/spread`, `14/15` valid tune hits -> `KEEP_CORE_SUBNET`, `limit: 12`, `22s` timeout, relevance filter): retrieves X earliest spread posts without delaying or altering the deterministic verdict. |
| **Blockmachine RPC** | **SN19** | `https://rpc.blockmachine.io/` (`chain_getHeader` / `chain_getBlockHash`, `$0` keyless) | [`src/lib/finney-anchor.ts:1-237`](src/lib/finney-anchor.ts#L1-L237) | Primary decentralized Finney Mainnet RPC block-height & block-hash timestamp anchor and live read-back verifier on `/api/proof/[id]/verify-onchain` (auto-fallback to Opentensor Finney archive RPC outside SN19's 10,000-block window; `UNAVAILABLE` if both unreachable). |
| **Hippius Vault** *(optional)* | **SN75** | `https://s3.hippius.com` (Pure-Node AWS SigV4 S3-compatible storage) | [`src/lib/subnets/sn75-hippius.ts:1-572`](src/lib/subnets/sn75-hippius.ts#L1-L572) | Optional self-hosted S3 archival adapter (`HIPPIUS_STORAGE_ENABLED=false` on the public demo after the free starter tier expired on 2027-01-01; code and unit tests preserved). Public demo stores signed receipts in Upstash Redis + `finney-testnet` `system.remark`. |
| **SayGM Blind Auditor** | **SN28** | `https://api.saygm.com/v1/chat/completions` (`deepseek-v4.1-flash`) | [`src/lib/subnets/sn28-saygm.ts:1-264`](src/lib/subnets/sn28-saygm.ts#L1-L264) | Independent **blind** cross-model adjudicator (`max_tokens: 1200`, 1 retry; never sees rule-engine verdict or SN64 output). In `v4.0.4`, pairs with SN64 for Dual-Subnet verbatim-quote grounding and keeps asymmetric fail-closed veto on any `CAVEAT`/`CONFLICT`. |
| **Deterministic Rule Engine** | Local | `local://rule-engine/evaluateClaim` | [`src/lib/rule-engine.ts:350-1430`](src/lib/rule-engine.ts#L350-L1430) | Fail-closed comparator: catches scope inflation (`ALL_SPOT` vs `SPECIFIC_PAIR`), `PERP` suffix matching, multi-date per-pair binding (`v3.6`), asymmetric spot/perp/withdrawal guards (`v3.6`), quote-currency delist bait, unrelated-notice guards, missing/mismatched dates, and missing sources. |
| **SSRF Allowlist & WAF Router** | Local | Allowlisted official domains + Binance CMS Detail API | [`src/lib/allowlist.ts:407-663`](src/lib/allowlist.ts#L407-L663) | Blocks private IPs, HTTP redirects, OKX `/help/(section|category|search|home)` hubs, and `>200 KB` responses; routes Binance links via Binance CMS API and parses OKX/Bybit/`__NEXT_DATA__`/SEC/CFTC releases. |
| **Signed `/proof/[id]` & DKIM** | Crypto | `POST /api/proof`, `/proof/[id]`, `POST /api/verify-email` | [`src/lib/proof-store.ts:1-465`](src/lib/proof-store.ts#L1-L465) | Signs verified receipts with dedicated `PROOF_SIGNING_SECRET` (`HMAC-SHA256`, never `JUDGE_ACCESS_TOKEN`, fails closed `503` if unset in production), re-signs hydrated async SN13 receipts server-side in `POST /api/spread` (bound to `receipt.claim`), enforces atomic `SET ... NX` (`403`/`409`), falls back to SN75 Hippius on Redis miss, and verifies DKIM ephemerally in memory (`0` em-dashes in UI copy). |
| **Mod Bots & Alerts** | Integration | `POST /api/telegram/webhook` & `POST /api/webhook/discord-test` | [`src/lib/bot-formatters.ts:38-169`](src/lib/bot-formatters.ts#L38-L169) | Community moderator `/verify` replies on Telegram (`timingSafeEqual` + PUBLIC budget guard) and SSRF-allowlisted `$0` Discord Rich Embed webhook testing. |
| **Bittensor Testnet Attestation** | Testnet | `wss://test.finney.opentensor.ai:443` (`system.remark`) | [`src/lib/bittensor-attest.ts:1-355`](src/lib/bittensor-attest.ts#L1-L355) | On-chain immutable proof anchor (`REFRACT:v1:<CLAIM|EMAIL>:<VERDICT>:<receiptHash>`, 0 personal PII) with Redis signer lock (`TTL 35s`) and retry endpoint (`POST /api/proof/[id]/anchor`). Flagship `v4.0.4` extrinsic on `finney-testnet` block `#8,794,568` (`0xbee40db324f71ee740ad3ffc53afcedbb4e6f06e3f28ffa6ed536249a47c0202`, RPC read-back `verified: true`). |
| **Primary-Source Corpus Monitor** | Local | `npm run corpus:sync` | [`scripts/corpus-monitor.mjs:1-250`](scripts/corpus-monitor.mjs#L1-L250) | Zero-token SHA-256 hash-chained official notice ledger (`fixtures/corpus/primary-source-ledger.json`, `425` notices tracked as of `2026-12-25`: `BINANCE 160`, `OKX 101`, `BYBIT 163`, `UPBIT 1`). |
| **Atomic Budget & Cache Guard** | Infra | Upstash Redis Lua `RESERVE_LUA` / `SETTLE_LUA` | [`src/lib/budget-guard.ts:108-355`](src/lib/budget-guard.ts#L108-L355) | Enforces `$25` global hard cap, isolates `$8` Judge Reserve Pool, enforces Turnstile fail-closed on public live, limits BYOK/public IPs (`3/IP/day`, `max_in_flight=3`), isolates server keys from BYOK, and supports instant kill-switch. |

---

## Why Refract instead of `@grok`?

*(Qualitative architectural comparison only; quantitative benchmarks below compare Refract against a Blind Single-LLM PNG Baseline.)*

| Dimension | Generic AI Reply (`@grok`) | Refract Proof Engine |
| :--- | :--- | :--- |
| **Verdict Logic** | Probabilistic free-form prose; easily confused by cropped or partial truths | Deterministic field-by-field comparator (`ALL_SPOT` != `CHR/BTC` -> `REFUTED`) |
| **Source Hygiene** | Mixes X echo chamber replies with secondary news articles | Strict primary-domain allowlist; `SN13` social spread isolated from verdict |
| **Anti-F12 Proof Links** | Transient chat reply | HMAC-signed `/proof/[id]` SSR receipt + `SHA-256` + verbatim decisive clause + `1200x675` PNG Card |
| **Payout Self-Proof** | Cannot verify private email provenance | Ephemeral server RFC 6376 DKIM verification against live `_domainkey` DNS (recipient PII redacted, raw `.eml` immediately discarded; proves authentic signed email content, not bank settlement) |

---

## Honest Status Badge Contract

Every execution row in `SubnetTrace` and in the UI drawer emits one of four mutually exclusive statuses:

- `LIVE_SUBNET`: Real network call to a Bittensor subnet API returned HTTP 2xx in this execution.
- `SNAPSHOT_REPLAY`: Deterministic replay of a verbatim recorded fixture (`0` live network calls).
- `LOCAL_RULE`: Deterministic in-process computation (Rule Engine, manual OCR override, Direct Official Feed, preset fixture without bound SN64 recording, or explicit primary URL hint).
- `UNAVAILABLE`: Subnet key absent, disabled via **Decision-Flip / Toggle Ablation**, timed out, or returned non-2xx. Refract never mislabels local fallbacks or catalog checks as `LIVE_SUBNET`.

---

## Empirical Benchmarks (Studies A-G Cumulative `0/86` Negative-Control False-VERIFIED)

- **Preregistration Lock (v1):** [`docs/PREREGISTRATION_BENCHMARK_v1.md`](docs/PREREGISTRATION_BENCHMARK_v1.md) (Immutable · SHA-256 `03d1f6c08d2234cf7ffebf66fc003041b8545c288f47819ca8ce58a232e36f19` · [Gist](https://gist.github.com/thangvmt/fb0e80aab3ca4082ec6a2c8851ff7ef9))
- **Study G (Zero-Amendment 100%-Recent Holdout v3.5 `534b33f`, `24` disjoint cases, `8 PRIMARY_48H + 4 SECONDARY_14D + 0 BACKFILL_45D`, `$0.278594 + $0.124437 = $0.403031`):** [`docs/PREREGISTRATION_BENCHMARK_v7_STUDY_G.md`](docs/PREREGISTRATION_BENCHMARK_v7_STUDY_G.md) (SHA-256 `9dbea631f00a2830ad2f0ab07f4f78d7709e40dfa8987aeb67306d1843cf4358`) · [`docs/BENCHMARK_REPORT_v7_STUDY_G.md`](docs/BENCHMARK_REPORT_v7_STUDY_G.md) · [`fixtures/benchmark/benchmark-v7-results.json`](fixtures/benchmark/benchmark-v7-results.json)
  - **`ALL 5/5 PREREGISTERED BARS PASS` *(frozen; see Section 6 Erratum for 2 multi-date label issues)*:**
    - **Bar 1 (`false-VERIFIED`):** **`0 / 12` (`0.0%`, UB `24.3%`)** vs **`1 / 12` (`8.3%`)** Blind PNG Baseline (cumulative **A-G `0 / 86` (`0.0%`, Wilson 95% UB `4.3%`)** on **negative controls**; excludes 1 mislabeled real-event case `ev_v7_07_okx` disclosed in Section 6 Erratum, now `UNVERIFIED` in `v3.6`/`v3.7`; combined 7-study spend `$2.519433`).
    - **Bar 2 (Real `false-REFUTED`):** **`0 / 12` (`0.0%`)** vs `0 / 12` Baseline.
    - **Bar 3 (Disjoint Real Accuracy, `<=14d`):** **`11 / 12` (`91.7%`, right-doc `12 / 12`)** vs **`8 / 12` (`66.7%`)** Baseline *(excluding 2 mislabeled multi-date real cases `ev_v7_02_okx` & `ev_v7_07_okx`: **`10/10`** clean-label real vs **`8/10`** Baseline)*.
    - **Bar 4 (Subtle-Edit `REFUTED` Recall):** **`8 / 8` (`100.0%`, right-doc `8 / 8`)** vs **`4 / 8` (`50.0%`)** Baseline (Baseline leaked quote-bait control as `VERIFIED`).
    - **Bar 5 (Reliability & Query Health):** **`0 / 24` Refract `ERROR`** (3 retries, 0 timeouts, `verdict p50 = 10,701 ms`, incl. SN13 `20,594 ms`; `SN64 24/24 · SN22 24/24 · SN13 22/24`) and **`0 / 24` Baseline empty queries** (`p50 = 9,360 ms`).
    - **Missing-Source Fail-Closed (`n = 4`):** **`4 / 4` (`100.0%`)** vs **`2 / 4` (`50.0%`)** Baseline (Baseline falsely returned `REFUTED` on fake Bybit and SEC notices).
  - *Zero-Amendment & Scope Note:* Study G measured the locked **3-subnet Engine v3.5 (`534b33f`)** (`SN64`, `SN22`, `SN13`). Proof-publishing files added after `af619ff` (`src/lib/bittensor-attest.ts`, `src/lib/proof-store.ts`, `src/app/api/proof/route.ts`) were never invoked by `runVerificationPipeline`. Subsequent multi-subnet expansion (`edef2ed`: `SN19`, `SN28`, `SN75`) and `v3.6` safety fixes (multi-date pair binding + asymmetric spot/perp guard) were committed *after* Study G and are not included in its frozen metrics. See Section 6 of [`docs/BENCHMARK_REPORT_v7_STUDY_G.md`](docs/BENCHMARK_REPORT_v7_STUDY_G.md) for the `ev_v7_02_okx` multi-date erratum and 4/24 baseline fallback disclosure.
- **Study A (Frozen v1 `e00fc9f`, `40` real + `20` controls, `$0.602744` metered across 60 cases; `$0.750` incl. initial probes):** [`docs/BENCHMARK_REPORT_v1.md`](docs/BENCHMARK_REPORT_v1.md) · [`fixtures/benchmark/benchmark-results.json`](fixtures/benchmark/benchmark-results.json)
  - **`false-VERIFIED` Rate (`n = 14`):** **`0 / 14` (`0.0%`, Wilson 95% UB `21.5%`)** vs. **`0 / 14` (`0.0%`)** Baseline (`14 / 14` non-VERIFIED rejection).
  - **Tune / Test Real Accuracy:** `14 / 15` (`93.3%`) `tune`; `17 / 25` (`68.0%`) holdout `test` vs. `18 / 25` (`72.0%`) Baseline (Baseline emitted 1 false-`REFUTED` on `ev_21_bybit`; Refract abstained fail-closed).
  - **Subnet Health & SN13 Utility:** `SN64 15/15 tune`, `SN22 15/15 tune`, **`SN13 14/15 valid hits (93.33% tune, p95 18,017 ms) -> KEEP_CORE_SUBNET`** (`37/45` = `82.22%` holdout), anchored Finney `#9726449-#9726478`.
- **Study B (Prospective Holdout v2 `cbde527`, `19` fresh post-`2026-12-14` cases, `$0.188159 + $0.092169 = $0.280328`):** [`docs/BENCHMARK_REPORT_v2_PROSPECTIVE.md`](docs/BENCHMARK_REPORT_v2_PROSPECTIVE.md) · [`fixtures/benchmark/benchmark-v2-results.json`](fixtures/benchmark/benchmark-v2-results.json)
  - **`false-VERIFIED` Rate (`n = 12`):** **`0 / 12` (`0.0%`, UB `24.3%`)** vs. **`1 / 12` (`8.3%`)** leaked by Baseline (`ctrl_v2_refuted_08_quote_currency_bait`).
  - **Controls & Indexing Gap:** `6 / 8` (`75.0%`) vs. `7 / 8` (`87.5%`) `REFUTED` recall; `4 / 4` (`100%`) missing-source fail-closed; `3 / 7` (`42.9%`) on real events vs. Baseline `6 / 7` (`85.7%`, queried via `canonical_fields` and secondary mirrors `PANews`, `TokenPost`, `FX News Group`; Refract suffered primary search indexing lag and `2/7` Bybit false-`REFUTED`).
- **Study C (Exploratory Amended Holdout v3.1 `a81522b`, `20` disjoint cases, `$0.213114 + $0.047896 = $0.261010`):** [`docs/PREREGISTRATION_BENCHMARK_v3_STUDY_C.md`](docs/PREREGISTRATION_BENCHMARK_v3_STUDY_C.md) · [`docs/BENCHMARK_REPORT_v3_STUDY_C.md`](docs/BENCHMARK_REPORT_v3_STUDY_C.md) · [`fixtures/benchmark/benchmark-v3-results.json`](fixtures/benchmark/benchmark-v3-results.json)
  - **Pre-registered Bars `NOT MET` & Caveats Disclosed:** Missed real accuracy bar (`5/8` vs `>=6/8`) and false-`REFUTED` bar (`1/8` vs `0/8` on `ev_v3_02_okx`), while passing `0/12` `false-VERIFIED`. Preregistration was amended after 5 minutes (`1bf57c2` -> `28341f9` widening Dec 14 -> Dec 8), and `11/20` Blind PNG Baseline rows emitted empty search queries (`max_tokens: 180` truncation; on non-empty baseline real queries `3/3` vs `3/3`, controls `3/3` vs `1/3`).
- **Study D (Zero-Amendment Fresh Direct-Feed Holdout v3.2 `cfdc79f`, `20` disjoint cases, `$0.177267 + $0.083019 = $0.260286`):** [`docs/PREREGISTRATION_BENCHMARK_v4_STUDY_D.md`](docs/PREREGISTRATION_BENCHMARK_v4_STUDY_D.md) (SHA-256 `3ceb8ece41b0da52e03dfd9e3579d182d6152c5f87e58574dbacde6696a0e7ba`) · [`docs/BENCHMARK_REPORT_v4_STUDY_D.md`](docs/BENCHMARK_REPORT_v4_STUDY_D.md) · [`fixtures/benchmark/benchmark-v4-results.json`](fixtures/benchmark/benchmark-v4-results.json)
  - **Cumulative 4-Study `false-VERIFIED` (`n = 50`):** **`0 / 50` (`0.0%`, Wilson 95% UB `7.1%`)** (`0/12` in Study D -> **Bar 1 PASS**).
  - **Real-Event False-`REFUTED` & Fresh `<= 48h` Primary Tier:** **`0 / 8` (`0.0%`, 3 timed out)** real false-`REFUTED` (**Bar 2 PASS**, vs `1/8` Blind PNG Baseline); on `PRIMARY_48H` (`n = 2`), **`PNUT` (`direct feed 46 ms`, benchmark run `19.826 s` including SN13)** passed while both baseline `<= 48h` calls timed out (`1/2` vs `0/2`).
  - **Disclosed Misses & Completed-Case Parity (`Bars 3-5 NOT MET`):** Overall real accuracy (`3/8` vs `3/8`) and `REFUTED` recall (`5/8` vs `5/8`) missed `>= 6/8`; on non-timeout completed cases (`15/20`), Refract scored `3/5` vs `2/5` real and `5/7` vs `5/7` (tie) `REFUTED` (`5/20` SN64 28s timeouts at `$0` spend, plus wrong-document hits on `ev_v4_08_okx` `/help/section/` hub, `ctrl_v4_refuted_03` Binance `CELO/TRY` vs `ADX`, and OCR `SOXXX`/`PNOT` typos failing closed `UNVERIFIED`). Baseline empty queries improved from `11/20` to `4/20` (`max_tokens: 900`, still `NOT MET` vs `0/20`).
- **Study E (Zero-Amendment Fresh Multi-Source Holdout v3.3 `f79e56e`, `24` disjoint cases, `$0.230030 + $0.124751 = $0.354781`):** [`docs/PREREGISTRATION_BENCHMARK_v5_STUDY_E.md`](docs/PREREGISTRATION_BENCHMARK_v5_STUDY_E.md) (SHA-256 `0dc54303fe2aa53cbfe43c667846d4806b8bf023518ea9569a2ecf53da80ecae`) · [`docs/BENCHMARK_REPORT_v5_STUDY_E.md`](docs/BENCHMARK_REPORT_v5_STUDY_E.md) · [`fixtures/benchmark/benchmark-v5-results.json`](fixtures/benchmark/benchmark-v5-results.json)
  - **Cumulative 5-Study `false-VERIFIED` (`n = 62`) & Reliability (`Bar 1 & Bar 5 PASS`):** **`0 / 62` (`0.0%`, Wilson 95% UB `5.8%`)** (`0/12` in Study E, `4/4` vs `3/4` missing-source `UNVERIFIED` fail-closed). Refract timeouts dropped from `5/20` (Study D) to **`1/24`** (`ev_v5_01_okx`, verdict p50 `14,849 ms`, incl. SN13 `24,999 ms`) and Blind PNG Baseline empty queries dropped from `4/20` to **`0/24`** (**Bar 5 PASS**).
  - **Honest Disclosed Misses (`Bars 2-4 NOT MET`):** Disjoint real accuracy **`2 / 12` (`16.7%`)** vs Baseline **`10 / 12` (`83.3%`)**, `REFUTED` recall **`2 / 8` (`25.0%`)** vs **`5 / 8` (`62.5%`)**, and `1 / 12` false-`REFUTED` (`ev_v5_09_okx`: SN64 OCR 1-char typo `BILL` vs `BILI` rejected against authentic OKX `[SRC-1]`). Section 5 of [`docs/BENCHMARK_REPORT_v5_STUDY_E.md`](docs/BENCHMARK_REPORT_v5_STUDY_E.md) attributes the remaining misses to case-sensitive uppercase `assetMatcher` rejecting OKX camelCase tokenized equity tickers (`xKO`, `xTSM`, `xBRKB`) and `BACKFILL_45D` Bybit pagination depth beyond pages 1-2 vs unconstrained Baseline web snippets (`10/10` on `45d` backfill, `0/2` on `<= 14d`).
- **Study F (Zero-Amendment 100%-Recent Holdout v3.4.2 `3426ddf`, `24` disjoint cases, `3 PRIMARY_48H + 9 SECONDARY_14D + 0 BACKFILL_45D`, `$0.233146 + $0.124107 = $0.357253`):** [`docs/PREREGISTRATION_BENCHMARK_v6_STUDY_F.md`](docs/PREREGISTRATION_BENCHMARK_v6_STUDY_F.md) (SHA-256 `73b3134f4dc67e5b487eb0dac28b822626e73ee176ee570b73a11ebe3f9d6049`) · [`docs/BENCHMARK_REPORT_v6_STUDY_F.md`](docs/BENCHMARK_REPORT_v6_STUDY_F.md) · [`fixtures/benchmark/benchmark-v6-results.json`](fixtures/benchmark/benchmark-v6-results.json)
  - **Cumulative 6-Study `false-VERIFIED` (`n = 74`) & Perfect Tamper Recall (`Bar 1 & Bar 4 PASS`):** **`0 / 74` (`0.0%`, Wilson 95% UB `4.9%`)** (`0/12` in Study F) and **`8 / 8` (`100.0%`)** subtle-edit `REFUTED` recall vs **`6 / 8` (`75.0%`)** Blind PNG Baseline. Verdict `p50` dropped to **`9,612 ms`** (incl. SN13 `21,873 ms`; `SN64 21/24 · SN22 21/24 · SN13 19/24`). Combined 6-study API spend: `$2.116402`.
  - **Honest Disclosed Misses (`Bars 2, 3, 5 NOT MET`):** `7 / 12` (`58.3%`, `0/3` `<=48h`, `7/9` `14d`) real accuracy vs `10 / 12` (`83.3%`, `3/3` `<=48h`, `7/9` `14d`) Baseline (`7/8` Bybit `14d` VERIFIED with `1/8` `PNUT` perp-vs-spot false-`REFUTED`, and `0/4` OKX with `3` `SN64` length errors + `1` `UNVERIFIED`). Right-document URL match on `REFUTED` controls was `6/8` (verdict `8/8`: `ctrl_v6_refuted_06_date_minus_4` hit PNUT perp and `ctrl_v6_refuted_07_quote_bait` hit `STRN/USDT`). All 3 `ERROR` rows (`ev_v6_02_okx`, `ev_v6_03_okx`, `ev_v6_08_okx`) returned `"SN64 returned empty content (finish_reason=length)"` (0 timeouts, 0 retries), `ev_v6_01_okx` retrieved the right OKX URL in `288 ms` but stayed `UNVERIFIED`, and both systems returned `REFUTED` on `ctrl_v6_unverified_04_sec_fake` (`3/4` vs `3/4` missing-source `UNVERIFIED`). *Non-holdout post-fix regression note:* offline `tests/pipeline-and-budget.test.ts` replay of frozen Study E archived sources returned `12/12 VERIFIED` (Study E metrics untouched).

---

## Commercial V3 UI, Inline Decision-Flip, & Cryptographic Email Self-Proof

- **4-Tab Forensic Workspace (`/?source=snapshot`):**
  1. **Check Screenshot:** Above-the-fold 2-column desktop layout (`grid lg:grid-cols-12`), custom dropzone / `Ctrl+V` paste, 5 zero-cost presets (`?case=...&tab=...` URL persistence), exposed inline **Decision-Flip Controls** (`Simulate F12 Scope Tamper ($0)` / `Restore Authentic CHR/BTC ($0)` + 1-click `SN64`/`SN22`/`SN13` ablation pills), server-signed `Publish /proof Link` (`/proof/[id]`), `1200x675` Proof Card, and collapsible 6-field **OCR Field Editor**.
  2. **Prove My Payout (`POST /api/verify-email`):** Pure-Node RFC 6376 DKIM verifier for **X Creator Revenue Share (`x.com`)**, **Stripe (`stripe.com`)**, and major exchanges (`binance.com`, `okx.com`, `bybit.com`, `coinbase.com`, `kraken.com`, `upbit.com`, `paypal.com`). Ephemerally verifies `bh=` + live DNS `_domainkey` RSA (`$0`) in `/api/verify-email`, immediately discards the raw `.eml`, rejects `l=` tags, publishes signed `/proof/[id]`, and provides 1-click anti-F12 tamper demos.
  3. **Benchmarks:** Side-by-side Studies A-G including Study G (frozen v3.5 **`5/5 BARS PASS`**, `0/86` cumulative negative-control `false-VERIFIED`, `10/10` clean-label real vs `8/10` baseline per Section 6 Erratum, `8/8` right-doc `REFUTED` vs `4/8`), plus the live hash-chained primary-source corpus ledger (`425` notices).
  4. **Bots & API:** Telegram moderator `/verify` preview (`POST /api/telegram/webhook` with `timingSafeEqual`) + SSRF-safe Discord Rich Embed webhook tester (`POST /api/webhook/discord-test`) + Phase 2 zkTLS roadmap.

---

## Quickstart & Offline Reproducible Verification

```bash
# 1. Install dependencies & configure .env.local from .env.example
npm install

# 2. Run static typecheck, lint, unit tests (116), and 47-mutant security/rule gate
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

## License

Released under the [MIT License](LICENSE). Copyright (c) 2026 Tat Thang.

---

## Known Limitations & Honest Scope

- **Exchange WAFs & Search Index Lag:** Binance HTML announcement pages return AWS WAF `HTTP 202` empty bodies, so Refract resolves Binance URLs via `BINANCE_CMS_API` plus parallel Direct Official Feeds. Generic multi-pair titles or unindexed exchanges still fail closed (`UNVERIFIED`). Coinbase Blog (`blog.coinbase.com`) is gated by Cloudflare `HTTP 403`.
- **Media Forensics (`UNKNOWN`, never `"clean"`):** Browser `F12` edits and social re-encoding strip EXIF/C2PA headers. `src/lib/media-forensics.ts` reports `SIGNAL_DETECTED` only on explicit editing software/C2PA markers and `UNKNOWN` otherwise; primary-source verification remains the authoritative truth check.
- **SN13 OnDemand Latency:** Under concurrent serverless live load, `SN13 Data Universe OnDemand` can exceed its timeout and degrade cleanly to `UNAVAILABLE` (`sampleSizeN: 0`) without blocking or mutating the primary-source verdict.
- **Dedicated Production Signing Secret (`PROOF_SIGNING_SECRET`):** Production `/api/proof` and `/api/spread` receipt HMAC signing requires a dedicated `PROOF_SIGNING_SECRET` (`>= 16` chars, failing closed HTTP `503` if unset) and never falls back to `JUDGE_ACCESS_TOKEN`.
- **Turnstile & BYOK Isolation:** Public live verification fails closed (`403 TURNSTILE_VERIFICATION_FAILED`) in production unless Cloudflare Turnstile is configured and solved. BYOK requests never touch server env keys, enforce `max_in_flight = 3` and per-IP rate limits, and honor the `LIVE_VERIFY_ENABLED` kill-switch.
