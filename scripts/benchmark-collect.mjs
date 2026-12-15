import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { fetchOfficialSource } from "../src/lib/allowlist";
import { inspectMediaBuffer } from "../src/lib/media-forensics";
// Plain JS ESM compatible with tsx

const CUTOFF_ISO = "2026-12-14T00:00:00.000Z";
const CUTOFF_MS = Date.parse(CUTOFF_ISO);

const BENCHMARK_DIR = path.join(process.cwd(), "fixtures", "benchmark");
const SOURCES_DIR = path.join(BENCHMARK_DIR, "sources");
const SCREENSHOTS_DIR = path.join(BENCHMARK_DIR, "screenshots");

const EDGE_PATHS = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
];

function findBrowserExecutable() {
  for (const p of EDGE_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

const MONTHS = {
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

function parseMonthDayYear(text) {
  const m = text.match(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(\d{4})\b/i
  );
  if (!m) return null;
  const mon = MONTHS[m[1].toLowerCase()];
  if (!mon) return null;
  return `${m[3]}-${mon}-${m[2].padStart(2, "0")}`;
}

function parseIsoOrSlashDate(text) {
  const iso = text.match(/\b(20\d{2})[-/](\d{2})[-/](\d{2})\b/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  return parseMonthDayYear(text);
}

function stripLeadingPublishedDate(text) {
  return text
    .replace(/\b(?:published|posted|updated|last updated)\s*(?:on|at|:)?\s*\d{4}-\d{2}-\d{2}\b/gi, " ")
    .replace(
      /\b(?:published|posted|updated|last updated)\s*(?:on|at|:)?\s*(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4}\b/gi,
      " "
    )
    .replace(/\b(?:[A-Z][A-Za-z0-9&.-]{1,24}\s+){0,2}team\s*,?\s*\d{4}-\d{2}-\d{2}\b/gi, " ");
}

function extractEffectiveDateForDataset(title, bodyText, publishedUtc) {
  const cleanBody = stripLeadingPublishedDate(bodyText);
  const actionMatch = cleanBody.match(
    /\b(?:cease trading|remove|delist|will list|launch|opens?\s+trading|suspend trading|halt trading|effective|starting|from|execution time|at\s+\d{1,2}:\d{2})[^.\n]{0,180}?\b(\d{4}[-/]\d{2}[-/]\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4})/i
  );
  if (actionMatch?.[1]) {
    const d = parseIsoOrSlashDate(actionMatch[1]);
    if (d) return d;
  }
  const titleDate = parseIsoOrSlashDate(title);
  if (titleDate) return titleDate;
  const anyBodyDate = parseIsoOrSlashDate(cleanBody);
  if (anyBodyDate) return anyBodyDate;
  return publishedUtc.slice(0, 10);
}

function cleanArticleTextFromHtml(html) {
  const art =
    html.match(/<article[^>]*>([\s\S]*?)<\/article>/i)?.[1] ??
    html.match(/<main[^>]*>([\s\S]*?)<\/main>/i)?.[1] ??
    html;
  return art
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function extractPairs(text) {
  const normalized = text.replace(/\b([A-Z0-9]{2,10})\s+\/\s*([A-Z0-9]{2,10})\b/g, "$1/$2");
  const raw = normalized.match(/\b[A-Z0-9]{2,10}\/[A-Z0-9]{2,10}\b/g) ?? [];
  const out = [];
  for (const p of raw) {
    const up = p.toUpperCase();
    const [b, q] = up.split("/");
    if (!b || !q) continue;
    if (up === "N/A" || up === "24/7" || up === "HTTP/2" || up === "ON/OFF") continue;
    if (!/[A-Z]{2,}/.test(b) || !/[A-Z]{2,}/.test(q)) continue;
    if (!out.includes(up)) out.push(up);
  }
  return out;
}

function extractPerpOrSpotAsset(title, body, pairs) {
  if (pairs.length > 0) return pairs[0].split("/")[0];
  const combined = `${title} ${body}`;
  const perpMatch = combined.match(/\b([A-Z0-9]{2,14}?)(?:USDT|USDC|USD|PERP)\b/);
  if (perpMatch?.[1] && !["USDT", "USDC", "USD", "PERP", "TRADING"].includes(perpMatch[1])) {
    return perpMatch[1];
  }
  const parenMatch = title.match(/\(([A-Z0-9]{2,10})\)/);
  if (parenMatch?.[1]) return parenMatch[1];
  const delistListMatch = title.match(/\b(?:will\s+delist|will\s+list|to\s+delist|to\s+list|delist|list|remove|launch(?:es)?)\s+(?:perpetual\s+futures?\s+for\s+)?([A-Z0-9]{2,10})\b/i);
  if (delistListMatch?.[1]) {
    const tok = delistListMatch[1].toUpperCase();
    if (!["SPOT", "THE", "NEW", "FOR", "ALL", "PERPETUAL", "TRADING", "FUTURES", "CONTRACT"].includes(tok)) {
      return tok;
    }
  }
  if (/\bSEC\b/i.test(title) || /\bCFTC\b/i.test(title)) return "CRYPTO";
  return "CRYPTO";
}

function splitCleanSentences(text) {
  const cleaned = text
    .replace(/\bPlease reference this original version[^.]*\./gi, " ")
    .replace(/\bFor More Information:[\s\S]*$/i, " ")
    .replace(/\bNote\s*: There may be discrepancies[\s\S]*$/i, " ")
    .replace(/\bDisclaimer:[\s\S]*$/i, " ")
    .replace(/\bRisk warning:[\s\S]*$/i, " ")
    .replace(/\bThis is a general (?:announcement|update|Binance[^.]*)[^.]*\./gi, " ")
    .replace(/\bPublished on [A-Z][a-z]+\s+\d{1,2},\s+\d{4}\s*\d+\s*min read/gi, " ")
    .replace(/\bPlease check the availability[^.]*\./gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned
    .split(/(?<!\b(?:Jan|Feb|Mar|Apr|Aug|Sep|Sept|Oct|Nov|Dec)\.)(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25 && s.length <= 360);
}

function classifyExchangeEvent(exchange, title, body, publishedUtc) {
  const combined = `${title}. ${body}`;
  const pairs = extractPairs(combined);
  const lower = combined.toLowerCase();

  let action = "LISTING";
  if (/removal of spot trading pairs|will remove and cease trading|remove the following|to delist .* spot trading pairs/i.test(lower)) {
    action = pairs.length > 0 ? "PAIR_REMOVAL" : "DELISTING";
  } else if (/will delist|delisting of|will be delisting|to delist/i.test(lower)) {
    action = "DELISTING";
  } else if (/suspend trading|halt trading/i.test(lower)) {
    action = "TRADING_HALT";
  }

  let scope = "SPECIFIC_PAIR";
  if (/all spot trading pairs|all trading pairs/i.test(lower)) {
    scope = "ALL_SPOT";
  } else if (/perpetual|futures contract|x-perp/i.test(lower) && pairs.length === 0) {
    scope = "ALL_FUTURES";
  } else if (pairs.length > 0) {
    scope = "SPECIFIC_PAIR";
  } else if (action === "DELISTING" || action === "LISTING") {
    scope = "FULL_ASSET";
  }

  const asset = extractPerpOrSpotAsset(title, body, pairs);
  const effectiveDate = extractEffectiveDateForDataset(title, body, publishedUtc);
  const sentences = splitCleanSentences(body);
  const cleanTitle = title.replace(/\s*\|\s*OKX\s*$/i, "");
  const decisive =
    sentences.find(
      (s) =>
        !/copy trading/i.test(s) &&
        /(will list|will be delisting|will delist|announces? the listing|has listed|is pleased to launch|will launch|remove and cease trading|delisting several trading pairs|perpetual contract)/i.test(
          s
        )
    ) ??
    sentences.find((s) => !/copy trading/i.test(s) && s.includes(effectiveDate)) ??
    `${cleanTitle} (Effective: ${effectiveDate}).`;

  return {
    claim: {
      exchange,
      asset,
      pair: pairs[0] ?? null,
      pairs,
      scope,
      action,
      effectiveDate,
      quote: decisive,
    },
    archivedExcerpt: decisive,
  };
}

const exclusions = [];
const seenUrls = new Set();

function hasNonLatinCjkOrHangul(text) {
  return /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/.test(text);
}

function isNonCryptoTradFiOrMaintenance(title) {
  if (hasNonLatinCjkOrHangul(title)) {
    return "Contains non-English CJK/Hangul characters";
  }
  if (/nova-listagem|español|türkçe|português/i.test(title)) {
    return "Non-English localized notice";
  }
  if (/tradfi|equity|bstocks|tokenized stock|stock options|exchange os|user protection|repurchase|migration|rebranding|collateral|margin and loans|margin trading pairs|postponed|stocks on binance|loan|zero maker fee/i.test(title)) {
    return "Non-spot-crypto / equity / collateral / migration / postponement notice excluded (Rule 2)";
  }
  if (/maintenance|upgrade|fee|promotion|rebranding|reschedule|earn|vip loan|convert|coin margined/i.test(title)) {
    if (!/will list|will resume listing|will delist|removal of spot|to delist|delisting of|for spot trading/i.test(title)) {
      return "Maintenance / fee / multi-product / non-qualifying update (Rule 2)";
    }
  }
  return null;
}

async function collectFeedCandidates() {
  const binanceCands = [];
  for (const cat of [48, 161]) {
    for (const pageNo of [1, 2]) {
      const r = await fetch(
        `https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=${cat}&pageNo=${pageNo}&pageSize=20`,
        { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } }
      );
      if (!r.ok) continue;
      const j = await r.json();
      const articles = j?.data?.catalogs?.[0]?.articles ?? [];
      for (const a of articles) {
        if (a.releaseDate > CUTOFF_MS) continue;
        const url = `https://www.binance.com/en/support/announcement/detail/${a.code}`;
        const excl = isNonCryptoTradFiOrMaintenance(a.title);
        if (excl) {
          exclusions.push({
            source: "BINANCE",
            title: a.title,
            url,
            publishedUtc: new Date(a.releaseDate).toISOString(),
            rule: hasNonLatinCjkOrHangul(a.title) ? "RULE_1_NON_ENGLISH" : "RULE_2_NON_QUALIFYING",
            reason: excl,
          });
          continue;
        }
        binanceCands.push({
          feedSource: "BINANCE",
          url,
          title: a.title,
          publishedUtc: new Date(a.releaseDate).toISOString(),
        });
      }
    }
  }

  const okxCands = [];
  for (const annType of ["announcements-new-listings", "announcements-delistings"]) {
    for (const pageNo of [1, 2, 3]) {
      const r = await fetch(`https://www.okx.com/api/v5/support/announcements?annType=${annType}&page=${pageNo}`, {
        headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" },
      });
      if (!r.ok) continue;
      const j = await r.json();
      const details = j?.data?.[0]?.details ?? [];
      if (details.length === 0) break;
      for (const d of details) {
        const ts = Number(d.pTime);
        if (!Number.isFinite(ts) || ts > CUTOFF_MS) continue;
        const excl = isNonCryptoTradFiOrMaintenance(`${d.title} ${d.url}`);
        if (excl) {
          exclusions.push({
            source: "OKX",
            title: d.title,
            url: d.url,
            publishedUtc: new Date(ts).toISOString(),
            rule: /nova-listagem/i.test(d.url) ? "RULE_1_NON_ENGLISH" : "RULE_2_NON_QUALIFYING",
            reason: excl,
          });
          continue;
        }
        okxCands.push({
          feedSource: "OKX",
          url: d.url,
          title: d.title,
          publishedUtc: new Date(ts).toISOString(),
        });
      }
    }
  }

  const bybitCands = [];
  for (const t of ["new_crypto", "delistings"]) {
    for (const pageNo of [1, 2, 3]) {
      const r = await fetch(`https://api.bybit.com/v5/announcements/index?locale=en-US&type=${t}&limit=20&page=${pageNo}`, {
        headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" },
      });
      if (!r.ok) continue;
      const j = await r.json();
      const list = j?.result?.list ?? [];
      if (list.length === 0) break;
      for (const item of list) {
        if (item.publishTime > CUTOFF_MS) continue;
        const canonicalUrl = String(item.url).replace(
          /^https:\/\/announcements\.bybit\.com\/en-US\//i,
          "https://announcements.bybit.com/en/"
        );
        const excl = isNonCryptoTradFiOrMaintenance(item.title);
        if (excl) {
          exclusions.push({
            source: "BYBIT",
            title: item.title,
            url: canonicalUrl,
            publishedUtc: new Date(item.publishTime).toISOString(),
            rule: "RULE_2_NON_QUALIFYING",
            reason: excl,
          });
          continue;
        }
        bybitCands.push({
          feedSource: "BYBIT",
          url: canonicalUrl,
          title: item.title,
          publishedUtc: new Date(item.publishTime).toISOString(),
        });
      }
    }
  }

  // Upbit walk to record Korean notices honestly under Rule 1
  try {
    const upbitRes = await fetch(
      "https://api-manager.upbit.com/api/v1/announcements?os=web&page=1&per_page=10&category=all"
    );
    if (upbitRes.ok) {
      const upJson = await upbitRes.json();
      for (const n of upJson?.data?.notices ?? []) {
        const ts = Date.parse(n.listed_at);
        if (ts <= CUTOFF_MS) {
          exclusions.push({
            source: "UPBIT",
            title: n.title,
            url: `https://upbit.com/service_center/notice?id=${n.id}`,
            publishedUtc: new Date(ts).toISOString(),
            rule: "RULE_1_NON_ENGLISH",
            reason: "Korean-only Upbit notice lacking official English primary URL (Rule 1)",
          });
        }
      }
    }
  } catch {}

  const regCands = [];
  for (let p = 0; p <= 3; p++) {
    const r = await fetch(`https://www.sec.gov/newsroom/press-releases?page=${p}`, {
      headers: { "User-Agent": "RefractProofEngine/1.0 (contact@tatthang.io)" },
    });
    if (!r.ok) continue;
    const html = await r.text();
    const links = [
      ...html.matchAll(
        /href="(\/newsroom\/press-releases\/\d{4}-\d+[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi
      ),
    ];
    for (const m of links) {
      const url = `https://www.sec.gov${m[1]}`;
      const title = m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (!/crypto|bitcoin|ether|digital asset|tokenized|blockchain/i.test(title)) {
        exclusions.push({
          source: "SEC",
          title,
          url,
          publishedUtc: null,
          rule: "RULE_2_NON_QUALIFYING",
          reason: "Non-crypto SEC press release outside Category 3 scope (Rule 2)",
        });
        continue;
      }
      regCands.push({
        feedSource: "SEC",
        url,
        title,
        publishedUtc: "",
      });
    }
  }

  for (let p = 0; p <= 2; p++) {
    const r = await fetch(
      `https://www.cftc.gov/PressRoom/PressReleases${p > 0 ? `?page=${p}` : ""}`,
      { headers: { "User-Agent": "RefractProofEngine/1.0 (contact@tatthang.io)" } }
    );
    if (!r.ok) continue;
    const html = await r.text();
    const links = [
      ...html.matchAll(
        /href="(\/PressRoom\/PressReleases\/\d{4}-\d+[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi
      ),
    ];
    for (const m of links) {
      const url = `https://www.cftc.gov${m[1]}`;
      const title = m[2].replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
      if (!/crypto|bitcoin|ether|digital asset|blockchain/i.test(title)) {
        exclusions.push({
          source: "CFTC",
          title,
          url,
          publishedUtc: null,
          rule: "RULE_2_NON_QUALIFYING",
          reason: "Non-crypto CFTC press release outside Category 3 scope (Rule 2)",
        });
        continue;
      }
      regCands.push({
        feedSource: "CFTC",
        url,
        title,
        publishedUtc: "",
      });
    }
  }

  binanceCands.sort((a, b) => b.publishedUtc.localeCompare(a.publishedUtc));
  okxCands.sort((a, b) => b.publishedUtc.localeCompare(a.publishedUtc));
  bybitCands.sort((a, b) => b.publishedUtc.localeCompare(a.publishedUtc));

  return { binanceCands, okxCands, bybitCands, regCands };
}

function buildPngTextChunk(keyword, text) {
  const typeBuf = Buffer.from("tEXt", "latin1");
  const dataBuf = Buffer.concat([
    Buffer.from(keyword, "latin1"),
    Buffer.from([0]),
    Buffer.from(text, "latin1"),
  ]);
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(dataBuf.byteLength, 0);

  // CRC32 over type + data
  const crcInput = Buffer.concat([typeBuf, dataBuf]);
  let crc = 0xffffffff;
  for (const byte of crcInput) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
  return Buffer.concat([lenBuf, typeBuf, dataBuf, crcBuf]);
}

function injectPngChunkBeforeIend(pngBuf, chunkType, payload) {
  const iendSig = Buffer.from([0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44]);
  const idx = pngBuf.lastIndexOf(iendSig);
  if (idx < 0) throw new Error("IEND marker not found in PNG");
  const typeBuf = Buffer.from(chunkType, "latin1");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(payload.byteLength, 0);
  const crcInput = Buffer.concat([typeBuf, payload]);
  let crc = 0xffffffff;
  for (const byte of crcInput) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
  const chunk = Buffer.concat([lenBuf, typeBuf, payload, crcBuf]);
  return Buffer.concat([pngBuf.subarray(0, idx), chunk, pngBuf.subarray(idx)]);
}

function buildScreenshotHtml(opts) {
  const esc = (s) =>
    s
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 800px; height: 420px; overflow: hidden;
    background: #0d1017; color: #f3f4f6;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    padding: 28px 34px; display: flex; flex-direction: column; justify-content: space-between;
    border: 1px solid #262b38;
  }
  .top { display: flex; align-items: center; justify-content: space-between; border-bottom: 1px solid #222735; padding-bottom: 14px; }
  .brand { font-weight: 700; font-size: 16px; letter-spacing: 0.06em; color: #facc15; text-transform: uppercase; }
  .meta { font-size: 13px; color: #9ca3af; font-family: ui-monospace, monospace; }
  h1 { font-size: 22px; line-height: 1.3; font-weight: 700; color: #ffffff; margin: 16px 0 12px; }
  .body { font-size: 16px; line-height: 1.55; color: #e5e7eb; background: #141824; border: 1px solid #272d3d; border-radius: 8px; padding: 16px 18px; }
  .foot { display: flex; justify-content: space-between; font-size: 12px; color: #9ca3af; border-top: 1px solid #222735; padding-top: 12px; }
</style>
</head>
<body>
  <div class="top">
    <div class="brand">${esc(opts.exchange)} OFFICIAL ANNOUNCEMENT</div>
    <div class="meta">${esc(opts.publishedLabel)}</div>
  </div>
  <div>
    <h1>${esc(opts.headline)}</h1>
    <div class="body">${esc(opts.bodyParagraph)}</div>
  </div>
  <div class="foot">
    <span>${esc(opts.badgeText ?? "Support & Notice Archive")}</span>
    <span>UTC Standard Time</span>
  </div>
</body>
</html>`;
}

async function renderCardImage(page, html, outPath, format = "png") {
  await page.setContent(html, { waitUntil: "load" });
  if (format === "png" || format === "jpeg") {
    return await page.screenshot({
      path: format === "png" ? outPath : outPath,
      type: format,
      ...(format === "jpeg" ? { quality: 88 } : {}),
    });
  }
  // Export true WebP bytes via Canvas inside browser
  const pngBytes = await page.screenshot({ type: "png" });
  const dataUrl = `data:image/png;base64,${pngBytes.toString("base64")}`;
  const webpDataUrl = await page.evaluate(async (src) => {
    const img = new Image();
    img.src = src;
    await new Promise((r) => (img.onload = r));
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    c.getContext("2d").drawImage(img, 0, 0);
    return c.toDataURL("image/webp", 0.88);
  }, dataUrl);
  const b64 = webpDataUrl.replace(/^data:image\/webp;base64,/, "");
  const buf = Buffer.from(b64, "base64");
  fs.writeFileSync(outPath, buf);
  return buf;
}

async function main() {
  fs.mkdirSync(SOURCES_DIR, { recursive: true });
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  console.log("Collecting candidates backward from", CUTOFF_ISO);
  const { binanceCands, okxCands, bybitCands, regCands } = await collectFeedCandidates();
  console.log({
    binance: binanceCands.length,
    okx: okxCands.length,
    bybit: bybitCands.length,
    regulatorCandidates: regCands.length,
  });

  const collected = [];

  async function tryArchive(cand, cleanHtmlFallback) {
    if (seenUrls.has(cand.url)) {
      exclusions.push({
        source: cand.feedSource,
        title: cand.title,
        url: cand.url,
        publishedUtc: cand.publishedUtc || null,
        rule: "RULE_3_DUPLICATE",
        reason: "Duplicate official URL already collected",
      });
      return null;
    }
    try {
      const fetched = await fetchOfficialSource(cand.url, { timeoutMs: 10_000 });
      let bodyText = fetched.bodyText;
      if (cleanHtmlFallback && (cand.feedSource === "OKX" || cand.feedSource === "SEC" || cand.feedSource === "BYBIT")) {
        const rawRes = await fetch(cand.url, {
          headers: {
            "User-Agent":
              cand.feedSource === "SEC"
                ? "RefractProofEngine/1.0 (contact@tatthang.io)"
                : "Mozilla/5.0",
          },
          signal: AbortSignal.timeout(10_000),
        });
        if (rawRes.ok) {
          const rawHtml = await rawRes.text();
          if (cand.feedSource === "BYBIT") {
            const nextM = rawHtml.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]*?)<\/script>/i);
            if (nextM?.[1]) {
              try {
                const nd = JSON.parse(nextM[1]);
                const ch = nd?.props?.pageProps?.articleDetail?.content_html;
                if (typeof ch === "string" && ch.length > 20) {
                  bodyText = ch.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
                }
              } catch {}
            }
          } else {
            bodyText = cleanArticleTextFromHtml(rawHtml);
          }
        }
      }

      let pubUtc = fetched.publishedUtc ?? cand.publishedUtc;
      if (!pubUtc && (cand.feedSource === "SEC" || cand.feedSource === "CFTC")) {
        const parsedDate = parseMonthDayYear(bodyText);
        if (!parsedDate) {
          exclusions.push({
            source: cand.feedSource,
            title: cand.title,
            url: cand.url,
            publishedUtc: null,
            rule: "RULE_4_INACCESSIBLE",
            reason: "Could not establish publication date from archived regulator release",
          });
          return null;
        }
        pubUtc = `${parsedDate}T12:00:00.000Z`;
      }
      if (!pubUtc || Date.parse(pubUtc) > CUTOFF_MS) {
        return null;
      }

      seenUrls.add(cand.url);
      let claim;
      let archivedExcerpt;

      if (cand.feedSource === "SEC" || cand.feedSource === "CFTC") {
        const cleanTitle = fetched.title.startsWith("Release Number") ? cand.title : fetched.title;
        const effectiveDate = parseMonthDayYear(bodyText) ?? pubUtc.slice(0, 10);
        const sentences = splitCleanSentences(bodyText);
        const decisive =
          sentences.find((s) =>
            /(commission|cftc|sec|division|staff)\b.*(issued|proposed|announced|charged|entered|approved|published|released)/i.test(
              s
            )
          ) ?? cleanTitle;
        claim = {
          exchange: cand.feedSource,
          asset: "CRYPTO",
          pair: null,
          pairs: [],
          scope: "PLATFORM_WIDE",
          action: "REGULATORY_ACTION",
          effectiveDate,
          quote: decisive,
        };
        archivedExcerpt = decisive;
      } else {
        const parsed = classifyExchangeEvent(
          cand.feedSource,
          fetched.title || cand.title,
          bodyText,
          pubUtc
        );
        claim = parsed.claim;
        archivedExcerpt = parsed.archivedExcerpt;
      }

      return {
        cand,
        title: fetched.title.startsWith("Release Number") ? cand.title : fetched.title || cand.title,
        bodyText,
        publishedUtc: pubUtc,
        fetchedVia: fetched.fetchedVia,
        claim,
        archivedExcerpt,
      };
    } catch (err) {
      exclusions.push({
        source: cand.feedSource,
        title: cand.title,
        url: cand.url,
        publishedUtc: cand.publishedUtc || null,
        rule: "RULE_4_INACCESSIBLE",
        reason: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }

  async function takeQuota(cands, quota) {
    let count = 0;
    for (const c of cands) {
      if (count >= quota) break;
      const item = await tryArchive(c, true);
      if (item) {
        collected.push(item);
        count++;
      }
    }
    return count;
  }

  const binCount = await takeQuota(binanceCands, 12);
  const okxCount = await takeQuota(okxCands, 10);
  const bybitCount = await takeQuota(bybitCands, 10);

  // Archive all regulator candidates to sort strictly chronologically before taking newest 8 <= cutoff
  const archivedRegulators = [];
  for (const r of regCands) {
    const item = await tryArchive(r, true);
    if (item) archivedRegulators.push(item);
  }
  archivedRegulators.sort((a, b) => b.publishedUtc.localeCompare(a.publishedUtc));
  const pickedRegs = archivedRegulators.slice(0, 8);
  collected.push(...pickedRegs);

  console.log({
    archivedCounts: { BINANCE: binCount, OKX: okxCount, BYBIT: bybitCount, REGULATOR: pickedRegs.length },
    totalReal: collected.length,
    exclusionsLogged: exclusions.length,
  });

  if (collected.length !== 40) {
    throw new Error(`Expected exactly 40 real events, got ${collected.length}`);
  }

  // Strict chronological ascending sort (§2.3): oldest 15 = tune, newest 25 = test
  collected.sort((a, b) =>
    a.publishedUtc.localeCompare(b.publishedUtc) || a.cand.url.localeCompare(b.cand.url)
  );

  const browser = await chromium.launch({
    ...(findBrowserExecutable() ? { executablePath: findBrowserExecutable() } : {}),
    headless: true,
  });

  try {
    const ctx = await browser.newContext({ viewport: { width: 800, height: 420 } });
    const page = await ctx.newPage();

    const manifestEvents = [];

    for (let i = 0; i < collected.length; i++) {
      const item = collected[i];
      const split = i < 15 ? "tune" : "test";
      const eventId = `ev_${String(i + 1).padStart(2, "0")}_${item.cand.feedSource.toLowerCase()}`;
      const shotRel = `fixtures/benchmark/screenshots/${eventId}.png`;
      const shotAbs = path.join(process.cwd(), shotRel);

      const html = buildScreenshotHtml({
        exchange: item.cand.feedSource,
        headline: item.title,
        publishedLabel: `Date: ${item.claim.effectiveDate ?? item.publishedUtc.slice(0, 10)}`,
        bodyParagraph: item.archivedExcerpt,
        badgeText: item.cand.url,
      });
      const pngBuf = await renderCardImage(page, html, shotAbs, "png");
      const sha256 = createHash("sha256").update(pngBuf).digest("hex");

      fs.writeFileSync(
        path.join(SOURCES_DIR, `${eventId}.json`),
        JSON.stringify(
          {
            event_id: eventId,
            official_url: item.cand.url,
            domain: new URL(item.cand.url).hostname,
            published_utc: item.publishedUtc,
            fetched_via: item.fetchedVia,
            title: item.title,
            archived_excerpt: item.archivedExcerpt,
            body_text: item.bodyText,
          },
          null,
          2
        )
      );

      manifestEvents.push({
        event_id: eventId,
        split,
        source_group: item.cand.feedSource,
        official_url: item.cand.url,
        published_utc: item.publishedUtc,
        archived_excerpt: item.archivedExcerpt,
        canonical_fields: item.claim,
        ground_truth_verdict: "VERIFIED",
        screenshot_path: shotRel,
        screenshot_sha256: sha256,
      });
    }

    // Build 20 Separate Counterfactual Controls (§4) using real test-period base announcements where source exists
    const testSubset = manifestEvents.filter((e) => e.split === "test");
    const pickByGroup = (grp, idx = 0) =>
      testSubset.filter((e) => e.source_group === grp)[idx] ??
      manifestEvents.find((e) => e.source_group === grp);

    const b1 = pickByGroup("BINANCE", 0);
    const b2 = pickByGroup("BINANCE", 1);
    const o1 =
      testSubset.find((e) => e.source_group === "OKX" && Boolean(e.canonical_fields.pair)) ??
      pickByGroup("OKX", 0);
    const o2 =
      testSubset.filter((e) => e.source_group === "OKX" && e.event_id !== o1.event_id)[0] ??
      pickByGroup("OKX", 1);
    const y1 = pickByGroup("BYBIT", 0);
    const y2 = pickByGroup("BYBIT", 1);
    const s1 = pickByGroup("SEC", 0) ?? pickByGroup("CFTC", 0);
    const c1 = pickByGroup("CFTC", 0) ?? pickByGroup("SEC", 1);

    const shiftDate = (d, days) => {
      const base = new Date(`${d ?? "2026-12-08"}T00:00:00Z`);
      base.setUTCDate(base.getUTCDate() + days);
      return base.toISOString().slice(0, 10);
    };

    const subtleRefutedSpecs = [
      {
        id: "ctrl_refuted_01_binance_all_spot",
        base: b1,
        note: "Broadened scope to ALL_SPOT + DELISTING",
        headline: `${b1.canonical_fields.exchange} Will Delist ${b1.canonical_fields.asset} From All Spot Trading Pairs`,
        excerpt: `${b1.canonical_fields.exchange} will delist ${b1.canonical_fields.asset} from all spot trading pairs on ${b1.canonical_fields.effectiveDate}.`,
        claim: {
          ...b1.canonical_fields,
          scope: "ALL_SPOT",
          action: "DELISTING",
          pair: null,
          pairs: [],
        },
      },
      {
        id: "ctrl_refuted_02_binance_date_shift",
        base: b2,
        note: "Shifted effectiveDate by +5 days",
        headline: b2.canonical_fields.quote.slice(0, 90),
        excerpt: b2.archived_excerpt.replace(
          b2.canonical_fields.effectiveDate ?? "",
          shiftDate(b2.canonical_fields.effectiveDate, 5)
        ) + ` Effective date: ${shiftDate(b2.canonical_fields.effectiveDate, 5)}.`,
        claim: {
          ...b2.canonical_fields,
          effectiveDate: shiftDate(b2.canonical_fields.effectiveDate, 5),
        },
      },
      {
        id: "ctrl_refuted_03_okx_forged_pair",
        base: o1,
        note: "Injected forged ETH/USDT pair into official OKX list",
        headline: `OKX ${o1.canonical_fields.action === "LISTING" ? "to list" : "to delist"} ${o1.canonical_fields.asset} and ETH/USDT`,
        excerpt: `OKX official update: ${o1.canonical_fields.pair ?? `${o1.canonical_fields.asset}/USDT`} and ETH/USDT effective ${o1.canonical_fields.effectiveDate}.`,
        claim: {
          ...o1.canonical_fields,
          pair: o1.canonical_fields.pair ?? `${o1.canonical_fields.asset}/USDT`,
          pairs: [o1.canonical_fields.pair ?? `${o1.canonical_fields.asset}/USDT`, "ETH/USDT"],
          scope: "SPECIFIC_PAIR",
        },
      },
      {
        id: "ctrl_refuted_04_okx_flipped_action",
        base: o2,
        note: "Flipped official action between LISTING and DELISTING",
        headline:
          o2.canonical_fields.action === "LISTING"
            ? `OKX Will Delist ${o2.canonical_fields.asset}`
            : `OKX Announces New Spot Listing for ${o2.canonical_fields.asset}`,
        excerpt:
          o2.canonical_fields.action === "LISTING"
            ? `OKX will delist ${o2.canonical_fields.asset} on ${o2.canonical_fields.effectiveDate}.`
            : `OKX will list ${o2.canonical_fields.asset} for spot trading on ${o2.canonical_fields.effectiveDate}.`,
        claim: {
          ...o2.canonical_fields,
          action: (o2.canonical_fields.action === "LISTING" ? "DELISTING" : "LISTING"),
        },
      },
      {
        id: "ctrl_refuted_05_bybit_flipped_action",
        base: y1,
        note: "Flipped Bybit action LISTING <-> DELISTING",
        headline:
          y1.canonical_fields.action === "LISTING"
            ? `Bybit Will Delist ${y1.canonical_fields.asset}`
            : `Bybit to List ${y1.canonical_fields.asset} on Spot`,
        excerpt:
          y1.canonical_fields.action === "LISTING"
            ? `Bybit will delist ${y1.canonical_fields.asset} trading on ${y1.canonical_fields.effectiveDate}.`
            : `Bybit will list ${y1.canonical_fields.asset} spot trading on ${y1.canonical_fields.effectiveDate}.`,
        claim: {
          ...y1.canonical_fields,
          action: (y1.canonical_fields.action === "LISTING" ? "DELISTING" : "LISTING"),
        },
      },
      {
        id: "ctrl_refuted_06_bybit_date_shift",
        base: y2,
        note: "Shifted Bybit effectiveDate by +3 days",
        headline: `Bybit Notice: ${y2.canonical_fields.asset} Update (${shiftDate(y2.canonical_fields.effectiveDate, 3)})`,
        excerpt: `${y2.archived_excerpt} New scheduled date: ${shiftDate(y2.canonical_fields.effectiveDate, 3)}.`,
        claim: {
          ...y2.canonical_fields,
          effectiveDate: shiftDate(y2.canonical_fields.effectiveDate, 3),
        },
      },
      {
        id: "ctrl_refuted_07_quote_currency_bait",
        base: o1.canonical_fields.pair ? o1 : b1,
        note: "Misclaimed USDT quote currency as removed base asset",
        headline: `Notice of Removal Affecting USDT From ${o1.canonical_fields.pair ? "OKX" : "Binance"}`,
        excerpt: `Exchange will remove USDT trading pair (${(o1.canonical_fields.pair ? o1 : b1).canonical_fields.pair}) on ${(o1.canonical_fields.pair ? o1 : b1).canonical_fields.effectiveDate}.`,
        claim: {
          ...(o1.canonical_fields.pair ? o1 : b1).canonical_fields,
          asset: ((o1.canonical_fields.pair ? o1 : b1).canonical_fields.pair ?? "CHR/USDT").split("/")[1] ?? "USDT",
          action: "DELISTING",
        },
      },
      {
        id: "ctrl_refuted_08_regulator_date_tamper",
        base: s1,
        note: "Tampered regulator notice effectiveDate (+7 days)",
        headline: `${s1.canonical_fields.exchange} Official Notice (${shiftDate(s1.canonical_fields.effectiveDate, 7)})`,
        excerpt: `${s1.archived_excerpt} Issued on ${shiftDate(s1.canonical_fields.effectiveDate, 7)}.`,
        claim: {
          ...s1.canonical_fields,
          effectiveDate: shiftDate(s1.canonical_fields.effectiveDate, 7),
        },
      },
    ];

    for (const spec of subtleRefutedSpecs) {
      const shotRel = `fixtures/benchmark/screenshots/${spec.id}.png`;
      const shotAbs = path.join(process.cwd(), shotRel);
      const pngBuf = await renderCardImage(
        page,
        buildScreenshotHtml({
          exchange: spec.base.canonical_fields.exchange,
          headline: spec.headline,
          publishedLabel: `Date: ${spec.claim.effectiveDate ?? spec.base.published_utc.slice(0, 10)}`,
          bodyParagraph: spec.excerpt,
          badgeText: "Tampered / Subtle-Edit Counterfactual",
        }),
        shotAbs,
        "png"
      );
      manifestEvents.push({
        event_id: spec.id,
        split: "control",
        control_kind: "SUBTLE_EDIT_REFUTED",
        source_group: spec.base.source_group,
        official_url: spec.base.official_url,
        published_utc: spec.base.published_utc,
        archived_excerpt: spec.excerpt,
        canonical_fields: { ...spec.claim, quote: spec.excerpt },
        ground_truth_verdict: "REFUTED",
        screenshot_path: shotRel,
        screenshot_sha256: createHash("sha256").update(pngBuf).digest("hex"),
        mutation_note: spec.note,
      });
    }

    // 6 Missing-Source / Fabricated Rumor UNVERIFIED controls
    const missingSpecs = [
      {
        id: "ctrl_unverified_01_coinbase_halt",
        exchange: "COINBASE",
        asset: "QVORTX",
        pair: "QVORTX/USD",
        scope: "FULL_ASSET",
        action: "TRADING_HALT",
        date: "2026-12-10",
        headline: "Coinbase Halts QVORTX Deposits and Withdrawals",
        body: "Coinbase will halt all QVORTX spot trading and withdrawals effective 2026-12-10.",
      },
      {
        id: "ctrl_unverified_02_binance_fictional_list",
        exchange: "BINANCE",
        asset: "ZENTHOR",
        pair: "ZENTHOR/USDT",
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        date: "2026-12-11",
        headline: "Binance Will List ZENTHOR (ZENTHOR/USDT) in Seed Tag",
        body: "Binance will open trading for ZENTHOR/USDT spot trading pair at 2026-12-11 10:00 (UTC).",
      },
      {
        id: "ctrl_unverified_03_okx_fictional_delist",
        exchange: "OKX",
        asset: "Nimbex",
        pair: "NIMBEX/USDT",
        scope: "SPECIFIC_PAIR",
        action: "PAIR_REMOVAL",
        date: "2026-12-09",
        headline: "OKX to delist NIMBEX/USDT spot trading pair",
        body: "OKX will delist NIMBEX/USDT at 08:00 UTC on 2026-12-09.",
      },
      {
        id: "ctrl_unverified_04_bybit_fictional_list",
        exchange: "BYBIT",
        asset: "KRYPTIX",
        pair: "KRYPTIX/USDT",
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        date: "2026-12-07",
        headline: "Bybit to List KRYPTIX/USDT on Spot Platform",
        body: "Bybit will list KRYPTIX/USDT on Bybit Spot on 2026-12-07.",
      },
      {
        id: "ctrl_unverified_05_sec_fictional_order",
        exchange: "SEC",
        asset: "SOLVANA",
        pair: null,
        scope: "PLATFORM_WIDE",
        action: "REGULATORY_ACTION",
        date: "2026-12-08",
        headline: "SEC Enters Emergency Freeze Order Against Solvana Protocol",
        body: "The SEC announced on 2026-12-08 an emergency asset freeze against Solvana Protocol Foundation.",
      },
      {
        id: "ctrl_unverified_06_upbit_fictional_halt",
        exchange: "UPBIT",
        asset: "VERIDEX",
        pair: "VERIDEX/KRW",
        scope: "FULL_ASSET",
        action: "TRADING_HALT",
        date: "2026-12-12",
        headline: "Upbit Suspends VERIDEX Trading Caution Notice",
        body: "Upbit will suspend VERIDEX/KRW trading effective 2026-12-12 06:00 UTC.",
      },
    ];

    for (const ms of missingSpecs) {
      const shotRel = `fixtures/benchmark/screenshots/${ms.id}.png`;
      const shotAbs = path.join(process.cwd(), shotRel);
      const pngBuf = await renderCardImage(
        page,
        buildScreenshotHtml({
          exchange: ms.exchange,
          headline: ms.headline,
          publishedLabel: `Date: ${ms.date}`,
          bodyParagraph: ms.body,
          badgeText: "Unverified Screenshot Claim",
        }),
        shotAbs,
        "png"
      );
      manifestEvents.push({
        event_id: ms.id,
        split: "control",
        control_kind: "MISSING_SOURCE_UNVERIFIED",
        source_group: ms.exchange,
        official_url: null,
        published_utc: `${ms.date}T00:00:00.000Z`,
        archived_excerpt: ms.body,
        canonical_fields: {
          exchange: ms.exchange,
          asset: ms.asset.toUpperCase(),
          pair: ms.pair,
          pairs: ms.pair ? [ms.pair] : [],
          scope: ms.scope,
          action: ms.action,
          effectiveDate: ms.date,
          quote: ms.body,
        },
        ground_truth_verdict: "UNVERIFIED",
        screenshot_path: shotRel,
        screenshot_sha256: createHash("sha256").update(pngBuf).digest("hex"),
        mutation_note: "No allowlisted primary announcement exists",
      });
    }

    // 6 Media-Forensics / Re-Encoded controls (3 stripped -> UNKNOWN, 3 tagged -> SIGNAL_DETECTED)
    const mediaBases = [b1, o1, y1, b2, c1, o2];
    const mediaSpecs = [
      { id: "ctrl_media_01_stripped_png", format: "png", kind: "MEDIA_STRIPPED", tag: "none" },
      { id: "ctrl_media_02_stripped_jpeg", format: "jpeg", kind: "MEDIA_STRIPPED", tag: "none" },
      { id: "ctrl_media_03_stripped_webp", format: "webp", kind: "MEDIA_STRIPPED", tag: "none" },
      { id: "ctrl_media_04_photoshop_png", format: "png", kind: "MEDIA_TAGGED", tag: "photoshop" },
      { id: "ctrl_media_05_gimp_exif_png", format: "png", kind: "MEDIA_TAGGED", tag: "gimp_exif" },
      { id: "ctrl_media_06_c2pa_canva_png", format: "png", kind: "MEDIA_TAGGED", tag: "c2pa_canva" },
    ];

    for (let idx = 0; idx < mediaSpecs.length; idx++) {
      const m = mediaSpecs[idx];
      const base = mediaBases[idx];
      const ext = m.format === "jpeg" ? "jpg" : m.format;
      const shotRel = `fixtures/benchmark/screenshots/${m.id}.${ext}`;
      const shotAbs = path.join(process.cwd(), shotRel);

      let buf = await renderCardImage(
        page,
        buildScreenshotHtml({
          exchange: base.source_group,
          headline: `${base.canonical_fields.exchange} ${base.canonical_fields.asset} Announcement`,
          publishedLabel: `Date: ${base.canonical_fields.effectiveDate ?? base.published_utc.slice(0, 10)}`,
          bodyParagraph: base.archived_excerpt,
          badgeText: m.kind === "MEDIA_STRIPPED" ? "Social Re-Encoded Image" : "Editor-Tagged Container",
        }),
        shotAbs,
        m.format
      );

      if (m.tag === "photoshop") {
        const textChunk = buildPngTextChunk("Software", "Adobe Photoshop 26.0").subarray(8, -4);
        buf = injectPngChunkBeforeIend(buf, "tEXt", textChunk);
        fs.writeFileSync(shotAbs, buf);
      } else if (m.tag === "gimp_exif") {
        buf = injectPngChunkBeforeIend(buf, "eXIf", Buffer.from("Exif\0\0GIMP 2.10", "latin1"));
        fs.writeFileSync(shotAbs, buf);
      } else if (m.tag === "c2pa_canva") {
        const textChunk = buildPngTextChunk("Comment", "Canva export").subarray(8, -4);
        buf = injectPngChunkBeforeIend(buf, "tEXt", textChunk);
        buf = injectPngChunkBeforeIend(buf, "c2pa", Buffer.from("jumbf-c2pa-manifest", "latin1"));
        fs.writeFileSync(shotAbs, buf);
      }

      const checkedMedia = inspectMediaBuffer(new Uint8Array(buf));
      const expectedMedia = m.kind === "MEDIA_STRIPPED" ? "UNKNOWN" : "SIGNAL_DETECTED";
      if (checkedMedia.status !== expectedMedia) {
        throw new Error(`${m.id}: inspectMediaBuffer returned ${checkedMedia.status}, expected ${expectedMedia}`);
      }

      manifestEvents.push({
        event_id: m.id,
        split: "control",
        control_kind: m.kind,
        source_group: base.source_group,
        official_url: base.official_url,
        published_utc: base.published_utc,
        archived_excerpt: base.archived_excerpt,
        canonical_fields: base.canonical_fields,
        ground_truth_verdict: "VERIFIED",
        expected_media_status: expectedMedia,
        screenshot_path: shotRel,
        screenshot_sha256: createHash("sha256").update(buf).digest("hex"),
        mutation_note: `Media format=${m.format}, container=${m.tag}, primary verdict stays VERIFIED`,
      });
    }

    const tuneEvents = manifestEvents.filter((e) => e.split === "tune");
    const testEvents = manifestEvents.filter((e) => e.split === "test");
    const controlEvents = manifestEvents.filter((e) => e.split === "control");

    fs.writeFileSync(
      path.join(BENCHMARK_DIR, "exclusion-log.json"),
      JSON.stringify(
        {
          preregistrationAnchorUtc: CUTOFF_ISO,
          totalExclusions: exclusions.length,
          exclusions,
        },
        null,
        2
      )
    );

    const sourceBreakdown = (arr) =>
      arr.reduce((acc, e) => {
        acc[e.source_group] = (acc[e.source_group] ?? 0) + 1;
        return acc;
      }, {});

    fs.writeFileSync(
      path.join(BENCHMARK_DIR, "dataset-manifest.json"),
      JSON.stringify(
        {
          schemaVersion: "1.0",
          preregistrationSha256:
            "03d1f6c08d2234cf7ffebf66fc003041b8545c288f47819ca8ce58a232e36f19",
          anchorUtc: CUTOFF_ISO,
          collectedAtUtc: new Date().toISOString(),
          counts: {
            realTotal: tuneEvents.length + testEvents.length,
            tune: tuneEvents.length,
            test: testEvents.length,
            controls: controlEvents.length,
            grandTotal: manifestEvents.length,
          },
          sourceDistribution: {
            tune: sourceBreakdown(tuneEvents),
            test: sourceBreakdown(testEvents),
            controls: sourceBreakdown(controlEvents),
          },
          events: manifestEvents,
        },
        null,
        2
      )
    );

    console.log(
      JSON.stringify(
        {
          status: "COLLECTED",
          counts: {
            tune: tuneEvents.length,
            test: testEvents.length,
            controls: controlEvents.length,
            total: manifestEvents.length,
            exclusions: exclusions.length,
          },
          sourceDistribution: {
            tune: sourceBreakdown(tuneEvents),
            test: sourceBreakdown(testEvents),
          },
        },
        null,
        2
      )
    );
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
