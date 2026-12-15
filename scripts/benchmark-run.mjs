import fs from "node:fs";
import path from "node:path";
import { inspectMediaBuffer } from "../src/lib/media-forensics";
import { runVerificationPipeline } from "../src/lib/pipeline";
import { buildSn13Keywords, fetchSpreadWithSn13 } from "../src/lib/subnets/sn13-macrocosmos";
import { CHUTES_DEFAULT_VISION_MODEL, CHUTES_ENDPOINT } from "../src/lib/subnets/sn64-chutes";
import { DESEARCH_WEB_ENDPOINT } from "../src/lib/subnets/sn22-desearch";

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

function fileToDataUrl(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const mime =
    ext === ".jpg" || ext === ".jpeg"
      ? "image/jpeg"
      : ext === ".webp"
        ? "image/webp"
        : "image/png";
  const buf = fs.readFileSync(filePath);
  return {
    buf,
    dataUrl: `data:${mime};base64,${buf.toString("base64")}`,
  };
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
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]);
}

async function runWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function runner() {
    while (true) {
      const i = nextIdx++;
      if (i >= items.length) break;
      results[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => runner()));
  return results;
}

const MAX_RUN_SPEND_USD = 3.8;
let cumulativeSpendUsd = 0;

function trackCost(delta) {
  cumulativeSpendUsd = Number((cumulativeSpendUsd + delta).toFixed(6));
  if (cumulativeSpendUsd > MAX_RUN_SPEND_USD) {
    throw new Error(`Aborting benchmark run: cumulative spend $${cumulativeSpendUsd} exceeded safety cap $${MAX_RUN_SPEND_USD}`);
  }
}

async function evaluateRefractCase(ev, runSn13 = true) {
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
  if (pipeRes && runSn13) {
    const keywords = buildSn13Keywords(
      pipeRes.receipt.claim.exchange,
      pipeRes.receipt.claim.asset,
      pipeRes.receipt.claim.pair
    );
    spreadRes = await fetchSpreadWithSn13({
      keywords,
      timeoutMs: 18_000,
    });
  }

  const totalCost =
    (pipeRes?.totalCostUsd ?? 0) + (spreadRes?.trace.actualCostUsd ?? 0);
  trackCost(totalCost);

  const sn64Trace = pipeRes?.receipt.subnetTrace.find((t) => t.netUid === 64);
  const sn22Trace = pipeRes?.receipt.subnetTrace.find((t) => t.netUid === 22);
  const actualVerdict = pipeRes?.receipt.verdict ?? "ERROR";
  const matched = actualVerdict === ev.ground_truth_verdict;

  return {
    event_id: ev.event_id,
    split: ev.split,
    control_kind: ev.control_kind ?? null,
    source_group: ev.source_group,
    ground_truth_verdict: ev.ground_truth_verdict,
    actual_verdict: actualVerdict,
    matched,
    false_verified:
      ev.ground_truth_verdict !== "VERIFIED" && actualVerdict === "VERIFIED",
    verdict_reason: pipeRes?.receipt.verdictReason ?? error ?? "Unknown error",
    extracted_claim: pipeRes?.receipt.claim ?? null,
    expected_claim: ev.canonical_fields,
    retrieved_url: pipeRes?.receipt.sourceProof?.officialUrl ?? null,
    expected_url: ev.official_url,
    finney_block: pipeRes?.receipt.finneyAnchor?.blockNumber ?? null,
    media_status: media.status,
    expected_media_status: ev.expected_media_status ?? null,
    latency_ms: Date.now() - started,
    cost_usd: Number(totalCost.toFixed(6)),
    subnets: {
      sn64: sn64Trace
        ? { status: sn64Trace.status, latencyMs: sn64Trace.latencyMs, httpStatus: sn64Trace.httpStatus }
        : null,
      sn22: sn22Trace
        ? { status: sn22Trace.status, latencyMs: sn22Trace.latencyMs, httpStatus: sn22Trace.httpStatus, role: sn22Trace.role }
        : null,
      sn13: spreadRes
        ? {
            status: spreadRes.spread.status,
            latencyMs: spreadRes.trace.latencyMs,
            httpStatus: spreadRes.trace.httpStatus,
            sampleSizeN: spreadRes.spread.sampleSizeN,
            firstSeenUtc: spreadRes.spread.firstSeenUtc,
            validHit:
              spreadRes.spread.status === "LIVE_SUBNET" &&
              spreadRes.spread.sampleSizeN >= 1 &&
              Boolean(spreadRes.spread.firstSeenUtc),
          }
        : null,
    },
    error,
  };
}

