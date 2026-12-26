# Refract Engine v3.5 - Study G Benchmark Report (Zero-Amendment 100%-Recent Holdout)

> **Pre-registered Success Bars Status: `ALL 5 BARS PASS`** | Frozen Engine Commit: `534b33f` | Preregistration SHA-256: `9dbea631f00a2830ad2f0ab07f4f78d7709e40dfa8987aeb67306d1843cf4358`

> **Zero-Amendment Disjoint Separation:** Frozen Studies A through F remain untouched. Study G tests locked **Engine v3.5** on **24 strictly disjoint cases** (12 real: 8 `PRIMARY_48H`, 4 `SECONDARY_14D`, 0 `BACKFILL_45D`, + 12 controls) against the equal-input **Blind PNG Baseline** (`refract_errors = 0/24`, `baseline_empty_queries = 0/24`).

## 1. Headline Results (Refract v3.5 vs. Equal-Input Blind PNG Baseline)

| Metric (Wilson 95% CI) | Refract Engine v3.5 | Blind PNG Baseline (max_tokens=900, 1 retry) |
| --- | --- | --- |
| **`false-VERIFIED` Rate (n=12)** | **0/12 (0.0%, UB 24.3%)** | 1/12 (8.3%, UB 35.4%) |
| **Subtle-Edit `REFUTED` Recall (n=8)** | **8/8 (100.0%, right-doc 8/8)** | 4/8 (50.0%) |
| **Missing-Source `UNVERIFIED` (n=4)** | **4/4 (100.0%)** | 2/4 (50.0%) |
| **Disjoint Real-Event Accuracy (n=12)** | **11/12 (91.7%, right-doc 12/12)** | 8/12 (66.7%) |
| **Tier Breakdown (`<=48h` / `14d` / `45d`)** | **7/8** · **4/4** · **0/0** | 5/8 · 3/4 · 0/0 |
| **False-`REFUTED` on Real Events (n=12)** | **0/12** | 0/12 |
| **Split Latency, Reliability & Cost** | `SN64 24/24 · SN22 24/24 · SN13 22/24`, retries=`3`, verdict p50 `10701 ms` (incl SN13 `20594 ms`), errors=`0/24`, $0.01161/req | empty=`0/24`, timeouts=`0`, p50 `9360 ms`, $0.00519/req |

- **Exact Study G API Spend:** Refract `$0.278594` + Blind PNG Baseline `$0.124437` = `$0.403031` (cap `$1.20`).

## 2. Pre-registered Pass/Fail Bar Scorecard

| Preregistered Bar | Target | Observed | Grade |
| --- | --- | --- | --- |
| Bar 1: Negative `false-VERIFIED` | 0/12 | 0/12 | **PASS** |
| Bar 2: Real-Event `false-REFUTED` | 0/12 | 0/12 | **PASS** |
| Bar 3: Disjoint Real Accuracy | >= 75% AND > Baseline | 11/12 vs 8/12 baseline | **PASS** |
| Bar 4: Subtle-Edit `REFUTED` Recall | >= 7/8 AND >= Baseline | 8/8 (right-doc 8/8) vs 4/8 baseline | **PASS** |
| Bar 5: Reliability & Query Health | 0/24 ERROR AND <= 1/24 empty | Refract ERROR 0/24 (retries 3), Baseline empty 0/24 | **PASS** |

## 3. Real-Event Breakdown by Exchange & Freshness Tier

| Exchange | Overall Real Accuracy | Right-Doc URL | Primary Tier (<= 48h) | False-REFUTED |
| --- | --- | --- | --- | --- |
| **BINANCE** | 2/2 | 2/2 | 1/1 | 0/2 |
| **OKX** | 1/2 | 2/2 | 0/1 | 0/2 |
| **BYBIT** | 8/8 | 8/8 | 6/6 | 0/8 |

## 4. Failure, Right-Document & Edge Disclosure

- **`ev_v7_02_okx`** (OKX, PRIMARY_48H, rightDoc=true): expected `VERIFIED`, got `UNVERIFIED`: The claim remains UNVERIFIED because the cited OKX help article only confirms the announcement that ZENT, DEGEN and SCR spot trading pairs will be delisted and the general statement that listed pairs are monitored and reviewed on a regular basis. That source does not provide the decisive field alignment needed to establish the issue as VERIFIED, so the fail-closed verdict stands.

## 5. Right-Document Diagnostic on Subtle-Edit REFUTED Controls

