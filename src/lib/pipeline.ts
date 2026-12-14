import { createHash } from "node:crypto";
import { fetchOfficialSource, isAllowlistedUrl } from "./allowlist";
import { inspectMediaBuffer } from "./media-forensics";
import { computeReceiptHash, evaluateClaim, type SourceVerificationInput } from "./rule-engine";
import {
  ProofReceiptSchema,
  type ClaimFields,
  type MediaSignals,
  type ProofReceipt,
  type SpreadContext,
  type SubnetTraceEntry,
} from "./schemas";
import { runSnapshotReplay, type SnapshotScenario } from "./snapshots";
import { fetchSpreadWithSn13 } from "./subnets/sn13-macrocosmos";
import { searchOfficialSourcesWithSn22 } from "./subnets/sn22-desearch";
import { extractClaimWithSn64, summarizeWithSn64 } from "./subnets/sn64-chutes";

export interface VerificationPipelineInput {
  mode: "SNAPSHOT" | "LIVE";
  snapshotId?: SnapshotScenario["id"];
  claimText?: string;
  imageBase64?: string;
  officialUrlHint?: string;
  claimOverride?: Partial<ClaimFields>;
  disabledSubnets?: number[];
  byok?: {
    chutesApiKey?: string;
    desearchApiKey?: string;
    macrocosmosApiKey?: string;
  };
}

function decodeBase64Image(raw: string): {
  bytes: Uint8Array;
  dataUrl: string;
} {
  const trimmed = raw.trim();
  const dataUrlMatch = trimmed.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/i);
  const b64 = dataUrlMatch ? dataUrlMatch[2] : trimmed;
  const bytes = new Uint8Array(Buffer.from(b64, "base64"));
  const media = inspectMediaBuffer(bytes);
  const mime =
    media.format === "PNG"
      ? "image/png"
      : media.format === "JPEG"
        ? "image/jpeg"
        : "image/webp";
  return {
    bytes,
    dataUrl: `data:${mime};base64,${b64}`,
  };
}

export function buildPipelineCacheKey(input: VerificationPipelineInput): string {
  const payload = JSON.stringify({
    claimText: input.claimText?.trim() ?? "",
    imageSha: input.imageBase64
      ? createHash("sha256").update(input.imageBase64).digest("hex")
      : "",
    officialUrlHint: input.officialUrlHint?.trim() ?? "",
    claimOverride: input.claimOverride ?? null,
    disabledSubnets: [...(input.disabledSubnets ?? [])].sort((a, b) => a - b),
  });
  return `refract:cache:receipt:${createHash("sha256").update(payload).digest("hex")}`;
}

