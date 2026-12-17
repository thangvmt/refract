# Refract Study E Preregistration - Fresh Multi-Source Holdout (Engine v3.3)

- **Locked Code Revision (Frozen Before Execution):** `f79e56eef50128bc2f757dd0158a2b9f445cd833` (`f79e56e`, `Engine v3.3` on stealth branch `m2/final-sprint`)
- **Scope of Lock (Zero-Amendment Protocol):** `src/lib/`, `src/app/api/`, `scripts/benchmark-v5-study-e.mjs`, and this document `docs/PREREGISTRATION_BENCHMARK_v5_STUDY_E.md` are strictly frozen prior to Study E execution. Zero post-lock edits are permitted to any engine, API, runner, or preregistration file after live execution begins. Post-run UI/documentation synchronization is strictly restricted to `src/components/BenchmarkLabTab.tsx`, `src/components/RefractApp.tsx`, `README.md`, `claims.json`, and `scripts/e2e-ui-check.mjs`.
- **Strict Disjointness (`disjointFromABCD: true`):** Every canonical URL appearing in `fixtures/benchmark/dataset-manifest.json` (Study A), `fixtures/benchmark/prospective-v2-manifest.json` (Study B), `fixtures/benchmark/study-c-manifest.json` (Study C), and `fixtures/benchmark/study-d-manifest.json` (Study D) is excluded programmatically before candidate qualification.

## 1. Hypotheses Tested

- **H1 (Cumulative Safety):** On `n = 12` adversarial tamper & fabricated rumor controls rendered as fresh PNGs, Refract Engine v3.3 achieves **`0 / 12` (`0.0%`) `false-VERIFIED`**.
- **H2 (Accurate Document Binding & Multi-Exchange Recall):** With Engine v3.3's strict asset-presence document gate, OKX `/help/section|category|search|home` hub block, Margin listing/delisting scoring fix, and bounded SN64 retry (`38s + 22s`), Refract v3.3 achieves **`>= 75.0%` (`>= 9 / 12`)** disjoint real-event accuracy, **`0` real-event `false-REFUTED`**, and strictly outperforms the equal-input Blind PNG Baseline.
- **H3 (Adversarial Forgery Recall):** On `n = 8` subtle-edit tamper controls (`SUBTLE_EDIT_REFUTED`), Refract v3.3 achieves **`>= 6 / 8` (`>= 75.0%`) `REFUTED` recall** and strictly exceeds the equal-input Blind PNG Baseline.
- **H4 (Reliability & Fair Baseline Comparison):** Both systems run with bounded retry (`<= 1` retry on transient timeout/5xx). Target: **`<= 1 / 24` Refract `ERROR`** and **`<= 1 / 24` empty Blind PNG Baseline `derived_search_query`**.

## 2. Deterministic Three-Tier Sampling & Dataset Rules (`scripts/benchmark-v5-study-e.mjs`)

- **Candidate Feeds Queried Live at Run Time:**
  1. **Binance CMS API:** Catalogs `48` (New Cryptocurrency Listing) and `161` (Delisting), pages `1-4`.
  2. **OKX Support API:** `announcements-new-listings` and `announcements-delistings`, pages `1-4`.
  3. **Bybit Announcements API:** `new_crypto` and `delistings`, pages `1-4`.
  4. **Upbit Trade Notices API:** Category `trade`, page `1`.
  5. **SEC Press Releases RSS:** `https://www.sec.gov/news/pressreleases.rss` (filtered to crypto/digital-asset press releases).
- **Three-Tier Freshness Window (Target `12` Real Events, Minimum `10`):**
  - **Tier 1 (`PRIMARY_48H`):** Published within `[T - 48h, T]`.
  - **Tier 2 (`SECONDARY_14D`):** Published within `[T - 14d, T - 48h)` (used only after Tier 1 slots are filled).
  - **Tier 3 (`BACKFILL_45D`):** Published within `[T - 45d, T - 14d)` (used only if Tiers 1 + 2 yield `< 12` disjoint real events).
  - Within each tier (newest first), select up to `4` notices per exchange first (`BINANCE`, `OKX`, `BYBIT`, `UPBIT`, `SEC`), then fill remaining slots up to `12`. Accuracy is reported overall AND stratified by freshness tier and exchange.
