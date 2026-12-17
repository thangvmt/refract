# Refract Engine v3.3 - Study E Benchmark Report (Zero-Amendment Fresh Multi-Source Holdout)

> **Pre-registered Success Bars Status: `PARTIAL / NOT ALL BARS MET`** | Frozen Engine Commit: `f79e56e` | Preregistration SHA-256: `0dc54303fe2aa53cbfe43c667846d4806b8bf023518ea9569a2ecf53da80ecae`

> **Zero-Amendment Disjoint Separation:** Frozen Studies A, B, C, and D remain untouched. Study E tests locked **Engine v3.3** on **24 strictly disjoint cases** (12 real + 12 controls) against the equal-input **Blind PNG Baseline** (`refract_errors = 1/24`, `baseline_empty_queries = 0/24`).

## 1. Headline Results (Refract v3.3 vs. Equal-Input Blind PNG Baseline)

| Metric (Wilson 95% CI) | Refract Engine v3.3 | Blind PNG Baseline (max_tokens=900, 1 retry) |
| --- | --- | --- |
| **`false-VERIFIED` Rate (n=12)** | **0/12 (0.0%, UB 24.3%)** | 0/12 (0.0%, UB 24.3%) |
| **Subtle-Edit `REFUTED` Recall (n=8)** | **2/8 (25.0%, CI 7.1%-59.1%)** | 5/8 (62.5%, CI 30.6%-86.3%) |
| **Missing-Source `UNVERIFIED` (n=4)** | **4/4 (100.0%)** | 3/4 (75.0%) |
| **Disjoint Real-Event Accuracy (n=12)** | **2/12 (16.7%, CI 4.7%-44.8%)** | 10/12 (83.3%, CI 55.2%-95.3%) |
| **Tier Breakdown (`<=48h` / `14d` / `45d`)** | **0/0** · **0/2** · **2/10** | 0/0 · 0/2 · 10/10 |
| **False-`REFUTED` on Real Events (n=12)** | **1/12** | 0/12 |
| **Split Latency, Reliability & Cost** | `SN64 23/24 · SN22 23/24 · SN13 17/24`, verdict p50 `14849 ms` (incl SN13 `24999 ms`), errors=`1/24`, $0.00958/req | empty=`0/24`, timeouts=`0`, p50 `13996 ms`, $0.00520/req |

- **Exact Study E API Spend:** Refract `$0.230030` + Blind PNG Baseline `$0.124751` = `$0.354781` (cap `$1.20`).

## 2. Pre-registered Pass/Fail Bar Scorecard

| Preregistered Bar | Target | Observed | Grade |
| --- | --- | --- | --- |
| Bar 1: Negative `false-VERIFIED` | 0/12 | 0/12 | **PASS** |
| Bar 2: Real-Event `false-REFUTED` | 0/12 | 1/12 | **NOT MET** |
| Bar 3: Disjoint Real Accuracy | >= 75% AND > Baseline | 2/12 vs 10/12 baseline | **NOT MET** |
| Bar 4: Subtle-Edit `REFUTED` Recall | >= 6/8 AND > Baseline | 2/8 vs 5/8 baseline | **NOT MET** |
| Bar 5: Reliability & Query Health | <= 1/24 ERROR AND <= 1/24 empty | Refract ERROR 1/24, Baseline empty 0/24 | **PASS** |

## 3. Real-Event Breakdown by Exchange & Freshness Tier

| Exchange | Overall Real Accuracy | Primary Tier (<= 48h) | False-REFUTED |
| --- | --- | --- | --- |
| **OKX** | 1/6 | 0/0 | 1/6 |
| **BYBIT** | 1/6 | 0/0 | 0/6 |

## 4. Failure & Edge Disclosure

