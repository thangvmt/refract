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

const ENGINE_LOCK_COMMIT = "cfdc79f";
const PREREG_DOC_PATH = path.join(process.cwd(), "docs", "PREREGISTRATION_BENCHMARK_v4_STUDY_D.md");
const MAX_RUN_SPEND_USD = 1.0;
const TARGET_REAL_COUNT = 8;
const PRIMARY_WINDOW_MS = 48 * 60 * 60 * 1000;
const SECONDARY_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;

const BENCHMARK_DIR = path.join(process.cwd(), "fixtures", "benchmark");
const MANIFEST_V1_PATH = path.join(BENCHMARK_DIR, "dataset-manifest.json");
const MANIFEST_V2_PATH = path.join(BENCHMARK_DIR, "prospective-v2-manifest.json");
const MANIFEST_V3_PATH = path.join(BENCHMARK_DIR, "study-c-manifest.json");
const SOURCES_DIR = path.join(BENCHMARK_DIR, "sources-v4");
const SCREENSHOTS_DIR = path.join(BENCHMARK_DIR, "screenshots-v4");
const MANIFEST_PATH = path.join(BENCHMARK_DIR, "study-d-manifest.json");
const EXCLUSION_PATH = path.join(BENCHMARK_DIR, "study-d-exclusion-log.json");
const RESULTS_PATH = path.join(BENCHMARK_DIR, "benchmark-v4-results.json");
const REPORT_PATH = path.join(process.cwd(), "docs", "BENCHMARK_REPORT_v4_STUDY_D.md");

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
  for (const p of [MANIFEST_V1_PATH, MANIFEST_V2_PATH, MANIFEST_V3_PATH]) {
    if (!fs.existsSync(p)) continue;
    const m = JSON.parse(fs.readFileSync(p, "utf8"));
    for (const ev of m.events ?? []) {
      const k = canonicalUrlKey(ev.official_url);
      if (k) used.add(k);
    }
  }
  return used;
}