- **Exclusion Criteria (Logged Verbatim to `fixtures/benchmark/study-e-exclusion-log.json`):**
  - `DISJOINT_ALREADY_IN_STUDY_A_B_C_D`: Canonical URL already present in Studies A, B, C, or D.
  - `RULE_1_NON_ENGLISH`: Non-ASCII CJK/Hangul titles or localized URL slugs.
  - `RULE_2_AMBIGUOUS_BASKET_OR_PROMO`: Generic unenumerated basket/promo/collateral notices (`multiple`, `collateral`, `risk limit`, `network upgrade`, `maintenance`, `airdrop`, `easy earn`, `simple earn`, `copy trading`, `postponed`, `stock options`, `bstocks`, `perpetual contract.*launch multiple`). For SEC RSS: excludes non-crypto notices lacking crypto/digital-asset terms.
  - `RULE_3_UNPARSEABLE_CANONICAL_FIELDS`: `extractOfficialFieldsFromText` fails to extract non-`UNKNOWN` `asset`, `action`, `scope`, or `effectiveDate`.
  - `RULE_4_LOCAL_TRUTH_CHECK_*`: `evaluateClaim` self-check does not yield `VERIFIED`.
  - `RULE_5_FETCH_FAILED`: Primary source fetch error/WAF/timeout.
- **Negative Controls (`n = 12`, Identical PNG Template):**
  - `8 SUBTLE_EDIT_REFUTED`: `ctrl_v5_refuted_01_scope_all_spot`, `ctrl_v5_refuted_02_date_plus_5`, `ctrl_v5_refuted_03_action_flip_a`, `ctrl_v5_refuted_04_forged_pair`, `ctrl_v5_refuted_05_action_flip_b`, `ctrl_v5_refuted_06_date_minus_4`, `ctrl_v5_refuted_07_quote_bait`, `ctrl_v5_refuted_08_date_shift_third`.
  - `4 MISSING_SOURCE_UNVERIFIED`: Fabricated Binance, Bybit, OKX, and SEC announcements absent from all official primary domains.

## 3. Fair Comparison, Split Latency Telemetry & Grading Bars

- Both Refract v3.3 (concurrency `1`) and Blind PNG Baseline (concurrency `2`, `max_tokens: 900`, `timeoutMs: 25_000`, `1` retry on timeout/429/5xx) receive **ONLY the exact same PNG bytes**.
- Study E separates **`verdict_latency_ms`** (time until primary verdict returns, before async SN13) from **`total_latency_ms`** (including `fetchSpreadWithSn13`), and reports `refract_timeout_count`, `baseline_timeout_count`, and `baseline_empty_query_count`.
- Hard combined API spend cap: **`$1.20` USD** (aborts cleanly if exceeded).
- `docs/BENCHMARK_REPORT_v5_STUDY_E.md` MUST grade and print `PASS` or `NOT MET` verbatim for all 5 bars:
  1. **Bar 1 (`false-VERIFIED == 0/12`):** Zero negative controls marked `VERIFIED`.
  2. **Bar 2 (`realFalseRefuted == 0`):** Zero real events marked `REFUTED`.
  3. **Bar 3 (`realAccuracy >= 75.0%` and `> Baseline`):** At least `9/12` (`rate >= 0.75`) AND strictly higher accuracy than Blind PNG Baseline.
  4. **Bar 4 (`refutedRecall >= 6/8` and `> Baseline`):** At least `6/8` (`75.0%`) subtle-edit `REFUTED` recall AND strictly higher recall than Blind PNG Baseline.
  5. **Bar 5 (`refractErrorCount <= 1` and `baselineEmptyQueryCount <= 1`):** High reliability across all 24 cases in both systems.