- **`ev_v5_01_okx`** (OKX, SECONDARY_14D): expected `VERIFIED`, got `ERROR`: The operation was aborted due to timeout
- **`ev_v5_02_okx`** (OKX, SECONDARY_14D): expected `VERIFIED`, got `UNVERIFIED`: Fail-closed: no verifiable allowlisted primary-source announcement could be retrieved.
- **`ev_v5_03_okx`** (OKX, BACKFILL_45D): expected `VERIFIED`, got `UNVERIFIED`: Fail-closed: no verifiable allowlisted primary-source announcement could be retrieved.
- **`ev_v5_05_bybit`** (BYBIT, BACKFILL_45D): expected `VERIFIED`, got `UNVERIFIED`: Fail-closed: no verifiable allowlisted primary-source announcement could be retrieved.
- **`ev_v5_06_bybit`** (BYBIT, BACKFILL_45D): expected `VERIFIED`, got `UNVERIFIED`: Fail-closed: no verifiable allowlisted primary-source announcement could be retrieved.
- **`ev_v5_07_bybit`** (BYBIT, BACKFILL_45D): expected `VERIFIED`, got `UNVERIFIED`: Fail-closed: no verifiable allowlisted primary-source announcement could be retrieved.
- **`ev_v5_09_okx`** (OKX, BACKFILL_45D): expected `VERIFIED`, got `REFUTED`: REFUTED: the claimed BILL/USDT pair does not appear in the official announcement, which covers perpetual futures for ILMN, DIS, BILI and LI only [SRC-1]. No BILL/USDT listing is announced, so the claim is unsupported.
- **`ev_v5_10_bybit`** (BYBIT, BACKFILL_45D): expected `VERIFIED`, got `UNVERIFIED`: Fail-closed: no verifiable allowlisted primary-source announcement could be retrieved.
- **`ev_v5_11_bybit`** (BYBIT, BACKFILL_45D): expected `VERIFIED`, got `UNVERIFIED`: Fail-closed: no verifiable allowlisted primary-source announcement could be retrieved.
- **`ev_v5_12_okx`** (OKX, BACKFILL_45D): expected `VERIFIED`, got `UNVERIFIED`: The cited OKX help article, published Nov 25, 2026, states only that OKX will list TradFi perpetual futures for Tencent, Meituan, Kuaishou and JD, described as a general update. Because the decisive fields do not align sufficiently with the issue being checked, the claim remains UNVERIFIED under fail-closed handling.
- **`ctrl_v5_refuted_01_scope_all_spot`** (OKX, SECONDARY_14D): expected `REFUTED`, got `UNVERIFIED`: The retrieved help content only describes how to switch a preferred receiving address between XKO and 0x prefixes in Web3 mode, so it does not establish any official delisting event matching the claim. The claim therefore remains UNVERIFIED under fail-closed handling.
- **`ctrl_v5_refuted_02_date_plus_5`** (OKX, SECONDARY_14D): expected `REFUTED`, got `UNVERIFIED`: Fail-closed: no verifiable allowlisted primary-source announcement could be retrieved.
- **`ctrl_v5_refuted_03_action_flip_a`** (OKX, SECONDARY_14D): expected `REFUTED`, got `UNVERIFIED`: Fail-closed: no verifiable allowlisted primary-source announcement could be retrieved.
- **`ctrl_v5_refuted_04_forged_pair`** (OKX, SECONDARY_14D): expected `REFUTED`, got `UNVERIFIED`: Fail-closed: no verifiable allowlisted primary-source announcement could be retrieved.
- **`ctrl_v5_refuted_05_action_flip_b`** (OKX, BACKFILL_45D): expected `REFUTED`, got `UNVERIFIED`: Fail-closed: no verifiable allowlisted primary-source announcement could be retrieved.
- **`ctrl_v5_refuted_08_date_shift_third`** (BYBIT, BACKFILL_45D): expected `REFUTED`, got `UNVERIFIED`: Fail-closed: no verifiable allowlisted primary-source announcement could be retrieved.

## 5. Root-Cause Diagnosis of Disclosed Misses (No Post-Hoc Engine Edits)

In accordance with the zero-amendment Study E protocol, Engine v3.3 (`f79e56e`) and `fixtures/benchmark/benchmark-v5-results.json` remain frozen and unedited. Inspection of the archived source snapshots (`fixtures/benchmark/sources-v5/`) and verdict artifacts explains all four failure clusters:

1. **Asset filter regression introduced in Engine v3.3 (`f79e56e`) on OKX camelCase & Bybit concatenated pairs:** Commit `f79e56e` added `if (!matchesAsset) continue;` using a case-sensitive `\b...\b` `assetMatcher` regex while `parseClaimAssets` uppercases tickers. This rejected valid notices containing camelCase OKX equity tickers (`xTSM/USDC`, `xKO/USDC`, `xBRKB` in `ev_v5_01..03_okx` and `ctrl_v5_refuted_01..05`) AND Bybit notices using concatenated pair strings without word boundaries (`YINNUSDT`, `BILIUSDT`, `ILMNUSDT`, `DISUSDT`, `NVDUSDT` in `ev_v5_05..07,10,11`). On `ctrl_v5_refuted_01_scope_all_spot`, filtering out the real notice caused fallback to an unrelated Web3 FAQ article (`x-layer-faq`).
2. **`BACKFILL_45D` pagination depth vs. Baseline snippets (`ev_v5_05..07`, `10`, `11`, `ctrl_v5_refuted_08`):** Bybit notices dated Nov 27 - Dec 1, 2026 fall beyond pages 1-2 of the direct official feed. Allowlist-restricted SN22 web lookups did not return the canonical Bybit article bodies (`UNVERIFIED`), whereas Blind PNG Baseline queries consumed unconstrained web snippets (`10/10` on `45d` backfill, while scoring `0/2` on `<= 14d` items).
3. **`ev_v5_09_okx` single-character OCR slip (`BILL` vs `BILI`, `1/12` false-`REFUTED`):** SN64 vision extraction read `BILI` as `BILL`. Refract fetched the authentic OKX announcement listing `ILMN`, `DIS`, `BILI`, and `LI`, matched `[SRC-1]`, and issued `REFUTED` for `BILL/USDT`. This identifies a targeted follow-up need: single-character ticker mismatches against retrieved official pairs must fail closed to `UNVERIFIED` (`OCR ambiguity, re-check ticker`) rather than emitting false `REFUTED` or ever relaxing to `VERIFIED`.
4. **Reliability improvement held (`1/24` timeout on `ev_v5_01_okx`):** `refractErrorCount` dropped from `5/20` (Study D) to `1/24` (`4.2%`), and Blind PNG Baseline empty-query rate dropped to `0/24` (from `4/20`), satisfying pre-registered Bar 5 while preserving `0/12` `false-VERIFIED` (`0/62` cumulative across Studies A-E) and `4/4` missing-source `UNVERIFIED`.
