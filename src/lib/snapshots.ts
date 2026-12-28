import { createHash } from "node:crypto";
import binanceCmsFixture from "../../fixtures/snapshots/binance-4c79639f-cms.json";
import okxStrnFixture from "../../fixtures/snapshots/okx-strn-usdt.json";
import secCryptoFixture from "../../fixtures/snapshots/sec-2026-126-crypto.json";
import sn64ChrBtcFixture from "../../fixtures/snapshots/sn64-binance-chr-btc.json";
import { flattenBinanceCmsBody } from "./allowlist";
import {
  computeReceiptHash,
  evaluateClaim,
  parseClaimPairs,
  type SourceVerificationInput,
} from "./rule-engine";
import {
  ProofReceiptSchema,
  type ClaimFields,
  type MediaSignals,
  type ProofReceipt,
  type SpreadContext,
  type SubnetTraceEntry,
} from "./schemas";

export interface SnapshotScenario {
  id:
    | "binance_chr_btc_verified"
    | "binance_chr_all_spot_refuted"
    | "exchange_multi_verified"
    | "regulator_sec_verified"
    | "no_source_rumor_unverified";
  label: string;
  provenance: "SNAPSHOT_REPLAY" | "LOCAL_RULE";
  sourceFetchLabel?: string;
  sourceFixtureSha256?: string;
  sourceFixturePath?: string;
  claim: ClaimFields;
  source: SourceVerificationInput | null;
  spread: SpreadContext;
  mediaSignals: MediaSignals;
  recordedAtUtc: string;
  recordedRawSha256: {
    sn64: string | null;
    sn22: string | null;
  };
}

const BINANCE_CMS_PUBLISHED_UTC = new Date(
  binanceCmsFixture.data.publishDate
).toISOString();

const BINANCE_CMS_FIXTURE_SHA256 = createHash("sha256")
  .update(JSON.stringify(binanceCmsFixture), "utf8")
  .digest("hex");

const SN64_CHR_FIXTURE_SHA256 = createHash("sha256")
  .update(JSON.stringify(sn64ChrBtcFixture), "utf8")
  .digest("hex");

const OKX_STRN_FIXTURE_SHA256 = createHash("sha256")
  .update(JSON.stringify(okxStrnFixture), "utf8")
  .digest("hex");

const SEC_CRYPTO_FIXTURE_SHA256 = createHash("sha256")
  .update(JSON.stringify(secCryptoFixture), "utf8")
  .digest("hex");

const BINANCE_CHR_SOURCE: SourceVerificationInput = {
  officialUrl:
    "https://www.binance.com/en/support/announcement/detail/4c79639f9d264dbfaa82f6b291d2e52a",
  domain: "www.binance.com",
  publishedUtc: BINANCE_CMS_PUBLISHED_UTC,
  title: binanceCmsFixture.data.title,
  bodyText: flattenBinanceCmsBody(binanceCmsFixture.data.body),
  fetchedVia: "BINANCE_CMS_API",
};

const OKX_STRN_SOURCE: SourceVerificationInput = {
  officialUrl: okxStrnFixture.official_url,
  domain: okxStrnFixture.domain,
  publishedUtc: okxStrnFixture.published_utc,
  title: okxStrnFixture.title,
  bodyText: okxStrnFixture.body_text,
  fetchedVia: "DIRECT_HTML",
};

const SEC_CRYPTO_SOURCE: SourceVerificationInput = {
  officialUrl: secCryptoFixture.official_url,
  domain: secCryptoFixture.domain,
  publishedUtc: secCryptoFixture.published_utc,
  title: secCryptoFixture.title,
  bodyText: secCryptoFixture.body_text,
  fetchedVia: "DIRECT_HTML",
};

const OFFLINE_UNAVAILABLE_SPREAD: SpreadContext = {
  status: "UNAVAILABLE",
  sampleSizeN: 0,
  firstSeenUtc: null,
  earliestPosts: [],
};

