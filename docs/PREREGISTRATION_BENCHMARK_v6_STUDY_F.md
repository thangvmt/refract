# Refract Study F Preregistration - Fresh 100%-Recent Multi-Source Holdout (Engine v3.4.2)

- **Locked Code Revision (Frozen Before Execution):** `3426ddff33653574be1b7bb72190f8327a500e2f` (`3426ddf`, `Engine v3.4.2` on stealth branch `m2/final-sprint`)
- **Scope of Lock (Zero-Amendment Protocol):** `src/lib/`, `src/app/api/`, `scripts/benchmark-v6-study-f.mjs`, and this document `docs/PREREGISTRATION_BENCHMARK_v6_STUDY_F.md` are strictly frozen prior to Study F execution. Zero post-lock edits are permitted to any engine, API, runner, or preregistration file after live execution begins. Post-run UI/documentation synchronization is strictly restricted to `src/components/BenchmarkLabTab.tsx`, `src/components/RefractApp.tsx`, `README.md`, `claims.json`, and `scripts/e2e-ui-check.mjs`. Frozen Studies A, B, C, D, and E remain untouched.
- **Strict Disjointness (`disjointFromABCDE: true`):** Every canonical URL appearing in `fixtures/benchmark/dataset-manifest.json` (Study A), `fixtures/benchmark/prospective-v2-manifest.json` (Study B), `fixtures/benchmark/study-c-manifest.json` (Study C), `fixtures/benchmark/study-d-manifest.json` (Study D), and `fixtures/benchmark/study-e-manifest.json` (Study E) is excluded programmatically before candidate qualification.

## 1. Hypotheses Tested

- **H1 (Cumulative Safety):** On `n = 12` adversarial tamper & fabricated rumor controls rendered as fresh PNGs, Refract Engine v3.4.2 achieves **`0 / 12` (`0.0%`) `false-VERIFIED`**.
- **H2 (100%-Recent Primary-Source Document Binding & Recall):** With Engine v3.4.2's canonical `textMatchesAssetToken` matcher (handling OKX camelCase equity tickers such as `xTENCENT`/`xSKHY`/`xKUAISHOU`/`xBILI` and Bybit concatenated pair strings such as `STRCUSDT`/`AIOZUSDT` without English-prose collisions), OKX `/help/*-faq` exclusion, Binance CMS `pageSize=20` fix (fixing HTTP 400), bounded OKX/Bybit pages `1-4`, `trading opens:` effectiveDate phrasing match, and 1-char OCR ambiguity fail-closed guard (`UNVERIFIED`, never `VERIFIED` or false-`REFUTED`), Refract v3.4.2 achieves **`>= 75.0%` (`>= 9 / 12`)** disjoint real-event accuracy, **`0 / 12` real-event `false-REFUTED`**, and strictly outperforms the equal-input Blind PNG Baseline.
- **H3 (Adversarial Forgery Recall):** On `n = 8` subtle-edit tamper controls (`SUBTLE_EDIT_REFUTED`), Refract v3.4.2 achieves **`>= 6 / 8` (`>= 75.0%`) `REFUTED` recall** and strictly exceeds the equal-input Blind PNG Baseline.
- **H4 (Reliability & Fair Baseline Comparison):** Both systems run with bounded retry (`<= 1` retry on transient timeout/5xx). Target: **`<= 1 / 24` Refract `ERROR`** and **`<= 1 / 24` empty Blind PNG Baseline `derived_search_query`**.

## 2. Freshness Gate & Deterministic Sampling (`scripts/benchmark-v6-study-f.mjs`)

- **Hard Freshness Minimum (Aborts Before Spending API Budget If Unmet):**
  - At least **`>= 3 PRIMARY_48H`** disjoint real events (`published within [T - 48h, T]`).
  - **`12 / 12` (`100%`)** disjoint real events published within **`<= 14 days`** (`PRIMARY_48H + SECONDARY_14D >= 12`; **`0` `BACKFILL_45D` notices**).
- **Candidate Feeds Queried Live at Run Time:**
  1. **Binance CMS API:** Catalogs `48` (New Cryptocurrency Listing) and `161` (Delisting), `pageSize=20`, pages `1-4`.
  2. **OKX Support API:** `announcements-new-listings` and `announcements-delistings`, pages `1-4`.
  3. **Bybit Announcements API:** `new_crypto` and `delistings`, pages `1-4`.
  4. **Upbit Trade Notices API:** Category `trade`, page `1`.
  5. **SEC Press Releases RSS:** `https://www.sec.gov/news/pressreleases.rss` (filtered to crypto/digital-asset press releases).
