import { createHash } from "node:crypto";
import http2 from "node:http2";
import type { SpreadContext, SpreadPost, SubnetTraceEntry } from "../schemas";

export const MACROCOSMOS_ORIGIN = "https://constellation.api.cloud.macrocosmos.ai";
export const MACROCOSMOS_PATH = "/sn13.v1.Sn13Service/OnDemandData";

function http2PostJson(
  origin: string,
  reqPath: string,
  headers: Record<string, string>,
  bodyObj: unknown,
  timeoutMs: number
): Promise<{ status: number; latencyMs: number; body: string }> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const client = http2.connect(origin);
    const payload = Buffer.from(JSON.stringify(bodyObj), "utf8");
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        client.close();
        reject(new Error(`SN13 HTTP/2 timed out after ${timeoutMs}ms`));
      }
    }, timeoutMs);

    client.on("error", (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        client.close();
        reject(err);
      }
    });

    const req = client.request({
      ":method": "POST",
      ":path": reqPath,
      "content-type": "application/json",
      "content-length": String(payload.byteLength),
      ...headers,
    });

    let status = 0;
    const chunks: Buffer[] = [];

    req.on("response", (respHeaders) => {
      status = Number(respHeaders[":status"] ?? 0);
    });

    req.on("data", (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });

    req.on("end", () => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        client.close();
        resolve({
          status,
          latencyMs: Date.now() - started,
          body: Buffer.concat(chunks).toString("utf8"),
        });
      }
    });

    req.on("error", (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        client.close();
        reject(err);
      }
    });

    req.write(payload);
    req.end();
  });
}

const CRYPTO_CONTEXT_RE =
  /\b(?:binance|okx|bybit|upbit|coinbase|kraken|sec|cftc|delist|delisting|delisted|listing|listed|spot|perp|perpetual|futures|margin|token|tokens|crypto|trading|pair|pairs|usdt|usdc|btc|exchange)\b/i;

export function filterRelevantSpreadPosts(
  posts: SpreadPost[],
  ctx: { exchange?: string; asset?: string; pair?: string | null }
): SpreadPost[] {
  const cleanAsset = (ctx.asset ?? "").trim().replace(/[^A-Za-z0-9]/g, "");
  const upperAsset = cleanAsset.toUpperCase();
  const cleanPair = (ctx.pair ?? "").trim().toUpperCase();
  const compactPair = cleanPair.replace("/", "");
  const hasAsset =
    upperAsset.length >= 2 && upperAsset !== "UNKNOWN" && upperAsset !== "CRYPTO";
  const hasPair = cleanPair.length >= 5 && cleanPair.includes("/");

  if (!hasAsset && !hasPair) {
    return posts;
  }

  const assetRegex = hasAsset
    ? upperAsset.length <= 3
      ? new RegExp(`\\b${upperAsset}\\b`)
      : new RegExp(`\\b${upperAsset}\\b`, "i")
    : null;
  const cashtagRegex = hasAsset ? new RegExp(`\\$${upperAsset}\\b`, "i") : null;

  return posts.filter((post) => {
    const snippet = post.snippet ?? "";
    const upperSnippet = snippet.toUpperCase();
    if (hasPair && (upperSnippet.includes(cleanPair) || upperSnippet.includes(compactPair))) {
      return true;
    }
    if (cashtagRegex && cashtagRegex.test(snippet)) {
      return true;
    }
    if (assetRegex && assetRegex.test(snippet) && CRYPTO_CONTEXT_RE.test(snippet)) {
      return true;
    }
    return false;
  });
}

export function parseMacrocosmosSpread(
  rawBody: string,
  relevanceCtx?: { exchange?: string; asset?: string; pair?: string | null }
): SpreadContext {
  const parsed = JSON.parse(rawBody) as {
    data?: Array<{
      datetime?: unknown;
      text?: unknown;
      source?: unknown;
      uri?: unknown;
      url?: unknown;
      username?: unknown;
      author?: unknown;
    }>;
  };

  const rows = Array.isArray(parsed?.data) ? parsed.data : [];
  const posts: SpreadPost[] = [];

  for (const row of rows) {
    const text = typeof row.text === "string" ? row.text.trim() : "";
    const timestampUtc =
      typeof row.datetime === "string" ? row.datetime : new Date().toISOString();
    const rawUrl =
      typeof row.uri === "string"
        ? row.uri
        : typeof row.url === "string"
          ? row.url
          : "https://x.com";
    let safeUrl = "https://x.com";
    try {
      const u = new URL(rawUrl);
      if (u.protocol === "https:") safeUrl = u.toString();
    } catch {
      safeUrl = "https://x.com";
    }

    const platform =
      typeof row.source === "string" && row.source.toLowerCase() === "reddit"
        ? "REDDIT"
        : "X";
    const author =
      typeof row.username === "string"
        ? row.username
        : typeof row.author === "string"
          ? row.author
          : "public-post";

    posts.push({
      platform,
      author,
      url: safeUrl,
      timestampUtc,
      snippet: text.slice(0, 180),
    });
  }

  posts.sort((a, b) => a.timestampUtc.localeCompare(b.timestampUtc));

  const relevant = relevanceCtx
    ? filterRelevantSpreadPosts(posts, relevanceCtx)
    : posts;

  return {
    status: "LIVE_SUBNET",
    sampleSizeN: relevant.length,
    rawSampleSizeN: rows.length,
    relevantSampleSizeN: relevant.length,
    firstSeenUtc: relevant[0]?.timestampUtc ?? null,
    earliestPosts: relevant.slice(0, 5),
  };
}

