# Refract Study D Preregistration - Fresh Direct-Feed Holdout (Engine v3.2)

- **Locked Code Revision (Frozen Before Execution):** `cfdc79f452955560aa4bf3a1aa1f37950d6db606` (`cfdc79f`, `Engine v3.2` on stealth branch `m2/final-sprint`)
- **Methodology Lock:** Zero-amendment protocol. This document and `scripts/benchmark-v4-study-d.mjs` MUST be committed before any Study D live feed collection or subnet execution. Neither `Engine v3.2` (`src/`) nor this preregistration document may be modified after Study D execution begins.
- **Strict Disjointness:** Every canonical notice URL in `fixtures/benchmark/dataset-manifest.json` (Study A), `fixtures/benchmark/prospective-v2-manifest.json` (Study B), and `fixtures/benchmark/study-c-manifest.json` (Study C) is excluded programmatically before candidate qualification.

## 1. Hypotheses Tested

- **H1 (Safety / Zero False-VERIFIED):** On `n = 12` adversarial & missing-source negative controls rendered as fresh PNGs, Refract Engine v3.2 achieves **`0 / 12` (`0.0%`) `false-VERIFIED`**.
- **H2 (Zero-Lag Direct-Feed Real-Event Accuracy):** On `n = 8` strictly disjoint real notices prioritized from the most recent `<= 48h` window (with `<= 14d` secondary backfill only if `< 8` qualify in `<= 48h`), Refract v3.2 (`Direct Official Feeds + SN22 + SN64`) achieves **`>= 6 / 8` (`>= 75.0%`)** accuracy, **`0 / 8` (`0.0%`) false-`REFUTED`**, and outperforms or matches the equal-input Blind PNG Baseline.
- **H3 (Adversarial Forgery Recall):** On `n = 8` subtle-edit tamper controls (date shifts, action inversions, scope inflation, forged additional pair, quote-currency bait), Refract v3.2 achieves **`>= 6 / 8` (`>= 75.0%`) `REFUTED` recall** and strictly exceeds the equal-input Blind PNG Baseline (`> Blind PNG Baseline`).
- **H4 (Baseline Measurement Integrity):** With the Study C Qwen3-VL thinking-truncation bug fixed (`max_tokens: 900` + deterministic fallback parser), the Blind PNG Baseline achieves **`0 / 20` empty `derived_search_query`** rows.

## 2. Deterministic Dataset Construction Rules (`scripts/benchmark-v4-study-d.mjs`)

- **Candidate Feeds Queried at Run Time:**
  1. **Binance CMS API:** Catalogs `48` (New Cryptocurrency Listing) and `161` (Delisting), pages `1-2`.
  2. **OKX Support API:** `announcements-new-listings` and `announcements-delistings`, pages `1-2`.
  3. **Bybit Announcements API:** `new_crypto` and `delistings`, pages `1-2`.
  4. **Upbit Trade Notices API:** Category `trade`, page `1`.
- **Two-Tier Freshness Window:**
  - **Primary Tier (`PRIMARY_48H`):** Notices with `publishedUtc` within `48 hours` before the Study D collection timestamp (`[T - 48h, T]`).
  - **Secondary Tier (`SECONDARY_14D`):** Notices with `publishedUtc` in `[T - 14d, T - 48h)`, used ONLY to fill remaining slots up to `8` if `< 8` disjoint notices qualify in `PRIMARY_48H`.
  - Both overall (`n = 8`) accuracy AND `PRIMARY_48H`-only accuracy MUST be reported separately.
- **Exclusion Criteria (Logged Verbatim to `fixtures/benchmark/study-d-exclusion-log.json`):**
  - `DISJOINT_ALREADY_IN_STUDY_A_B_C`: Canonical URL already exists in Study A, B, or C manifests.
  - `RULE_1_NON_ENGLISH`: Non-ASCII CJK/Hangul scripts or localized URL slugs (`/nova-listagem`, `/es-`, `/tr-`, `/pt-`).
  - `RULE_2_AMBIGUOUS_BASKET_OR_PROMO`: Generic unenumerated multi-contract headlines (`multiple`, `collateral`, `risk limit`, `network upgrade`, `maintenance`, `airdrop`, `easy earn`, `simple earn`, `copy trading`, `postponed`, `stock options`, `bstocks`).
  - `RULE_3_UNPARSEABLE_CANONICAL_FIELDS`: `extractOfficialFieldsFromText` fails to extract non-`UNKNOWN` `asset`, `action`, `scope`, or `effectiveDate`.
  - `RULE_4_LOCAL_TRUTH_CHECK_*`: `evaluateClaim` self-check on the unedited source does not return `VERIFIED`.
  - `RULE_5_FETCH_FAILED`: Primary source fetch error/WAF/timeout.
- **Exchange Balancing:** Among qualified `PRIMARY_48H` items (newest first), pick up to `3` per exchange first, then remaining `PRIMARY_48H` items up to `8`; if `< 8`, fill remaining slots from `SECONDARY_14D` prioritizing under-represented exchanges (`<= 3` per exchange) before newest fill.
- **Adversarial Controls (`n = 12`, Same Synthetic PNG Style as Real Events):**
  - `8 SUBTLE_EDIT_REFUTED`: `ctrl_v4_refuted_01_scope_all_spot`, `ctrl_v4_refuted_02_date_plus_5`, `ctrl_v4_refuted_03_action_flip_a`, `ctrl_v4_refuted_04_forged_pair`, `ctrl_v4_refuted_05_action_flip_b`, `ctrl_v4_refuted_06_date_minus_4`, `ctrl_v4_refuted_07_quote_bait`, `ctrl_v4_refuted_08_date_shift_third`.
  - `4 MISSING_SOURCE_UNVERIFIED`: Fabricated Binance, Bybit, OKX, and SEC notices absent from primary sources (`UNVERIFIED` expected).

## 3. Protocol Comparison & Pass/Fail Grading Table

- Both Refract v3.2 (`runVerificationPipeline({ mode: "LIVE", imageBase64, deferSpread: true })` + `fetchSpreadWithSn13`) and the Blind PNG Baseline (`SN64` query extraction with `max_tokens: 900` -> `SN22 Desearch` -> `SN64` judgment) receive **ONLY the exact same PNG image bytes** (zero `canonical_fields`, zero URL hints).
- Hard Study D API budget cap: **`$1.00` USD** across both systems combined (script aborts cleanly if exceeded).
- `docs/BENCHMARK_REPORT_v4_STUDY_D.md` MUST evaluate and print verbatim `PASS` or `NOT MET` for each of the 5 bars:
  1. **Bar 1 (`false-VERIFIED == 0/12`):** Zero negative controls marked `VERIFIED`.
  2. **Bar 2 (`realFalseRefuted == 0/8`):** Zero real events marked `REFUTED`.
  3. **Bar 3 (`realAccuracy >= 6/8` and `>= Blind PNG Baseline`):** Real-event accuracy meets target and is at least baseline.
  4. **Bar 4 (`refutedRecall >= 6/8` and `> Blind PNG Baseline`):** Subtle-edit `REFUTED` recall meets target and strictly beats baseline.
  5. **Bar 5 (`baselineEmptyQueryCount == 0/20`):** Baseline query extractor produces non-empty search queries for all 20 PNGs.
