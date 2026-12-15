import fs from "node:fs";
import path from "node:path";
import { fetchOfficialSource } from "../src/lib/allowlist";
import { fetchFinneyBlockAnchor } from "../src/lib/finney-anchor";
import { buildSn13Keywords, fetchSpreadWithSn13 } from "../src/lib/subnets/sn13-macrocosmos";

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

async function resolveLatestUpbitUrl() {
  try {
    const res = await fetch(
      "https://api-manager.upbit.com/api/v1/announcements?os=web&page=1&per_page=1&category=all",
      { signal: AbortSignal.timeout(5000) }
    );
    if (!res.ok) return "https://upbit.com/service_center/notice?id=6899";
    const data = await res.json();
    const firstId = data?.data?.notices?.[0]?.id;
    return firstId
      ? `https://upbit.com/service_center/notice?id=${firstId}`
      : "https://upbit.com/service_center/notice?id=6899";
  } catch {
    return "https://upbit.com/service_center/notice?id=6899";
  }
}

async function probeSource(label, url) {
  const started = Date.now();
  try {
    const res = await fetchOfficialSource(url, { timeoutMs: 8000 });
    return {
      source: label,
      url,
      ok: true,
      httpStatus: res.httpStatus,
      fetchedVia: res.fetchedVia,
      latencyMs: Date.now() - started,
      publishedUtc: res.publishedUtc,
      titleLen: res.title.length,
      bodyLen: res.bodyText.length,
    };
  } catch (err) {
    return {
      source: label,
      url,
      ok: false,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function main() {
  loadDotEnvLocal();
  const upbitUrl = await resolveLatestUpbitUrl();

  const [finney, connectors] = await Promise.all([
    fetchFinneyBlockAnchor(),
    Promise.all([
      probeSource(
        "BINANCE",
        "https://www.binance.com/en/support/announcement/detail/4c79639f9d264dbfaa82f6b291d2e52a"
      ),
      probeSource("UPBIT", upbitUrl),
      probeSource("OKX", "https://www.okx.com/help/section/announcements-latest-announcements"),
      probeSource("BYBIT", "https://announcements.bybit.com/en/"),
      probeSource("SEC", "https://www.sec.gov/newsroom/press-releases"),
      probeSource("CFTC", "https://www.cftc.gov/PressRoom/PressReleases"),
    ]),
  ]);

  let sn13 = null;
  if (process.argv.includes("--with-sn13")) {
    const keywords = buildSn13Keywords("BINANCE", "CHR", "CHR/BTC");
    const res = await fetchSpreadWithSn13({
      keywords,
      timeoutMs: 18_000,
    });
    sn13 = {
      keywords,
      status: res.spread.status,
      httpStatus: res.trace.httpStatus,
      latencyMs: res.trace.latencyMs,
      sampleSizeN: res.spread.sampleSizeN,
      firstSeenUtc: res.spread.firstSeenUtc,
      role: res.trace.role,
    };
  }

  console.log(JSON.stringify({ finney, connectors, sn13 }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
