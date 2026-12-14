import { createHash } from "node:crypto";
import { isAllowlistedUrl } from "./allowlist";
import type {
  ClaimAction,
  ClaimFields,
  ClaimScope,
  FieldDiff,
  SourceProof,
  Verdict,
} from "./schemas";

export interface SourceVerificationInput {
  officialUrl: string;
  domain: string;
  publishedUtc: string | null;
  title: string;
  bodyText: string;
  fetchedVia: SourceProof["fetchedVia"];
}

export interface EvaluationOutcome {
  verdict: Verdict;
  verdictReason: string;
  officialClaim: ClaimFields | null;
  fieldDiffs: FieldDiff[];
  sourceProof: SourceProof | null;
}

const EXCHANGE_ALIASES: Record<string, string> = {
  binance: "BINANCE",
  "binance.com": "BINANCE",
  "www.binance.com": "BINANCE",
  coinbase: "COINBASE",
  "coinbase.com": "COINBASE",
  "www.coinbase.com": "COINBASE",
  "blog.coinbase.com": "COINBASE",
  okx: "OKX",
  "okx.com": "OKX",
  "www.okx.com": "OKX",
  bybit: "BYBIT",
  "bybit.com": "BYBIT",
  "announcements.bybit.com": "BYBIT",
  upbit: "UPBIT",
  "upbit.com": "UPBIT",
  sec: "SEC",
  "sec.gov": "SEC",
  "www.sec.gov": "SEC",
  "u.s. sec": "SEC",
  cftc: "CFTC",
  "cftc.gov": "CFTC",
  "www.cftc.gov": "CFTC",
};

export function normalizeExchange(raw: string): string {
  const key = raw.trim().toLowerCase();
  if (EXCHANGE_ALIASES[key]) {
    return EXCHANGE_ALIASES[key];
  }
  return raw.trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_");
}

export function normalizeAsset(raw: string): string {
  return raw.trim().toUpperCase().replace(/^\$/, "");
}

export function normalizePair(raw: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[\s_-]+/g, "/")
    .replace(/\/+/g, "/");
  return /^[A-Z0-9]{2,12}\/[A-Z0-9]{2,12}$/.test(cleaned) ? cleaned : null;
}

export function parseClaimPairs(
  pair: string | null,
  pairs?: string[]
): { validPairs: string[]; invalidTokens: string[] } {
  const rawTokens: string[] = [];
  const splitTokens = (val: string) =>
    val
      .split(/[,;\n]+|\s+\band\b\s+/i)
      .map((t) => t.trim())
      .filter(Boolean);

  if (pair) {
    rawTokens.push(...splitTokens(pair));
  }
  if (pairs && pairs.length > 0) {
    for (const entry of pairs) {
      if (entry) {
        rawTokens.push(...splitTokens(entry));
      }
    }
  }

  const seen = new Set<string>();
  const validPairs: string[] = [];
  const invalidTokens: string[] = [];

  for (const token of rawTokens) {
    const normalized = normalizePair(token);
    if (normalized) {
      if (!seen.has(normalized)) {
        seen.add(normalized);
        validPairs.push(normalized);
      }
    } else {
      invalidTokens.push(token);
    }
  }

  return { validPairs, invalidTokens };
}

export function normalizeDate(raw: string | null): string | null {
  if (!raw) return null;
  const iso = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    return `${iso[1]}-${iso[2]}-${iso[3]}`;
  }
  const parsed = new Date(raw.trim());
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

function exchangeFromDomain(domain: string): string {
  return normalizeExchange(domain);
}

function detectActionFromOfficialText(title: string, bodyText: string): ClaimAction {
  const combined = `${title} ${bodyText}`.toLowerCase();

  if (
    /removal of spot trading pairs|will remove and cease trading on the following spot trading pairs|cease trading on the following trading pairs/i.test(
      combined
    )
  ) {
    return "PAIR_REMOVAL";
  }

  if (
    /will delist|delisting of|decide to delist|cease trading on all spot trading pairs for/i.test(
      combined
    )
  ) {
    return "DELISTING";
  }

  if (/suspend trading|trading halt|halt trading/i.test(combined)) {
    return "TRADING_HALT";
  }

  if (/will list|new spot trading pair|opens trading for|adds support for/i.test(combined)) {
    return "LISTING";
  }

  if (/charges|settlement|enforcement action|sec approves|cftc charges|litigation/i.test(combined)) {
    return "REGULATORY_ACTION";
  }

  return "UNKNOWN";
}

