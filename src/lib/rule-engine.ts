import { createHash } from "node:crypto";
import {
  isAllowlistedUrl,
  isPrimaryAnnouncementPathOnAllowlistedHost,
} from "./allowlist";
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
  unverifiedExtraText?: string[];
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

export function isPayoutOrPrivateRevenueClaim(claim: ClaimFields): boolean {
  if (normalizeExchange(claim.exchange) !== "UNKNOWN") return false;
  if (claim.action !== "UNKNOWN") return false;
  return /\b(?:original content rewards|total payouts?|next payout|creator revenue|revenue sharing|ad revenue|stripe payout|payout history|payout summary|estimated earnings?|monthly earnings?)\b/i.test(
    claim.quote
  );
}

export function normalizeAsset(raw: string): string {
  return raw.trim().toUpperCase().replace(/^\$/, "").replace(/\s+/g, "");
}

export function parseClaimAssets(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;/]+|\s+\band\b\s+|\s*&\s*/i)) {
    const clean = normalizeAsset(part);
    if (!clean || clean === "UNKNOWN" || clean === "CRYPTO" || clean === "AND" || clean === "OR") {
      continue;
    }
    if (!seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const SLASHLESS_QUOTE_STOP = new Set([
  "USD",
  "USDT",
  "USDC",
  "BTC",
  "ETH",
  "BNB",
  "TRY",
  "SPOT",
  "COPY",
]);

export function levenshteinDistance(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 1) return 99;
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const temp = dp[j];
      dp[j] =
        a[i - 1] === b[j - 1]
          ? prev
          : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = temp;
    }
  }
  return dp[b.length];
}

export function textMatchesAssetToken(text: string, rawAsset: string): boolean {
  const token = normalizeAsset(rawAsset).replace(/[^A-Z0-9]/g, "");
  if (token.length < 2 || token === "UNKNOWN" || token === "CRYPTO") {
    return false;
  }

  // Strip financial-rate phrases when ticker collides with APR/APY terminology
  const textForExactWord =
    token === "APR" || token === "APY"
      ? text.replace(
          /\b\d+(?:\.\d+)?%\s*(?:APR|APY)\b|\b(?:(?:the\s+)?base|real[- ]?time|bonus|tiered|simple\s+earn|earn|flexible|locked|staking|annual|est\.?|estimated|high|higher|up\s+to\s+\d+(?:\.\d+)?%?)\s+(?:APR|APY)\b|\b(?:APR|APY)\s+(?:offers?|rates?|rewards?|boost|bonus|tiers?|up\s+to)\b/gi,
          " "
        )
      : text;

  // 1. Exact uppercase word boundary (prevents lowercase English words like "on", "in", "for", "all" matching tickers)
  if (new RegExp(`\\b${escapeRegex(token)}\\b`).test(textForExactWord)) {
    return true;
  }

  // 2. OKX camelCase tokenized equity prefix (e.g. xKO <-> XKO, xBRKB <-> XBRKB; rejects KO or substrings)
  if (token.startsWith("X") && token.length >= 3) {
    if (new RegExp(`\\bx${escapeRegex(token.slice(1))}\\b`).test(text)) {
      return true;
    }
  }

  // 3. Concatenated pair base asset (e.g. BILIUSDT <-> BILI, xKOUSDC <-> XKO; rejects USDT as base)
  const concatMatches =
    text.match(/\b([A-Za-z0-9]{2,14})(USDT|USDC|BTC|ETH|BNB|TRY|USD|PERP)\b/g) ?? [];
  for (const raw of concatMatches) {
    const m = raw.match(/^([A-Za-z0-9]{2,14})(USDT|USDC|BTC|ETH|BNB|TRY|USD|PERP)$/);
    if (!m) continue;
    const baseUpper = m[1].toUpperCase();
    if (SLASHLESS_QUOTE_STOP.has(baseUpper) || /PERP$/i.test(baseUpper)) {
      continue;
    }
    if (baseUpper === token) {
      return true;
    }
  }

  // 4. Slashed pair base asset (handles spaced pairs like "TENCENT /USDT" and "xKO/USDC")
  const pairs = extractPairsFromText(text);
  return pairs.some((p) => p.split("/")[0] === token);
}

export function textMatchesAnyClaimAsset(
  text: string,
  claimedAssets: string[],
  claimedPairs: string[] = []
): boolean {
  for (const raw of claimedAssets) {
    if (textMatchesAssetToken(text, raw)) {
      return true;
    }
  }
  for (const pair of claimedPairs) {
    const base = pair.split("/")[0];
    if (base && textMatchesAssetToken(text, base)) {
      return true;
    }
  }
  return false;
}

export function normalizePair(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toUpperCase();
  const perpNoSlash = trimmed.match(/^([A-Z0-9]{2,14})PERP$/);
  if (perpNoSlash && !["USD", "USDT", "USDC", "PERP"].includes(perpNoSlash[1])) {
    return `${perpNoSlash[1]}/PERP`;
  }
  const cleaned = trimmed
    .replace(/[\s_-]+/g, "/")
    .replace(/\/+/g, "/");
  return /^[A-Z0-9]{2,14}\/[A-Z0-9]{2,14}$/.test(cleaned) ? cleaned : null;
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

function detectActionFromOfficialText(title: string, bodyText: string, domain = ""): ClaimAction {
  const combined = `${title} ${bodyText}`.toLowerCase();
  const isRegulatorDomain = domain === "www.sec.gov" || domain === "www.cftc.gov";

  if (
    isRegulatorDomain &&
    /\b(?:sec|cftc|commission|enforcement|litigation|charges|approves|proposes|seeks|issues|publishes|statement|settlement|crypto|digital asset)\b/i.test(
      combined
    )
  ) {
    return "REGULATORY_ACTION";
  }

  if (
    /\b(?:risk limit adjustment|adjustment of risk limits?|margin parameters?|funding rate interval|tick size|collateral and lending|network upgrade|maintenance update)\b/i.test(
      title
    ) &&
    !/\b(?:delist|delisting|list|listing|removal of spot)\b/i.test(title)
  ) {
    return "UNKNOWN";
  }

  const hasPairOnlyDisclaimer =
    /(?:delisting|removal)\s+of\s+(?:a\s+specific\s+|a\s+)?(?:spot\s+)?trading\s+pair\s+does\s+not\s+affect\s+the\s+availability/i.test(
      combined
    );
  const hasExplicitPairOnlyTitle =
    /\bto\s+delist\s+\d+\s+trading\s+pair\(s\)/i.test(title) &&
    !/\bdelist(?:ing)?\s+(?:the\s+)?(?:underlying\s+)?tokens?\b|\bdiscontinue\s+its\s+spot\s+trading\s+pair\b|\ball\s+spot\s+trading\s+pairs\s+for\b/i.test(
      combined
    );
  if (
    /removal of spot trading pairs|will remove and cease trading on the following spot trading pairs|cease trading on the following trading pairs/i.test(
      combined
    ) ||
    hasPairOnlyDisclaimer ||
    hasExplicitPairOnlyTitle
  ) {
    return "PAIR_REMOVAL";
  }

  if (
    /will delist|will be delisting|delisting of|decide to delist|\bto delist\s+(?:perpetual|\d+\s+tokens?|several|margin|spot|[a-z0-9]{2,12})\b|cease trading on all spot trading pairs for/i.test(
      combined
    )
  ) {
    return "DELISTING";
  }

  if (/suspend trading|trading halt|halt trading/i.test(combined)) {
    return "TRADING_HALT";
  }

  if (
    /will list|will resume listing|will launch|will open trading|\badds?\s+new\b[^.\n]{0,140}\btrading\s+pairs?\b|\bto list\b|will be opened for trading|will be enabled from|new spot trading pair|opens trading for|adds support for|has listed|announces? the listing|is pleased to launch|perpetual contract.*trading is now open/i.test(
      combined
    )
  ) {
    return "LISTING";
  }

  if (
    isRegulatorDomain ||
    /\b(?:sec charges|sec approves|sec proposes|sec issues|sec seeks|sec publishes|cftc charges|cftc staff|cftc seeks|cftc approves|cftc secures|enforcement action|litigation release)\b/i.test(
      combined
    )
  ) {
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
  if (action === "REGULATORY_ACTION") {
    return "PLATFORM_WIDE";
  }
  if (/all spot trading pairs|delist .* from all spot|cease all spot trading/i.test(combined)) {
    return "ALL_SPOT";
  }
  if (
    !/\bmargin\b/i.test(title) &&
    (/perpetual contract|perpetual futures|all futures|all perpetual|x-perp/i.test(title) ||
      (/perpetual contract|perpetual futures|x-perp/i.test(combined) &&
        !/\bspot trading\b|\bmargin\b/i.test(bodyText.slice(0, 350)))) &&
    pairs.length === 0
  ) {
    return "ALL_FUTURES";
  }
  if (pairs.length > 0 && action === "PAIR_REMOVAL") {
    return "SPECIFIC_PAIR";
  }
  // P1 (v3.13): Single-pair spot delistings (e.g. OKX "to delist selected USD spot trading pair" / AEON/USD)
  if (
    pairs.length > 0 &&
    action === "DELISTING" &&
    /\b(?:spot\s+)?trading\s+pair\b/i.test(title) &&
    !/\bmargin\b|\bseveral\b|\bmultiple\b/i.test(title) &&
    !/\ball\s+spot\b|\bdelist(?:ing)?\s+(?:the\s+following\s+)?tokens?\b|\bdelisted\s+tokens?\s*:/i.test(
      combined
    )
  ) {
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

const NON_PAIR_SIDE_TOKENS = new Set([
  "AND", "OR", "NA", "YES", "NO", "BUY", "SELL", "ON", "OFF", "IN", "OUT",
  "GET", "POST", "PUT", "DELETE", "HEAD", "API", "FAPI", "SAPI", "DAPI",
  "HTTP", "HTTPS", "WWW", "COM", "NET", "ORG", "GOV", "TRADE", "MARKET", "INFO",
  "SPOT", "HELP", "NEWS", "PRESS", "UTC", "GMT", "MAX", "MIN", "AVG", "INDEX",
]);

function extractPairsFromText(text: string): string[] {
  const withoutDisclaimers = text.replace(
    /\bissuers?\s+of\s+(?:USDT\/USDC|USDC\/USDT)\b|\b(?:USDT\/USDC|USDC\/USDT)\s+issuers?\b/gi,
    " "
  );
  const normalized = withoutDisclaimers.replace(
    /\b([A-Za-z0-9]{2,14})\s+\/\s*([A-Za-z0-9]{2,14})\b/g,
    "$1/$2"
  );
  const matches = normalized.match(/\b[A-Za-z0-9]{2,14}\/[A-Za-z0-9]{2,14}\b/g) ?? [];
  const filtered = matches
    .filter((raw) => {
      const [rawBase, rawQuote] = raw.split("/");
      if (!rawBase || !rawQuote) return false;
      // Require genuine uppercase ticker characters on both sides (reject prose "and/or" or URL paths "trade/market")
      return /[A-Z]{2,}/.test(rawBase) && /[A-Z]{2,}/.test(rawQuote);
    })
    .map((m) => m.toUpperCase())
    .filter((pair) => {
      const [base, quote] = pair.split("/");
      if (!base || !quote) return false;
      if (pair === "N/A" || pair === "24/7" || pair === "HTTP/2") return false;
      if (NON_PAIR_SIDE_TOKENS.has(base) || NON_PAIR_SIDE_TOKENS.has(quote)) return false;
      return /[A-Z]{2,}/.test(base) && /[A-Z]{2,}/.test(quote);
    });
  return Array.from(new Set(filtered));
}

const MONTH_NAME_MAP: Record<string, string> = {
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
};

function parseDateToken(token: string): string | null {
  const iso = token.match(/\b(\d{4})[-/](\d{2})[-/](\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const eng = token.match(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(\d{4})\b/i
  );
  if (eng) {
    const mon = MONTH_NAME_MAP[eng[1].toLowerCase()];
    if (mon) return `${eng[3]}-${mon}-${eng[2].padStart(2, "0")}`;
  }
  return null;
}

function stripNonEffectiveDatePhrases(text: string): string {
  let out = text
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(
      /\b(?:update|updated|edit|edited|correction|amended|revised)\s*\(\s*(?:\d{4}[-/]\d{2}[-/]\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4})\s*\)\s*:?/gi,
      " "
    )
    .replace(
      /\b(?:update|updated|edit|edited|correction)\s*:\s*(?:\d{4}[-/]\d{2}[-/]\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4})\b/gi,
      " "
    )
    .replace(
      /\b(?:published|posted|updated|announced|released|created|last\s+updated)\s*(?:on|at|:)?\s*(?:\d{4}[-/]\d{2}[-/]\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4})\b/gi,
      " "
    )
    .replace(
      /\b(?:[A-Z][A-Za-z0-9&.-]{1,24}\s+){0,2}team\s*,?\s*(?:\d{4}[-/]\d{2}[-/]\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4})\b/gi,
      " "
    )
    .replace(
      /\b(?:deposits?|withdrawals?)\s*(?:and\s+withdrawals?)?\s*(?:for\s+[A-Z0-9,\s]{1,40})?\s*:?\s*(?:open\s+)?(?:starting|from|close\s+after|will\s+(?:open|close))[^.\n]{0,90}/gi,
      " "
    )
    .replace(
      /\bsuspension\s+on\s+crypto\s+(?:deposits?|withdrawals?)\s*:[^.\n]{0,220}/gi,
      " "
    )
    .replace(
      /\bat\s+(?:\d{4}[-/]\d{2}[-/]\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4})(?:\s+\d{1,2}:\d{2}\s*\(?UTC\)?)?\s*,?\s*(?:binance\s+margin|okx|bybit)?\s*will\s+(?:suspend|cease|disable|stop)\s+borrowings?[^.\n]{0,160}/gi,
      " "
    )
    .replace(
      /\b(?:users|these\s+market\s+makers|market\s+makers)\s+(?:are|will)\s+(?:not\s+be\s+|not\s+|no\s+longer\s+be\s+)?(?:allowed|able)\s+to\s+(?:open\s+new|transfer|borrow)[^.\n]{0,260}/gi,
      " "
    )
    .replace(
      /\bpre-open\s*:\s*\d{1,2}:\d{2}(?:\s*[-–]\s*\d{1,2}:\d{2})?\s*(?:\(?UTC\)?)?,?\s*(?:\d{4}[-/]\d{2}[-/]\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4})?/gi,
      " "
    )
    .replace(
      /\bcease\s+borrowing(?:\s+feature)?\s*(?:on|at|:)\s*(?:\d{4}[-/]\d{2}[-/]\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4})/gi,
      " "
    )
    .replace(
      /\bwithdrawals?\s+open\s*:\s*\d{1,2}:\d{2}(?:\s*[-–]\s*\d{1,2}:\d{2})?\s*(?:\(?UTC\)?)?,?\s*(?:\d{4}[-/]\d{2}[-/]\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4})?/gi,
      " "
    )
    .replace(/\basset\s+retirement\s*:[^.\n]{0,180}/gi, " ")
    .replace(/\b(?:promotion|campaign|activity|event)\s+period\s*:[^.\n]{0,180}/gi, " ")
    .replace(/\bzero\s+(?:maker\s+)?fees?\b[^.\n]{0,180}/gi, " ")
    .replace(/\bstart\s+tokenizing\b[^.\n]{0,160}/gi, " ")
    .replace(/\b(?:binance\s+)?simple\s+earn\b[^.\n]{0,160}/gi, " ")
    .replace(/\bdca\s+bot\b[^.\n]{0,160}/gi, " ")
    .replace(/\bspot\s+grid\s+bot\b[^.\n]{0,160}/gi, " ")
    .replace(/\bbybit\s+convert\b[^.\n]{0,140}/gi, " ");

  if (/\bcease\s+borrowing\s+feature\s+delisting\s+time\b/i.test(out)) {
    out = out.replace(
      new RegExp(
        `([A-Z0-9]{2,14}\\/[A-Z0-9]{2,14})\\s+${EFFECTIVE_DATE_TOKEN_SRC}(?:,?\\s*\\d{1,2}:\\d{2}(?:\\s*[-~–]\\s*\\d{1,2}:\\d{2})?\\s*(?:\\(?UTC\\)?)?)?\\s+(${EFFECTIVE_DATE_TOKEN_SRC})`,
        "gi"
      ),
      "$1 $2"
    );
  }

  return out;
}

