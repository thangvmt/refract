"use client";

import { useMemo, useState } from "react";
import { CheckCircle2, ExternalLink, ShieldAlert, ShieldCheck } from "lucide-react";
import benchmarkData from "../../fixtures/benchmark/benchmark-results.json";

type FailureFilter = "ALL" | "TEST" | "CONTROL";

function pct(rate: number): string {
  return `${(rate * 100).toFixed(1)}%`;
}

export function BenchmarkLabTab() {
  const [filter, setFilter] = useState<FailureFilter>("ALL");
  const s = benchmarkData.summary;
  const b = s.baseline;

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
      note: "Remaining 3/8 Refract controls failed closed as UNVERIFIED (action-query bias)",
    },
    {
      label: "Media Forensics Metadata & Unknown Discipline",
      refract: `${s.mediaForensics.metadataSignalMatches} (3 UNKNOWN · 3 SIGNAL_DETECTED)`,
      baseline: "Not supported",
      note: "Stripped social re-encodes return UNKNOWN; metadata never overrides truth",
    },
    {
      label: "Holdout Test-Split Accuracy (n = 25 Real Events)",
      refract: `${s.realAccuracy.k} / ${s.realAccuracy.n} (${pct(s.realAccuracy.rate)} · CI ${pct(s.realAccuracy.lower)}–${pct(s.realAccuracy.upper)})`,
      baseline: `${b.realAccuracy.k} / ${b.realAccuracy.n} (${pct(b.realAccuracy.rate)} · CI ${pct(b.realAccuracy.lower)}–${pct(b.realAccuracy.upper)})`,
      note: "Baseline emitted 1 false-REFUTED (ev_21_bybit); Refract abstained fail-closed",
    },
    {
      label: "In-Sample Tune Accuracy (n = 15 Real Events)",
      refract: `${benchmarkData.tuneAblation.tuneRealAccuracy.k} / ${benchmarkData.tuneAblation.tuneRealAccuracy.n} (${pct(benchmarkData.tuneAblation.tuneRealAccuracy.rate)})`,
      baseline: "—",
      note: "1/15 intentional abstention when screenshot omitted asset ticker (ev_11_binance)",
    },
    {
      label: "Measured Cost & Finney Mainnet Provenance",
      refract: `$${s.refractAvgCostUsd.toFixed(5)} / req · Finney #9726449–#9726478`,
      baseline: `$${b.avgCostUsd.toFixed(5)} / req · Transient prose`,
      note: "3 live Bittensor subnets + cryptographic SHA-256 receipt",
    },
  ];

  const subnets = [
    {
      id: "SN64 Chutes (Qwen4-35B-A3B-TEE)",
      role: "Multimodal OCR extraction + citation-bound summary",
      tune: "15 / 15 HTTP 200",
      holdout: `${s.subnetReportCard.sn64.ok} / ${s.subnetReportCard.sn64.calls} OK (3 prose parse misses)`,
      latency: `${s.subnetReportCard.sn64.p50Ms} ms / ${s.subnetReportCard.sn64.p95Ms} ms`,
      decision: "CORE VERDICT",
    },
    {
      id: "SN22 Desearch (/web)",
      role: "Allowlisted primary-announcement discovery",
      tune: "15 / 15 HTTP 200",
      holdout: `${s.subnetReportCard.sn22.ok} / ${s.subnetReportCard.sn22.calls} OK`,
      latency: `${s.subnetReportCard.sn22.p50Ms} ms / ${s.subnetReportCard.sn22.p95Ms} ms`,
      decision: "CORE VERDICT",
    },
    {
      id: "SN13 Data Universe (OnDemand HTTP/2)",
      role: "Decoupled X first-seen & amplification timeline",
      tune: `14 / 15 (${pct(benchmarkData.tuneAblation.sn13TuneHitRate)})`,
      holdout: `${s.subnetReportCard.sn13.validHits} / ${s.subnetReportCard.sn13.totalCases} (${pct(s.subnetReportCard.sn13.hitRate)})`,
      latency: `${s.subnetReportCard.sn13.p50Ms} ms / ${s.subnetReportCard.sn13.p95Ms} ms`,
      decision: benchmarkData.tuneAblation.sn13Decision,
    },
    {
      id: "Bittensor Finney Mainnet RPC",
      role: "Cryptographic block height/hash timestamp anchor",
      tune: "Active ($0.00)",
      holdout: "Anchored #9726449–#9726478",
      latency: "< 2,500 ms",
      decision: "ANCHOR ($0)",
    },
  ];

  return (
    <div className="space-y-6">
      <section className="rounded-lg border border-[#242834] bg-[#101218] p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white [text-wrap:balance]">
              Preregistered Empirical Benchmark (40 Real Events + 20 Controls)
            </h1>
            <p className="mt-1 max-w-[70ch] text-sm text-zinc-300 [text-wrap:pretty]">
              Engine frozen at commit <code className="font-mono text-emerald-300">e00fc9f</code> before touching the 25-event chronological holdout or 20 counterfactual controls.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              SHA-256 Verified Preregistration
            </span>
            <a
              href={benchmarkData.preregistration.gistUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded border border-[#2c313f] bg-[#090b0f] px-2.5 py-1 font-mono text-zinc-200 hover:border-emerald-500/50"
            >
              Gist Lock
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4 border-t border-[#242834] pt-4 sm:grid-cols-4">
          <div>
            <div className="text-xs text-zinc-400">Negative false-VERIFIED</div>
            <div className="mt-1 font-mono text-lg font-bold text-emerald-300 tabular-nums">
              {s.negativeFalseVerified.k} / {s.negativeFalseVerified.n} (0.0%)
            </div>
          </div>
          <div>
            <div className="text-xs text-zinc-400">SN13 Holdout Hit Rate</div>
            <div className="mt-1 font-mono text-lg font-bold text-zinc-100 tabular-nums">
              {s.subnetReportCard.sn13.validHits} / {s.subnetReportCard.sn13.totalCases} ({pct(s.subnetReportCard.sn13.hitRate)})
            </div>
          </div>
          <div>
            <div className="text-xs text-zinc-400">Tune / Test Real Accuracy</div>
            <div className="mt-1 font-mono text-lg font-bold text-zinc-100 tabular-nums">
              93.3% / {pct(s.realAccuracy.rate)}
            </div>
          </div>
          <div>
            <div className="text-xs text-zinc-400">Measured Full-Run Spend</div>
            <div className="mt-1 font-mono text-lg font-bold text-emerald-300 tabular-nums">
              ${s.cumulativeSpendUsd.toFixed(3)} USD
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-lg border border-[#242834] bg-[#101218] p-5">
        <h2 className="text-base font-semibold text-white">
          Refract vs. Fair Budget-Matched Baseline (1 VLM + 1 Live Web Search)
        </h2>
        <p className="mt-1 text-xs text-zinc-300">
          Baseline executes <code className="font-mono text-zinc-200">{b.model}</code> directly on the exact same screenshot PNGs with matched temperature and token caps.
        </p>

        <div className="mt-4 overflow-x-auto border border-[#242834]">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead className="border-b border-[#242834] bg-[#090b0f] text-zinc-300">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Metric</th>
                <th className="px-3 py-2.5 font-semibold text-emerald-300">Refract (Frozen)</th>
                <th className="px-3 py-2.5 font-semibold">Single-LLM + Search</th>
                <th className="px-3 py-2.5 font-semibold">Audit Context</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242834]">
              {metricRows.map((row) => (
                <tr key={row.label} className="bg-[#101218] align-top">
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

      <section className="rounded-lg border border-[#242834] bg-[#101218] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">
              Bittensor Subnet Report Card &amp; 2-Category Ablation Lock
            </h2>
            <p className="mt-0.5 text-xs text-zinc-300">
              SN13 passed the pre-registered 50% tune-split utility gate at 93.3% (14/15) before holdout evaluation.
            </p>
          </div>
          <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-emerald-300">
            SN64 + SN22 + SN13 ACTIVE
          </span>
        </div>

        <div className="mt-4 overflow-x-auto border border-[#242834]">
          <table className="w-full min-w-[640px] border-collapse text-left text-xs">
            <thead className="border-b border-[#242834] bg-[#090b0f] text-zinc-300">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Component</th>
                <th className="px-3 py-2.5 font-semibold">Role</th>
                <th className="px-3 py-2.5 font-semibold">Tune (n=15)</th>
                <th className="px-3 py-2.5 font-semibold">Holdout (n=45)</th>
                <th className="px-3 py-2.5 font-semibold">p50 / p95 Latency</th>
                <th className="px-3 py-2.5 font-semibold">Lock</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242834]">
              {subnets.map((sn) => (
                <tr key={sn.id} className="bg-[#101218] align-top">
                  <td className="px-3 py-2.5 font-mono font-semibold text-zinc-100">{sn.id}</td>
                  <td className="px-3 py-2.5 text-zinc-300">{sn.role}</td>
                  <td className="px-3 py-2.5 font-mono text-zinc-200 tabular-nums">{sn.tune}</td>
                  <td className="px-3 py-2.5 font-mono text-zinc-200 tabular-nums">{sn.holdout}</td>
                  <td className="px-3 py-2.5 font-mono text-zinc-200 tabular-nums">{sn.latency}</td>
                  <td className="px-3 py-2.5">
                    <span className="inline-block rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                      {sn.decision}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-lg border border-[#242834] bg-[#101218] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">
              Transparent Failure &amp; Abstention Disclosure ({benchmarkData.failureDisclosure.length} Cases)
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
                className={`rounded border px-2.5 py-1 text-xs font-medium ${
                  filter === val
                    ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
                    : "border-[#2c313f] bg-[#090b0f] text-zinc-300 hover:border-zinc-500"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-4 overflow-x-auto border border-[#242834]">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead className="border-b border-[#242834] bg-[#090b0f] text-zinc-300">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Case ID</th>
                <th className="px-3 py-2.5 font-semibold">Source</th>
                <th className="px-3 py-2.5 font-semibold">Expected</th>
                <th className="px-3 py-2.5 font-semibold">Actual</th>
                <th className="px-3 py-2.5 font-semibold">Observed Cause</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242834]">
              {filteredFailures.map((f) => (
                <tr key={f.event_id} className="bg-[#101218] align-top">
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
