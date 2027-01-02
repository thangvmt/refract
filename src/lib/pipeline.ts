import { createHash } from "node:crypto";
import { fetchOfficialSource, isAllowlistedUrl, isPrimaryAnnouncementPath } from "./allowlist";
import { fetchFinneyBlockAnchor, SN19_BLOCKMACHINE_RPC_URL, FINNEY_RPC_URL } from "./finney-anchor";
import { inspectMediaBuffer } from "./media-forensics";
import {
  hasStrongTitleQuoteOverlap,
  queryDirectOfficialFeeds,
  SUPERSEDING_FEED_TITLE_RE,
  type DirectFeedCandidate,
} from "./official-feeds";
import {
  computeReceiptHash,
  detectClaimMarketClass,
  detectMarketClass,
  detectPerpSettlementCurrency,
  detectQuoteSemanticContradiction,
  evaluateClaim,
  extractOfficialFieldsFromText,
  isPayoutOrPrivateRevenueClaim,
  normalizeExchange,
  parseClaimAssets,
  parseClaimPairs,
  textMatchesAnyClaimAsset,
  type SourceVerificationInput,
} from "./rule-engine";

const QUOTE_ONLY_ASSETS = new Set([
  "USDT", "USDC", "USD", "FDUSD", "BTC", "ETH", "BNB", "TRY", "EUR", "KRW",
]);
import {
  ProofReceiptSchema,
  type ClaimFields,
  type MediaSignals,
  type ProofReceipt,
  type SpreadContext,
  type SubnetTraceEntry,
} from "./schemas";
import { runSnapshotReplay, type SnapshotScenario } from "./snapshots";
import { buildSn13Keywords, fetchSpreadWithSn13 } from "./subnets/sn13-macrocosmos";
import { searchOfficialSourcesWithSn22 } from "./subnets/sn22-desearch";
import { auditClaimWithSn28 } from "./subnets/sn28-saygm";
import {
  adjudicateClaimWithSn64,
  extractClaimWithSn64,
  isVerbatimQuoteInSource,
  summarizeWithSn64,
} from "./subnets/sn64-chutes";

