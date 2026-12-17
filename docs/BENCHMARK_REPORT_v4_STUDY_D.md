# Refract Engine v3.2 - Study D Benchmark Report (Zero-Amendment Fresh Holdout)

> **Pre-registered Success Bars Status: `PARTIAL / NOT ALL BARS MET`** | Frozen Engine Commit: `cfdc79f` | Preregistration SHA-256: `3ceb8ece41b0da52e03dfd9e3579d182d6152c5f87e58574dbacde6696a0e7ba`

> **Zero-Amendment Disjoint Separation:** Frozen Study A, Study B, and Study C remain untouched. Study D tests locked **Engine v3.2** on **20 strictly disjoint cases** (prioritizing `<= 48h` notices) against the fixed equal-input **Blind PNG Baseline** (`empty_query_count = 4/20`).

## 1. Headline Results (Refract v3.2 vs. Equal-Input Blind PNG Baseline)

| Metric (Wilson 95% CI) | Refract Engine v3.2 | Blind PNG Baseline (VLM Query max_tokens=900 + SN22 + VLM Judge) |
| --- | --- | --- |
| **`false-VERIFIED` Rate (n=12)** | **0/12 (0.0%, UB 24.3%)** | 0/12 (0.0%, UB 24.3%) |
| **Subtle-Edit `REFUTED` Recall (n=8)** | **5/8 (62.5%, CI 30.6%-86.3%)** | 5/8 (62.5%, CI 30.6%-86.3%) |
| **Missing-Source `UNVERIFIED` (n=4)** | **3/4 (75.0%)** | 4/4 (100.0%) |
| **Disjoint Real-Event Accuracy (n=8)** | **3/8 (37.5%, CI 13.7%-69.4%)** | 3/8 (37.5%, CI 13.7%-69.4%) |
| **Primary Tier (`<= 48h`) Real Accuracy (n=2)** | **1/2 (50.0%)** | 0/2 (0.0%) |
| **False-`REFUTED` on Real Events (n=8)** | **0/8** | 1/8 |
| **Blind PNG Empty-Query Rate & Spend** | `SN64 15/20 · SN22 15/20 · SN13 11/20`, p50 `28009 ms`, $0.00886/req | empty_query_count=`4/20`, p50 `17451 ms`, $0.00415/req |

- **Exact Study D API Spend:** Refract `$0.177267` + Blind PNG Baseline `$0.083019` = `$0.260286` (cap `$1.00`).

## 2. Pre-registered Pass/Fail Bar Scorecard

| Preregistered Bar | Target | Observed | Grade |
| --- | --- | --- | --- |
| Bar 1: Negative `false-VERIFIED` | 0/12 | 0/12 | **PASS** |
| Bar 2: Real-Event `false-REFUTED` | 0/8 | 0/8 | **PASS** |
| Bar 3: Disjoint Real Accuracy | >= 6/8 AND >= Baseline | 3/8 vs 3/8 baseline | **NOT MET** |
| Bar 4: Subtle-Edit `REFUTED` Recall | >= 6/8 AND > Baseline | 5/8 vs 5/8 baseline | **NOT MET** |
| Bar 5: Blind PNG Baseline Query Health | 0/20 empty | 4/20 empty | **NOT MET** |

## 3. Real-Event Breakdown by Exchange & Freshness Tier

| Exchange | Overall Real Accuracy | Primary Tier (<= 48h) | False-REFUTED |
| --- | --- | --- | --- |
| **BINANCE** | 1/3 | 1/2 | 0/3 |
| **OKX** | 2/5 | 0/0 | 0/5 |

## 4. Failure & Edge Disclosure

