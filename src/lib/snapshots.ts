import { createHash } from "node:crypto";
import {
  computeReceiptHash,
  evaluateClaim,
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
    | "no_source_rumor_unverified";
  label: string;
  claim: ClaimFields;
  source: SourceVerificationInput | null;
  spread: SpreadContext;
  mediaSignals: MediaSignals;
  recordedAtUtc: string;
  recordedRawSha256: {
    sn64: string;
    sn22: string;
    sn13: string;
  };
}

const BINANCE_CHR_SOURCE: SourceVerificationInput = {
  officialUrl:
    "https://www.binance.com/en/support/announcement/detail/4c79639f9d264dbfaa82f6b291d2e52a",
  domain: "www.binance.com",
  publishedUtc: "2025-12-12T03:00:00.000Z",
  title: "Notice of Removal of Spot Trading Pairs - 2025-12-12",
  bodyText:
    "Fellow Binancians, Binance will remove and cease trading on the following spot trading pairs at 2025-12-12 03:00 (UTC): CHR/BTC, ENJ/BTC, HAEDAL/USDC. Please note that delisting a spot trading pair does not affect the availability of the tokens on Binance Spot where other quote pairs remain active.",
  fetchedVia: "SNAPSHOT",
};

const SNAPSHOT_SPREAD_CHR: SpreadContext = {
  status: "SNAPSHOT_REPLAY",
  sampleSizeN: 5,
  firstSeenUtc: "2025-12-12T03:02:14Z",
  earliestPosts: [
    {
      platform: "X",
      author: "binance_updates_feed",
      url: "https://x.com/binance/status/1999310000000000001",
      timestampUtc: "2025-12-12T03:02:14Z",
      snippet: "Binance announces removal of CHR/BTC, ENJ/BTC, HAEDAL/USDC spot pairs.",
    },
    {
      platform: "X",
      author: "alpha_alerts_watch",
      url: "https://x.com/alpha_alerts_watch/status/1999310800000000002",
      timestampUtc: "2025-12-12T03:04:09Z",
      snippet: "Reposted screenshot clipping notice without pair-scope context.",
    },
  ],
};

export const SNAPSHOT_SCENARIOS: Record<SnapshotScenario["id"], SnapshotScenario> = {
  binance_chr_btc_verified: {
    id: "binance_chr_btc_verified",
    label: "Binance 2025-12-12 CHR/BTC Pair Removal (Authentic)",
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
    spread: SNAPSHOT_SPREAD_CHR,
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
      sn64: "3f5c4a158053429f48c2947c20b70a776fe552455a73d74452237dae8f4d90e3",
      sn22: "96e413517bcce94d7f1c02c2c5b42913be89bd2842582cc99c5728ac77f1cef3",
      sn13: "ac6bd5ba4d30d61dfc48fd8eea43ab329ad46af0a75d188aa9399c3bb54589f0",
    },
  },

  binance_chr_all_spot_refuted: {
    id: "binance_chr_all_spot_refuted",
    label: "Edited Screenshot: 'Delist CHR from All Spot Pairs' (Falsified)",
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
    spread: SNAPSHOT_SPREAD_CHR,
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
      sn64: createHash("sha256").update("snapshot-sn64-edited-chr-all-spot").digest("hex"),
      sn22: "96e413517bcce94d7f1c02c2c5b42913be89bd2842582cc99c5728ac77f1cef3",
      sn13: "ac6bd5ba4d30d61dfc48fd8eea43ab329ad46af0a75d188aa9399c3bb54589f0",
    },
  },

  no_source_rumor_unverified: {
    id: "no_source_rumor_unverified",
    label: "Unverified Rumor Screenshot (No Primary Source)",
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
    spread: {
      status: "SNAPSHOT_REPLAY",
      sampleSizeN: 3,
      firstSeenUtc: "2025-12-13T11:20:00Z",
      earliestPosts: [
        {
          platform: "X",
          author: "rumor_relay",
          url: "https://x.com/rumor_relay/status/1999800000000000009",
          timestampUtc: "2025-12-13T11:20:00Z",
          snippet: "Unconfirmed screenshot circulating with zero link to coinbase.com.",
        },
      ],
    },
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
      sn64: createHash("sha256").update("snapshot-sn64-no-source").digest("hex"),
      sn22: createHash("sha256").update("snapshot-sn22-no-hit").digest("hex"),
      sn13: createHash("sha256").update("snapshot-sn13-rumor").digest("hex"),
    },
  },
};

