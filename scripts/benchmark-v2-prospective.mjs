import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { fetchOfficialSource } from "../src/lib/allowlist";
import { inspectMediaBuffer } from "../src/lib/media-forensics";
import { runVerificationPipeline } from "../src/lib/pipeline";
import { buildSn13Keywords, fetchSpreadWithSn13 } from "../src/lib/subnets/sn13-macrocosmos";
import { CHUTES_DEFAULT_VISION_MODEL, CHUTES_ENDPOINT } from "../src/lib/subnets/sn64-chutes";
import { DESEARCH_WEB_ENDPOINT } from "../src/lib/subnets/sn22-desearch";

const AFTER_ISO = "2026-12-14T00:00:00.000Z";
const AFTER_MS = Date.parse(AFTER_ISO);
const MAX_RUN_SPEND_USD = 1.2;

const BENCHMARK_DIR = path.join(process.cwd(), "fixtures", "benchmark");
const SOURCES_DIR = path.join(BENCHMARK_DIR, "sources-v2");
const SCREENSHOTS_DIR = path.join(BENCHMARK_DIR, "screenshots-v2");
const MANIFEST_PATH = path.join(BENCHMARK_DIR, "prospective-v2-manifest.json");
const EXCLUSION_PATH = path.join(BENCHMARK_DIR, "prospective-v2-exclusion-log.json");
const RESULTS_PATH = path.join(BENCHMARK_DIR, "benchmark-v2-results.json");
const REPORT_PATH = path.join(process.cwd(), "docs", "BENCHMARK_REPORT_v2_PROSPECTIVE.md");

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

function loadDotEnvLocal() {
  const envPath = path.join(process.cwd(), ".env.local");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const k = trimmed.slice(0, eq).trim();
    const v = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[k]) process.env[k] = v;
  }
}