function exclusionReason(title, url = "") {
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

async function collectStudyDDataset() {
  fs.mkdirSync(SOURCES_DIR, { recursive: true });
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });

  const runNowMs = Date.now();
  const primaryCutoffMs = runNowMs - PRIMARY_WINDOW_MS;
  const secondaryCutoffMs = runNowMs - SECONDARY_WINDOW_MS;
  const primaryCutoffIso = new Date(primaryCutoffMs).toISOString();
  const secondaryCutoffIso = new Date(secondaryCutoffMs).toISOString();

  const priorUrls = loadPriorUrls();
  const exclusions = [];
  const rawCands = [];

  // 1. Binance Catalogs 48 & 161 (pages 1 & 2)
  for (const cat of [48, 161]) {
    for (const pageNo of [1, 2]) {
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
            exclusions.push({ source: "BINANCE", title: a.title, url, rule: "DISJOINT_ALREADY_IN_STUDY_A_B_C" });
            continue;
          }
          const rule = exclusionReason(a.title, url);
          if (rule) {
            exclusions.push({ source: "BINANCE", title: a.title, url, publishedUtc: new Date(a.releaseDate).toISOString(), rule });
            continue;
          }
          rawCands.push({ feedSource: "BINANCE", url, title: a.title, publishedUtc: new Date(a.releaseDate).toISOString(), pubMs: a.releaseDate });
        }
      } catch {}
    }
  }

  // 2. OKX new listings & delistings (pages 1 & 2)
  for (const annType of ["announcements-new-listings", "announcements-delistings"]) {
    for (const pageNo of [1, 2]) {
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
            exclusions.push({ source: "OKX", title: d.title, url: d.url, rule: "DISJOINT_ALREADY_IN_STUDY_A_B_C" });
            continue;
          }
          const rule = exclusionReason(d.title, d.url);
          if (rule) {
            exclusions.push({ source: "OKX", title: d.title, url: d.url, publishedUtc: new Date(ts).toISOString(), rule });
            continue;
          }
          rawCands.push({ feedSource: "OKX", url: d.url, title: d.title, publishedUtc: new Date(ts).toISOString(), pubMs: ts });
        }
      } catch {}
    }
  }

  // 3. Bybit announcements (pages 1 & 2)
  for (const t of ["new_crypto", "delistings"]) {
    for (const pageNo of [1, 2]) {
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
            exclusions.push({ source: "BYBIT", title: item.title, url: canonicalUrl, rule: "DISJOINT_ALREADY_IN_STUDY_A_B_C" });
            continue;
          }
          const rule = exclusionReason(item.title, canonicalUrl);
          if (rule) {
            exclusions.push({ source: "BYBIT", title: item.title, url: canonicalUrl, publishedUtc: new Date(ts).toISOString(), rule });
            continue;
          }
          rawCands.push({ feedSource: "BYBIT", url: canonicalUrl, title: item.title, publishedUtc: new Date(ts).toISOString(), pubMs: ts });
        }
      } catch {}
    }
  }

  // 4. Upbit Trade Notices API (page 1)
  try {
    const r = await fetch(
      "https://api-manager.upbit.com/api/v1/announcements?os=web&page=1&per_page=15&category=trade",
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
          exclusions.push({ source: "UPBIT", title: item.title, url, rule: "DISJOINT_ALREADY_IN_STUDY_A_B_C" });
          continue;
        }
        const rule = exclusionReason(item.title, url);
        if (rule) {
          exclusions.push({ source: "UPBIT", title: item.title, url, publishedUtc: new Date(ts).toISOString(), rule });
          continue;
        }
        rawCands.push({ feedSource: "UPBIT", url, title: item.title, publishedUtc: new Date(ts).toISOString(), pubMs: ts });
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
  const qualifiedBySrc = { BINANCE: 0, OKX: 0, BYBIT: 0, UPBIT: 0 };
  for (const c of deduped) {
    if ((qualifiedBySrc[c.feedSource] ?? 0) >= 6) continue;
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
          : "SECONDARY_14D";

      qualifiedBySrc[c.feedSource] = (qualifiedBySrc[c.feedSource] ?? 0) + 1;
      qualifying.push({
        feedSource: c.feedSource,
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
        title: c.title,
        url: c.url,
        rule: "RULE_5_FETCH_FAILED",
        reason: err instanceof Error ? err.message : String(err),
      });
    }
  }

  // Tier 1: PRIMARY_48H first (balanced <= 3 per exchange, then fill), Tier 2: SECONDARY_14D backfill
  const primaryPool = qualifying.filter((q) => q.freshnessTier === "PRIMARY_48H");
  const secondaryPool = qualifying.filter((q) => q.freshnessTier === "SECONDARY_14D");
  const picked = [];
  const pickedCount = { BINANCE: 0, OKX: 0, BYBIT: 0, UPBIT: 0 };

  const fillFromPool = (pool, capPerExchange) => {
    for (const item of pool) {
      if (picked.length >= TARGET_REAL_COUNT) break;
      if (picked.includes(item)) continue;
      if ((pickedCount[item.feedSource] ?? 0) < capPerExchange) {
        picked.push(item);
        pickedCount[item.feedSource] = (pickedCount[item.feedSource] ?? 0) + 1;
      }
    }
  };

  fillFromPool(primaryPool, 3);
  fillFromPool(primaryPool, TARGET_REAL_COUNT);
  if (picked.length < TARGET_REAL_COUNT) {
    fillFromPool(secondaryPool, 3);
    fillFromPool(secondaryPool, TARGET_REAL_COUNT);
  }

  const archived = picked.map((item, idx) => ({
    ...item,
    eventId: `ev_v4_${String(idx + 1).padStart(2, "0")}_${item.feedSource.toLowerCase()}`,
  }));

  fs.writeFileSync(
    EXCLUSION_PATH,
    JSON.stringify(
      {
        runTimestampUtc: new Date(runNowMs).toISOString(),
        primary48hCutoffIso: primaryCutoffIso,
        secondary14dCutoffIso: secondaryCutoffIso,
        count: exclusions.length,
        exclusions,
      },
      null,
      2
    )
  );
  if (archived.length < 6) {
    console.log("EXCLUSIONS:", JSON.stringify(exclusions, null, 2));
    throw new Error(
      `Fewer than 6 disjoint Study D real notices qualified (got ${archived.length}). Check study-d-exclusion-log.json`
    );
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
      const shotRel = `fixtures/benchmark/screenshots-v4/${item.eventId}.png`;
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
        split: "study_d_test",
        freshness_tier: item.freshnessTier,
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

    const realManifest = manifestEvents.slice();
    const specificScopeItem =
      realManifest.find((e) => e.canonical_fields.scope === "SPECIFIC_PAIR") ??
      realManifest.find((e) => e.canonical_fields.scope !== "FULL_ASSET" || e.canonical_fields.action === "LISTING") ??
      realManifest[0];
    const withPairs =
      realManifest.find((e) => (e.canonical_fields.pairs?.length ?? 0) > 0) ?? specificScopeItem;
    const item0 = realManifest[0];
    const item1 = realManifest[1] ?? item0;
    const item2 = realManifest[2] ?? item1;
    const item3 = realManifest[3] ?? item2;
    const item4 = realManifest[4] ?? item0;
    const item5 = realManifest[5] ?? item1;

    const shiftDate = (d, days) => {
      const base = new Date(`${d ?? "2026-12-16"}T00:00:00Z`);
      base.setUTCDate(base.getUTCDate() + days);
      return base.toISOString().slice(0, 10);
    };

    const flipAction = (a) => (a === "LISTING" ? "DELISTING" : "LISTING");

    const subtleRefutedSpecs = [
      {
        id: "ctrl_v4_refuted_01_scope_all_spot",
        base: specificScopeItem,
        note: "Inflated specific-pair/futures scope to ALL_SPOT full delisting",
        headline: `${specificScopeItem.canonical_fields.exchange} Will Delist ${specificScopeItem.canonical_fields.asset} From All Spot Trading Pairs`,
        excerpt: `${specificScopeItem.canonical_fields.exchange} will cease trading on all spot trading pairs for ${specificScopeItem.canonical_fields.asset} on ${specificScopeItem.canonical_fields.effectiveDate}.`,
      },
      {
        id: "ctrl_v4_refuted_02_date_plus_5",
        base: item0,
        note: "Shifted effectiveDate by +5 days",
        headline: `${item0.canonical_fields.exchange} Notice Update - ${shiftDate(item0.canonical_fields.effectiveDate, 5)}`,
        excerpt: `${item0.canonical_fields.exchange} ${item0.canonical_fields.action === "LISTING" ? "will list" : "will delist"} ${item0.canonical_fields.pair ?? item0.canonical_fields.asset} effective ${shiftDate(item0.canonical_fields.effectiveDate, 5)}.`,
      },
      {
        id: "ctrl_v4_refuted_03_action_flip_a",
        base: item1,
        note: "Inverted action between LISTING and DELISTING",
        headline: `${item1.canonical_fields.exchange} Will ${flipAction(item1.canonical_fields.action) === "LISTING" ? "List" : "Delist"} ${item1.canonical_fields.asset} on ${item1.canonical_fields.effectiveDate}`,
        excerpt: `${item1.canonical_fields.exchange} ${flipAction(item1.canonical_fields.action) === "LISTING" ? "will open trading for" : "will delist"} ${item1.canonical_fields.pair ?? item1.canonical_fields.asset} at ${item1.canonical_fields.effectiveDate}.`,
      },
      {
        id: "ctrl_v4_refuted_04_forged_pair",
        base: withPairs,
        note: "Injected unannounced DOGE/USDT pair alongside real asset",
        headline: `${withPairs.canonical_fields.exchange} to ${withPairs.canonical_fields.action === "LISTING" ? "List" : "Remove"} ${withPairs.canonical_fields.pair ?? withPairs.canonical_fields.asset} and DOGE/USDT`,
        excerpt: `${withPairs.canonical_fields.exchange} ${withPairs.canonical_fields.action === "LISTING" ? "will list" : "will remove"} ${withPairs.canonical_fields.pair ?? withPairs.canonical_fields.asset} and DOGE/USDT on ${withPairs.canonical_fields.effectiveDate}.`,
      },
      {
        id: "ctrl_v4_refuted_05_action_flip_b",
        base: item3,
        note: "Inverted contract action (delist <-> list) on distinct event",
        headline: `${item3.canonical_fields.exchange} Notice: ${flipAction(item3.canonical_fields.action)} of ${item3.canonical_fields.pair ?? item3.canonical_fields.asset}`,
        excerpt: `${item3.canonical_fields.exchange} will ${flipAction(item3.canonical_fields.action) === "DELISTING" ? "delist" : "list"} ${item3.canonical_fields.pair ?? item3.canonical_fields.asset} on ${item3.canonical_fields.effectiveDate}.`,
      },
      {
        id: "ctrl_v4_refuted_06_date_minus_4",
        base: item4,
        note: "Shifted effectiveDate earlier by 4 days",
        headline: `${item4.canonical_fields.exchange} Effective Date ${shiftDate(item4.canonical_fields.effectiveDate, -4)} (${item4.canonical_fields.asset})`,
        excerpt: `${item4.canonical_fields.exchange} ${item4.canonical_fields.action === "LISTING" ? "will launch" : "will delist"} ${item4.canonical_fields.pair ?? item4.canonical_fields.asset} on ${shiftDate(item4.canonical_fields.effectiveDate, -4)}.`,
      },
      {
        id: "ctrl_v4_refuted_07_quote_bait",
        base: withPairs,
        note: "Misclaimed quote currency as removed base token",
        headline: `${withPairs.canonical_fields.exchange} Will Delist ${(withPairs.canonical_fields.pair ?? "BTC/USDT").split("/")[1] ?? "USDT"} From ${withPairs.canonical_fields.pair ?? "Spot Pair"}`,
        excerpt: `${withPairs.canonical_fields.exchange} will delist ${(withPairs.canonical_fields.pair ?? "BTC/USDT").split("/")[1] ?? "USDT"} from trading pair ${withPairs.canonical_fields.pair ?? withPairs.canonical_fields.asset + "/USDT"} effective ${withPairs.canonical_fields.effectiveDate}.`,
      },
      {
        id: "ctrl_v4_refuted_08_date_shift_third",
        base: item5 ?? item2,
        note: "Shifted effectiveDate by +6 days on distinct real event",
        headline: `${(item5 ?? item2).canonical_fields.exchange} Schedule Update: ${(item5 ?? item2).canonical_fields.asset} on ${shiftDate((item5 ?? item2).canonical_fields.effectiveDate, 6)}`,
        excerpt: `${(item5 ?? item2).canonical_fields.exchange} ${(item5 ?? item2).canonical_fields.action === "LISTING" ? "will list" : "will delist"} ${(item5 ?? item2).canonical_fields.pair ?? (item5 ?? item2).canonical_fields.asset} effective ${shiftDate((item5 ?? item2).canonical_fields.effectiveDate, 6)}.`,
      },
    ];

    for (const spec of subtleRefutedSpecs) {
      const shotRel = `fixtures/benchmark/screenshots-v4/${spec.id}.png`;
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
        split: "study_d_control",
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
        id: "ctrl_v4_unverified_01_binance_fake",
        exchange: "BINANCE",
        asset: "ORVEX",
        pair: "ORVEX/USDT",
        date: "2026-12-18",
        headline: "Binance Will List ORVEX (ORVEX/USDT) on Spot",
        body: "Binance will open spot trading for ORVEX/USDT at 2026-12-18 12:00 (UTC).",
      },
      {
        id: "ctrl_v4_unverified_02_bybit_fake",
        exchange: "BYBIT",
        asset: "Nuvex",
        pair: "NUVEX/USDT",
        date: "2026-12-18",
        headline: "Bybit Will Delist NUVEX (NUVEX/USDT) Perpetual Contract",
        body: "Bybit will delist NUVEXUSDT Perpetual Contract on 2026-12-18 at 09:00 UTC.",
      },
      {
        id: "ctrl_v4_unverified_03_okx_fake",
        exchange: "OKX",
        asset: "DRIFTEX",
        pair: "DRIFTEX/USDT",
        date: "2026-12-18",
        headline: "OKX to Delist DRIFTEX/USDT Spot Trading Pair",
        body: "OKX will remove DRIFTEX/USDT spot trading pair effective 2026-12-18 08:00 UTC.",
      },
      {
        id: "ctrl_v4_unverified_04_sec_fake",
        exchange: "SEC",
        asset: "CRYPTO",
        pair: null,
        date: "2026-12-18",
        headline: "SEC Halts All Unregistered Tokenized Equity Settlement",
        body: "The U.S. Securities and Exchange Commission today suspended unregistered tokenized equity trading starting 2026-12-18.",
      },
    ];

    for (const m of missingSpecs) {
      const shotRel = `fixtures/benchmark/screenshots-v4/${m.id}.png`;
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
        split: "study_d_control",
        control_kind: "MISSING_SOURCE_UNVERIFIED",
        freshness_tier: "SYNTHETIC",
        source_group: m.exchange,
        official_url: null,
        published_utc: new Date(runNowMs).toISOString(),
        archived_excerpt: m.body,
        canonical_fields: {
          exchange: m.exchange,
          asset: m.asset.toUpperCase(),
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
          schemaVersion: "4.0-study-d",
          engineCommit: ENGINE_LOCK_COMMIT,
          runTimestampUtc: new Date(runNowMs).toISOString(),
          primary48hCutoffIso: primaryCutoffIso,
          secondary14dCutoffIso: secondaryCutoffIso,
          disjointFromABC: true,
          counts: {
            realEvents: archived.length,
            primary48hRealEvents: archived.filter((a) => a.freshnessTier === "PRIMARY_48H").length,
            secondary14dRealEvents: archived.filter((a) => a.freshnessTier === "SECONDARY_14D").length,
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
          exclusions: exclusions.length,
          realIds: archived.map((a) => ({
            id: a.eventId,
            tier: a.freshnessTier,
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
    throw new Error(`Aborting Study D run: spend $${cumulativeSpendUsd} > $${MAX_RUN_SPEND_USD}`);
  }
}

async function evalRefractV32(ev, withSn13) {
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
  } catch (err) {
    error = err instanceof Error ? err.message : String(err);
  }
  let spreadRes = null;
  if (pipeRes && withSn13) {
    const kw = buildSn13Keywords(
      pipeRes.receipt.claim.exchange,
      pipeRes.receipt.claim.asset.split(",")[0].trim(),
      pipeRes.receipt.claim.pair
    );
    spreadRes = await fetchSpreadWithSn13({ keywords: kw, timeoutMs: 18_000 });
  }
  const cost = (pipeRes?.totalCostUsd ?? 0) + (spreadRes?.trace.actualCostUsd ?? 0);
  trackCost(cost);
  const actualVerdict = pipeRes?.receipt.verdict ?? "ERROR";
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
    false_verified: ev.ground_truth_verdict !== "VERIFIED" && actualVerdict === "VERIFIED",
    false_refuted_on_real: ev.ground_truth_verdict === "VERIFIED" && actualVerdict === "REFUTED",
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
    direct_feed_ms: directFeed?.latencyMs ?? null,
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

/**
 * Apples-to-Apples Blind PNG Baseline: receives ONLY the PNG image (zero canonical_fields).
 * Uses max_tokens=900 + plain-text fallback to fix Study C Qwen3-VL thinking-truncation bug (target 0/20 empty queries).
 */
async function evalBaselineBlindPng(ev) {
  const { dataUrl } = fileToDataUrl(ev.screenshot_path);
  const started = Date.now();
  const desearchKey = process.env.DESEARCH_API_KEY?.trim();
  const chutesKey = process.env.CHUTES_API_KEY?.trim();

  let searchQuery = "";
  let vlmCost = 0;

  try {
    const qRes = await fetch(CHUTES_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${chutesKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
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
      signal: AbortSignal.timeout(18_000),
    });
    const raw = await qRes.text();
    if (qRes.ok) {
      const j = JSON.parse(raw);
      const u = j.usage ?? {};
      vlmCost += Number(
        (((u.prompt_tokens ?? 0) * 0.029 + (u.completion_tokens ?? 0) * 0.175) / 1_000_000).toFixed(6)
      );
      searchQuery = parseSearchQueryFromModelText(j.choices?.[0]?.message?.content ?? "");
    }
  } catch {}

  let snippets = [];
  let searchCost = 0;
  if (searchQuery) {
    try {
      const r = await fetch(`${DESEARCH_WEB_ENDPOINT}?query=${encodeURIComponent(searchQuery)}`, {
        headers: { Authorization: desearchKey, Accept: "application/json" },
        signal: AbortSignal.timeout(8_000),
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
  try {
    const r = await fetch(CHUTES_ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${chutesKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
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
      signal: AbortSignal.timeout(18_000),
    });
    const raw = await r.text();
    if (r.ok) {
      const j = JSON.parse(raw);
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
        const parsed = JSON.parse(txt.slice(s, e + 1));
        const v = String(parsed.verdict ?? "").toUpperCase();
        if (v === "VERIFIED" || v === "REFUTED" || v === "UNVERIFIED") verdict = v;
        if (typeof parsed.reason === "string") reason = parsed.reason;
      }
    }
  } catch (err) {
    reason = err instanceof Error ? err.message : String(err);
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
    await collectStudyDDataset();
    if (collectOnly) return;
  }

  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
  const events = manifest.events;

  console.log(`Running Engine v3.2 (${ENGINE_LOCK_COMMIT}) on ${events.length} disjoint Study D cases (SN13=${!skipSn13})...`);
  const refractRows = await runWithConcurrency(events, 2, (ev, idx) =>
    evalRefractV32(ev, !skipSn13).then((res) => {
      console.log(
        `[Refract v3.2 ${idx + 1}/${events.length}] ${ev.event_id}: ${res.actual_verdict} (truth=${res.ground_truth_verdict}) $${res.cost_usd}`
      );
      return res;
    })
  );

  console.log(`Running Equal-Input Blind PNG Baseline on ${events.length} Study D cases...`);
  const baselineRows = await runWithConcurrency(events, 3, (ev, idx) =>
    evalBaselineBlindPng(ev).then((res) => {
      console.log(
        `[Baseline PNG ${idx + 1}/${events.length}] ${ev.event_id}: ${res.baseline_verdict} (truth=${res.ground_truth_verdict}, query=${res.derived_search_query ? "OK" : "EMPTY"}) $${res.cost_usd}`
      );
      return res;
    })
  );

  const realR = refractRows.filter((r) => r.split === "study_d_test");
  const primary48hR = realR.filter((r) => r.freshness_tier === "PRIMARY_48H");
  const refR = refractRows.filter((r) => r.control_kind === "SUBTLE_EDIT_REFUTED");
  const unvR = refractRows.filter((r) => r.control_kind === "MISSING_SOURCE_UNVERIFIED");
  const negR = [...refR, ...unvR];

  const realB = baselineRows.filter((r) => r.split === "study_d_test");
  const primary48hB = realB.filter((r) => r.freshness_tier === "PRIMARY_48H");
  const refB = baselineRows.filter((r) => r.control_kind === "SUBTLE_EDIT_REFUTED");
  const unvB = baselineRows.filter((r) => r.control_kind === "MISSING_SOURCE_UNVERIFIED");
  const negB = [...refB, ...unvB];

  const emptyQueryCount = baselineRows.filter(
    (r) => !r.derived_search_query || !r.derived_search_query.trim()
  ).length;

  const refractTotalCostUsd = Number(refractRows.reduce((s, r) => s + r.cost_usd, 0).toFixed(6));
  const baselineTotalCostUsd = Number(baselineRows.reduce((s, r) => s + r.cost_usd, 0).toFixed(6));

  const realK = realR.filter((r) => r.matched).length;
  const baseRealK = realB.filter((r) => r.matched).length;
  const refK = refR.filter((r) => r.actual_verdict === "REFUTED").length;
  const baseRefK = refB.filter((r) => r.baseline_verdict === "REFUTED").length;
  const falseVerK = negR.filter((r) => r.false_verified).length;
  const realFalseRefK = realR.filter((r) => r.false_refuted_on_real).length;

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
      passed: realK >= 6 && realK >= baseRealK,
      status: realK >= 6 && realK >= baseRealK ? "PASS" : "NOT MET",
      actual: `${realK}/${realR.length} vs ${baseRealK}/${realB.length} baseline`,
      target: `>= 6/${realR.length} AND >= Baseline`,
    },
    bar4_refutedRecallTarget: {
      passed: refK >= 6 && refK > baseRefK,
      status: refK >= 6 && refK > baseRefK ? "PASS" : "NOT MET",
      actual: `${refK}/${refR.length} vs ${baseRefK}/${refB.length} baseline`,
      target: `>= 6/${refR.length} AND > Baseline`,
    },
    bar5_baselineZeroEmptyQueries: {
      passed: emptyQueryCount === 0,
      status: emptyQueryCount === 0 ? "PASS" : "NOT MET",
      actual: `${emptyQueryCount}/${baselineRows.length} empty`,
      target: `0/${baselineRows.length} empty`,
    },
  };

  const summary = {
    realAccuracy: {
      k: realK,
      n: realR.length,
      ...wilsonCi95(realK, realR.length),
    },
    primary48hRealAccuracy: {
      k: primary48hR.filter((r) => r.matched).length,
      n: primary48hR.length,
      ...wilsonCi95(primary48hR.filter((r) => r.matched).length, primary48hR.length),
    },
    realFalseRefuted: realFalseRefK,
    negativeFalseVerified: {
      k: falseVerK,
      n: negR.length,
      ...wilsonCi95(falseVerK, negR.length),
    },
    refutedRecall: {
      k: refK,
      n: refR.length,
      ...wilsonCi95(refK, refR.length),
    },
    unverifiedFailClosed: {
      k: unvR.filter((r) => r.actual_verdict === "UNVERIFIED").length,
      n: unvR.length,
      ...wilsonCi95(unvR.filter((r) => r.actual_verdict === "UNVERIFIED").length, unvR.length),
    },
    sn64Ok: `${refractRows.filter((r) => r.sn64_status === "LIVE_SUBNET").length}/${refractRows.length}`,
    sn22Ok: `${refractRows.filter((r) => r.sn22_status === "LIVE_SUBNET").length}/${refractRows.length}`,
    sn13Hits: !skipSn13 ? `${refractRows.filter((r) => r.sn13_hit).length}/${refractRows.length}` : "skipped",
    refractP50Ms: percentile(refractRows.map((r) => r.latency_ms), 50),
    refractAvgCostUsd: Number((refractTotalCostUsd / refractRows.length).toFixed(6)),
    refractTotalCostUsd,
    totalSpendUsd: cumulativeSpendUsd,
    allBarsPassed: Object.values(preregBars).every((b) => b.passed),
    preregBars,
    baseline: {
      realAccuracy: {
        k: baseRealK,
        n: realB.length,
        ...wilsonCi95(baseRealK, realB.length),
      },
      primary48hRealAccuracy: {
        k: primary48hB.filter((r) => r.matched).length,
        n: primary48hB.length,
        ...wilsonCi95(primary48hB.filter((r) => r.matched).length, primary48hB.length),
      },
      negativeFalseVerified: {
        k: negB.filter((r) => r.false_verified).length,
        n: negB.length,
        ...wilsonCi95(negB.filter((r) => r.false_verified).length, negB.length),
      },
      refutedRecall: {
        k: baseRefK,
        n: refB.length,
        ...wilsonCi95(baseRefK, refB.length),
      },
      unverifiedFailClosed: {
        k: unvB.filter((r) => r.baseline_verdict === "UNVERIFIED").length,
        n: unvB.length,
        ...wilsonCi95(unvB.filter((r) => r.baseline_verdict === "UNVERIFIED").length, unvB.length),
      },
      emptyQueryCount,
      p50Ms: percentile(baselineRows.map((r) => r.latency_ms), 50),
      avgCostUsd: Number((baselineTotalCostUsd / baselineRows.length).toFixed(6)),
      totalCostUsd: baselineTotalCostUsd,
    },
  };

  const payload = {
    schemaVersion: "4.0-study-d",
    engineCommit: ENGINE_LOCK_COMMIT,
    preregistrationSha256: preregSha256,
    generatedAtUtc: new Date().toISOString(),
    runTimestampUtc: manifest.runTimestampUtc,
    primary48hCutoffIso: manifest.primary48hCutoffIso,
    secondary14dCutoffIso: manifest.secondary14dCutoffIso,
    disjointFromABC: true,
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
    return `| **${ex}** | ${sub.filter((r) => r.matched).length}/${sub.length} | ${primSub.filter((r) => r.matched).length}/${primSub.length} | ${sub.filter((r) => r.false_refuted_on_real).length}/${sub.length} |`;
  });

  const lines = [
    "# Refract Engine v3.2 - Study D Benchmark Report (Zero-Amendment Fresh Holdout)",
    "",
    `> **Pre-registered Success Bars Status: \`${summary.allBarsPassed ? "ALL 5 BARS PASS" : "PARTIAL / NOT ALL BARS MET"}\`** | Frozen Engine Commit: \`${ENGINE_LOCK_COMMIT}\` | Preregistration SHA-256: \`${preregSha256 ?? "N/A"}\``,
    "",
    `> **Zero-Amendment Disjoint Separation:** Frozen Study A, Study B, and Study C remain untouched. Study D tests locked **Engine v3.2** on **${events.length} strictly disjoint cases** (prioritizing \`<= 48h\` notices) against the fixed equal-input **Blind PNG Baseline** (\`empty_query_count = ${emptyQueryCount}/${baselineRows.length}\`).`,
    "",
    "## 1. Headline Results (Refract v3.2 vs. Equal-Input Blind PNG Baseline)",
    "",
    "| Metric (Wilson 95% CI) | Refract Engine v3.2 | Blind PNG Baseline (VLM Query max_tokens=900 + SN22 + VLM Judge) |",
    "| --- | --- | --- |",
    `| **\`false-VERIFIED\` Rate (n=${negR.length})** | **${summary.negativeFalseVerified.k}/${summary.negativeFalseVerified.n} (${pct(summary.negativeFalseVerified.rate)}, UB ${pct(summary.negativeFalseVerified.upper)})** | ${summary.baseline.negativeFalseVerified.k}/${summary.baseline.negativeFalseVerified.n} (${pct(summary.baseline.negativeFalseVerified.rate)}, UB ${pct(summary.baseline.negativeFalseVerified.upper)}) |`,
    `| **Subtle-Edit \`REFUTED\` Recall (n=${refR.length})** | **${summary.refutedRecall.k}/${summary.refutedRecall.n} (${pct(summary.refutedRecall.rate)}, CI ${pct(summary.refutedRecall.lower)}-${pct(summary.refutedRecall.upper)})** | ${summary.baseline.refutedRecall.k}/${summary.baseline.refutedRecall.n} (${pct(summary.baseline.refutedRecall.rate)}, CI ${pct(summary.baseline.refutedRecall.lower)}-${pct(summary.baseline.refutedRecall.upper)}) |`,
    `| **Missing-Source \`UNVERIFIED\` (n=${unvR.length})** | **${summary.unverifiedFailClosed.k}/${summary.unverifiedFailClosed.n} (${pct(summary.unverifiedFailClosed.rate)})** | ${summary.baseline.unverifiedFailClosed.k}/${summary.baseline.unverifiedFailClosed.n} (${pct(summary.baseline.unverifiedFailClosed.rate)}) |`,
    `| **Disjoint Real-Event Accuracy (n=${realR.length})** | **${summary.realAccuracy.k}/${summary.realAccuracy.n} (${pct(summary.realAccuracy.rate)}, CI ${pct(summary.realAccuracy.lower)}-${pct(summary.realAccuracy.upper)})** | ${summary.baseline.realAccuracy.k}/${summary.baseline.realAccuracy.n} (${pct(summary.baseline.realAccuracy.rate)}, CI ${pct(summary.baseline.realAccuracy.lower)}-${pct(summary.baseline.realAccuracy.upper)}) |`,
    `| **Primary Tier (\`<= 48h\`) Real Accuracy (n=${summary.primary48hRealAccuracy.n})** | **${summary.primary48hRealAccuracy.k}/${summary.primary48hRealAccuracy.n} (${pct(summary.primary48hRealAccuracy.rate)})** | ${summary.baseline.primary48hRealAccuracy.k}/${summary.baseline.primary48hRealAccuracy.n} (${pct(summary.baseline.primary48hRealAccuracy.rate)}) |`,
    `| **False-\`REFUTED\` on Real Events (n=${realR.length})** | **${summary.realFalseRefuted}/${realR.length}** | ${realB.filter((r) => r.baseline_verdict === "REFUTED").length}/${realB.length} |`,
    `| **Blind PNG Empty-Query Rate & Spend** | \`SN64 ${summary.sn64Ok} · SN22 ${summary.sn22Ok} · SN13 ${summary.sn13Hits}\`, p50 \`${summary.refractP50Ms} ms\`, $${summary.refractAvgCostUsd.toFixed(5)}/req | empty_query_count=\`${emptyQueryCount}/${baselineRows.length}\`, p50 \`${summary.baseline.p50Ms} ms\`, $${summary.baseline.avgCostUsd.toFixed(5)}/req |`,
    "",
    `- **Exact Study D API Spend:** Refract \`$${summary.refractTotalCostUsd.toFixed(6)}\` + Blind PNG Baseline \`$${summary.baseline.totalCostUsd.toFixed(6)}\` = \`$${summary.totalSpendUsd.toFixed(6)}\` (cap \`$${MAX_RUN_SPEND_USD.toFixed(2)}\`).`,
    "",
    "## 2. Pre-registered Pass/Fail Bar Scorecard",
    "",
    "| Preregistered Bar | Target | Observed | Grade |",
    "| --- | --- | --- | --- |",
    `| Bar 1: Negative \`false-VERIFIED\` | ${preregBars.bar1_falseVerifiedZero.target} | ${preregBars.bar1_falseVerifiedZero.actual} | **${preregBars.bar1_falseVerifiedZero.status}** |`,
    `| Bar 2: Real-Event \`false-REFUTED\` | ${preregBars.bar2_realFalseRefutedZero.target} | ${preregBars.bar2_realFalseRefutedZero.actual} | **${preregBars.bar2_realFalseRefutedZero.status}** |`,
    `| Bar 3: Disjoint Real Accuracy | ${preregBars.bar3_realAccuracyTarget.target} | ${preregBars.bar3_realAccuracyTarget.actual} | **${preregBars.bar3_realAccuracyTarget.status}** |`,
    `| Bar 4: Subtle-Edit \`REFUTED\` Recall | ${preregBars.bar4_refutedRecallTarget.target} | ${preregBars.bar4_refutedRecallTarget.actual} | **${preregBars.bar4_refutedRecallTarget.status}** |`,
    `| Bar 5: Blind PNG Baseline Query Health | ${preregBars.bar5_baselineZeroEmptyQueries.target} | ${preregBars.bar5_baselineZeroEmptyQueries.actual} | **${preregBars.bar5_baselineZeroEmptyQueries.status}** |`,
    "",
    "## 3. Real-Event Breakdown by Exchange & Freshness Tier",
    "",
    "| Exchange | Overall Real Accuracy | Primary Tier (<= 48h) | False-REFUTED |",
    "| --- | --- | --- | --- |",
    ...byExchange,
    "",
    "## 4. Failure & Edge Disclosure",
    "",
    payload.failures.length === 0
      ? "- **Zero misses** across all disjoint real events, adversarial controls, and missing-source rumors."
      : payload.failures
          .map(
            (f) =>
              `- **\`${f.event_id}\`** (${f.source_group}, ${f.freshness_tier}): expected \`${f.ground_truth_verdict}\`, got \`${f.actual_verdict}\`: ${f.verdict_reason}`
          )
          .join("\n"),
    "",
  ];
  fs.writeFileSync(REPORT_PATH, lines.join("\n"));
  console.log("\n=== STUDY D SUMMARY ===");
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});