async function runSingleLlmBaselineCase(ev) {
  const { dataUrl } = fileToDataUrl(ev.screenshot_path);
  const started = Date.now();
  const desearchKey = process.env.DESEARCH_API_KEY?.trim();
  const chutesKey = process.env.CHUTES_API_KEY?.trim();
  if (!desearchKey || !chutesKey) {
    throw new Error("Missing DESEARCH_API_KEY or CHUTES_API_KEY for baseline");
  }

  // Budget-matched 1 web search call (unfiltered raw search results, no deterministic rule engine)
  const queryParts = [
    ev.canonical_fields.exchange !== "UNKNOWN" ? ev.canonical_fields.exchange : "",
    ev.canonical_fields.asset !== "CRYPTO" && ev.canonical_fields.asset !== "UNKNOWN"
      ? ev.canonical_fields.asset
      : "",
    ev.canonical_fields.pair ?? "",
    ev.canonical_fields.effectiveDate ?? "",
    ev.canonical_fields.action === "REGULATORY_ACTION" ? "press release crypto" : "announcement",
  ]
    .filter(Boolean)
    .join(" ");

  let searchSnippets = [];
  let searchCost = 0;
  try {
    const res = await fetch(`${DESEARCH_WEB_ENDPOINT}?query=${encodeURIComponent(queryParts)}`, {
      headers: { Authorization: desearchKey, Accept: "application/json" },
      signal: AbortSignal.timeout(8_000),
    });
    if (res.ok) {
      searchCost = 0.005;
      const body = await res.json();
      searchSnippets = Array.isArray(body?.data)
        ? body.data.slice(0, 5).map((d) => ({
            title: String(d.title ?? ""),
            link: String(d.link ?? ""),
            snippet: String(d.snippet ?? ""),
          }))
        : [];
    }
  } catch {}

  // Budget-matched 1 VLM call (same model, temperature 0, matched max_tokens 1200)
  let verdict = "UNVERIFIED";
  let reason = "Baseline could not verify.";
  let vlmCost = 0;
  try {
    const res = await fetch(CHUTES_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${chutesKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: CHUTES_DEFAULT_VISION_MODEL,
        temperature: 0,
        max_tokens: 1200,
        messages: [
          {
            role: "system",
            content:
              'You are verifying a crypto announcement screenshot using the attached image and the raw web search snippets below. Return ONLY JSON: {"verdict":"VERIFIED"|"REFUTED"|"UNVERIFIED","reason":"..."}. Output VERIFIED only if confirmed, REFUTED if contradicted, UNVERIFIED if unsure.',
          },
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: dataUrl } },
              {
                type: "text",
                text: `Web search snippets for "${queryParts}":\n${JSON.stringify(searchSnippets)}`,
              },
            ],
          },
        ],
      }),
      signal: AbortSignal.timeout(18_000),
    });
    const raw = await res.text();
    if (res.ok) {
      const j = JSON.parse(raw);
      const usage = j.usage ?? {};
      vlmCost = Number(
        (((usage.prompt_tokens ?? 0) * 0.029 + (usage.completion_tokens ?? 0) * 0.175) / 1_000_000).toFixed(6)
      );
      const txt = String(j.choices?.[0]?.message?.content ?? "")
        .replace(/<think>[\s\S]*?<\/think>/gi, "")
        .trim();
      const s = txt.indexOf("{");
      const e = txt.lastIndexOf("}");
      if (s >= 0 && e > s) {
        const parsed = JSON.parse(txt.slice(s, e + 1));
        const v = String(parsed.verdict ?? "").toUpperCase();
        if (v === "VERIFIED" || v === "REFUTED" || v === "UNVERIFIED") {
          verdict = v;
        }
        if (typeof parsed.reason === "string") reason = parsed.reason;
      }
    }
  } catch (err) {
    reason = err instanceof Error ? err.message : String(err);
  }

  const totalCost = searchCost + vlmCost;
  trackCost(totalCost);

  return {
    event_id: ev.event_id,
    split: ev.split,
    control_kind: ev.control_kind ?? null,
    ground_truth_verdict: ev.ground_truth_verdict,
    baseline_verdict: verdict,
    matched: verdict === ev.ground_truth_verdict,
    false_verified:
      ev.ground_truth_verdict !== "VERIFIED" && verdict === "VERIFIED",
    reason,
    latency_ms: Date.now() - started,
    cost_usd: Number(totalCost.toFixed(6)),
  };
}

