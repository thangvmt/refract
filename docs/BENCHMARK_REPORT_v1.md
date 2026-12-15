# Refract — Empirical Benchmark Report v1 (Preregistered 40 + 20)

> **Preregistration Lock:** [docs/PREREGISTRATION_BENCHMARK_v1.md](./PREREGISTRATION_BENCHMARK_v1.md) (SHA-256 `03d1f6c08d2234cf7ffebf66fc003041b8545c288f47819ca8ce58a232e36f19`, Gist `fb0e80aab3ca4082ec6a2c8851ff7ef9`)
> **Engine Freeze Commit:** `e00fc9f` (all parser, allowlist, rule-engine, and subnet code frozen strictly before touching `test` or `control` splits)
> **Machine-Readable Artifact:** [`fixtures/benchmark/benchmark-results.json`](../fixtures/benchmark/benchmark-results.json)

---

## 1. Dataset & Zero-Leakage Protocol

- **Anchor Timestamp:** `2026-12-14T00:00:00.000Z` walking strictly backward across 3 exchanges (`BINANCE`, `OKX`, `BYBIT`) and 2 US regulators (`SEC`, `CFTC`).
- **Mechanical Exclusions Logged:** `364` excluded items recorded in [`fixtures/benchmark/exclusion-log.json`](../fixtures/benchmark/exclusion-log.json) (non-English Upbit/localized notices, non-crypto SEC/CFTC releases, equity/bStocks/TradFi/margin-collateral/maintenance updates).
- **Chronological Split (`40` real qualifying events):**
  - `tune` (`15` events, `2026-09-17` to `2026-11-23`): `9` Binance, `3` CFTC, `2` SEC, `1` OKX — used **exclusively** for parser/query tuning and the `SN13` keep/cut decision.
  - `test` (`25` events, `2026-11-19` to `2026-12-10`): `10` OKX, `10` Bybit, `3` Binance, `1` SEC, `1` CFTC — evaluated **once** after freezing code at `e00fc9f`.
- **Counterfactual Control Suite (`20` separate cases, never diluted into real-event metrics):**
  - `8` Subtle-Edit `REFUTED` controls (scope inflation, date shift, forged pair, action flip, quote-currency bait, SEC date tamper).
  - `6` Missing-Source `UNVERIFIED` controls (plausible fake rumors with no allowlisted announcement).
  - `6` Media-Forensics controls (`3` stripped PNG/JPEG/WebP -> must emit `UNKNOWN`; `3` Adobe Photoshop / GIMP EXIF / Canva+C2PA PNGs -> must emit `SIGNAL_DETECTED` and never override primary-source truth).

---

## 2. Headline Results: Frozen Refract vs. Fair Budget-Matched Baseline (`test` + `control`)

Comparator Baseline = **`1 SN64 VLM call (Qwen/Qwen4-35B-A3B-TEE, temp=0, max_tokens=1200) + 1 live SN22 Desearch web search`** on the exact same screenshot PNGs, without Refract's allowlist HTML/CMS extractors, deterministic field-diff engine, or Finney block anchor.

| Metric (with Wilson 95% CI, `z = 1.96`) | Refract (Frozen `e00fc9f`) | Baseline (`1 VLM + 1 Search`) | Notes |
| --- | --- | --- | --- |
| **`false-VERIFIED` on Negative Controls (`n = 14`)** | **`0 / 14` (`0.0%`, 95% UB `21.5%`)** | `0 / 14` (`0.0%`, 95% UB `21.5%`) | Strictly `REFUTED` + `UNVERIFIED` denominator |
| **Tampered/Rumor Non-`VERIFIED` Rejection (`n = 14`)** | **`14 / 14` (`100%`)** | **`14 / 14` (`100%`)** | Refract: `5 REFUTED + 9 UNVERIFIED` |
| **Missing-Source Fail-Closed `UNVERIFIED` (`n = 6`)** | **`6 / 6` (`100%`, CI `61.0%–100%`)** | **`6 / 6` (`100%`, CI `61.0%–100%`)** | Never promotes rumors to `VERIFIED` |
| **Subtle-Edit Direct `REFUTED` Recall (`n = 8`)** | `5 / 8` (`62.5%`, CI `30.6%–86.3%`) | `7 / 8` (`87.5%`, CI `52.9%–97.8%`) | Remaining `3/8` in Refract failed closed as `UNVERIFIED` (see §5) |
| **Media-Forensics Metadata Detection (`n = 6`)** | **`6 / 6` (`100%`)** (`3/3 UNKNOWN`, `3/3 SIGNAL_DETECTED`) | Not supported | Metadata never overrides Claim Verdict |
| **Out-of-Sample `test` Verdict Accuracy (`n = 25`)** | `17 / 25` (`68.0%`, CI `48.4%–82.8%`) | `18 / 25` (`72.0%`, CI `52.4%–85.7%`) | Baseline issued 1 false-`REFUTED` (`ev_21_bybit`); Refract failed closed |
| **In-Sample `tune` Verdict Accuracy (`n = 15`)** | `14 / 15` (`93.3%`, CI `70.2%–98.8%`) | — | `1/15` intentional abstention (`ev_11_binance`) |
| **Deterministic Replay (`verify:retest`) & Finney Anchor** | **`15 / 15` (`0` bit drift) · Finney `#9726449–#9726478`** | Transient prose only | Machine JSON receipt + SHA-256 + `1200×675` PNG Card |