export const SNAPSHOT_SCENARIOS: Record<SnapshotScenario["id"], SnapshotScenario> = {
  binance_chr_btc_verified: {
    id: "binance_chr_btc_verified",
    label: "Binance 2025-12-12 CHR/BTC Pair Removal (Authentic)",
    provenance: "SNAPSHOT_REPLAY",
    claim: {
      exchange: "BINANCE",
      asset: "CHR",
      pair: "CHR/BTC",
      pairs: ["CHR/BTC"],
      scope: "SPECIFIC_PAIR",
      action: "PAIR_REMOVAL",
      effectiveDate: "2025-12-12",
      quote:
        "Binance will remove and cease trading on the following spot trading pairs at 2025-12-12 03:00 (UTC): CHR/BTC.",
    },
    source: BINANCE_CHR_SOURCE,
    spread: OFFLINE_UNAVAILABLE_SPREAD,
    mediaSignals: {
      status: "UNKNOWN",
      format: "PNG",
      byteLength: 142_880,
      softwareTags: [],
      hasExif: false,
      hasC2pa: false,
      note: "No EXIF, C2PA, or editing-software chunks observed. Social re-encoding leaves no metadata markers.",
    },
    recordedAtUtc: "2026-12-14T10:56:41.103Z",
    recordedRawSha256: {
      sn64: SN64_CHR_FIXTURE_SHA256,
      sn22: null,
    },
  },

  binance_chr_all_spot_refuted: {
    id: "binance_chr_all_spot_refuted",
    label: "Edited Screenshot: 'Delist CHR from All Spot Pairs' (Illustrative Counter-Example)",
    provenance: "LOCAL_RULE",
    claim: {
      exchange: "BINANCE",
      asset: "CHR",
      pair: null,
      pairs: [],
      scope: "ALL_SPOT",
      action: "DELISTING",
      effectiveDate: "2025-12-12",
      quote:
        "Binance will delist CHR from all Spot trading pairs at 2025-12-12 03:00 (UTC).",
    },
    source: BINANCE_CHR_SOURCE,
    spread: OFFLINE_UNAVAILABLE_SPREAD,
    mediaSignals: {
      status: "UNKNOWN",
      format: "PNG",
      byteLength: 143_104,
      softwareTags: [],
      hasExif: false,
      hasC2pa: false,
      note: "No EXIF/C2PA markers (browser F12 DOM edit leaves clean PNG headers). Primary-source text refutes the claim.",
    },
    recordedAtUtc: "2026-12-14T10:56:41.103Z",
    recordedRawSha256: {
      sn64: null,
      sn22: null,
    },
  },

  exchange_multi_verified: {
    id: "exchange_multi_verified",
    label: "OKX 2026-12-09 STRN/USDT Spot Listing (Multi-Exchange)",
    provenance: "SNAPSHOT_REPLAY",
    sourceFetchLabel: "OKX Help HTML Source Fetch",
    sourceFixtureSha256: OKX_STRN_FIXTURE_SHA256,
    sourceFixturePath: "fixtures/snapshots/okx-strn-usdt.json",
    claim: {
      exchange: "OKX",
      asset: "STRN",
      pair: "STRN/USDT",
      pairs: ["STRN/USDT"],
      scope: "SPECIFIC_PAIR",
      action: "LISTING",
      effectiveDate: "2026-12-09",
      quote: "STRN/USDT spot trading will open at Dec 9, 2026 12:00 UTC.",
    },
    source: OKX_STRN_SOURCE,
    spread: OFFLINE_UNAVAILABLE_SPREAD,
    mediaSignals: {
      status: "UNKNOWN",
      format: "PNG",
      byteLength: 118_420,
      softwareTags: [],
      hasExif: false,
      hasC2pa: false,
      note: "No EXIF, C2PA, or editing-software chunks observed. Returns UNKNOWN fail-closed.",
    },
    recordedAtUtc: "2026-12-15T07:39:00.000Z",
    recordedRawSha256: {
      sn64: null,
      sn22: null,
    },
  },

  regulator_sec_verified: {
    id: "regulator_sec_verified",
    label: "SEC 2026-126 Crypto Assets Broker-Dealer Proposal (Regulator)",
    provenance: "SNAPSHOT_REPLAY",
    sourceFetchLabel: "SEC Press Release Source Fetch",
    sourceFixtureSha256: SEC_CRYPTO_FIXTURE_SHA256,
    sourceFixturePath: "fixtures/snapshots/sec-2026-126-crypto.json",
    claim: {
      exchange: "SEC",
      asset: "CRYPTO",
      pair: null,
      pairs: [],
      scope: "PLATFORM_WIDE",
      action: "REGULATORY_ACTION",
      effectiveDate: "2026-12-08",
      quote:
        "Today, the Commission proposed amendments to its broker-dealer financial responsibility rules that provide a clear pathway for broker-dealers to custody non-security crypto assets.",
    },
    source: SEC_CRYPTO_SOURCE,
    spread: OFFLINE_UNAVAILABLE_SPREAD,
    mediaSignals: {
      status: "UNKNOWN",
      format: "PNG",
      byteLength: 124_600,
      softwareTags: [],
      hasExif: false,
      hasC2pa: false,
      note: "No EXIF, C2PA, or editing-software chunks observed. Returns UNKNOWN fail-closed.",
    },
    recordedAtUtc: "2026-12-15T07:39:00.000Z",
    recordedRawSha256: {
      sn64: null,
      sn22: null,
    },
  },

  no_source_rumor_unverified: {
    id: "no_source_rumor_unverified",
    label: "Unverified Rumor Screenshot (Illustrative Missing-Source Case)",
    provenance: "LOCAL_RULE",
    claim: {
      exchange: "COINBASE",
      asset: "XYZ",
      pair: "XYZ/USD",
      pairs: ["XYZ/USD"],
      scope: "FULL_ASSET",
      action: "TRADING_HALT",
      effectiveDate: "2025-12-13",
      quote: "Coinbase will permanently halt XYZ withdrawals on 2025-12-13.",
    },
    source: null,
    spread: OFFLINE_UNAVAILABLE_SPREAD,
    mediaSignals: {
      status: "UNKNOWN",
      format: "JPEG",
      byteLength: 88_400,
      softwareTags: [],
      hasExif: false,
      hasC2pa: false,
      note: "No EXIF, C2PA, or editing-software markers found. Returns UNKNOWN fail-closed.",
    },
    recordedAtUtc: "2026-12-14T10:56:41.103Z",
    recordedRawSha256: {
      sn64: null,
      sn22: null,
    },
  },
};