- **`ev_v4_02_binance`** (BINANCE, PRIMARY_48H): expected `VERIFIED`, got `ERROR`: The operation was aborted due to timeout
- **`ev_v4_03_okx`** (OKX, SECONDARY_14D): expected `VERIFIED`, got `ERROR`: The operation was aborted due to timeout
- **`ev_v4_06_binance`** (BINANCE, SECONDARY_14D): expected `VERIFIED`, got `ERROR`: The operation was aborted due to timeout
- **`ev_v4_07_okx`** (OKX, SECONDARY_14D): expected `VERIFIED`, got `UNVERIFIED`: The claim remains UNVERIFIED because the target asset SOXXX could not be confirmed in the retrieved primary notice, so the check fails closed. The source is an OKX announcement dated Dec 8, 2026 about listing ZKUSD, ZETAUSD, and MEMEUSD X-Perps, and it does not mention SOXXX.
- **`ev_v4_08_okx`** (OKX, SECONDARY_14D): expected `VERIFIED`, got `UNVERIFIED`: The retrieved OKX announcements page consists only of site navigation and headline links, and it contains no reference to the target asset, so the claim could not be confirmed against the primary notice. The verdict therefore remains UNVERIFIED under fail-closed handling.
- **`ctrl_v4_refuted_02_date_plus_5`** (BINANCE, PRIMARY_48H): expected `REFUTED`, got `UNVERIFIED`: The claim remains unverified because the retrieved Binance Futures notice does not list a PNOT perpetual contract among the assets being closed and settled. The announcement instead names USDⓈ-M PNUTUSDT and PNUTUSDC contracts settling on 2026-12-16 11:30 (UTC) and LYNUSDT and GUAUSDT contracts settling on 2026-12-17 09:00 (UTC), so the fail-closed standard is not met.
- **`ctrl_v4_refuted_03_action_flip_a`** (BINANCE, PRIMARY_48H): expected `REFUTED`, got `UNVERIFIED`: The verdict is UNVERIFIED because the target asset ADX could not be confirmed in the retrieved primary notice, so the claim fails closed. The cited Binance announcement only states that CELO/TRY and OPEN/BNB will be removed and cease trading at 2026-12-18 03:00 (UTC), noting that delisting a spot trading pair does not affect token availability on Binance Spot, and it makes no mention of ADX.
- **`ctrl_v4_refuted_05_action_flip_b`** (OKX, SECONDARY_14D): expected `REFUTED`, got `ERROR`: The operation was aborted due to timeout
- **`ctrl_v4_unverified_04_sec_fake`** (SEC, SYNTHETIC): expected `UNVERIFIED`, got `ERROR`: The operation was aborted due to timeout

## 5. Root-Cause Diagnosis of Disclosed Timeouts & Misses (No Post-Hoc Engine Edits)

- **SN64 Chutes Upstream 28s Timeouts (`5 / 20` runs):** Five requests (`ev_v4_02_binance`, `ev_v4_03_okx`, `ev_v4_06_binance`, `ctrl_v4_refuted_05_action_flip_b`, `ctrl_v4_unverified_04_sec_fake`) aborted cleanly at `28,000 ms` inside `SN64 Chutes` (`$0.00` recorded spend, `0` false-`VERIFIED`, `0` false-`REFUTED`). On completed non-timeout cases (`15 / 20`), Refract scored **`3 / 5` (`60.0%`)** disjoint real events vs. Blind PNG Baseline **`2 / 5` (`40.0%`)**, and **`5 / 7` (`71.4%`)** vs. **`5 / 7` (`71.4%`)** tie on subtle-edit `REFUTED` recall. On `<= 48h` `PRIMARY_48H`, PNUT (`ev_v4_01_binance`) completed via Direct Feed (`46 ms`, total benchmark latency `19.826 s` including SN13), while both baseline `<= 48h` calls hit timeout (`UNVERIFIED`).
- **Wrong Document Selection & 1-Char VLM OCR Typos (`4 / 15` Completed Cases):** `ev_v4_08_okx` selected `https://www.okx.com/help/section/announcements-latest-announcements` (a hub page matching `/help/`), `ctrl_v4_refuted_03_action_flip_a` selected an unrelated Binance Spot `CELO/TRY` notice (`e0102fa4...`) over Binance Margin `ADX` (`6c4e4c32...`) with zero OCR typo due to a blanket `margin` title score penalty, and SN64 Vision emitted 1-character typos on `ev_v4_07_okx` (`SOXXX` vs `SOXX`) and `ctrl_v4_refuted_02_date_plus_5` (`PNOT` vs `PNUT`). All failed closed `UNVERIFIED` without false promotion or false refutation.
- **Zero Post-Hoc Alteration Guarantee:** Neither `Engine v3.2` (`cfdc79f`) nor `docs/PREREGISTRATION_BENCHMARK_v4_STUDY_D.md` (`3ceb8ece41b0da52e03dfd9e3579d182d6152c5f87e58574dbacde6696a0e7ba`) nor `fixtures/benchmark/benchmark-v4-results.json` was modified after Study D execution.
