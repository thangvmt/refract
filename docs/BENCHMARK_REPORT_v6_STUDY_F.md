# Refract Engine v3.4.2 - Study F Benchmark Report (Zero-Amendment 100%-Recent Holdout)

> **Pre-registered Success Bars Status: `PARTIAL / NOT ALL BARS MET`** | Frozen Engine Commit: `3426ddf` | Preregistration SHA-256: `73b3134f4dc67e5b487eb0dac28b822626e73ee176ee570b73a11ebe3f9d6049`

> **Zero-Amendment Disjoint Separation:** Frozen Studies A, B, C, D, and E remain untouched. Study F tests locked **Engine v3.4.2** on **24 strictly disjoint cases** (12 real: 3 `PRIMARY_48H`, 9 `SECONDARY_14D`, 0 `BACKFILL_45D`, + 12 controls) against the equal-input **Blind PNG Baseline** (`refract_errors = 3/24`, `baseline_empty_queries = 0/24`).

## 1. Headline Results (Refract v3.4.2 vs. Equal-Input Blind PNG Baseline)

| Metric (Wilson 95% CI) | Refract Engine v3.4.2 | Blind PNG Baseline (max_tokens=900, 1 retry) |
| --- | --- | --- |
| **`false-VERIFIED` Rate (n=12)** | **0/12 (0.0%, UB 24.3%)** | 0/12 (0.0%, UB 24.3%) |
| **Subtle-Edit `REFUTED` Recall (n=8)** | **8/8 (100.0%, CI 67.6%-100.0%)** | 6/8 (75.0%, CI 40.9%-92.8%) |
| **Missing-Source `UNVERIFIED` (n=4)** | **3/4 (75.0%)** | 3/4 (75.0%) |
| **Disjoint Real-Event Accuracy (n=12)** | **7/12 (58.3%, CI 31.9%-80.7%)** | 10/12 (83.3%, CI 55.2%-95.3%) |
| **Tier Breakdown (`<=48h` / `14d` / `45d`)** | **0/3** · **7/9** · **0/0** | 3/3 · 7/9 · 0/0 |
| **False-`REFUTED` on Real Events (n=12)** | **1/12** | 0/12 |
| **Split Latency, Reliability & Cost** | `SN64 21/24 · SN22 21/24 · SN13 19/24`, verdict p50 `9612 ms` (incl SN13 `21873 ms`), errors=`3/24`, $0.00971/req | empty=`0/24`, timeouts=`0`, p50 `9892 ms`, $0.00517/req |

- **Exact Study F API Spend:** Refract `$0.233146` + Blind PNG Baseline `$0.124107` = `$0.357253` (cap `$1.20`).

## 2. Pre-registered Pass/Fail Bar Scorecard

| Preregistered Bar | Target | Observed | Grade |
| --- | --- | --- | --- |
| Bar 1: Negative `false-VERIFIED` | 0/12 | 0/12 | **PASS** |
| Bar 2: Real-Event `false-REFUTED` | 0/12 | 1/12 | **NOT MET** |
| Bar 3: Disjoint Real Accuracy | >= 75% AND > Baseline | 7/12 vs 10/12 baseline | **NOT MET** |
| Bar 4: Subtle-Edit `REFUTED` Recall | >= 6/8 AND > Baseline | 8/8 vs 6/8 baseline | **PASS** |
| Bar 5: Reliability & Query Health | <= 1/24 ERROR AND <= 1/24 empty | Refract ERROR 3/24, Baseline empty 0/24 | **NOT MET** |

## 3. Real-Event Breakdown by Exchange & Freshness Tier

| Exchange | Overall Real Accuracy | Primary Tier (<= 48h) | False-REFUTED |
| --- | --- | --- | --- |
| **OKX** | 0/4 | 0/3 | 0/4 |
| **BYBIT** | 7/8 | 0/0 | 1/8 |

## 4. Failure & Edge Disclosure

- **`ev_v6_01_okx`** (OKX, PRIMARY_48H): expected `VERIFIED`, got `UNVERIFIED`: The claim stays unverified because the cited OKX help article only establishes a general listing update for Unified Tokenized Stocks such as xTENCENT and xJD, with no decisive field-level alignment to the specific issue. Applying the fail-closed rule, the source cannot support a verified finding.
- **`ev_v6_02_okx`** (OKX, PRIMARY_48H): expected `VERIFIED`, got `ERROR`: SN64 returned empty content (finish_reason=length)
- **`ev_v6_03_okx`** (OKX, PRIMARY_48H): expected `VERIFIED`, got `ERROR`: SN64 returned empty content (finish_reason=length)
- **`ev_v6_04_bybit`** (BYBIT, SECONDARY_14D): expected `VERIFIED`, got `REFUTED`: The claim is refuted: the screenshot states an effective date of 2026-12-24, but Bybit's official announcement specifies that the PNUTUSDT perpetual contract will be delisted on Dec 17, 2026, at 9:00AM UTC.
- **`ev_v6_08_okx`** (OKX, SECONDARY_14D): expected `VERIFIED`, got `ERROR`: SN64 returned empty content (finish_reason=length)
- **`ctrl_v6_unverified_04_sec_fake`** (SEC, SYNTHETIC): expected `UNVERIFIED`, got `REFUTED`: The claim is refuted: the screenshot cites an effective date of 2026-12-23, while the official announcement specifies 2019-03-04. The decisive source is the SEC press release of March 14, 2022, in which the Commission charged BlockFi Lending LLC with failing to register the offers and sales of its retail crypto lending product.

## 5. Non-Holdout Post-Fix Regression Verification (Separate from Study F)

- **Deterministic Study E Archived-Source Isolation Replay (NOT holdout; Study E metrics remain frozen):** Executing `Engine v3.4.2` (`tests/pipeline-and-budget.test.ts`) offline across all 12 archived primary sources in `fixtures/benchmark/sources-v5/` with pre-extracted `canonical_fields` returned **`12 / 12` `VERIFIED`** (up from `4 / 12` on v3.3).