const SLASHLESS_STOP_BASES = new Set([
  "PERP", "SPOT", "OPEN", "CLOSE", "AUTO", "NEW", "ALL", "USD", "UTC", "FOR",
  "THE", "AND", "FROM", "WITH", "AFTER", "BEFORE", "DELIST", "LIST", "MARGIN",
  "PAIR", "PAIRS", "TOKEN", "TOKENS", "TRADE", "TRADING", "BUY", "SELL",
]);

function extractAllPairsFromSegment(segment: string): string[] {
  const out = new Set<string>(extractPairsFromText(segment));
  const slashlessRe =
    /\b([A-Za-z][A-Za-z0-9]{1,14})(USDT|USDC|BTC|ETH|BNB|FDUSD|EUR|TRY|USD)\b/g;
  for (const m of segment.matchAll(slashlessRe)) {
    const rawBase = m[1] ?? "";
    const quote = (m[2] ?? "").toUpperCase();
    const base = rawBase.toUpperCase();
    if (SLASHLESS_STOP_BASES.has(base) || base === quote) continue;
    if (rawBase.length < 2 || !/[A-Z]{2,}/.test(rawBase)) continue;
    out.add(`${base}/${quote}`);
  }
  return Array.from(out);
}

const EFFECTIVE_DATE_TOKEN_SRC =
  "(?:\\d{4}[-/]\\d{2}[-/]\\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?\\s+\\d{1,2},?\\s+\\d{4})";

function recordBinding(map: Map<string, string>, key: string, iso: string): void {
  const prev = map.get(key);
  if (!prev) {
    map.set(key, iso);
  } else if (prev !== iso) {
    map.set(key, "AMBIGUOUS");
  }
}

const PRIMARY_TRADING_OVERRIDE_RE =
  /\b(?:cease\s+trading\s+on\s+all\s+spot\s+trading\s+pairs|will\s+delist\s+the\s+following\s+spot\s+trading\s+pairs|execution\s+time\s*:|trading\s+of\s+the\s+[A-Z0-9]{2,14}\/[A-Z0-9]{2,14}\s+pair\s+on\s+[A-Za-z]+\s+spot\s+will\s+cease)\b/i;

const ANCILLARY_SERVICE_RE =
  /\b(?:copy\s+trading|simple\s+earn|easy\s+earn|dual\s+investment|auto[- ]?invest|binance\s+pay|gift\s+card|promotion\s+period|zero\s+(?:maker\s+)?fees?|tokenizing\s+their\s+direct\s+stock|funding\s+rate\s+arbitrage\s+bot|buy\s*(?:&amp;|&)\s*sell\s+crypto|convert\s+low-?value\s+assets|vip\s+loans?|flexible\s+loans?|crypto\s+loans?|binance\s+loans?|collateral(?:ized)?\s+lending|lending\s+and\s+borrowing|suspend\s+borrowings?|cease\s+borrowings?|disable\s+borrowings?|stop\s+borrowings?|borrowing\s+on\s+the\s+aforementioned|mining\s+pool|staking|launchpool|binance\s+convert|bybit\s+convert|buy\/sell\s+and\s+convert|convert\s+market|trading\s+bots?|dca\s+bots?|spot\s+grid\s+bots?|rebalancing\s+bot|suspension\s+on\s+crypto\s+(?:deposits?|withdrawals?)|deposits?\s+(?:and\s+withdrawals?|for|of|will\s+(?:be\s+)?(?:closed|suspended|halted|cease|end|discontinued|stopped|no\s+longer))|withdrawals?\s+(?:for|of|will\s+(?:be\s+)?(?:closed|suspended|halted|cease|end|discontinued|stopped|no\s+longer|not\s+be))|will\s+(?:suspend|close|cease|halt|discontinue|end)\s+(?:the\s+)?(?:deposits?|withdrawals?)|unified\s+trading\s+account\s+collateral|collateral\s+value\s+ratio|institutional\s+loans?|bybit\s+earn|bybit\s+savings|shark\s+fin|liquidity\s+mining)\b/i;

/**
 * Extracts per-pair and per-asset effective dates when an announcement assigns
 * different effective dates to distinct subsets of trading pairs.
 * Counts distinct trading dates independently of pair binding so unbindable
 * multi-date notices fail closed to UNVERIFIED instead of confirming a wrong date.
 */
export function extractMultiDatePairMap(
  bodyText: string,
  title = ""
): {
  distinctDates: string[];
  pairToDate: Map<string, string>;
  assetToDate: Map<string, string>;
} {
  const cleaned = stripNonEffectiveDatePhrases(bodyText);
  const sentences = cleaned.split(
    /(?<=[.!?\n])\s+|\s*\u2022\s*|(?=\b(?:Execution\s+time|Listing\s+timeline|Delisting\s+Timeline|Effective\s+date|Schedule)\s*:)/i
  );
  const isSpotPrimaryTitle =
    title.trim().length > 0 && !/\bmargin\b|\bperpetual\b|\bfutures\b|\bloans?\b/i.test(title);
  const pairToDate = new Map<string, string>();
  const assetToDate = new Map<string, string>();
  const distinctDateSet = new Set<string>();
  const dateRe = new RegExp(`\\b(${EFFECTIVE_DATE_TOKEN_SRC})\\b`, "gi");
  const clauseTrigger =
    /\b(?:will\s+(?:delist|list|remove|launch|suspend|be\s+(?:delisted|listed|removed|suspended|halted|launched|closed|settled))|cease\s+trading|spot\s+trading\s+opens?|execution\s+time|listing\s+timeline|delisting\s+time|close\s+all\s+positions|automatic\s+settlement|delisting\s+of|perpetual\s+contract)\b|\btrading\s+(?:of|for)\b[^.\n]{0,80}\b(?:will\s+cease|will\s+end|will\s+be\s+(?:halted|suspended|terminated|discontinued))\b/i;

  for (const sentence of sentences) {
    if (!clauseTrigger.test(sentence)) continue;
    if (ANCILLARY_SERVICE_RE.test(sentence) && !PRIMARY_TRADING_OVERRIDE_RE.test(sentence)) {
      continue;
    }
    if (
      isSpotPrimaryTitle &&
      /\b(?:binance\s+margin|cross\s+margin|isolated\s+margin|portfolio\s+margin|binance\s+futures|usd[sⓈ]-?m|coin-?m|perpetual\s+contracts?|bybit\s+futures)\b/i.test(
        sentence
      ) &&
      !/\bspot\s+trading\b/i.test(sentence)
    ) {
      continue;
    }
    const matches = [...sentence.matchAll(dateRe)];
    if (matches.length === 0) continue;

    // Step 1: record EVERY distinct effective date independently of pair binding.
    const parsedDates: Array<{ iso: string; start: number; end: number }> = [];
    for (const m of matches) {
      const iso = parseDateToken(m[1] ?? "");
      if (!iso) continue;
      distinctDateSet.add(iso);
      parsedDates.push({
        iso,
        start: m.index ?? 0,
        end: (m.index ?? 0) + m[0].length,
      });
    }
    if (parsedDates.length === 0) continue;

    // Step 2: detect Date-Before-Pair mode (e.g. "At 2026-12-16 11:30 (UTC): PNUTUSDT", "on Jan 4, 2027: ZENT/USDC").
    const dateBeforeColonCount = parsedDates.filter((d) => {
      const beforeSlice = sentence.slice(Math.max(0, d.start - 25), d.start);
      if (/[A-Z0-9]{2,10}\/[A-Z0-9]{2,10}\s*$/i.test(beforeSlice)) return false;
      const lookahead = sentence.slice(d.end, d.end + 48);
      return /^[^A-Za-z0-9:]{0,12}(?:\d{1,2}:\d{2}(?:\s*[ap]m)?\s*(?:\(?UTC\)?)?\s*)?(?:[-–]\s*\d{1,2}:\d{2}(?:\s*[ap]m)?\s*(?:\(?UTC\)?)?\s*)?:(?=\s*[A-Za-z])/i.test(
        lookahead
      );
    }).length;

    if (dateBeforeColonCount >= 1) {
      for (let i = 0; i < parsedDates.length; i++) {
        const cur = parsedDates[i];
        const nextStart = i + 1 < parsedDates.length ? parsedDates[i + 1].start : sentence.length;
        const afterRaw = sentence.slice(cur.end, nextStart);
        const colonIdx = afterRaw.search(/:/);
        if (colonIdx < 0 || colonIdx > 45) continue;
        // Skip time colons like "11:30" by finding the last separator colon followed by whitespace/letter
        const colonMatch = afterRaw.slice(0, 48).match(/(?:^|[^0-9]):(?=\s*[A-Za-z])/);
        if (!colonMatch || colonMatch.index === undefined) continue;
        const pairSliceStart = colonMatch.index + colonMatch[0].length;
        const afterSegment = afterRaw.slice(pairSliceStart);
        const segPairs = extractAllPairsFromSegment(afterSegment);
        for (const p of segPairs) {
          recordBinding(pairToDate, p, cur.iso);
          const base = p.split("/")[0];
          if (base) recordBinding(assetToDate, base, cur.iso);
        }
      }
      continue;
    }

    // Step 3: Pair-Before-Date mode (e.g. "ZENT/USDC on January 4, 2027, and ZENT/USDT on January 7, 2027").
    let prevEnd = 0;
    for (const cur of parsedDates) {
      const rawSegment = sentence.slice(prevEnd, cur.start);
      const colonParts = rawSegment.split(/:\s*(?=[A-Za-z])/);
      const segment =
        colonParts.length > 1 &&
        extractAllPairsFromSegment(colonParts[colonParts.length - 1]).length > 0
          ? colonParts[colonParts.length - 1]
          : rawSegment;
      const segPairs = extractAllPairsFromSegment(segment);
      for (const p of segPairs) {
        recordBinding(pairToDate, p, cur.iso);
        const base = p.split("/")[0];
        if (base) recordBinding(assetToDate, base, cur.iso);
      }
      prevEnd = cur.end;
    }
  }

  return {
    distinctDates: Array.from(distinctDateSet).sort(),
    pairToDate,
    assetToDate,
  };
}

export function extractDateFromText(title: string, bodyText: string): string | null {
  const cleanedTitle = stripNonEffectiveDatePhrases(title);
  const titleDate = parseDateToken(cleanedTitle);
  const isPromoTitle =
    /\b(?:trading\s+competition|promotion|tournament|airdrop|campaign|reward\s+pool|share\s+\$|hold\s+[A-Z0-9]+\s+to)\b/i.test(
      title
    );
  const datePattern =
    "(\\d{4}[-/]\\d{2}[-/]\\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?\\s+\\d{1,2},?\\s+\\d{4})";

  if (isPromoTitle) {
    const promoPeriodMatch = bodyText.match(
      new RegExp(
        `\\b(?:promotion|campaign|activity|event)\\s+period\\s*:?\\s*[^.\\n]{0,80}?\\b${datePattern}\\b`,
        "i"
      )
    );
    if (promoPeriodMatch?.[1]) {
      const parsed = parseDateToken(promoPeriodMatch[1]);
      if (parsed) return parsed;
    }
  }

  const isStalePolicyFootnoteDate = (candidateIso: string): boolean => {
    if (!titleDate) return false;
    const titleMs = Date.parse(`${titleDate}T00:00:00Z`);
    const candMs = Date.parse(`${candidateIso}T00:00:00Z`);
    return Number.isFinite(titleMs) && Number.isFinite(candMs) && titleMs - candMs > 180 * 86_400_000;
  };

  const cleanedBody = stripNonEffectiveDatePhrases(bodyText);

  const actionAnchored = cleanedBody.match(
    new RegExp(
      `\\b(?:cease trading|remove|delist|delisting|will list|will launch|will open trading|trading pairs?\\s*:|listing times?|opens?\\s+trading|trading\\s+opens?|will open|enabled\\s+at|suspend trading|halt trading|effective|starting|from)[^.\\n]{0,160}?\\b${datePattern}\\b`,
      "i"
    )
  );
  if (actionAnchored?.[1]) {
    const parsed = parseDateToken(actionAnchored[1]);
    if (parsed && !isStalePolicyFootnoteDate(parsed)) return parsed;
  }

  const utcAnchored = cleanedBody.match(
    /\b(?:at|on)\s+(\d{4}-\d{2}-\d{2})\s+\d{2}:\d{2}\s*\(?UTC\)?/i
  );
  if (utcAnchored?.[1] && !isStalePolicyFootnoteDate(utcAnchored[1])) return utcAnchored[1];

  if (titleDate) return titleDate;

  const regBodyDate = parseDateToken(cleanedBody.slice(0, 600));
  if (regBodyDate && !isStalePolicyFootnoteDate(regBodyDate)) return regBodyDate;

  return null;
}

function pickDecisiveClause(title: string, bodyText: string, claimedAsset: string, pairs: string[]): string {
  const sentences = bodyText
    .split(/(?<=[.!?])\s+|(?=\b(?:Execution\s+time|Delisting\s+Timeline|Listing\s+timeline|Effective\s+date)\s*:)/i)
    .map((s) => s.trim())
    .filter((s) => s.length >= 20);

  const assetUpper = claimedAsset.toUpperCase();
  const assetRegex = new RegExp(`\\b${assetUpper.replace(/[^A-Z0-9]/g, "")}(?:\\/[A-Z0-9]+)?\\b`, "i");
  const dateOrTimeRegex =
    /\b(?:UTC|GMT|20\d{2}-\d{2}-\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2},?\s+20\d{2})\b/i;

  const withPairAndActionTimed = sentences.find(
    (s) =>
      !/\bPublished\s+on\b|\b\d+\s+min\s+read\b/i.test(s) &&
      assetRegex.test(s) &&
      /(remove|cease|delist|list|halt|suspend|charge|approv)/i.test(s) &&
      (pairs.some((p) => s.includes(p)) || dateOrTimeRegex.test(s))
  );
  if (withPairAndActionTimed) return withPairAndActionTimed;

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

export type EventScheduleStatus =
  | { status: "ACTIVE" }
  | { status: "POSTPONED_NO_DATE"; clause: string }
  | { status: "RESCHEDULED"; replacementDate: string; clause: string }
  | { status: "SCHEDULE_AMBIGUOUS"; dates: string[]; clause: string };

const POSTPONE_VERB_RE =
  /\b(?:to\s+postpone|will\s+postpone|has\s+postponed|have\s+postponed|is\s+postponing|postponing|will\s+delay|has\s+delayed|will\s+reschedule|has\s+rescheduled|is\s+rescheduled|has\s+been\s+(?:postponed|delayed|rescheduled|brought\s+forward|moved\s+up|advanced|moved|changed|shifted|adjusted\s+(?:to|from)\s+(?:20\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)))|will\s+be\s+(?:postponed|delayed|rescheduled|brought\s+forward|moved\s+up|advanced|moved|changed|shifted|adjusted\s+(?:to|from)\s+(?:20\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)))|bring(?:s|ing)?\s+forward|brought\s+forward|move(?:s|d|ing)?\s+up|will\s+now\s+(?:delist|list|remove|cease\s+trading)\s+(?:on|at)|now\s+be\s+(?:delisted|listed|removed|halted|suspended)\s+(?:on|at)|has\s+been\s+revised\s+to|will\s+be\s+revised\s+to|revised\s+(?:its\s+|the\s+)?(?:delisting|listing|removal)\s+(?:date|time|schedule)\s+to|(?:delisting|listing|removal)\b[^.\n]{0,40}\b(?:has\s+been|will\s+be|is)\s+(?:postponed|delayed|rescheduled|canceled|cancelled|brought\s+forward|moved\s+up|advanced|moved|changed|shifted|adjusted\s+(?:to|from)\s+(?:20\d{2}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)))|postponed\s+(?:until\s+further\s+notice|indefinitely)|will\s+no\s+longer\s+(?:delist|list|remove)|cancel(?:s|ed|led)?\s+the\s+(?:delisting|listing|removal))\b/i;