function summarizeReport(refractRows, baselineRows = []) {
  const realRows = refractRows.filter((r) => r.split === "tune" || r.split === "test");
  const controlRefuted = refractRows.filter((r) => r.control_kind === "SUBTLE_EDIT_REFUTED");
  const controlUnverified = refractRows.filter((r) => r.control_kind === "MISSING_SOURCE_UNVERIFIED");
  const controlNegative = [...controlRefuted, ...controlUnverified];
  const controlMedia = refractRows.filter(
    (r) => r.control_kind === "MEDIA_STRIPPED" || r.control_kind === "MEDIA_TAGGED"
  );

  const realAccCount = realRows.filter((r) => r.matched).length;
  const realAbstainCount = realRows.filter((r) => r.actual_verdict === "UNVERIFIED").length;
  const negFvCount = controlNegative.filter((r) => r.false_verified).length;
  const refutedRecallCount = controlRefuted.filter((r) => r.actual_verdict === "REFUTED").length;
  const unverifiedFcCount = controlUnverified.filter((r) => r.actual_verdict === "UNVERIFIED").length;

  const mediaStatusMatches = controlMedia.filter(
    (r) => r.media_status === r.expected_media_status
  ).length;
  const mediaNoVerdictOverride = controlMedia.filter(
    (r) => r.actual_verdict === r.ground_truth_verdict
  ).length;

  const sn64Lat = refractRows.map((r) => r.subnets.sn64?.latencyMs).filter((x) => typeof x === "number");
  const sn22Lat = refractRows.map((r) => r.subnets.sn22?.latencyMs).filter((x) => typeof x === "number");
  const sn13Rows = refractRows.filter((r) => r.subnets.sn13 !== null);
  const sn13Lat = sn13Rows.map((r) => r.subnets.sn13.latencyMs);
  const sn13Hits = sn13Rows.filter((r) => r.subnets.sn13.validHit).length;

  let baselineSummary = null;
  if (baselineRows.length > 0) {
    const bReal = baselineRows.filter((r) => r.split === "tune" || r.split === "test");
    const bRefuted = baselineRows.filter((r) => r.control_kind === "SUBTLE_EDIT_REFUTED");
    const bUnverified = baselineRows.filter((r) => r.control_kind === "MISSING_SOURCE_UNVERIFIED");
    const bNeg = [...bRefuted, ...bUnverified];

    const bRealAcc = bReal.filter((r) => r.matched).length;
    const bNegFv = bNeg.filter((r) => r.false_verified).length;
    const bRefutedRec = bRefuted.filter((r) => r.baseline_verdict === "REFUTED").length;
    const bUnvFc = bUnverified.filter((r) => r.baseline_verdict === "UNVERIFIED").length;

    baselineSummary = {
      model: `${CHUTES_DEFAULT_VISION_MODEL} + Desearch web search (1+1 matched budget)`,
      realAccuracy: { k: bRealAcc, n: bReal.length, ...wilsonCi95(bRealAcc, bReal.length) },
      negativeFalseVerified: { k: bNegFv, n: bNeg.length, ...wilsonCi95(bNegFv, bNeg.length) },
      refutedRecall: { k: bRefutedRec, n: bRefuted.length, ...wilsonCi95(bRefutedRec, bRefuted.length) },
      unverifiedFailClosed: { k: bUnvFc, n: bUnverified.length, ...wilsonCi95(bUnvFc, bUnverified.length) },
      avgCostUsd: Number(
        (baselineRows.reduce((s, r) => s + r.cost_usd, 0) / baselineRows.length).toFixed(6)
      ),
      latencyP50Ms: percentile(baselineRows.map((r) => r.latency_ms), 50),
      latencyP95Ms: percentile(baselineRows.map((r) => r.latency_ms), 95),
    };
  }

  return {
    realAccuracy: { k: realAccCount, n: realRows.length, ...wilsonCi95(realAccCount, realRows.length) },
    realAbstention: { k: realAbstainCount, n: realRows.length, ...wilsonCi95(realAbstainCount, realRows.length) },
    negativeFalseVerified: {
      k: negFvCount,
      n: controlNegative.length,
      ...wilsonCi95(negFvCount, controlNegative.length),
    },
    refutedRecall: {
      k: refutedRecallCount,
      n: controlRefuted.length,
      ...wilsonCi95(refutedRecallCount, controlRefuted.length),
    },
    unverifiedFailClosed: {
      k: unverifiedFcCount,
      n: controlUnverified.length,
      ...wilsonCi95(unverifiedFcCount, controlUnverified.length),
    },
    mediaForensics: {
      metadataSignalMatches: `${mediaStatusMatches}/${controlMedia.length}`,
      verdictPreservedUnaltered: `${mediaNoVerdictOverride}/${controlMedia.length}`,
    },
    subnetReportCard: {
      sn64: {
        calls: sn64Lat.length,
        ok: refractRows.filter((r) => r.subnets.sn64?.status === "LIVE_SUBNET").length,
        p50Ms: percentile(sn64Lat, 50),
        p95Ms: percentile(sn64Lat, 95),
      },
      sn22: {
        calls: sn22Lat.length,
        ok: refractRows.filter((r) => r.subnets.sn22?.status === "LIVE_SUBNET").length,
        p50Ms: percentile(sn22Lat, 50),
        p95Ms: percentile(sn22Lat, 95),
      },
      sn13: {
        calls: sn13Rows.length,
        totalCases: refractRows.length,
        validHits: sn13Hits,
        hitRate: refractRows.length > 0 ? Number((sn13Hits / refractRows.length).toFixed(4)) : 0,
        p50Ms: percentile(sn13Lat, 50),
        p95Ms: percentile(sn13Lat, 95),
      },
    },
    refractLatencyP50Ms: percentile(refractRows.map((r) => r.latency_ms), 50),
    refractLatencyP95Ms: percentile(refractRows.map((r) => r.latency_ms), 95),
    refractAvgCostUsd: Number(
      (refractRows.reduce((s, r) => s + r.cost_usd, 0) / Math.max(1, refractRows.length)).toFixed(6)
    ),
    cumulativeSpendUsd,
    baseline: baselineSummary,
  };
}