function detectScopeFromOfficialText(
  title: string,
  bodyText: string,
  action: ClaimAction,
  pairs: string[]
): ClaimScope {
  const combined = `${title} ${bodyText}`;
  if (/all spot trading pairs|delist .* from all spot|cease all spot trading/i.test(combined)) {
    return "ALL_SPOT";
  }
  if (/all futures|all perpetual/i.test(combined)) {
    return "ALL_FUTURES";
  }
  if (pairs.length > 0 && action === "PAIR_REMOVAL") {
    return "SPECIFIC_PAIR";
  }
  if (action === "DELISTING") {
    return "FULL_ASSET";
  }
  if (pairs.length > 0) {
    return "SPECIFIC_PAIR";
  }
  return "UNKNOWN";
}

function extractPairsFromText(text: string): string[] {
  const matches = text.match(/\b[A-Z0-9]{2,10}\/[A-Z0-9]{2,10}\b/g) ?? [];
  const filtered = matches
    .map((m) => m.toUpperCase())
    .filter((pair) => {
      const [base, quote] = pair.split("/");
      if (!base || !quote) return false;
      if (pair === "N/A" || pair === "24/7" || pair === "HTTP/2") return false;
      // Require both sides to start with an alphabetic ticker char or contain letters cleanly (avoid 2025/12)
      return /[A-Z]{2,}/.test(base) && /[A-Z]{2,}/.test(quote);
    });
  return Array.from(new Set(filtered));
}

function stripNonEffectiveDatePhrases(text: string): string {
  return text
    .replace(
      /\b(?:published|posted|updated|announced|released|created|last\s+updated)\s*(?:on|at|:)?\s*\d{4}-\d{2}-\d{2}\b/gi,
      " "
    )
    .replace(
      /\b(?:[A-Z][A-Za-z0-9&.-]{1,24}\s+){0,2}team\s*,?\s*\d{4}-\d{2}-\d{2}\b/gi,
      " "
    );
}

function extractDateFromText(title: string, bodyText: string): string | null {
  const cleanedBody = stripNonEffectiveDatePhrases(bodyText);

  const actionAnchored = cleanedBody.match(
    /\b(?:cease trading|remove|delist|will list|opens?\s+trading|suspend trading|halt trading|effective|starting|from)[^.\n]{0,160}?\b(\d{4}-\d{2}-\d{2})\b/i
  );
  if (actionAnchored?.[1]) return actionAnchored[1];

  const utcAnchored = cleanedBody.match(
    /\b(?:at|on)\s+(\d{4}-\d{2}-\d{2})\s+\d{2}:\d{2}\s*\(?UTC\)?/i
  );
  if (utcAnchored?.[1]) return utcAnchored[1];

  const cleanedTitle = stripNonEffectiveDatePhrases(title);
  const titleIso = cleanedTitle.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (titleIso?.[1]) return titleIso[1];

  return null;
}

function pickDecisiveClause(title: string, bodyText: string, claimedAsset: string, pairs: string[]): string {
  const sentences = bodyText
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20);

  const assetUpper = claimedAsset.toUpperCase();
  const assetRegex = new RegExp(`\\b${assetUpper.replace(/[^A-Z0-9]/g, "")}(?:\\/[A-Z0-9]+)?\\b`, "i");

  const withPairAndAction = sentences.find(
    (s) =>
      assetRegex.test(s) &&
      /(remove|cease|delist|list|halt|suspend|charge|approv)/i.test(s)
  );
  if (withPairAndAction) return withPairAndAction;

  const withAnyPair = sentences.find((s) => pairs.some((p) => s.includes(p)));
  if (withAnyPair) return withAnyPair;

  const withAction = sentences.find((s) =>
    /(remove|cease|delist|list|halt|suspend|charge|approv)/i.test(s)
  );
  if (withAction) return withAction;

  return title;
}

/**
 * Deterministically parses official announcement text into canonical claim fields.
 */