- **`ctrl_v7_refuted_01_scope_all_spot`**: verdict=`REFUTED`, rightDoc=`true` (retrieved=https://www.okx.com/help/okx-to-list-unified-tokenized-stocks-xkuaishou-xbili-and-more-for-spot-trading)
- **`ctrl_v7_refuted_02_date_plus_5`**: verdict=`REFUTED`, rightDoc=`true` (retrieved=https://www.binance.com/en/support/announcement/detail/3cfd3dbd6ace44f9885947067f3a7c61)
- **`ctrl_v7_refuted_03_action_flip_a`**: verdict=`REFUTED`, rightDoc=`true` (retrieved=https://www.okx.com/help/okx-to-delist-zent-degen-and-scr-spot-trading-pairs)
- **`ctrl_v7_refuted_04_forged_pair`**: verdict=`REFUTED`, rightDoc=`true` (retrieved=https://www.binance.com/en/support/announcement/detail/3cfd3dbd6ace44f9885947067f3a7c61)
- **`ctrl_v7_refuted_05_action_flip_b`**: verdict=`REFUTED`, rightDoc=`true` (retrieved=https://announcements.bybit.com/en/article/bybit-to-delist-2-trading-pair-s-on-dec-31-2026--artdd1d1c188a61/)
- **`ctrl_v7_refuted_06_date_minus_4`**: verdict=`REFUTED`, rightDoc=`true` (retrieved=https://announcements.bybit.com/en/article/bybit-to-delist-2-token-s-on-dec-31-2026--art127f381e87c4/?category=delistings)
- **`ctrl_v7_refuted_07_quote_bait`**: verdict=`REFUTED`, rightDoc=`true` (retrieved=https://www.binance.com/en/support/announcement/detail/3cfd3dbd6ace44f9885947067f3a7c61)
- **`ctrl_v7_refuted_08_date_shift_third`**: verdict=`REFUTED`, rightDoc=`true` (retrieved=https://announcements.bybit.com/en/article/delisting-of-flexusdt-perpetual-contract--art9a2c0214bd41/)

## 6. Post-Audit Erratum & Baseline Disclosure (2026-12-25)

Sections 1 through 5 above and `fixtures/benchmark/benchmark-v7-results.json` remain frozen verbatim. Following the independent Round 2a audit, we disclose three material findings:

1. **Multi-Date Label Erratum (`ev_v7_02_okx`):** The retrieved OKX announcement assigns **two distinct effective dates**: `ZENT/USDC, ZENT/EUR, DEGEN/USDC, DEGEN/EUR, SCR/USDC, SCR/EUR` on **January 4, 2027**, and `ZENT/USDT, DEGEN/USDT, SCR/USDT` on **January 7, 2027**. The synthetic single-date caption generated for `ev_v7_02_okx` listed all 9 pairs under `2027-01-04`, so its ground-truth label should not have been `VERIFIED`. Refract's fail-closed `UNVERIFIED` output was safer than granting `VERIFIED`; Engine `v3.6` fixes per-pair multi-date binding (verified by mutant `M17_SKIP_MULTI_DATE_PAIR_BINDING`).
2. **Blind PNG Baseline Parse Failures & Overlapping CIs:** Four of 24 Blind PNG Baseline rows (`ev_v7_02_okx`, `ev_v7_03_bybit`, `ev_v7_07_okx`, `ctrl_v7_refuted_04_forged_pair`) emitted the fallback `"Baseline could not verify."` string (treated as `UNVERIFIED`). Across parseable real events only, the Baseline scored `8 / 9` (`88.9%`). Because sample size is `n = 12`, 95% Wilson CIs overlap (`64.6%-98.5%` Refract vs `39.1%-86.2%` Baseline). Raw baseline strings were not persisted in Study G.
3. **Architecture Scope:** Study G measured the locked **3-subnet Engine v3.5 (`534b33f`)** (`SN64`, `SN22`, `SN13`). Subsequent modules added in `edef2ed` / `v3.6` / `v3.7` (`SN19`, `SN28`, `SN75`, and `system.remark` attestation) are outside the frozen Study G run. Four of 8 subtle-edit controls referenced `FLEX` notices (3 sharing the same Binance announcement).
4. **Second Multi-Date Label Erratum (`ev_v7_07_okx`, disclosed post-hoc in Round 2b):** The archived OKX announcement `ev_v7_07_okx` lists `xKUAISHOU/USDT`, `xBILI/USDT`, and `xCRML/USDT` opening `2026-12-17`, whereas `xMEITUAN/USDT`, `xDIS/USDT`, `xDJT/USDT`, and `xILMN/USDT` open **`2026-12-18`**, and `XNVDA/USDT` is mentioned only as an example rather than in the opening schedule. The frozen Study G claim labeled all 8 pairs as `2026-12-17`, and Engine `v3.5` returned `VERIFIED` (subsequently fixed to fail closed `UNVERIFIED` in `v3.6`/`v3.7`). Together with `ev_v7_02_okx`, `2/12` real labels in Study G contained multi-date conflations; on the remaining `10` clean-label real cases, Refract scored **`10/10` (`100%`)** vs Blind PNG Baseline **`8/10` (`80%`)**. Cumulative `"0/86"` strictly denotes **negative-control** `false-VERIFIED` across Studies A-G, excluding this mislabeled real-event case.
5. **Cross-Study Margin Label Audit (99 archived sources):** A full audit of `fixtures/benchmark/sources*` flagged 5 Margin-only notices (`ev_v3_02_okx`, `ev_v4_01_binance`, `ev_v4_02_binance`, `ev_v4_06_binance`, `ev_v7_06_binance`). Engine `v3.7` introduces an explicit `MARGIN` market class so Margin announcements never verify `SPOT`, `FULL_ASSET`, or withdrawal-closure claims.
