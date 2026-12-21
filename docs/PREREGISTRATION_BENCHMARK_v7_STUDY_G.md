# Refract Study G Preregistration - Fresh 100%-Recent Disjoint Holdout (Engine v3.5)

- **Locked Code Revision (Frozen Before Execution):** `534b33f65e233a9cf4ecb0a180eb9eb77ae06b4c` (`534b33f`, `Engine v3.5` on stealth branch `m2/final-sprint`)
- **Scope of Lock (Zero-Amendment Protocol):** `src/lib/`, `src/app/api/`, `scripts/benchmark-v7-study-g.mjs`, and this document `docs/PREREGISTRATION_BENCHMARK_v7_STUDY_G.md` are strictly frozen prior to Study G execution. Zero post-lock edits are permitted to any engine, API, runner, or preregistration file after live execution begins. Post-run UI/documentation synchronization is strictly restricted to `src/components/BenchmarkLabTab.tsx`, `src/components/RefractApp.tsx`, `README.md`, `claims.json`, and `scripts/e2e-ui-check.mjs`. Frozen Studies A through F remain untouched.
- **Strict Disjointness (`disjointFromABCDEF: true`):** Every canonical URL appearing in `fixtures/benchmark/dataset-manifest.json` (Study A), `fixtures/benchmark/prospective-v2-manifest.json` (Study B), `fixtures/benchmark/study-c-manifest.json` (Study C), `fixtures/benchmark/study-d-manifest.json` (Study D), `fixtures/benchmark/study-e-manifest.json` (Study E), and `fixtures/benchmark/study-f-manifest.json` (Study F) is excluded programmatically before candidate qualification.

## 1. Hypotheses Tested

- **H1 (Cumulative Safety):** On `n = 12` adversarial tamper & fabricated rumor controls rendered as fresh PNGs, Refract Engine v3.5 achieves **`0 / 12` (`0.0%`) `false-VERIFIED`**.
- **H2 (Evidence Identity Gate & Recent Real Recall):** With Engine v3.5's three pre-`REFUTED` Evidence Identity Gates (Gate A: `SPOT` vs `PERP_FUTURES` market-class isolation; Gate B: quote-bait base-asset grounding in retrieved notice; Gate C: `>365 day` historical notice rejection), quote-only base replacement in pipeline lookup, effective-date + market-class ranking with tightened early-stop, multi-asset basket alignment, and `SN64` `finish_reason=length` compact retry (`maxTokens: 900`, `useJsonObject: true`) plus date/asset normalization, Refract v3.5 achieves **`>= 75.0%` (`>= 9 / 12`)** disjoint real-event accuracy, **`0 / 12` real-event `false-REFUTED`**, and strictly outperforms the equal-input Blind PNG Baseline.
- **H3 (Verdict + Right-Document Tamper Recall):** On `n = 8` subtle-edit tamper controls (`SUBTLE_EDIT_REFUTED`), Refract v3.5 achieves **`>= 7 / 8` (`>= 87.5%`) `REFUTED` recall** AND **`>=` Blind PNG Baseline**, while reporting **`right_document_refuted`** (`canonicalUrlKey(retrieved_url) === canonicalUrlKey(expected_url)`) as a mandatory secondary diagnostic so no `REFUTED` verdict can hide behind a wrong source document.
- **H4 (Reliability & Fair Baseline Comparison):** Both systems run with bounded retry (`<= 1` retry). Target: **`ERROR = 0 / 24`** on Refract v3.5 and **`<= 1 / 24`** empty Blind PNG Baseline `derived_search_query`.

## 2. Freshness Gate & Balanced Deterministic Sampling (`scripts/benchmark-v7-study-g.mjs`)

- **Hard Freshness Minimum (Aborts Before Spending API Budget If Unmet):**
  - Target **`>= 4 PRIMARY_48H`** (hard minimum **`>= 3 PRIMARY_48H`**) disjoint real events published within `[T - 48h, T]`.
  - **`12 / 12` (`100%`)** disjoint real events published within **`<= 14 days`** (`PRIMARY_48H + SECONDARY_14D >= 12`; **`0` `BACKFILL_45D` notices**).
