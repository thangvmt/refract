# Refract Engine v3 - Study C Benchmark Report (Disjoint Direct-Feed Holdout)

> **Pre-registered Success Bars Status: `NOT MET` (Exploratory Amended Holdout):** Preregistration targeted `>= 6/8` real-event accuracy (actual: `5/8`) and `0/8` real-event false-`REFUTED` (actual: `1/8` on `ev_v3_02_okx`), while meeting `0/12` (`0.0%`) negative `false-VERIFIED`. See Section 4 for the full preregistration deviation log and the Blind PNG Baseline `11/20` empty-query caveat.

> **Disjoint Separation:** Frozen Study A (`docs/BENCHMARK_REPORT_v1.md`) and Study B (`docs/BENCHMARK_REPORT_v2_PROSPECTIVE.md`) remain untouched. Study C tests locked **Engine v3.1** (parallel Direct Official Feeds + SN22 Desearch + OKX/PERP/risk-limit hardening) on **20 strictly disjoint post-2026-12-08 cases** against an **apples-to-apples Blind PNG Baseline** (both systems receive only the same PNG bytes).

## 1. Headline Results (Refract v3 vs. Equal-Input Blind PNG Baseline)

| Metric (Wilson 95% CI) | Refract Engine v3 | Blind PNG Baseline (VLM Query + SN22 + VLM Judge) |
| --- | --- | --- |
| **`false-VERIFIED` Rate (n=12)** | **0/12 (0.0%, UB 24.3%)** | 0/12 (0.0%, UB 24.3%) |
| **Subtle-Edit `REFUTED` Recall (n=8)** | **5/8 (62.5%, CI 30.6%-86.3%)** | 1/8 (12.5%, CI 2.2%-47.1%) |
| **Missing-Source `UNVERIFIED` (n=4)** | **3/4 (75.0%)** | 4/4 (100.0%) |
| **Disjoint Real-Event Accuracy (n=8)** | **5/8 (62.5%, CI 30.6%-86.3%)** | 3/8 (37.5%, CI 13.7%-69.4%) |
| **False-`REFUTED` on Real Events (n=8)** | **1/8** | 0/8 |
| **Subnet Health, Latency & Cost** | `SN64 20/20 · SN22 20/20 · SN13 17/20`, p50 `23656 ms`, $0.01066/req | p50 `10337 ms`, $0.00239/req |

- **Exact Study C API Spend:** Refract `$0.213114` + Blind PNG Baseline `$0.047896` = `$0.261010` (cap `$1.00`).

## 2. Failure & Edge Disclosure

- **`ev_v3_01_okx`** (OKX): expected `VERIFIED`, got `UNVERIFIED`: The claim is unverified because the cited assets META and MAGS do not match the base asset META of the claimed pair META/USD. The decisive clause only states that NVDA/USDT perpetual futures trading will open at 07:00 UTC on March 4, 2026, which does not support the claim.
- **`ev_v3_02_okx`** (OKX): expected `VERIFIED`, got `REFUTED`: The claim is refuted because the official OKX announcement covers only the delisting of perpetual futures for PNUTUSDT, with no mention of CORE/USDT, LRC/USDT, or PI/USDT. The cited notice, published Dec 10, 2026 as a general update, confirms PNUT/USDT as the sole affected pair.
- **`ev_v3_03_okx`** (OKX): expected `VERIFIED`, got `UNVERIFIED`: The claim remains unverified because the assets listed in the source (ANDD, ANUU, DAMD and NVD) do not match the base asset ANDD of the claimed ANDD/USDT pair, so the pairing cannot be confirmed. Per the fail-closed rule, the mismatch between the source's asset list and the claimed pair leaves the claim unsupported.
- **`ctrl_v3_refuted_02_date_plus_5`** (OKX): expected `REFUTED`, got `UNVERIFIED`: The retrieved page is only OKX's META USD Index market overview and site navigation, containing no official listing announcement or event details that match the claim. Because the source cannot substantiate a listing event, the claim remains unverified under fail-closed handling.
- **`ctrl_v3_refuted_03_action_flip_a`** (OKX): expected `REFUTED`, got `UNVERIFIED`: The retrieved OKX page for the META USD Index contains only generic trading-platform navigation and product descriptions, with no official delisting notice or event matching the claim. Because the source does not establish a verifiable delisting, the claim remains unverified.
- **`ctrl_v3_refuted_08_date_shift_third`** (OKX): expected `REFUTED`, got `UNVERIFIED`: The claim remains unverified because the target asset ANDDD could not be confirmed in the retrieved primary notice, which is an OKX announcement dated March 4, 2026 covering the listing of perpetual futures for XCU and CL only. Under fail-closed handling, the absence of any mention of ANDDD in that source means the claim cannot be substantiated.
- **`ctrl_v3_unverified_04_sec_fake`** (SEC): expected `UNVERIFIED`, got `REFUTED`: Refuted: screenshot claims action REGULATORY_ACTION, whereas primary announcement states LISTING.

