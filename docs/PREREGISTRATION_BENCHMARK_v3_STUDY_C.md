# Refract Preregistered Benchmark v3: Study C (Disjoint Direct-Feed Holdout)

Locked Before Execution on `m2/final-sprint`: 2026-12-16
Stealth Freeze: `m2/final-sprint` engine files (`src/lib/rule-engine.ts`, `src/lib/official-feeds.ts`, `src/lib/pipeline.ts`, `src/lib/subnets/sn64-chutes.ts`) are locked prior to collecting or running Study C. Historical Study A (`docs/PREREGISTRATION_BENCHMARK_v1.md`, SHA-256 `03d1f6c08d2234cf7ffebf66fc003041b8545c288f47819ca8ce58a232e36f19`, and `docs/BENCHMARK_REPORT_v1.md`) and Study B (`docs/BENCHMARK_REPORT_v2_PROSPECTIVE.md`) remain completely untouched.

---

## 1. Objective & Hypothesis

In Study B (`docs/BENCHMARK_REPORT_v2_PROSPECTIVE.md`), Refract achieved `0/12` (`0.0%`) false-VERIFIED safety on fresh post-Dec-14 controls, but scored `3/7` (`42.9%`) on brand-new real exchange events because third-party search indexers (`SN22 Desearch`) lag `6-28h` behind new announcements on official domains (`www.binance.com`, `announcements.bybit.com`). Two real Bybit notices were also falsely rejected (`REFUTED`) due to `PNUTPERP` contract suffix parsing and an unrelated risk-limit notice matching by asset/date.

Study C tests **Engine v3** (parallel Direct Official Feeds + `SN22 Desearch` + `PERP` suffix normalization + unrelated-notice fail-closed guard) on an **independent, strictly disjoint fresh corpus** with an **apples-to-apples PNG baseline**.

---

## 2. Hard Disjointness & Inclusion Rules

1. **Disjointness Invariant:** Every real event in `fixtures/benchmark/study-c-manifest.json` MUST satisfy:
   - `official_url` does NOT appear in Study A (`fixtures/benchmark/manifest.json`) OR Study B (`fixtures/benchmark/prospective-v2-manifest.json`).
   - Published timestamp `>= 2026-12-14T00:00:00Z`.
2. **Primary-Source Feed Pool:** Collected directly from:
   - Binance CMS Catalog API (`catalogId=48` New Crypto Listings & `catalogId=161` Delistings)
   - Bybit Announcements API (`type=new_crypto` & `type=delistings`)
   - SEC Press Releases RSS (`https://www.sec.gov/news/pressreleases.rss`)
   - Upbit Trade Notices API (`category=trade`)
3. **Eligibility Filter & Logged Exclusions:** Any candidate notice lacking a deterministic canonical parse (`UNKNOWN` action/date/asset or non-English unparsed notice) is omitted BEFORE evaluation and recorded verbatim with reason in `fixtures/benchmark/study-c-exclusion-log.json`.
4. **Target Sample (`N = 20`):**
   - `8` disjoint fresh real events (`VERIFIED` ground truth across multiple primary sources).
   - `8` subtle-edit adversarial variants generated from real notices (`REFUTED` ground truth: scope inflation, date shift, pair/asset swap, action inversion, quote-currency bait).
   - `4` synthetic missing-source rumors (`UNVERIFIED` fail-closed ground truth on uncorroborated fake claims).

---

## 3. Fair Apples-to-Apples PNG Baseline Comparison

Both systems receive **ONLY the exact same rendered PNG screenshot** (`fixtures/benchmark/screenshots-v3/*.png`) with zero pre-extracted `canonical_fields`:

- **Refract Engine v3 (`LIVE` mode, `deferSpread: true`, separate `SN13` spread timing check):**
  - `SN64 Chutes` (`Qwen4-35B-A3B-TEE`) extracts structured claim fields from the PNG.
  - Parallel `Direct Official Feed` (`$0`) + `SN22 Desearch` (`OFFICIAL_PRIMARY_ALLOWLIST` strict) retrieve allowlisted primary URLs.
  - Deterministic `allowlist.ts` + `rule-engine.ts` evaluates field alignment fail-closed.
  - `SN64 Chutes` generates citation-bound English verdict prose (`[SRC-1]`), with `Finney RPC` timestamp anchor and `SN13 Data Universe` social context tracked.
- **Single-LLM + Search Baseline (Equal PNG Blind Input):**
  - Uses `SN64 Chutes` vision first on the exact same PNG to derive a concise search query (zero access to `canonical_fields`), searches via `SN22 Desearch` web snippets (`top 5`), and asks `SN64 Chutes` in a single LLM call to judge `VERIFIED` / `REFUTED` / `UNVERIFIED` directly from the PNG + web snippets.

---

## 4. Preregistered Acceptance Targets & Spend Guard

- Hard total live API cap: **`$1.00 USD`** across all 20 cases x 2 systems (aborts immediately if cumulative spend exceeds `$1.00`).
- Target success bar:
  - False-VERIFIED rate on negative ground-truth (`8 REFUTED + 4 UNVERIFIED = 12`): **`0 / 12` (`0.0%`)**.
  - Disjoint real-event recall (`8` fresh real events): **`>= 6 / 8` (`>= 75.0%`)**.
  - False-REFUTED rate on real events (`8` fresh real events): **`0 / 8` (`0.0%`)**.
  - Zero cherry-picking: EVERY case (pass, miss, abstention, latency, USD spend) is written verbatim to `fixtures/benchmark/benchmark-v3-results.json` and `docs/BENCHMARK_REPORT_v3_STUDY_C.md`.