export interface VerificationPipelineInput {
  mode: "SNAPSHOT" | "LIVE";
  snapshotId?: SnapshotScenario["id"];
  claimText?: string;
  imageBase64?: string;
  officialUrlHint?: string;
  claimOverride?: Partial<ClaimFields>;
  disabledSubnets?: number[];
  keepDirectFeedsWhenSn22Disabled?: boolean;
  deferSpread?: boolean;
  finneyAnchorFn?: typeof fetchFinneyBlockAnchor;
  sn64ExtractFn?: typeof extractClaimWithSn64;
  sn64AdjudicateFn?: typeof adjudicateClaimWithSn64;
  directFeedsFn?: typeof queryDirectOfficialFeeds;
  sn22SearchFn?: typeof searchOfficialSourcesWithSn22;
  sn28AuditFn?: typeof auditClaimWithSn28;
  sourceFetchFn?: typeof fetchOfficialSource;
  byokOnly?: boolean;
  byok?: {
    chutesApiKey?: string;
    desearchApiKey?: string;
    macrocosmosApiKey?: string;
    saygmApiKey?: string;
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

export const PIPELINE_CACHE_VERSION = "v4.0.3";

function parseCurrencyToken(raw: string): { display: string; value: number } | null {
  const m = raw.trim().match(/^\$\s*([\d,]+(?:\.\d+)?)\s*(k|m|b|million|billion|thousand)?$/i);
  if (!m) return null;
  const num = Number(m[1].replace(/,/g, ""));
  if (!Number.isFinite(num) || num <= 0) return null;
  const unit = (m[2] ?? "").toLowerCase();
  const mult =
    unit === "b" || unit === "billion"
      ? 1_000_000_000
      : unit === "m" || unit === "million"
        ? 1_000_000
        : unit === "k" || unit === "thousand"
          ? 1_000
          : 1;
  return { display: raw.trim(), value: Math.round(num * mult * 100) / 100 };
}

function extractDollarAmounts(text: string): Array<{ display: string; value: number }> {
  const re = /\$\s*[\d,]+(?:\.\d+)?(?:\s*(?:billion|million|thousand|[kmb]))?\b/gi;
  const out: Array<{ display: string; value: number }> = [];
  for (const m of text.matchAll(re)) {
    const parsed = parseCurrencyToken(m[0]);
    if (parsed) out.push(parsed);
  }
  return out;
}

function allClaimedAmountsPresentInSource(claimQuote: string, sourceText: string): {
  ok: boolean;
  missingClaimDisplay: string | null;
  officialDisplay: string | null;
} {
  const claimed = extractDollarAmounts(claimQuote);
  if (claimed.length === 0) {
    return { ok: true, missingClaimDisplay: null, officialDisplay: null };
  }
  const official = extractDollarAmounts(sourceText);
  const officialValues = new Set(official.map((a) => a.value));
  for (const c of claimed) {
    if (!officialValues.has(c.value)) {
      return {
        ok: false,
        missingClaimDisplay: c.display,
        officialDisplay: official[0]?.display ?? null,
      };
    }
  }
  return { ok: true, missingClaimDisplay: null, officialDisplay: official[0]?.display ?? null };
}

export function buildPipelineCacheKey(input: VerificationPipelineInput): string {
  const payload = JSON.stringify({
    version: PIPELINE_CACHE_VERSION,
    claimText: input.claimText?.trim() ?? "",
    imageSha: input.imageBase64
      ? createHash("sha256").update(input.imageBase64).digest("hex")
      : "",
    officialUrlHint: input.officialUrlHint?.trim() ?? "",
    claimOverride: input.claimOverride ?? null,
    disabledSubnets: [...(input.disabledSubnets ?? [])].sort((a, b) => a - b),
    keepDirectFeedsWhenSn22Disabled: Boolean(input.keepDirectFeedsWhenSn22Disabled),
    ...(input.deferSpread ? { deferSpread: true } : {}),
  });
  return `refract:cache:receipt:${PIPELINE_CACHE_VERSION}:${createHash("sha256").update(payload).digest("hex")}`;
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

  const allowServerEnvKey = !input.byokOnly;

  if (disabled.has(64) || (input.byokOnly && !input.byok?.chutesApiKey?.trim() && !(input.claimOverride && Object.keys(input.claimOverride).length >= 5))) {
    traces.push({
      netUid: 64,
      name: "Chutes",
      endpoint: "https://llm.chutes.ai/v1/chat/completions",
      status: "UNAVAILABLE",
      httpStatus: null,
      latencyMs: 0,
      actualCostUsd: 0,
      payloadSha256: null,
      role: disabled.has(64)
        ? "Disabled via Toggle Ablation"
        : "BYOK requires user-supplied CHUTES_API_KEY (server env key isolated)",
    });

    const receiptBody = {
      receiptVersion: "1.0" as const,
      mode: "LIVE" as const,
      verdict: "UNVERIFIED" as const,
      verdictReason: disabled.has(64)
        ? "Fail-closed: SN64 Chutes OCR extraction is disabled via ablation toggle."
        : "Fail-closed: BYOK mode requires a valid CHUTES_API_KEY; server keys are isolated.",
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
    const sn64Res = await (input.sn64ExtractFn ?? extractClaimWithSn64)({
      imageDataUrl,
      claimText: input.claimText,
      apiKey: input.byok?.chutesApiKey,
      allowServerEnvKey,
    });
    claim = { ...sn64Res.claim, ...(input.claimOverride ?? {}) };
    totalCostUsd += sn64Res.trace.actualCostUsd ?? 0;
    traces.push(sn64Res.trace);
  }

  // Run SN19 Blockmachine Finney block anchor & SN13 social spread check in parallel with official source lookup
  const finneyAnchorPromise = disabled.has(19)
    ? Promise.resolve(null)
    : (input.finneyAnchorFn ?? fetchFinneyBlockAnchor)();

  // Short-circuit private creator payout/revenue dashboards before querying public exchange or SEC feeds
  const isPayoutScreenshot =
    !input.officialUrlHint && isPayoutOrPrivateRevenueClaim(claim);
  if (isPayoutScreenshot) {
    const finneyAnchor = await finneyAnchorPromise;
    traces.push({
      netUid: null,
      name: "Deterministic Rule Engine",
      endpoint: "local://rule-engine/payout-route",
      status: "LOCAL_RULE",
      httpStatus: null,
      latencyMs: 1,
      actualCostUsd: 0,
      payloadSha256: null,
      role: "Detected private payout/revenue screenshot; skipped public exchange/SEC lookup (route to Prove My Payout DKIM tab)",
    });
    if (disabled.has(19)) {
      traces.push({
        netUid: 19,
        name: "Blockmachine Finney RPC",
        endpoint: SN19_BLOCKMACHINE_RPC_URL,
        status: "UNAVAILABLE",
        httpStatus: null,
        latencyMs: 0,
        actualCostUsd: 0,
        payloadSha256: null,
        role: "SN19 disabled via Toggle Ablation",
      });
    } else if (finneyAnchor?.rpcProvider === "SN19_BLOCKMACHINE") {
      traces.push({
        netUid: 19,
        name: "Blockmachine Finney RPC",
        endpoint: SN19_BLOCKMACHINE_RPC_URL,
        status: "LIVE_SUBNET",
        httpStatus: 200,
        latencyMs: finneyAnchor.latencyMs ?? 0,
        actualCostUsd: 0,
        payloadSha256: finneyAnchor.blockHash.slice(2),
        role: `Decentralized Finney block #${finneyAnchor.blockNumber} timestamp anchor`,
      });
    } else if (finneyAnchor) {
      traces.push({
        netUid: null,
        name: "Opentensor Finney RPC",
        endpoint: FINNEY_RPC_URL,
        status: "LOCAL_RULE",
        httpStatus: 200,
        latencyMs: finneyAnchor.latencyMs ?? 0,
        actualCostUsd: 0,
        payloadSha256: finneyAnchor.blockHash.slice(2),
        role: `Fallback Finney block #${finneyAnchor.blockNumber} timestamp anchor`,
      });
    }
    const receiptBody = {
      receiptVersion: "1.0" as const,
      mode: "LIVE" as const,
      verdict: "UNVERIFIED" as const,
      verdictReason:
        "Unverified (private payout screenshot): creator payout dashboards have no public primary source and can be edited via browser DevTools. Switch to Prove My Payout and upload the DKIM-signed .eml email from X or Stripe.",
      claim,
      officialClaim: null,
      fieldDiffs: [
        {
          field: "exchange" as const,
          claimedValue: claim.exchange,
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
      finneyAnchor: finneyAnchor ?? null,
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
  const claimedPairsForLookup = parseClaimPairs(claim.pair, claim.pairs).validPairs;
  const parsedAssets = parseClaimAssets(claim.asset);
  const nonQuoteClaimAssets = parsedAssets.filter(
    (a) => !QUOTE_ONLY_ASSETS.has(a.toUpperCase())
  );
  const pairBaseAssetsForLookup = Array.from(
    new Set(
      claimedPairsForLookup
        .map((p) => p.split("/")[0]?.trim().toUpperCase() ?? "")
        .filter((b) => b.length >= 2 && !QUOTE_ONLY_ASSETS.has(b))
    )
  );
  const primaryAssetForSn13 =
    nonQuoteClaimAssets[0] ?? pairBaseAssetsForLookup[0] ?? parsedAssets[0] ?? claim.asset;
  const lookupClaim: ClaimFields =
    nonQuoteClaimAssets.length === 0 && pairBaseAssetsForLookup.length > 0
      ? { ...claim, asset: pairBaseAssetsForLookup[0] }
      : claim;
  const sn13Keywords = buildSn13Keywords(claim.exchange, primaryAssetForSn13, claim.pair);

  const spreadPromise =
    disabled.has(13) || input.deferSpread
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
            role: disabled.has(13)
              ? "Disabled via Toggle Ablation"
              : "Deferred to non-blocking async /api/spread endpoint",
          },
        })
      : fetchSpreadWithSn13({
          keywords: sn13Keywords,
          relevanceContext: {
            exchange: claim.exchange,
            asset: primaryAssetForSn13,
            pair: claim.pair,
          },
          apiKey: input.byok?.macrocosmosApiKey,
          allowServerEnvKey,
        });

  const candidateUrls: string[] = [];
  const urlOrigins = new Map<
    string,
    Set<"DIRECT_OFFICIAL_FEED" | "SN22_DESEARCH" | "URL_HINT">
  >();
  const registerUrl = (
    url: string,
    origin: "DIRECT_OFFICIAL_FEED" | "SN22_DESEARCH" | "URL_HINT"
  ) => {
    if (!candidateUrls.includes(url)) {
      candidateUrls.push(url);
    }
    const set = urlOrigins.get(url) ?? new Set();
    set.add(origin);
    urlOrigins.set(url, set);
  };
  if (input.officialUrlHint && isAllowlistedUrl(input.officialUrlHint)) {
    registerUrl(input.officialUrlHint, "URL_HINT");
  }

  let directFeedTraceIdx = -1;
  let sn22TraceIdx = -1;
  let queriedDirectFeeds = false;
  let directFeedCandidates: DirectFeedCandidate[] = [];
  const sn22HitTitles = new Map<string, string>();

  if (disabled.has(22)) {
    if (input.keepDirectFeedsWhenSn22Disabled && candidateUrls.length === 0) {
      queriedDirectFeeds = true;
      const directFeedRes = await (input.directFeedsFn ?? queryDirectOfficialFeeds)({
        claim: lookupClaim,
      }).catch(() => null);
      if (directFeedRes) {
        directFeedTraceIdx = traces.length;
        traces.push(directFeedRes.trace);
        directFeedCandidates = directFeedRes.candidates ?? [];
        for (const directUrl of directFeedRes.urls) {
          registerUrl(directUrl, "DIRECT_OFFICIAL_FEED");
        }
      }
    }
    sn22TraceIdx = traces.length;
    traces.push({
      netUid: 22,
      name: "Desearch",
      endpoint: "https://api.desearch.ai/web",
      status: "UNAVAILABLE",
      httpStatus: null,
      latencyMs: 0,
      actualCostUsd: 0,
      payloadSha256: null,
      role: input.keepDirectFeedsWhenSn22Disabled
        ? "Disabled via isolated SN22 ablation (Direct Official Feeds kept on)"
        : "Disabled via Toggle Ablation (primary source discovery off)",
    });
  } else if (candidateUrls.length === 0) {
    queriedDirectFeeds = true;
    const [directFeedRes, sn22Res] = await Promise.all([
      (input.directFeedsFn ?? queryDirectOfficialFeeds)({ claim: lookupClaim }).catch(() => null),
      (input.sn22SearchFn ?? searchOfficialSourcesWithSn22)({
        claim: lookupClaim,
        apiKey: input.byok?.desearchApiKey,
        allowServerEnvKey,
      }),
    ]);
    if (directFeedRes) {
      directFeedTraceIdx = traces.length;
      traces.push(directFeedRes.trace);
      directFeedCandidates = directFeedRes.candidates ?? [];
      for (const directUrl of directFeedRes.urls) {
        registerUrl(directUrl, "DIRECT_OFFICIAL_FEED");
      }
    }
    totalCostUsd += sn22Res.trace.actualCostUsd ?? 0;
    sn22TraceIdx = traces.length;
    traces.push(sn22Res.trace);
    for (const hit of sn22Res.hits.slice(0, 6)) {
      const normalizedHitUrl = hit.link.replace(
        /^(https:\/\/announcements\.bybit\.com)\/(?!en(?:-US)?\/)[a-z]{2}(?:-[A-Za-z]{2,4})?(\/article\/)/i,
        "$1/en$2"
      );
      if (isPrimaryAnnouncementPath(normalizedHitUrl)) {
        registerUrl(normalizedHitUrl, "SN22_DESEARCH");
        if (hit.title) {
          sn22HitTitles.set(normalizedHitUrl, hit.title);
        }
      }
    }
  } else {
    sn22TraceIdx = traces.length;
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
  let pipelineEvaluation: ReturnType<typeof evaluateClaim> | null = null;
  if (candidateUrls.length > 0) {
    const assetTokens = parseClaimAssets(claim.asset)
      .map((a) => a.replace(/[^A-Za-z0-9]/g, ""))
      .filter((a) => a.length >= 2);
    const fallbackAssetToken = claim.asset.trim().replace(/[^A-Za-z0-9]/g, "");
    const rawEffectiveTokens =
      assetTokens.length > 0
        ? assetTokens
        : fallbackAssetToken &&
            fallbackAssetToken.toUpperCase() !== "UNKNOWN" &&
            fallbackAssetToken.toUpperCase() !== "CRYPTO"
          ? [fallbackAssetToken]
          : [];
    const claimedPairList = parseClaimPairs(claim.pair, claim.pairs).validPairs;
    const onlyQuoteTokens =
      rawEffectiveTokens.length > 0 &&
      rawEffectiveTokens.every((tok) => QUOTE_ONLY_ASSETS.has(tok.toUpperCase()));
    const effectiveAssetTokens =
      onlyQuoteTokens && pairBaseAssetsForLookup.length > 0
        ? pairBaseAssetsForLookup
        : rawEffectiveTokens;
    const claimMarketClass = detectClaimMarketClass(lookupClaim);
    const pairSymbol = claim.pair ? claim.pair.replace("/", "") : null;
    const quoteTerms = (claim.quote.match(/\b[A-Za-z0-9-]{4,20}\b/g) ?? [])
      .map((t) => t.toLowerCase())
      .filter(
        (t) =>
          ![
            "this",
            "that",
            "will",
            "from",
            "with",
            "following",
            "trading",
            "binance",
            "coinbase",
            "bybit",
            "cftc",
            "press",
            "release",
            "announce",
            "announcement",
          ].includes(t)
      )
      .slice(0, 6);

    const scoreCandidate = (
      rec: SourceVerificationInput
    ): {
      score: number;
      penalized: boolean;
      matchesAsset: boolean;
      marketClassMismatch: boolean;
      isHistoricalMismatch: boolean;
      dateMatched: boolean;
    } => {
      const titleUrl = `${rec.title} ${rec.officialUrl}`.toLowerCase();
      const hay = `${rec.title} ${rec.bodyText} ${rec.officialUrl}`.toLowerCase();
      const strongTitleOverlap = hasStrongTitleQuoteOverlap(rec.title, claim.quote);
      const matchesAsset =
        strongTitleOverlap ||
        (effectiveAssetTokens.length > 0
          ? textMatchesAnyClaimAsset(
              `${rec.title} ${rec.bodyText}`,
              effectiveAssetTokens,
              claimedPairList
            )
          : claim.action === "REGULATORY_ACTION");
      const officialParsed = extractOfficialFieldsFromText(
        rec,
        effectiveAssetTokens[0],
        claimedPairList
      );
      const officialMarketClass = detectMarketClass(
        rec.title,
        rec.bodyText,
        officialParsed.officialClaim.scope,
        officialParsed.officialClaim.action
      );
      const perpSettlementMismatch =
        claimMarketClass === "PERP_FUTURES" &&
        officialMarketClass === "PERP_FUTURES" &&
        (() => {
          const claimSet = detectPerpSettlementCurrency(
            `${claim.quote} ${claim.pair ?? ""}`,
            claimedPairList
          );
          const offSet = detectPerpSettlementCurrency(
            `${rec.title} ${rec.bodyText}`,
            officialParsed.detectedPairs
          );
          return claimSet !== "UNKNOWN" && offSet !== "UNKNOWN" && claimSet !== offSet;
        })();
      const marketClassMismatch =
        (claimMarketClass === "SPOT" && officialMarketClass === "PERP_FUTURES") ||
        (claimMarketClass === "PERP_FUTURES" && officialMarketClass === "SPOT") ||
        (claimMarketClass === "SPOT" && officialMarketClass === "MARGIN") ||
        (claimMarketClass === "MARGIN" && officialMarketClass === "SPOT") ||
        (claimMarketClass === "PERP_FUTURES" && officialMarketClass === "MARGIN") ||
        (claimMarketClass === "MARGIN" && officialMarketClass === "PERP_FUTURES") ||
        (claimMarketClass === "SPOT" && officialMarketClass === "LOANS_COLLATERAL") ||
        (claimMarketClass === "LOANS_COLLATERAL" && officialMarketClass === "SPOT") ||
        (claimMarketClass === "PERP_FUTURES" && officialMarketClass === "LOANS_COLLATERAL") ||
        (claimMarketClass === "LOANS_COLLATERAL" && officialMarketClass === "PERP_FUTURES") ||
        (officialMarketClass === "EARN_STAKING" && claimMarketClass !== "EARN_STAKING") ||
        perpSettlementMismatch;
      const officialDate = officialParsed.officialClaim.effectiveDate;
      const dateMatched =
        Boolean(claim.effectiveDate) &&
        officialDate !== null &&
        officialDate === claim.effectiveDate;
      const isOppositeActionCandidate =
        !dateMatched &&
        ((claim.action === "LISTING" &&
          (officialParsed.officialClaim.action === "DELISTING" ||
            officialParsed.officialClaim.action === "PAIR_REMOVAL" ||
            officialParsed.officialClaim.action === "TRADING_HALT")) ||
          ((claim.action === "DELISTING" ||
            claim.action === "PAIR_REMOVAL" ||
            claim.action === "TRADING_HALT") &&
            officialParsed.officialClaim.action === "LISTING"));
      const dateDaysApart =
        claim.effectiveDate && officialDate
          ? Math.abs(
              Date.parse(`${claim.effectiveDate}T00:00:00Z`) -
                Date.parse(`${officialDate}T00:00:00Z`)
            ) / 86_400_000
          : 0;
      const isHistoricalMismatch = Number.isFinite(dateDaysApart) && dateDaysApart > 365;
      const hasActionNoticeVerb = /\b(?:list|listing|delist|delisting|removal of spot|remove and cease)\b/i.test(
        rec.title
      );
      const claimMentionsPromoOrMargin =
        /\b(?:zero[- ]?fees?|promotion|stake|staking|(?:\d+(?:\.\d+)?%\s*apr|earn\s+apr|staking\s+apr)|simple earn|copy trading|airdrop|campaign|vip loan|margin|loans?|flexible loans?|collateral|share|rewards?|competition|tournament|voucher|bonus|yield|hold|activity|festival|warning|caution|maintenance|upgrade)\b/i.test(
          claim.quote
        );
      const isPromoOrMarginTitle =
        (!claimMentionsPromoOrMargin &&
          /\b(?:zero[- ]?fees?|promotion|stake|staking|(?:\d+(?:\.\d+)?%\s*apr|earn\s+apr|staking\s+apr)|simple earn|copy trading|airdrop|campaign|vip loan)\b/i.test(
            titleUrl
          )) ||
        (/\bmargin\b/i.test(titleUrl) && !claimMentionsPromoOrMargin && !hasActionNoticeVerb) ||
        (/\b(?:risk limit|funding rate|tick size|collateral and lending|network upgrade|maintenance update)\b/i.test(
          titleUrl
        ) &&
          !/\b(?:risk limit|funding rate|tick size|collateral|maintenance|upgrade)\b/i.test(claim.quote));

      let score = 0;
      if (effectiveAssetTokens.length > 0 && matchesAsset) {
        score += 10;
      }
      if (strongTitleOverlap) {
        score += 14;
      }
      if (pairSymbol && hay.includes(pairSymbol.toLowerCase())) {
        score += 8;
      }
      if (claim.pair && hay.includes(claim.pair.toLowerCase())) {
        score += 8;
      }
      if (dateMatched) {
        score += 12;
      } else if (claim.effectiveDate && hay.includes(claim.effectiveDate)) {
        score += 7;
      }
      if (isHistoricalMismatch) {
        score -= 20;
      }
      if (
        /\b(?:list|listing|delist|delisting|removal of spot|remove and cease|halt|suspend|press release)\b/i.test(
          rec.title
        )
      ) {
        score += 6;
      }
      if (
        claim.action !== "UNKNOWN" &&
        officialParsed.officialClaim.action === claim.action
      ) {
        score += 6;
      }
      if (
        (claimMarketClass === "SPOT" ||
          claimMarketClass === "PERP_FUTURES" ||
          claimMarketClass === "MARGIN" ||
          claimMarketClass === "LOANS_COLLATERAL") &&
        officialMarketClass === claimMarketClass
      ) {
        score += 8;
      } else if (marketClassMismatch) {
        score -= 20;
      }
      for (const term of quoteTerms) {
        if (hay.includes(term)) score += 2;
      }
      if (isPromoOrMarginTitle) {
        score -= 15;
      }
      if (isOppositeActionCandidate) {
        score -= 12;
      }
      if (rec.title.length > 15 && !rec.title.toLowerCase().includes("home")) {
        score += 1;
      }
      return {
        score,
        penalized:
          isPromoOrMarginTitle ||
          isHistoricalMismatch ||
          marketClassMismatch ||
          isOppositeActionCandidate,
        matchesAsset,
        marketClassMismatch,
        isHistoricalMismatch,
        dateMatched,
      };
    };

    const fetchOfficial = input.sourceFetchFn ?? fetchOfficialSource;
    const fetchedRecords = new Map<string, SourceVerificationInput>();
    let bestScore = -999;
    let bestContradictionRecord: SourceVerificationInput | null = null;
    let bestContradictionScore = -999;
    const normalizedHintUrl =
      input.officialUrlHint && isAllowlistedUrl(input.officialUrlHint)
        ? input.officialUrlHint.trim()
        : null;
    for (const url of candidateUrls) {
      if (!isPrimaryAnnouncementPath(url)) continue;
      try {
        const fetched = await fetchOfficial(url);
        const rec: SourceVerificationInput = {
          officialUrl: fetched.officialUrl,
          domain: fetched.domain,
          publishedUtc: fetched.publishedUtc,
          title: fetched.title,
          bodyText: fetched.bodyText,
          fetchedVia: fetched.fetchedVia,
        };
        fetchedRecords.set(url, rec);
        fetchedRecords.set(rec.officialUrl, rec);
        const {
          score: sc,
          penalized,
          matchesAsset,
          marketClassMismatch,
          isHistoricalMismatch,
          dateMatched,
        } = scoreCandidate(rec);
        const sameExchangeAsClaim =
          claim.exchange === "UNKNOWN" ||
          normalizeExchange(claim.exchange) === normalizeExchange(rec.domain);
        const isExplicitHint = normalizedHintUrl !== null && url.trim() === normalizedHintUrl;
        const isUnrelatedDateLoans = (() => {
          const offParsed = extractOfficialFieldsFromText(
            rec,
            effectiveAssetTokens[0],
            claimedPairList
          );
          const offMc = detectMarketClass(
            rec.title,
            rec.bodyText,
            offParsed.officialClaim.scope,
            offParsed.officialClaim.action
          );
          const clMc = detectClaimMarketClass(claim);
          const involvesLoans =
            (offMc === "LOANS_COLLATERAL" && (clMc === "SPOT" || clMc === "PERP_FUTURES")) ||
            (clMc === "LOANS_COLLATERAL" && (offMc === "SPOT" || offMc === "PERP_FUTURES"));
          if (!involvesLoans) return false;
          if (!claim.effectiveDate && !offParsed.officialClaim.effectiveDate) {
            return !(claim.action !== "UNKNOWN" && claim.action === offParsed.officialClaim.action);
          }
          if (!claim.effectiveDate || !offParsed.officialClaim.effectiveDate) return true;
          const diffDays =
            Math.abs(
              Date.parse(`${claim.effectiveDate}T00:00:00Z`) -
                Date.parse(`${offParsed.officialClaim.effectiveDate}T00:00:00Z`)
            ) / 86_400_000;
          return !Number.isFinite(diffDays) || diffDays > 3;
        })();
        // Preserve same-exchange + same-asset cross-product contradiction candidates (e.g. Perp vs Spot, same-date Loans vs Spot)
        // so Dual-Subnet Consensus / rule engine can REFUTE instead of losing the official source entirely.
        if (
          matchesAsset &&
          sameExchangeAsClaim &&
          marketClassMismatch &&
          !isHistoricalMismatch &&
          !isUnrelatedDateLoans &&
          (isExplicitHint || sc > bestContradictionScore)
        ) {
          bestContradictionRecord = rec;
          bestContradictionScore = isExplicitHint ? 1000 : sc;
        }
        // Never bind an unrelated asset's notice, heavily penalized promo/earn notice, or unrelated-date Loans doc (unless explicit hint) as sourceProof; fail closed UNVERIFIED instead.
        if (!matchesAsset || sc <= 0 || (penalized && sc < 10) || (isUnrelatedDateLoans && !isExplicitHint)) {
          continue;
        }
        if (!sourceRecord || sc > bestScore) {
          sourceRecord = rec;
          bestScore = sc;
        }
        // Early stop only on strong non-penalized multi-signal alignment with matching market class & date
        if (
          !penalized &&
          !marketClassMismatch &&
          sc >= 30 &&
          (!claim.effectiveDate || dateMatched)
        ) {
          break;
        }
      } catch {
        // Try next allowlisted hit cleanly
      }
    }
    if (!sourceRecord && bestContradictionRecord) {
      sourceRecord = bestContradictionRecord;
    }

    let evaluation = evaluateClaim(claim, sourceRecord);

    // P0-1 (v3.13/v3.14): Two-way cross-article superseding notice guard.
    // Before returning VERIFIED or a date/pair REFUTED verdict, inspect newer postpone/reschedule/resume/cancel
    // notices for the same exchange, asset, and market class (including when URL hint points to an older article).
    const hasDateOrPairRefutation =
      evaluation.verdict === "REFUTED" &&
      evaluation.fieldDiffs.some(
        (d) =>
          (d.field === "effectiveDate" || d.field === "pair") &&
          d.status === "MISMATCH"
      );
    if (
      sourceRecord !== null &&
      (evaluation.verdict === "VERIFIED" || hasDateOrPairRefutation)
    ) {
      const winningExchange = normalizeExchange(sourceRecord.domain);
      const isSupportedExchange =
        winningExchange === "BINANCE" ||
        winningExchange === "OKX" ||
        winningExchange === "BYBIT" ||
        winningExchange === "UPBIT";
      if (isSupportedExchange) {
        const extraCheckUrls: string[] = [];
        if (
          directFeedCandidates.length === 0 &&
          !queriedDirectFeeds &&
          (Boolean(input.directFeedsFn) || !input.sourceFetchFn)
        ) {
          queriedDirectFeeds = true;
          const hintFeedRes = await (input.directFeedsFn ?? queryDirectOfficialFeeds)({
            claim: lookupClaim,
          }).catch(() => null);
          if (hintFeedRes) {
            directFeedCandidates = hintFeedRes.candidates ?? [];
            for (const u of hintFeedRes.urls) {
              if (!extraCheckUrls.includes(u)) extraCheckUrls.push(u);
            }
          }
          let supersedingFeedChecked =
            Boolean(hintFeedRes && hintFeedRes.trace.status !== "UNAVAILABLE");
          if (!supersedingFeedChecked && sn22HitTitles.size === 0) {
            const hasSn22Access =
              !disabled.has(22) &&
              (Boolean(input.sn22SearchFn) ||
                Boolean(input.byok?.desearchApiKey) ||
                (allowServerEnvKey && Boolean(process.env.DESEARCH_API_KEY?.trim())));
            if (hasSn22Access) {
              const sn22FallbackRes = await (input.sn22SearchFn ?? searchOfficialSourcesWithSn22)({
                claim: lookupClaim,
                apiKey: input.byok?.desearchApiKey,
                allowServerEnvKey,
              }).catch(() => null);
              if (sn22FallbackRes) {
                totalCostUsd += sn22FallbackRes.trace.actualCostUsd ?? 0;
                traces.push({
                  ...sn22FallbackRes.trace,
                  role: `${sn22FallbackRes.trace.role} [superseding check fallback]`,
                });
                for (const hit of sn22FallbackRes.hits.slice(0, 6)) {
                  const normalizedHitUrl = hit.link.replace(
                    /^(https:\/\/announcements\.bybit\.com)\/(?!en(?:-US)?\/)[a-z]{2}(?:-[A-Za-z]{2,4})?(\/article\/)/i,
                    "$1/en$2"
                  );
                  if (isPrimaryAnnouncementPath(normalizedHitUrl) && hit.title) {
                    sn22HitTitles.set(normalizedHitUrl, hit.title);
                  }
                }
                if (sn22FallbackRes.trace.status === "LIVE_SUBNET") {
                  supersedingFeedChecked = true;
                }
              }
            }
          }
          if (!supersedingFeedChecked && sn22HitTitles.size === 0) {
            evaluation = {
              ...evaluation,
              verdict: "UNVERIFIED",
              verdictReason:
                "Fail-closed (superseding feed unavailable): could not query official exchange feed to confirm whether the hinted announcement has been superseded by a newer postponement or reschedule.",
            };
          }
        }

        const winPubMs = sourceRecord.publishedUtc
          ? Date.parse(sourceRecord.publishedUtc)
          : Number.NaN;
        const supCandidates: Array<{ url: string; isKnownSuperseding: boolean }> = [];
        const seenSup = new Set<string>([sourceRecord.officialUrl]);

        for (const cand of directFeedCandidates) {
          if (seenSup.has(cand.url) || !isPrimaryAnnouncementPath(cand.url)) continue;
          if (!SUPERSEDING_FEED_TITLE_RE.test(cand.title)) continue;
          const candEx = normalizeExchange(cand.url.includes("binance") ? "binance" : cand.url.includes("okx") ? "okx" : cand.url.includes("bybit") ? "bybit" : cand.url.includes("upbit") ? "upbit" : cand.sourceLabel);
          if (candEx !== winningExchange) continue;
          const candPubMs = cand.publishedUtc ? Date.parse(cand.publishedUtc) : Number.NaN;
          if (
            Number.isFinite(winPubMs) &&
            Number.isFinite(candPubMs) &&
            candPubMs < winPubMs - 60_000
          ) {
            continue;
          }
          seenSup.add(cand.url);
          supCandidates.push({ url: cand.url, isKnownSuperseding: true });
        }

        for (const [u, t] of sn22HitTitles.entries()) {
          if (seenSup.has(u) || !isPrimaryAnnouncementPath(u)) continue;
          if (!SUPERSEDING_FEED_TITLE_RE.test(t)) continue;
          seenSup.add(u);
          supCandidates.push({ url: u, isKnownSuperseding: true });
        }

        if (directFeedCandidates.length === 0) {
          const fallbackUnfetched = [...candidateUrls, ...extraCheckUrls]
            .filter((u) => !seenSup.has(u) && isPrimaryAnnouncementPath(u))
            .slice(0, 4);
          for (const u of fallbackUnfetched) {
            seenSup.add(u);
            supCandidates.push({ url: u, isKnownSuperseding: false });
          }
        }

        if (supCandidates.length > 0) {
          const sourceParsed = extractOfficialFieldsFromText(
            sourceRecord,
            effectiveAssetTokens[0],
            claimedPairList
          );
          const sourceMarketClass = detectMarketClass(
            sourceRecord.title,
            sourceRecord.bodyText,
            sourceParsed.officialClaim.scope,
            sourceParsed.officialClaim.action
          );
          for (const item of supCandidates) {
            let supRec: SourceVerificationInput | null =
              fetchedRecords.get(item.url) ?? null;
            if (!supRec) {
              try {
                const fetched = await fetchOfficial(item.url);
                supRec = {
                  officialUrl: fetched.officialUrl,
                  domain: fetched.domain,
                  publishedUtc: fetched.publishedUtc,
                  title: fetched.title,
                  bodyText: fetched.bodyText,
                  fetchedVia: fetched.fetchedVia,
                };
                fetchedRecords.set(item.url, supRec);
                fetchedRecords.set(supRec.officialUrl, supRec);
              } catch {
                if (item.isKnownSuperseding) {
                  evaluation = {
                    ...evaluation,
                    verdict: "UNVERIFIED",
                    verdictReason:
                      "Fail-closed (superseding notice unreadable): a newer postponement, reschedule, or resume announcement exists for this asset/event but could not be retrieved.",
                  };
                  break;
                }
                continue;
              }
            }
            if (!supRec) continue;
            if (normalizeExchange(supRec.domain) !== winningExchange) continue;
            const supMatchesAsset =
              effectiveAssetTokens.length === 0 ||
              textMatchesAnyClaimAsset(
                `${supRec.title} ${supRec.bodyText}`,
                effectiveAssetTokens,
                claimedPairList
              );
            if (!supMatchesAsset) continue;
            const supPubMs = supRec.publishedUtc
              ? Date.parse(supRec.publishedUtc)
              : Number.NaN;
            if (
              Number.isFinite(winPubMs) &&
              Number.isFinite(supPubMs) &&
              supPubMs < winPubMs - 60_000
            ) {
              continue;
            }
            const supParsed = extractOfficialFieldsFromText(
              supRec,
              effectiveAssetTokens[0],
              claimedPairList
            );
            const supMarketClass = detectMarketClass(
              supRec.title,
              supRec.bodyText,
              supParsed.officialClaim.scope,
              supParsed.officialClaim.action
            );
            const supCrossMismatch =
              (sourceMarketClass === "SPOT" &&
                (supMarketClass === "PERP_FUTURES" || supMarketClass === "MARGIN")) ||
              (sourceMarketClass === "PERP_FUTURES" &&
                (supMarketClass === "SPOT" || supMarketClass === "MARGIN")) ||
              (sourceMarketClass === "MARGIN" &&
                (supMarketClass === "SPOT" || supMarketClass === "PERP_FUTURES")) ||
              (supMarketClass === "EARN_STAKING" &&
                sourceMarketClass !== "EARN_STAKING");
            if (supCrossMismatch) continue;

            const citesOriginal =
              (Boolean(sourceParsed.officialClaim.effectiveDate) &&
                supRec.bodyText.includes(sourceParsed.officialClaim.effectiveDate!)) ||
              (sourceRecord.title.length >= 16 &&
                supRec.bodyText
                  .toLowerCase()
                  .includes(sourceRecord.title.slice(0, 32).toLowerCase()));
            const isPostponeOrReschedule =
              supParsed.scheduleStatus.status !== "ACTIVE" &&
              (citesOriginal ||
                supParsed.officialClaim.action === sourceParsed.officialClaim.action ||
                (sourceParsed.officialClaim.action === "PAIR_REMOVAL" &&
                  supParsed.officialClaim.action === "DELISTING") ||
                (sourceParsed.officialClaim.action === "DELISTING" &&
                  supParsed.officialClaim.action === "PAIR_REMOVAL"));
            const isResumeListingSupersede =
              /\bresume\s+listing\b/i.test(supRec.title) &&
              claim.action === "LISTING" &&
              supParsed.officialClaim.effectiveDate !== null &&
              supParsed.officialClaim.effectiveDate !==
                sourceParsed.officialClaim.effectiveDate;

            if (isPostponeOrReschedule || isResumeListingSupersede) {
              sourceRecord = supRec;
              registerUrl(supRec.officialUrl, "DIRECT_OFFICIAL_FEED");
              evaluation = evaluateClaim(claim, supRec);
              break;
            }
          }
        }
      }
    }

    // Store evaluation on outer scope via shared variable
    pipelineEvaluation = evaluation;
  }

  const evaluation = pipelineEvaluation ?? evaluateClaim(claim, sourceRecord);

  if (evaluation.sourceProof && sourceRecord) {
    const origins = urlOrigins.get(sourceRecord.officialUrl);
    const hasDirect = origins?.has("DIRECT_OFFICIAL_FEED") ?? false;
    const hasSn22 = origins?.has("SN22_DESEARCH") ?? false;
    const hasHint = origins?.has("URL_HINT") ?? false;
    const discoveredBy = hasHint
      ? "URL_HINT"
      : hasDirect && hasSn22
        ? "BOTH"
        : hasSn22
          ? "SN22_DESEARCH"
          : hasDirect
            ? "DIRECT_OFFICIAL_FEED"
            : undefined;
    if (discoveredBy) {
      evaluation.sourceProof.discoveredBy = discoveredBy;
      if (directFeedTraceIdx >= 0 && (discoveredBy === "DIRECT_OFFICIAL_FEED" || discoveredBy === "BOTH")) {
        traces[directFeedTraceIdx].role += ` [winning source: ${discoveredBy}]`;
      }
      if (sn22TraceIdx >= 0 && (discoveredBy === "SN22_DESEARCH" || discoveredBy === "BOTH")) {
        traces[sn22TraceIdx].role += ` [winning source: ${discoveredBy}]`;
      }
    }
  }

  // Parallel Dual-Subnet Semantic Consensus (v4.0): run SN64 blind adjudicator, SN28 blind auditor,
  // SN13 spread, and SN19 Finney anchor concurrently instead of serial summarize -> audit.
  let finalReason = evaluation.verdictReason;

  traces.push({
    netUid: null,
    name: "Deterministic Rule Engine",
    endpoint: "local://rule-engine/evaluateClaim",
    status: "LOCAL_RULE",
    httpStatus: null,
    latencyMs: 1,
    actualCostUsd: 0,
    payloadSha256: null,
    role: "Fail-closed primary-source comparator + provenance gate",
  });

  const resolvedChutesKey =
    input.byok?.chutesApiKey?.trim() ||
    (allowServerEnvKey ? process.env.CHUTES_API_KEY?.trim() : "") ||
    "";
  const resolvedSaygmKey =
    input.byok?.saygmApiKey?.trim() ||
    (allowServerEnvKey ? process.env.SAYGM_API_KEY?.trim() : "") ||
    "";
  const officialExcerpt = (() => {
    if (!sourceRecord || !evaluation.sourceProof) return "";
    const base = sourceRecord.bodyText?.slice(0, 2400) || "";
    const clause = evaluation.sourceProof.decisiveClause;
    if (!base) return clause;
    return base.toLowerCase().includes(clause.toLowerCase())
      ? base
      : `${base}\n${clause}`;
  })();
  const shouldRunSn64Adjudicate =
    Boolean(sourceRecord && evaluation.sourceProof) &&
    !disabled.has(64) &&
    Boolean(input.sn64AdjudicateFn || resolvedChutesKey);
  const shouldRunSn28 =
    Boolean(evaluation.sourceProof) &&
    !disabled.has(28) &&
    Boolean(resolvedSaygmKey || input.sn28AuditFn);

  const sn64AdjudicatePromise = shouldRunSn64Adjudicate
    ? (input.sn64AdjudicateFn ?? adjudicateClaimWithSn64)({
        claim,
        officialTitle: sourceRecord!.title,
        officialUrl: evaluation.sourceProof!.officialUrl,
        officialTextExcerpt: officialExcerpt,
        apiKey: resolvedChutesKey || undefined,
        allowServerEnvKey,
      })
    : Promise.resolve(null);

  const sn28Promise = shouldRunSn28
    ? (input.sn28AuditFn ?? auditClaimWithSn28)({
        claim,
        verdict: evaluation.verdict,
        verdictReason: finalReason,
        sourceProof: evaluation.sourceProof!,
        officialTextExcerpt: officialExcerpt,
        apiKey: resolvedSaygmKey,
      })
    : Promise.resolve(null);

  const [spreadResult, finneyAnchor, sn64AdjResult, sn28Result] = await Promise.all([
    spreadPromise,
    finneyAnchorPromise,
    sn64AdjudicatePromise,
    sn28Promise,
  ]);
  totalCostUsd += spreadResult.trace.actualCostUsd ?? 0;
  traces.push(spreadResult.trace);

  if (sn64AdjResult) {
    totalCostUsd += sn64AdjResult.costUsd ?? 0;
  }

  if (disabled.has(19)) {
    traces.push({
      netUid: 19,
      name: "Blockmachine Finney RPC",
      endpoint: SN19_BLOCKMACHINE_RPC_URL,
      status: "UNAVAILABLE",
      httpStatus: null,
      latencyMs: 0,
      actualCostUsd: 0,
      payloadSha256: null,
      role: "SN19 disabled via Toggle Ablation",
    });
  } else if (finneyAnchor?.rpcProvider === "SN19_BLOCKMACHINE") {
    traces.push({
      netUid: 19,
      name: "Blockmachine Finney RPC",
      endpoint: SN19_BLOCKMACHINE_RPC_URL,
      status: "LIVE_SUBNET",
      httpStatus: 200,
      latencyMs: finneyAnchor.latencyMs ?? 0,
      actualCostUsd: 0,
      payloadSha256: finneyAnchor.blockHash.slice(2),
      role: `Decentralized Finney block #${finneyAnchor.blockNumber} timestamp anchor`,
    });
  } else if (finneyAnchor) {
    traces.push({
      netUid: null,
      name: "Opentensor Finney RPC",
      endpoint: FINNEY_RPC_URL,
      status: "LOCAL_RULE",
      httpStatus: 200,
      latencyMs: finneyAnchor.latencyMs ?? 0,
      actualCostUsd: 0,
      payloadSha256: finneyAnchor.blockHash.slice(2),
      role: `Fallback Finney block #${finneyAnchor.blockNumber} timestamp anchor`,
    });
  }

  let crossAudit = null;
  if (sn28Result) {
    totalCostUsd += sn28Result.trace.actualCostUsd ?? 0;
    traces.push(sn28Result.trace);
    crossAudit = sn28Result.crossAudit;
  }

  let finalVerdict = evaluation.verdict;
  const fullOfficialText = sourceRecord
    ? `${sourceRecord.title} ${sourceRecord.bodyText}`
    : "";
  const sn64V =
    sn64AdjResult && sn64AdjResult.status === "LIVE_SUBNET"
      ? sn64AdjResult.verdict
      : null;
  const inferSn28Verdict = (ca: typeof crossAudit) => {
    if (!ca || ca.status !== "LIVE_SUBNET") return null;
    if (ca.blindVerdict) return ca.blindVerdict;
    const m = ca.summary.match(/\bBlind verdict\s+(VERIFIED|REFUTED|UNVERIFIED)\b/i);
    return m ? (m[1].toUpperCase() as "VERIFIED" | "REFUTED" | "UNVERIFIED") : null;
  };
  const sn28V = inferSn28Verdict(crossAudit);
  const sn64QuoteOk = isVerbatimQuoteInSource(
    sn64AdjResult?.evidenceQuote,
    fullOfficialText
  );
  const sn28QuoteOk = isVerbatimQuoteInSource(
    crossAudit?.evidenceQuote,
    fullOfficialText
  );
  const quoteGrounded = sn64QuoteOk && sn28QuoteOk;
  const groundedEvidenceQuote = sn28QuoteOk
    ? crossAudit!.evidenceQuote!
    : sn64QuoteOk
      ? sn64AdjResult!.evidenceQuote!
      : null;

  const amountCheck = fullOfficialText
    ? allClaimedAmountsPresentInSource(claim.quote, fullOfficialText)
    : { ok: true, missingClaimDisplay: null, officialDisplay: null };

  const quoteHazardReason = sourceRecord
    ? detectQuoteSemanticContradiction(
        claim.action === "UNKNOWN" ? { ...claim, action: "DELISTING" } : claim,
        { title: sourceRecord.title, bodyText: sourceRecord.bodyText }
      )
    : null;
  const hardSafetyBlocked =
    Boolean(quoteHazardReason) ||
    !amountCheck.ok ||
    Boolean(evaluation.unverifiedExtraText && evaluation.unverifiedExtraText.length > 0) ||
    /^Fail-closed \((?:negated|debunk\/rumor|question|postponed|speculative|opposite verb|phishing|superseding|quote exchange mismatch|quote date mismatch|quote scope inflation|compound|OCR ambiguity|wrong source document|margin market mismatch|product mismatch|market class|wrong contract settlement|distinct event|multi-date notice|ambiguous schedule)/i.test(
      evaluation.verdictReason
    ) ||
    (sourceRecord !== null &&
      claim.exchange !== "UNKNOWN" &&
      normalizeExchange(claim.exchange) !== normalizeExchange(sourceRecord.domain)) ||
    evaluation.fieldDiffs.some(
      (d) =>
        (d.field === "effectiveDate" || d.field === "pair" || d.field === "action") &&
        d.status === "MISMATCH"
    ) ||
    evaluation.verdict === "REFUTED";

  const sn64Trace = traces.find((t) => t.netUid === 64);
  const sn28Trace = traces.find((t) => t.netUid === 28);
  if (sn64Trace && sn64AdjResult) {
    sn64Trace.role += ` [blind adjudicator: ${sn64AdjResult.status === "LIVE_SUBNET" ? sn64AdjResult.verdict : "UNAVAILABLE"}]`;
  }

  const syncSn28AgreeTrace = (label: string) => {
    if (crossAudit) crossAudit.agreement = "AGREE";
    if (sn28Trace) {
      sn28Trace.role = sn28Trace.role.replace(/->\s*(?:CAVEAT|CONFLICT)\b/, "-> AGREE");
      sn28Trace.role += ` [${label}]`;
    }
  };

  const isWrongSourceDocument =
    /^Fail-closed \((?:wrong source document|distinct event|margin market mismatch)/i.test(
      evaluation.verdictReason
    );

  if (
    evaluation.sourceProof &&
    !isWrongSourceDocument &&
    sn64V === "REFUTED" &&
    sn28V === "REFUTED" &&
    quoteGrounded
  ) {
    finalVerdict = "REFUTED";
    const summaryText = sn64AdjResult?.summary || crossAudit?.summary || evaluation.verdictReason;
    finalReason = `REFUTED (Dual-Subnet Consensus: SN64 + SN28): ${summaryText}`;
    if (groundedEvidenceQuote && evaluation.sourceProof) {
      evaluation.sourceProof.decisiveClause = groundedEvidenceQuote;
    }
    if (!evaluation.fieldDiffs.some((d) => d.status === "MISMATCH")) {
      if (!amountCheck.ok && amountCheck.missingClaimDisplay) {
        evaluation.fieldDiffs.unshift({
          field: "amount",
          claimedValue: amountCheck.missingClaimDisplay,
          officialValue: amountCheck.officialDisplay,
          status: "MISMATCH",
        });
      } else if (sourceRecord) {
        const clMc = detectClaimMarketClass(claim);
        const offMc = detectMarketClass(
          sourceRecord.title,
          sourceRecord.bodyText,
          evaluation.officialClaim?.scope ?? "UNKNOWN",
          evaluation.officialClaim?.action ?? "UNKNOWN"
        );
        if (clMc !== offMc && clMc !== "UNKNOWN" && offMc !== "UNKNOWN") {
          evaluation.fieldDiffs.unshift({
            field: "product",
            claimedValue: clMc,
            officialValue: offMc,
            status: "MISMATCH",
          });
        }
      }
    }
    syncSn28AgreeTrace("DUAL-SUBNET CONSENSUS: REFUTED");
    if (sn64Trace) sn64Trace.role += " [DUAL-SUBNET CONSENSUS: REFUTED]";
  } else if (
    evaluation.sourceProof &&
    evaluation.verdict === "UNVERIFIED" &&
    !hardSafetyBlocked &&
    sn64V === "VERIFIED" &&
    sn28V === "VERIFIED" &&
    quoteGrounded
  ) {
    finalVerdict = "VERIFIED";
    const summaryText = sn64AdjResult?.summary || crossAudit?.summary || evaluation.verdictReason;
    finalReason = `VERIFIED (Dual-Subnet Consensus: SN64 + SN28): ${summaryText}`;
    if (groundedEvidenceQuote && evaluation.sourceProof) {
      evaluation.sourceProof.decisiveClause = groundedEvidenceQuote;
    }
    if (
      amountCheck.ok &&
      !evaluation.fieldDiffs.some((d) => d.field === "amount")
    ) {
      const amtMatch = claim.quote.match(
        /\$\s?\d{1,3}(?:,\d{3})*(?:\.\d+)?\s?(?:[KMB]|million|billion|thousand)?\b|\$\s?\d+(?:\.\d+)?\s?(?:[KMB]|million|billion|thousand)?\b/i
      );
      if (amtMatch) {
        const matchedAmt = amtMatch[0].trim();
        evaluation.fieldDiffs.unshift({
          field: "amount",
          claimedValue: matchedAmt,
          officialValue: matchedAmt,
          status: "MATCH",
        });
      }
    }
    syncSn28AgreeTrace("DUAL-SUBNET CONSENSUS: VERIFIED");
    if (sn64Trace) sn64Trace.role += " [DUAL-SUBNET CONSENSUS: VERIFIED]";
  } else if (
    crossAudit &&
    crossAudit.status === "LIVE_SUBNET" &&
    (finalVerdict === "VERIFIED" || finalVerdict === "REFUTED") &&
    (crossAudit.agreement === "CONFLICT" || crossAudit.agreement === "CAVEAT")
  ) {
    const priorVerdict = finalVerdict;
    finalVerdict = "UNVERIFIED";
    finalReason = `Fail-closed (SN28 blind cross-model veto): deterministic rule engine returned ${priorVerdict}, but blind SN28 auditor (${crossAudit.model ?? "SN28"}) disagreed (${crossAudit.agreement}: ${crossAudit.summary}). Inspect the primary source link directly.`;
    if (sn28Trace) {
      sn28Trace.role += ` [VETOED ${priorVerdict} -> UNVERIFIED]`;
    }
  } else if (
    sn64V !== null &&
    (finalVerdict === "VERIFIED" || finalVerdict === "REFUTED") &&
    sn64V !== finalVerdict
  ) {
    const priorVerdict = finalVerdict;
    finalVerdict = "UNVERIFIED";
    finalReason = `Fail-closed (SN64 blind semantic veto): deterministic rule engine returned ${priorVerdict}, but blind SN64 adjudicator (${sn64AdjResult?.model ?? "SN64"}) returned ${sn64V} (${sn64AdjResult?.summary ?? "semantic disagreement"}). Inspect the primary source link directly.`;
    if (sn64Trace) {
      sn64Trace.role += ` [VETOED ${priorVerdict} -> UNVERIFIED]`;
    }
  } else if (!sn64AdjResult && !disabled.has(64) && sourceRecord && evaluation.sourceProof) {
    // Fallback prose summary only when SN64 blind adjudicator did not run
    const sum = await summarizeWithSn64({
      verdict: finalVerdict,
      verdictReason: finalReason,
      decisiveClause: evaluation.sourceProof.decisiveClause,
      officialUrl: evaluation.sourceProof.officialUrl,
      apiKey: input.byok?.chutesApiKey,
      allowServerEnvKey,
    });
    totalCostUsd += sum.costUsd;
    if (sum.summary) {
      finalReason = sum.summary;
    }
  } else if (
    sn64AdjResult &&
    sn64AdjResult.status === "LIVE_SUBNET" &&
    sn64V === finalVerdict &&
    finalVerdict === "VERIFIED" &&
    groundedEvidenceQuote &&
    evaluation.sourceProof
  ) {
    // Keep snippet fresh and avoid legal boilerplate when consensus/adjudicator verified with exact quote
    if (/excluded countries is not exhaustive|risk warning/i.test(evaluation.sourceProof.decisiveClause)) {
      evaluation.sourceProof.decisiveClause = groundedEvidenceQuote;
    }
  }

  const receiptBody = {
    receiptVersion: "1.0" as const,
    mode: "LIVE" as const,
    verdict: finalVerdict,
    verdictReason: finalReason,
    claim,
    officialClaim: evaluation.officialClaim,
    fieldDiffs: evaluation.fieldDiffs,
    sourceProof: evaluation.sourceProof,
    spread: spreadResult.spread,
    mediaSignals,
    subnetTrace: traces,
    ...(finneyAnchor ? { finneyAnchor } : {}),
    ...(crossAudit ? { crossAudit } : {}),
    ...(evaluation.unverifiedExtraText && evaluation.unverifiedExtraText.length > 0
      ? { unverifiedExtraText: evaluation.unverifiedExtraText }
      : {}),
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
