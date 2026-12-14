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

function extractDateFromText(title: string, bodyText: string, publishedUtc: string | null): string | null {
  const titleIso = title.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (titleIso?.[1]) return titleIso[1];

  const bodyIso = bodyText.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (bodyIso?.[1]) return bodyIso[1];

  if (publishedUtc) {
    return normalizeDate(publishedUtc);
  }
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
  hintedAsset?: string
): { officialClaim: ClaimFields; decisiveClause: string; detectedPairs: string[] } {
  const combined = `${source.title}. ${source.bodyText}`;
  const detectedPairs = extractPairsFromText(combined);
  const action = detectActionFromOfficialText(source.title, source.bodyText);
  const scope = detectScopeFromOfficialText(source.title, source.bodyText, action, detectedPairs);
  const effectiveDate = extractDateFromText(source.title, source.bodyText, source.publishedUtc);

  let matchedPair: string | null = null;
  let asset = "UNKNOWN";
  if (hintedAsset) {
    const targetAsset = normalizeAsset(hintedAsset);
    const pairForAsset = detectedPairs.find(
      (p) => p.startsWith(`${targetAsset}/`) || p.endsWith(`/${targetAsset}`)
    );
    if (pairForAsset) {
      matchedPair = pairForAsset;
      asset = targetAsset;
    } else if (new RegExp(`\\b${targetAsset}\\b`, "i").test(combined)) {
      asset = targetAsset;
    }
  } else if (detectedPairs[0]) {
    matchedPair = detectedPairs[0];
    asset = detectedPairs[0].split("/")[0] ?? "UNKNOWN";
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
  detectedPairs: string[]
): { ok: boolean; contradictory: boolean; claimedDisplay: string; officialDisplay: string } {
  const claimedScope = claimed.scope;
  const officialScope = official.scope;
  const claimedPair = normalizePair(claimed.pair);
  const officialPairs = new Set(
    (detectedPairs.length > 0 ? detectedPairs : official.pair ? [official.pair] : []).map((p) =>
      p.toUpperCase()
    )
  );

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
    };
  }

  if (claimedPair && officialPairs.size > 0) {
    if (!officialPairs.has(claimedPair)) {
      return {
        ok: false,
        contradictory: true,
        claimedDisplay: claimedPair,
        officialDisplay: Array.from(officialPairs).join(", "),
      };
    }
    return {
      ok: true,
      contradictory: false,
      claimedDisplay: claimedPair,
      officialDisplay: claimedPair,
    };
  }

  if (claimedScope !== "UNKNOWN" && officialScope !== "UNKNOWN") {
    if (claimedScope !== officialScope) {
      return {
        ok: false,
        contradictory: true,
        claimedDisplay: claimedScope,
        officialDisplay: officialScope,
      };
    }
    return {
      ok: true,
      contradictory: false,
      claimedDisplay: claimedScope,
      officialDisplay: officialScope,
    };
  }

  return {
    ok: false,
    contradictory: false,
    claimedDisplay: claimedPair ?? claimedScope,
    officialDisplay: official.pair ?? officialScope,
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
  const claimedPair = normalizePair(rawClaim.pair);
  const claimedDate = normalizeDate(rawClaim.effectiveDate);

  const normalizedClaim: ClaimFields = {
    ...rawClaim,
    exchange: claimedExchange,
    asset: claimedAsset,
    pair: claimedPair,
    effectiveDate: claimedDate,
  };

  const { officialClaim, decisiveClause, detectedPairs } =
    extractOfficialFieldsFromText(source, claimedAsset);

  const sourceProof: SourceProof = {
    officialUrl: source.officialUrl,
    domain: source.domain.toLowerCase(),
    publishedUtc: source.publishedUtc,
    title: source.title,
    decisiveClause,
    fetchedVia: source.fetchedVia,
  };

  const exchangeMatches =
    claimedExchange !== "UNKNOWN" && claimedExchange === officialClaim.exchange;
  const assetMatches =
    claimedAsset !== "UNKNOWN" && claimedAsset === officialClaim.asset;

  const actionCheck = actionContradiction(normalizedClaim.action, officialClaim.action);
  const scopeCheck = scopeCompatibility(normalizedClaim, officialClaim, detectedPairs);

  const dateMatches =
    claimedDate !== null &&
    officialClaim.effectiveDate !== null &&
    claimedDate === officialClaim.effectiveDate;
  const dateContradiction =
    claimedDate !== null &&
    officialClaim.effectiveDate !== null &&
    claimedDate !== officialClaim.effectiveDate;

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
      officialValue: officialClaim.asset,
      status: assetMatches ? "MATCH" : officialClaim.asset === "UNKNOWN" ? "MISSING" : "MISMATCH",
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
    {
      field: "effectiveDate",
      claimedValue: claimedDate,
      officialValue: officialClaim.effectiveDate,
      status:
        claimedDate === null && officialClaim.effectiveDate === null
          ? "MISSING"
          : claimedDate === null
            ? "MISSING"
            : dateMatches
              ? "MATCH"
              : "MISMATCH",
    },
  ];

  // Unrelated official page (different exchange or target asset absent from official text) -> UNVERIFIED
  if (!exchangeMatches || !assetMatches) {
    return {
      verdict: "UNVERIFIED",
      verdictReason: !exchangeMatches
        ? `Fail-closed: claimed exchange ${claimedExchange} does not match official source ${officialClaim.exchange}.`
        : `Fail-closed: target asset ${claimedAsset} could not be confirmed in the retrieved primary notice.`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // Same exchange & asset, decisive field falsified -> REFUTED
  if (scopeCheck.contradictory) {
    return {
      verdict: "REFUTED",
      verdictReason: `Refuted: screenshot claims ${scopeCheck.claimedDisplay}, whereas primary announcement specifies ${scopeCheck.officialDisplay}.`,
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

  // Require all decisive positive criteria before granting VERIFIED
  if (
    exchangeMatches &&
    assetMatches &&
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