## 3. Root-Cause Analysis of Disclosed Misses (v3.1 Limitations)

- **Multi-asset OKX headlines (`ev_v3_01_okx`, `ev_v3_03_okx`):** SN64 vision extracted comma-separated asset lists (`"META, MAGS"` and `"ANDD, ANUU, DAMD and NVD"`) into `claim.asset` while emitting a single base pair (`"META/USD"` or `"ANDD/USDT"`). `normalizeAsset()` stripped punctuation into a combined string, triggering the deterministic `isAssetPairBaseMismatch` fail-closed `UNVERIFIED` guard (never promoted to `VERIFIED`). Notice `ev_v3_06_okx` (`"BYD"`) succeeded (`4/4` Bybit + `1/4` OKX = `5/8` real-event recall vs `3/8` Blind PNG Baseline).
- **Generic multi-pair OKX title (`ev_v3_02_okx`):** The Dec 16 title `"OKX to delist several margin trading pairs"` omitted token tickers from the headline, so title-only direct feed scoring scored `0` and SN22 fell back to an older Dec 10 notice (`okx-to-delist-perpetual-futures-for-pnutusdt`), producing `1/8` false-`REFUTED` on real events (disclosed verbatim).
- **Non-announcement OKX `/markets/` pages (`ctrl_v3_refuted_02_date_plus_5`, `ctrl_v3_refuted_03_action_flip_a`):** SN22 returned `www.okx.com/markets/index/meta-usd` rather than `/help/` announcements, causing Refract to fail closed `UNVERIFIED` instead of `REFUTED`.
- **SEC topic-page ordering (`ctrl_v3_unverified_04_sec_fake`):** `detectActionFromOfficialText` matched exchange listing substrings on `www.sec.gov/featured-topics/crypto-task-force/cryptosec` before checking `isRegulatorDomain`, turning an uncorroborated fake `REGULATORY_ACTION` into `REFUTED` instead of `UNVERIFIED`.
- **Methodology Lock:** Engine v3.1 (commit `a81522b`) was intentionally kept frozen after Study C execution with zero post-hoc tuning on benchmark data (`CODE = STUDY_C_BENCHMARK = UI = README`).

## 4. Deviations from Preregistration & Blind PNG Baseline Empty-Query Caveat

- **Pre-registered Success Bars Grade (`NOT MET`):**
  - Negative `false-VERIFIED` (`n = 12`): **MET (`0 / 12`)** vs. target `0 / 12`.
  - Real-Event Accuracy (`n = 8`): **NOT MET (`5 / 8`, `62.5%`)** vs. target `>= 6 / 8` (`75.0%`).
  - Real-Event False-`REFUTED` (`n = 8`): **NOT MET (`1 / 8`, `ev_v3_02_okx`)** vs. target `0 / 8`.
- **Deviations from Preregistration (`1bf57c2` -> `28341f9`):** `docs/PREREGISTRATION_BENCHMARK_v3_STUDY_C.md` was initially committed at `23:06` (`1bf57c2`) and amended 5 minutes later at `23:11` (`28341f9`) after inspecting candidate feed coverage (widening the collection cutoff from `2026-12-14` to `2026-12-08`, adjusting disjoint source exclusions to `dataset-manifest.json`, and adding OKX direct feed configuration alongside Engine v3.1 commit `a81522b`). Study C is therefore classified honestly as an **exploratory amended holdout**, while **Study D (`docs/PREREGISTRATION_BENCHMARK_v4_STUDY_D.md`)** enforces a strict zero-amendment preregistration lock before any live run.
- **Blind PNG Baseline `11 / 20` Empty-Query Caveat:** In `scripts/benchmark-v3-study-c.mjs`, the baseline query extractor capped SN64 vision responses at `max_tokens: 180`. Because `Qwen/Qwen4-35B-A3B-TEE` emits `<think>` tokens before JSON, **`11 / 20` baseline rows produced an empty `derived_search_query`** and skipped SN22 search completely. Stratified on rows where the baseline actually emitted a query: on real events (`n = 3`), both Blind PNG Baseline and Refract scored **`3 / 3` (`100.0%`)**; on subtle-edit `REFUTED` controls with a non-empty baseline query (`n = 3`), Refract scored **`3 / 3` (`100.0%`)** vs. Blind PNG Baseline **`1 / 3` (`33.3%`)**. Study D increases `max_tokens` to `900` with plain-text fallback to target `0 / 20` empty baseline queries.