---

## 3. Subnet Report Card & 2-Category Ablation Lock

| Subnet | Role | `tune` (`n=15`) | Frozen `test+control` (`n=45`) | p50 / p95 Latency | Measured Cost / Req | Decision |
| --- | --- | --- | --- | --- | --- | --- |
| **SN64 (`Chutes` · `Qwen4-35B-A3B-TEE`)** | Multimodal OCR & citation summary | `15/15` OK | `42/42` HTTP 200 (3 prose JSON parse misses) | `3,792 ms` / `10,731 ms` | `~$0.0001` | **CORE VERDICT** (ablation -> `UNVERIFIED`) |
| **SN22 (`Desearch` · `/web`)** | Allowlist announcement discovery | `15/15` OK | `42/42` HTTP 200 | `3,101 ms` / `4,411 ms` | `$0.0050` | **CORE VERDICT** (ablation -> `UNVERIFIED`) |
| **SN13 (`Data Universe OnDemand`)** | Decoupled X social first-seen context | **`14/15` (`93.33%`)** | **`37/45` (`82.22%`)** | `8,763 ms` / `18,009 ms` | `$0.0050` | **`KEEP_CORE_SUBNET`** (passes `>= 50%` utility gate on `tune`) |
| **Bittensor Finney Mainnet RPC** | Block height/hash timestamp anchor | Active | Anchored `#9726449–#9726478` | `< 2,500 ms` | **`$0.0000`** | **ANCHOR** |

- **Total Measured End-to-End Cost (All 15 `tune` + 45 `test+control` + 39 `Baseline` calls):** `$0.750` total (`$0.00895` avg per Refract live verification; `$0.00513` avg per Baseline run).

---

## 4. Transparent Failure Disclosure (`test` & `control`)

Per Section 8 of the preregistration, every failure on the frozen `25 test + 20 controls` run is disclosed openly:

1. **SN64 Non-JSON Prose Formatting (`3` errors on `test`: `ev_33_bybit`, `ev_35_bybit`, `ev_40_okx`):** `Qwen/Qwen4-35B-A3B-TEE` emitted leading natural-language prose (`"Output com..."`, `"The image ..."`) without JSON brackets, triggering `SyntaxError` in `parseChutesClaimJson` (total failures `3/45` -> clean retry / constrained JSON schema planned post-benchmark).
2. **Fail-Closed Publication Timestamp Discipline on Bybit Perpetuals (`ev_21_bybit`, `ev_38_bybit`, `ctrl_media_03_stripped_webp`):** These Bybit perpetual contract announcements state *"Bybit has listed the FETUSDT / STRNUSDT Perpetual Contract"* in the HTML body without repeating the go-live date inside an action-anchored sentence. Because Refract strictly enforces Rule `M9` (never treating CMS `publishTime` as `effectiveDate`), Refract returned honest `UNVERIFIED`.
3. **Action-Query Bias on Flipped Subtle-Edit Controls (`ctrl_refuted_01`, `ctrl_refuted_02`, `ctrl_refuted_05` -> `UNVERIFIED` instead of `REFUTED`):** Including the screenshot's claimed `DELISTING` action inside `buildDesearchQuery` caused SN22 Desearch to retrieve unrelated exchange delisting notices rather than the authentic `LISTING` notice of the same asset. Wait-free safety still held (`0/14` `false-VERIFIED`), while searching asset + exchange without over-constraining on claimed `action` would directly upgrade those `3` fail-closed `UNVERIFIED` outputs to explicit `REFUTED`.
4. **Perpetual vs. X-Perp Pair Disambiguation (`ev_23_okx`, `ev_36_okx`, `ev_37_okx`):** OKX's separate notices for `STRNUSDT Perpetual` (`ev_36_okx`) vs. `STRNUSD X-Perp` (`ev_37_okx`) collided cleanly at the rule-engine pair/scope boundary or hit generic X-Perp summary text (`ev_23_okx`).
