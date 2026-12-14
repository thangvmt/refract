import { isIP } from "node:net";

export const OFFICIAL_PRIMARY_ALLOWLIST = new Set<string>([
  "www.binance.com",
  "www.coinbase.com",
  "blog.coinbase.com",
  "www.okx.com",
  "announcements.bybit.com",
  "upbit.com",
  "www.sec.gov",
  "www.cftc.gov",
]);

export const MAX_SOURCE_FETCH_BYTES = 200 * 1024;
export const DEFAULT_SOURCE_TIMEOUT_MS = 8000;

export interface OfficialFetchResult {
  officialUrl: string;
  domain: string;
  title: string;
  publishedUtc: string | null;
  bodyText: string;
  fetchedVia: "BINANCE_CMS_API" | "DIRECT_HTML";
  httpStatus: number;
  byteLength: number;
}

function isIpLiteralOrPrivateHost(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (
    clean === "localhost" ||
    clean.endsWith(".localhost") ||
    clean.endsWith(".local") ||
    clean.endsWith(".internal")
  ) {
    return true;
  }
  return isIP(clean) !== 0;
}

/**
 * Validates that rawUrl uses HTTPS, contains no credentials or IP literals,
 * and matches the exact primary-source allowlist.
 */
export function assertAllowlistedUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`Invalid official source URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "https:") {
    throw new Error(`Blocked non-HTTPS official source URL: ${parsed.protocol}`);
  }

  if (parsed.username || parsed.password) {
    throw new Error("Blocked URL containing embedded credentials");
  }

  if (parsed.port && parsed.port !== "443") {
    throw new Error(`Blocked non-standard port on official URL: ${parsed.port}`);
  }

  const host = parsed.hostname.toLowerCase();
  if (isIpLiteralOrPrivateHost(host)) {
    throw new Error(`Blocked IP literal or local hostname: ${host}`);
  }

  if (!OFFICIAL_PRIMARY_ALLOWLIST.has(host)) {
    throw new Error(`Hostname is not in official primary allowlist: ${host}`);
  }

  return parsed;
}

export function isAllowlistedUrl(rawUrl: string): boolean {
  try {
    assertAllowlistedUrl(rawUrl);
    return true;
  } catch {
    return false;
  }
}

/**
 * Extracts the Binance announcement articleCode from URLs such as
 * https://www.binance.com/en/support/announcement/detail/<32-hex-code>
 * or .../support/announcement/<slug>-<32-hex-code>
 */
export function extractBinanceArticleCode(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = assertAllowlistedUrl(rawUrl);
  } catch {
    return null;
  }

  if (parsed.hostname.toLowerCase() !== "www.binance.com") {
    return null;
  }

  const match = parsed.pathname.match(
    /\/support\/announcement\/(?:detail\/)?(?:.*-)?([a-f0-9]{32})\/?$/i
  );
  if (match?.[1]) {
    return match[1].toLowerCase();
  }

  const detailFallback = parsed.pathname.match(
    /\/support\/announcement\/detail\/([a-zA-Z0-9_-]{8,64})\/?$/
  );
  return detailFallback?.[1] ?? null;
}

interface CmsNode {
  text?: unknown;
  child?: unknown;
}

/**
 * Recursively extracts readable plain text from Binance CMS JSON rich-text body strings.
 */
export function flattenBinanceCmsBody(bodyStr: string): string {
  let root: CmsNode;
  try {
    root = JSON.parse(bodyStr) as CmsNode;
  } catch {
    return bodyStr.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  }

  const parts: string[] = [];
  const walk = (node: unknown) => {
    if (!node || typeof node !== "object") return;
    const obj = node as CmsNode;
    if (typeof obj.text === "string" && obj.text.length > 0) {
      parts.push(obj.text);
    }
    if (Array.isArray(obj.child)) {
      for (const child of obj.child) {
        walk(child);
      }
      parts.push(" ");
    }
  };

  walk(root);
  return parts.join("").replace(/\s+/g, " ").trim();
}

export function stripHtmlToText(html: string): { title: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch?.[1]?.replace(/\s+/g, " ").trim() ?? "Official Notice";

  const withoutScripts = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ");

  const text = withoutScripts
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

  return { title, text };
}

async function readResponseWithCap(
  response: Response,
  maxBytes: number
): Promise<{ text: string; byteLength: number }> {
  if (!response.body) {
    return { text: "", byteLength: 0 };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    const remaining = maxBytes - total;
    if (remaining <= 0) {
      await reader.cancel();
      break;
    }

    if (value.byteLength > remaining) {
      chunks.push(value.subarray(0, remaining));
      total += remaining;
      await reader.cancel();
      break;
    }

    chunks.push(value);
    total += value.byteLength;
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return {
    text: new TextDecoder("utf-8", { fatal: false }).decode(merged),
    byteLength: total,
  };
}

/**
 * Fetches official announcement text safely under SSRF allowlist, redirect denial,
 * timeout, and response byte caps. Uses Binance's public CMS API to bypass HTML AWS WAF.
 */
export async function fetchOfficialSource(
  rawUrl: string,
  options?: {
    timeoutMs?: number;
    maxBytes?: number;
    fetchImpl?: typeof fetch;
  }
): Promise<OfficialFetchResult> {
  const parsed = assertAllowlistedUrl(rawUrl);
  const timeoutMs = options?.timeoutMs ?? DEFAULT_SOURCE_TIMEOUT_MS;
  const maxBytes = options?.maxBytes ?? MAX_SOURCE_FETCH_BYTES;
  const fetchFn = options?.fetchImpl ?? fetch;
  const domain = parsed.hostname.toLowerCase();

  const binanceCode = extractBinanceArticleCode(parsed.toString());
  if (binanceCode) {
    const apiUrl = `https://www.binance.com/bapi/composite/v1/public/cms/article/detail/query?articleCode=${encodeURIComponent(
      binanceCode
    )}`;
    const res = await fetchFn(apiUrl, {
      method: "GET",
      redirect: "error",
      headers: {
        "User-Agent": "RefractProofEngine/1.0 (+https://refract.app)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      throw new Error(`Binance CMS API returned HTTP ${res.status}`);
    }

    const { text, byteLength } = await readResponseWithCap(res, maxBytes);
    const payload = JSON.parse(text) as {
      code?: string;
      data?: {
        title?: string;
        body?: string;
        publishDate?: number;
      };
    };

    const title = payload.data?.title?.trim();
    const rawBody = payload.data?.body;
    if (!title || !rawBody) {
      throw new Error("Binance CMS API response missing title or body");
    }

    const publishMs = payload.data?.publishDate;
    const publishedUtc =
      typeof publishMs === "number" && Number.isFinite(publishMs)
        ? new Date(publishMs).toISOString()
        : null;

    return {
      officialUrl: parsed.toString(),
      domain,
      title,
      publishedUtc,
      bodyText: flattenBinanceCmsBody(rawBody),
      fetchedVia: "BINANCE_CMS_API",
      httpStatus: res.status,
      byteLength,
    };
  }

  const userAgent =
    domain === "www.sec.gov" || domain === "www.cftc.gov"
      ? "RefractProofEngine/1.0 (contact@tatthang.io)"
      : "Mozilla/5.0 (compatible; RefractProofEngine/1.0)";

  const res = await fetchFn(parsed.toString(), {
    method: "GET",
    redirect: "error",
    headers: {
      "User-Agent": userAgent,
      Accept: "text/html,application/xhtml+xml,application/json",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    throw new Error(`Official source returned HTTP ${res.status}`);
  }

  const { text, byteLength } = await readResponseWithCap(res, maxBytes);
  const { title, text: cleanText } = stripHtmlToText(text);
  if (!cleanText) {
    throw new Error("Official source returned empty content (possible WAF challenge)");
  }

  return {
    officialUrl: parsed.toString(),
    domain,
    title,
    publishedUtc: null,
    bodyText: cleanText,
    fetchedVia: "DIRECT_HTML",
    httpStatus: res.status,
    byteLength,
  };
}