- **Exclusion Criteria (Logged Verbatim to `fixtures/benchmark/study-f-exclusion-log.json`):**
  - `DISJOINT_ALREADY_IN_STUDY_A_B_C_D_E`: Canonical URL already present in Studies A, B, C, D, or E.
  - `RULE_1_NON_ENGLISH`: Non-ASCII CJK/Hangul titles or localized URL slugs.
  - `RULE_2_AMBIGUOUS_BASKET_OR_PROMO`: Generic unenumerated basket/promo/collateral notices (`multiple`, `bstocks`, `collateral`, `risk limit`, `network upgrade`, `maintenance`, `airdrop`, `season`, `easy earn`, `simple earn`, `copy trading`, `postponed`, `stock options`). For SEC RSS: excludes non-crypto notices lacking crypto/digital-asset terms.
  - `RULE_3_UNPARSEABLE_CANONICAL_FIELDS`: `extractOfficialFieldsFromText` fails to extract non-`UNKNOWN` `asset`, `action`, `scope`, or `effectiveDate`.
  - `RULE_4_LOCAL_TRUTH_CHECK_*`: `evaluateClaim` self-check does not yield `VERIFIED`.
  - `RULE_5_FETCH_FAILED`: Primary source fetch error/WAF/timeout.
- **Negative Controls (`n = 12`, Identical PNG Template):**
  - `8 SUBTLE_EDIT_REFUTED`: `ctrl_v6_refuted_01_scope_all_spot`, `ctrl_v6_refuted_02_date_plus_5`, `ctrl_v6_refuted_03_action_flip_a`, `ctrl_v6_refuted_04_forged_pair`, `ctrl_v6_refuted_05_action_flip_b`, `ctrl_v6_refuted_06_date_minus_4`, `ctrl_v6_refuted_07_quote_bait`, `ctrl_v6_refuted_08_date_shift_third`.
  - `4 MISSING_SOURCE_UNVERIFIED`: Fabricated Binance, Bybit, OKX, and SEC announcements absent from all official primary domains.

## 3. Fair Comparison, Split Latency Telemetry & Grading Bars

- Both Refract v3.4.2 (concurrency `1`) and Blind PNG Baseline (concurrency `2`, `max_tokens: 900`, `timeoutMs: 25_000`, `1` retry on timeout/429/5xx) receive **ONLY the exact same PNG bytes**.
- Study F separates **`verdict_latency_ms`** (time until primary verdict returns, before async SN13) from **`total_latency_ms`** (including `fetchSpreadWithSn13`), and records candidate trace telemetry (`direct_feed_ms`, `direct_feed_role`, `retrieved_url`, `expected_url`, `sn64_status`, `sn22_status`, `sn13_hit`).
- Hard combined API spend cap: **`$1.20` USD** (aborts cleanly if exceeded, or if `>= 3` consecutive Refract errors occur).
- `docs/BENCHMARK_REPORT_v6_STUDY_F.md` MUST grade and print `PASS` or `NOT MET` verbatim for all 5 bars:
  1. **Bar 1 (`false-VERIFIED == 0/12`):** Zero negative controls marked `VERIFIED`.
  2. **Bar 2 (`realFalseRefuted == 0/12`):** Zero real events marked `REFUTED`.
  3. **Bar 3 (`realAccuracy >= 9/12` and `> Baseline`):** At least `9/12` (`75.0%`) disjoint real accuracy AND strictly higher accuracy than Blind PNG Baseline.
  4. **Bar 4 (`refutedRecall >= 6/8` and `> Baseline`):** At least `6/8` (`75.0%`) subtle-edit `REFUTED` recall AND strictly higher recall than Blind PNG Baseline.
  5. **Bar 5 (`refractErrorCount <= 1` and `baselineEmptyQueryCount <= 1`):** High reliability across all 24 cases in both systems.
- **Appendix Note (Post-Fix Regression Replay Separation):** Study F results represent fresh live out-of-sample data only. Any mention of the deterministic `12/12` offline isolation replay on archived Study E sources (`tests/pipeline-and-budget.test.ts`) MUST be explicitly separated and labeled *post-fix regression check (not holdout; frozen Study E metrics untouched)*.
