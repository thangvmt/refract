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
  fetchedVia:
    | "BINANCE_CMS_API"
    | "UPBIT_NOTICE_API"
    | "NEXT_DATA_JSON"
    | "DIRECT_HTML";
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

export function isPrimaryAnnouncementPathOnAllowlistedHost(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  if (!OFFICIAL_PRIMARY_ALLOWLIST.has(host)) {
    return true;
  }
  const pathname = parsed.pathname;
  switch (host) {
    case "www.binance.com":
      return /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?support\/announcement\/.+/i.test(pathname);
    case "www.okx.com":
      return (
        /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?help\/(?!section(?:\/|$)|category(?:\/|$)|search(?:\/|$)|home(?:\/|$)).+/i.test(
          pathname
        ) && !/(?:^|\/|-)faq(?:\/|$|-)/i.test(pathname)
      );
    case "announcements.bybit.com":
      return /\/article\/.+/i.test(pathname);
    case "upbit.com":
      return (
        /^\/service_center\/notice\/.+/i.test(pathname) ||
        (/^\/service_center\/notice\/?$/i.test(pathname) && parsed.searchParams.has("id"))
      );
    case "www.sec.gov":
      return /^\/(?:newsroom\/press-releases|news\/press-release|litigation|enforcement-litigation)\/.+/i.test(
        pathname
      );
    case "www.cftc.gov":
      return /^\/PressRoom\/PressReleases\/.+/i.test(pathname);
    case "blog.coinbase.com":
      return pathname.replace(/\/+$/, "").length > 0;
    case "www.coinbase.com":
      return /^\/blog\/.+/i.test(pathname);
    default:
      return false;
  }
}

/**
 * Restricts verification and search hits to official announcement / press-release paths,
 * blocking generic market ticker index pages (/markets/index/*) or topic hubs (/featured-topics/*).
 */