export async function runVerificationPipeline(
  input: VerificationPipelineInput
): Promise<{ receipt: ProofReceipt; totalCostUsd: number }> {
  if (input.mode === "SNAPSHOT") {
    const receipt = runSnapshotReplay({
      snapshotId: input.snapshotId ?? "binance_chr_btc_verified",
      claimOverride: input.claimOverride,
      disabledSubnets: input.disabledSubnets,
    });
    return { receipt, totalCostUsd: 0 };
  }

  const disabled = new Set(input.disabledSubnets ?? []);
  let mediaSignals: MediaSignals = {
    status: "UNKNOWN",
    format: "UNKNOWN",
    byteLength: 0,
    softwareTags: [],
    hasExif: false,
    hasC2pa: false,
    note: "Text-only verification input; no image container supplied.",
  };
  let imageDataUrl: string | undefined;

  if (input.imageBase64) {
    const decoded = decodeBase64Image(input.imageBase64);
    mediaSignals = inspectMediaBuffer(decoded.bytes);
    imageDataUrl = decoded.dataUrl;
  }

  const traces: SubnetTraceEntry[] = [];
  let totalCostUsd = 0;

  let claim: ClaimFields = {
    exchange: "UNKNOWN",
    asset: "UNKNOWN",
    pair: null,
    scope: "UNKNOWN",
    action: "UNKNOWN",
    effectiveDate: null,
    quote: input.claimText?.trim() || "No claim text extracted",
  };

  if (disabled.has(64) && !input.claimOverride) {
    traces.push({
      netUid: 64,
      name: "Chutes",
      endpoint: "https://llm.chutes.ai/v1/chat/completions",
      status: "UNAVAILABLE",
      httpStatus: null,
      latencyMs: 0,
      actualCostUsd: 0,
      payloadSha256: null,
      role: "Disabled via Toggle Ablation",
    });

    const receiptBody = {
      receiptVersion: "1.0" as const,
      mode: "LIVE" as const,
      verdict: "UNVERIFIED" as const,
      verdictReason:
        "Fail-closed: SN64 Chutes OCR extraction is disabled via ablation toggle.",
      claim,
      officialClaim: null,
      fieldDiffs: [
        {
          field: "exchange" as const,
          claimedValue: null,
          officialValue: null,
          status: "MISSING" as const,
        },
      ],
      sourceProof: null,
      spread: {
        status: "UNAVAILABLE" as const,
        sampleSizeN: 0,
        firstSeenUtc: null,
        earliestPosts: [],
      },
      mediaSignals,
      subnetTrace: traces,
    };

    return {
      receipt: ProofReceiptSchema.parse({
        ...receiptBody,
        receiptHash: computeReceiptHash(receiptBody),
        generatedAtUtc: new Date().toISOString(),
      }),
      totalCostUsd: 0,
    };
  }

  if (input.claimOverride && Object.keys(input.claimOverride).length >= 5) {
    claim = { ...claim, ...input.claimOverride };
    traces.push({
      netUid: 64,
      name: "Chutes",
      endpoint: "https://llm.chutes.ai/v1/chat/completions",
      status: "LOCAL_RULE",
      httpStatus: null,
      latencyMs: 0,
      actualCostUsd: 0,
      payloadSha256: null,
      role: "Using edited/pre-extracted OCR claim fields (0 live calls)",
    });
  } else {
    const sn64Res = await extractClaimWithSn64({
      imageDataUrl,
      claimText: input.claimText,
      apiKey: input.byok?.chutesApiKey,
    });
    claim = { ...sn64Res.claim, ...(input.claimOverride ?? {}) };
    totalCostUsd += sn64Res.trace.actualCostUsd ?? 0;
    traces.push(sn64Res.trace);
  }

  // Run SN13 social spread check in parallel with official source lookup
  const spreadPromise = disabled.has(13)
    ? Promise.resolve<{ spread: SpreadContext; trace: SubnetTraceEntry }>({
        spread: {
          status: "UNAVAILABLE",
          sampleSizeN: 0,
          firstSeenUtc: null,
          earliestPosts: [],
        },
        trace: {
          netUid: 13,
          name: "Data Universe OnDemand",
          endpoint:
            "https://constellation.api.cloud.macrocosmos.ai/sn13.v1.Sn13Service/OnDemandData",
          status: "UNAVAILABLE",
          httpStatus: null,
          latencyMs: 0,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Disabled via Toggle Ablation",
        },
      })
    : fetchSpreadWithSn13({
        keywords: [
          `${claim.exchange} ${claim.asset}`.trim(),
          claim.pair ?? claim.asset,
        ],
        apiKey: input.byok?.macrocosmosApiKey,
      });

  let candidateUrl: string | null =
    input.officialUrlHint && isAllowlistedUrl(input.officialUrlHint)
      ? input.officialUrlHint
      : null;

  if (disabled.has(22)) {
    candidateUrl = null;
    traces.push({
      netUid: 22,
      name: "Desearch",
      endpoint: "https://api.desearch.ai/web",
      status: "UNAVAILABLE",
      httpStatus: null,
      latencyMs: 0,
      actualCostUsd: 0,
      payloadSha256: null,
      role: "Disabled via Toggle Ablation (primary source discovery off)",
    });
  } else if (!candidateUrl) {
    const sn22Res = await searchOfficialSourcesWithSn22({
      claim,
      apiKey: input.byok?.desearchApiKey,
    });
    totalCostUsd += sn22Res.trace.actualCostUsd ?? 0;
    traces.push(sn22Res.trace);
    candidateUrl = sn22Res.hits[0]?.link ?? null;
  } else {
    traces.push({
      netUid: 22,
      name: "Desearch",
      endpoint: "https://api.desearch.ai/web",
      status: "LOCAL_RULE",
      httpStatus: null,
      latencyMs: 0,
      actualCostUsd: 0,
      payloadSha256: null,
      role: "Explicit allowlisted primary URL hint provided",
    });
  }

  let sourceRecord: SourceVerificationInput | null = null;
  if (candidateUrl) {
    try {
      const fetched = await fetchOfficialSource(candidateUrl);
      sourceRecord = {
        officialUrl: fetched.officialUrl,
        domain: fetched.domain,
        publishedUtc: fetched.publishedUtc,
        title: fetched.title,
        bodyText: fetched.bodyText,
        fetchedVia: fetched.fetchedVia,
      };
    } catch {
      sourceRecord = null;
    }
  }

  const evaluation = evaluateClaim(claim, sourceRecord);

  // Optionally enrich summary strictly bound to citations without overriding verdict
  let finalReason = evaluation.verdictReason;
  if (!disabled.has(64) && sourceRecord && evaluation.sourceProof) {
    const sum = await summarizeWithSn64({
      verdict: evaluation.verdict,
      verdictReason: evaluation.verdictReason,
      decisiveClause: evaluation.sourceProof.decisiveClause,
      officialUrl: evaluation.sourceProof.officialUrl,
      apiKey: input.byok?.chutesApiKey,
    });
    totalCostUsd += sum.costUsd;
    if (sum.summary) {
      finalReason = sum.summary;
    }
  }

  traces.push({
    netUid: null,
    name: "Deterministic Rule Engine",
    endpoint: "local://rule-engine/evaluateClaim",
    status: "LOCAL_RULE",
    httpStatus: null,
    latencyMs: 1,
    actualCostUsd: 0,
    payloadSha256: null,
    role: "Fail-closed primary-source comparator",
  });

  const spreadResult = await spreadPromise;
  totalCostUsd += spreadResult.trace.actualCostUsd ?? 0;
  traces.push(spreadResult.trace);

  const receiptBody = {
    receiptVersion: "1.0" as const,
    mode: "LIVE" as const,
    verdict: evaluation.verdict,
    verdictReason: finalReason,
    claim,
    officialClaim: evaluation.officialClaim,
    fieldDiffs: evaluation.fieldDiffs,
    sourceProof: evaluation.sourceProof,
    spread: spreadResult.spread,
    mediaSignals,
    subnetTrace: traces,
  };

  return {
    receipt: ProofReceiptSchema.parse({
      ...receiptBody,
      receiptHash: computeReceiptHash(receiptBody),
      generatedAtUtc: new Date().toISOString(),
    }),
    totalCostUsd: Number(totalCostUsd.toFixed(6)),
  };
}
