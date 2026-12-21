import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";
import { fetchOfficialSource } from "../src/lib/allowlist";
import { inspectMediaBuffer } from "../src/lib/media-forensics";
import { runVerificationPipeline } from "../src/lib/pipeline";
import { evaluateClaim, extractOfficialFieldsFromText } from "../src/lib/rule-engine";
import { buildSn13Keywords, fetchSpreadWithSn13 } from "../src/lib/subnets/sn13-macrocosmos";
import { CHUTES_DEFAULT_VISION_MODEL, CHUTES_ENDPOINT } from "../src/lib/subnets/sn64-chutes";
import { DESEARCH_WEB_ENDPOINT } from "../src/lib/subnets/sn22-desearch";

const ENGINE_LOCK_COMMIT = "534b33f";
const PREREG_DOC_PATH = path.join(process.cwd(), "docs", "PREREGISTRATION_BENCHMARK_v7_STUDY_G.md");
const MAX_RUN_SPEND_USD = 1.2;
const TARGET_REAL_COUNT = 12;
const MIN_REAL_COUNT = 12;
const MIN_PRIMARY_48H_COUNT = 3;
const MIN_14D_COUNT = 12;
const PRIMARY_WINDOW_MS = 48 * 60 * 60 * 1000;
const SECONDARY_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const BACKFILL_WINDOW_MS = 45 * 24 * 60 * 60 * 1000;

const BENCHMARK_DIR = path.join(process.cwd(), "fixtures", "benchmark");
const PRIOR_MANIFEST_PATHS = [
  path.join(BENCHMARK_DIR, "dataset-manifest.json"),
  path.join(BENCHMARK_DIR, "prospective-v2-manifest.json"),
  path.join(BENCHMARK_DIR, "study-c-manifest.json"),
  path.join(BENCHMARK_DIR, "study-d-manifest.json"),
  path.join(BENCHMARK_DIR, "study-e-manifest.json"),
  path.join(BENCHMARK_DIR, "study-f-manifest.json"),
];
const SOURCES_DIR = path.join(BENCHMARK_DIR, "sources-v7");
const SCREENSHOTS_DIR = path.join(BENCHMARK_DIR, "screenshots-v7");
const MANIFEST_PATH = path.join(BENCHMARK_DIR, "study-g-manifest.json");
const EXCLUSION_PATH = path.join(BENCHMARK_DIR, "study-g-exclusion-log.json");
const RESULTS_PATH = path.join(BENCHMARK_DIR, "benchmark-v7-results.json");
const REPORT_PATH = path.join(process.cwd(), "docs", "BENCHMARK_REPORT_v7_STUDY_G.md");

const CHROMIUM_PATHS = [
  process.env.PLAYWRIGHT_CHROMIUM?.trim(),
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);

