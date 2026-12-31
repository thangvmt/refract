# Refract v4.0 Architecture: Provenance-First + Dual-Subnet Semantic Consensus

## Why v4.0 Exists
Through v3.15.2, Refract pushed nearly all semantic understanding into a deterministic 6x6 enum comparator (`rule-engine.ts`, ~2,924 lines). While that achieved `0/86` negative-control false-`VERIFIED` on frozen Studies A-G, real-world unseen notices from Dec 30-31, 2026 exposed the structural ceiling of regex-only verification:
1. **Product taxonomy drift:** Real exchange notices span Loans Collateral, Margin, Perpetual Contracts, Spot Pairs, Investment Warnings (Korean Upbit), Maintenance Updates, and Promotions/Activities. Any product absent from the 6x6 schema collapsed into `UNKNOWN` or collided with `SPOT`.
2. **Retrieval blind spots:** Binance queried only catalogs `48` and `161` (skipping `49`, `93`, `157`), Upbit called legacy `/api/v1/notices/{id}` (HTTP 404) instead of `/api/v1/announcements/{id}`, and Bybit `/en-US/` vs `/en/` mismatches dropped contradiction sources.
3. **SN28 reasoning truncation:** `deepseek-v4.1-flash` emits 130-260 reasoning tokens before JSON output, so `max_tokens: 260` caused `finish_reason: "length"` empty responses (~57% live drop rate).
4. **Concurrency friction:** Hardcoded `maxInFlight: 3` returned HTTP `429 MAX_IN_FLIGHT_EXCEEDED` on a 5-request burst.

## The v4.0 Architecture

### Layer 1: Deterministic Provenance & Hard Invariants (Code does what code does best)
- **Expanded primary-source retrieval (`src/lib/official-feeds.ts`, `src/lib/allowlist.ts`):**
  - Binance CMS catalogs: `48` (Listings, 2 pages), `161` (Delistings, 2 pages), `49` (News, p1), `93` (Activities, p1), `157` (Maintenance, p1).
  - Upbit: `category=all` (`per_page=20`) + detail endpoint `/api/v1/announcements/{id}`.
  - Bybit: `/en-US/` <-> `/en/` alternate-path retry on non-2xx or network error.
  - Same-exchange + same-asset cross-product contradiction sources are preserved (not discarded) so fakes return `REFUTED`.
- **SSRF & security:** HTTPS exact allowlist, redirect denial, private-IP blocking, 200 KB cap, Turnstile fail-closed on public live, atomic Redis budget caps (`$25` global, `$8` judge pool).
- **Hard invariants (`src/lib/rule-engine.ts`):**
  - `LOANS_COLLATERAL` separated cleanly from `SPOT` and `PERP_FUTURES` (deterministic `REFUTED` on Loans->Spot fakes).
  - Symmetric single-perpetual scope matching (`SPECIFIC_PAIR` <-> `ALL_FUTURES` on single perp contracts).
  - Dateless multi-date claims (`effectiveDate: null`) verify cleanly with all official dates disclosed; dated ambiguous multi-date claims remain fail-closed `UNVERIFIED`.
  - Negation, debunk, question, phishing, extra-clause, superseding-notice, exchange-mismatch, date-mismatch, and pair-mismatch guards remain hard safety blocks.

### Layer 2: Parallel Dual-Subnet Blind Semantic Consensus (`SN64` + `SN28`)
When an allowlisted official notice is fetched, two independent Bittensor AI subnets evaluate `(claim + official announcement)` **in parallel and completely blind** (neither sees the rule engine verdict nor the other model):
- **SN64 Chutes (`Qwen/Qwen4-35B-A3B-TEE`):** `adjudicateClaimWithSn64()` (`max_tokens: 700`).
- **SN28 SayGM (`deepseek-v4.1-flash`):** `auditClaimWithSn28()` (`max_tokens: 1200`, 1 bounded retry on `429`/`5xx`/`length`/timeout).

Both must return a verdict and a verbatim `evidenceQuote` copied in the source's original language (English or Korean). Deterministic `isVerbatimQuoteInSource()` verifies the quote actually exists in the fetched primary document (exact substring or >=85% contiguous token window, Unicode-safe).

### Consensus Decision Matrix (Strictly Fail-Closed)
1. **Unanimous `REFUTED`:** `SN64 === REFUTED` AND `SN28 === REFUTED` AND `quoteGrounded` -> `REFUTED` (catches *Loans->Spot*, *Perp->Spot*, reward-amount tampering, date tampering without new product-specific regex).
2. **Unanimous `VERIFIED` (schema-gap resolution):** deterministic verdict is `UNVERIFIED`, `hardSafetyBlocked === false`, `SN64 === VERIFIED` AND `SN28 === VERIFIED` AND `quoteGrounded` -> `VERIFIED` (handles Upbit Korean investment warnings, Binance Activities/Rewards, maintenance updates, and new exchange formats cleanly).
3. **Asymmetric Single-Subnet Veto (preserved from v3.15):** If the rule engine returns `VERIFIED` or `REFUTED` and either live subnet disagrees (`CAVEAT` / `CONFLICT`), downgrade fail-closed to `UNVERIFIED`. Never upgrade on a single subnet alone.

### Layer 3: Verifiable Cryptography & Concurrency
- `SHA-256` receipt hash, `HMAC-SHA256` `/proof/[id]` signature, `SN19` Finney block anchor, `SN75` Hippius S3 vault, `finney-testnet` `system.remark` attestation, and pure-Node RFC 6376 DKIM payout verifier remain unchanged.
- `maxInFlight` defaults to `12` (env `MAX_IN_FLIGHT`), `publicDailyIpLimit` defaults to `10` (env `PUBLIC_DAILY_IP_LIMIT`).
- Parallel execution eliminates serial `summarizeWithSn64` -> `auditClaimWithSn28` waiting.

## Scope & Frozen Benchmarks
Frozen Studies A-G (`fixtures/benchmark/benchmark*-results.json`, `*manifest*.json`, `docs/PREREGISTRATION_*`) remain untouched and immutable. v4.0 is evaluated separately on a fresh Dec 30-31, 2026 live production suite plus the full offline regression and mutation suite.