/**
 * Replays a recorded snapshot with ZERO network calls while executing the real
 * deterministic rule engine, supporting OCR field overrides and Toggle Ablation.
 */
export function runSnapshotReplay(params: {
  snapshotId: SnapshotScenario["id"];
  claimOverride?: Partial<ClaimFields>;
  disabledSubnets?: number[];
}): ProofReceipt {
  const scenario = SNAPSHOT_SCENARIOS[params.snapshotId];
  const disabled = new Set(params.disabledSubnets ?? []);

  const claim: ClaimFields = {
    ...scenario.claim,
    ...(params.claimOverride ?? {}),
  };

  const sn64Disabled = disabled.has(64) && !params.claimOverride;
  const sn22Disabled = disabled.has(22);
  const sn13Disabled = disabled.has(13);

  const effectiveSource = sn64Disabled || sn22Disabled ? null : scenario.source;
  const evaluation = evaluateClaim(claim, effectiveSource);

  const spread: SpreadContext = sn13Disabled
    ? {
        status: "UNAVAILABLE",
        sampleSizeN: 0,
        firstSeenUtc: null,
        earliestPosts: [],
      }
    : scenario.spread;

  const subnetTrace: SubnetTraceEntry[] = [
    {
      netUid: 64,
      name: "Chutes",
      endpoint: "https://llm.chutes.ai/v1/chat/completions",
      status: sn64Disabled ? "UNAVAILABLE" : "SNAPSHOT_REPLAY",
      httpStatus: sn64Disabled ? null : 200,
      latencyMs: sn64Disabled ? 0 : 2434,
      actualCostUsd: 0,
      payloadSha256: sn64Disabled ? null : scenario.recordedRawSha256.sn64,
      role: sn64Disabled
        ? "Disabled via Toggle Ablation (cannot extract screenshot claim)"
        : "Recorded OCR/claim trace (0 live calls)",
    },
    {
      netUid: 22,
      name: "Desearch",
      endpoint: "https://api.desearch.ai/web",
      status: sn22Disabled ? "UNAVAILABLE" : "SNAPSHOT_REPLAY",
      httpStatus: sn22Disabled ? null : 200,
      latencyMs: sn22Disabled ? 0 : 3543,
      actualCostUsd: 0,
      payloadSha256: sn22Disabled ? null : scenario.recordedRawSha256.sn22,
      role: sn22Disabled
        ? "Disabled via Toggle Ablation (primary source lookup suppressed)"
        : "Recorded primary-source discovery trace (0 live calls)",
    },
    {
      netUid: 13,
      name: "Data Universe OnDemand",
      endpoint: "https://constellation.api.cloud.macrocosmos.ai/sn13.v1.Sn13Service/OnDemandData",
      status: sn13Disabled ? "UNAVAILABLE" : "SNAPSHOT_REPLAY",
      httpStatus: sn13Disabled ? null : 200,
      latencyMs: sn13Disabled ? 0 : 9610,
      actualCostUsd: 0,
      payloadSha256: sn13Disabled ? null : scenario.recordedRawSha256.sn13,
      role: sn13Disabled
        ? "Disabled via Toggle Ablation (spread context omitted, verdict unaffected)"
        : "Recorded X spread context trace (0 live calls)",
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
    verdict: sn64Disabled ? ("UNVERIFIED" as const) : evaluation.verdict,
    verdictReason: sn64Disabled
      ? "Fail-closed: SN64 Chutes OCR extraction toggled off in ablation."
      : evaluation.verdictReason,
    claim,
    officialClaim: sn64Disabled ? null : evaluation.officialClaim,
    fieldDiffs: evaluation.fieldDiffs,
    sourceProof: sn64Disabled ? null : evaluation.sourceProof,
    spread,
    mediaSignals: scenario.mediaSignals,
    subnetTrace,
  };

  return ProofReceiptSchema.parse({
    ...receiptBody,
    receiptHash: computeReceiptHash(receiptBody),
    generatedAtUtc: new Date().toISOString(),
  });
}