const POSTPONE_DISCLAIMER_RE =
  /\b(?:reserves?\s+the\s+right|sole\s+discretion|without\s+prior\s+notice|may\s+(?:amend|cancel|postpone|delay)|discrepancies|machine\s+translation)\b/i;

const POSTPONE_EVENT_CONTEXT_RE =
  /\b(?:delist(?:ing)?|list(?:ing)?|remov(?:al|e)|perpetual|futures|contract|spot\s+trading|trading\s+pairs?|margin)\b/i;

const POSTPONE_NON_TRADING_ONLY_RE =
  /\b(?:promotion\s+period|deposits?|withdrawals?|airdrop|distribution|maintenance|upgrade)\b/i;

/**
 * Detects whether an official notice actively postpones, cancels, or reschedules
 * a trading event (delisting/listing/removal) before matching dates.
 */
export function detectEventScheduleStatus(
  title: string,
  bodyText: string,
  claimedAsset = "UNKNOWN",
  claimedPairs: string[] = []
): EventScheduleStatus {
  const leadBody = bodyText.slice(0, 1800);
  const splitNoticeSentences = (raw: string): string[] =>
    raw
      .replace(/&nbsp;|&#160;/gi, " ")
      .split(
        /(?<=[.!?])\s+|\n+|(?=\b(?:OKX|Binance|Bybit|Upbit|Coinbase|Kraken)\s+(?:will|has|have|is|to)\s+(?:postpone|delay|reschedule|cancel)\b)/i
      )
      .map((s) => s.trim())
      .filter((s) => s.length >= 10);

  const titleSentences = splitNoticeSentences(title);
  const bodySentences = splitNoticeSentences(leadBody);
  const candidates = [...titleSentences, ...bodySentences];
  const isResumedNotice = /\bresume\s+listing\b/i.test(title);
  const targetAsset = normalizeAsset(claimedAsset);
  const hasAssetOrPairTarget =
    (targetAsset !== "" && targetAsset !== "UNKNOWN") || claimedPairs.length > 0;
  const origScheduledRe = new RegExp(
    `\\b(?:originally|previously)\\s+(?:scheduled|slated|planned|set|announced)\\s+(?:for|on)\\s+${EFFECTIVE_DATE_TOKEN_SRC}(?:\\s*,?\\s*(?:at\\s+)?\\d{1,2}:\\d{2}(?:\\s*[ap]m)?\\s*(?:\\(?UTC\\)?)?)?`,
    "gi"
  );
  const updateHeaderDateRe = new RegExp(
    `\\b(?:update|updated|edit|edited|correction|amended|revised)\\s*(?:\\(\\s*${EFFECTIVE_DATE_TOKEN_SRC}\\s*\\)|:\\s*${EFFECTIVE_DATE_TOKEN_SRC})\\s*:?|\\b(?:published|posted|updated|announced|released|created|last\\s+updated)\\s*(?:on|at|:)?\\s*${EFFECTIVE_DATE_TOKEN_SRC}\\b`,
    "gi"
  );
  const replacementToRe = new RegExp(
    `\\b(?:(?:postpone(?:s|d|ing)?|delay(?:s|ed|ing)?|reschedul(?:e|es|ed|ing)|revis(?:e|es|ed|ing)|brought\\s+forward|bring(?:s|ing)?\\s+forward|moved?\\s+up|advanc(?:e|es|ed|ing)|mov(?:e|es|ed|ing)|chang(?:e|es|ed|ing)|shift(?:s|ed|ing)?|adjust(?:s|ed|ing)?)[^.\\n]{0,160}?\\b(?:to|until)|(?:now\\s+be\\s+(?:delisted|listed|removed|halted|suspended)|will\\s+now\\s+(?:delist|list|remove|cease\\s+trading))[^.\\n]{0,60}?\\b(?:on|at))\\s+(?!further\\s+notice\\b)(${EFFECTIVE_DATE_TOKEN_SRC})`,
    "i"
  );
  const replacementScheduleRe = new RegExp(
    `\\b(?:revised|new|updated|rescheduled)\\s+(?:delisting|listing|removal|trading|effective|execution)?\\s*(?:date|time|schedule)\\b[^.\\n]{0,60}?(?:is|will\\s+be|:|at|on)\\s*(${EFFECTIVE_DATE_TOKEN_SRC})`,
    "i"
  );

  for (let i = 0; i < candidates.length; i++) {
    const sentence = candidates[i];
    if (POSTPONE_DISCLAIMER_RE.test(sentence)) continue;
    if (
      isResumedNotice &&
      /\b(?:previously\s+postponed|was\s+postponed)\b/i.test(sentence)
    ) {
      continue;
    }
    if (!POSTPONE_VERB_RE.test(sentence)) continue;

    const hasEventContext =
      POSTPONE_EVENT_CONTEXT_RE.test(sentence) ||
      POSTPONE_EVENT_CONTEXT_RE.test(title);
    if (!hasEventContext) continue;
    if (
      POSTPONE_NON_TRADING_ONLY_RE.test(sentence) &&
      !POSTPONE_EVENT_CONTEXT_RE.test(sentence)
    ) {
      continue;
    }

    const explicitPairsInSentence = extractAllPairsFromSegment(sentence);
    if (explicitPairsInSentence.length > 0 && hasAssetOrPairTarget) {
      const matchesTarget =
        (targetAsset !== "" &&
          targetAsset !== "UNKNOWN" &&
          textMatchesAssetToken(sentence, targetAsset)) ||
        claimedPairs.some((p) => {
          const base = p.split("/")[0] ?? "";
          return (
            explicitPairsInSentence.includes(p.toUpperCase()) ||
            (base ? textMatchesAssetToken(sentence, base) : false)
          );
        });
      if (!matchesTarget) continue;
    }

    const nextSentence = i + 1 < candidates.length ? candidates[i + 1] : "";
    const windowText = nextSentence ? `${sentence} ${nextSentence}` : sentence;
    const cleanedWindow = windowText
      .replace(updateHeaderDateRe, " ")
      .replace(origScheduledRe, " ");

    const m1 = cleanedWindow.match(replacementToRe);
    const m2 = cleanedWindow.match(replacementScheduleRe);
    const candidateToken = m1?.[1] ?? m2?.[1] ?? null;
    if (candidateToken) {
      const parsedReplacement = parseDateToken(candidateToken);
      if (parsedReplacement) {
        return {
          status: "RESCHEDULED",
          replacementDate: parsedReplacement,
          clause: sentence,
        };
      }
    }

    // Prefer a clean body sentence over the bare title or "Published on" header line
    const isFromTitleOrHeader =
      i < titleSentences.length ||
      /\bPublished\s+on\b|\b\d+\s+min\s+read\b/i.test(sentence);
    if (isFromTitleOrHeader) {
      const cleanBodyMatch = bodySentences.find(
        (bs) =>
          !/\bPublished\s+on\b|\b\d+\s+min\s+read\b/i.test(bs) &&
          !POSTPONE_DISCLAIMER_RE.test(bs) &&
          POSTPONE_VERB_RE.test(bs) &&
          (POSTPONE_EVENT_CONTEXT_RE.test(bs) ||
            POSTPONE_EVENT_CONTEXT_RE.test(title))
      );
      if (cleanBodyMatch) continue;
    }

    return { status: "POSTPONED_NO_DATE", clause: sentence };
  }

  // Structural two-date schedule-change safety net (v3.15):
  // Any update/edit/revision notice (outside resume-listing notices) with >= 2 distinct non-header dates
  // for the same product and no uniquely resolved target date fails closed to SCHEDULE_AMBIGUOUS.
  if (!isResumedNotice) {
    const rawLead = `${title}. ${bodyText.slice(0, 2000)}`;
    const revisionTriggerRe =
      /(?:^|\n|\.\s+)(?:update|updated|edit|edited|correction|revised)\s*(?:\([^)]{0,60}\)|:)|\b(?:originally|previously)\s+(?:scheduled|slated|planned|set|announced)\b|\b(?:schedule|date|time|timeline)\s+(?:update|change|revision|adjustment)\b/i;
    const triggerSentences = [...titleSentences, ...splitNoticeSentences(bodyText.slice(0, 2000))];
    const triggerSentence = triggerSentences.find(
      (s) =>
        !POSTPONE_DISCLAIMER_RE.test(s) &&
        !/\bthis\s+is\s+a\s+general\s+update\b/i.test(s) &&
        revisionTriggerRe.test(s)
    );
    if (triggerSentence) {
      const strippedLead = stripNonEffectiveDatePhrases(rawLead);
      const leadSentences = splitNoticeSentences(strippedLead);
      const dateRe = new RegExp(`\\b(${EFFECTIVE_DATE_TOKEN_SRC})\\b`, "gi");
      const targetDates = new Set<string>();
      const allLeadDates = new Set<string>();
      let sawOtherPairOnly = false;
      for (const ls of leadSentences) {
        if (POSTPONE_DISCLAIMER_RE.test(ls)) continue;
        const matches = [...ls.matchAll(dateRe)];
        if (matches.length === 0) continue;
        const parsed = matches
          .map((m) => parseDateToken(m[1] ?? ""))
          .filter((d): d is string => Boolean(d));
        for (const d of parsed) allLeadDates.add(d);
        const explicitPairsInSentence = extractAllPairsFromSegment(ls);
        const mentionsTarget =
          !hasAssetOrPairTarget ||
          (targetAsset !== "" &&
            targetAsset !== "UNKNOWN" &&
            textMatchesAssetToken(ls, targetAsset)) ||
          claimedPairs.some((p) => {
            const base = p.split("/")[0] ?? "";
            return (
              explicitPairsInSentence.includes(p.toUpperCase()) ||
              (base ? textMatchesAssetToken(ls, base) : false)
            );
          });
        if (mentionsTarget) {
          for (const d of parsed) targetDates.add(d);
        } else if (explicitPairsInSentence.length > 0) {
          sawOtherPairOnly = true;
        }
      }
      const relevantDates =
        targetDates.size >= 2
          ? Array.from(targetDates).sort()
          : !sawOtherPairOnly && allLeadDates.size >= 2
            ? Array.from(allLeadDates).sort()
            : [];
      if (relevantDates.length >= 2) {
        return {
          status: "SCHEDULE_AMBIGUOUS",
          dates: relevantDates,
          clause: triggerSentence,
        };
      }
    }
  }

  return { status: "ACTIVE" };
}

/**
 * Deterministically parses official announcement text into canonical claim fields.
 */
