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

export function buildDesearchQuery(claim: ClaimFields): string {
  const parts: string[] = [];
  if (claim.exchange && claim.exchange !== "UNKNOWN") {
    parts.push(claim.exchange);
  }
  if (claim.action === "PAIR_REMOVAL" || claim.action === "DELISTING") {
    parts.push("removal spot trading pairs delist");
  } else if (claim.action === "LISTING") {
    parts.push("will list trading pair");
  }
  if (claim.pair) {
    parts.push(claim.pair);
  } else if (claim.asset && claim.asset !== "UNKNOWN") {
    parts.push(claim.asset);
  }
  if (claim.effectiveDate) {
    parts.push(claim.effectiveDate);
  }
  const siteHint = EXCHANGE_SITE_HINTS[claim.exchange.toUpperCase()];
  if (siteHint) {
    parts.push(`site:${siteHint}`);
  }
  return parts.join(" ").trim() || claim.quote;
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
  const url = `${DESEARCH_WEB_ENDPOINT}?query=${encodeURIComponent(query)}`;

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
  try {
    const res = await fetchFn(url, {
      method: "GET",
      headers: {
        Authorization: apiKey,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(8_000),
    });

    const rawBody = await res.text();
    const latencyMs = Date.now() - started;

    if (!res.ok) {
      return {
        hits: [],
        trace: {
          netUid: 22,
          name: "Desearch",
          endpoint: DESEARCH_WEB_ENDPOINT,
          status: "UNAVAILABLE",
          httpStatus: res.status,
          latencyMs,
          actualCostUsd: 0,
          payloadSha256: createHash("sha256").update(rawBody, "utf8").digest("hex"),
          role: `Primary-source search error (HTTP ${res.status})`,
        },
      };
    }

    const hits = parseDesearchResults(rawBody);
    return {
      hits,
      trace: {
        netUid: 22,
        name: "Desearch",
        endpoint: DESEARCH_WEB_ENDPOINT,
        status: "LIVE_SUBNET",
        httpStatus: res.status,
        latencyMs,
        actualCostUsd: 0.005,
        payloadSha256: createHash("sha256").update(rawBody, "utf8").digest("hex"),
        role: `Primary-source allowlist web search (${hits.length} official hit${hits.length === 1 ? "" : "s"})`,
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