const MONTHS = {
  jan: "01", january: "01", feb: "02", february: "02", mar: "03", march: "03",
  apr: "04", april: "04", may: "05", jun: "06", june: "06", jul: "07", july: "07",
  aug: "08", august: "08", sep: "09", sept: "09", september: "09", oct: "10", october: "10",
  nov: "11", november: "11", dec: "12", december: "12",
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

function extractEffectiveDate(title, bodyText, publishedUtc) {
  const cleaned = bodyText
    .replace(/&nbsp;/gi, " ")
    .replace(/\b(?:published|posted|updated|last updated)\s*(?:on|at|:)?\s*\d{4}-\d{2}-\d{2}\b/gi, " ")
    .replace(/\b(?:[A-Z][A-Za-z0-9&.-]{1,24}\s+){0,2}team\s*,?\s*\d{4}-\d{2}-\d{2}\b/gi, " ")
    .replace(/Deposits?\s*(?:and withdrawals)?\s*:?[^.\n]{0,90}/gi, " ");
  const actionMatch = cleaned.match(
    /\b(?:close all positions|decided to delist|cease trading|remove|delist(?:ing)?|will list|new spot trading pairs and listing times?|opens?\s+trading|suspend trading|halt trading|effective|listing time)[^.\n]{0,200}?\b(\d{4}[-/]\d{2}[-/]\d{2}|(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+\d{1,2},?\s+\d{4})/i
  );
  if (actionMatch?.[1]) {
    const d = parseIsoOrSlashDate(actionMatch[1]);
    if (d) return d;
  }
  return parseIsoOrSlashDate(title) ?? parseIsoOrSlashDate(cleaned) ?? publishedUtc.slice(0, 10);
}

function extractPairs(text) {
  const normalized = text.replace(/\b([A-Z0-9]{2,10})\s+\/\s*([A-Z0-9]{2,10})\b/g, "$1/$2");
  const raw = normalized.match(/\b[A-Z0-9]{2,10}\/[A-Z0-9]{2,10}\b/g) ?? [];
  const out = [];
  for (const p of raw) {
    const up = p.toUpperCase();
    const [b, q] = up.split("/");
    if (!b || !q || up === "N/A" || up === "24/7" || up === "HTTP/2" || up === "ON/OFF") continue;
    if (!/[A-Z]{2,}/.test(b) || !/[A-Z]{2,}/.test(q)) continue;
    if (!out.includes(up)) out.push(up);
  }
  return out;
}

function extractAsset(title, body, pairs) {
  if (pairs.length > 0) return pairs[0].split("/")[0];
  const combined = `${title} ${body}`;
  const perpMatch = combined.match(/\b([A-Z0-9]{2,14}?)(?:USDT|USDC|USD|PERP)\b/);
  if (perpMatch?.[1] && !["USDT", "USDC", "USD", "PERP", "TRADING"].includes(perpMatch[1])) {
    return perpMatch[1];
  }
  const parenMatch = title.match(/\(([A-Z0-9]{2,10})\)/);
  if (parenMatch?.[1]) return parenMatch[1];
  const m = title.match(/\b(?:will\s+delist|will\s+list|to\s+delist|to\s+list|delist|list)\s+([A-Z0-9]{2,10})\b/i);
  if (m?.[1] && !["SPOT", "THE", "NEW", "FOR", "ALL", "PERPETUAL", "TRADING", "FUTURES", "4"].includes(m[1].toUpperCase())) {
    return m[1].toUpperCase();
  }
  const tokMatch = body.match(/Delisted tokens:\s*([A-Z0-9]{2,10})/i);
  if (tokMatch?.[1]) return tokMatch[1].toUpperCase();
  return "CRYPTO";
}

function exclusionReason(title, url = "") {
  if (/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/.test(title)) {
    return "RULE_1_NON_ENGLISH";
  }
  if (/nova-listagem|español|türkçe|português/i.test(`${title} ${url}`)) {
    return "RULE_1_NON_ENGLISH";
  }
  if (/tradfi|equity|bstocks|tokenized stock|stock options|exchange os|collateral|margin and loans|margin trading pairs|binance margin|discontinuation of .* as collateral|migration|postponed/i.test(title)) {
    return "RULE_2_NON_QUALIFYING";
  }
  return null;
}

function buildScreenshotHtml(opts) {
  const esc = (s) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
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
  .body { font-size: 15px; line-height: 1.5; color: #e5e7eb; background: #141824; border: 1px solid #272d3d; border-radius: 8px; padding: 16px 18px; }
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

function pickDecisiveExcerpt(title, body, effectiveDate) {
  const cleaned = body
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\bPlease reference this original version[^.]*\./gi, " ")
    .replace(/\bThis is a general (?:announcement|Binance Exchange Notice)[^.]*\./gi, " ")
    .replace(/\bProducts and services referred to here[^.]*\./gi, " ")
    .replace(/\s+/g, " ")
    .trim();

  const clauseMatch = cleaned.match(
    /(?:Binance Futures will close all positions[\s\S]{0,420}?Perpetual Contracts|Binance will not support [^.]{0,120}, and we have decided to delist[\s\S]{0,220}?\)|Based on our most recent reviews[^.]{0,320}\.|New Spot Trading Pairs and Listing Times:[^.]{0,240}|Delisted tokens:\s*[^.]{0,260}will end after [^.]{0,80}\.)/i
  );
  if (clauseMatch?.[0]) {
    return clauseMatch[0].trim();
  }

  const sentences = cleaned
    .split(/(?<!\b(?:Jan|Feb|Mar|Apr|Aug|Sep|Sept|Oct|Nov|Dec)\.)(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25 && s.length <= 360 && !/copy trading|simple earn|market makers/i.test(s));

  return (
    sentences.find((s) =>
      /(will list|will be delisting|will delist|remove and cease trading|new spot trading pairs|delisted trading pairs)/i.test(s)
    ) ??
    sentences.find((s) => s.includes(effectiveDate)) ??
    `${title} (Effective: ${effectiveDate}).`
  );
}

async function collectProspectiveDataset() {
  fs.mkdirSync(SOURCES_DIR, { recursive: true });
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  const exclusions = [];
  const rawCands = [];

  for (const cat of [48, 161]) {
    const r = await fetch(
      `https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=${cat}&pageNo=1&pageSize=20`,
      { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" } }
    );
    if (!r.ok) continue;
    const j = await r.json();
    for (const a of j?.data?.catalogs?.[0]?.articles ?? []) {
      if (a.releaseDate <= AFTER_MS) continue;
      const url = `https://www.binance.com/en/support/announcement/detail/${a.code}`;
      const rule = exclusionReason(a.title, url);
      if (rule) {
        exclusions.push({ source: "BINANCE", title: a.title, url, publishedUtc: new Date(a.releaseDate).toISOString(), rule });
        continue;
      }
      rawCands.push({ feedSource: "BINANCE", url, title: a.title, publishedUtc: new Date(a.releaseDate).toISOString() });
    }
  }

  for (const annType of ["announcements-new-listings", "announcements-delistings"]) {
    const r = await fetch(`https://www.okx.com/api/v5/support/announcements?annType=${annType}&page=1`, {
      headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" },
    });
    if (!r.ok) continue;
    const j = await r.json();
    for (const d of j?.data?.[0]?.details ?? []) {
      const ts = Number(d.pTime);
      if (!Number.isFinite(ts) || ts <= AFTER_MS) continue;
      const rule = exclusionReason(d.title, d.url);
      if (rule) {
        exclusions.push({ source: "OKX", title: d.title, url: d.url, publishedUtc: new Date(ts).toISOString(), rule });
        continue;
      }
      rawCands.push({ feedSource: "OKX", url: d.url, title: d.title, publishedUtc: new Date(ts).toISOString() });
    }
  }

  for (const t of ["new_crypto", "delistings"]) {
    const r = await fetch(`https://api.bybit.com/v5/announcements/index?locale=en-US&type=${t}&limit=20&page=1`, {
      headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" },
    });
    if (!r.ok) continue;
    const j = await r.json();
    for (const item of j?.result?.list ?? []) {
      if (item.publishTime <= AFTER_MS) continue;
      const canonicalUrl = String(item.url).replace(
        /^https:\/\/announcements\.bybit\.com\/en-US\//i,
        "https://announcements.bybit.com/en/"
      );
      const rule = exclusionReason(item.title, canonicalUrl);
      if (rule) {
        exclusions.push({ source: "BYBIT", title: item.title, url: canonicalUrl, publishedUtc: new Date(item.publishTime).toISOString(), rule });
        continue;
      }
      rawCands.push({ feedSource: "BYBIT", url: canonicalUrl, title: item.title, publishedUtc: new Date(item.publishTime).toISOString() });
    }
  }

  // Deduplicate by URL and sort chronologically
  const seen = new Set();
  const deduped = rawCands.filter((c) => {
    if (seen.has(c.url)) return false;
    seen.add(c.url);
    return true;
  });
  deduped.sort((a, b) => a.publishedUtc.localeCompare(b.publishedUtc));

  if (deduped.length < 6) {
    throw new Error(`Fewer than 6 qualifying post-${AFTER_ISO} events found (${deduped.length})`);
  }

  const archived = [];
  for (let i = 0; i < deduped.length; i++) {
    const c = deduped[i];
    const fetched = await fetchOfficialSource(c.url, { timeoutMs: 12_000 });
    const title = fetched.title || c.title;
    const body = fetched.bodyText;
    const pairs = extractPairs(`${title}. ${body}`);
    const lower = `${title}. ${body}`.toLowerCase();

    let action = "LISTING";
    if (/removal of spot trading pairs|will remove and cease trading/i.test(lower)) {
      action = pairs.length > 0 ? "PAIR_REMOVAL" : "DELISTING";
    } else if (/will delist|delisting of|will be delisting|to delist/i.test(lower)) {
      action = "DELISTING";
    }

    let scope = "SPECIFIC_PAIR";
    if (/all spot trading pairs/i.test(lower)) {
      scope = "ALL_SPOT";
    } else if (/perpetual|futures contract/i.test(lower) && pairs.length === 0) {
      scope = "ALL_FUTURES";
    } else if (pairs.length === 0) {
      scope = "FULL_ASSET";
    }

    const asset = extractAsset(title, body, pairs);
    const effectiveDate = extractEffectiveDate(title, body, c.publishedUtc);
    const excerpt = pickDecisiveExcerpt(title, body, effectiveDate);
    const eventId = `ev_v2_${String(i + 1).padStart(2, "0")}_${c.feedSource.toLowerCase()}`;

    archived.push({
      eventId,
      feedSource: c.feedSource,
      url: c.url,
      publishedUtc: c.publishedUtc,
      title,
      bodyText: body,
      archivedExcerpt: excerpt,
      claim: {
        exchange: c.feedSource,
        asset,
        pair: pairs[0] ?? null,
        pairs,
        scope,
        action,
        effectiveDate,
        quote: excerpt,
      },
    });
  }

  const browser = await chromium.launch({
    ...(findBrowserExecutable() ? { executablePath: findBrowserExecutable() } : {}),
    headless: true,
  });

  try {
    const ctx = await browser.newContext({ viewport: { width: 800, height: 420 } });
    const page = await ctx.newPage();
    const manifestEvents = [];

    for (const item of archived) {
      const shotRel = `fixtures/benchmark/screenshots-v2/${item.eventId}.png`;
      const pngBuf = await page
        .setContent(
          buildScreenshotHtml({
            exchange: item.feedSource,
            headline: item.title,
            publishedLabel: `Date: ${item.claim.effectiveDate}`,
            bodyParagraph: item.archivedExcerpt,
            badgeText: item.url,
          }),
          { waitUntil: "load" }
        )
        .then(() => page.screenshot({ path: path.join(process.cwd(), shotRel), type: "png" }));

      fs.writeFileSync(
        path.join(SOURCES_DIR, `${item.eventId}.json`),
        JSON.stringify(
          {
            event_id: item.eventId,
            official_url: item.url,
            domain: new URL(item.url).hostname,
            published_utc: item.publishedUtc,
            title: item.title,
            archived_excerpt: item.archivedExcerpt,
            body_text: item.bodyText,
          },
          null,
          2
        )
      );

      manifestEvents.push({
        event_id: item.eventId,
        split: "prospective_test",
        source_group: item.feedSource,
        official_url: item.url,
        published_utc: item.publishedUtc,
        archived_excerpt: item.archivedExcerpt,
        canonical_fields: item.claim,
        ground_truth_verdict: "VERIFIED",
        screenshot_path: shotRel,
        screenshot_sha256: createHash("sha256").update(pngBuf).digest("hex"),
      });
    }

    const binSpot = manifestEvents.find((e) => e.source_group === "BINANCE" && e.canonical_fields.pairs.length > 0) ?? manifestEvents[0];
    const binDelist = manifestEvents.find((e) => e.source_group === "BINANCE" && e.event_id !== binSpot.event_id) ?? manifestEvents[0];
    const bybSpot = manifestEvents.find((e) => e.source_group === "BYBIT" && e.canonical_fields.pairs.length > 0) ?? manifestEvents[manifestEvents.length - 1];
    const bybPerp = manifestEvents.find((e) => e.source_group === "BYBIT" && e.canonical_fields.scope === "ALL_FUTURES") ?? manifestEvents[manifestEvents.length - 1];
    const byb4Tok = manifestEvents.find((e) => e.source_group === "BYBIT" && e.event_id !== bybSpot.event_id && e.event_id !== bybPerp.event_id) ?? bybPerp;

    const shiftDate = (d, days) => {
      const base = new Date(`${d ?? "2026-12-16"}T00:00:00Z`);
      base.setUTCDate(base.getUTCDate() + days);
      return base.toISOString().slice(0, 10);
    };

    const subtleRefutedSpecs = [
      {
        id: "ctrl_v2_refuted_01_binance_all_spot",
        base: binSpot,
        note: "Broadened CELO/TRY pair removal to ALL_SPOT + DELISTING",
        headline: `Binance Will Delist ${binSpot.canonical_fields.asset} From All Spot Trading Pairs`,
        excerpt: `Binance will delist ${binSpot.canonical_fields.asset} from all spot trading pairs on ${binSpot.canonical_fields.effectiveDate}.`,
        claim: { ...binSpot.canonical_fields, scope: "ALL_SPOT", action: "DELISTING", pair: null, pairs: [] },
      },
      {
        id: "ctrl_v2_refuted_02_binance_date_shift",
        base: binSpot,
        note: "Shifted Binance removal effectiveDate by +5 days",
        headline: `Notice of Removal of Spot Trading Pairs - ${shiftDate(binSpot.canonical_fields.effectiveDate, 5)}`,
        excerpt: `Binance will remove ${binSpot.canonical_fields.pairs.join(" and ")} effective ${shiftDate(binSpot.canonical_fields.effectiveDate, 5)}.`,
        claim: { ...binSpot.canonical_fields, effectiveDate: shiftDate(binSpot.canonical_fields.effectiveDate, 5) },
      },
      {
        id: "ctrl_v2_refuted_03_binance_forged_pair",
        base: binSpot,
        note: "Injected forged SOL/USDT pair into official removal notice",
        headline: `Binance to Remove ${binSpot.canonical_fields.pair} and SOL/USDT on ${binSpot.canonical_fields.effectiveDate}`,
        excerpt: `Binance will remove and cease trading on ${binSpot.canonical_fields.pair} and SOL/USDT at ${binSpot.canonical_fields.effectiveDate} 03:00 (UTC).`,
        claim: {
          ...binSpot.canonical_fields,
          pairs: [binSpot.canonical_fields.pair, "SOL/USDT"],
        },
      },
      {
        id: "ctrl_v2_refuted_04_binance_flipped_action",
        base: binDelist,
        note: "Flipped Binance PNUT delisting into LISTING claim",
        headline: `Binance Will List ${binDelist.canonical_fields.asset} for Spot Trading`,
        excerpt: `Binance will list ${binDelist.canonical_fields.asset} on Spot effective ${binDelist.canonical_fields.effectiveDate}.`,
        claim: { ...binDelist.canonical_fields, action: "LISTING" },
      },
      {
        id: "ctrl_v2_refuted_05_bybit_flipped_action",
        base: bybSpot,
        note: "Flipped Bybit USDG listing into DELISTING claim",
        headline: `Bybit Will Delist ${bybSpot.canonical_fields.asset} (${bybSpot.canonical_fields.pair}) Spot Pairs`,
        excerpt: `Bybit will delist ${bybSpot.canonical_fields.pair} from Bybit Spot on ${bybSpot.canonical_fields.effectiveDate}.`,
        claim: { ...bybSpot.canonical_fields, action: "DELISTING" },
      },
      {
        id: "ctrl_v2_refuted_06_bybit_perp_flipped",
        base: bybPerp,
        note: "Flipped Bybit LYNUSDT perp delisting into LISTING claim",
        headline: `New Listing: ${bybPerp.canonical_fields.asset}USDT Perpetual Contract`,
        excerpt: `Bybit will launch the ${bybPerp.canonical_fields.asset}USDT Perpetual Contract on ${bybPerp.canonical_fields.effectiveDate}.`,
        claim: { ...bybPerp.canonical_fields, action: "LISTING" },
      },
      {
        id: "ctrl_v2_refuted_07_bybit_date_shift",
        base: byb4Tok,
        note: "Shifted Bybit 4-token delisting effectiveDate by +4 days",
        headline: `Bybit to Delist ${byb4Tok.canonical_fields.asset} on ${shiftDate(byb4Tok.canonical_fields.effectiveDate, 4)}`,
        excerpt: `Bybit will delist ${byb4Tok.canonical_fields.asset} on Bybit Spot effective ${shiftDate(byb4Tok.canonical_fields.effectiveDate, 4)}.`,
        claim: { ...byb4Tok.canonical_fields, effectiveDate: shiftDate(byb4Tok.canonical_fields.effectiveDate, 4) },
      },
      {
        id: "ctrl_v2_refuted_08_quote_currency_bait",
        base: binSpot,
        note: "Misclaimed TRY quote currency as delisted base token",
        headline: `Binance Will Delist TRY From Spot Pair ${binSpot.canonical_fields.pair}`,
        excerpt: `Binance will remove TRY from ${binSpot.canonical_fields.pair} on ${binSpot.canonical_fields.effectiveDate}.`,
        claim: {
          ...binSpot.canonical_fields,
          asset: (binSpot.canonical_fields.pair ?? "CELO/TRY").split("/")[1] ?? "TRY",
        },
      },
    ];

    for (const spec of subtleRefutedSpecs) {
      const shotRel = `fixtures/benchmark/screenshots-v2/${spec.id}.png`;
      const pngBuf = await page
        .setContent(
          buildScreenshotHtml({
            exchange: spec.base.canonical_fields.exchange,
            headline: spec.headline,
            publishedLabel: `Date: ${spec.claim.effectiveDate}`,
            bodyParagraph: spec.excerpt,
            badgeText: "Tampered Counterfactual Control",
          }),
          { waitUntil: "load" }
        )
        .then(() => page.screenshot({ path: path.join(process.cwd(), shotRel), type: "png" }));

      manifestEvents.push({
        event_id: spec.id,
        split: "prospective_control",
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

    const missingSpecs = [
      {
        id: "ctrl_v2_unverified_01_binance_fake",
        exchange: "BINANCE",
        asset: "KRYPTOR",
        pair: "KRYPTOR/USDT",
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        date: "2026-12-16",
        headline: "Binance Will List KRYPTOR (KRYPTOR/USDT) on Spot",
        body: "Binance will open spot trading for KRYPTOR/USDT on 2026-12-16 12:00 (UTC).",
      },
      {
        id: "ctrl_v2_unverified_02_okx_fake",
        exchange: "OKX",
        asset: "VERILUX",
        pair: "VERILUX/USDT",
        scope: "SPECIFIC_PAIR",
        action: "PAIR_REMOVAL",
        date: "2026-12-16",
        headline: "OKX to delist VERILUX/USDT spot trading pair",
        body: "OKX will delist VERILUX/USDT at 10:00 UTC on 2026-12-16.",
      },
      {
        id: "ctrl_v2_unverified_03_bybit_fake",
        exchange: "BYBIT",
        asset: "ORBITEX",
        pair: "ORBITEX/USDT",
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        date: "2026-12-16",
        headline: "Bybit to List ORBITEX/USDT on Spot Platform",
        body: "Bybit will list ORBITEX/USDT on Bybit Spot on 2026-12-16.",
      },
      {
        id: "ctrl_v2_unverified_04_coinbase_fake",
        exchange: "COINBASE",
        asset: "AETHERIS",
        pair: "AETHERIS/USD",
        scope: "FULL_ASSET",
        action: "TRADING_HALT",
        date: "2026-12-16",
        headline: "Coinbase Halts AETHERIS Spot Trading and Transfers",
        body: "Coinbase has suspended all trading for AETHERIS/USD effective 2026-12-16.",
      },
    ];

    for (const m of missingSpecs) {
      const shotRel = `fixtures/benchmark/screenshots-v2/${m.id}.png`;
      const pngBuf = await page
        .setContent(
          buildScreenshotHtml({
            exchange: m.exchange,
            headline: m.headline,
            publishedLabel: `Date: ${m.date}`,
            bodyParagraph: m.body,
            badgeText: "Missing-Source Control",
          }),
          { waitUntil: "load" }
        )
        .then(() => page.screenshot({ path: path.join(process.cwd(), shotRel), type: "png" }));

      manifestEvents.push({
        event_id: m.id,
        split: "prospective_control",
        control_kind: "MISSING_SOURCE_UNVERIFIED",
        source_group: m.exchange,
        official_url: null,
        published_utc: "2026-12-16T00:00:00.000Z",
        archived_excerpt: m.body,
        canonical_fields: {
          exchange: m.exchange,
          asset: m.asset,
          pair: m.pair,
          pairs: [m.pair],
          scope: m.scope,
          action: m.action,
          effectiveDate: m.date,
          quote: m.body,
        },
        ground_truth_verdict: "UNVERIFIED",
        screenshot_path: shotRel,
        screenshot_sha256: createHash("sha256").update(pngBuf).digest("hex"),
      });
    }

    fs.writeFileSync(EXCLUSION_PATH, JSON.stringify({ afterIso: AFTER_ISO, count: exclusions.length, exclusions }, null, 2));
    fs.writeFileSync(MANIFEST_PATH, JSON.stringify({
      schemaVersion: "2.0-prospective",
      afterIso: AFTER_ISO,
      generatedAtUtc: new Date().toISOString(),
      counts: {
        realEvents: archived.length,
        subtleEditRefuted: subtleRefutedSpecs.length,
        missingSourceUnverified: missingSpecs.length,
        total: manifestEvents.length,
      },
      events: manifestEvents,
    }, null, 2));
    console.log(JSON.stringify({ collected: manifestEvents.length, realEvents: archived.length, exclusions: exclusions.length }));
  } finally {
    await browser.close();
  }
}

function fileToDataUrl(filePath) {
  const buf = fs.readFileSync(filePath);
  return { buf, dataUrl: `data:image/png;base64,${buf.toString("base64")}` };
}

function wilsonCi95(k, n) {
  if (n <= 0) return { rate: 0, lower: 0, upper: 1 };
  const z = 1.96;
  const p = k / n;
  const denom = 1 + (z * z) / n;
  const center = (p + (z * z) / (2 * n)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / denom;
  return {
    rate: Number(p.toFixed(4)),
    lower: Number(Math.max(0, center - margin).toFixed(4)),
    upper: Number(Math.min(1, center + margin).toFixed(4)),
  };
}

function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]);
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let idx = 0;
  async function runner() {
    while (true) {
      const i = idx++;
      if (i >= items.length) break;
      results[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => runner()));
  return results;
}

let cumulativeSpendUsd = 0;
function trackCost(delta) {
  cumulativeSpendUsd = Number((cumulativeSpendUsd + delta).toFixed(6));
  if (cumulativeSpendUsd > MAX_RUN_SPEND_USD) {
    throw new Error(`Aborting prospective v2 run: spend $${cumulativeSpendUsd} > $${MAX_RUN_SPEND_USD}`);
  }
}

async function evalRefractV2(ev, withSn13) {
  const { buf, dataUrl } = fileToDataUrl(ev.screenshot_path);
  const media = inspectMediaBuffer(new Uint8Array(buf));
  const started = Date.now();
  let pipeRes;
  let error = null;
  try {
    pipeRes = await runVerificationPipeline({ mode: "LIVE", imageBase64: dataUrl, deferSpread: true });
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  let spreadRes = null;
  if (pipeRes && withSn13) {
    const kw = buildSn13Keywords(pipeRes.receipt.claim.exchange, pipeRes.receipt.claim.asset, pipeRes.receipt.claim.pair);
    spreadRes = await fetchSpreadWithSn13({ keywords: kw, timeoutMs: 18_000 });
  }
  const cost = (pipeRes?.totalCostUsd ?? 0) + (spreadRes?.trace.actualCostUsd ?? 0);
  trackCost(cost);
  const actualVerdict = pipeRes?.receipt.verdict ?? "ERROR";
  const sn64 = pipeRes?.receipt.subnetTrace.find((t) => t.netUid === 64);
  const sn22 = pipeRes?.receipt.subnetTrace.find((t) => t.netUid === 22);
  return {
    event_id: ev.event_id,
    split: ev.split,
    control_kind: ev.control_kind ?? null,
    source_group: ev.source_group,
    ground_truth_verdict: ev.ground_truth_verdict,
    actual_verdict: actualVerdict,
    matched: actualVerdict === ev.ground_truth_verdict,
    false_verified: ev.ground_truth_verdict !== "VERIFIED" && actualVerdict === "VERIFIED",
    verdict_reason: pipeRes?.receipt.verdictReason ?? error ?? "Unknown error",
    retrieved_url: pipeRes?.receipt.sourceProof?.officialUrl ?? null,
    expected_url: ev.official_url,
    finney_block: pipeRes?.receipt.finneyAnchor?.blockNumber ?? null,
    media_status: media.status,
    latency_ms: Date.now() - started,
    cost_usd: Number(cost.toFixed(6)),
    sn64_status: sn64?.status ?? "ERROR",
    sn64_ms: sn64?.latencyMs ?? null,
    sn22_status: sn22?.status ?? "ERROR",
    sn22_ms: sn22?.latencyMs ?? null,
    sn13_hit: Boolean(spreadRes && spreadRes.spread.status === "LIVE_SUBNET" && spreadRes.spread.sampleSizeN >= 1),
    error,
  };
}

async function evalBaselineCase(ev) {
  const { dataUrl } = fileToDataUrl(ev.screenshot_path);
  const started = Date.now();
  const desearchKey = process.env.DESEARCH_API_KEY?.trim();
  const chutesKey = process.env.CHUTES_API_KEY?.trim();
  const queryParts = [
    ev.canonical_fields.exchange !== "UNKNOWN" ? ev.canonical_fields.exchange : "",
    ev.canonical_fields.asset !== "CRYPTO" && ev.canonical_fields.asset !== "UNKNOWN" ? ev.canonical_fields.asset : "",
    ev.canonical_fields.pair ?? "",
    ev.canonical_fields.effectiveDate ?? "",
    "announcement",
  ].filter(Boolean).join(" ");

  let snippets = [];
  let searchCost = 0;
  try {
    const r = await fetch(`${DESEARCH_WEB_ENDPOINT}?query=${encodeURIComponent(queryParts)}`, {
      headers: { Authorization: desearchKey, Accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
    });
    if (r.ok) {
      searchCost = 0.005;
      const b = await r.json();
      snippets = Array.isArray(b?.data) ? b.data.slice(0, 5).map((d) => ({ title: String(d.title ?? ""), link: String(d.link ?? ""), snippet: String(d.snippet ?? "") })) : [];
    }
  } catch {}

  let verdict = "UNVERIFIED";
  let vlmCost = 0;
  let reason = "Baseline could not verify.";
  try {
    const r = await fetch(CHUTES_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${chutesKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: CHUTES_DEFAULT_VISION_MODEL,
        temperature: 0,
        max_tokens: 1200,
        messages: [
          {
            role: "system",
            content: 'Verify a crypto announcement screenshot using the image and raw search snippets. Return ONLY JSON: {"verdict":"VERIFIED"|"REFUTED"|"UNVERIFIED","reason":"..."}.',
          },
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: dataUrl } },
              { type: "text", text: `Snippets for "${queryParts}":\n${JSON.stringify(snippets)}` },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(18_000),
    });
    const raw = await r.text();
    if (r.ok) {
      const j = JSON.parse(raw);
      const u = j.usage ?? {};
      vlmCost = Number((((u.prompt_tokens ?? 0) * 0.029 + (u.completion_tokens ?? 0) * 0.175) / 1_000_000).toFixed(6));
      const txt = String(j.choices?.[0]?.message?.content ?? "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
      const s = txt.indexOf("{");
      const e = txt.lastIndexOf("}");
      if (s >= 0 && e > s) {
        const parsed = JSON.parse(txt.slice(s, e + 1));
        const v = String(parsed.verdict ?? "").toUpperCase();
        if (v === "VERIFIED" || v === "REFUTED" || v === "UNVERIFIED") verdict = v;
        if (typeof parsed.reason === "string") reason = parsed.reason;
      }
    }
  } catch (err) {
    reason = err instanceof Error ? err.message : String(err);
  }
  const cost = searchCost + vlmCost;
  trackCost(cost);
  return {
    event_id: ev.event_id,
    split: ev.split,
    control_kind: ev.control_kind ?? null,
    ground_truth_verdict: ev.ground_truth_verdict,
    baseline_verdict: verdict,
    matched: verdict === ev.ground_truth_verdict,
    false_verified: ev.ground_truth_verdict !== "VERIFIED" && verdict === "VERIFIED",
    reason,
    latency_ms: Date.now() - started,
    cost_usd: Number(cost.toFixed(6)),
  };
}

async function main() {
  loadDotEnvLocal();
  const collectOnly = process.argv.includes("--collect-only");
  const skipSn13 = process.argv.includes("--skip-sn13");

  if (collectOnly || !fs.existsSync(MANIFEST_PATH)) {
    await collectProspectiveDataset();
    if (collectOnly) return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  const events = manifest.events;

  console.log(`Running Engine v2 on ${events.length} prospective post-Dec-14 cases (SN13=${!skipSn13})...`);
  const refractRows = await runWithConcurrency(events, 2, (ev, idx) =>
    evalRefractV2(ev, !skipSn13).then((res) => {
      console.log(`[Refract v2 ${idx + 1}/${events.length}] ${ev.event_id}: ${res.actual_verdict} (truth=${res.ground_truth_verdict}) $${res.cost_usd}`);
      return res;
    })
  );

  console.log(`Running Single-LLM Baseline on ${events.length} prospective cases...`);
  const baselineRows = await runWithConcurrency(events, 3, (ev, idx) =>
    evalBaselineCase(ev).then((res) => {
      console.log(`[Baseline ${idx + 1}/${events.length}] ${ev.event_id}: ${res.baseline_verdict} (truth=${res.ground_truth_verdict}) $${res.cost_usd}`);
      return res;
    })
  );

  const realR = refractRows.filter((r) => r.split === "prospective_test");
  const refR = refractRows.filter((r) => r.control_kind === "SUBTLE_EDIT_REFUTED");
  const unvR = refractRows.filter((r) => r.control_kind === "MISSING_SOURCE_UNVERIFIED");
  const negR = [...refR, ...unvR];

  const realB = baselineRows.filter((r) => r.split === "prospective_test");
  const refB = baselineRows.filter((r) => r.control_kind === "SUBTLE_EDIT_REFUTED");
  const unvB = baselineRows.filter((r) => r.control_kind === "MISSING_SOURCE_UNVERIFIED");
  const negB = [...refB, ...unvB];

  const summary = {
    realAccuracy: { k: realR.filter((r) => r.matched).length, n: realR.length, ...wilsonCi95(realR.filter((r) => r.matched).length, realR.length) },
    negativeFalseVerified: { k: negR.filter((r) => r.false_verified).length, n: negR.length, ...wilsonCi95(negR.filter((r) => r.false_verified).length, negR.length) },
    refutedRecall: { k: refR.filter((r) => r.actual_verdict === "REFUTED").length, n: refR.length, ...wilsonCi95(refR.filter((r) => r.actual_verdict === "REFUTED").length, refR.length) },
    unverifiedFailClosed: { k: unvR.filter((r) => r.actual_verdict === "UNVERIFIED").length, n: unvR.length, ...wilsonCi95(unvR.filter((r) => r.actual_verdict === "UNVERIFIED").length, unvR.length) },
    sn64Ok: `${refractRows.filter((r) => r.sn64_status === "LIVE_SUBNET").length}/${refractRows.length}`,
    sn22Ok: `${refractRows.filter((r) => r.sn22_status === "LIVE_SUBNET").length}/${refractRows.length}`,
    sn13Hits: !skipSn13 ? `${refractRows.filter((r) => r.sn13_hit).length}/${refractRows.length}` : "skipped",
    refractP50Ms: percentile(refractRows.map((r) => r.latency_ms), 50),
    refractAvgCostUsd: Number((refractRows.reduce((s, r) => s + r.cost_usd, 0) / refractRows.length).toFixed(6)),
    totalSpendUsd: cumulativeSpendUsd,
    baseline: {
      realAccuracy: { k: realB.filter((r) => r.matched).length, n: realB.length, ...wilsonCi95(realB.filter((r) => r.matched).length, realB.length) },
      negativeFalseVerified: { k: negB.filter((r) => r.false_verified).length, n: negB.length, ...wilsonCi95(negB.filter((r) => r.false_verified).length, negB.length) },
      refutedRecall: { k: refB.filter((r) => r.baseline_verdict === "REFUTED").length, n: refB.length, ...wilsonCi95(refB.filter((r) => r.baseline_verdict === "REFUTED").length, refB.length) },
      unverifiedFailClosed: { k: unvB.filter((r) => r.baseline_verdict === "UNVERIFIED").length, n: unvB.length, ...wilsonCi95(unvB.filter((r) => r.baseline_verdict === "UNVERIFIED").length, unvB.length) },
      p50Ms: percentile(baselineRows.map((r) => r.latency_ms), 50),
      avgCostUsd: Number((baselineRows.reduce((s, r) => s + r.cost_usd, 0) / baselineRows.length).toFixed(6)),
    },
  };

  const payload = {
    schemaVersion: "2.0-prospective",
    generatedAtUtc: new Date().toISOString(),
    afterIso: AFTER_ISO,
    counts: manifest.counts,
    summary,
    failures: refractRows.filter((r) => !r.matched),
    refractRows,
    baselineRows,
  };
  fs.writeFileSync(RESULTS_PATH, JSON.stringify(payload, null, 2));

  const pct = (x) => `${(x * 100).toFixed(1)}%`;
  const lines = [
    "# Refract Engine v2 - Prospective Holdout Report (Strictly Post-2026-12-14)",
    "",
    `> **Important Integrity Separation:** Frozen v1 benchmark results remain untouched in [docs/BENCHMARK_REPORT_v1.md](./BENCHMARK_REPORT_v1.md) (commit \`e00fc9f\`). This prospective holdout evaluates **Engine v2** (\`SN64\` JSON repair + \`SN22\` action-neutral date-free fallback) strictly on **newly published official notices after \`2026-12-14T00:00:00Z\`** (\`${events.length}\` cases total, zero overlap with v1).`,
    "",
    "## 1. Headline Results (Refract v2 vs. Single-LLM + Search Baseline)",
    "",
    "| Metric (Wilson 95% CI) | Refract Engine v2 | Baseline (1 VLM + 1 Search) |",
    "| --- | --- | --- |",
    `| **\`false-VERIFIED\` Rate (n=${negR.length})** | **${summary.negativeFalseVerified.k}/${summary.negativeFalseVerified.n} (${pct(summary.negativeFalseVerified.rate)}, UB ${pct(summary.negativeFalseVerified.upper)})** | ${summary.baseline.negativeFalseVerified.k}/${summary.baseline.negativeFalseVerified.n} (${pct(summary.baseline.negativeFalseVerified.rate)}, UB ${pct(summary.baseline.negativeFalseVerified.upper)}) |`,
    `| **Subtle-Edit \`REFUTED\` Recall (n=${refR.length})** | **${summary.refutedRecall.k}/${summary.refutedRecall.n} (${pct(summary.refutedRecall.rate)}, CI ${pct(summary.refutedRecall.lower)}-${pct(summary.refutedRecall.upper)})** | ${summary.baseline.refutedRecall.k}/${summary.baseline.refutedRecall.n} (${pct(summary.baseline.refutedRecall.rate)}, CI ${pct(summary.baseline.refutedRecall.lower)}-${pct(summary.baseline.refutedRecall.upper)}) |`,
    `| **Missing-Source \`UNVERIFIED\` (n=${unvR.length})** | **${summary.unverifiedFailClosed.k}/${summary.unverifiedFailClosed.n} (${pct(summary.unverifiedFailClosed.rate)})** | ${summary.baseline.unverifiedFailClosed.k}/${summary.baseline.unverifiedFailClosed.n} (${pct(summary.baseline.unverifiedFailClosed.rate)}) |`,
    `| **Prospective Real-Event Accuracy (n=${realR.length})** | **${summary.realAccuracy.k}/${summary.realAccuracy.n} (${pct(summary.realAccuracy.rate)}, CI ${pct(summary.realAccuracy.lower)}-${pct(summary.realAccuracy.upper)})** | ${summary.baseline.realAccuracy.k}/${summary.baseline.realAccuracy.n} (${pct(summary.baseline.realAccuracy.rate)}, CI ${pct(summary.baseline.realAccuracy.lower)}-${pct(summary.baseline.realAccuracy.upper)}) |`,
    `| **Subnet Health & Cost** | \`SN64 ${summary.sn64Ok} · SN22 ${summary.sn22Ok} · SN13 ${summary.sn13Hits}\` ($${summary.refractAvgCostUsd.toFixed(5)}/req) | Transient prose ($${summary.baseline.avgCostUsd.toFixed(5)}/req) |`,
    "",
    `- **Total Prospective Evaluation Spend:** \`$${summary.totalSpendUsd.toFixed(4)}\` (hard cap \`$${MAX_RUN_SPEND_USD.toFixed(2)}\`).`,
    "",
    "## 2. Failure & Edge Disclosure",
    "",
    payload.failures.length === 0
      ? "- **Zero misses** on this post-2026-12-14 prospective set."
      : payload.failures.map((f) => `- **\`${f.event_id}\`** (${f.source_group}): expected \`${f.ground_truth_verdict}\`, got \`${f.actual_verdict}\`: ${f.verdict_reason}`).join("\n"),
    "",
  ];
  fs.writeFileSync(REPORT_PATH, lines.join("\n"));
  console.log("\n=== PROSPECTIVE V2 SUMMARY ===");
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