/**
 * Replays a recorded Binance CMS fixture or illustrative local rule case with ZERO
 * network calls, keeping Toggle Ablation, OCR overrides, traces, and receipts consistent.
 */
export function runSnapshotReplay(params: {
  snapshotId: SnapshotScenario["id"];
  claimOverride?: Partial<ClaimFields>;
  disabledSubnets?: number[];
}): ProofReceipt {
  const scenario = SNAPSHOT_SCENARIOS[params.snapshotId];
  const disabled = new Set(params.disabledSubnets ?? []);
  const hasOverride =
    Boolean(params.claimOverride) &&
    Object.keys(params.claimOverride ?? {}).length > 0;

  const mergedClaim: ClaimFields = {
    ...scenario.claim,
    ...(params.claimOverride ?? {}),
  };

  if (hasOverride) {
    if (params.claimOverride?.pairs !== undefined) {
      const { validPairs } = parseClaimPairs(null, params.claimOverride.pairs);
      mergedClaim.pairs = validPairs;
      mergedClaim.pair =
        params.claimOverride.pair !== undefined
          ? parseClaimPairs(params.claimOverride.pair).validPairs[0] ?? null
          : validPairs[0] ?? null;
    } else if (params.claimOverride?.pair !== undefined) {
      const { validPairs } = parseClaimPairs(params.claimOverride.pair);
      mergedClaim.pairs = validPairs;
    } else {
      mergedClaim.pairs = parseClaimPairs(
        mergedClaim.pair,
        mergedClaim.pairs
      ).validPairs;
    }

    if (
      !params.claimOverride?.quote ||
      params.claimOverride.quote === scenario.claim.quote
    ) {
      const displayPairs =
        mergedClaim.pairs && mergedClaim.pairs.length > 0
          ? mergedClaim.pairs.join(", ")
          : mergedClaim.pair;
      mergedClaim.quote = `Manual OCR override: ${mergedClaim.exchange} ${mergedClaim.asset} ${mergedClaim.action} ${mergedClaim.scope}${
        displayPairs ? ` (${displayPairs})` : ""
      }${mergedClaim.effectiveDate ? ` on ${mergedClaim.effectiveDate}` : ""}.`;
    }
  }

  const sn64Disabled = disabled.has(64);
  const sn22Disabled = disabled.has(22);
  const hasSn64Recording = scenario.recordedRawSha256.sn64 !== null;

  const effectiveSource = sn64Disabled || sn22Disabled ? null : scenario.source;
  const evaluation = evaluateClaim(mergedClaim, effectiveSource);

  const sn64Status = sn64Disabled
    ? ("UNAVAILABLE" as const)
    : hasOverride || scenario.provenance === "LOCAL_RULE" || !hasSn64Recording
      ? ("LOCAL_RULE" as const)
      : ("SNAPSHOT_REPLAY" as const);

  const sn22Status = sn22Disabled
    ? ("UNAVAILABLE" as const)
    : scenario.source === null
      ? ("LOCAL_RULE" as const)
      : ("SNAPSHOT_REPLAY" as const);

  const subnetTrace: SubnetTraceEntry[] = [
    {
      netUid: 64,
      name: "Chutes",
      endpoint: "https://llm.chutes.ai/v1/chat/completions",
      status: sn64Status,
      httpStatus: sn64Status === "SNAPSHOT_REPLAY" ? 200 : null,
      latencyMs: 0,
      actualCostUsd: 0,
      payloadSha256:
        sn64Status === "SNAPSHOT_REPLAY" ? scenario.recordedRawSha256.sn64 : null,
      role: sn64Disabled
        ? "Disabled via Toggle Ablation (cannot extract screenshot claim)"
        : hasOverride
          ? "Manual OCR field override applied locally (0 subnet calls)"
          : scenario.provenance === "LOCAL_RULE" || !hasSn64Recording
            ? "Structured preset claim fixture (0 live subnet calls; no recorded SN64 trace bound)"
            : "Recorded SN64 claim fixture in fixtures/snapshots/sn64-binance-chr-btc.json (0 live calls)",
    },
    {
      netUid: 22,
      name: "Desearch",
      endpoint: "https://api.desearch.ai/web",
      status: sn22Status,
      httpStatus: null,
      latencyMs: 0,
      actualCostUsd: 0,
      payloadSha256: null,
      role: sn22Disabled
        ? "Disabled via Toggle Ablation (primary source lookup suppressed)"
        : scenario.source === null
          ? "Illustrative missing-source test fixture (0 subnet calls)"
          : `Offline snapshot skips live Desearch search and binds directly to ${
              scenario.sourceFixturePath ?? "fixtures/snapshots/binance-4c79639f-cms.json"
            }`,
    },
    ...(scenario.source !== null && !sn22Disabled
      ? [
          {
            netUid: null,
            name: scenario.sourceFetchLabel ?? "Binance CMS Source Fetch",
            endpoint:
              scenario.source.fetchedVia === "BINANCE_CMS_API"
                ? "https://www.binance.com/bapi/composite/v1/public/cms/article/detail/query?articleCode=4c79639f9d264dbfaa82f6b291d2e52a"
                : scenario.source.officialUrl,
            status: "SNAPSHOT_REPLAY" as const,
            httpStatus: 200,
            latencyMs: 0,
            actualCostUsd: 0,
            payloadSha256:
              scenario.sourceFixtureSha256 ?? BINANCE_CMS_FIXTURE_SHA256,
            role: `Verifiable primary announcement payload from ${
              scenario.sourceFixturePath ??
              "fixtures/snapshots/binance-4c79639f-cms.json"
            }`,
          },
        ]
      : []),
    {
      netUid: 13,
      name: "Data Universe OnDemand",
      endpoint:
        "https://constellation.api.cloud.macrocosmos.ai/sn13.v1.Sn13Service/OnDemandData",
      status: "UNAVAILABLE",
      httpStatus: null,
      latencyMs: 0,
      actualCostUsd: 0,
      payloadSha256: null,
      role: disabled.has(13)
        ? "Disabled via Toggle Ablation (spread context omitted, verdict unaffected)"
        : "Live-only social context (not fabricated in offline snapshots)",
    },
    {
      netUid: null,
      name: "Deterministic Rule Engine",
      endpoint: "local://rule-engine/evaluateClaim",
      status: "LOCAL_RULE",
      httpStatus: null,
      latencyMs: 1,
      actualCostUsd: 0,
      payloadSha256: null,
      role: "Fail-closed primary-source comparator",
    },
  ];

  const receiptBody = {
    receiptVersion: "1.0" as const,
    mode: "SNAPSHOT" as const,
    verdict: sn64Disabled
      ? ("UNVERIFIED" as const)
      : sn22Disabled
        ? ("UNVERIFIED" as const)
        : evaluation.verdict,
    verdictReason: sn64Disabled
      ? "Fail-closed: SN64 Chutes OCR extraction toggled off in ablation."
      : evaluation.verdictReason,
    claim: mergedClaim,
    officialClaim: sn64Disabled ? null : evaluation.officialClaim,
    fieldDiffs: sn64Disabled
      ? [
          {
            field: "exchange" as const,
            claimedValue: null,
            officialValue: null,
            status: "MISSING" as const,
          },
        ]
      : evaluation.fieldDiffs,
    sourceProof: sn64Disabled ? null : evaluation.sourceProof,
    spread: OFFLINE_UNAVAILABLE_SPREAD,
    mediaSignals: scenario.mediaSignals,
    subnetTrace,
    ...(!sn64Disabled &&
    !sn22Disabled &&
    evaluation.unverifiedExtraText &&
    evaluation.unverifiedExtraText.length > 0
      ? { unverifiedExtraText: evaluation.unverifiedExtraText }
      : {}),
  };

  return ProofReceiptSchema.parse({
    ...receiptBody,
    receiptHash: computeReceiptHash(receiptBody),
    generatedAtUtc: new Date().toISOString(),
  });
}
