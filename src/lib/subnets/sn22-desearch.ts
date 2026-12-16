import { createHash } from "node:crypto";
import { isAllowlistedUrl } from "../allowlist";
import type { ClaimFields, SubnetTraceEntry } from "../schemas";

export const DESEARCH_WEB_ENDPOINT = "https://api.desearch.ai/web";

const EXCHANGE_SITE_HINTS: Record<string, string> = {
  BINANCE: "binance.com",
  COINBASE: "coinbase.com",
  OKX: "okx.com",
  BYBIT: "announcements.bybit.com",
  UPBIT: "upbit.com",
  SEC: "sec.gov",
  CFTC: "cftc.gov",
};

export interface DesearchHit {
  title: string;
  link: string;
  snippet: string;
}

const QUERY_STOPWORDS = new Set([
  "the", "and", "for", "will", "that", "this", "with", "from", "following", "trading",
  "binance", "okx", "bybit", "sec", "cftc", "upbit", "coinbase", "official", "notice",
  "announcement", "press", "release", "staff", "commission", "today", "utc",
  "delist", "delisting", "list", "listing", "remove", "removal", "cease",
  "suspend", "halt", "spot", "pairs", "pair", "perpetual", "contract", "launch",
]);

function extractDistinctiveQuoteTerms(quote: string, maxTerms = 4): string[] {
  const words = (quote.match(/\b[A-Za-z0-9-]{3,24}\b/g) ?? [])
    .map((w) => w.trim())
    .filter((w) => !QUERY_STOPWORDS.has(w.toLowerCase()) && !/^20\d{2}/.test(w));
  const out: string[] = [];
  for (const w of words) {
    if (!out.some((x) => x.toLowerCase() === w.toLowerCase())) {
      out.push(w);
    }
    if (out.length >= maxTerms) break;
  }
  return out;
}

export function buildDesearchQuery(
  claim: ClaimFields,
  options: { includeEffectiveDate?: boolean; includeSiteHint?: boolean } = {}
): string {
  const includeEffectiveDate = options.includeEffectiveDate ?? true;
  const includeSiteHint = options.includeSiteHint ?? true;
  const parts: string[] = [];
  const exUpper = claim.exchange.toUpperCase();
  if (claim.exchange && exUpper !== "UNKNOWN") {
    parts.push(claim.exchange);
  }

  if (claim.action === "REGULATORY_ACTION") {
    parts.push("press release");
    parts.push(...extractDistinctiveQuoteTerms(claim.quote, 5));
  } else {
    // Clean, high-signal, action-neutral query (never includes forged pairs/quote fluff)
    const hasSpecificAsset =
      Boolean(claim.asset) &&
      claim.asset.toUpperCase() !== "UNKNOWN" &&
      claim.asset.toUpperCase() !== "CRYPTO";
    if (hasSpecificAsset) {
      parts.push(claim.asset.toUpperCase());
    } else if (claim.pair) {
      parts.push(claim.pair);
    }
    if (!includeSiteHint) {
      parts.push("announcement");
    }
  }

  if (includeEffectiveDate && claim.effectiveDate) {
    parts.push(claim.effectiveDate);
  }
  const siteHint = EXCHANGE_SITE_HINTS[exUpper];
  if (includeSiteHint && siteHint) {
    parts.push(`site:${siteHint}`);
  }
  return parts.join(" ").trim() || claim.quote;
}

export function buildDateFreeFallbackQuery(claim: ClaimFields): string {
  return buildDesearchQuery(claim, {
    includeEffectiveDate: false,
    includeSiteHint: false,
  });
}

function isGenericLandingUrl(rawUrl: string): boolean {
  try {
    const p = new URL(rawUrl).pathname.replace(/\/+$/, "");
    if (!p || p === "") return true;
    return [
      "/search-filings",
      "/newsroom",
      "/newsroom/press-releases",
      "/PressRoom/PressReleases",
      "/en/support/announcement",
      "/help",
    ].includes(p);
  } catch {
    return true;
  }
}

export function parseDesearchResults(rawBody: string): DesearchHit[] {
  const parsed = JSON.parse(rawBody) as {
    data?: Array<{ title?: unknown; link?: unknown; snippet?: unknown }>;
  };
  const items = Array.isArray(parsed?.data) ? parsed.data : [];
  const hits: DesearchHit[] = [];

  for (const item of items) {
    if (typeof item?.link !== "string") continue;
    if (!isAllowlistedUrl(item.link)) continue;
    if (isGenericLandingUrl(item.link)) continue;
    hits.push({
      title: typeof item.title === "string" ? item.title : "Official Notice",
      link: item.link,
      snippet: typeof item.snippet === "string" ? item.snippet : "",
    });
  }

  return hits;
}