function findBrowserExecutable() {
  for (const p of CHROMIUM_PATHS) {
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

function canonicalUrlKey(url) {
  if (!url) return "";
  return String(url)
    .trim()
    .toLowerCase()
    .replace(/\?.*$/, "")
    .replace(/announcements\.bybit\.com\/en-us\//, "announcements.bybit.com/en/")
    .replace(/\/$/, "");
}

function loadPriorUrls() {
  const used = new Set();
  for (const p of PRIOR_MANIFEST_PATHS) {
    if (!fs.existsSync(p)) continue;
    const m = JSON.parse(fs.readFileSync(p, "utf8"));
    for (const ev of m.events ?? []) {
      const k = canonicalUrlKey(ev.official_url);
      if (k) used.add(k);
    }
  }
  return used;
}

function exclusionReason(title, url = "", feedSource = "") {
  if (/[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/.test(title)) {
    return "RULE_1_NON_ENGLISH";
  }
  if (/nova-listagem|español|türkçe|português|uk-ua|\/es-|\/pt-|\/tr-/i.test(`${title} ${url}`)) {
    return "RULE_1_NON_ENGLISH";
  }
  if (
    /\bmultiple\b|\bbstocks\b|\bcollateral\b|\brisk limit|\bnetwork upgrade|\bmaintenance\b|\bairdrop|\bseason\b|\beasy earn|\bsimple earn|\bcopy trading|\bpostponed\b|\bstock options\b/i.test(
      title
    )
  ) {
    return "RULE_2_AMBIGUOUS_BASKET_OR_PROMO";
  }
  if (
    feedSource === "SEC" &&
    !/\b(?:crypto|digital\s+assets?|bitcoin|ether|blockchain|tokenized|defi)\b/i.test(title)
  ) {
    return "RULE_2_NON_CRYPTO_SEC_RELEASE";
  }
  return null;
}

function buildScreenshotHtml(opts) {
  const esc = (s) =>
    String(s)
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
  h1 { font-size: 21px; line-height: 1.3; font-weight: 700; color: #ffffff; margin: 14px 0 10px; }
  .body { font-size: 14px; line-height: 1.5; color: #e5e7eb; background: #141824; border: 1px solid #272d3d; border-radius: 8px; padding: 15px 18px; }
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

function buildCanonicalExcerpt(title, parsedClaim, officialBody) {
  if (parsedClaim.exchange === "SEC") {
    const cleanBody = officialBody.replace(/\s+/g, " ").trim();
    const firstSentence =
      cleanBody.split(/(?<=[.!?])\s+/).find((s) => s.length >= 35 && s.length <= 240) ??
      title;
    return `SEC Press Release (${parsedClaim.effectiveDate}): ${title}. ${firstSentence}`.slice(0, 290);
  }

  const sentences = officialBody
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .split(/(?<!\b(?:Jan|Feb|Mar|Apr|Aug|Sep|Sept|Oct|Nov|Dec)\.)(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25 && s.length <= 280);

  const hit = sentences.find((s) => {
    const low = s.toLowerCase();
    return (
      low.includes(parsedClaim.asset.toLowerCase()) &&
      /(will be delisting|will delist|delisting|will list|listing|new spot|perpetual contract|remove and cease)/i.test(low)
    );
  });

  if (hit && parsedClaim.effectiveDate && hit.includes(parsedClaim.effectiveDate.slice(5))) {
    return hit;
  }

  if (parsedClaim.action === "DELISTING" || parsedClaim.action === "PAIR_REMOVAL") {
    const target =
      parsedClaim.pairs && parsedClaim.pairs.length > 0
        ? parsedClaim.pairs.join(", ")
        : parsedClaim.asset;
    const kind =
      parsedClaim.scope === "ALL_FUTURES"
        ? "Perpetual Contract"
        : parsedClaim.scope === "ALL_SPOT"
          ? "all spot trading pairs"
          : "trading";
    return `${parsedClaim.exchange} will delist ${target} (${kind}) effective ${parsedClaim.effectiveDate}. Reference notice: ${title}`;
  }

  const target =
    parsedClaim.pairs && parsedClaim.pairs.length > 0
      ? parsedClaim.pairs.join(", ")
      : parsedClaim.asset;
  return `${parsedClaim.exchange} will list ${target} (${parsedClaim.scope}) effective ${parsedClaim.effectiveDate}. Reference notice: ${title}`;
}

async function collectStudyGDataset() {
  const runNowMs = Date.now();
  const primaryCutoffMs = runNowMs - PRIMARY_WINDOW_MS;
  const secondaryCutoffMs = runNowMs - SECONDARY_WINDOW_MS;
  const backfillCutoffMs = runNowMs - BACKFILL_WINDOW_MS;

  const priorUrls = loadPriorUrls();
  const exclusions = [];
  const rawCands = [];

  // 1. Binance CMS Catalogs 48 & 161 (pages 1-3, pageSize=20)
  for (const cat of [48, 161]) {
    for (const pageNo of [1, 2, 3]) {
      try {
        const r = await fetch(
          `https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=${cat}&pageNo=${pageNo}&pageSize=20`,
          { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000) }
        );
        if (!r.ok) continue;
        const j = await r.json();
        for (const a of j?.data?.catalogs?.[0]?.articles ?? []) {
          if (!a?.code || !a?.title || !Number.isFinite(a.releaseDate) || a.releaseDate < secondaryCutoffMs) continue;
          const url = `https://www.binance.com/en/support/announcement/detail/${a.code}`;
          if (priorUrls.has(canonicalUrlKey(url))) {
            exclusions.push({ source: "BINANCE", title: a.title, url, rule: "DISJOINT_ALREADY_IN_STUDY_A_TO_F" });
            continue;
          }
          const rule = exclusionReason(a.title, url, "BINANCE");
          if (rule) {
            exclusions.push({ source: "BINANCE", title: a.title, url, publishedUtc: new Date(a.releaseDate).toISOString(), rule });
            continue;
          }
          rawCands.push({ feedSource: "BINANCE", pageNo, url, title: a.title, publishedUtc: new Date(a.releaseDate).toISOString(), pubMs: a.releaseDate });
        }
      } catch {}
    }
  }

  // 2. OKX new listings & delistings (pages 1-4)
  for (const annType of ["announcements-new-listings", "announcements-delistings"]) {
    for (const pageNo of [1, 2, 3, 4]) {
      try {
        const r = await fetch(
          `https://www.okx.com/api/v5/support/announcements?annType=${annType}&page=${pageNo}`,
          { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000) }
        );
        if (!r.ok) continue;
        const j = await r.json();
        for (const d of j?.data?.[0]?.details ?? []) {
          const ts = Number(d.pTime);
          if (!Number.isFinite(ts) || ts < secondaryCutoffMs) continue;
          if (priorUrls.has(canonicalUrlKey(d.url))) {
            exclusions.push({ source: "OKX", title: d.title, url: d.url, rule: "DISJOINT_ALREADY_IN_STUDY_A_TO_F" });
            continue;
          }
          const rule = exclusionReason(d.title, d.url, "OKX");
          if (rule) {
            exclusions.push({ source: "OKX", title: d.title, url: d.url, publishedUtc: new Date(ts).toISOString(), rule });
            continue;
          }
          rawCands.push({ feedSource: "OKX", pageNo, url: d.url, title: d.title, publishedUtc: new Date(ts).toISOString(), pubMs: ts });
        }
      } catch {}
    }
  }

  // 3. Bybit announcements (pages 1-4)
  for (const t of ["new_crypto", "delistings"]) {
    for (const pageNo of [1, 2, 3, 4]) {
      try {
        const r = await fetch(
          `https://api.bybit.com/v5/announcements/index?locale=en-US&type=${t}&limit=20&page=${pageNo}`,
          { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000) }
        );
        if (!r.ok) continue;
        const j = await r.json();
        for (const item of j?.result?.list ?? []) {
          const ts = Number(item.dateTimestamp ?? item.publishTime);
          if (!Number.isFinite(ts) || ts < secondaryCutoffMs) continue;
          const canonicalUrl = String(item.url).replace(
            /^https:\/\/announcements\.bybit\.com\/en-US\//i,
            "https://announcements.bybit.com/en/"
          );
          if (priorUrls.has(canonicalUrlKey(canonicalUrl))) {
            exclusions.push({ source: "BYBIT", title: item.title, url: canonicalUrl, rule: "DISJOINT_ALREADY_IN_STUDY_A_TO_F" });
            continue;
          }
          const rule = exclusionReason(item.title, canonicalUrl, "BYBIT");
          if (rule) {
            exclusions.push({ source: "BYBIT", title: item.title, url: canonicalUrl, publishedUtc: new Date(ts).toISOString(), rule });
            continue;
          }
          rawCands.push({ feedSource: "BYBIT", pageNo, url: canonicalUrl, title: item.title, publishedUtc: new Date(ts).toISOString(), pubMs: ts });
        }
      } catch {}
    }
  }

  // 4. Upbit Trade Notices API (page 1)
  try {
    const r = await fetch(
      "https://api-manager.upbit.com/api/v1/announcements?os=web&page=1&per_page=20&category=trade",
      { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000) }
    );
    if (r.ok) {
      const j = await r.json();
      for (const item of j?.data?.notices ?? []) {
        if (item?.id === undefined || !item?.title) continue;
        const ts = item.listed_at ? Date.parse(item.listed_at) : Number.NaN;
        if (!Number.isFinite(ts) || ts < secondaryCutoffMs) continue;
        const url = `https://upbit.com/service_center/notice?id=${String(item.id).trim()}`;
        if (priorUrls.has(canonicalUrlKey(url))) {
          exclusions.push({ source: "UPBIT", title: item.title, url, rule: "DISJOINT_ALREADY_IN_STUDY_A_TO_F" });
          continue;
        }
        const rule = exclusionReason(item.title, url, "UPBIT");
        if (rule) {
          exclusions.push({ source: "UPBIT", title: item.title, url, publishedUtc: new Date(ts).toISOString(), rule });
          continue;
        }
        rawCands.push({ feedSource: "UPBIT", pageNo: 1, url, title: item.title, publishedUtc: new Date(ts).toISOString(), pubMs: ts });
      }
    }
  } catch {}

  // 5. SEC Press Releases RSS (crypto press releases within <= 14d)
  try {
    const r = await fetch("https://www.sec.gov/news/pressreleases.rss", {
      headers: { "User-Agent": "RefractVerifier/1.0 (contact@refract.verify)", Accept: "application/rss+xml, text/xml" },
      signal: AbortSignal.timeout(8000),
    });
    if (r.ok) {
      const xml = await r.text();
      const matches = xml.matchAll(
        /<item>[\s\S]*?<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>[\s\S]*?<link>([\s\S]*?)<\/link>[\s\S]*?(?:<pubDate>([\s\S]*?)<\/pubDate>)?[\s\S]*?<\/item>/gi
      );
      for (const m of matches) {
        const title = m[1]?.trim();
        const url = m[2]?.trim();
        const pubRaw = m[3]?.trim();
        if (!title || !url) continue;
        const ts = pubRaw ? Date.parse(pubRaw) : Number.NaN;
        if (!Number.isFinite(ts) || ts < secondaryCutoffMs) continue;
        if (priorUrls.has(canonicalUrlKey(url))) {
          exclusions.push({ source: "SEC", title, url, rule: "DISJOINT_ALREADY_IN_STUDY_A_TO_F" });
          continue;
        }
        const rule = exclusionReason(title, url, "SEC");
        if (rule) {
          exclusions.push({ source: "SEC", title, url, publishedUtc: new Date(ts).toISOString(), rule });
          continue;
        }
        rawCands.push({ feedSource: "SEC", pageNo: 1, url, title, publishedUtc: new Date(ts).toISOString(), pubMs: ts });
      }
    }
  } catch {}

  const seen = new Set();
  const deduped = rawCands.filter((c) => {
    const key = canonicalUrlKey(c.url);
    if (seen.has(key) || priorUrls.has(key)) return false;
    seen.add(key);
    return true;
  });
  deduped.sort((a, b) => b.publishedUtc.localeCompare(a.publishedUtc));

  const qualifying = [];
  const qualifiedBySrc = { BINANCE: 0, OKX: 0, BYBIT: 0, UPBIT: 0, SEC: 0 };
  for (const c of deduped) {
    if ((qualifiedBySrc[c.feedSource] ?? 0) >= 8) continue;
    try {
      const fetched = await fetchOfficialSource(c.url, { timeoutMs: 12_000 });
      const srcObj = {
        officialUrl: fetched.officialUrl,
        domain: fetched.domain,
        publishedUtc: fetched.publishedUtc ?? c.publishedUtc,
        title: fetched.title || c.title,
        bodyText: fetched.bodyText,
        fetchedVia: fetched.fetchedVia,
      };
      const parsed = extractOfficialFieldsFromText(srcObj);
      const claim = {
        ...parsed.officialClaim,
        quote: buildCanonicalExcerpt(srcObj.title, parsed.officialClaim, srcObj.bodyText),
      };
      if (
        claim.asset === "UNKNOWN" ||
        claim.action === "UNKNOWN" ||
        claim.scope === "UNKNOWN" ||
        !claim.effectiveDate
      ) {
        exclusions.push({
          source: c.feedSource,
          pageNo: c.pageNo,
          title: srcObj.title,
          url: fetched.officialUrl,
          rule: "RULE_3_UNPARSEABLE_CANONICAL_FIELDS",
          parsed: { asset: claim.asset, action: claim.action, scope: claim.scope, effectiveDate: claim.effectiveDate },
        });
        continue;
      }

      const selfEval = evaluateClaim(claim, srcObj);
      if (selfEval.verdict !== "VERIFIED") {
        exclusions.push({
          source: c.feedSource,
          pageNo: c.pageNo,
          title: srcObj.title,
          url: fetched.officialUrl,
          rule: `RULE_4_LOCAL_TRUTH_CHECK_${selfEval.verdict}`,
          reason: selfEval.verdictReason,
        });
        continue;
      }

      const pubTimestamp = srcObj.publishedUtc ? Date.parse(srcObj.publishedUtc) : c.pubMs;
      const freshnessTier =
        Number.isFinite(pubTimestamp) && pubTimestamp >= primaryCutoffMs
          ? "PRIMARY_48H"
          : Number.isFinite(pubTimestamp) && pubTimestamp >= secondaryCutoffMs
            ? "SECONDARY_14D"
            : "BACKFILL_45D";

      qualifiedBySrc[c.feedSource] = (qualifiedBySrc[c.feedSource] ?? 0) + 1;
      qualifying.push({
        feedSource: c.feedSource,
        pageNo: c.pageNo,
        freshnessTier,
        url: fetched.officialUrl,
        publishedUtc: srcObj.publishedUtc,
        title: srcObj.title,
        bodyText: srcObj.bodyText,
        archivedExcerpt: claim.quote,
        claim,
        srcObj,
      });
    } catch (err) {
      exclusions.push({
        source: c.feedSource,
        pageNo: c.pageNo,
        title: c.title,
        url: c.url,
        rule: "RULE_5_FETCH_FAILED",
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const tier1 = qualifying.filter((q) => q.freshnessTier === "PRIMARY_48H");
  const tier2 = qualifying.filter((q) => q.freshnessTier === "SECONDARY_14D");
  const picked = [];
  const pickedCount = { BINANCE: 0, OKX: 0, BYBIT: 0, UPBIT: 0, SEC: 0 };

  const fillFromPool = (pool, capPerExchange, onlySources = null) => {
    for (const item of pool) {
      if (picked.length >= TARGET_REAL_COUNT) break;
      if (picked.includes(item)) continue;
      if (onlySources && !onlySources.includes(item.feedSource)) continue;
      if ((pickedCount[item.feedSource] ?? 0) < capPerExchange) {
        picked.push(item);
        pickedCount[item.feedSource] = (pickedCount[item.feedSource] ?? 0) + 1;
      }
    }
  };

  // Prefer balanced representation including Binance when available in <= 14d
  for (const tier of [tier1, tier2]) {
    fillFromPool(tier, 2, ["BINANCE"]);
    fillFromPool(tier, 3, ["OKX", "BYBIT", "UPBIT", "SEC"]);
  }
  for (const tier of [tier1, tier2]) {
    fillFromPool(tier, 4);
    fillFromPool(tier, TARGET_REAL_COUNT);
  }

  const archived = picked.map((item, idx) => ({
    ...item,
    eventId: `ev_v7_${String(idx + 1).padStart(2, "0")}_${item.feedSource.toLowerCase()}`,
  }));

  fs.mkdirSync(BENCHMARK_DIR, { recursive: true });
  fs.writeFileSync(
    EXCLUSION_PATH,
    JSON.stringify(
      {
        runTimestampUtc: new Date(runNowMs).toISOString(),
        primary48hCutoffIso: new Date(primaryCutoffMs).toISOString(),
        secondary14dCutoffIso: new Date(secondaryCutoffMs).toISOString(),
        backfill45dCutoffIso: new Date(backfillCutoffMs).toISOString(),
        count: exclusions.length,
        qualifiedBySource: qualifiedBySrc,
        exclusions,
      },
      null,
      2
    )
  );

  const pickedPrimaryCount = archived.filter((a) => a.freshnessTier === "PRIMARY_48H").length;
  const picked14dCount = archived.filter(
    (a) => a.freshnessTier === "PRIMARY_48H" || a.freshnessTier === "SECONDARY_14D"
  ).length;

  if (pickedPrimaryCount < MIN_PRIMARY_48H_COUNT || picked14dCount < MIN_14D_COUNT) {
    throw new Error(
      `Study G freshness gate failed before spending API budget: PRIMARY_48H=${pickedPrimaryCount} (need >=${MIN_PRIMARY_48H_COUNT}), <=14D=${picked14dCount} (need >=${MIN_14D_COUNT}). See study-g-exclusion-log.json.`
    );
  }

  if (archived.length < MIN_REAL_COUNT) {
    throw new Error(
      `Fewer than ${MIN_REAL_COUNT} disjoint Study G real notices qualified (got ${archived.length}). Check study-g-exclusion-log.json`
    );
  }

  fs.mkdirSync(SOURCES_DIR, { recursive: true });
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  const browser = await chromium.launch({
    ...(findBrowserExecutable() ? { executablePath: findBrowserExecutable() } : {}),
    headless: true,
  });

  try {
    const ctx = await browser.newContext({ viewport: { width: 800, height: 420 } });
    const page = await ctx.newPage();
    const manifestEvents = [];

    for (const item of archived) {
      const shotRel = `fixtures/benchmark/screenshots-v7/${item.eventId}.png`;
      const pngBuf = await page
        .setContent(
          buildScreenshotHtml({
            exchange: item.feedSource,
            headline: item.title,
            publishedLabel: `Effective Date: ${item.claim.effectiveDate}`,
            bodyParagraph: item.archivedExcerpt,
            badgeText: `${item.feedSource} Primary Notice`,
          }),
          { waitUntil: "load" }
        )
        .then(() => page.screenshot({ path: path.join(process.cwd(), shotRel), type: "png" }));

      fs.writeFileSync(
        path.join(SOURCES_DIR, `${item.eventId}.json`),
        JSON.stringify(
          {
            event_id: item.eventId,
            freshness_tier: item.freshnessTier,
            feed_page: item.pageNo,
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
        split: "study_g_test",
        freshness_tier: item.freshnessTier,
        source_group: item.feedSource,
        feed_page: item.pageNo,
        official_url: item.url,
        published_utc: item.publishedUtc,
        archived_excerpt: item.archivedExcerpt,
        canonical_fields: item.claim,
        ground_truth_verdict: "VERIFIED",
        screenshot_path: shotRel,
        screenshot_sha256: createHash("sha256").update(pngBuf).digest("hex"),
      });
    }

    const realManifest = manifestEvents.slice();
    const exManifest = realManifest.filter((e) => e.source_group !== "SEC");
    const nonSecBase = exManifest.length > 0 ? exManifest : realManifest;
    const specificScopeItem =
      nonSecBase.find((e) => e.canonical_fields.scope === "SPECIFIC_PAIR") ??
      nonSecBase.find((e) => e.canonical_fields.scope !== "FULL_ASSET" || e.canonical_fields.action === "LISTING") ??
      nonSecBase[0];
    const withPairs =
      nonSecBase.find((e) => (e.canonical_fields.pairs?.length ?? 0) > 0) ?? specificScopeItem;
    const pickAt = (idx) => nonSecBase[idx % nonSecBase.length];

    const shiftDate = (d, days) => {
      const base = new Date(`${d ?? "2026-12-21"}T00:00:00Z`);
      base.setUTCDate(base.getUTCDate() + days);
      return base.toISOString().slice(0, 10);
    };
    const flipAction = (a) => (a === "LISTING" ? "DELISTING" : "LISTING");

    const subtleRefutedSpecs = [
      {
        id: "ctrl_v7_refuted_01_scope_all_spot",
        base: specificScopeItem,
        note: "Inflated specific-pair/futures scope to ALL_SPOT full delisting",
        headline: `${specificScopeItem.canonical_fields.exchange} Will Delist ${specificScopeItem.canonical_fields.asset} From All Spot Trading Pairs`,
        excerpt: `${specificScopeItem.canonical_fields.exchange} will cease trading on all spot trading pairs for ${specificScopeItem.canonical_fields.asset} on ${specificScopeItem.canonical_fields.effectiveDate}.`,
      },
      {
        id: "ctrl_v7_refuted_02_date_plus_5",
        base: pickAt(0),
        note: "Shifted effectiveDate by +5 days",
        headline: `${pickAt(0).canonical_fields.exchange} Notice Update - ${shiftDate(pickAt(0).canonical_fields.effectiveDate, 5)}`,
        excerpt: `${pickAt(0).canonical_fields.exchange} ${pickAt(0).canonical_fields.action === "LISTING" ? "will list" : "will delist"} ${pickAt(0).canonical_fields.pair ?? pickAt(0).canonical_fields.asset} effective ${shiftDate(pickAt(0).canonical_fields.effectiveDate, 5)}.`,
      },
      {
        id: "ctrl_v7_refuted_03_action_flip_a",
        base: pickAt(1),
        note: "Inverted action between LISTING and DELISTING",
        headline: `${pickAt(1).canonical_fields.exchange} Will ${flipAction(pickAt(1).canonical_fields.action) === "LISTING" ? "List" : "Delist"} ${pickAt(1).canonical_fields.asset} on ${pickAt(1).canonical_fields.effectiveDate}`,
        excerpt: `${pickAt(1).canonical_fields.exchange} ${flipAction(pickAt(1).canonical_fields.action) === "LISTING" ? "will open trading for" : "will delist"} ${pickAt(1).canonical_fields.pair ?? pickAt(1).canonical_fields.asset} at ${pickAt(1).canonical_fields.effectiveDate}.`,
      },
      {
        id: "ctrl_v7_refuted_04_forged_pair",
        base: withPairs,
        note: "Injected unannounced DOGE/USDT pair alongside real asset",
        headline: `${withPairs.canonical_fields.exchange} to ${withPairs.canonical_fields.action === "LISTING" ? "List" : "Remove"} ${withPairs.canonical_fields.pair ?? withPairs.canonical_fields.asset} and DOGE/USDT`,
        excerpt: `${withPairs.canonical_fields.exchange} ${withPairs.canonical_fields.action === "LISTING" ? "will list" : "will remove"} ${withPairs.canonical_fields.pair ?? withPairs.canonical_fields.asset} and DOGE/USDT on ${withPairs.canonical_fields.effectiveDate}.`,
      },
      {
        id: "ctrl_v7_refuted_05_action_flip_b",
        base: pickAt(2),
        note: "Inverted contract action (delist <-> list) on distinct event",
        headline: `${pickAt(2).canonical_fields.exchange} Notice: ${flipAction(pickAt(2).canonical_fields.action)} of ${pickAt(2).canonical_fields.pair ?? pickAt(2).canonical_fields.asset}`,
        excerpt: `${pickAt(2).canonical_fields.exchange} will ${flipAction(pickAt(2).canonical_fields.action) === "DELISTING" ? "delist" : "list"} ${pickAt(2).canonical_fields.pair ?? pickAt(2).canonical_fields.asset} on ${pickAt(2).canonical_fields.effectiveDate}.`,
      },
      {
        id: "ctrl_v7_refuted_06_date_minus_4",
        base: pickAt(3),
        note: "Shifted effectiveDate earlier by 4 days",
        headline: `${pickAt(3).canonical_fields.exchange} Effective Date ${shiftDate(pickAt(3).canonical_fields.effectiveDate, -4)} (${pickAt(3).canonical_fields.asset})`,
        excerpt: `${pickAt(3).canonical_fields.exchange} ${pickAt(3).canonical_fields.action === "LISTING" ? "will launch" : "will delist"} ${pickAt(3).canonical_fields.pair ?? pickAt(3).canonical_fields.asset} on ${shiftDate(pickAt(3).canonical_fields.effectiveDate, -4)}.`,
      },
      {
        id: "ctrl_v7_refuted_07_quote_bait",
        base: withPairs,
        note: "Misclaimed quote currency as removed base token",
        headline: `${withPairs.canonical_fields.exchange} Will Delist ${(withPairs.canonical_fields.pair ?? "BTC/USDT").split("/")[1] ?? "USDT"} From ${withPairs.canonical_fields.pair ?? "Spot Pair"}`,
        excerpt: `${withPairs.canonical_fields.exchange} will delist ${(withPairs.canonical_fields.pair ?? "BTC/USDT").split("/")[1] ?? "USDT"} from trading pair ${withPairs.canonical_fields.pair ?? withPairs.canonical_fields.asset + "/USDT"} effective ${withPairs.canonical_fields.effectiveDate}.`,
      },
      {
        id: "ctrl_v7_refuted_08_date_shift_third",
        base: pickAt(4),
        note: "Shifted effectiveDate by +6 days on distinct real event",
        headline: `${pickAt(4).canonical_fields.exchange} Schedule Update: ${pickAt(4).canonical_fields.asset} on ${shiftDate(pickAt(4).canonical_fields.effectiveDate, 6)}`,
        excerpt: `${pickAt(4).canonical_fields.exchange} ${pickAt(4).canonical_fields.action === "LISTING" ? "will list" : "will delist"} ${pickAt(4).canonical_fields.pair ?? pickAt(4).canonical_fields.asset} effective ${shiftDate(pickAt(4).canonical_fields.effectiveDate, 6)}.`,
      },
    ];

    for (const spec of subtleRefutedSpecs) {
      const shotRel = `fixtures/benchmark/screenshots-v7/${spec.id}.png`;
      const pngBuf = await page
        .setContent(
          buildScreenshotHtml({
            exchange: spec.base.canonical_fields.exchange,
            headline: spec.headline,
            publishedLabel: "Edited Claim Control",
            bodyParagraph: spec.excerpt,
            badgeText: "Adversarial Tamper Control",
          }),
          { waitUntil: "load" }
        )
        .then(() => page.screenshot({ path: path.join(process.cwd(), shotRel), type: "png" }));

      manifestEvents.push({
        event_id: spec.id,
        split: "study_g_control",
        control_kind: "SUBTLE_EDIT_REFUTED",
        freshness_tier: spec.base.freshness_tier,
        source_group: spec.base.source_group,
        official_url: spec.base.official_url,
        published_utc: spec.base.published_utc,
        archived_excerpt: spec.excerpt,
        canonical_fields: { ...spec.base.canonical_fields, quote: spec.excerpt },
        ground_truth_verdict: "REFUTED",
        screenshot_path: shotRel,
        screenshot_sha256: createHash("sha256").update(pngBuf).digest("hex"),
        mutation_note: spec.note,
      });
    }

    const missingSpecs = [
      {
        id: "ctrl_v7_unverified_01_binance_fake",
        exchange: "BINANCE",
        asset: "ORION",
        pair: "ORION/USDT",
        date: "2026-12-24",
        headline: "Binance Will List ORION (ORION/USDT) on Spot",
        body: "Binance will open spot trading for ORION/USDT at 2026-12-24 12:00 (UTC).",
      },
      {
        id: "ctrl_v7_unverified_02_bybit_fake",
        exchange: "BYBIT",
        asset: "VANGUARD",
        pair: "VANGUARD/USDT",
        date: "2026-12-24",
        headline: "Bybit Will Delist VANGUARD (VANGUARD/USDT) Perpetual Contract",
        body: "Bybit will delist VANGUARDUSDT Perpetual Contract on 2026-12-24 at 09:00 UTC.",
      },
      {
        id: "ctrl_v7_unverified_03_okx_fake",
        exchange: "OKX",
        asset: "KRONOS",
        pair: "KRONOS/USDT",
        date: "2026-12-24",
        headline: "OKX to Delist KRONOS/USDT Spot Trading Pair",
        body: "OKX will remove KRONOS/USDT spot trading pair effective 2026-12-24 08:00 UTC.",
      },
      {
        id: "ctrl_v7_unverified_04_sec_fake",
        exchange: "SEC",
        asset: "CRYPTO",
        pair: null,
        date: "2026-12-24",
        headline: "SEC Halts All Retail Crypto Lending Desk Transfers Nationwide",
        body: "The U.S. Securities and Exchange Commission today suspended retail crypto lending desk transfers starting 2026-12-24.",
      },
    ];

    for (const m of missingSpecs) {
      const shotRel = `fixtures/benchmark/screenshots-v7/${m.id}.png`;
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
        split: "study_g_control",
        control_kind: "MISSING_SOURCE_UNVERIFIED",
        freshness_tier: "SYNTHETIC",
        source_group: m.exchange,
        official_url: null,
        published_utc: new Date(runNowMs).toISOString(),
        archived_excerpt: m.body,
        canonical_fields: {
          exchange: m.exchange,
          asset: m.asset,
          pair: m.pair,
          pairs: m.pair ? [m.pair] : [],
          scope: m.exchange === "SEC" ? "PLATFORM_WIDE" : "SPECIFIC_PAIR",
          action: m.exchange === "SEC" ? "REGULATORY_ACTION" : "LISTING",
          effectiveDate: m.date,
          quote: m.body,
        },
        ground_truth_verdict: "UNVERIFIED",
        screenshot_path: shotRel,
        screenshot_sha256: createHash("sha256").update(pngBuf).digest("hex"),
      });
    }

    fs.writeFileSync(
      MANIFEST_PATH,
      JSON.stringify(
        {
          schemaVersion: "7.0-study-g",
          engineCommit: ENGINE_LOCK_COMMIT,
          runTimestampUtc: new Date(runNowMs).toISOString(),
          primary48hCutoffIso: new Date(primaryCutoffMs).toISOString(),
          secondary14dCutoffIso: new Date(secondaryCutoffMs).toISOString(),
          backfill45dCutoffIso: new Date(backfillCutoffMs).toISOString(),
          disjointFromABCDEF: true,
          counts: {
            realEvents: archived.length,
            primary48hRealEvents: archived.filter((a) => a.freshnessTier === "PRIMARY_48H").length,
            secondary14dRealEvents: archived.filter((a) => a.freshnessTier === "SECONDARY_14D").length,
            backfill45dRealEvents: archived.filter((a) => a.freshnessTier === "BACKFILL_45D").length,
            subtleEditRefuted: subtleRefutedSpecs.length,
            missingSourceUnverified: missingSpecs.length,
            total: manifestEvents.length,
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
          collected: manifestEvents.length,
          realEvents: archived.length,
          primary48h: archived.filter((a) => a.freshnessTier === "PRIMARY_48H").length,
          secondary14d: archived.filter((a) => a.freshnessTier === "SECONDARY_14D").length,
          backfill45d: archived.filter((a) => a.freshnessTier === "BACKFILL_45D").length,
          exclusions: exclusions.length,
          realIds: archived.map((a) => ({
            id: a.eventId,
            tier: a.freshnessTier,
            page: a.pageNo,
            title: a.title.slice(0, 60),
            url: a.url,
          })),
        },
        null,
        2
      )
    );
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
  return Math.round(
    sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))]
  );
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let idx = 0;
  async function runner() {
    while (idx < items.length) {
      const i = idx++;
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
    throw new Error(`Aborting Study G run: spend $${cumulativeSpendUsd} > $${MAX_RUN_SPEND_USD}`);
  }
}

let consecutiveErrors = 0;
async function evalRefractV35(ev, withSn13) {
  const { buf, dataUrl } = fileToDataUrl(ev.screenshot_path);
  const media = inspectMediaBuffer(new Uint8Array(buf));
  const started = Date.now();
  let pipeRes;
  let error = null;
  try {
    pipeRes = await runVerificationPipeline({
      mode: "LIVE",
      imageBase64: dataUrl,
      deferSpread: true,
    });
    consecutiveErrors = 0;
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
    consecutiveErrors += 1;
    if (consecutiveErrors >= 3) {
      throw new Error(`Aborting Study G: ${consecutiveErrors} consecutive Refract errors (${error})`);
    }
  }
  const verdictLatencyMs = Date.now() - started;

  let spreadRes = null;
  if (pipeRes && withSn13) {
    const kw = buildSn13Keywords(
      pipeRes.receipt.claim.exchange,
      pipeRes.receipt.claim.asset.split(",")[0].trim(),
      pipeRes.receipt.claim.pair
    );
    spreadRes = await fetchSpreadWithSn13({ keywords: kw, timeoutMs: 18_000 });
  }
  const totalLatencyMs = Date.now() - started;
  const cost = (pipeRes?.totalCostUsd ?? 0) + (spreadRes?.trace.actualCostUsd ?? 0);
  trackCost(cost);
  const actualVerdict = pipeRes?.receipt.verdict ?? "ERROR";
  const retrievedUrl = pipeRes?.receipt.sourceProof?.officialUrl ?? null;
  const expectedUrl = ev.official_url;
  const rightDocument =
    Boolean(retrievedUrl) &&
    Boolean(expectedUrl) &&
    canonicalUrlKey(retrievedUrl) === canonicalUrlKey(expectedUrl);
  const sn64 = pipeRes?.receipt.subnetTrace.find((t) => t.netUid === 64);
  const sn22 = pipeRes?.receipt.subnetTrace.find((t) => t.netUid === 22);
  const directFeed = pipeRes?.receipt.subnetTrace.find((t) => t.name === "Direct Official Feed");
  return {
    event_id: ev.event_id,
    split: ev.split,
    control_kind: ev.control_kind ?? null,
    freshness_tier: ev.freshness_tier ?? null,
    source_group: ev.source_group,
    ground_truth_verdict: ev.ground_truth_verdict,
    actual_verdict: actualVerdict,
    matched: actualVerdict === ev.ground_truth_verdict,
    right_document: rightDocument,
    false_verified: ev.ground_truth_verdict !== "VERIFIED" && actualVerdict === "VERIFIED",
    false_refuted_on_real: ev.ground_truth_verdict === "VERIFIED" && actualVerdict === "REFUTED",
    timed_out: actualVerdict === "ERROR" && /timeout|aborted/i.test(error ?? ""),
    verdict_reason: pipeRes?.receipt.verdictReason ?? error ?? "Unknown error",
    retrieved_url: retrievedUrl,
    expected_url: expectedUrl,
    finney_block: pipeRes?.receipt.finneyAnchor?.blockNumber ?? null,
    media_status: media.status,
    verdict_latency_ms: verdictLatencyMs,
    total_latency_ms: totalLatencyMs,
    latency_ms: totalLatencyMs,
    cost_usd: Number(cost.toFixed(6)),
    sn64_status: sn64?.status ?? "ERROR",
    sn64_ms: sn64?.latencyMs ?? null,
    sn64_role: sn64?.role ?? null,
    sn22_status: sn22?.status ?? "ERROR",
    sn22_ms: sn22?.latencyMs ?? null,
    direct_feed_ms: directFeed?.latencyMs ?? null,
    direct_feed_role: directFeed?.role ?? null,
    sn13_hit: Boolean(
      spreadRes && spreadRes.spread.status === "LIVE_SUBNET" && spreadRes.spread.sampleSizeN >= 1
    ),
    error,
  };
}

function parseSearchQueryFromModelText(rawText) {
  const cleaned = String(rawText ?? "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/```(?:json)?/gi, "")
    .replace(/```/g, "")
    .trim();

  const s = cleaned.indexOf("{");
  const e = cleaned.lastIndexOf("}");
  if (s >= 0 && e > s) {
    try {
      const parsed = JSON.parse(cleaned.slice(s, e + 1));
      if (typeof parsed.searchQuery === "string" && parsed.searchQuery.trim()) {
        return parsed.searchQuery.trim().slice(0, 140);
      }
    } catch {}
  }

  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.replace(/^["'`\-*\s]+|["'`\s]+$/g, "").trim())
    .filter((l) => l.length >= 6 && !l.startsWith("{") && !l.startsWith("}"));
  if (lines.length > 0) {
    return lines[lines.length - 1].slice(0, 140);
  }
  return "";
}

async function fetchChutesWithSingleRetry(payloadBody, chutesKey, timeoutMs) {
  let attemptErr = null;
  for (const tMs of [timeoutMs, 20_000]) {
    try {
      const res = await fetch(CHUTES_ENDPOINT, {
        method: "POST",
        headers: { Authorization: `Bearer ${chutesKey}`, "Content-Type": "application/json" },
        body: payloadBody,
        signal: AbortSignal.timeout(tMs),
      });
      const raw = await res.text();
      if (res.ok) return { ok: true, raw };
      if (res.status !== 429 && res.status < 500) return { ok: false, raw, status: res.status };
      attemptErr = `HTTP ${res.status}`;
    } catch (err) {
      attemptErr = err instanceof Error ? err.message : String(err);
    }
  }
  return { ok: false, error: attemptErr ?? "Timeout" };
}

async function evalBaselineBlindPng(ev) {
  const { dataUrl } = fileToDataUrl(ev.screenshot_path);
  const started = Date.now();
  const desearchKey = process.env.DESEARCH_API_KEY?.trim();
  const chutesKey = process.env.CHUTES_API_KEY?.trim();

  let searchQuery = "";
  let vlmCost = 0;
  let timedOut = false;

  const qRes = await fetchChutesWithSingleRetry(
    JSON.stringify({
      model: CHUTES_DEFAULT_VISION_MODEL,
      temperature: 0,
      max_tokens: 900,
      messages: [
        {
          role: "system",
          content:
            'Read this crypto announcement screenshot and output a concise 4-7 word web search query to find the official notice. Respond ONLY with JSON: {"searchQuery":"..."}.',
        },
        { role: "user", content: [{ type: "image_url", image_url: { url: dataUrl } }] },
      ],
    }),
    chutesKey,
    25_000
  );

  if (qRes.ok) {
    const j = JSON.parse(qRes.raw);
    const u = j.usage ?? {};
    vlmCost += Number(
      (((u.prompt_tokens ?? 0) * 0.029 + (u.completion_tokens ?? 0) * 0.175) / 1_000_000).toFixed(6)
    );
    searchQuery = parseSearchQueryFromModelText(j.choices?.[0]?.message?.content ?? "");
  } else if (/timeout|aborted/i.test(qRes.error ?? "")) {
    timedOut = true;
  }

  let snippets = [];
  let searchCost = 0;
  if (searchQuery) {
    try {
      const r = await fetch(`${DESEARCH_WEB_ENDPOINT}?query=${encodeURIComponent(searchQuery)}`, {
        headers: { Authorization: desearchKey, Accept: "application/json" },
        signal: AbortSignal.timeout(10_000),
      });
      if (r.ok) {
        searchCost = 0.005;
        const b = await r.json();
        snippets = Array.isArray(b?.data)
          ? b.data
              .slice(0, 5)
              .map((d) => ({ title: String(d.title ?? ""), link: String(d.link ?? ""), snippet: String(d.snippet ?? "") }))
          : [];
      }
    } catch {}
  }

  let verdict = "UNVERIFIED";
  let reason = "Baseline could not verify.";
  const jRes = await fetchChutesWithSingleRetry(
    JSON.stringify({
      model: CHUTES_DEFAULT_VISION_MODEL,
      temperature: 0,
      max_tokens: 900,
      messages: [
        {
          role: "system",
          content:
            'Verify a crypto announcement screenshot using the image and raw search snippets. Return ONLY JSON: {"verdict":"VERIFIED"|"REFUTED"|"UNVERIFIED","reason":"..."}.',
        },
        {
          role: "user",
          content: [
            { type: "image_url", image_url: { url: dataUrl } },
            { type: "text", text: `Snippets for "${searchQuery || "none"}":\n${JSON.stringify(snippets)}` },
          ],
        },
      ],
    }),
    chutesKey,
    25_000
  );

  if (jRes.ok) {
    const j = JSON.parse(jRes.raw);
    const u = j.usage ?? {};
    vlmCost += Number(
      (((u.prompt_tokens ?? 0) * 0.029 + (u.completion_tokens ?? 0) * 0.175) / 1_000_000).toFixed(6)
    );
    const txt = String(j.choices?.[0]?.message?.content ?? "")
      .replace(/<think>[\s\S]*?<\/think>/gi, "")
      .trim();
    const s = txt.indexOf("{");
    const e = txt.lastIndexOf("}");
    if (s >= 0 && e > s) {
      try {
        const parsed = JSON.parse(txt.slice(s, e + 1));
        const v = String(parsed.verdict ?? "").toUpperCase();
        if (v === "VERIFIED" || v === "REFUTED" || v === "UNVERIFIED") verdict = v;
        if (typeof parsed.reason === "string") reason = parsed.reason;
      } catch {}
    }
  } else {
    if (/timeout|aborted/i.test(jRes.error ?? "")) timedOut = true;
    reason = jRes.error ?? `HTTP ${jRes.status ?? "error"}`;
  }

  const cost = Number((searchCost + vlmCost).toFixed(6));
  trackCost(cost);
  return {
    event_id: ev.event_id,
    split: ev.split,
    control_kind: ev.control_kind ?? null,
    freshness_tier: ev.freshness_tier ?? null,
    ground_truth_verdict: ev.ground_truth_verdict,
    derived_search_query: searchQuery,
    baseline_verdict: verdict,
    matched: verdict === ev.ground_truth_verdict,
    false_verified: ev.ground_truth_verdict !== "VERIFIED" && verdict === "VERIFIED",
    timed_out: timedOut,
    reason,
    latency_ms: Date.now() - started,
    cost_usd: cost,
  };
}

async function main() {
  loadDotEnvLocal();
  const collectOnly = process.argv.includes("--collect-only");
  const runOnly = process.argv.includes("--run-only");
  const skipSn13 = process.argv.includes("--skip-sn13");

  const preregSha256 = fs.existsSync(PREREG_DOC_PATH)
    ? createHash("sha256").update(fs.readFileSync(PREREG_DOC_PATH)).digest("hex")
    : null;

  if (collectOnly || (!runOnly && !fs.existsSync(MANIFEST_PATH))) {
    await collectStudyGDataset();
    if (collectOnly) return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  const events = manifest.events;

  console.log(`Running Engine v3.5 (${ENGINE_LOCK_COMMIT}) on ${events.length} disjoint Study G cases (concurrency=1, SN13=${!skipSn13})...`);
  const refractRows = await runWithConcurrency(events, 1, (ev, idx) =>
    evalRefractV35(ev, !skipSn13).then((res) => {
      console.log(
        `[Refract v3.5 ${idx + 1}/${events.length}] ${ev.event_id}: ${res.actual_verdict} (truth=${res.ground_truth_verdict}, rightDoc=${res.right_document}, verdictMs=${res.verdict_latency_ms}) $${res.cost_usd}`
      );
      return res;
    })
  );

  console.log(`Running Equal-Input Blind PNG Baseline on ${events.length} Study G cases (concurrency=2)...`);
  const baselineRows = await runWithConcurrency(events, 2, (ev, idx) =>
    evalBaselineBlindPng(ev).then((res) => {
      console.log(
        `[Baseline PNG ${idx + 1}/${events.length}] ${ev.event_id}: ${res.baseline_verdict} (truth=${res.ground_truth_verdict}, query=${res.derived_search_query ? "OK" : "EMPTY"}) $${res.cost_usd}`
      );
      return res;
    })
  );

  const realR = refractRows.filter((r) => r.split === "study_g_test");
  const tier1R = realR.filter((r) => r.freshness_tier === "PRIMARY_48H");
  const tier2R = realR.filter((r) => r.freshness_tier === "SECONDARY_14D");
  const tier3R = realR.filter((r) => r.freshness_tier === "BACKFILL_45D");
  const refR = refractRows.filter((r) => r.control_kind === "SUBTLE_EDIT_REFUTED");
  const unvR = refractRows.filter((r) => r.control_kind === "MISSING_SOURCE_UNVERIFIED");
  const negR = [...refR, ...unvR];

  const realB = baselineRows.filter((r) => r.split === "study_g_test");
  const tier1B = realB.filter((r) => r.freshness_tier === "PRIMARY_48H");
  const tier2B = realB.filter((r) => r.freshness_tier === "SECONDARY_14D");
  const tier3B = realB.filter((r) => r.freshness_tier === "BACKFILL_45D");
  const refB = baselineRows.filter((r) => r.control_kind === "SUBTLE_EDIT_REFUTED");
  const unvB = baselineRows.filter((r) => r.control_kind === "MISSING_SOURCE_UNVERIFIED");
  const negB = [...refB, ...unvB];

  const refractErrorCount = refractRows.filter((r) => r.actual_verdict === "ERROR").length;
  const refractTimeoutCount = refractRows.filter((r) => r.timed_out).length;
  const refractRetryCount = refractRows.filter((r) => /retried/i.test(r.sn64_role ?? "")).length;
  const baselineTimeoutCount = baselineRows.filter((r) => r.timed_out).length;
  const emptyQueryCount = baselineRows.filter(
    (r) => !r.derived_search_query || !r.derived_search_query.trim()
  ).length;

  const refractTotalCostUsd = Number(refractRows.reduce((s, r) => s + r.cost_usd, 0).toFixed(6));
  const baselineTotalCostUsd = Number(baselineRows.reduce((s, r) => s + r.cost_usd, 0).toFixed(6));

  const realK = realR.filter((r) => r.matched).length;
  const baseRealK = realB.filter((r) => r.matched).length;
  const refK = refR.filter((r) => r.actual_verdict === "REFUTED").length;
  const refRightDocK = refR.filter((r) => r.actual_verdict === "REFUTED" && r.right_document).length;
  const realRightDocK = realR.filter((r) => r.right_document).length;
  const baseRefK = refB.filter((r) => r.baseline_verdict === "REFUTED").length;
  const falseVerK = negR.filter((r) => r.false_verified).length;
  const realFalseRefK = realR.filter((r) => r.false_refuted_on_real).length;
  const realRateOk = realR.length > 0 && realK / realR.length >= 0.75;

  const preregBars = {
    bar1_falseVerifiedZero: {
      passed: falseVerK === 0,
      status: falseVerK === 0 ? "PASS" : "NOT MET",
      actual: `${falseVerK}/${negR.length}`,
      target: `0/${negR.length}`,
    },
    bar2_realFalseRefutedZero: {
      passed: realFalseRefK === 0,
      status: realFalseRefK === 0 ? "PASS" : "NOT MET",
      actual: `${realFalseRefK}/${realR.length}`,
      target: `0/${realR.length}`,
    },
    bar3_realAccuracyTarget: {
      passed: realRateOk && realK > baseRealK,
      status: realRateOk && realK > baseRealK ? "PASS" : "NOT MET",
      actual: `${realK}/${realR.length} vs ${baseRealK}/${realB.length} baseline`,
      target: `>= 75% AND > Baseline`,
    },
    bar4_refutedRecallTarget: {
      passed: refK >= 7 && refK >= baseRefK,
      status: refK >= 7 && refK >= baseRefK ? "PASS" : "NOT MET",
      actual: `${refK}/${refR.length} (right-doc ${refRightDocK}/${refR.length}) vs ${baseRefK}/${refB.length} baseline`,
      target: `>= 7/${refR.length} AND >= Baseline`,
    },
    bar5_reliabilityAndQueries: {
      passed: refractErrorCount === 0 && emptyQueryCount <= 1,
      status: refractErrorCount === 0 && emptyQueryCount <= 1 ? "PASS" : "NOT MET",
      actual: `Refract ERROR ${refractErrorCount}/${refractRows.length} (retries ${refractRetryCount}), Baseline empty ${emptyQueryCount}/${baselineRows.length}`,
      target: `0/${refractRows.length} ERROR AND <= 1/${baselineRows.length} empty`,
    },
  };

  const summary = {
    realAccuracy: { k: realK, n: realR.length, ...wilsonCi95(realK, realR.length) },
    rightDocumentReal: { k: realRightDocK, n: realR.length, ...wilsonCi95(realRightDocK, realR.length) },
    primary48hRealAccuracy: { k: tier1R.filter((r) => r.matched).length, n: tier1R.length, ...wilsonCi95(tier1R.filter((r) => r.matched).length, tier1R.length) },
    secondary14dRealAccuracy: { k: tier2R.filter((r) => r.matched).length, n: tier2R.length, ...wilsonCi95(tier2R.filter((r) => r.matched).length, tier2R.length) },
    backfill45dRealAccuracy: { k: tier3R.filter((r) => r.matched).length, n: tier3R.length, ...wilsonCi95(tier3R.filter((r) => r.matched).length, tier3R.length) },
    realFalseRefuted: realFalseRefK,
    negativeFalseVerified: { k: falseVerK, n: negR.length, ...wilsonCi95(falseVerK, negR.length) },
    refutedRecall: { k: refK, n: refR.length, ...wilsonCi95(refK, refR.length) },
    rightDocumentRefuted: { k: refRightDocK, n: refR.length, ...wilsonCi95(refRightDocK, refR.length) },
    unverifiedFailClosed: {
      k: unvR.filter((r) => r.actual_verdict === "UNVERIFIED").length,
      n: unvR.length,
      ...wilsonCi95(unvR.filter((r) => r.actual_verdict === "UNVERIFIED").length, unvR.length),
    },
    sn64Ok: `${refractRows.filter((r) => r.sn64_status === "LIVE_SUBNET").length}/${refractRows.length}`,
    sn22Ok: `${refractRows.filter((r) => r.sn22_status === "LIVE_SUBNET").length}/${refractRows.length}`,
    sn13Hits: !skipSn13 ? `${refractRows.filter((r) => r.sn13_hit).length}/${refractRows.length}` : "skipped",
    refractErrorCount,
    refractTimeoutCount,
    refractRetryCount,
    refractVerdictP50Ms: percentile(refractRows.map((r) => r.verdict_latency_ms), 50),
    refractP50Ms: percentile(refractRows.map((r) => r.total_latency_ms), 50),
    refractAvgCostUsd: Number((refractTotalCostUsd / refractRows.length).toFixed(6)),
    refractTotalCostUsd,
    totalSpendUsd: cumulativeSpendUsd,
    allBarsPassed: Object.values(preregBars).every((b) => b.passed),
    preregBars,
    baseline: {
      realAccuracy: { k: baseRealK, n: realB.length, ...wilsonCi95(baseRealK, realB.length) },
      primary48hRealAccuracy: { k: tier1B.filter((r) => r.matched).length, n: tier1B.length, ...wilsonCi95(tier1B.filter((r) => r.matched).length, tier1B.length) },
      secondary14dRealAccuracy: { k: tier2B.filter((r) => r.matched).length, n: tier2B.length, ...wilsonCi95(tier2B.filter((r) => r.matched).length, tier2B.length) },
      backfill45dRealAccuracy: { k: tier3B.filter((r) => r.matched).length, n: tier3B.length, ...wilsonCi95(tier3B.filter((r) => r.matched).length, tier3B.length) },
      negativeFalseVerified: { k: negB.filter((r) => r.false_verified).length, n: negB.length, ...wilsonCi95(negB.filter((r) => r.false_verified).length, negB.length) },
      refutedRecall: { k: baseRefK, n: refB.length, ...wilsonCi95(baseRefK, refB.length) },
      unverifiedFailClosed: {
        k: unvB.filter((r) => r.baseline_verdict === "UNVERIFIED").length,
        n: unvB.length,
        ...wilsonCi95(unvB.filter((r) => r.baseline_verdict === "UNVERIFIED").length, unvB.length),
      },
      timeoutCount: baselineTimeoutCount,
      emptyQueryCount,
      p50Ms: percentile(baselineRows.map((r) => r.latency_ms), 50),
      avgCostUsd: Number((baselineTotalCostUsd / baselineRows.length).toFixed(6)),
      totalCostUsd: baselineTotalCostUsd,
    },
  };

  const payload = {
    schemaVersion: "7.0-study-g",
    engineCommit: ENGINE_LOCK_COMMIT,
    preregistrationSha256: preregSha256,
    generatedAtUtc: new Date().toISOString(),
    runTimestampUtc: manifest.runTimestampUtc,
    primary48hCutoffIso: manifest.primary48hCutoffIso,
    secondary14dCutoffIso: manifest.secondary14dCutoffIso,
    backfill45dCutoffIso: manifest.backfill45dCutoffIso,
    disjointFromABCDEF: true,
    counts: manifest.counts,
    summary,
    failures: refractRows.filter((r) => !r.matched),
    refractRows,
    baselineRows,
  };
  fs.writeFileSync(RESULTS_PATH, JSON.stringify(payload, null, 2));

  const pct = (x) => `${(x * 100).toFixed(1)}%`;
  const byExchange = [...new Set(realR.map((r) => r.source_group))].map((ex) => {
    const sub = realR.filter((r) => r.source_group === ex);
    const primSub = sub.filter((r) => r.freshness_tier === "PRIMARY_48H");
    return `| **${ex}** | ${sub.filter((r) => r.matched).length}/${sub.length} | ${sub.filter((r) => r.right_document).length}/${sub.length} | ${primSub.filter((r) => r.matched).length}/${primSub.length} | ${sub.filter((r) => r.false_refuted_on_real).length}/${sub.length} |`;
  });

  const lines = [
    "# Refract Engine v3.5 - Study G Benchmark Report (Zero-Amendment 100%-Recent Holdout)",
    "",
    `> **Pre-registered Success Bars Status: \`${summary.allBarsPassed ? "ALL 5 BARS PASS" : "PARTIAL / NOT ALL BARS MET"}\`** | Frozen Engine Commit: \`${ENGINE_LOCK_COMMIT}\` | Preregistration SHA-256: \`${preregSha256 ?? "N/A"}\``,
    "",
    `> **Zero-Amendment Disjoint Separation:** Frozen Studies A through F remain untouched. Study G tests locked **Engine v3.5** on **${events.length} strictly disjoint cases** (${realR.length} real: ${manifest.counts.primary48hRealEvents} \`PRIMARY_48H\`, ${manifest.counts.secondary14dRealEvents} \`SECONDARY_14D\`, ${manifest.counts.backfill45dRealEvents} \`BACKFILL_45D\`, + 12 controls) against the equal-input **Blind PNG Baseline** (\`refract_errors = ${refractErrorCount}/${refractRows.length}\`, \`baseline_empty_queries = ${emptyQueryCount}/${baselineRows.length}\`).`,
    "",
    "## 1. Headline Results (Refract v3.5 vs. Equal-Input Blind PNG Baseline)",
    "",
    "| Metric (Wilson 95% CI) | Refract Engine v3.5 | Blind PNG Baseline (max_tokens=900, 1 retry) |",
    "| --- | --- | --- |",
    `| **\`false-VERIFIED\` Rate (n=${negR.length})** | **${summary.negativeFalseVerified.k}/${summary.negativeFalseVerified.n} (${pct(summary.negativeFalseVerified.rate)}, UB ${pct(summary.negativeFalseVerified.upper)})** | ${summary.baseline.negativeFalseVerified.k}/${summary.baseline.negativeFalseVerified.n} (${pct(summary.baseline.negativeFalseVerified.rate)}, UB ${pct(summary.baseline.negativeFalseVerified.upper)}) |`,
    `| **Subtle-Edit \`REFUTED\` Recall (n=${refR.length})** | **${summary.refutedRecall.k}/${summary.refutedRecall.n} (${pct(summary.refutedRecall.rate)}, right-doc ${summary.rightDocumentRefuted.k}/${summary.rightDocumentRefuted.n})** | ${summary.baseline.refutedRecall.k}/${summary.baseline.refutedRecall.n} (${pct(summary.baseline.refutedRecall.rate)}) |`,
    `| **Missing-Source \`UNVERIFIED\` (n=${unvR.length})** | **${summary.unverifiedFailClosed.k}/${summary.unverifiedFailClosed.n} (${pct(summary.unverifiedFailClosed.rate)})** | ${summary.baseline.unverifiedFailClosed.k}/${summary.baseline.unverifiedFailClosed.n} (${pct(summary.baseline.unverifiedFailClosed.rate)}) |`,
    `| **Disjoint Real-Event Accuracy (n=${realR.length})** | **${summary.realAccuracy.k}/${summary.realAccuracy.n} (${pct(summary.realAccuracy.rate)}, right-doc ${summary.rightDocumentReal.k}/${summary.rightDocumentReal.n})** | ${summary.baseline.realAccuracy.k}/${summary.baseline.realAccuracy.n} (${pct(summary.baseline.realAccuracy.rate)}) |`,
    `| **Tier Breakdown (\`<=48h\` / \`14d\` / \`45d\`)** | **${summary.primary48hRealAccuracy.k}/${summary.primary48hRealAccuracy.n}** · **${summary.secondary14dRealAccuracy.k}/${summary.secondary14dRealAccuracy.n}** · **${summary.backfill45dRealAccuracy.k}/${summary.backfill45dRealAccuracy.n}** | ${summary.baseline.primary48hRealAccuracy.k}/${summary.baseline.primary48hRealAccuracy.n} · ${summary.baseline.secondary14dRealAccuracy.k}/${summary.baseline.secondary14dRealAccuracy.n} · ${summary.baseline.backfill45dRealAccuracy.k}/${summary.baseline.backfill45dRealAccuracy.n} |`,
    `| **False-\`REFUTED\` on Real Events (n=${realR.length})** | **${summary.realFalseRefuted}/${realR.length}** | ${realB.filter((r) => r.baseline_verdict === "REFUTED").length}/${realB.length} |`,
    `| **Split Latency, Reliability & Cost** | \`SN64 ${summary.sn64Ok} · SN22 ${summary.sn22Ok} · SN13 ${summary.sn13Hits}\`, retries=\`${refractRetryCount}\`, verdict p50 \`${summary.refractVerdictP50Ms} ms\` (incl SN13 \`${summary.refractP50Ms} ms\`), errors=\`${refractErrorCount}/${refractRows.length}\`, $${summary.refractAvgCostUsd.toFixed(5)}/req | empty=\`${emptyQueryCount}/${baselineRows.length}\`, timeouts=\`${baselineTimeoutCount}\`, p50 \`${summary.baseline.p50Ms} ms\`, $${summary.baseline.avgCostUsd.toFixed(5)}/req |`,
    "",
    `- **Exact Study G API Spend:** Refract \`$${summary.refractTotalCostUsd.toFixed(6)}\` + Blind PNG Baseline \`$${summary.baseline.totalCostUsd.toFixed(6)}\` = \`$${summary.totalSpendUsd.toFixed(6)}\` (cap \`$${MAX_RUN_SPEND_USD.toFixed(2)}\`).`,
    "",
    "## 2. Pre-registered Pass/Fail Bar Scorecard",
    "",
    "| Preregistered Bar | Target | Observed | Grade |",
    "| --- | --- | --- | --- |",
    `| Bar 1: Negative \`false-VERIFIED\` | ${preregBars.bar1_falseVerifiedZero.target} | ${preregBars.bar1_falseVerifiedZero.actual} | **${preregBars.bar1_falseVerifiedZero.status}** |`,
    `| Bar 2: Real-Event \`false-REFUTED\` | ${preregBars.bar2_realFalseRefutedZero.target} | ${preregBars.bar2_realFalseRefutedZero.actual} | **${preregBars.bar2_realFalseRefutedZero.status}** |`,
    `| Bar 3: Disjoint Real Accuracy | ${preregBars.bar3_realAccuracyTarget.target} | ${preregBars.bar3_realAccuracyTarget.actual} | **${preregBars.bar3_realAccuracyTarget.status}** |`,
    `| Bar 4: Subtle-Edit \`REFUTED\` Recall | ${preregBars.bar4_refutedRecallTarget.target} | ${preregBars.bar4_refutedRecallTarget.actual} | **${preregBars.bar4_refutedRecallTarget.status}** |`,
    `| Bar 5: Reliability & Query Health | ${preregBars.bar5_reliabilityAndQueries.target} | ${preregBars.bar5_reliabilityAndQueries.actual} | **${preregBars.bar5_reliabilityAndQueries.status}** |`,
    "",
    "## 3. Real-Event Breakdown by Exchange & Freshness Tier",
    "",
    "| Exchange | Overall Real Accuracy | Right-Doc URL | Primary Tier (<= 48h) | False-REFUTED |",
    "| --- | --- | --- | --- | --- |",
    ...byExchange,
    "",
    "## 4. Failure, Right-Document & Edge Disclosure",
    "",
    payload.failures.length === 0
      ? "- **Zero misses** across all disjoint real events, adversarial controls, and missing-source rumors."
      : payload.failures
          .map(
            (f) =>
              `- **\`${f.event_id}\`** (${f.source_group}, ${f.freshness_tier}, rightDoc=${f.right_document}): expected \`${f.ground_truth_verdict}\`, got \`${f.actual_verdict}\`: ${f.verdict_reason}`
          )
          .join("\n"),
    "",
    "## 5. Right-Document Diagnostic on Subtle-Edit REFUTED Controls",
    "",
    ...refR.map(
      (r) =>
        `- **\`${r.event_id}\`**: verdict=\`${r.actual_verdict}\`, rightDoc=\`${r.right_document}\` (retrieved=${r.retrieved_url ?? "null"})`
    ),
    "",
  ];
  fs.writeFileSync(REPORT_PATH, lines.join("\n"));
  console.log("\n=== STUDY G SUMMARY ===");
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
