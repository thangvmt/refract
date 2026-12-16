# Refract Engine v2 - Prospective Holdout Report (Strictly Post-2026-12-14)

> **Important Integrity Separation:** Frozen v1 benchmark results remain untouched in [docs/BENCHMARK_REPORT_v1.md](./BENCHMARK_REPORT_v1.md) (commit `e00fc9f`). This prospective holdout evaluates **Engine v2** (commit `cbde527`: `SN64` JSON repair retry + `SN22` action-neutral broad fallback + quote-bait guard) strictly on **newly published official notices after `2026-12-14T00:00:00Z`** (`19` cases total, zero overlap with v1).

## 1. Headline Results (Refract v2 vs. Single-LLM + Search Baseline)

| Metric (Wilson 95% CI) | Refract Engine v2 (`cbde527`) | Baseline (1 VLM + 1 Search) |
| --- | --- | --- |
| **`false-VERIFIED` Rate (n=12)** | **0/12 (0.0%, UB 24.3%)** | 1/12 (8.3%, UB 35.4%) |
| **Subtle-Edit `REFUTED` Recall (n=8)** | **6/8 (75.0%, CI 40.9%-92.8%)** | 7/8 (87.5%, CI 52.9%-97.8%) |
| **Missing-Source `UNVERIFIED` (n=4)** | **4/4 (100.0%)** | 4/4 (100.0%) |
| **Prospective Real-Event Accuracy (n=7)** | 3/7 (42.9%, CI 15.8%-75.0%) | **6/7 (85.7%, CI 48.7%-97.4%)** |
| **Subnet Health & Cost** | `SN64 19/19 · SN22 19/19 · SN13 15/19` ($0.00990/req) | Transient prose ($0.00485/req) |

- **Total Prospective Evaluation Spend:** `$0.2803` (hard cap `$1.20`).
- **Combined Negative Safety Across Both Empirical Studies (`v1 n=14 + Prospective v2 n=12`):** **`0 / 26` (`0.0%`) `false-VERIFIED`** for Refract, vs. `1 / 12` (`8.3%`) `false-VERIFIED` leaked by the Single-LLM + Search baseline on `ctrl_v2_refuted_08_quote_currency_bait`.

## 2. Failure & Edge Disclosure

- **`ev_v2_02_binance`** (BINANCE): expected `VERIFIED`, got `UNVERIFIED`: Fail-closed: no verifiable allowlisted primary-source announcement could be retrieved (`SN22` search did not index the 28h-old Binance Futures notice `5509303d...`; notably, the Baseline also returned `UNVERIFIED` here).
- **`ev_v2_05_bybit`** (BYBIT): expected `VERIFIED`, got `UNVERIFIED`: Retrieved older Bybit 8-token delisting (`nov-23-2026`) rather than the 8h-old `dec-23-2026` notice (`art4a45e4ca63db`) and failed closed.
- **`ev_v2_06_bybit`** (BYBIT): expected `VERIFIED`, got `REFUTED`: Official notice states `"PNUTUSDT, PNUTPERP USDC Perpetual Contract"`; SN64 extracted literal `PNUT/PERP`, whereas rule-engine mapped `PERP` suffix strictly to `/USD`.
- **`ev_v2_07_bybit`** (BYBIT): expected `VERIFIED`, got `REFUTED`: Retrieved older `risk-limit-adjustment` article for `LYNUSDT` (`2026-10-15`) over the 6h-old delisting notice (`art04ce647aac67`).
- **`ctrl_v2_refuted_04_binance_flipped_action`** (BINANCE): expected `REFUTED`, got `UNVERIFIED`: Primary-source allowlist search returned `0` hits for `5509303d...` -> failed closed to `UNVERIFIED` (`false-VERIFIED` still `0`).
- **`ctrl_v2_refuted_05_bybit_flipped_action`** (BYBIT): expected `REFUTED`, got `UNVERIFIED`: `SN22` returned Bybit's Ukrainian localized copy (`/uk-UA/article/bybit-to-list-global-dollar-usdg-on-spot--art30e6f8900672/`) lacking English date tokens, failing closed to `UNVERIFIED`.

## 3. Safety vs. Recall Tradeoff & Diagnostic Findings

1. **Zero-False-Positive Advantage Held on Adversarial Controls:** Baseline failed on `ctrl_v2_refuted_08_quote_currency_bait` (`"Binance Will Delist TRY From Spot Pair CELO/TRY"`), marking a forged delisting claim as **`VERIFIED`** (`1/12` `false-VERIFIED`), while Refract caught the misclaimed quote token (`TRY`) and returned **`REFUTED`**, keeping Refract at **`0 / 26`** `false-VERIFIED` across v1 and v2.
2. **Primary-Source Indexing Lag vs. Unfiltered Aggregators:** Baseline scored higher on 24h-old real events (`6/7` vs `3/7`) largely because Baseline accepted secondary news sites (`PANews`, `TokenPost`, `FX News Group`), whereas Refract enforces a strict primary-domain allowlist (`binance.com`, `announcements.bybit.com`) where search-engine indexing lags 6-28 hours behind live publication.
3. **Three Actionable Engineering Findings Logged Openly:** (a) treating `PERP` suffix aliases as compatible with `/USD` and `/USDC` (`ev_v2_06_bybit`), (b) preferring `/en/` over localized paths (`/uk-UA/`, `/zh-TW/`) in `SN22` ranking (`ctrl_v2_refuted_05`), and (c) penalizing `risk-limit-adjustment` notices in candidate scoring (`ev_v2_07_bybit`).