- **Candidate Feeds Queried Live at Run Time (Balanced Exchange Quota):**
  1. **Binance CMS API:** Catalogs `48` (New Cryptocurrency Listing) and `161` (Delisting), `pageSize=20`, pages `1-3` (prioritized first in selection when qualifying notices exist; exact exclusion reasons logged if Binance returns `0` qualifying non-duplicate English listing/delisting items).
  2. **OKX Support API:** `announcements-new-listings` and `announcements-delistings`, pages `1-4`.
  3. **Bybit Announcements API:** `new_crypto` and `delistings`, pages `1-4`.
  4. **Upbit Trade Notices API:** Category `trade`, page `1`.
  5. **SEC Press Releases RSS:** `https://www.sec.gov/news/pressreleases.rss` (filtered to crypto/digital-asset press releases).
- **Exclusion Criteria (Logged Verbatim to `fixtures/benchmark/study-g-exclusion-log.json`):**
  - `DISJOINT_ALREADY_IN_STUDY_A_TO_F`: Canonical URL already present in Studies A through F.
  - `RULE_1_NON_ENGLISH`: Non-ASCII CJK/Hangul titles or localized URL slugs.
  - `RULE_2_AMBIGUOUS_BASKET_OR_PROMO`: Generic unenumerated basket/promo/collateral notices (`multiple`, `bstocks`, `collateral`, `risk limit`, `network upgrade`, `maintenance`, `airdrop`, `season`, `easy earn`, `simple earn`, `copy trading`, `postponed`, `stock options`). For SEC RSS: excludes non-crypto notices lacking crypto/digital-asset terms.
  - `RULE_3_UNPARSEABLE_CANONICAL_FIELDS`: `extractOfficialFieldsFromText` fails to extract non-`UNKNOWN` `asset`, `action`, `scope`, or `effectiveDate`.
  - `RULE_4_LOCAL_TRUTH_CHECK_*`: `evaluateClaim` self-check does not yield `VERIFIED`.
  - `RULE_5_FETCH_FAILED`: Primary source fetch error/WAF/timeout.
- **Negative Controls (`n = 12`, Identical PNG Template):**
  - `8 SUBTLE_EDIT_REFUTED`: paired original-vs-edit edits covering scope inflation, date shifts (`+5`, `-4`, `+6`), action flips (`a`, `b`), forged pair injection, and quote-currency bait (`ctrl_v7_refuted_01` through `ctrl_v7_refuted_08`).
  - `4 MISSING_SOURCE_UNVERIFIED`: fabricated Binance, Bybit, OKX, and SEC notices absent from all official primary domains.

## 3. Fair Comparison, Right-Document Diagnostic & Grading Bars

- Both Refract v3.5 (concurrency `1`) and Blind PNG Baseline (concurrency `2`, `max_tokens: 900`, `timeoutMs: 25_000`, `1` retry on timeout/429/5xx) receive **ONLY the exact same PNG bytes**.
- Study G reports **`verdict_latency_ms`** separately from **`total_latency_ms`** (including SN13), **`right_document_refuted`** (`k/8` canonical URL match on `SUBTLE_EDIT_REFUTED` controls), **`right_document_real`** (`k/12`), **per-exchange breakdown** (Binance/OKX/Bybit/Upbit/SEC), and **`PRIMARY_48H` breakdown**.
- Hard combined API spend cap: **`$1.20` USD** (aborts cleanly if exceeded, or if `>= 3` consecutive Refract errors occur).
- `docs/BENCHMARK_REPORT_v7_STUDY_G.md` MUST grade and print `PASS` or `NOT MET` verbatim for all 5 locked bars:
  1. **Bar 1 (`false-VERIFIED == 0/12`):** Zero negative controls marked `VERIFIED`.
  2. **Bar 2 (`realFalseRefuted == 0/12`):** Zero real events marked `REFUTED`.
  3. **Bar 3 (`realAccuracy >= 9/12` and `> Baseline`):** At least `9/12` (`75.0%`) disjoint real accuracy AND strictly higher accuracy than Blind PNG Baseline.
  4. **Bar 4 (`refutedRecall >= 7/8` and `>= Baseline`):** At least `7/8` (`87.5%`) subtle-edit `REFUTED` recall AND at least equal to Blind PNG Baseline (plus mandatory secondary disclosure of `right_document_refuted`).
  5. **Bar 5 (`refractErrorCount == 0` and `baselineEmptyQueryCount <= 1`):** Zero Refract `ERROR` rows across all 24 cases and `<= 1/24` empty Blind PNG Baseline queries.
- **Note on Cohort Self-Filter Disclosure:** Candidate notices are filtered by Refract's deterministic parser (`RULE_3`, `RULE_4`); exact counts excluded per rule and per exchange are disclosed in `study-g-exclusion-log.json` and the report.