export async function searchOfficialSourcesWithSn22(params: {
  claim: ClaimFields;
  apiKey?: string;
  allowServerEnvKey?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{
  hits: DesearchHit[];
  trace: SubnetTraceEntry;
}> {
  const apiKey =
    params.apiKey?.trim() ||
    (params.allowServerEnvKey === false ? undefined : process.env.DESEARCH_API_KEY?.trim());
  const started = Date.now();
  const query = buildDesearchQuery(params.claim);

  if (!apiKey) {
    return {
      hits: [],
      trace: {
        netUid: 22,
        name: "Desearch",
        endpoint: DESEARCH_WEB_ENDPOINT,
        status: "UNAVAILABLE",
        httpStatus: null,
        latencyMs: 0,
        actualCostUsd: 0,
        payloadSha256: null,
        role: "Primary-source discovery (API key missing)",
      },
    };
  }

  const fetchFn = params.fetchImpl ?? fetch;
  const runDesearchRequest = async (targetQuery: string) => {
    const requestUrl = `${DESEARCH_WEB_ENDPOINT}?query=${encodeURIComponent(targetQuery)}`;
    const res = await fetchFn(requestUrl, {
      method: "GET",
      headers: {
        Authorization: apiKey,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(8_000),
    });
    const rawBody = await res.text();
    return { res, rawBody };
  };

  try {
    const primary = await runDesearchRequest(query);

    if (!primary.res.ok) {
      return {
        hits: [],
        trace: {
          netUid: 22,
          name: "Desearch",
          endpoint: DESEARCH_WEB_ENDPOINT,
          status: "UNAVAILABLE",
          httpStatus: primary.res.status,
          latencyMs: Date.now() - started,
          actualCostUsd: 0,
          payloadSha256: createHash("sha256").update(primary.rawBody, "utf8").digest("hex"),
          role: `Primary-source search error (HTTP ${primary.res.status})`,
        },
      };
    }

    let hits = parseDesearchResults(primary.rawBody);
    let totalCostUsd = 0.005;
    let lastRawBody = primary.rawBody;
    let lastStatus = primary.res.status;
    let usedFallback = false;

    const cleanAsset = params.claim.asset.trim().toUpperCase();
    const hasSpecificAsset =
      Boolean(cleanAsset) && cleanAsset !== "UNKNOWN" && cleanAsset !== "CRYPTO";
    const assetRe = hasSpecificAsset
      ? new RegExp(cleanAsset.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")
      : null;
    const hasAssetHit = assetRe
      ? hits.some((h) => assetRe.test(`${h.title} ${h.snippet} ${h.link}`))
      : hits.length > 0;

    if (hits.length === 0 || (hasSpecificAsset && !hasAssetHit)) {
      const fallbackQuery = buildDateFreeFallbackQuery(params.claim);
      if (fallbackQuery && fallbackQuery !== query) {
        try {
          const fallback = await runDesearchRequest(fallbackQuery);
          if (fallback.res.ok) {
            const extraHits = parseDesearchResults(fallback.rawBody);
            const seenLinks = new Set(hits.map((h) => h.link));
            for (const h of extraHits) {
              if (!seenLinks.has(h.link)) {
                seenLinks.add(h.link);
                hits.push(h);
              }
            }
            if (assetRe) {
              hits.sort((a, b) => {
                const aMatch = assetRe.test(`${a.title} ${a.snippet} ${a.link}`) ? 1 : 0;
                const bMatch = assetRe.test(`${b.title} ${b.snippet} ${b.link}`) ? 1 : 0;
                return bMatch - aMatch;
              });
            }
            totalCostUsd = Number((totalCostUsd + 0.005).toFixed(6));
            lastRawBody = fallback.rawBody;
            lastStatus = fallback.res.status;
            usedFallback = true;
          }
        } catch {
          // Keep primary result state if fallback fails
        }
      }
    }

    const latencyMs = Date.now() - started;
    return {
      hits,
      trace: {
        netUid: 22,
        name: "Desearch",
        endpoint: DESEARCH_WEB_ENDPOINT,
        status: "LIVE_SUBNET",
        httpStatus: lastStatus,
        latencyMs,
        actualCostUsd: totalCostUsd,
        payloadSha256: createHash("sha256").update(lastRawBody, "utf8").digest("hex"),
        role: usedFallback
          ? `Primary-source allowlist web search (${hits.length} official hit${hits.length === 1 ? "" : "s"}, broad asset fallback)`
          : `Primary-source allowlist web search (${hits.length} official hit${hits.length === 1 ? "" : "s"})`,
      },
    };
  } catch {
    return {
      hits: [],
      trace: {
        netUid: 22,
        name: "Desearch",
        endpoint: DESEARCH_WEB_ENDPOINT,
        status: "UNAVAILABLE",
        httpStatus: null,
        latencyMs: Date.now() - started,
        actualCostUsd: 0,
        payloadSha256: null,
        role: "Primary-source discovery timeout/network error",
      },
    };
  }
}