export function isPrimaryAnnouncementPath(rawUrl: string): boolean {
  return isAllowlistedUrl(rawUrl) && isPrimaryAnnouncementPathOnAllowlistedHost(rawUrl);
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

/**
 * Extracts Upbit numeric notice ID from allowlisted upbit.com notice URLs.
 */
export function extractUpbitNoticeId(rawUrl: string): string | null {
  let parsed: URL;
  try {
    parsed = assertAllowlistedUrl(rawUrl);
  } catch {
    return null;
  }
  if (parsed.hostname.toLowerCase() !== "upbit.com") {
    return null;
  }
  const queryId = parsed.searchParams.get("id")?.trim();
  if (queryId && /^\d{1,12}$/.test(queryId)) {
    return queryId;
  }
  const pathMatch = parsed.pathname.match(/\/service_center\/notice\/(\d{1,12})\/?$/i);
  return pathMatch?.[1] ?? null;
}

function cleanHtmlString(fragment: string): string {
  return fragment
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeTimestampUtc(raw: unknown): string | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    const ms = raw > 1e12 ? raw : raw * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof raw === "string" && raw.trim()) {
    const num = Number(raw.trim());
    if (Number.isFinite(num) && num > 1e9) {
      const ms = num > 1e12 ? num : num * 1000;
      const d = new Date(ms);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    const d = new Date(raw.trim());
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}

/**
 * Extracts structured title, body, and publish timestamp from Next.js __NEXT_DATA__ JSON
 * (used by OKX Support and Bybit Announcements).
 */
export function extractNextDataAnnouncement(
  html: string
): { title: string; bodyText: string; publishedUtc: string | null } | null {
  const match = html.match(
    /<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i
  );
  if (!match?.[1]) return null;

  let root: unknown;
  try {
    root = JSON.parse(match[1]);
  } catch {
    return null;
  }

  let bestTitle = "";
  let bestPrimaryBody = "";
  let bestDescFallback = "";
  let bestPublished: string | null = null;

  const visit = (node: unknown, depth: number) => {
    if (!node || typeof node !== "object" || depth > 12) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    const obj = node as Record<string, unknown>;
    for (const key of ["title", "headline", "subject"]) {
      const val = obj[key];
      if (typeof val === "string") {
        const cleaned = cleanHtmlString(val);
        if (cleaned.length > bestTitle.length && cleaned.length <= 300) {
          bestTitle = cleaned;
        }
      }
    }
    for (const key of ["content_html", "articleContent", "contentBody", "content", "body"]) {
      const val = obj[key];
      if (typeof val === "string") {
        const cleaned = cleanHtmlString(val);
        if (cleaned.length > bestPrimaryBody.length) {
          bestPrimaryBody = cleaned;
        }
      }
    }
    if (typeof obj.description === "string") {
      const cleaned = cleanHtmlString(obj.description);
      if (cleaned.length > bestDescFallback.length) {
        bestDescFallback = cleaned;
      }
    }
    if (!bestPublished) {
      for (const key of [
        "publishTime",
        "publishDate",
        "publishedAt",
        "releaseDate",
        "dateTimestamp",
        "createdAt",
      ]) {
        if (obj[key] !== undefined && obj[key] !== null) {
          const ts = normalizeTimestampUtc(obj[key]);
          if (ts) {
            bestPublished = ts;
            break;
          }
        }
      }
    }
    for (const child of Object.values(obj)) {
      if (child && typeof child === "object") {
        visit(child, depth + 1);
      }
    }
  };

  visit(root, 0);
  const finalBody = bestPrimaryBody.length >= 40 ? bestPrimaryBody : bestDescFallback;
  if (finalBody.length < 40) return null;
  return {
    title: bestTitle || "Official Notice",
    bodyText: finalBody,
    publishedUtc: bestPublished,
  };
}

/**
 * Extracts main article body and publication timestamp from SEC / CFTC regulator pages.
 */
export function extractRegulatorPressRelease(html: string): {
  title: string;
  bodyText: string;
  publishedUtc: string | null;
} {
  const h1Match = html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
  const titleTagMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title =
    (h1Match?.[1] ? cleanHtmlString(h1Match[1]) : "") ||
    (titleTagMatch?.[1] ? cleanHtmlString(titleTagMatch[1]) : "") ||
    "Official Notice";

  const metaDateMatch =
    html.match(/<meta[^>]+(?:property|name)=["'](?:article:published_time|date|pubdate)["'][^>]+content=["']([^"']+)["']/i) ??
    html.match(/<time[^>]+datetime=["']([^"']+)["']/i);
  const publishedUtc = metaDateMatch?.[1]
    ? normalizeTimestampUtc(metaDateMatch[1])
    : null;

  const articleMatch =
    html.match(/<article[^>]*>([\s\S]*?)<\/article>/i) ??
    html.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
  const bodyText = articleMatch?.[1]
    ? cleanHtmlString(articleMatch[1])
    : cleanHtmlString(html);

  return { title, bodyText, publishedUtc };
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

  const upbitId = extractUpbitNoticeId(parsed.toString());
  if (upbitId) {
    const apiUrl = `https://api-manager.upbit.com/api/v1/announcements/${encodeURIComponent(
      upbitId
    )}`;
    const res = await fetchFn(apiUrl, {
      method: "GET",
      redirect: "error",
      headers: {
        "User-Agent": "RefractProofEngine/1.0 (+https://refract-dusky.vercel.app)",
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      throw new Error(`Upbit Notice API returned HTTP ${res.status}`);
    }

    const { text, byteLength } = await readResponseWithCap(res, maxBytes);
    const payload = JSON.parse(text) as {
      data?: {
        title?: string;
        body?: string;
        created_at?: string;
        listed_at?: string;
      };
    };
    const title = payload.data?.title?.trim();
    const rawBody = payload.data?.body;
    if (!title || !rawBody) {
      throw new Error("Upbit Notice API response missing title or body");
    }

    return {
      officialUrl: parsed.toString(),
      domain,
      title,
      publishedUtc: normalizeTimestampUtc(payload.data?.created_at ?? payload.data?.listed_at),
      bodyText: cleanHtmlString(rawBody),
      fetchedVia: "UPBIT_NOTICE_API",
      httpStatus: res.status,
      byteLength,
    };
  }

  let fetchTargetUrl = parsed.toString();
  if (domain === "announcements.bybit.com" && /^\/en-us\//i.test(parsed.pathname)) {
    const canon = new URL(parsed.toString());
    canon.pathname = parsed.pathname.replace(/^\/en-us\//i, "/en/");
    fetchTargetUrl = canon.toString();
  }

  const userAgent =
    domain === "www.sec.gov" || domain === "www.cftc.gov"
      ? "RefractProofEngine/1.0 (contact@tatthang.io)"
      : "Mozilla/5.0 (compatible; RefractProofEngine/1.0)";

  const doGet = (target: string) =>
    fetchFn(target, {
      method: "GET",
      redirect: "error",
      headers: {
        "User-Agent": userAgent,
        Accept: "text/html,application/xhtml+xml,application/json",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

  let res: Response;
  if (domain === "www.okx.com" && /^\/help\//i.test(parsed.pathname)) {
    const enUsUrl = `https://www.okx.com/en-us${parsed.pathname}${parsed.search}`;
    try {
      res = await doGet(fetchTargetUrl);
      if (res.status >= 300 && res.status < 400) {
        res = await doGet(enUsUrl);
      }
    } catch {
      res = await doGet(enUsUrl);
    }
  } else if (
    domain === "announcements.bybit.com" &&
    /^\/en(?:-us)?\/article\//i.test(parsed.pathname)
  ) {
    const altUrl = new URL(parsed.toString());
    altUrl.pathname = /^\/en-us\//i.test(fetchTargetUrl.replace(/^https:\/\/announcements\.bybit\.com/i, ""))
      ? parsed.pathname.replace(/^\/en-us\//i, "/en/")
      : parsed.pathname.replace(/^\/en(?:-us)?\//i, "/en-US/");
    try {
      res = await doGet(fetchTargetUrl);
      if (!res.ok) {
        res = await doGet(altUrl.toString());
      }
    } catch {
      res = await doGet(altUrl.toString());
    }
  } else {
    res = await doGet(fetchTargetUrl);
  }

  if (!res.ok) {
    throw new Error(`Official source returned HTTP ${res.status}`);
  }

  const { text, byteLength } = await readResponseWithCap(res, maxBytes);

  if (domain === "www.okx.com" || domain === "announcements.bybit.com") {
    const nextData = extractNextDataAnnouncement(text);
    if (nextData) {
      return {
        officialUrl: parsed.toString(),
        domain,
        title: nextData.title,
        publishedUtc: nextData.publishedUtc,
        bodyText: nextData.bodyText,
        fetchedVia: "NEXT_DATA_JSON",
        httpStatus: res.status,
        byteLength,
      };
    }
    if (domain === "www.okx.com") {
      const okxArticle = extractRegulatorPressRelease(text);
      if (okxArticle.bodyText.length >= 40) {
        return {
          officialUrl: parsed.toString(),
          domain,
          title: okxArticle.title.replace(/\s*\|\s*OKX\s*$/i, ""),
          publishedUtc: okxArticle.publishedUtc,
          bodyText: okxArticle.bodyText,
          fetchedVia: "DIRECT_HTML",
          httpStatus: res.status,
          byteLength,
        };
      }
    }
  }

  if (domain === "www.sec.gov" || domain === "www.cftc.gov") {
    const reg = extractRegulatorPressRelease(text);
    if (!reg.bodyText) {
      throw new Error("Regulator page returned empty article content");
    }
    const cleanedBody = reg.bodyText
      .replace(/^More in this Section[\s\S]{0,400}?\bPress Release\b\s*/i, "")
      .trim();
    return {
      officialUrl: parsed.toString(),
      domain,
      title: reg.title,
      publishedUtc: reg.publishedUtc,
      bodyText: cleanedBody || reg.bodyText,
      fetchedVia: "DIRECT_HTML",
      httpStatus: res.status,
      byteLength,
    };
  }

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