async function main() {
  loadDotEnvLocal();
  const splitArgIdx = process.argv.indexOf("--split");
  const splitMode = splitArgIdx >= 0 ? process.argv[splitArgIdx + 1] : "tune";
  const withBaseline = process.argv.includes("--with-baseline");
  const skipSn13 = process.argv.includes("--skip-sn13");

  const manifest = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), "fixtures/benchmark/dataset-manifest.json"), "utf8")
  );

  if (splitMode === "tune") {
    const tuneEvents = manifest.events.filter((e) => e.split === "tune");
    console.log(`Running Refract LIVE on ${tuneEvents.length} tune events (concurrency=2)...`);
    const rows = await runWithConcurrency(tuneEvents, 2, (ev, idx) =>
      evaluateRefractCase(ev, !skipSn13).then((res) => {
        console.log(
          `[${idx + 1}/${tuneEvents.length}] ${ev.event_id}: ${res.actual_verdict} (truth=${res.ground_truth_verdict}) SN13=${res.subnets.sn13?.validHit ? `HIT(n=${res.subnets.sn13.sampleSizeN})` : res.subnets.sn13?.status} ${res.latency_ms}ms $${res.cost_usd}`
        );
        return res;
      })
    );

    const summary = summarizeReport(rows);
    const sn13Rate = summary.subnetReportCard.sn13.hitRate;
    const sn13Decision = sn13Rate >= 0.5 ? "KEEP_CORE_SUBNET" : "CUT_FROM_BONUS_CLAIM";

    const report = {
      generatedAtUtc: new Date().toISOString(),
      split: "tune",
      totalCases: rows.length,
      sn13AblationDecision: sn13Decision,
      summary,
      failures: rows.filter((r) => !r.matched),
      results: rows,
    };

    fs.mkdirSync(path.join(process.cwd(), "probe-output"), { recursive: true });
    fs.writeFileSync(
      path.join(process.cwd(), "probe-output/benchmark-tune-run.json"),
      JSON.stringify(report, null, 2)
    );
    fs.writeFileSync(
      path.join(process.cwd(), "fixtures/benchmark/tune-report.json"),
      JSON.stringify(
        {
          generatedAtUtc: report.generatedAtUtc,
          split: "tune",
          totalCases: report.totalCases,
          sn13AblationDecision: report.sn13AblationDecision,
          summary: report.summary,
          results: rows.map((r) => ({
            event_id: r.event_id,
            source_group: r.source_group,
            actual_verdict: r.actual_verdict,
            ground_truth_verdict: r.ground_truth_verdict,
            matched: r.matched,
            retrieved_url: r.retrieved_url,
            sn13_valid_hit: r.subnets.sn13?.validHit ?? false,
            sn13_n: r.subnets.sn13?.sampleSizeN ?? 0,
            verdict_reason: r.verdict_reason,
            cost_usd: r.cost_usd,
            latency_ms: r.latency_ms,
          })),
        },
        null,
        2
      )
    );

    console.log("\n=== TUNE SUMMARY ===");
    console.log(JSON.stringify({ sn13Decision, summary }, null, 2));
    return;
  }

  if (splitMode === "test-and-controls") {
    const testAndControl = manifest.events.filter(
      (e) => e.split === "test" || e.split === "control"
    );
    const nonMediaForBaseline = testAndControl.filter(
      (e) => e.control_kind !== "MEDIA_STRIPPED" && e.control_kind !== "MEDIA_TAGGED"
    );

    console.log(
      `Running FROZEN Refract LIVE on ${testAndControl.length} test+control events (SN13=${!skipSn13}, concurrency=2)...`
    );
    const refractRows = await runWithConcurrency(testAndControl, 2, (ev, idx) =>
      evaluateRefractCase(ev, !skipSn13).then((res) => {
        console.log(
          `[Refract ${idx + 1}/${testAndControl.length}] ${ev.event_id}: ${res.actual_verdict} (truth=${res.ground_truth_verdict}) $${res.cost_usd}`
        );
        return res;
      })
    );

    let baselineRows = [];
    if (withBaseline) {
      console.log(
        `\nRunning Single-LLM + Web Search BASELINE on ${nonMediaForBaseline.length} events (concurrency=3)...`
      );
      baselineRows = await runWithConcurrency(nonMediaForBaseline, 3, (ev, idx) =>
        runSingleLlmBaselineCase(ev).then((res) => {
          console.log(
            `[Baseline ${idx + 1}/${nonMediaForBaseline.length}] ${ev.event_id}: ${res.baseline_verdict} (truth=${res.ground_truth_verdict}) fv=${res.false_verified} $${res.cost_usd}`
          );
          return res;
        })
      );
    }

    const summary = summarizeReport(refractRows, baselineRows);
    const tuneReport = fs.existsSync(path.join(process.cwd(), "fixtures/benchmark/tune-report.json"))
      ? JSON.parse(fs.readFileSync(path.join(process.cwd(), "fixtures/benchmark/tune-report.json"), "utf8"))
      : null;

    const baselineMap = new Map(baselineRows.map((b) => [b.event_id, b]));
    const failureDisclosure = refractRows
      .filter((r) => !r.matched)
      .map((r) => ({
        event_id: r.event_id,
        split: r.split,
        control_kind: r.control_kind,
        source_group: r.source_group,
        expected: r.ground_truth_verdict,
        actual: r.actual_verdict,
        retrieved_url: r.retrieved_url,
        expected_url: r.expected_url,
        reason: r.verdict_reason,
      }));

    const published = {
      schemaVersion: "1.0",
      preregistration: {
        document: "docs/PREREGISTRATION_BENCHMARK_v1.md",
        gistUrl: "https://gist.github.com/thangvmt/fb0e80aab3ca4082ec6a2c8851ff7ef9",
        sha256: manifest.preregistrationSha256,
      },
      generatedAtUtc: new Date().toISOString(),
      tuneAblation: tuneReport
        ? {
            tuneCases: tuneReport.totalCases,
            sn13Decision: tuneReport.sn13AblationDecision,
            sn13TuneHitRate: tuneReport.summary.subnetReportCard.sn13.hitRate,
            tuneRealAccuracy: tuneReport.summary.realAccuracy,
          }
        : null,
      counts: {
        testReal: manifest.events.filter((e) => e.split === "test").length,
        subtleEditRefuted: manifest.events.filter((e) => e.control_kind === "SUBTLE_EDIT_REFUTED").length,
        missingSourceUnverified: manifest.events.filter((e) => e.control_kind === "MISSING_SOURCE_UNVERIFIED").length,
        mediaForensics: manifest.events.filter(
          (e) => e.control_kind === "MEDIA_STRIPPED" || e.control_kind === "MEDIA_TAGGED"
        ).length,
      },
      summary,
      failureDisclosure,
      perCase: refractRows.map((r) => ({
        event_id: r.event_id,
        split: r.split,
        control_kind: r.control_kind,
        source_group: r.source_group,
        ground_truth_verdict: r.ground_truth_verdict,
        refract_verdict: r.actual_verdict,
        refract_matched: r.matched,
        baseline_verdict: baselineMap.get(r.event_id)?.baseline_verdict ?? null,
        baseline_false_verified: baselineMap.get(r.event_id)?.false_verified ?? null,
        media_status: r.media_status,
        finney_block: r.finney_block,
        cost_usd: r.cost_usd,
        latency_ms: r.latency_ms,
      })),
    };

    fs.mkdirSync(path.join(process.cwd(), "probe-output"), { recursive: true });
    fs.writeFileSync(
      path.join(process.cwd(), "probe-output/benchmark-full-run.json"),
      JSON.stringify({ published, refractRows, baselineRows }, null, 2)
    );
    fs.writeFileSync(
      path.join(process.cwd(), "fixtures/benchmark/benchmark-results.json"),
      JSON.stringify(published, null, 2)
    );

    console.log("\n=== FROZEN BENCHMARK SUMMARY ===");
    console.log(JSON.stringify(published.summary, null, 2));
    return;
  }

  throw new Error(`Unknown --split value: ${splitMode}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