export function buildSn13Keywords(
  exchange: string,
  asset: string,
  pair?: string | null
): string[] {
  const clean = (v?: string | null) => {
    const t = v?.trim() ?? "";
    return t.length >= 2 && t.toUpperCase() !== "UNKNOWN" ? t : "";
  };
  const normAsset = clean(asset).toUpperCase();
  const normPair = clean(pair).toUpperCase();
  const normExchange = clean(exchange).toUpperCase();

  // Keep queries high-signal: prefer asset + exact pair rather than broad exchange name under keyword_mode="any"
  const picked = [normPair, normAsset].filter(Boolean);
  if (picked.length === 0 && normExchange) {
    picked.push(normExchange);
  }
  return Array.from(new Set(picked)).slice(0, 4);
}

export async function fetchSpreadWithSn13(params: {
  keywords: string[];
  relevanceContext?: { exchange?: string; asset?: string; pair?: string | null };
  apiKey?: string;
  allowServerEnvKey?: boolean;
  timeoutMs?: number;
}): Promise<{
  spread: SpreadContext;
  trace: SubnetTraceEntry;
}> {
  const apiKey =
    params.apiKey?.trim() ||
    (params.allowServerEnvKey === false ? undefined : process.env.MACROCOSMOS_API_KEY?.trim());
  const cleanKeywords = params.keywords
    .map((k) => k.trim())
    .filter((k) => k.length >= 2)
    .slice(0, 4);

  if (!apiKey || cleanKeywords.length === 0) {
    return {
      spread: {
        status: "UNAVAILABLE",
        sampleSizeN: 0,
        firstSeenUtc: null,
        earliestPosts: [],
      },
      trace: {
        netUid: 13,
        name: "Data Universe OnDemand",
        endpoint: `${MACROCOSMOS_ORIGIN}${MACROCOSMOS_PATH}`,
        status: "UNAVAILABLE",
        httpStatus: null,
        latencyMs: 0,
        actualCostUsd: 0,
        payloadSha256: null,
        role: "Social first-seen & spread check (disabled or no key)",
      },
    };
  }

  const started = Date.now();
  try {
    const res = await http2PostJson(
      MACROCOSMOS_ORIGIN,
      MACROCOSMOS_PATH,
      {
        authorization: `Bearer ${apiKey}`,
        "connect-protocol-version": "1",
      },
      {
        source: "X",
        keywords: cleanKeywords,
        keyword_mode: "any",
        limit: 12,
      },
      params.timeoutMs ?? 22_000
    );

    if (res.status < 200 || res.status >= 300) {
      return {
        spread: {
          status: "UNAVAILABLE",
          sampleSizeN: 0,
          firstSeenUtc: null,
          earliestPosts: [],
        },
        trace: {
          netUid: 13,
          name: "Data Universe OnDemand",
          endpoint: `${MACROCOSMOS_ORIGIN}${MACROCOSMOS_PATH}`,
          status: "UNAVAILABLE",
          httpStatus: res.status,
          latencyMs: res.latencyMs,
          actualCostUsd: 0,
          payloadSha256: createHash("sha256").update(res.body, "utf8").digest("hex"),
          role: `Social spread lookup error (HTTP ${res.status})`,
        },
      };
    }

    const spread = parseMacrocosmosSpread(res.body, params.relevanceContext);
    const rawN = spread.rawSampleSizeN ?? spread.sampleSizeN;
    const relN = spread.relevantSampleSizeN ?? spread.sampleSizeN;
    return {
      spread,
      trace: {
        netUid: 13,
        name: "Data Universe OnDemand",
        endpoint: `${MACROCOSMOS_ORIGIN}${MACROCOSMOS_PATH}`,
        status: "LIVE_SUBNET",
        httpStatus: res.status,
        latencyMs: res.latencyMs,
        actualCostUsd: 0.005,
        payloadSha256: createHash("sha256").update(res.body, "utf8").digest("hex"),
        role:
          rawN > 0 && relN === 0
            ? `First-seen & X spread context (${rawN} raw matches, 0 confirmed relevant; never decides verdict)`
            : `First-seen & X spread context (${relN}/${rawN} relevant, never decides verdict)`,
      },
    };
  } catch {
    return {
      spread: {
        status: "UNAVAILABLE",
        sampleSizeN: 0,
        firstSeenUtc: null,
        earliestPosts: [],
      },
      trace: {
        netUid: 13,
        name: "Data Universe OnDemand",
        endpoint: `${MACROCOSMOS_ORIGIN}${MACROCOSMOS_PATH}`,
        status: "UNAVAILABLE",
        httpStatus: null,
        latencyMs: Date.now() - started,
        actualCostUsd: 0,
        payloadSha256: null,
        role: "Social spread lookup timed out or unavailable",
      },
    };
  }
}