export function extractOfficialFieldsFromText(
  source: SourceVerificationInput,
  hintedAsset?: string,
  hintedPairs?: string[]
): {
  officialClaim: ClaimFields;
  decisiveClause: string;
  detectedPairs: string[];
  scheduleStatus: EventScheduleStatus;
} {
  const combined = `${source.title}. ${source.bodyText}`;
  const action = detectActionFromOfficialText(source.title, source.bodyText, source.domain);
  const combinedForPairs =
    action === "LISTING"
      ? combined
          .replace(
            /\b(?:this\s+announcement\s+was\s+updated|note\s*:[^.\n]{0,60}updated)[^.\n]{0,100}\b(?:to\s+remove|removed|excluding|cancelled|canceled)\b[^.\n]{0,120}/gi,
            " "
          )
          .replace(
            /\b(?:to\s+remove|removed|will\s+no\s+longer\s+list|cancelled\s+the\s+listing\s+of)\s+(?:the\s+)?[A-Z0-9]{2,12}\/[A-Z0-9]{2,10}(?:\s+trading\s+pair(?:\s+listing)?)?/gi,
            " "
          )
      : combined;
  const detectedPairs =
    action === "REGULATORY_ACTION" ? [] : extractPairsFromText(combinedForPairs);
  const prelimScope = detectScopeFromOfficialText(
    source.title,
    source.bodyText,
    action,
    detectedPairs
  );
  const effectiveDate = extractDateFromText(source.title, source.bodyText);

  // Extract slashless pairs like PTBUSDT (futures) or A8USDT,ZKJUSDT,xKOUSDC (spot trading pairs lists)
  const slashlessPairs: string[] = [];
  if (
    prelimScope === "ALL_FUTURES" ||
    /\btrading pairs?\b|\bpair\(s\)\b|\bperpetual\s+futures\b/i.test(combined)
  ) {
    const contractMatches =
      combined.match(/\b([A-Za-z0-9]{2,14})(USDT|USDC|BTC|ETH|BNB|TRY|USD|PERP)\b/g) ?? [];
    for (const tok of contractMatches) {
      const m = tok.match(/^([A-Za-z0-9]{2,14})(USDT|USDC|BTC|ETH|BNB|TRY|USD|PERP)$/);
      const baseUpper = m?.[1]?.toUpperCase() ?? "";
      if (
        m &&
        baseUpper.length >= 2 &&
        !["USD", "USDT", "USDC", "BTC", "ETH", "BNB", "TRY", "SPOT", "COPY"].includes(baseUpper) &&
        !/PERP$/i.test(baseUpper)
      ) {
        const quote = m[2];
        const synthPair = `${baseUpper}/${quote}`;
        if (!slashlessPairs.includes(synthPair)) {
          slashlessPairs.push(synthPair);
        }
        if (quote === "PERP" && /\busdc\s+perpetual/i.test(combined)) {
          const usdcPair = `${baseUpper}/USDC`;
          if (!slashlessPairs.includes(usdcPair)) {
            slashlessPairs.push(usdcPair);
          }
        }
      }
    }
  }
  const effectivePairs = detectedPairs.length > 0 ? detectedPairs : slashlessPairs;
  const scope =
    detectedPairs.length === 0 &&
    slashlessPairs.length > 0 &&
    action === "PAIR_REMOVAL"
      ? detectScopeFromOfficialText(source.title, source.bodyText, action, effectivePairs)
      : prelimScope;

  let matchedPair: string | null = null;
  let asset = "UNKNOWN";
  if (action === "REGULATORY_ACTION") {
    if (/\b(?:crypto|digital\s+assets?|tokenized|blockchain|bitcoin|ether|virtual\s+currency)\b/i.test(combined)) {
      asset = hintedAsset && hintedAsset !== "UNKNOWN" ? normalizeAsset(hintedAsset) : "CRYPTO";
    }
  } else if (effectivePairs.length > 0) {
    const targetAsset = hintedAsset ? normalizeAsset(hintedAsset) : "";
    const basePairForAsset =
      targetAsset && targetAsset !== "UNKNOWN"
        ? effectivePairs.find((p) => p.split("/")[0] === targetAsset)
        : undefined;
    if (basePairForAsset) {
      matchedPair = basePairForAsset;
      asset = targetAsset;
    } else if (
      targetAsset &&
      targetAsset !== "UNKNOWN" &&
      textMatchesAssetToken(combined, targetAsset)
    ) {
      asset = targetAsset;
      matchedPair = effectivePairs[0];
    } else if (hintedPairs && hintedPairs.length > 0) {
      const detectedSet = new Set(effectivePairs);
      const matchedHinted = hintedPairs.find((p) => detectedSet.has(p));
      if (matchedHinted) {
        matchedPair = matchedHinted;
        asset = matchedHinted.split("/")[0] ?? "UNKNOWN";
      } else {
        matchedPair = effectivePairs[0];
        asset = effectivePairs[0].split("/")[0] ?? "UNKNOWN";
      }
    } else if (effectivePairs[0]) {
      matchedPair = effectivePairs[0];
      asset = effectivePairs[0].split("/")[0] ?? "UNKNOWN";
    }
  } else if (hintedAsset) {
    const targetAsset = normalizeAsset(hintedAsset);
    if (
      targetAsset !== "UNKNOWN" &&
      textMatchesAssetToken(combined, targetAsset)
    ) {
      asset = targetAsset;
    }
  }

  if (asset === "UNKNOWN" && action !== "REGULATORY_ACTION") {
    const nonAssetStop = new Set([
      "SPOT", "ALL", "MULTIPLE", "THE", "NEW", "FOR", "SEVERAL", "MARGIN",
      "PERPETUAL", "EXCHANGE", "TRADFI", "UNIFIED", "TOKENIZED", "STOCKS",
      "FUTURES", "CONTRACTS", "UTC", "GMT", "USD", "LOANS", "AND", "ON",
    ]);
    const parenTitle = source.title.match(/\(([A-Z0-9]{2,14})\)/);
    const titleVerb = source.title.match(
      /\b(?:[Ww]ill\s+[Dd]elist|[Ww]ill\s+[Ll]ist|[Tt]o\s+[Dd]elist|[Tt]o\s+[Ll]ist|[Dd]elist|[Ll]ist|[Ll]isting\s+of|[Dd]elisting\s+of)\s+([A-Z0-9]{2,14})\b/
    );
    const bodyParen = source.bodyText.slice(0, 600).match(/\(([A-Z0-9]{2,14})\)/);
    const candidate =
      (parenTitle?.[1] && !nonAssetStop.has(parenTitle[1]) ? parenTitle[1] : null) ??
      (titleVerb?.[1] && !nonAssetStop.has(titleVerb[1]) ? titleVerb[1] : null) ??
      (bodyParen?.[1] && !nonAssetStop.has(bodyParen[1]) ? bodyParen[1] : null);
    if (candidate) {
      asset = candidate;
    }
  }

  const scheduleStatus = detectEventScheduleStatus(
    source.title,
    source.bodyText,
    asset,
    hintedPairs && hintedPairs.length > 0 ? hintedPairs : effectivePairs
  );

  const finalEffectiveDate =
    scheduleStatus.status === "POSTPONED_NO_DATE" ||
    scheduleStatus.status === "SCHEDULE_AMBIGUOUS"
      ? null
      : scheduleStatus.status === "RESCHEDULED"
        ? scheduleStatus.replacementDate
        : effectiveDate;

  const decisiveClause =
    scheduleStatus.status !== "ACTIVE"
      ? scheduleStatus.clause
      : pickDecisiveClause(
          source.title,
          source.bodyText,
          asset,
          effectivePairs
        );

  return {
    officialClaim: {
      exchange: exchangeFromDomain(source.domain),
      asset,
      pair: matchedPair ?? effectivePairs[0] ?? null,
      pairs: effectivePairs,
      scope,
      action,
      effectiveDate: finalEffectiveDate,
      quote: decisiveClause,
    },
    decisiveClause,
    detectedPairs: effectivePairs,
    scheduleStatus,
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

const KNOWN_SPOT_QUOTE_CURRENCIES = new Set([
  "USDT", "USDC", "FDUSD", "TUSD", "DAI", "USD", "BTC", "ETH", "BNB",
  "TRY", "EUR", "BRL", "JPY", "KRW", "GBP", "AUD", "PLN", "RON", "ARS",
  "ZAR", "UAH", "MXN", "COP", "IDR", "NGN", "AED", "SAR",
]);

function scopeCompatibility(
  claimed: ClaimFields,
  official: ClaimFields,
  detectedPairs: string[],
  claimedPairs: string[],
  invalidPairTokens: string[],
  officialMarketClass: MarketClass = "UNKNOWN"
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

  if (
    claimed.action === "LISTING" &&
    official.action === "LISTING" &&
    claimedScope === "FULL_ASSET" &&
    officialScope === "SPECIFIC_PAIR" &&
    missingFromOfficial.length === 0
  ) {
    return {
      ok: true,
      contradictory: false,
      claimedDisplay: claimedScope,
      officialDisplay: officialScope,
      missingFromOfficial: [],
    };
  }

  // P0-2 (v3.10): OKX/multi-perp notices list "TICKER/USDT perpetual futures" (SPECIFIC_PAIR)
  // while headlines & OCR often omit quote pairs and emit ALL_FUTURES.
  // Allow ALL_FUTURES match for same-action PERP_FUTURES notices unless a delisting quote claims "all futures".
  const quoteClaimsAllFutures =
    /\ball\s+futures\b|\ball\s+perpetual\s+contracts?\b|\bevery\s+perpetual\b/i.test(
      claimed.quote ?? ""
    );
  if (
    claimedScope === "ALL_FUTURES" &&
    officialScope === "SPECIFIC_PAIR" &&
    officialMarketClass === "PERP_FUTURES" &&
    claimed.action === official.action &&
    missingFromOfficial.length === 0 &&
    !(claimed.action !== "LISTING" && quoteClaimsAllFutures)
  ) {
    return {
      ok: true,
      contradictory: false,
      claimedDisplay: claimedScope,
      officialDisplay: officialScope,
      missingFromOfficial: [],
    };
  }

  // Symmetric single-perpetual scope match (v4.0): e.g. Bybit "Delisting of AVAAIUSDT Perpetual Contract"
  // where OCR emits SPECIFIC_PAIR (AVAAI/USDT) and headline parser emits ALL_FUTURES.
  if (
    claimedScope === "SPECIFIC_PAIR" &&
    officialScope === "ALL_FUTURES" &&
    officialMarketClass === "PERP_FUTURES" &&
    claimed.action === official.action &&
    claimedPairs.length === 1 &&
    officialPairs.has(claimedPairs[0])
  ) {
    return {
      ok: true,
      contradictory: false,
      claimedDisplay: claimedScope,
      officialDisplay: officialScope,
      missingFromOfficial: [],
    };
  }

  // P2 (v3.12): Perp delisting with FULL_ASSET scope returns UNVERIFIED instead of false REFUTED
  if (
    claimedScope === "FULL_ASSET" &&
    officialMarketClass === "PERP_FUTURES" &&
    /\bperpetuals?\b|\bperp\b|\bfutures\b/i.test(claimed.quote ?? "") &&
    missingFromOfficial.length === 0 &&
    !/\ball\s+spot\b|\ball\s+futures\b|\bcompletely\b|\bentirely\b/i.test(
      claimed.quote ?? ""
    )
  ) {
    return {
      ok: false,
      contradictory: false,
      claimedDisplay: claimedScope,
      officialDisplay: officialScope,
      missingFromOfficial: [],
    };
  }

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

  if (
    claimed.action === "DELISTING" &&
    official.action === "DELISTING" &&
    ((claimedScope === "FULL_ASSET" && officialScope === "ALL_SPOT") ||
      (claimedScope === "ALL_SPOT" && officialScope === "FULL_ASSET"))
  ) {
    return {
      ok: true,
      contradictory: false,
      claimedDisplay: claimedScope,
      officialDisplay: officialScope,
      missingFromOfficial: [],
    };
  }

  if (
    claimedScope === "ALL_FUTURES" &&
    officialScope === "ALL_FUTURES" &&
    missingFromOfficial.length === 0
  ) {
    return {
      ok: true,
      contradictory: false,
      claimedDisplay: claimedScope,
      officialDisplay: officialScope,
      missingFromOfficial: [],
    };
  }

  if (
    claimedScope === "SPECIFIC_PAIR" &&
    officialScope === "ALL_FUTURES" &&
    claimedPairs.length > 0 &&
    missingFromOfficial.length === 0
  ) {
    return {
      ok: true,
      contradictory: false,
      claimedDisplay: claimedScope,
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

  if (
    claimed.action === "DELISTING" &&
    official.action === "DELISTING" &&
    claimedScope === "SPECIFIC_PAIR" &&
    officialScope === "ALL_SPOT" &&
    claimedPairs.length > 0 &&
    missingFromOfficial.length === 0
  ) {
    if (
      officialPairs.size === 0 &&
      !claimedPairs.every((p) => KNOWN_SPOT_QUOTE_CURRENCIES.has(p.split("/")[1] ?? ""))
    ) {
      return {
        ok: false,
        contradictory: false,
        claimedDisplay: claimedPairs.join(", "),
        officialDisplay: officialScope,
        missingFromOfficial: [],
      };
    }
    return {
      ok: true,
      contradictory: false,
      claimedDisplay: claimedPairs.join(", "),
      officialDisplay: officialScope,
      missingFromOfficial: [],
    };
  }

  if (
    claimed.action === "DELISTING" &&
    official.action === "DELISTING" &&
    claimedScope === "SPECIFIC_PAIR" &&
    officialScope === "FULL_ASSET" &&
    claimedPairs.length > 0
  ) {
    if (officialPairs.size === 0) {
      return {
        ok: false,
        contradictory: false,
        claimedDisplay: claimedPairs.join(", "),
        officialDisplay: officialScope,
        missingFromOfficial: [],
      };
    }
    if (missingFromOfficial.length === 0) {
      return {
        ok: true,
        contradictory: false,
        claimedDisplay: claimedPairs.join(", "),
        officialDisplay: officialScope,
        missingFromOfficial: [],
      };
    }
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

function actionContradiction(
  claimed: ClaimAction,
  official: ClaimAction,
  claimedScope: ClaimScope = "UNKNOWN",
  officialScope: ClaimScope = "UNKNOWN"
): {
  match: boolean;
  contradictory: boolean;
} {
  if (claimed === "UNKNOWN" || official === "UNKNOWN") {
    return { match: false, contradictory: false };
  }
  if (claimed === official) {
    return { match: true, contradictory: false };
  }
  // P1 (v3.13): PAIR_REMOVAL and DELISTING are equivalent when both target a SPECIFIC_PAIR spot removal
  if (
    claimed === "PAIR_REMOVAL" &&
    official === "DELISTING" &&
    claimedScope === "SPECIFIC_PAIR" &&
    officialScope === "SPECIFIC_PAIR"
  ) {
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

function findSingleCharAmbiguousOfficialPairs(
  missingPairs: string[],
  officialPairs: Set<string>
): Array<{ claimed: string; candidate: string }> {
  const out: Array<{ claimed: string; candidate: string }> = [];
  for (const mp of missingPairs) {
    const [cBase, cQuote] = mp.split("/");
    if (!cBase || !cQuote || cBase.length < 3) continue;
    for (const op of officialPairs) {
      const [oBase, oQuote] = op.split("/");
      if (!oBase || !oQuote || oQuote !== cQuote || oBase === cBase || oBase.length < 3) {
        continue;
      }
      if (levenshteinDistance(cBase, oBase) === 1) {
        out.push({ claimed: mp, candidate: op });
        break;
      }
    }
  }
  return out;
}

export type MarketClass =
  | "SPOT"
  | "PERP_FUTURES"
  | "MARGIN"
  | "LOANS_COLLATERAL"
  | "EARN_STAKING"
  | "COMPOUND"
  | "REGULATORY"
  | "UNKNOWN";

export function detectMarketClass(
  title: string,
  bodyText: string,
  scope: ClaimScope,
  action: ClaimAction
): MarketClass {
  if (action === "REGULATORY_ACTION") return "REGULATORY";
  const titleMentionsSpot = /\bspot\s+trading\b|\bspot\/convert\b|\bspot\s+pairs?\b|\bfor\s+spot\b|\bon\s+spot\b/i.test(
    title
  );
  const titleMentionsMargin =
    /\bmargin\b|\bcross\s+margin\b|\bisolated\s+margin\b|\bportfolio\s+margin\b/i.test(title);
  const titleMentionsLoansCollateral =
    /\b(?:binance\s+loans?|flexible\s+loans?|vip\s+loans?|collateral\s+assets?|as\s+collateral|delist\s+collateral|loan\s+collateral)\b/i.test(
      title
    );
  const titleMentionsPerp =
    /\bperpetual\s+contract|\bperpetual\s+futures|\busdt\s+perpetual|\busdc\s+perpetual|\bx-perp\b|\btradfi\s+perpetual|\bfutures\s+contract|\bperpetuals?\b/i.test(
      title
    );
  const titleIsEarnOrNonTrading =
    /\b(?:onchain\s+earn|simple\s+earn|easy\s+earn|dual\s+investment|eigenlayer\s+staking|staking\s+(?:product|delisting)|locked\s+products?|flexible\s+products?|savings|shark\s+fin|snowball|launchpool|liquidity\s+mining|binance\s+alpha)\b/i.test(
      title
    ) &&
    !/\b(?:spot\s+trading|spot\/convert|spot\s+pairs?|perpetual\s+contract|margin\s+trading)\b/i.test(
      title
    );
  const lead = bodyText.slice(0, 600);
  if (titleMentionsLoansCollateral && !titleMentionsSpot && !titleMentionsPerp) {
    return "LOANS_COLLATERAL";
  }
  if (titleIsEarnOrNonTrading) {
    return "EARN_STAKING";
  }
  if (
    !titleMentionsSpot &&
    !titleMentionsPerp &&
    !titleMentionsMargin &&
    /\b(?:binance\s+loans?|flexible\s+loans?|vip\s+loans?|as\s+collateral\s+assets?)\b/i.test(lead)
  ) {
    return "LOANS_COLLATERAL";
  }
  if (
    !titleMentionsSpot &&
    !titleMentionsPerp &&
    !titleMentionsMargin &&
    /\b(?:delist\s+the\s+following\s+onchain\s+earn\s+product|delisted\s+[A-Z0-9/]+\s+dual\s+investment\s+products?|onchain\s+earn\s+product)\b/i.test(
      lead
    )
  ) {
    return "EARN_STAKING";
  }
  const leadMentionsMargin =
    /\b(?:binance|okx|bybit|coinbase|kraken)\s+margin\b|\bmargin\s+trading\s+pairs?\b|\bfrom\s+(?:cross|isolated|portfolio)\b[^.\n]{0,40}\bmargin\b|\bdelist\s+(?:several\s+)?margin\s+trading\s+pairs?\b/i.test(
      lead
    );
  if (
    (titleMentionsMargin && !titleMentionsSpot) ||
    (!titleMentionsSpot &&
      leadMentionsMargin &&
      !/\bspot\s+trading\b|\bspot\s+pairs?\b/i.test(lead))
  ) {
    return "MARGIN";
  }
  if (scope === "ALL_FUTURES" || (titleMentionsPerp && !titleMentionsSpot)) {
    return "PERP_FUTURES";
  }
  if (
    !titleMentionsSpot &&
    /\bperpetual\s+contract|\bperpetual\s+futures|\bx-perp\b/i.test(lead) &&
    !/\bspot\s+trading\b|\bspot\s+pairs?\b/i.test(lead)
  ) {
    return "PERP_FUTURES";
  }
  if (
    scope === "ALL_SPOT" ||
    titleMentionsSpot ||
    /\bspot\s+trading\b|\bspot\s+pairs?\b|\bspot\s+platform\b|\bspot\s+market\b|\bspot\s+grid\b/i.test(
      lead
    ) ||
    (!titleMentionsPerp && /[A-Z0-9]{2,10}\/[A-Z0-9]{2,10}/.test(`${title} ${lead}`))
  ) {
    return "SPOT";
  }
  return "UNKNOWN";
}

export function detectClaimMarketClass(claim: ClaimFields): MarketClass {
  if (claim.action === "REGULATORY_ACTION") return "REGULATORY";
  const quote = claim.quote ?? "";
  const mentionsPerp = /\bperpetuals?\b|\bfutures\b|\bx-perp\b|\bperp\b/i.test(quote);
  const mentionsMargin =
    /\b(?:binance\s+margin|cross\s+margin|isolated\s+margin|portfolio\s+margin|margin\s+trading|margin\s+pairs?|margin\s+account|from\s+margin|on\s+margin)\b|\bmargin\b(?!\s+(?:assets?|mode|ratio|rate|requirements?)\b)/i.test(
      quote
    );
  const mentionsLoansCollateral =
    /\b(?:binance\s+loans?|flexible\s+loans?|vip\s+loans?|collateral\s+assets?|as\s+collateral|delist\s+collateral|loan\s+collateral)\b|tài sản thế chấp|thế chấp|tai san the chap|the chap/iu.test(
      quote
    );
  const mentionsSpot = /\bspot\b/i.test(quote);
  const explicitCount = [mentionsSpot, mentionsPerp, mentionsMargin, mentionsLoansCollateral].filter(
    Boolean
  ).length;
  if (explicitCount >= 2) {
    return "COMPOUND";
  }
  if (mentionsLoansCollateral) {
    return "LOANS_COLLATERAL";
  }
  if (
    /\b(?:onchain\s+earn|simple\s+earn|easy\s+earn|dual\s+investment|staking|binance\s+alpha|trading\s+competition|tournament|reward\s+pool|airdrop)\b/i.test(
      quote
    ) ||
    /\b(?:share\b[^.\n]{0,60}\brewards?|hold\b[^.\n]{0,50}\b(?:to\s+share|to\s+earn))\b/i.test(
      quote
    )
  ) {
    if (!/\b(?:spot|perpetuals?|futures|margin|delist(?:ing|ed)?|remov(?:e|al|ing))\b/i.test(quote)) {
      return "EARN_STAKING";
    }
  }
  if (mentionsMargin) {
    return "MARGIN";
  }
  if (claim.scope === "ALL_FUTURES" || mentionsPerp) {
    return "PERP_FUTURES";
  }
  if (claim.scope === "ALL_SPOT" || claim.scope === "FULL_ASSET" || mentionsSpot) {
    return "SPOT";
  }
  return "UNKNOWN";
}

const ALLOWED_QUOTE_DOMAINS = new Set([
  "binance.com",
  "okx.com",
  "bybit.com",
  "upbit.com",
  "coinbase.com",
  "kraken.com",
  "sec.gov",
  "cftc.gov",
]);

function hasUntrustedExternalDomain(quote: string): boolean {
  const re =
    /(?:https?:\/\/)?\b([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|io|org|net|xyz|app|finance|exchange|network|site|co|ai|gg|me|example|pro|vip|link|top|cc|info|gov))\b/gi;
  for (const m of quote.matchAll(re)) {
    const host = (m[1] ?? "").toLowerCase();
    if (!host) continue;
    const isAllowed = [...ALLOWED_QUOTE_DOMAINS].some(
      (d) => host === d || host.endsWith(`.${d}`)
    );
    if (!isAllowed) return true;
  }
  return false;
}

function normalizeForSourceMatch(text: string): string {
  return text
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#x27;|&#39;|&apos;/gi, "'")
    .replace(/&quot;/gi, '"')
    .toLowerCase()
    .replace(/\b(\d{1,2}):00\s*(am|pm)\b/gi, "$1$2")
    .replace(/\b([a-z0-9]{2,14})\s*\/\s*([a-z0-9]{2,14})\b/gi, "$1$2")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isSentenceGroundedInSource(sentence: string, normalizedSource: string): boolean {
  if (!normalizedSource) return false;
  const norm = normalizeForSourceMatch(sentence);
  if (norm.length >= 6 && normalizedSource.includes(norm)) {
    return true;
  }
  // Support excerpts stitched with " - " or " : " (e.g. "Title - Decisive clause")
  const dashParts = sentence
    .split(/\s+[-–:]\s+/)
    .map((p) => normalizeForSourceMatch(p))
    .filter((p) => p.length >= 6);
  if (dashParts.length >= 2 && dashParts.every((p) => normalizedSource.includes(p))) {
    return true;
  }
  return false;
}

function isUnconditionalBenignWithdrawalSentence(sentence: string): boolean {
  const clean = sentence.trim().replace(/[.!]+$/, "").trim();
  return /^(?:(?:deposits?\s+and\s+)?withdrawals?\s+(?:will\s+)?remain\s+open(?:\s+(?:as\s+normal|normally))?|(?:this\s+|the\s+)?(?:delisting|removal|notice)?\s*(?:does|will)\s+not\s+affect\s+(?:deposits?|withdrawals?|deposits?\s+and\s+withdrawals?)(?:\s+or\s+(?:deposits?|withdrawals?))?|(?:deposits?\s+and\s+)?withdrawals?\s+(?:are|will\s+be)\s+(?:unaffected|not\s+affected))$/i.test(
    clean
  );
}

function splitQuoteSentences(quote: string): string[] {
  return quote
    .replace(/\bU\.S\./g, "U_S_")
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/U_S_/g, "U.S.").trim())
    .filter((s) => s.length >= 2);
}

function stripVietnameseDiacritics(text: string): string {
  return text
    .replace(/[\u2018\u2019\u02BC\u2032]/g, "'")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D");
}

function isBenignOperationalSentence(sentence: string): boolean {
  const trimmed = sentence.trim();
  const asciiSentence = stripVietnameseDiacritics(trimmed);
  if (
    /\b(?:this\s+is\s+a\s+general|general\s+(?:announcement|update|notice)|products\s+and\s+services\s+referred|may\s+not\s+be\s+available\s+in\s+your\s+region|terms\s+and\s+conditions\s+apply|please\s+check\s+the\s+availability|fellow\s+binancians|dear\s+(?:okx|bybit|users)|thank\s+you\s+for\s+your\s+support|refer\s+to\s+our|published\s+on|updates?\s+will\s+cover|based\s+on\s+our\s+(?:most\s+)?recent\s+reviews?|to\s+expand\s+the\s+list\s+of\s+trading\s+choices|there\s+may\s+be\s+discrepancies|in\s+line\s+with\s+the\s+(?:bybit|binance|okx)\s+token\s+management|we\s+periodically\s+review)\b|^please\s+note\s*:?\s*(?:there\s+may\s+be\s+discrepancies|products\s+and\s+services|all\s+open\s+orders|trading\s+bots?)\b|^for\s+more\s+(?:details|information)\s*,?\s*(?:please\s+)?refer\s+to\s+(?:our|the)\s+(?:official\s+)?(?:announcement|faq|help\s+center)\.?$|^via\s+@(?:binance|okx|bybit|upbit|coinbase|kraken)\b|^source\s*:\s*@(?:binance|okx|bybit|upbit)\b|^(?:breaking|alert|update|tin\s+nong)\s*:?$|^binance\s+team\b|^okx\s+team\b|^bybit\s+team\b/i.test(
      asciiSentence
    )
  ) {
    return true;
  }
  if (
    /\b(?:(?:all\s+)?open\s+(?:trade\s+)?orders?\s+will\s+be\s+(?:automatically\s+)?(?:removed|canceled|cancelled)|(?:please\s+)?cancel\s+(?:your\s+)?open\s+orders?|trading\s+bots?\s+(?:services?\s+)?will\s+be\s+(?:terminated|enabled|disabled|stopped)|rebalancing\s+bots?\b|spot\s+grid\s+bots?\b)\b/i.test(
      sentence
    ) ||
    /\b(?:cac\s+|tat\s+ca\s+(?:cac\s+)?)?lenh\s+(?:dang\s+mo|giao\s+dich\s+dang\s+mo|cho)\s+(?:se\s+)?(?:tu\s+dong\s+)?(?:bi\s+)?(?:huy|huy\s+bo|xoa)\b/i.test(
      asciiSentence
    )
  ) {
    return true;
  }
  if (
    isUnconditionalBenignWithdrawalSentence(sentence) ||
    /\b(?:delisting|removal)\s+of\s+(?:a\s+specific\s+|a\s+)?(?:spot\s+)?trading\s+pair\s+does\s+not\s+affect\b/i.test(
      sentence
    )
  ) {
    return true;
  }
  return false;
}

function isCoreClaimSentence(sentence: string, claim: ClaimFields): boolean {
  const asciiSentence = stripVietnameseDiacritics(sentence);
  if (
    /\b(?:will\s+contact|verify\s+your\s+account|need\s+to\s+pay|must\s+pay|avoid\s+(?:removal|delisting)|help\s*desk|delisting\s+team\s+will|will\s+be(?:come)?\s+worthless)\b/i.test(
      asciiSentence
    )
  ) {
    return false;
  }
  const hasCoreVerbOrHeader =
    /\b(?:manual\s+ocr\s+override\s*:|pair_removal|trading_halt|lists?|listed|listing|launch(?:es|ed|ing)?|open\s+(?:spot\s+|futures\s+|perpetual\s+)?trading|opens?\s+(?:spot\s+)?trading|trading\s+will\s+(?:open|start|begin|cease|end|resume|halt)|be\s+opened\s+for\s+trading|be\s+enabled|adds?\s+(?:new|support)|resume\s+listing|delists?|delisted|delisting|removes?|removed|removal|cease\s+trading|will\s+end|trading\s+(?:of|for)\b.*\bwill\s+(?:end|cease)|suspends?\s+trading|halts?\s+trading|perpetual\s+(?:futures|contracts?)|trading\s+pairs?\s*:|delisted\s+trading\s+pairs?\s*:|new\s+spot\s+trading\s+pairs?\s*:|effective\s+date|execution\s+time|listing\s+schedule|delisting\s+schedule|simple\s+earn\b.*\bwill\s+delist|tradfi|margin|huy\s+niem\s+yet|niem\s+yet|go\s+bo\s+cap|go\s+cap|ngung\s+giao\s+dich|tam\s+ngung\s+giao\s+dich|mo\s+giao\s+dich|hop\s+dong\s+vinh\s+cuu|cap\s+giao\s+dich\s+spot|thong\s+bao\s+go|thong\s+bao\s+huy\s+niem\s+yet)\b/i.test(
      asciiSentence
    );
  const ex = normalizeExchange(claim.exchange ?? "UNKNOWN");
  const assets = parseClaimAssets(claim.asset ?? "UNKNOWN");
  const allClaimPairs = parseClaimPairs(claim.pair, claim.pairs).validPairs;
  const ddmmyyyyDate =
    claim.effectiveDate && /^\d{4}-\d{2}-\d{2}$/.test(claim.effectiveDate)
      ? `${claim.effectiveDate.slice(8, 10)}/${claim.effectiveDate.slice(5, 7)}/${claim.effectiveDate.slice(0, 4)}`
      : null;
  const mentionsAnchor =
    (ex !== "UNKNOWN" && asciiSentence.toUpperCase().includes(ex)) ||
    assets.some((a) => textMatchesAssetToken(asciiSentence, a)) ||
    allClaimPairs.some((p) => asciiSentence.toUpperCase().includes(p.toUpperCase())) ||
    Boolean(claim.effectiveDate && asciiSentence.includes(claim.effectiveDate)) ||
    Boolean(ddmmyyyyDate && asciiSentence.includes(ddmmyyyyDate)) ||
    /\b(?:trading\s+pairs?|perpetual\s+contracts?|spot\s+trading|aforementioned|cap\s+giao\s+dich)\b/i.test(
      asciiSentence
    );
  return hasCoreVerbOrHeader && mentionsAnchor;
}

function hasIntraSentenceUnverifiedClause(
  sentence: string,
  officialScope: ClaimScope = "UNKNOWN",
  claimScope: ClaimScope = "UNKNOWN"
): boolean {
  const asciiSentence = stripVietnameseDiacritics(sentence);
  if (hasUntrustedExternalDomain(sentence)) return true;
  if (/\b0x[a-f0-9]{4,40}\b/i.test(asciiSentence)) return true;
  if (/\b(?:bc1|[13])[a-zA-HJ-NP-Z0-9]{25,39}\b/.test(asciiSentence)) return true;
  if (
    /\b(?:lien\s+he(?:\s+(?:admin|ho\s+tro|cskh|telegram|whatsapp|mod|binance|okx|bybit))?|hoan\s+tien|vi\s+khoi\s+phuc|dia\s+chi\s+khoi\s+phuc|khoi\s+phuc\s+vi|(?:chuyen|gui)\s+(?:[a-z0-9]{2,14}\s+)?(?:ve|sang)\s+vi|vi\s+moi|nguoi\s+giu\s+[a-z0-9]{2,14}\s+phai|phai\s+chuyen|(?:dong|nop)\s+phi|phi\s+(?:rut|thoat|giai\s+phong)|quet\s+ma\s+qr|khong\s+rut(?:\s+tien)?\s+duoc|ngung\s+rut(?:\s+tien)?|dong\s+rut(?:\s+tien)?|het\s+han\s+rut|khong\s+the\s+rut|cum\s+tu\s+khoi\s+phuc|khoa\s+rieng\s+tu|bi\s+dong\s+bang|bi\s+khoa\s+tai\s+khoan|tich\s+thu)\b/i.test(
      asciiSentence
    )
  ) {
    return true;
  }
  if (
    (officialScope === "SPECIFIC_PAIR" || officialScope === "UNKNOWN") &&
    /\b(?:leaving\s+no\s+(?:way\s+to\s+trade|other\s+[a-z0-9\s]{0,24}(?:markets?|pairs?))|no\s+other\s+(?:way\s+to\s+trade|[a-z0-9\s]{0,24}(?:markets?|pairs?)\s+(?:available|left|remaining|open))|no\s+[a-z0-9]{2,14}\s+(?:pair|market)s?\s+(?:will\s+)?remain|cannot\s+be\s+traded\s+anywhere|all\s+other\s+(?:pairs?|markets?)\s+(?:also\s+)?(?:close|stop|cease|end|halt|removed|delisted)|cap\s+khac\s+cung\s+(?:ngung|bi\s+go|dong|huy)|moi\s+cap\s+(?:[a-z0-9]{2,14}\s+)?(?:con\s+lai\s+|spot\s+)?(?:cung\s+)?(?:se\s+)?(?:bi\s+go|ngung|huy|dong)|tat\s+ca\s+(?:cac\s+)?cap\s+(?:giao\s+dich|spot|con\s+lai)|khong\s+con\s+cap\s+nao)\b/i.test(
      asciiSentence
    )
  ) {
    return true;
  }
  if (
    (officialScope === "SPECIFIC_PAIR" || officialScope === "UNKNOWN") &&
    claimScope === "SPECIFIC_PAIR" &&
    /\b(?:all\s+spot(?:\s+trading)?\s+(?:pairs?|markets?)|every\s+spot\s+(?:pair|market)|all\s+markets?\s+for\s+[A-Z0-9]{2,14}|all\s+trading\s+pairs?\s+for|delist(?:ing)?\s+[A-Z0-9]{2,14}\s+(?:completely|entirely|across\s+all\s+spot))\b/i.test(
      asciiSentence
    )
  ) {
    return true;
  }
  if (
    /\b(?:seed\s+phrase|private\s+key|recovery\s+phrase|mnemonic|(?:exit|release|withdrawal|unlock|migration|handling|processing|verification)\s+fee|listing\s+fee\s+refund|pay\s+(?:a\s+)?(?:\d+(?:\.\d+)?%?\s*(?:usdt|usdc|btc|eth|usd|fee|tax)|[a-z]+\s+fee)|scan\s+(?:the\s+)?qr\s*code|qr\s*code\s+to\s+(?:migrate|claim|withdraw|verify|unlock)|(?:message|contact|add|dm|reach\s+out\s+to)\b[^.!?\n]{0,60}\b(?:on\s+(?:telegram|whatsapp|discord|signal)|admin|support|moderator|mod|help\s*desk|holders?)|on\s+(?:telegram|whatsapp|discord|signal)|verify\s+your\s+account|help\s*desk|(?:final|last)\s+(?:opportunity|chance|window|day)\s+to\s+(?:cash\s+out|withdraw|move|redeem)|cash\s+out\s+(?:by|before|at|until)|will\s+be(?:come)?\s+worthless|go(?:ing)?\s+to\s+zero|lose\s+all\s+value|founder\s+dumped|dumped\s+(?:his|her|their)\s+(?:bag|bags|tokens|coins)|team\s+dumped|regulators?\s+ordered\s+(?:the\s+)?(?:removal|delisting|halt|suspension)|ordered\s+by\s+regulators?|team\s+abandoned|abandoned\s+(?:the\s+)?(?:project|token|coin|it)|accounts?\s+that\s+skip\s+kyc|skip(?:ped|ping)?\s+kyc|failed\s+kyc|forward\s+[A-Z0-9]{2,14}\s+to\b|money\s+laundering|ceo\s+resigned|founder\s+resigned|stepped\s+down|subpoena|every\s+exchange|all\s+exchanges|across\s+all\s+exchanges|accounts?\s+(?:holding\s+[A-Z0-9]{2,14}\s+)?will\s+be\s+(?:locked|frozen|suspended|closed|banned)|cannot\s+(?:move|transfer|withdraw)\b|holders?\s+own\s+(?:real|actual)\s+(?:shares|equity|stock)|backed\s+by\s+(?:real|actual)\s+(?:shares|equity)|direct\s+equity\s+ownership|gives?\s+holders?\s+(?:real|actual)\s+(?:shares|equity|stock)|represents?\s+(?:real|actual)\s+(?:shares|equity)|failed\s+(?:a\s+)?security\s+audit|because\s+[^.!?\n]{0,80}\b(?:audit|scam|fraud|hack|rug|insolven|exploit|stolen|money\s+laundering|sec\s+sued)|transfer\s+[A-Z0-9]{2,14}\s+to\s+(?:this|a|the)\s+wallet|recovery\s+(?:address|wallet)|send\s+(?:[A-Z0-9]{2,14}|your\s+(?:tokens?|coins?|funds?|assets?)|\d+\s+[A-Z0-9]+)\s+to\b|get\s+a\s+refund|claim\s+(?:a\s+)?refund|swap\s+(?:to|into|for)\s+(?:the\s+)?new\s+contract|new\s+contract\s+(?:at|address)|move\s+(?:your\s+)?[A-Z0-9\s]{1,24}\s+out\b|lose\s+access\s+to\b|balances?\s+(?:will\s+be\s+|are\s+)?(?:frozen|locked|seized|confiscated|converted|wiped)|(?:convert(?:ed|ing)?|auto[- ]?convert(?:ed|ing)?)\s+(?:all\s+|remaining\s+)?(?:[A-Z0-9]{2,14}\s+)?(?:balances?|holdings?|tokens?|assets?)?\s*(?:to|into)\s+(?:USDT|USDC|USD|BTC|ETH|stablecoins?)|will\s+be\s+burned|token\s+burn|burn\s+(?:all|unsold|remaining)|confiscat(?:e|ed|ing)|seiz(?:e|ed|ing)\s+funds|airdrop|connect\s+(?:your\s+)?wallet|charged\s+with\s+(?:fraud|money\s+laundering|securities)|arrested|indicted|rug\s*pull|exit\s+scam|insolvent|bankrupt(?:cy)?|hacked|drained|stolen\s+funds|ponzi|criminal\s+charges)\b/i.test(
      asciiSentence
    )
  ) {
    return true;
  }
  return false;
}

export function detectPerpSettlementCurrency(
  text: string,
  pairs: string[] = []
): "USDT" | "USDC" | "UNKNOWN" {
  const upperPairs = pairs.map((p) => p.toUpperCase());
  const hasUsdc =
    upperPairs.some((p) => p.endsWith("/USDC") || p.endsWith("/PERP")) ||
    /\busdc\s+perpetual|\busdc-?m\b/i.test(text) ||
    /\b[A-Z0-9]{2,14}PERP\b/.test(text);
  const hasUsdt =
    upperPairs.some((p) => p.endsWith("/USDT")) ||
    /\busdt\s+perpetual|\busdt-?m\b/i.test(text) ||
    /\b[A-Z0-9]{2,14}USDT\b/.test(text);
  if (hasUsdc && !hasUsdt) return "USDC";
  if (hasUsdt && !hasUsdc) return "USDT";
  return "UNKNOWN";
}

export function detectQuoteSemanticContradiction(
  claim: ClaimFields,
  sourceContext?: { title: string; bodyText: string }
): string | null {
  if (claim.action === "REGULATORY_ACTION" || claim.action === "UNKNOWN") {
    return null;
  }
  const normalizedSource = sourceContext
    ? normalizeForSourceMatch(`${sourceContext.title} ${sourceContext.bodyText}`)
    : "";
  const sentences = splitQuoteSentences(claim.quote ?? "");
  const ungrounded = normalizedSource
    ? sentences.filter((s) => !isSentenceGroundedInSource(s, normalizedSource))
    : sentences;

  for (const s of ungrounded) {
    if (isBenignOperationalSentence(s)) continue;
    const ascii = stripVietnameseDiacritics(s);
    if (
      /\?\s*$/.test(ascii) &&
      !/^(?:have\s+(?:any\s+)?questions\?|need\s+help\?)/i.test(ascii.trim())
    ) {
      return "Fail-closed (question quote): quote asks a question rather than asserting a confirmed event.";
    }
    if (
      /\b(?:fake\s+news|hoax|debunked|false\s+(?:rumor|report|claim|screenshot|news)|not\s+true|untrue|rumors?\s+(?:only|denied|false)|denied\s+(?:the\s+)?(?:delisting|listing|removal)|denies\b|refutes?\b|tin\s+gia|tin\s+don|bac\s+bo(?:\s+tin)?|khong\s+co\s+that|gia\s+mao)\b|^rumors?\s*:/i.test(
        ascii
      )
    ) {
      return "Fail-closed (debunk/rumor quote): quote frames the claim as fake news, rumor, or denied.";
    }
    if (
      /\b(?:will\s+not|won't|is\s+not|isn't|are\s+not|aren't|does\s+not|doesn't|did\s+not|didn't|has\s+not|hasn't|have\s+not|haven't|refuses?\s+to|never)\s+(?:be(?:ing)?\s+)?(?:delist(?:ing|ed)?|remov(?:e|ing|ed)|list(?:ing|ed)?|ceas(?:e|ing)\s+trading|suspend(?:ing|ed)?|halt(?:ing|ed)?|discontinu(?:e|ing|ed))\b|\bno\s+(?:delisting|removal|listing)\s+(?:of|for)\b|\bno\s+plans?\s+to\s+(?:delist|remove|list|halt|suspend)\b|\bnot\s+(?:delisting|removing|listing)\b|\b(?:call(?:s|ed|ing)?\s+off|scraps?|scrapped|reverses?|reversed|drops?\s+plans?\s+to|on\s+hold|backtracks?(?:\s+on)?|walks?\s+back|pulls?\s+the\s+plug\s+on)\b|\b(?:se\s+khong|khong\s+(?:co\s+ke\s+hoach\s+)?|chua|ngung\s+ke\s+hoach)\s*(?:huy\s+niem\s+yet|niem\s+yet|go\s+bo|go\s+cap|go\s+[a-z0-9]{2,14}|ngung\s+giao\s+dich|xoa\s+cap)\b|\b(?:rut\s+lai(?:\s+(?:ke\s+hoach|quyet\s+dinh|thong\s+bao|lich))?|huy\s+bo\s+(?:viec\s+|ke\s+hoach\s+|quyet\s+dinh\s+|thong\s+bao\s+|lich\s+)?(?:huy\s+niem\s+yet|niem\s+yet|go\s+bo|go\s+cap|delist|list)|(?:viec|ke\s+hoach|quyet\s+dinh|thong\s+bao|lich)\s+(?:huy\s+niem\s+yet|niem\s+yet|go\s+bo|go\s+cap|delist|list)[^.\n]{0,90}\b(?:da\s+|se\s+)?(?:bi\s+)?huy\s+bo|(?:dung|ngung|tam\s+dung)\s+(?:viec\s+|ke\s+hoach\s+|lich\s+)?(?:huy\s+niem\s+yet|niem\s+yet|go\s+bo|go\s+cap|go\s+[a-z0-9]{2,14}))\b/i.test(
        ascii
      )
    ) {
      return "Fail-closed (negated quote): quote negates the claimed trading action.";
    }
    if (
      /\b(?:postpone(?:s|d|ing)?|delay(?:s|ed|ing)?|reschedul(?:e|es|ed|ing)|cancel(?:s|ed|led|ling)?\s+(?:the\s+)?(?:delisting|listing|removal)|hoan\s+(?:viec\s+)?(?:huy\s+niem\s+yet|niem\s+yet|go\s+cap|delist|list)|doi\s+lich)\b/i.test(
        ascii
      )
    ) {
      return "Fail-closed (postponed/canceled quote): quote describes a postponement or cancellation rather than an active event.";
    }
    if (
      /\b(?:may|might|could|rumored\s+to|considering|co\s+the\s+se)\s+(?:be\s+)?(?:delist(?:ing|ed)?|remov(?:e|ing|ed)|list(?:ing|ed)?|halt(?:ing|ed)?|suspend(?:ing|ed)?)\b/i.test(
        ascii
      )
    ) {
      return "Fail-closed (speculative quote): quote is speculative rather than a confirmed action.";
    }
    if (
      (claim.action === "DELISTING" || claim.action === "PAIR_REMOVAL") &&
      /\b(?:relist(?:s|ed|ing)?|niem\s+yet\s+lai|mo\s+lai\s+giao\s+dich)\b/i.test(ascii)
    ) {
      return "Fail-closed (opposite verb in quote): quote mentions relisting on a delisting/removal claim.";
    }
  }
  return null;
}

function extractExplicitDatesFromQuote(
  text: string,
  fallbackYear?: string | null
): string[] {
  const monthNamesSrc =
    "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";
  const anyDateTokenSrc = `(?:\\d{4}[-/]\\d{2}[-/]\\d{2}|\\d{1,2}[-/]\\d{1,2}[-/]20\\d{2}|\\d{1,2}\\s+(?:${monthNamesSrc})\\.?\\s+20\\d{2}|(?:${monthNamesSrc})\\.?\\s+\\d{1,2},?\\s+20\\d{2}|(?:${monthNamesSrc})\\.?\\s+\\d{1,2}|\\d{1,2}\\s+(?:${monthNamesSrc})\\.?)`;
  const cleaned = text
    // X / social timestamps with 12h or 24h clock + middle-dot/bullet ONLY (never hyphen "-")
    .replace(
      new RegExp(`\\b\\d{1,2}:\\d{2}(?:\\s*(?:AM|PM))?\\s*[·•]\\s*${anyDateTokenSrc}\\b`, "gi"),
      " "
    )
    // X timeline header dates adjacent to @handle + bullet/middle-dot
    .replace(
      new RegExp(`@[A-Za-z0-9_]{1,32}\\s*[·•]\\s*${anyDateTokenSrc}\\b`, "gi"),
      " "
    )
    .replace(
      /\b(?:published|posted|updated)\s+(?:on|at)\s+(?:\d{4}[-/]\d{2}[-/]\d{2}|\d{1,2}[-/]\d{1,2}[-/]\d{4}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{4}|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4})/gi,
      " "
    );
  const out = new Set<string>();
  const isoAndEngRe = new RegExp(`\\b(${EFFECTIVE_DATE_TOKEN_SRC})\\b`, "gi");
  for (const m of cleaned.matchAll(isoAndEngRe)) {
    const parsed = parseDateToken(m[1] ?? "");
    if (parsed) out.add(parsed);
  }
  const dmyWordRe = new RegExp(`\\b(\\d{1,2})\\s+(${monthNamesSrc})\\.?\\s+(20\\d{2})\\b`, "gi");
  for (const m of cleaned.matchAll(dmyWordRe)) {
    const mon = MONTH_NAME_MAP[(m[2] ?? "").toLowerCase()];
    const day = Number(m[1]);
    if (mon && day >= 1 && day <= 31) {
      out.add(`${m[3]}-${mon}-${String(day).padStart(2, "0")}`);
    }
  }
  for (const m of cleaned.matchAll(/\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2})\b/g)) {
    const day = Number(m[1]);
    const month = Number(m[2]);
    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      out.add(`${m[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`);
    }
  }
  if (fallbackYear && /^\d{4}$/.test(fallbackYear)) {
    const yearlessRe = new RegExp(`\\b(${monthNamesSrc})\\.?\\s+(\\d{1,2})(?!\\s*,?\\s*20\\d{2})\\b`, "gi");
    for (const m of cleaned.matchAll(yearlessRe)) {
      const mon = MONTH_NAME_MAP[(m[1] ?? "").toLowerCase()];
      const day = Number(m[2]);
      if (mon && day >= 1 && day <= 31) {
        out.add(`${fallbackYear}-${mon}-${String(day).padStart(2, "0")}`);
      }
    }
  }
  return Array.from(out);
}

const MAJOR_EXCHANGE_TOKENS = ["BINANCE", "OKX", "BYBIT", "UPBIT", "COINBASE", "KRAKEN"] as const;

export function detectClaimCompoundHazards(
  claim: ClaimFields,
  sourceContext?: { title: string; bodyText: string; officialScope?: ClaimScope }
): {
  assertsWithdrawalClosure: boolean;
  assertsDualMarket: boolean;
  assertsUnverifiedExtraClause: boolean;
  unverifiedExtraSentences: string[];
  nonBlockingExtraText: string[];
} {
  const quote = claim.quote ?? "";
  const isTradingClaim =
    claim.action !== "REGULATORY_ACTION" && claim.action !== "UNKNOWN";
  const normalizedSource = sourceContext
    ? normalizeForSourceMatch(`${sourceContext.title} ${sourceContext.bodyText}`)
    : "";
  const officialScope = sourceContext?.officialScope ?? "UNKNOWN";
  const sentences = splitQuoteSentences(quote);
  const ungroundedSentences = normalizedSource
    ? sentences.filter((s) => !isSentenceGroundedInSource(s, normalizedSource))
    : sentences;

  const withdrawalSentences = ungroundedSentences.filter((s) =>
    /\b(?:withdrawals?|withdraw|deposits?|cash\s+out|khong\s+rut|ngung\s+rut)\b/i.test(
      stripVietnameseDiacritics(s)
    )
  );
  const assertsWithdrawalClosure =
    isTradingClaim &&
    withdrawalSentences.some((s) => !isUnconditionalBenignWithdrawalSentence(s));
  const assertsDualMarket = detectClaimMarketClass(claim) === "COMPOUND";

  const unverifiedExtraSentences: string[] = [];
  const nonBlockingExtraText: string[] = [];
  const trailingIgnoreRe =
    /^(?:at\s+\d|on\s+\d|20\d{2}\b|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d|utc\b|gmt\b|cease\b|end\b|discontinue\b|remove\b|all\s+open\s+orders\b|trading\s+bots?\b)/i;
  const trailingPairListRe =
    /^[A-Z0-9]{2,14}\/[A-Z0-9]{2,14}(?:[,\s]+(?:and\s+)?[A-Z0-9]{2,14}\/[A-Z0-9]{2,14})*$/;

  if (isTradingClaim) {
    for (const s of ungroundedSentences) {
      let flaggedRisk = hasIntraSentenceUnverifiedClause(
        s,
        officialScope,
        claim.scope
      );
      const trailingNonBlocking: string[] = [];
      if (!flaggedRisk) {
        const trailingClauses: string[] = [];
        for (const m of s.matchAll(/,\s+(?=[a-zà-ỹ])/g)) {
          if (m.index === undefined) continue;
          const clause = s.slice(m.index + m[0].length).trim();
          if (clause) trailingClauses.push(clause);
        }
        for (const m of s.matchAll(/\s+and\s+(?=[A-Za-z0-9])/gi)) {
          if (m.index === undefined) continue;
          const right = s.slice(m.index + m[0].length).trim();
          if (
            right &&
            !/^(?:cease|end|discontinue|remove|all\s+open\s+orders|trading\s+bots?)\b/i.test(
              right
            ) &&
            /\b(?:will|must|need|needs|cannot|can't|are|is|have|has|expect|expects)\b/i.test(
              right
            )
          ) {
            trailingClauses.push(right);
          }
        }
        for (const rawClause of trailingClauses) {
          const clause = rawClause.replace(/[.!]+$/, "").trim();
          if (clause.length < 12) continue;
          if (normalizedSource && isSentenceGroundedInSource(clause, normalizedSource)) {
            continue;
          }
          if (trailingIgnoreRe.test(clause) || trailingPairListRe.test(clause)) continue;
          const asciiClause = stripVietnameseDiacritics(clause);
          if (
            hasIntraSentenceUnverifiedClause(clause, officialScope, claim.scope) ||
            (/\b(?:withdrawals?|withdraw|deposits?|cash\s+out|khong\s+rut|ngung\s+rut)\b/i.test(
              asciiClause
            ) &&
              !isUnconditionalBenignWithdrawalSentence(clause))
          ) {
            flaggedRisk = true;
            break;
          }
          if (
            sourceContext &&
            !isBenignOperationalSentence(clause) &&
            !isCoreClaimSentence(clause, claim)
          ) {
            trailingNonBlocking.push(rawClause.trim());
          }
        }
      }
      if (flaggedRisk) {
        unverifiedExtraSentences.push(s);
        continue;
      }
      if (!isBenignOperationalSentence(s) && !isCoreClaimSentence(s, claim)) {
        if (sourceContext) {
          // Source-grounded mode (v3.11): non-risk extra prose does not break VERIFIED; surface explicitly as unverifiedExtraText
          nonBlockingExtraText.push(s);
        } else {
          unverifiedExtraSentences.push(s);
        }
      } else if (trailingNonBlocking.length > 0) {
        for (const tc of trailingNonBlocking) {
          if (!nonBlockingExtraText.includes(tc)) {
            nonBlockingExtraText.push(tc);
          }
        }
      }
    }
  }

  const assertsUnverifiedExtraClause =
    isTradingClaim && unverifiedExtraSentences.length > 0;
  return {
    assertsWithdrawalClosure,
    assertsDualMarket,
    assertsUnverifiedExtraClause,
    unverifiedExtraSentences,
    nonBlockingExtraText,
  };
}

function isHistoricalDateMismatch(
  claimedDate: string | null,
  officialDate: string | null
): boolean {
  if (!claimedDate || !officialDate) return false;
  const cMs = Date.parse(`${claimedDate}T00:00:00Z`);
  const oMs = Date.parse(`${officialDate}T00:00:00Z`);
  if (!Number.isFinite(cMs) || !Number.isFinite(oMs)) return false;
  return Math.abs(cMs - oMs) / 86_400_000 > 365;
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
  if (!isPrimaryAnnouncementPathOnAllowlistedHost(source.officialUrl)) {
    return {
      verdict: "UNVERIFIED",
      verdictReason:
        "Fail-closed: retrieved allowlisted URL is a market/topic index page rather than an official announcement or press release.",
      officialClaim: null,
      fieldDiffs: [
        {
          field: "exchange",
          claimedValue: normalizeExchange(rawClaim.exchange),
          officialValue: null,
          status: "MISSING",
        },
      ],
      sourceProof: null,
    };
  }

  const claimedExchange = normalizeExchange(rawClaim.exchange);
  const { validPairs: claimedPairs, invalidTokens: invalidPairTokens } = parseClaimPairs(
    rawClaim.pair,
    rawClaim.pairs
  );
  const claimedAssets = parseClaimAssets(rawClaim.asset);
  const primaryPairBase = claimedPairs[0]?.split("/")[0] ?? null;
  const claimedAsset =
    claimedAssets.length > 1
      ? (primaryPairBase && claimedAssets.includes(primaryPairBase)
          ? primaryPairBase
          : claimedAssets[0])
      : normalizeAsset(rawClaim.asset);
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

  const { officialClaim, decisiveClause, detectedPairs, scheduleStatus } =
    extractOfficialFieldsFromText(source, claimedAsset, claimedPairs);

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

  const quoteBaitStopwords = new Set([
    "ALL", "SPOT", "TRADING", "PAIR", "PAIRS", "THE", "TOKEN", "TOKENS",
    "CONTRACT", "CONTRACTS", "FOLLOWING", "MARGIN", "FUTURES", "PERPETUAL",
    "AND", "OR", "FOR", "FROM",
  ]);
  const allRelevantPairs = Array.from(new Set([...claimedPairs, ...detectedPairs]));
  const quoteVerbMatches = Array.from(
    rawClaim.quote.matchAll(/\b(?:delist|remove|delisting|removing)\s+([A-Z0-9]{2,10})(?!\s*\/)\b/gi)
  );
  let quoteBaitToken: string | null = null;
  let quoteBaitPair: string | null = null;
  for (const m of quoteVerbMatches) {
    const tok = m[1].toUpperCase();
    if (quoteBaitStopwords.has(tok) || officialBaseAssets.has(tok)) continue;
    const matchedQuotePair = allRelevantPairs.find((p) => p.split("/")[1] === tok);
    if (matchedQuotePair) {
      quoteBaitToken = tok;
      quoteBaitPair = matchedQuotePair;
      break;
    }
  }

  const isQuoteCurrencyMisclaimed =
    Boolean(quoteBaitToken) ||
    (claimedAsset !== "UNKNOWN" &&
      primaryQuote !== null &&
      primaryQuote === claimedAsset &&
      !officialBaseAssets.has(claimedAsset));

  const effectiveQuoteMisclaimedToken = quoteBaitToken ?? claimedAsset;
  const effectiveQuoteMisclaimedPair = quoteBaitPair ?? primaryPair;
  const effectiveQuoteMisclaimedBase = effectiveQuoteMisclaimedPair
    ? effectiveQuoteMisclaimedPair.split("/")[0]
    : primaryBase;

  const isAssetPairBaseMismatch =
    !isQuoteCurrencyMisclaimed &&
    claimedAsset !== "UNKNOWN" &&
    claimedPairs.length > 0 &&
    claimedPairs.every((p) => p.split("/")[0] !== claimedAsset);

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

  const claimMarketClass = detectClaimMarketClass(normalizedClaim);
  const officialMarketClass = detectMarketClass(
    source.title,
    source.bodyText,
    officialClaim.scope,
    officialClaim.action
  );
  const actionCheck = actionContradiction(
    normalizedClaim.action,
    officialClaim.action,
    normalizedClaim.scope,
    officialClaim.scope
  );
  const scopeCheck = scopeCompatibility(
    normalizedClaim,
    officialClaim,
    detectedPairs,
    claimedPairs,
    invalidPairTokens,
    officialMarketClass
  );
  const missingFromOfficial = scopeCheck.missingFromOfficial;
  const quoteMissingFromOfficial =
    officialPairs.size > 0
      ? extractPairsFromText(rawClaim.quote).filter(
          (p) => !officialPairs.has(p) && !claimedPairs.includes(p)
        )
      : [];

  const assetMatchesBasket =
    !isQuoteCurrencyMisclaimed &&
    !isAssetPairBaseMismatch &&
    claimedAsset !== "UNKNOWN" &&
    (claimedAsset === officialClaim.asset ||
      (claimedPairs.length > 0 &&
        officialPairs.size > 0 &&
        missingFromOfficial.length === 0 &&
        officialBaseAssets.has(claimedAsset)));
  const effectiveAssetMatches = assetMatches || assetMatchesBasket;
  const hasCrossProductMismatch =
    (claimMarketClass === "SPOT" && officialMarketClass === "PERP_FUTURES") ||
    (claimMarketClass === "PERP_FUTURES" && officialMarketClass === "SPOT") ||
    (claimMarketClass === "SPOT" && officialMarketClass === "MARGIN") ||
    (claimMarketClass === "MARGIN" && officialMarketClass === "SPOT") ||
    (claimMarketClass === "PERP_FUTURES" && officialMarketClass === "MARGIN") ||
    (claimMarketClass === "MARGIN" && officialMarketClass === "PERP_FUTURES");
  // v4.0.3 (P1-A): Loans/Collateral vs Spot/Perp product mismatch only refutes when dates match within 3 days
  // (or both are undated with matching action). Otherwise an unrelated Loans notice must fail closed UNVERIFIED.
  const hasLoansProductMismatch =
    exchangeMatches &&
    effectiveAssetMatches &&
    ((officialMarketClass === "LOANS_COLLATERAL" &&
      (claimMarketClass === "SPOT" || claimMarketClass === "PERP_FUTURES")) ||
      (claimMarketClass === "LOANS_COLLATERAL" &&
        (officialMarketClass === "SPOT" || officialMarketClass === "PERP_FUTURES")));
  const loansDatesClose = (() => {
    if (claimedDate === null && officialClaim.effectiveDate === null) {
      return normalizedClaim.action !== "UNKNOWN" && normalizedClaim.action === officialClaim.action;
    }
    if (claimedDate === null || officialClaim.effectiveDate === null) {
      return false;
    }
    const diffDays =
      Math.abs(
        Date.parse(`${claimedDate}T00:00:00Z`) -
          Date.parse(`${officialClaim.effectiveDate}T00:00:00Z`)
      ) / 86_400_000;
    return Number.isFinite(diffDays) && diffDays <= 3;
  })();
  const hasLoansCollateralContradiction = hasLoansProductMismatch && loansDatesClose;
  const hasMarginMismatch =
    (officialMarketClass === "MARGIN" && claimMarketClass !== "MARGIN") ||
    (claimMarketClass === "MARGIN" && officialMarketClass !== "MARGIN");
  const hasEarnStakingMismatch =
    (officialMarketClass === "EARN_STAKING" && claimMarketClass !== "EARN_STAKING") ||
    (claimMarketClass === "EARN_STAKING" &&
      officialMarketClass !== "EARN_STAKING" &&
      normalizedClaim.action !== "UNKNOWN");
  const compoundHazards = detectClaimCompoundHazards(normalizedClaim, {
    title: source.title,
    bodyText: source.bodyText,
    officialScope: officialClaim.scope,
  });
  const hasCompoundClauseHazard =
    compoundHazards.assertsWithdrawalClosure ||
    compoundHazards.assertsDualMarket ||
    compoundHazards.assertsUnverifiedExtraClause;
  const hasAsymmetricPerpMismatch =
    (officialMarketClass === "PERP_FUTURES" && claimMarketClass === "UNKNOWN") ||
    (claimMarketClass === "PERP_FUTURES" && officialMarketClass === "UNKNOWN");

  // P0-1: Bind effectiveDate per pair when a notice specifies >= 2 distinct effective dates
  // P0 (v3.12): Skip multi-date binding when event is POSTPONED_NO_DATE or RESCHEDULED so old table dates never resurrect.
  const multiDateMap =
    scheduleStatus.status === "ACTIVE"
      ? extractMultiDatePairMap(source.bodyText, source.title)
      : { distinctDates: [] as string[], pairToDate: new Map<string, string>(), assetToDate: new Map<string, string>() };
  const isMultiDateNotice = multiDateMap.distinctDates.length >= 2;
  let effectiveOfficialDate = officialClaim.effectiveDate;
  let multiDateAmbiguous = false;
  if (isMultiDateNotice) {
    if (claimedPairs.length > 0) {
      const boundDates = claimedPairs.map((p) => multiDateMap.pairToDate.get(p) ?? null);
      const allResolved = boundDates.every((d) => d !== null && d !== "AMBIGUOUS");
      const uniqueBound = Array.from(new Set(boundDates.filter((d): d is string => Boolean(d))));
      if (allResolved && uniqueBound.length === 1) {
        effectiveOfficialDate = uniqueBound[0];
        officialClaim.effectiveDate = effectiveOfficialDate;
      } else {
        multiDateAmbiguous = true;
      }
    } else if (claimedAsset !== "UNKNOWN") {
      const boundAssetDate = multiDateMap.assetToDate.get(claimedAsset) ?? null;
      if (boundAssetDate && boundAssetDate !== "AMBIGUOUS") {
        effectiveOfficialDate = boundAssetDate;
        officialClaim.effectiveDate = effectiveOfficialDate;
      } else {
        multiDateAmbiguous = true;
      }
    } else {
      multiDateAmbiguous = true;
    }
  }

  const dateMatches =
    !multiDateAmbiguous &&
    claimedDate !== null &&
    effectiveOfficialDate !== null &&
    claimedDate === effectiveOfficialDate;
  const dateContradiction =
    !multiDateAmbiguous &&
    claimedDate !== null &&
    effectiveOfficialDate !== null &&
    claimedDate !== effectiveOfficialDate;

  const officialPairsListStr = Array.from(officialPairs).join(", ");
  const isAllSpotSubsetPair =
    officialPairs.size === 0 &&
    officialClaim.scope === "ALL_SPOT" &&
    normalizedClaim.action === "DELISTING" &&
    officialClaim.action === "DELISTING" &&
    effectiveAssetMatches &&
    claimedPairs.every((p) => KNOWN_SPOT_QUOTE_CURRENCIES.has(p.split("/")[1] ?? ""));
  const pairDiffs: FieldDiff[] =
    claimedPairs.length > 0
      ? claimedPairs.map((p) => {
          const inOfficial = officialPairs.size > 0 && officialPairs.has(p);
          if (isAllSpotSubsetPair) {
            return {
              field: "pair" as const,
              claimedValue: p,
              officialValue: "ALL_SPOT (all spot pairs)",
              status: "MATCH" as const,
            };
          }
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
          : effectiveAssetMatches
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
      officialValue: multiDateAmbiguous
        ? `MULTIPLE (${multiDateMap.distinctDates.join(", ")})`
        : officialClaim.effectiveDate,
      status: multiDateAmbiguous || claimedDate === null || officialClaim.effectiveDate === null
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

  // Evidence Identity Gate A: never emit REFUTED when notice is a different market product (e.g. spot vs perp vs margin)
  if (hasCrossProductMismatch) {
    return {
      verdict: "UNVERIFIED",
      verdictReason: `Fail-closed (wrong source document): retrieved ${officialMarketClass} notice does not match ${claimMarketClass} claim.`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // v3.15: Perpetual settlement currency isolation (never let a USDT perp notice refute a USDC/PERP contract)
  if (claimMarketClass === "PERP_FUTURES" && officialMarketClass === "PERP_FUTURES") {
    const claimSettlement = detectPerpSettlementCurrency(
      `${rawClaim.quote} ${rawClaim.pair ?? ""}`,
      claimedPairs
    );
    const officialSettlement = detectPerpSettlementCurrency(
      `${source.title} ${source.bodyText}`,
      Array.from(officialPairs)
    );
    if (
      claimSettlement !== "UNKNOWN" &&
      officialSettlement !== "UNKNOWN" &&
      claimSettlement !== officialSettlement
    ) {
      return {
        verdict: "UNVERIFIED",
        verdictReason: `Fail-closed (wrong contract settlement): retrieved ${officialSettlement} perpetual notice does not apply to ${claimSettlement} perpetual claim.`,
        officialClaim,
        fieldDiffs,
        sourceProof,
      };
    }
  }

  // v4.0.3 (P1-A): Loans/Collateral vs Spot/Perp contradiction -> REFUTED (with explicit product MISMATCH diff)
  if (hasLoansCollateralContradiction) {
    fieldDiffs.unshift({
      field: "product",
      claimedValue: claimMarketClass,
      officialValue: officialMarketClass,
      status: "MISMATCH",
    });
    return {
      verdict: "REFUTED",
      verdictReason: `Refuted: claim asserts ${claimMarketClass}, whereas the official announcement covers ${officialMarketClass} (${source.title}).`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }
  if (hasLoansProductMismatch) {
    fieldDiffs.unshift({
      field: "product",
      claimedValue: claimMarketClass,
      officialValue: officialMarketClass,
      status: "MISSING",
    });
    return {
      verdict: "UNVERIFIED",
      verdictReason: `Fail-closed (wrong source document): retrieved ${officialMarketClass} notice (${officialClaim.effectiveDate ?? "undated"}) does not refute a separate ${claimMarketClass} claim (${claimedDate ?? "undated"}).`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // P0-A: Margin notice guard (never VERIFIED or false-REFUTED when only one side confirms Margin)
  if (hasMarginMismatch) {
    return {
      verdict: "UNVERIFIED",
      verdictReason:
        officialMarketClass === "MARGIN"
          ? "Fail-closed (margin market mismatch): official notice applies exclusively to Margin trading, whereas the claim does not specify Margin scope."
          : "Fail-closed (margin market mismatch): claim specifies Margin trading, whereas the retrieved notice does not confirm Margin scope.",
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // P0-2 (v3.9): Non-trading Earn/Staking/Dual-Investment/Alpha product isolation
  if (hasEarnStakingMismatch) {
    return {
      verdict: "UNVERIFIED",
      verdictReason:
        "Fail-closed (product mismatch): official notice covers an Earn/Staking/Dual-Investment/Alpha product rather than spot/margin/futures trading.",
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // P0-3 (v3.10/v3.11): Quote-level scope inflation guard on pair-only official notices & "delist all futures"
  if (
    officialClaim.scope === "SPECIFIC_PAIR" &&
    normalizedClaim.scope === "SPECIFIC_PAIR" &&
    /\b(?:all\s+spot(?:\s+trading)?\s+(?:pairs?|markets?)|every\s+spot\s+(?:pair|market)|all\s+markets?\s+for\s+[A-Z0-9]{2,14}|all\s+trading\s+pairs?\s+for|delist(?:ing)?\s+[A-Z0-9]{2,14}\s+(?:completely|entirely|across\s+all\s+spot)|mọi\s+cặp\s+spot)\b/i.test(
      rawClaim.quote
    )
  ) {
    return {
      verdict: "UNVERIFIED",
      verdictReason:
        "Fail-closed (quote scope inflation): quote claims broad/all-spot removal whereas official notice is limited to specific pair(s).",
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }
  if (
    officialClaim.action === "DELISTING" &&
    officialMarketClass === "PERP_FUTURES" &&
    officialPairs.size > 0 &&
    /\bdelist(?:ing)?\s+all\s+futures(?:\s+contracts?)?\b|\bdelist(?:ing)?\s+all\s+perpetual\s+contracts?\b/i.test(
      rawClaim.quote
    )
  ) {
    return {
      verdict: "REFUTED",
      verdictReason: `Refuted: quote claims all futures contracts are delisted, whereas official notice applies only to specific contract(s) (${officialPairsListStr}).`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // P0-3 (v3.10): Unverified prose quote-currency mention on LISTING notices (e.g. "Turkish lira (TRY)")
  if (officialClaim.action === "LISTING" && officialPairs.size > 0) {
    const officialQuotes = new Set(
      Array.from(officialPairs).map((p) => p.split("/")[1] ?? "").filter(Boolean)
    );
    const proseQuoteRe =
      /(?:against|in)\s+(?:the\s+)?(?:turkish\s+lira(?:\s*\(TRY\))?|euro(?:\s*\(EUR\))?|japanese\s+yen(?:\s*\(JPY\))?|korean\s+won(?:\s*\(KRW\))?|\b(TRY|EUR|JPY|KRW|BRL|FDUSD)\b)/gi;
    for (const m of rawClaim.quote.matchAll(proseQuoteRe)) {
      const whole = m[0].toLowerCase();
      const code =
        m[1]?.toUpperCase() ||
        (whole.includes("turkish")
          ? "TRY"
          : whole.includes("euro")
            ? "EUR"
            : whole.includes("japanese")
              ? "JPY"
              : whole.includes("korean")
                ? "KRW"
                : "");
      if (code && !officialQuotes.has(code)) {
        return {
          verdict: "UNVERIFIED",
          verdictReason: `Fail-closed (unverified quote currency): quote references trading against ${code}, which is absent from official pairs (${officialPairsListStr}).`,
          officialClaim,
          fieldDiffs,
          sourceProof,
        };
      }
    }
  }

  // P0-2 (v3.13): Block negated, debunked, postponed, speculative, or opposite-verb quotes
  const quoteContradictionReason = detectQuoteSemanticContradiction(normalizedClaim, {
    title: source.title,
    bodyText: source.bodyText,
  });
  if (quoteContradictionReason) {
    return {
      verdict: "UNVERIFIED",
      verdictReason: quoteContradictionReason,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // P0-C: Compound clause guard (never VERIFIED when claim combines withdrawal/deposit, multiple market classes, or unverified secondary sentences)
  if (hasCompoundClauseHazard) {
    const sampleUnverified = compoundHazards.unverifiedExtraSentences[0]?.slice(0, 90);
    return {
      verdict: "UNVERIFIED",
      verdictReason: compoundHazards.assertsWithdrawalClosure
        ? "Fail-closed (compound clause): claim asserts withdrawal/deposit status or duration alongside trading removal; withdrawal/deposit schedules require separate verification."
        : compoundHazards.assertsUnverifiedExtraClause
          ? `Fail-closed (unverified extra sentence): quote contains unverified claim(s) outside the 6 structured fields${sampleUnverified ? ` ("${sampleUnverified}")` : ""}.`
          : "Fail-closed (compound clause): claim spans multiple market classes (e.g. spot and perpetual/margin); each market requires independent verification.",
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // Evidence Identity Gate C: never emit REFUTED against a historical notice >365 days from claimed date
  if (isHistoricalDateMismatch(claimedDate, officialClaim.effectiveDate)) {
    return {
      verdict: "UNVERIFIED",
      verdictReason: `Fail-closed (wrong source document): retrieved notice date ${officialClaim.effectiveDate} is >365 days from claimed date ${claimedDate}.`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // P0-1: Multi-date notice fail-closed when claimed pair(s) specify a date that cannot resolve to a single effective date.
  // v4.0: When the claim omits effectiveDate (null) and all claimed fields match the multi-date notice, verify cleanly and list all official dates.
  if (multiDateAmbiguous) {
    if (
      claimedDate === null &&
      exchangeMatches &&
      effectiveAssetMatches &&
      !isQuoteCurrencyMisclaimed &&
      !isAssetPairBaseMismatch &&
      !isMissingRequiredPair &&
      missingFromOfficial.length === 0 &&
      quoteMissingFromOfficial.length === 0 &&
      actionCheck.match &&
      scopeCheck.ok &&
      scheduleStatus.status === "ACTIVE" &&
      !hasCrossProductMismatch &&
      !hasLoansCollateralContradiction &&
      !hasMarginMismatch &&
      !hasEarnStakingMismatch &&
      !hasCompoundClauseHazard &&
      !hasAsymmetricPerpMismatch &&
      decisiveClause.length > 0
    ) {
      return {
        verdict: "VERIFIED",
        verdictReason: `Verified against allowlisted primary announcement (multi-date schedule: ${multiDateMap.distinctDates.join(", ")}). Exchange, asset, action, and scope match; no single effective date was claimed.`,
        officialClaim,
        fieldDiffs,
        sourceProof,
      };
    }
    return {
      verdict: "UNVERIFIED",
      verdictReason: `Fail-closed (multi-date notice): official announcement specifies multiple effective dates (${multiDateMap.distinctDates.join(", ")}); cannot verify a single date across claimed pair(s).`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // Quote currency misclaimed as removed base asset -> REFUTED only when notice actually covers the base asset
  if (isQuoteCurrencyMisclaimed) {
    const baseCoveredInNotice =
      Boolean(effectiveQuoteMisclaimedBase) &&
      textMatchesAssetToken(
        `${source.title} ${source.bodyText}`,
        effectiveQuoteMisclaimedBase!
      );
    if (!baseCoveredInNotice) {
      return {
        verdict: "UNVERIFIED",
        verdictReason: `Fail-closed (wrong source document): retrieved notice does not cover base asset ${effectiveQuoteMisclaimedBase ?? "UNKNOWN"}.`,
        officialClaim,
        fieldDiffs,
        sourceProof,
      };
    }
    return {
      verdict: "REFUTED",
      verdictReason: `Refuted: ${effectiveQuoteMisclaimedToken} is only the quote currency of ${effectiveQuoteMisclaimedPair}, not a removed base asset (official notice applies to ${effectiveQuoteMisclaimedBase}).`,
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
  if (!effectiveAssetMatches) {
    const nearbyOfficialAsset =
      claimedAsset.length >= 3
        ? Array.from(new Set([officialClaim.asset, ...officialBaseAssets])).find(
            (cand) => cand.length >= 3 && cand !== claimedAsset && levenshteinDistance(claimedAsset, cand) === 1
          )
        : undefined;
    return {
      verdict: "UNVERIFIED",
      verdictReason: nearbyOfficialAsset
        ? `Fail-closed (OCR ambiguity, re-check ticker): claimed asset ${claimedAsset} differs by 1 character from official asset ${nearbyOfficialAsset}.`
        : `Fail-closed: target asset ${claimedAsset} could not be confirmed in the retrieved primary notice.`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // P0 (v3.12): Postponed / cancelled event without confirmed replacement date must NEVER verify original date
  if (scheduleStatus.status === "POSTPONED_NO_DATE") {
    return {
      verdict: "UNVERIFIED",
      verdictReason:
        "Fail-closed (postponed, no confirmed replacement date): official announcement states this event has been postponed with no confirmed replacement date.",
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // P0 (v3.15): Two-date schedule-change structural safety net
  if (scheduleStatus.status === "SCHEDULE_AMBIGUOUS") {
    return {
      verdict: "UNVERIFIED",
      verdictReason: `Fail-closed (ambiguous schedule update): official announcement contains an update/schedule-change notice with multiple conflicting dates (${scheduleStatus.dates.join(", ")}) and no uniquely resolved effective date.`,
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

  // 1-char OCR ambiguity guard: never emit VERIFIED or false REFUTED when the sole mismatch is a 1-char ticker edit
  const allMissingPairs = Array.from(new Set([...missingFromOfficial, ...quoteMissingFromOfficial]));
  if (
    (!scopeCheck.contradictory || missingFromOfficial.length > 0) &&
    allMissingPairs.length > 0 &&
    !actionCheck.contradictory &&
    !dateContradiction
  ) {
    const ambiguousPairs = findSingleCharAmbiguousOfficialPairs(allMissingPairs, officialPairs);
    if (ambiguousPairs.length === allMissingPairs.length) {
      return {
        verdict: "UNVERIFIED",
        verdictReason: `Fail-closed (OCR ambiguity, re-check ticker): claimed pair(s) ${ambiguousPairs.map((a) => a.claimed).join(", ")} differ by 1 character from official pair(s) (${ambiguousPairs.map((a) => a.candidate).join(", ")}); never relaxed to VERIFIED.`,
        officialClaim,
        fieldDiffs,
        sourceProof,
      };
    }
  }

  // Fail-closed out-of-scope guard: never emit REFUTED when either side has UNKNOWN action
  if (normalizedClaim.action === "UNKNOWN" || officialClaim.action === "UNKNOWN") {
    return {
      verdict: "UNVERIFIED",
      verdictReason:
        normalizedClaim.action === "UNKNOWN"
          ? "Fail-closed (out-of-scope notice type): claim does not specify a supported listing, delisting, pair-removal, trading-halt, or regulatory action."
          : `Fail-closed: retrieved notice does not establish an official ${normalizedClaim.action} event matching the claim.`,
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // P1-2 (v3.9): Cross-event opposite-action guard (e.g. listing KORU/USDC does not refute delisting KORU/USDT on a different date)
  const isOppositeActionDirection =
    (normalizedClaim.action === "LISTING" &&
      (officialClaim.action === "DELISTING" ||
        officialClaim.action === "PAIR_REMOVAL" ||
        officialClaim.action === "TRADING_HALT")) ||
    ((normalizedClaim.action === "DELISTING" ||
      normalizedClaim.action === "PAIR_REMOVAL" ||
      normalizedClaim.action === "TRADING_HALT") &&
      officialClaim.action === "LISTING");
  if (isOppositeActionDirection && (dateContradiction || missingFromOfficial.length > 0)) {
    return {
      verdict: "UNVERIFIED",
      verdictReason: `Fail-closed (distinct event): retrieved ${officialClaim.action} notice (${officialClaim.effectiveDate ?? "undated"}) does not refute a separate ${normalizedClaim.action} claim (${claimedDate ?? "undated"}).`,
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

  // P0-2: Asymmetric Perpetual/Futures guard (never VERIFIED when only one side confirms perpetual/futures)
  if (hasAsymmetricPerpMismatch) {
    return {
      verdict: "UNVERIFIED",
      verdictReason:
        officialMarketClass === "PERP_FUTURES"
          ? "Fail-closed (market class unspecified): official notice applies exclusively to Perpetual/Futures contracts, whereas the claim does not specify perpetual/futures scope."
          : "Fail-closed (market class unconfirmed): claim specifies Perpetual/Futures, whereas the retrieved notice does not confirm perpetual/futures scope.",
      officialClaim,
      fieldDiffs,
      sourceProof,
    };
  }

  // Require all decisive positive criteria before granting VERIFIED
  if (
    exchangeMatches &&
    effectiveAssetMatches &&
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
    // P0-2 (v3.13): Pre-VERIFIED quote-field self-consistency guard (exchange & date)
    const normalizedSrcForSelfCheck = normalizeForSourceMatch(
      `${source.title} ${source.bodyText}`
    );
    const ungroundedQuoteText = splitQuoteSentences(rawClaim.quote ?? "")
      .filter((s) => !isSentenceGroundedInSource(s, normalizedSrcForSelfCheck))
      .join(" ");
    if (ungroundedQuoteText) {
      const upperQuote = ungroundedQuoteText.toUpperCase();
      const mentionedExchanges = MAJOR_EXCHANGE_TOKENS.filter((ex) =>
        new RegExp(`\\b${ex}\\b`).test(upperQuote)
      );
      if (
        mentionedExchanges.length > 0 &&
        !mentionedExchanges.includes(claimedExchange as (typeof MAJOR_EXCHANGE_TOKENS)[number])
      ) {
        return {
          verdict: "UNVERIFIED",
          verdictReason:
            "Fail-closed (quote exchange mismatch): quote names a different exchange than the structured claim.",
          officialClaim,
          fieldDiffs,
          sourceProof,
        };
      }
      const explicitQuoteDates = extractExplicitDatesFromQuote(
        ungroundedQuoteText,
        claimedDate?.slice(0, 4)
      );
      if (
        claimedDate !== null &&
        explicitQuoteDates.length > 0 &&
        !explicitQuoteDates.includes(claimedDate)
      ) {
        return {
          verdict: "UNVERIFIED",
          verdictReason:
            "Fail-closed (quote date mismatch): quote cites a different date than the structured effectiveDate.",
          officialClaim,
          fieldDiffs,
          sourceProof,
        };
      }
    }

    const extraText = compoundHazards.nonBlockingExtraText;
    return {
      verdict: "VERIFIED",
      verdictReason:
        extraText.length > 0
          ? `Verified 6 structured fields against allowlisted primary announcement. Unverified extra text outside source: "${extraText[0].slice(0, 80)}".`
          : "Verified against allowlisted primary announcement: exchange, asset, action, scope/pair, and effective date all match.",
      officialClaim,
      fieldDiffs,
      sourceProof,
      ...(extraText.length > 0 ? { unverifiedExtraText: extraText } : {}),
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
