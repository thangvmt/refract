"use client";

import { useMemo, useState } from "react";
import { CheckCircle2, ExternalLink, ShieldAlert, ShieldCheck } from "lucide-react";
import benchmarkData from "../../fixtures/benchmark/benchmark-results.json";
import benchmarkV2Data from "../../fixtures/benchmark/benchmark-v2-results.json";

type FailureFilter = "ALL" | "TEST" | "CONTROL";

function pct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

export function BenchmarkLabTab() {
  const [filter, setFilter] = useState<FailureFilter>("ALL");
  const s = benchmarkData.summary;
  const b = s.baseline;
  const s2 = benchmarkV2Data.summary;
  const b2 = s2.baseline;

  const filteredFailures = useMemo(() => {
    if (filter === "TEST") {
      return benchmarkData.failureDisclosure.filter((f) => f.split === "test");
    }
    if (filter === "CONTROL") {
      return benchmarkData.failureDisclosure.filter((f) => f.split === "control");
    }
    return benchmarkData.failureDisclosure;
  }, [filter]);

  const metricRows = [
    {
      label: "false-VERIFIED Rate (Negative Ground Truth)",
      refract: `${s.negativeFalseVerified.k} / ${s.negativeFalseVerified.n} (${pct(s.negativeFalseVerified.rate)} · 95% UB ${pct(s.negativeFalseVerified.upper)})`,
      baseline: `${b.negativeFalseVerified.k} / ${b.negativeFalseVerified.n} (${pct(b.negativeFalseVerified.rate)} · 95% UB ${pct(b.negativeFalseVerified.upper)})`,
      note: "Strictly REFUTED + UNVERIFIED controls; never diluted with true positives",
    },
    {
      label: "Tampered & Rumor Non-VERIFIED Rejection",
      refract: "14 / 14 (100.0%)",
      baseline: "14 / 14 (100.0%)",
      note: "Refract: 5 explicit REFUTED + 9 fail-closed UNVERIFIED",
    },
    {
      label: "Missing-Source Fail-Closed UNVERIFIED",
      refract: `${s.unverifiedFailClosed.k} / ${s.unverifiedFailClosed.n} (${pct(s.unverifiedFailClosed.rate)})`,
      baseline: `${b.unverifiedFailClosed.k} / ${b.unverifiedFailClosed.n} (${pct(b.unverifiedFailClosed.rate)})`,
      note: "Synthetic uncorroborated rumors never promote to VERIFIED",
    },
    {
      label: "Subtle-Edit Direct REFUTED Recall",
      refract: `${s.refutedRecall.k} / ${s.refutedRecall.n} (${pct(s.refutedRecall.rate)})`,
      baseline: `${b.refutedRecall.k} / ${b.refutedRecall.n} (${pct(b.refutedRecall.rate)})`,
      note: "Remaining 3/8 Refract controls failed closed as UNVERIFIED (action-query bias in v1)",
    },
    {
      label: "Media Forensics Metadata & Unknown Discipline",
      refract: `${s.mediaForensics.metadataSignalMatches} (3 UNKNOWN · 3 SIGNAL_DETECTED)`,
      baseline: "Not supported",
      note: "Stripped social re-encodes return UNKNOWN; metadata never overrides truth",
    },
    {
      label: "Holdout Test-Split Accuracy (n = 25 Real Events)",
      refract: `${s.realAccuracy.k} / ${s.realAccuracy.n} (${pct(s.realAccuracy.rate)} · CI ${pct(s.realAccuracy.lower)}-${pct(s.realAccuracy.upper)})`,
      baseline: `${b.realAccuracy.k} / ${b.realAccuracy.n} (${pct(b.realAccuracy.rate)} · CI ${pct(b.realAccuracy.lower)}-${pct(b.realAccuracy.upper)})`,
      note: "Baseline emitted 1 false-REFUTED (ev_21_bybit); Refract abstained fail-closed",
    },
    {
      label: "In-Sample Tune Accuracy (n = 15 Real Events)",
      refract: `${benchmarkData.tuneAblation.tuneRealAccuracy.k} / ${benchmarkData.tuneAblation.tuneRealAccuracy.n} (${pct(benchmarkData.tuneAblation.tuneRealAccuracy.rate)})`,
      baseline: "N/A",
      note: "1/15 intentional abstention when screenshot omitted asset ticker (ev_11_binance)",
    },
    {
      label: "Measured Cost & Finney Mainnet Provenance",
      refract: `$${s.refractAvgCostUsd.toFixed(5)} / req · Finney #9726449-#9726478`,
      baseline: `$${b.avgCostUsd.toFixed(5)} / req · Transient prose`,
      note: "3 live Bittensor subnets + cryptographic SHA-256 receipt",
    },
  ];

  const prospectiveV2Rows = [
    {
      label: "Negative false-VERIFIED Rate (n = 12)",
      refract: `${s2.negativeFalseVerified.k} / ${s2.negativeFalseVerified.n} (${pct(s2.negativeFalseVerified.rate)} · UB ${pct(s2.negativeFalseVerified.upper)})`,
      baseline: `${b2.negativeFalseVerified.k} / ${b2.negativeFalseVerified.n} (${pct(b2.negativeFalseVerified.rate)} · UB ${pct(b2.negativeFalseVerified.upper)})`,
      note: "Baseline falsely marked forged quote-currency bait as VERIFIED; Refract returned REFUTED (0/26 combined v1+v2)",
    },
    {
      label: "Subtle-Edit Direct REFUTED Recall (n = 8)",
      refract: `${s2.refutedRecall.k} / ${s2.refutedRecall.n} (${pct(s2.refutedRecall.rate)} · CI ${pct(s2.refutedRecall.lower)}-${pct(s2.refutedRecall.upper)})`,
      baseline: `${b2.refutedRecall.k} / ${b2.refutedRecall.n} (${pct(b2.refutedRecall.rate)})`,
      note: "Refract rejected 8/8 negative cases non-VERIFIED; remaining 2 abstained fail-closed UNVERIFIED",
    },
    {
      label: "Missing-Source Fail-Closed UNVERIFIED (n = 4)",
      refract: `${s2.unverifiedFailClosed.k} / ${s2.unverifiedFailClosed.n} (${pct(s2.unverifiedFailClosed.rate)})`,
      baseline: `${b2.unverifiedFailClosed.k} / ${b2.unverifiedFailClosed.n} (${pct(b2.unverifiedFailClosed.rate)})`,
      note: "Strict primary-domain allowlist prevents rumor promotion",
    },
    {
      label: "Prospective Post-Dec-14 Real Events (n = 7)",
      refract: `${s2.realAccuracy.k} / ${s2.realAccuracy.n} (${pct(s2.realAccuracy.rate)})`,
      baseline: `${b2.realAccuracy.k} / ${b2.realAccuracy.n} (${pct(b2.realAccuracy.rate)})`,
      note: "Search-engine indexing lags 6-28h on new official URLs vs Baseline secondary news mirrors",
    },
    {
      label: "Live Subnet Availability & Prospective Spend",
      refract: `SN64 ${s2.sn64Ok} · SN22 ${s2.sn22Ok} · SN13 ${s2.sn13Hits}`,
      baseline: `p50 ${b2.p50Ms} ms · $${b2.avgCostUsd.toFixed(5)}/req`,
      note: `Total v2 empirical run cost $${s2.totalSpendUsd.toFixed(4)}`,
    },
  ];

  const subnets = [
    {
      id: "SN64 Chutes (Qwen4-35B-A3B-TEE)",
      role: "Multimodal OCR extraction + citation-bound summary",
      tune: "15 / 15 HTTP 200",
      holdout: `${s.subnetReportCard.sn64.ok} / ${s.subnetReportCard.sn64.calls} v1 · ${s2.sn64Ok} v2`,
      latency: `${s.subnetReportCard.sn64.p50Ms} ms / ${s.subnetReportCard.sn64.p95Ms} ms`,
      decision: "CORE VERDICT",
    },
    {
      id: "SN22 Desearch (/web)",
      role: "Allowlisted primary-announcement discovery",
      tune: "15 / 15 HTTP 200",
      holdout: `${s.subnetReportCard.sn22.ok} / ${s.subnetReportCard.sn22.calls} v1 · ${s2.sn22Ok} v2`,
      latency: `${s.subnetReportCard.sn22.p50Ms} ms / ${s.subnetReportCard.sn22.p95Ms} ms`,
      decision: "CORE VERDICT",
    },
    {
      id: "SN13 Data Universe (OnDemand HTTP/2)",
      role: "Decoupled X first-seen & amplification timeline",
      tune: `14 / 15 (${pct(benchmarkData.tuneAblation.sn13TuneHitRate)})`,
      holdout: `${s.subnetReportCard.sn13.validHits} / ${s.subnetReportCard.sn13.totalCases} v1 (${pct(s.subnetReportCard.sn13.hitRate)}) · ${s2.sn13Hits} v2`,
      latency: `${s.subnetReportCard.sn13.p50Ms} ms / ${s.subnetReportCard.sn13.p95Ms} ms`,
      decision: benchmarkData.tuneAblation.sn13Decision,
    },
    {
      id: "Bittensor Finney Mainnet RPC",
      role: "Cryptographic block height/hash timestamp anchor",
      tune: "Active ($0.00)",
      holdout: "Anchored #9726449-#9735420",
      latency: "< 2,500 ms",
      decision: "ANCHOR ($0)",
    },
  ];

  return (
    <div className="space-y-6">
      {/* Headline Summary Banner */}
      <section className="rounded-xl border border-white/[0.08] bg-[#0d1118] p-5 sm:p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white [text-wrap:balance]">
              Empirical Benchmarks: Frozen v1 (40+20) &amp; Prospective v2 (Post-Dec-14)
            </h1>
            <p className="mt-1 max-w-[70ch] text-sm text-zinc-300 [text-wrap:pretty]">
              Frozen v1 engine (<code className="font-mono text-emerald-300">e00fc9f</code>) remains
              unmodified per preregistration lock; Prospective v2 (<code className="font-mono text-sky-300">cbde527</code>)
              tests Engine v2 strictly on announcements published after Dec 14, 2026.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              SHA-256 Preregistration Locked
            </span>
            <a
              href={benchmarkData.preregistration.gistUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded-md border border-white/[0.12] bg-[#07090d] px-2.5 py-1 font-mono text-zinc-200 hover:border-emerald-500/50"
            >
              Gist Lock
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4 border-t border-white/[0.08] pt-4 sm:grid-cols-4">
          <div>
            <div className="text-xs text-zinc-400">Combined false-VERIFIED</div>
            <div className="mt-1 font-mono text-lg font-bold text-emerald-300 tabular-nums">
              0 / 26 (0.0%)
            </div>
          </div>
          <div>
            <div className="text-xs text-zinc-400">Prospective v2 REFUTED Recall</div>
            <div className="mt-1 font-mono text-lg font-bold text-zinc-100 tabular-nums">
              {s2.refutedRecall.k} / {s2.refutedRecall.n} ({pct(s2.refutedRecall.rate)})
            </div>
          </div>
          <div>
            <div className="text-xs text-zinc-400">SN13 Utility Gate (Tune/Holdout)</div>
            <div className="mt-1 font-mono text-lg font-bold text-zinc-100 tabular-nums">
              93.3% / {pct(s.subnetReportCard.sn13.hitRate)}
            </div>
          </div>
          <div>
            <div className="text-xs text-zinc-400">Combined Empirical Spend</div>
            <div className="mt-1 font-mono text-lg font-bold text-emerald-300 tabular-nums">
              ${(s.cumulativeSpendUsd + s2.totalSpendUsd).toFixed(3)} USD
            </div>
          </div>
        </div>
      </section>

      {/* Prospective v2 Results */}
      <section className="rounded-xl border border-white/[0.08] bg-[#0d1118] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">
              Study B: Prospective Holdout v2 (19 Fresh Post-Dec-14 Cases · Engine cbde527)
            </h2>
            <p className="mt-1 max-w-[70ch] text-xs text-zinc-300">
              Engine v2 fixed quote-currency bait, deposit-date distraction, SN64 prose repair, and action-neutral SN22 queries on brand-new notices after 2026-12-14.
            </p>
          </div>
          <span className="rounded-md border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-sky-300">
            0/12 FALSE-VERIFIED VS 1/12 BASELINE
          </span>
        </div>

        <div className="mt-4 overflow-x-auto rounded-lg border border-white/[0.08]">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead className="border-b border-white/[0.08] bg-[#07090d] text-zinc-300">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Metric</th>
                <th className="px-3 py-2.5 font-semibold text-emerald-300">Refract Engine v2</th>
                <th className="px-3 py-2.5 font-semibold">Single-LLM + Search</th>
                <th className="px-3 py-2.5 font-semibold">Audit Observation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {prospectiveV2Rows.map((row) => (
                <tr key={row.label} className="bg-[#0d1118] align-top">
                  <td className="px-3 py-2.5 font-medium text-zinc-100">{row.label}</td>
                  <td className="px-3 py-2.5 font-mono font-semibold text-emerald-300 tabular-nums">
                    {row.refract}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-zinc-200 tabular-nums">
                    {row.baseline}
                  </td>
                  <td className="px-3 py-2.5 text-zinc-300">{row.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Frozen v1 Preregistered Results */}
      <section className="rounded-xl border border-white/[0.08] bg-[#0d1118] p-5 sm:p-6">
        <h2 className="text-base font-semibold text-white">
          Study A: Frozen Preregistered Benchmark v1 (40 Real + 20 Controls · Engine e00fc9f)
        </h2>
        <p className="mt-1 text-xs text-zinc-300">
          Baseline executes <code className="font-mono text-zinc-200">{b.model}</code> directly on the exact same screenshot PNGs with matched temperature and token caps.
        </p>

        <div className="mt-4 overflow-x-auto rounded-lg border border-white/[0.08]">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead className="border-b border-white/[0.08] bg-[#07090d] text-zinc-300">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Metric</th>
                <th className="px-3 py-2.5 font-semibold text-emerald-300">Refract (Frozen e00fc9f)</th>
                <th className="px-3 py-2.5 font-semibold">Single-LLM + Search</th>
                <th className="px-3 py-2.5 font-semibold">Audit Context</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {metricRows.map((row) => (
                <tr key={row.label} className="bg-[#0d1118] align-top">
                  <td className="px-3 py-2.5 font-medium text-zinc-100">{row.label}</td>
                  <td className="px-3 py-2.5 font-mono font-semibold text-emerald-300 tabular-nums">
                    {row.refract}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-zinc-200 tabular-nums">
                    {row.baseline}
                  </td>
                  <td className="px-3 py-2.5 text-zinc-300">{row.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Subnet Report Card */}
      <section className="rounded-xl border border-white/[0.08] bg-[#0d1118] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">
              Bittensor Subnet Report Card &amp; 2-Category Ablation Lock
            </h2>
            <p className="mt-0.5 text-xs text-zinc-300">
              SN13 passed the pre-registered 50% tune-split utility gate at 93.3% (14/15) before holdout evaluation.
            </p>
          </div>
          <span className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-emerald-300">
            SN64 + SN22 + SN13 ACTIVE
          </span>
        </div>

        <div className="mt-4 overflow-x-auto rounded-lg border border-white/[0.08]">
          <table className="w-full min-w-[640px] border-collapse text-left text-xs">
            <thead className="border-b border-white/[0.08] bg-[#07090d] text-zinc-300">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Component</th>
                <th className="px-3 py-2.5 font-semibold">Role</th>
                <th className="px-3 py-2.5 font-semibold">Tune (n=15)</th>
                <th className="px-3 py-2.5 font-semibold">Holdout (v1 + v2)</th>
                <th className="px-3 py-2.5 font-semibold">p50 / p95 Latency</th>
                <th className="px-3 py-2.5 font-semibold">Lock</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {subnets.map((sn) => (
                <tr key={sn.id} className="bg-[#0d1118] align-top">
                  <td className="px-3 py-2.5 font-mono font-semibold text-zinc-100">{sn.id}</td>
                  <td className="px-3 py-2.5 text-zinc-300">{sn.role}</td>
                  <td className="px-3 py-2.5 font-mono text-zinc-200 tabular-nums">{sn.tune}</td>
                  <td className="px-3 py-2.5 font-mono text-zinc-200 tabular-nums">{sn.holdout}</td>
                  <td className="px-3 py-2.5 font-mono text-zinc-200 tabular-nums">{sn.latency}</td>
                  <td className="px-3 py-2.5">
                    <span className="inline-block rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-xs font-semibold text-emerald-300">
                      {sn.decision}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Failure Disclosure */}
      <section className="rounded-xl border border-white/[0.08] bg-[#0d1118] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">
              Transparent Failure &amp; Abstention Disclosure ({benchmarkData.failureDisclosure.length} v1 Cases)
            </h2>
            <p className="mt-0.5 text-xs text-zinc-300">
              Every holdout miss, OCR parse error, and conservative fail-closed abstention logged without redaction.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            {(
              [
                ["ALL", `All (${benchmarkData.failureDisclosure.length})`],
                ["TEST", "Test Split"],
                ["CONTROL", "Controls"],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                type="button"
                onClick={() => setFilter(val)}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                  filter === val
                    ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
                    : "border-white/[0.1] bg-[#07090d] text-zinc-300 hover:border-white/25"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 overflow-x-auto rounded-lg border border-white/[0.08]">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead className="border-b border-white/[0.08] bg-[#07090d] text-zinc-300">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Case ID</th>
                <th className="px-3 py-2.5 font-semibold">Source</th>
                <th className="px-3 py-2.5 font-semibold">Expected</th>
                <th className="px-3 py-2.5 font-semibold">Actual</th>
                <th className="px-3 py-2.5 font-semibold">Observed Cause</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {filteredFailures.map((f) => (
                <tr key={f.event_id} className="bg-[#0d1118] align-top">
                  <td className="px-3 py-2.5 font-mono text-zinc-100">{f.event_id}</td>
                  <td className="px-3 py-2.5 font-mono text-zinc-300">{f.source_group}</td>
                  <td className="px-3 py-2.5 font-mono text-emerald-300">{f.expected}</td>
                  <td className="px-3 py-2.5">
                    <span className="inline-flex items-center gap-1 font-mono text-amber-300">
                      {f.actual === "UNVERIFIED" ? (
                        <ShieldCheck className="h-3 w-3" />
                      ) : (
                        <ShieldAlert className="h-3 w-3 text-rose-400" />
                      )}
                      {f.actual}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-zinc-300">{f.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
