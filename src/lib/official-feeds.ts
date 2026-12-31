import { isAllowlistedUrl, isPrimaryAnnouncementPath } from "./allowlist";
import {
  levenshteinDistance,
  normalizeAsset,
  normalizeExchange,
  parseClaimAssets,
  textMatchesAssetToken,
} from "./rule-engine";
import type { ClaimFields, SubnetTraceEntry } from "./schemas";

export interface DirectFeedCandidate {
  url: string;
  title: string;
  publishedUtc: string | null;
  sourceLabel: string;
}

const DEFAULT_FEED_TIMEOUT_MS = 5_000;
const MONTH_NAMES = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
];

const STOPWORDS = new Set([
  "this",
  "that",
  "will",
  "from",
  "with",
  "have",
  "has",
  "trading",
  "spot",
  "pairs",
  "pair",
  "binance",
  "bybit",
  "okx",
  "upbit",
  "sec",
  "cftc",
  "notice",
  "announcement",
  "official",
]);

function normalizeHeadlineText(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Matches exact or near-verbatim official headlines against the claim quote so
 * 1-letter tickers (e.g. "Hold U in Any Binance Accounts...") match cleanly without
 * relaxing unrelated-asset filtering.
 */
export function hasStrongTitleQuoteOverlap(title: string, quote: string): boolean {
  const normTitle = normalizeHeadlineText(title);
  const normQuote = normalizeHeadlineText(quote);
  if (!normTitle || !normQuote) return false;
  if (normTitle.length >= 20 && normQuote.includes(normTitle)) return true;

  const titleTokens = Array.from(
    new Set(
      normTitle.split(" ").filter((t) => t.length >= 3 && !STOPWORDS.has(t))
    )
  );
  const quoteTokens = new Set(
    normQuote.split(" ").filter((t) => t.length >= 3 && !STOPWORDS.has(t))
  );
  if (titleTokens.length < 4 || quoteTokens.size < 4) return false;
  const overlap = titleTokens.filter((t) => quoteTokens.has(t)).length;
  const shorterLen = Math.min(titleTokens.length, quoteTokens.size);
  return overlap >= 4 && overlap / shorterLen >= 0.6;
}

function dateSynonyms(isoDate: string | null): string[] {
  if (!isoDate) return [];
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return [isoDate.toLowerCase()];
  const monthIdx = Number(m[2]) - 1;
  const dayNum = Number(m[3]);
  const mon = MONTH_NAMES[monthIdx];
  const out = [isoDate.toLowerCase()];
  if (mon && dayNum >= 1 && dayNum <= 31) {
    out.push(`${mon} ${dayNum}`, `${mon} ${m[3]}`);
  }
  return out;
}

async function fetchJsonSafe(
  url: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<unknown> {
  const res = await fetchImpl(url, {
    headers: {
      "User-Agent": "RefractVerifier/1.0 (+https://refract-dusky.vercel.app)",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return null;
  return res.json();
}

async function fetchBinanceCatalogFeed(
  catalogId: number,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  claim?: ClaimFields,
  maxPages = 2
): Promise<DirectFeedCandidate[]> {
  const candidates: DirectFeedCandidate[] = [];
  const fetchPage = async (pageNo: number) => {
    try {
      const data = (await fetchJsonSafe(
        `https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=${catalogId}&pageNo=${pageNo}&pageSize=20`,
        fetchImpl,
        timeoutMs
      )) as {
        data?: {
          catalogs?: Array<{
            articles?: Array<{ code?: string; title?: string; releaseDate?: number }>;
          }>;
        };
      } | null;

      const articles = data?.data?.catalogs?.[0]?.articles ?? [];
      for (const art of articles) {
        if (!art?.code || !art?.title) continue;
        const url = `https://www.binance.com/en/support/announcement/detail/${art.code.trim()}`;
        if (!isAllowlistedUrl(url)) continue;
        const publishedUtc =
          typeof art.releaseDate === "number" && Number.isFinite(art.releaseDate)
            ? new Date(art.releaseDate).toISOString()
            : null;
        candidates.push({
          url,
          title: art.title.trim(),
          publishedUtc,
          sourceLabel: `Binance CMS catalog ${catalogId}`,
        });
      }
    } catch {
      // Ignore transient page failure cleanly
    }
  };

  await fetchPage(1);
  if (maxPages <= 1) {
    return candidates;
  }
  if (claim && candidates.some((c) => scoreFeedCandidate(c, claim) >= 10)) {
    return candidates;
  }
  await fetchPage(2);
  return candidates;
}

async function fetchBybitAnnouncementsFeed(
  type: "new_crypto" | "delistings" | "maintenance_updates",
  fetchImpl: typeof fetch,
  timeoutMs: number,
  claim?: ClaimFields
): Promise<DirectFeedCandidate[]> {
  const candidates: DirectFeedCandidate[] = [];
  const fetchPage = async (page: number) => {
    try {
      const data = (await fetchJsonSafe(
        `https://api.bybit.com/v5/announcements/index?locale=en-US&type=${type}&limit=20&page=${page}`,
        fetchImpl,
        timeoutMs
      )) as {
        result?: {
          list?: Array<{ title?: string; url?: string; dateTimestamp?: number }>;
        };
      } | null;

      const list = data?.result?.list ?? [];
      for (const item of list) {
        if (!item?.url || !item?.title) continue;
        const normalizedUrl = item.url
          .trim()
          .replace(/^https:\/\/announcements\.bybit\.com\/en-US\/article\//i, "https://announcements.bybit.com/en/article/");
        if (!isAllowlistedUrl(normalizedUrl)) continue;
        const publishedUtc =
          typeof item.dateTimestamp === "number" && Number.isFinite(item.dateTimestamp)
            ? new Date(item.dateTimestamp).toISOString()
            : null;
        candidates.push({
          url: normalizedUrl,
          title: item.title.trim(),
          publishedUtc,
          sourceLabel: `Bybit API ${type}`,
        });
      }
    } catch {
      // Ignore transient page failure cleanly
    }
  };

  for (const page of [1, 2]) {
    await fetchPage(page);
  }
  if (type === "maintenance_updates") {
    return candidates;
  }
  if (claim && candidates.some((c) => scoreFeedCandidate(c, claim) >= 10)) {
    return candidates;
  }
  for (const page of [3, 4]) {
    await fetchPage(page);
  }
  return candidates;
}

async function fetchOkxAnnouncementsFeed(
  annType: "announcements-new-listings" | "announcements-delistings",
  fetchImpl: typeof fetch,
  timeoutMs: number,
  claim?: ClaimFields
): Promise<DirectFeedCandidate[]> {
  const candidates: DirectFeedCandidate[] = [];
  const fetchPage = async (page: number) => {
    try {
      const data = (await fetchJsonSafe(
        `https://www.okx.com/api/v5/support/announcements?annType=${annType}&page=${page}`,
        fetchImpl,
        timeoutMs
      )) as {
        data?: Array<{
          details?: Array<{ title?: string; url?: string; pTime?: string | number }>;
        }>;
      } | null;

      const details = data?.data?.[0]?.details ?? [];
      for (const item of details) {
        if (!item?.url || !item?.title) continue;
        const cleanUrl = item.url.trim();
        if (!isAllowlistedUrl(cleanUrl)) continue;
        const ts = Number(item.pTime);
        const publishedUtc =
          Number.isFinite(ts) && ts > 0 ? new Date(ts).toISOString() : null;
        candidates.push({
          url: cleanUrl,
          title: item.title.trim(),
          publishedUtc,
          sourceLabel: `OKX API ${annType}`,
        });
      }
    } catch {
      // Ignore transient page failure cleanly
    }
  };

  for (const page of [1, 2]) {
    await fetchPage(page);
  }
  if (claim && candidates.some((c) => scoreFeedCandidate(c, claim) >= 10)) {
    return candidates;
  }
  for (const page of [3, 4]) {
    await fetchPage(page);
  }
  return candidates;
}

async function fetchSecPressReleasesRss(
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<DirectFeedCandidate[]> {
  try {
    const res = await fetchImpl("https://www.sec.gov/news/pressreleases.rss", {
      headers: {
        "User-Agent": "RefractVerifier/1.0 (contact@refract.verify)",
        Accept: "application/rss+xml, application/xml, text/xml",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const candidates: DirectFeedCandidate[] = [];
    const matches = xml.matchAll(
      /<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>[\s\S]*?(?:<pubDate>([\s\S]*?)<\/pubDate>)?[\s\S]*?<\/item>/gi
    );
    for (const m of matches) {
      const title = m[1]?.trim();
      const link = m[2]?.trim();
      const pubRaw = m[3]?.trim();
      if (!title || !link || !isAllowlistedUrl(link)) continue;
      const parsedDate = pubRaw ? new Date(pubRaw) : null;
      candidates.push({
        url: link,
        title,
        publishedUtc:
          parsedDate && !Number.isNaN(parsedDate.getTime())
            ? parsedDate.toISOString()
            : null,
        sourceLabel: "SEC Press Releases RSS",
      });
      if (candidates.length >= 20) break;
    }
    return candidates;
  } catch {
    return [];
  }
}

async function fetchUpbitTradeNotices(
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<DirectFeedCandidate[]> {
  try {
    const data = (await fetchJsonSafe(
      "https://api-manager.upbit.com/api/v1/announcements?os=web&page=1&per_page=20&category=all",
      fetchImpl,
      timeoutMs
    )) as {
      data?: {
        notices?: Array<{ id?: number | string; title?: string; listed_at?: string }>;
      };
    } | null;

    const notices = data?.data?.notices ?? [];
    const candidates: DirectFeedCandidate[] = [];
    for (const item of notices) {
      if (item?.id === undefined || !item?.title) continue;
      const url = `https://upbit.com/service_center/notice?id=${String(item.id).trim()}`;
      if (!isAllowlistedUrl(url)) continue;
      const parsed = item.listed_at ? new Date(item.listed_at) : null;
      candidates.push({
        url,
        title: item.title.trim(),
        publishedUtc: parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null,
        sourceLabel: "Upbit Trade Notices API",
      });
    }
    return candidates;
  } catch {
    return [];
  }
}

function extractTitleTickers(title: string): string[] {
  const raw = title.match(/\b[A-Z0-9]{4,14}\b/g) ?? [];
  const out = new Set<string>();
  for (const tok of raw) {
    out.add(tok);
    const base = tok.replace(/(USDT|USDC|USD|PERP)$/i, "");
    if (base.length >= 4) out.add(base);
  }
  return Array.from(out);
}

export function scoreFeedCandidate(
  candidate: DirectFeedCandidate,
  claim: ClaimFields
): number {
  const titleLower = candidate.title.toLowerCase();
  const parsedAssets = parseClaimAssets(claim.asset);
  const singleAsset = normalizeAsset(claim.asset ?? "UNKNOWN");
  const candidateAssets =
    parsedAssets.length > 0
      ? parsedAssets
      : singleAsset.length >= 2 && singleAsset !== "UNKNOWN" && singleAsset !== "CRYPTO"
        ? [singleAsset]
        : [];
  const quoteClaim = (claim.quote ?? "").toLowerCase();

  let score = 0;

  let assetScore = 0;
  for (const sym of candidateAssets) {
    const cleanSym = sym.replace(/[^A-Z0-9]/gi, "").toUpperCase();
    if (cleanSym.length >= 2 && textMatchesAssetToken(candidate.title, cleanSym)) {
      assetScore = Math.min(16, assetScore === 0 ? 12 : assetScore + 4);
    }
  }
  if (assetScore === 0) {
    const titleTickers = extractTitleTickers(candidate.title);
    for (const sym of candidateAssets) {
      const cleanSym = sym.replace(/[^A-Z0-9]/gi, "").toUpperCase();
      if (cleanSym.length < 4) continue;
      if (titleTickers.some((tk) => tk.length >= 4 && levenshteinDistance(cleanSym, tk) <= 1)) {
        assetScore = 8;
        break;
      }
    }
  }
  score += assetScore;

  const pairTokens = [
    ...(claim.pairs ?? []),
    ...(claim.pair ? [claim.pair] : []),
  ]
    .map((p) => p.replace(/[^A-Za-z0-9]/g, "").toLowerCase())
    .filter((p) => p.length >= 4);
  let pairScore = 0;
  for (const sym of pairTokens) {
    if (titleLower.includes(sym)) {
      pairScore = 10;
      break;
    }
  }
  score += pairScore;

  let isGenericBasketMatch = false;
  // Generic basket notices omit individual tickers from titles ("OKX to delist several margin trading pairs", "Bybit to Delist 2 Token(s)", "Delisting of 2 USDC Perpetual Contracts", "Binance Futures Will Launch Multiple", "bStocks")
  const isGenericDelistTitle =
    (claim.action === "DELISTING" || claim.action === "PAIR_REMOVAL") &&
    /\b(?:several|multiple|removal of spot trading pairs|margin trading pairs|\d+\s+tokens?\(s\)?|\d+\s+token\(s\)|\d+\s+trading\s+pairs?\(s\)?|\d+\s+trading\s+pair\(s\)|selected\s+(?:spot|margin|perpetual|trading)\s+pairs?|\d+\s+(?:(?:usdc|usdt|coin-?m|usd[sⓈ]-?m|inverse|linear)\s+)?(?:perpetual|futures)\s+contracts?|(?:usdc|usdt)\s+perpetual\s+contracts?)\b/i.test(
      titleLower
    );
  const isGenericListingTitle =
    claim.action === "LISTING" &&
    /\b(?:multiple|several|bstocks|tokenized\s+stocks?|\d+\s+new\s+(?:spot|perpetual|trading)|adds?\s+new\b.*\btrading\s+pairs?)\b/i.test(
      titleLower
    );
  if (assetScore === 0 && (isGenericDelistTitle || isGenericListingTitle)) {
    const sameExchange =
      normalizeExchange(claim.exchange ?? "UNKNOWN") === "UNKNOWN" ||
      candidate.sourceLabel.toUpperCase().includes(normalizeExchange(claim.exchange ?? ""));
    const claimTs = claim.effectiveDate ? Date.parse(claim.effectiveDate) : Number.NaN;
    const pubTs = candidate.publishedUtc ? Date.parse(candidate.publishedUtc) : Number.NaN;
    const nearWindow =
      Number.isFinite(claimTs) && Number.isFinite(pubTs)
        ? Math.abs(claimTs - pubTs) <= 14 * 86_400_000
        : false;
    if (sameExchange && (nearWindow || /\b(?:margin|spot|perpetual|futures|bstock)\b/i.test(quoteClaim))) {
      isGenericBasketMatch = true;
      score += 4;
      const claimWantsUsdcPerp =
        /\b[A-Z0-9]{2,14}PERP\b/.test(claim.asset ?? "") ||
        /\b[A-Z0-9]{2,14}PERP\b/.test(claim.pair ?? "") ||
        /\b[A-Z0-9]{2,14}PERP\b/.test(claim.quote ?? "") ||
        /\busdc\s+perpetual\b/i.test(quoteClaim) ||
        (claim.pair ?? "").toUpperCase().endsWith("/USDC") ||
        (claim.pair ?? "").toUpperCase().endsWith("/PERP");
      if (claimWantsUsdcPerp && /\busdc\s+perpetual\b/i.test(titleLower)) {
        score += 12;
      }
    }
  }

  const strongTitleOverlap = hasStrongTitleQuoteOverlap(candidate.title, claim.quote ?? "");
  if (strongTitleOverlap) {
    score += 18;
  }

  // Never emit unrelated-asset announcements merely because action/date words happen to overlap.
  if (
    candidateAssets.length > 0 &&
    assetScore === 0 &&
    pairScore === 0 &&
    !isGenericBasketMatch &&
    !strongTitleOverlap
  ) {
    return 0;
  }

  for (const dTok of dateSynonyms(claim.effectiveDate)) {
    if (titleLower.includes(dTok) || (candidate.publishedUtc ?? "").toLowerCase().includes(dTok)) {
      score += 6;
      break;
    }
  }

  const quoteWords = (quoteClaim.match(/\b[a-z0-9-]{4,24}\b/g) ?? []).filter(
    (w) => !STOPWORDS.has(w)
  );
  for (const word of quoteWords.slice(0, 8)) {
    if (titleLower.includes(word)) score += 2;
  }

  if (
    (claim.action === "LISTING" && /\b(?:list|listing|launch|new|adds)\b/i.test(titleLower)) ||
    ((claim.action === "DELISTING" || claim.action === "PAIR_REMOVAL") &&
      /\b(?:delist|delisting|removal|remove)\b/i.test(titleLower)) ||
    (claim.action === "REGULATORY_ACTION" &&
      /\b(?:sec|approves|proposes|charges|hosts|publishes|seeks)\b/i.test(titleLower))
  ) {
    score += 6;
  }

  const claimMentionsRiskOrPromo =
    /\b(?:risk limit|funding rate|tick size|collateral|lending|loans?|flexible loans?|vip loan|promotion|earn|margin|airdrop|share|rewards?|competition|tournament|voucher|bonus|yield|hold|activity|campaign|festival|warning|caution|maintenance|upgrade)\b/i.test(
      quoteClaim
    );
  if (
    !claimMentionsRiskOrPromo &&
    /\b(?:risk limit|funding rate|tick size|collateral and lending|easy earn|simple earn|airdrop|season|share up to|copy trading|vip loan)\b/i.test(
      titleLower
    )
  ) {
    score -= 15;
  }

  return score;
}

export const SUPERSEDING_FEED_TITLE_RE =
  /\b(?:postpone|postponed|reschedule|rescheduled|delay|delayed|resume\s+listing|cancel|canceled|cancelled|revised)\b/i;

export async function queryDirectOfficialFeeds(params: {
  claim: ClaimFields;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{
  urls: string[];
  candidates?: DirectFeedCandidate[];
  trace: SubnetTraceEntry;
}> {
  const started = Date.now();
  const timeoutMs = params.timeoutMs ?? DEFAULT_FEED_TIMEOUT_MS;
  const fetchImpl = params.fetchImpl ?? fetch;
  const exchange = normalizeExchange(params.claim.exchange ?? "UNKNOWN");

  const tasks: Array<Promise<DirectFeedCandidate[]>> = [];
  if (exchange === "BINANCE" || exchange === "UNKNOWN") {
    tasks.push(fetchBinanceCatalogFeed(48, fetchImpl, timeoutMs, params.claim, 2));
    tasks.push(fetchBinanceCatalogFeed(161, fetchImpl, timeoutMs, params.claim, 2));
    tasks.push(fetchBinanceCatalogFeed(49, fetchImpl, timeoutMs, params.claim, 1));
    tasks.push(fetchBinanceCatalogFeed(93, fetchImpl, timeoutMs, params.claim, 1));
    tasks.push(fetchBinanceCatalogFeed(157, fetchImpl, timeoutMs, params.claim, 1));
  }
  if (exchange === "BYBIT" || exchange === "UNKNOWN") {
    tasks.push(fetchBybitAnnouncementsFeed("new_crypto", fetchImpl, timeoutMs, params.claim));
    tasks.push(fetchBybitAnnouncementsFeed("delistings", fetchImpl, timeoutMs, params.claim));
    tasks.push(fetchBybitAnnouncementsFeed("maintenance_updates", fetchImpl, timeoutMs, params.claim));
  }
  if (exchange === "OKX" || exchange === "UNKNOWN") {
    tasks.push(fetchOkxAnnouncementsFeed("announcements-new-listings", fetchImpl, timeoutMs, params.claim));
    tasks.push(fetchOkxAnnouncementsFeed("announcements-delistings", fetchImpl, timeoutMs, params.claim));
  }
  if (exchange === "SEC" || exchange === "UNKNOWN") {
    tasks.push(fetchSecPressReleasesRss(fetchImpl, timeoutMs));
  }
  if (exchange === "UPBIT" || exchange === "UNKNOWN") {
    tasks.push(fetchUpbitTradeNotices(fetchImpl, timeoutMs));
  }

  if (tasks.length === 0) {
    return {
      urls: [],
      trace: {
        netUid: null,
        name: "Direct Official Feed",
        endpoint: "local://direct-official-feeds",
        status: "UNAVAILABLE",
        httpStatus: null,
        latencyMs: Date.now() - started,
        actualCostUsd: 0,
        payloadSha256: null,
        role: `No direct JSON/RSS feed adapter for ${exchange}; falling back to SN22 Desearch`,
      },
    };
  }

  const allGroups = await Promise.all(tasks);
  const flat = allGroups.flat();
  const dedup = new Map<string, DirectFeedCandidate>();
  for (const item of flat) {
    if (!dedup.has(item.url)) dedup.set(item.url, item);
  }

  const allRanked = [...dedup.values()]
    .filter((candidate) => isPrimaryAnnouncementPath(candidate.url))
    .map((candidate) => ({
      candidate,
      score: scoreFeedCandidate(candidate, params.claim),
    }))
    .sort((a, b) => b.score - a.score);

  const ranked = allRanked.filter((entry) => entry.score > 0).slice(0, 6);
  const selectedUrls = new Set(ranked.map((r) => r.candidate.url));
  const exchangeUpper = normalizeExchange(params.claim.exchange ?? "UNKNOWN");
  const claimAssets = parseClaimAssets(params.claim.asset ?? "UNKNOWN").map((a) =>
    a.replace(/[^A-Z0-9]/gi, "").toUpperCase()
  );
  const extraSuperseding: typeof ranked = [];
  for (const entry of allRanked) {
    if (extraSuperseding.length >= 3) break;
    if (selectedUrls.has(entry.candidate.url)) continue;
    if (!SUPERSEDING_FEED_TITLE_RE.test(entry.candidate.title)) continue;
    const sameEx =
      exchangeUpper === "UNKNOWN" ||
      entry.candidate.sourceLabel.toUpperCase().includes(exchangeUpper);
    const matchesAsset =
      entry.score > 0 ||
      claimAssets.some((sym) => textMatchesAssetToken(entry.candidate.title, sym));
    if (sameEx && matchesAsset) {
      selectedUrls.add(entry.candidate.url);
      extraSuperseding.push(entry);
    }
  }
  const selected = [...ranked, ...extraSuperseding];

  if (flat.length === 0) {
    return {
      urls: [],
      candidates: [],
      trace: {
        netUid: null,
        name: "Direct Official Feed",
        endpoint: "local://direct-official-feeds",
        status: "UNAVAILABLE",
        httpStatus: null,
        latencyMs: Date.now() - started,
        actualCostUsd: 0,
        payloadSha256: null,
        role: "Direct exchange feed unreachable or returned 0 items (likely regional/WAF block); falling back to SN22 Desearch",
      },
    };
  }

  return {
    urls: selected.map((r) => r.candidate.url),
    candidates: selected.map((r) => r.candidate),
    trace: {
      netUid: null,
      name: "Direct Official Feed",
      endpoint: "local://direct-official-feeds",
      status: "LOCAL_RULE",
      httpStatus: 200,
      latencyMs: Date.now() - started,
      actualCostUsd: 0,
      payloadSha256: null,
      role: `Queried ${flat.length} official feed items directly (${selected.length} allowlisted candidate URLs)`,
    },
  };
}