export function extractOfficialFieldsFromText(
  source: SourceVerificationInput,
  hintedAsset?: string,
  hintedPairs?: string[]
): { officialClaim: ClaimFields; decisiveClause: string; detectedPairs: string[] } {
  const combined = `${source.title}. ${source.bodyText}`;
  const detectedPairs = extractPairsFromText(combined);
  const action = detectActionFromOfficialText(source.title, source.bodyText);
  const scope = detectScopeFromOfficialText(source.title, source.bodyText, action, detectedPairs);
  const effectiveDate = extractDateFromText(source.title, source.bodyText);

  let matchedPair: string | null = null;
  let asset = "UNKNOWN";
  if (detectedPairs.length > 0) {
    const targetAsset = hintedAsset ? normalizeAsset(hintedAsset) : "";
    const basePairForAsset =
      targetAsset && targetAsset !== "UNKNOWN"
        ? detectedPairs.find((p) => p.split("/")[0] === targetAsset)
        : undefined;
    if (basePairForAsset) {
      matchedPair = basePairForAsset;
      asset = targetAsset;
    } else if (hintedPairs && hintedPairs.length > 0) {
      const detectedSet = new Set(detectedPairs);
      const matchedHinted = hintedPairs.find((p) => detectedSet.has(p));
      if (matchedHinted) {
        matchedPair = matchedHinted;
        asset = matchedHinted.split("/")[0] ?? "UNKNOWN";
      } else {
        matchedPair = detectedPairs[0];
        asset = detectedPairs[0].split("/")[0] ?? "UNKNOWN";
      }
    } else if (detectedPairs[0]) {
      matchedPair = detectedPairs[0];
      asset = detectedPairs[0].split("/")[0] ?? "UNKNOWN";
    }
  } else if (hintedAsset) {
    const targetAsset = normalizeAsset(hintedAsset);
    if (
      targetAsset !== "UNKNOWN" &&
      new RegExp(`\\b${targetAsset}\\b`, "i").test(combined)
    ) {
      asset = targetAsset;
    }
  }

  const decisiveClause = pickDecisiveClause(
    source.title,
    source.bodyText,
    asset,
    detectedPairs
  );

  return {
    officialClaim: {
      exchange: exchangeFromDomain(source.domain),
      asset,
      pair: matchedPair ?? detectedPairs[0] ?? null,
      pairs: detectedPairs,
      scope,
      action,
      effectiveDate,
      quote: decisiveClause,
    },
    decisiveClause,
    detectedPairs,
  };
}

function buildMissingSourceOutcome(): EvaluationOutcome {
  return {
    verdict: "UNVERIFIED",
    verdictReason:
      "Fail-closed: no verifiable allowlisted primary-source announcement could be retrieved.",
    officialClaim: null,
    fieldDiffs: [
      {
        field: "exchange",
        claimedValue: null,
        officialValue: null,
        status: "MISSING",
      },
    ],
    sourceProof: null,
  };
}

function scopeCompatibility(
  claimed: ClaimFields,
  official: ClaimFields,
  detectedPairs: string[],
  claimedPairs: string[],
  invalidPairTokens: string[]
): {
  ok: boolean;
  contradictory: boolean;
  claimedDisplay: string;
  officialDisplay: string;
  missingFromOfficial: string[];
} {
  const claimedScope = claimed.scope;
  const officialScope = official.scope;
  const officialPairs = new Set(
    (detectedPairs.length > 0 ? detectedPairs : official.pair ? [official.pair] : []).map((p) =>
      p.toUpperCase()
    )
  );
  const missingFromOfficial =
    officialPairs.size > 0
      ? claimedPairs.filter((p) => !officialPairs.has(p))
      : [];

  // Critical falsification guard: screenshot broadens a single-pair removal into "all Spot" or full delisting
  if (
    (claimedScope === "ALL_SPOT" ||
      claimedScope === "ALL_FUTURES" ||
      claimedScope === "FULL_ASSET") &&
    officialScope === "SPECIFIC_PAIR"
  ) {
    return {
      ok: false,
      contradictory: true,
      claimedDisplay: claimedScope,
      officialDisplay: `${officialScope} (${Array.from(officialPairs).join(", ")})`,
      missingFromOfficial: [],
    };
  }

  if (claimedScope === "UNKNOWN" || officialScope === "UNKNOWN") {
    return {
      ok: false,
      contradictory: false,
      claimedDisplay: claimedScope,
      officialDisplay: officialScope,
      missingFromOfficial,
    };
  }

  if (
    claimedScope === "SPECIFIC_PAIR" &&
    (claimedPairs.length === 0 || invalidPairTokens.length > 0)
  ) {
    return {
      ok: false,
      contradictory: false,
      claimedDisplay: "SPECIFIC_PAIR (missing pair)",
      officialDisplay: officialScope,
      missingFromOfficial: [],
    };
  }

  if (claimedPairs.length > 0 && officialPairs.size > 0) {
    if (missingFromOfficial.length > 0) {
      return {
        ok: false,
        contradictory: true,
        claimedDisplay: claimedPairs.join(", "),
        officialDisplay: Array.from(officialPairs).join(", "),
        missingFromOfficial,
      };
    }
    return {
      ok: true,
      contradictory: false,
      claimedDisplay:
        claimedScope === "SPECIFIC_PAIR" ? "SPECIFIC_PAIR" : claimedPairs.join(", "),
      officialDisplay: officialScope,
      missingFromOfficial: [],
    };
  }

  if (claimedScope !== officialScope) {
    return {
      ok: false,
      contradictory: true,
      claimedDisplay: claimedScope,
      officialDisplay: officialScope,
      missingFromOfficial: [],
    };
  }
  return {
    ok: true,
    contradictory: false,
    claimedDisplay: claimedScope,
    officialDisplay: officialScope,
    missingFromOfficial: [],
  };
}

