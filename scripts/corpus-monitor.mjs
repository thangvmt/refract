import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const CORPUS_DIR = path.join(process.cwd(), "fixtures", "corpus");
const LEDGER_PATH = path.join(CORPUS_DIR, "primary-source-ledger.json");
const GENESIS_HASH = "0".repeat(64);

function canonicalUrlKey(url) {
  return String(url || "")
    .trim()
    .toLowerCase()
    .replace(/\?.*$/, "")
    .replace(/announcements\.bybit\.com\/en-us\//, "announcements.bybit.com/en/")
    .replace(/\/$/, "");
}

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function computeEntryHash(prevHash, canonicalUrl, publishedUtc, title) {
  return sha256(`${prevHash}|${canonicalUrl}|${publishedUtc}|${title}`);
}

async function fetchLiveItems() {
  const items = [];

  // 1. Binance CMS catalogs 48 & 161 (pages 1-4, pageSize=20)
  for (const cat of [48, 161]) {
    for (const pageNo of [1, 2, 3, 4]) {
      try {
        const r = await fetch(
          `https://www.binance.com/bapi/composite/v1/public/cms/article/list/query?type=1&catalogId=${cat}&pageNo=${pageNo}&pageSize=20`,
          { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000) }
        );
        if (!r.ok) continue;
        const j = await r.json();
        for (const a of j?.data?.catalogs?.[0]?.articles ?? []) {
          if (!a?.code || !a?.title || !Number.isFinite(a.releaseDate)) continue;
          const url = `https://www.binance.com/en/support/announcement/detail/${a.code}`;
          items.push({
            source: "BINANCE",
            category: cat === 48 ? "listing" : "delisting",
            title: String(a.title).trim(),
            url,
            publishedUtc: new Date(a.releaseDate).toISOString(),
          });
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
          if (!d?.url || !d?.title || !Number.isFinite(ts)) continue;
          items.push({
            source: "OKX",
            category: annType.includes("delist") ? "delisting" : "listing",
            title: String(d.title).trim(),
            url: String(d.url).trim(),
            publishedUtc: new Date(ts).toISOString(),
          });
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
          if (!item?.url || !item?.title || !Number.isFinite(ts)) continue;
          const url = String(item.url).replace(
            /^https:\/\/announcements\.bybit\.com\/en-US\//i,
            "https://announcements.bybit.com/en/"
          );
          items.push({
            source: "BYBIT",
            category: t === "delistings" ? "delisting" : "listing",
            title: String(item.title).trim(),
            url,
            publishedUtc: new Date(ts).toISOString(),
          });
        }
      } catch {}
    }
  }

  // 4. Upbit trade notices (page 1)
  try {
    const r = await fetch(
      "https://api-manager.upbit.com/api/v1/announcements?os=web&page=1&per_page=20&category=trade",
      { headers: { Accept: "application/json", "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(8000) }
    );
    if (r.ok) {
      const j = await r.json();
      for (const item of j?.data?.notices ?? []) {
        const ts = item?.listed_at ? Date.parse(item.listed_at) : Number.NaN;
        if (item?.id === undefined || !item?.title || !Number.isFinite(ts)) continue;
        items.push({
          source: "UPBIT",
          category: "trade",
          title: String(item.title).trim(),
          url: `https://upbit.com/service_center/notice?id=${String(item.id).trim()}`,
          publishedUtc: new Date(ts).toISOString(),
        });
      }
    }
  } catch {}

  // 5. SEC press releases RSS
  try {
    const r = await fetch("https://www.sec.gov/news/pressreleases.rss", {
      headers: {
        "User-Agent": "RefractVerifier/1.0 (contact@refract.verify)",
        Accept: "application/rss+xml, text/xml",
      },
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
        const ts = m[3]?.trim() ? Date.parse(m[3].trim()) : Number.NaN;
        if (!title || !url || !Number.isFinite(ts)) continue;
        items.push({
          source: "SEC",
          category: "regulatory",
          title,
          url,
          publishedUtc: new Date(ts).toISOString(),
        });
      }
    }
  } catch {}

  return items;
}

function tallyBySource(entries) {
  const counts = { BINANCE: 0, OKX: 0, BYBIT: 0, UPBIT: 0, SEC: 0 };
  for (const e of entries) {
    counts[e.source] = (counts[e.source] ?? 0) + 1;
  }
  return counts;
}

async function main() {
  fs.mkdirSync(CORPUS_DIR, { recursive: true });
  const existing = fs.existsSync(LEDGER_PATH)
    ? JSON.parse(fs.readFileSync(LEDGER_PATH, "utf8"))
    : {
        schemaVersion: "1.0-corpus-ledger",
        genesisHash: GENESIS_HASH,
        chainHeadSha256: GENESIS_HASH,
        totalEntries: 0,
        bySource: { BINANCE: 0, OKX: 0, BYBIT: 0, UPBIT: 0, SEC: 0 },
        lastSyncUtc: null,
        dailyRuns: [],
        entries: [],
      };

  const seenUrls = new Set(existing.entries.map((e) => e.canonicalUrl));
  const fetched = await fetchLiveItems();
  const dedupedNew = [];
  for (const item of fetched) {
    const key = canonicalUrlKey(item.url);
    if (!key || seenUrls.has(key)) continue;
    seenUrls.add(key);
    dedupedNew.push({ ...item, canonicalUrl: key });
  }
  dedupedNew.sort((a, b) => a.publishedUtc.localeCompare(b.publishedUtc));

  let prevHash = existing.chainHeadSha256 || GENESIS_HASH;
  const runAtUtc = new Date().toISOString();
  for (const item of dedupedNew) {
    const entryHash = computeEntryHash(prevHash, item.canonicalUrl, item.publishedUtc, item.title);
    existing.entries.push({
      index: existing.entries.length + 1,
      source: item.source,
      category: item.category,
      title: item.title,
      url: item.url,
      canonicalUrl: item.canonicalUrl,
      publishedUtc: item.publishedUtc,
      capturedAtUtc: runAtUtc,
      prevHash,
      entryHash,
    });
    prevHash = entryHash;
  }

  const bySource = tallyBySource(existing.entries);
  existing.chainHeadSha256 = prevHash;
  existing.totalEntries = existing.entries.length;
  existing.bySource = bySource;
  existing.lastSyncUtc = runAtUtc;
  existing.dailyRuns.push({
    runAtUtc,
    addedCount: dedupedNew.length,
    totalEntries: existing.entries.length,
    chainHeadSha256: prevHash,
    bySource,
  });

  fs.writeFileSync(LEDGER_PATH, JSON.stringify(existing, null, 2));

  console.log(
    JSON.stringify(
      {
        status: "SYNCED",
        addedCount: dedupedNew.length,
        totalEntries: existing.totalEntries,
        bySource,
        chainHeadSha256: prevHash,
        lastSyncUtc: runAtUtc,
      },
      null,
      2
    )
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