function actionContradiction(claimed: ClaimAction, official: ClaimAction): {
  match: boolean;
  contradictory: boolean;
} {
  if (claimed === "UNKNOWN" || official === "UNKNOWN") {
    return { match: false, contradictory: false };
  }
  if (claimed === official) {
    return { match: true, contradictory: false };
  }
  // If screenshot claims broad DELISTING when official notice is only PAIR_REMOVAL
  if (claimed === "DELISTING" && official === "PAIR_REMOVAL") {
    return { match: false, contradictory: true };
  }
  if (claimed === "PAIR_REMOVAL" && official === "DELISTING") {
    return { match: false, contradictory: true };
  }
  // Opposite directions (e.g. LISTING vs DELISTING/PAIR_REMOVAL/TRADING_HALT)
  return { match: false, contradictory: true };
}

/**
 * Deterministic fail-closed verification rule engine.
 * VERIFIED strictly requires an allowlisted primary URL + matching entity, action, scope/pair, and date.
 */
export function evaluateClaim(
  rawClaim: ClaimFields,
  source: SourceVerificationInput | null
): EvaluationOutcome {
  if (!source || !isAllowlistedUrl(source.officialUrl)) {
    return buildMissingSourceOutcome();
  }

  const claimedExchange = normalizeExchange(rawClaim.exchange);
  const claimedAsset = normalizeAsset(rawClaim.asset);
  const { validPairs: claimedPairs, invalidTokens: invalidPairTokens } = parseClaimPairs(
    rawClaim.pair,
    rawClaim.pairs
  );
  const claimedPair = claimedPairs[0] ?? null;
  const claimedDate = normalizeDate(rawClaim.effectiveDate);

  const normalizedClaim: ClaimFields = {
    ...rawClaim,
    exchange: claimedExchange,
    asset: claimedAsset,
    pair: claimedPair,
    pairs: claimedPairs,
    effectiveDate: claimedDate,
  };

  const { officialClaim, decisiveClause, detectedPairs } = extractOfficialFieldsFromText(
    source,
    claimedAsset,
    claimedPairs
  );

  const sourceProof: SourceProof = {
    officialUrl: source.officialUrl,
    domain: source.domain.toLowerCase(),
    publishedUtc: source.publishedUtc,
    title: source.title,
    decisiveClause,
    fetchedVia: source.fetchedVia,
  };

  const officialPairs = new Set(detectedPairs.map((p) => p.toUpperCase()));
  const officialBaseAssets = new Set(
    detectedPairs.map((p) => p.split("/")[0] ?? "").filter(Boolean)
  );

  const primaryPair = claimedPairs[0] ?? null;
  const [primaryBase, primaryQuote] = primaryPair ? primaryPair.split("/") : [null, null];

  const isQuoteCurrencyMisclaimed =
    claimedAsset !== "UNKNOWN" &&
    primaryQuote !== null &&
    primaryQuote === claimedAsset &&
    !officialBaseAssets.has(claimedAsset);

  const isAssetPairBaseMismatch =
    !isQuoteCurrencyMisclaimed &&
    claimedAsset !== "UNKNOWN" &&
    primaryBase !== null &&
    primaryBase !== claimedAsset;

  const isMissingRequiredPair =
    normalizedClaim.scope === "SPECIFIC_PAIR" &&
    (claimedPairs.length === 0 || invalidPairTokens.length > 0);

  const exchangeMatches =
    claimedExchange !== "UNKNOWN" && claimedExchange === officialClaim.exchange;
  const assetMatches =
    claimedAsset !== "UNKNOWN" &&
    claimedAsset === officialClaim.asset &&
    !isQuoteCurrencyMisclaimed &&
    !isAssetPairBaseMismatch;

  const actionCheck = actionContradiction(normalizedClaim.action, officialClaim.action);
  const scopeCheck = scopeCompatibility(
    normalizedClaim,
    officialClaim,
    detectedPairs,
    claimedPairs,
    invalidPairTokens
  );
  const missingFromOfficial = scopeCheck.missingFromOfficial;
  const quoteMissingFromOfficial =
    officialPairs.size > 0
      ? extractPairsFromText(rawClaim.quote).filter(
          (p) => !officialPairs.has(p) && !claimedPairs.includes(p)
        )
      : [];

  const dateMatches =
    claimedDate !== null &&
    officialClaim.effectiveDate !== null &&
    claimedDate === officialClaim.effectiveDate;
  const dateContradiction =
    claimedDate !== null &&
    officialClaim.effectiveDate !== null &&
    claimedDate !== officialClaim.effectiveDate;

  const officialPairsListStr = Array.from(officialPairs).join(", ");
  const pairDiffs: FieldDiff[] =
    claimedPairs.length > 0
      ? claimedPairs.map((p) => {
          const inOfficial = officialPairs.size > 0 && officialPairs.has(p);
          return {
            field: "pair" as const,
            claimedValue: p,
            officialValue: inOfficial
              ? p
              : officialPairsListStr
                ? `NOT IN OFFICIAL LIST (${officialPairsListStr})`
                : null,
            status: inOfficial
              ? ("MATCH" as const)
              : officialPairs.size > 0
                ? ("MISMATCH" as const)
                : ("MISSING" as const),
          };
        })
      : normalizedClaim.scope === "SPECIFIC_PAIR"
        ? [
            {
              field: "pair" as const,
              claimedValue: rawClaim.pair ?? null,
              officialValue: officialPairsListStr || null,
              status: "MISSING" as const,
            },
          ]
        : [];

  const quotePairDiffs: FieldDiff[] = quoteMissingFromOfficial.map((p) => ({
    field: "pair" as const,
    claimedValue: p,
    officialValue: officialPairsListStr
      ? `NOT IN OFFICIAL LIST (${officialPairsListStr})`
      : null,
    status: "MISMATCH" as const,
  }));

  const fieldDiffs: FieldDiff[] = [
    {
      field: "exchange",
      claimedValue: claimedExchange,
      officialValue: officialClaim.exchange,
      status: exchangeMatches ? "MATCH" : "MISMATCH",
    },
    {
      field: "asset",
      claimedValue: claimedAsset,
      officialValue: isAssetPairBaseMismatch
        ? primaryBase
        : officialClaim.asset,
      status:
        isQuoteCurrencyMisclaimed || isAssetPairBaseMismatch
          ? "MISMATCH"
          : assetMatches
            ? "MATCH"
            : officialClaim.asset === "UNKNOWN"
              ? "MISSING"
              : "MISMATCH",
    },
    {
      field: "action",
      claimedValue: normalizedClaim.action,
      officialValue: officialClaim.action,
      status: actionCheck.match
        ? "MATCH"
        : officialClaim.action === "UNKNOWN"
          ? "MISSING"
          : "MISMATCH",
    },
    {
      field: "scope",
      claimedValue: scopeCheck.claimedDisplay,
      officialValue: scopeCheck.officialDisplay,
      status: scopeCheck.ok
        ? "MATCH"
        : scopeCheck.contradictory
          ? "MISMATCH"
          : "MISSING",
    },
    ...pairDiffs,
    ...quotePairDiffs,
    {
      field: "effectiveDate",
      claimedValue: claimedDate,
      officialValue: officialClaim.effectiveDate,
      status:
        claimedDate === null || officialClaim.effectiveDate === null
          ? "MISSING"
          : dateMatches
            ? "MATCH"
            : "MISMATCH",
    },
  ];

  // Unrelated exchange -> UNVERIFIED
  if (!exchangeMatches) {
    return {
      verdict: "UNVERIFIED",
      verdictReason: `Fail-closed: claimed exchange ${claimedExchange} does not match official source ${officialClaim.exchange}.`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // Quote currency misclaimed as removed base asset -> REFUTED
  if (isQuoteCurrencyMisclaimed) {
    return {
      verdict: "REFUTED",
      verdictReason: `Refuted: ${claimedAsset} is only the quote currency of ${primaryPair}, not a removed base asset (official notice applies to ${primaryBase}).`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // Claimed asset does not match base asset of claimed pair -> UNVERIFIED
  if (isAssetPairBaseMismatch) {
    return {
      verdict: "UNVERIFIED",
      verdictReason: `Fail-closed: claimed asset ${claimedAsset} does not match the base asset (${primaryBase}) of claimed pair ${primaryPair}.`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // Target asset absent from official text -> UNVERIFIED
  if (!assetMatches) {
    return {
      verdict: "UNVERIFIED",
      verdictReason: `Fail-closed: target asset ${claimedAsset} could not be confirmed in the retrieved primary notice.`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // SPECIFIC_PAIR claim missing a valid pair -> UNVERIFIED
  if (isMissingRequiredPair) {
    return {
      verdict: "UNVERIFIED",
      verdictReason:
        "Fail-closed: SPECIFIC_PAIR claim requires at least one valid trading pair (e.g. CHR/BTC).",
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // Same exchange & asset, decisive field falsified -> REFUTED
  if (scopeCheck.contradictory) {
    return {
      verdict: "REFUTED",
      verdictReason:
        missingFromOfficial.length > 0
          ? `Refuted: claimed pair(s) ${missingFromOfficial.join(", ")} are absent from the official announcement (official pairs: ${officialPairsListStr}).`
          : `Refuted: screenshot claims ${scopeCheck.claimedDisplay}, whereas primary announcement specifies ${scopeCheck.officialDisplay}.`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  if (quoteMissingFromOfficial.length > 0) {
    return {
      verdict: "REFUTED",
      verdictReason: `Refuted: claimed quote cites pair(s) ${quoteMissingFromOfficial.join(", ")} absent from the official announcement (official pairs: ${officialPairsListStr}).`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  if (actionCheck.contradictory) {
    return {
      verdict: "REFUTED",
      verdictReason: `Refuted: screenshot claims action ${normalizedClaim.action}, whereas primary announcement states ${officialClaim.action}.`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  if (dateContradiction) {
    return {
      verdict: "REFUTED",
      verdictReason: `Refuted: screenshot cites effective date ${claimedDate}, whereas official announcement specifies ${officialClaim.effectiveDate}.`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  if (officialClaim.effectiveDate === null && claimedDate !== null) {
    return {
      verdict: "UNVERIFIED",
      verdictReason: `Fail-closed: official announcement does not establish an effective date matching ${claimedDate} (publication timestamp is not treated as an effective date).`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // Require all decisive positive criteria before granting VERIFIED
  if (
    exchangeMatches &&
    assetMatches &&
    !isQuoteCurrencyMisclaimed &&
    !isAssetPairBaseMismatch &&
    !isMissingRequiredPair &&
    missingFromOfficial.length === 0 &&
    quoteMissingFromOfficial.length === 0 &&
    actionCheck.match &&
    scopeCheck.ok &&
    dateMatches &&
    decisiveClause.length > 0
  ) {
    return {
      verdict: "VERIFIED",
      verdictReason:
        "Verified against allowlisted primary announcement: exchange, asset, action, scope/pair, and effective date all match.",
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  return {
    verdict: "UNVERIFIED",
    verdictReason:
      "Fail-closed: insufficient decisive field alignment from primary source to issue VERIFIED.",
    officialClaim,
    fieldDiffs,
    sourceProof,
  };
}

function canonicalSort(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalSort);
  }
  if (value !== null && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const entry = (value as Record<string, unknown>)[key];
      if (entry !== undefined) {
        sorted[key] = canonicalSort(entry);
      }
    }
    return sorted;
  }
  return value;
}

export function computeReceiptHash(payload: unknown): string {
  const canonicalJson = JSON.stringify(canonicalSort(payload));
  return createHash("sha256").update(canonicalJson, "utf8").digest("hex");
}
