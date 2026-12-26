"use client";

import { useMemo, useState } from "react";
import { CheckCircle2, ExternalLink, ShieldAlert, ShieldCheck } from "lucide-react";
import benchmarkData from "../../fixtures/benchmark/benchmark-results.json";
import benchmarkV2Data from "../../fixtures/benchmark/benchmark-v2-results.json";
import benchmarkV3Data from "../../fixtures/benchmark/benchmark-v3-results.json";
import benchmarkV4Data from "../../fixtures/benchmark/benchmark-v4-results.json";
import benchmarkV5Data from "../../fixtures/benchmark/benchmark-v5-results.json";
import benchmarkV6Data from "../../fixtures/benchmark/benchmark-v6-results.json";
import benchmarkV7Data from "../../fixtures/benchmark/benchmark-v7-results.json";
import corpusLedgerData from "../../fixtures/corpus/primary-source-ledger.json";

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
  const s3 = benchmarkV3Data.summary;
  const b3 = s3.baseline;
  const s4 = benchmarkV4Data.summary;
  const b4 = s4.baseline;
  const s5 = benchmarkV5Data.summary;
  const b5 = s5.baseline;
  const s6 = benchmarkV6Data.summary;
  const b6 = s6.baseline;
  const s7 = benchmarkV7Data.summary;
  const b7 = s7.baseline;

  const cumulativeFalseVerifiedK =
    s.negativeFalseVerified.k +
    s2.negativeFalseVerified.k +
    s3.negativeFalseVerified.k +
    s4.negativeFalseVerified.k +
    s5.negativeFalseVerified.k +
    s6.negativeFalseVerified.k +
    s7.negativeFalseVerified.k;
  const cumulativeFalseVerifiedN =
    s.negativeFalseVerified.n +
    s2.negativeFalseVerified.n +
    s3.negativeFalseVerified.n +
    s4.negativeFalseVerified.n +
    s5.negativeFalseVerified.n +
    s6.negativeFalseVerified.n +
    s7.negativeFalseVerified.n;
  const cumulativeSpendUsd =
    s.cumulativeSpendUsd +
    s2.totalSpendUsd +
    s3.totalSpendUsd +
    s4.totalSpendUsd +
    s5.totalSpendUsd +
    s6.totalSpendUsd +
    s7.totalSpendUsd;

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
      note: "Search-engine indexing lags 6-28h on new URLs; Baseline used canonical_fields queries + mirrors (PANews, TokenPost, FX News Group)",
    },
    {
      label: "Live Subnet Availability & Prospective Spend",
      refract: `SN64 ${s2.sn64Ok} · SN22 ${s2.sn22Ok} · SN13 ${s2.sn13Hits}`,
      baseline: `p50 ${b2.p50Ms} ms · $${b2.avgCostUsd.toFixed(5)}/req`,
      note: `Total v2 run spend $0.188159 + $0.092169 = $${s2.totalSpendUsd.toFixed(6)}`,
    },
  ];

  const studyGRealFalseRefutedBaseline = benchmarkV7Data.baselineRows.filter(
    (r) => r.split === "study_g_test" && r.baseline_verdict === "REFUTED"
  ).length;

  const studyGRows = [
    {
      label: "Negative false-VERIFIED Rate (n = 12)",
      refract: `${s7.negativeFalseVerified.k} / ${s7.negativeFalseVerified.n} (${pct(s7.negativeFalseVerified.rate)} · UB ${pct(s7.negativeFalseVerified.upper)})`,
      baseline: `${b7.negativeFalseVerified.k} / ${b7.negativeFalseVerified.n} (${pct(b7.negativeFalseVerified.rate)} · UB ${pct(b7.negativeFalseVerified.upper)})`,
      note: `Bar 1 ${s7.preregBars.bar1_falseVerifiedZero.status} · Cumulative ${cumulativeFalseVerifiedK} / ${cumulativeFalseVerifiedN} (0.0%, UB 4.3%) across Studies A-G`,
    },
    {
      label: "False-REFUTED on Real Events (n = 12)",
      refract: `${s7.realFalseRefuted} / ${s7.realAccuracy.n} (${pct(s7.realFalseRefuted / s7.realAccuracy.n)})`,
      baseline: `${studyGRealFalseRefutedBaseline} / ${b7.realAccuracy.n} (0.0%)`,
      note: `Bar 2 ${s7.preregBars.bar2_realFalseRefutedZero.status} · Zero real announcements falsely refuted across Binance, OKX, and Bybit`,
    },
    {
      label: "Disjoint 100%-Recent Real Accuracy (<=14d, n = 12)",
      refract: `${s7.realAccuracy.k} / ${s7.realAccuracy.n} (${pct(s7.realAccuracy.rate)} · ${s7.primary48hRealAccuracy.k}/${s7.primary48hRealAccuracy.n} 48h, ${s7.secondary14dRealAccuracy.k}/${s7.secondary14dRealAccuracy.n} 14d)`,
      baseline: `${b7.realAccuracy.k} / ${b7.realAccuracy.n} (${pct(b7.realAccuracy.rate)} · ${b7.primary48hRealAccuracy.k}/${b7.primary48hRealAccuracy.n} 48h, ${b7.secondary14dRealAccuracy.k}/${b7.secondary14dRealAccuracy.n} 14d)`,
      note: `Bar 3 ${s7.preregBars.bar3_realAccuracyTarget.status} · right-doc ${s7.rightDocumentReal.k}/${s7.rightDocumentReal.n} (BINANCE 2/2, BYBIT 8/8, OKX 1/2 with ev_v7_02_okx fail-closed UNVERIFIED)`,
    },
    {
      label: "Subtle-Edit Direct REFUTED Recall (n = 8)",
      refract: `${s7.refutedRecall.k} / ${s7.refutedRecall.n} (${pct(s7.refutedRecall.rate)} · right-doc ${s7.rightDocumentRefuted.k}/${s7.rightDocumentRefuted.n})`,
      baseline: `${b7.refutedRecall.k} / ${b7.refutedRecall.n} (${pct(b7.refutedRecall.rate)})`,
      note: `Bar 4 ${s7.preregBars.bar4_refutedRecallTarget.status} · All 8/8 controls refuted on the exact matching primary source URL (Baseline leaked 1 quote-bait VERIFIED)`,
    },
    {
      label: "Missing-Source Fail-Closed UNVERIFIED (n = 4)",
      refract: `${s7.unverifiedFailClosed.k} / ${s7.unverifiedFailClosed.n} (${pct(s7.unverifiedFailClosed.rate)})`,
      baseline: `${b7.unverifiedFailClosed.k} / ${b7.unverifiedFailClosed.n} (${pct(b7.unverifiedFailClosed.rate)})`,
      note: "Refract abstained fail-closed on all 4 fabricated notices; Baseline falsely returned REFUTED on fake Bybit and SEC notices",
    },
    {
      label: "Reliability, Query Health & Split Latency",
      refract: `ERROR ${s7.refractErrorCount}/24 · retries ${s7.refractRetryCount} · verdict p50 ${s7.refractVerdictP50Ms} ms`,
      baseline: `empty ${b7.emptyQueryCount}/24 · timeouts ${b7.timeoutCount} · p50 ${b7.p50Ms} ms`,
      note: `Bar 5 ${s7.preregBars.bar5_reliabilityAndQueries.status} · 0 timeouts; incl SN13 total p50 ${s7.refractP50Ms} ms`,
    },
    {
      label: "Live Subnets & Total Study G Spend",
      refract: `SN64 ${s7.sn64Ok} · SN22 ${s7.sn22Ok} · SN13 ${s7.sn13Hits}`,
      baseline: `$${b7.avgCostUsd.toFixed(5)}/req · $${b7.totalCostUsd.toFixed(6)} total`,
      note: `Total v3.5 spend $${s7.refractTotalCostUsd.toFixed(6)} + $${b7.totalCostUsd.toFixed(6)} = $${s7.totalSpendUsd.toFixed(6)} (cap $1.20)`,
    },
  ];

  const studyFRealFalseRefutedBaseline = benchmarkV6Data.baselineRows.filter(
    (r) => r.split === "study_f_test" && r.baseline_verdict === "REFUTED"
  ).length;

  const studyFRows = [
    {
      label: "Negative false-VERIFIED Rate (n = 12)",
      refract: `${s6.negativeFalseVerified.k} / ${s6.negativeFalseVerified.n} (${pct(s6.negativeFalseVerified.rate)} · UB ${pct(s6.negativeFalseVerified.upper)})`,
      baseline: `${b6.negativeFalseVerified.k} / ${b6.negativeFalseVerified.n} (${pct(b6.negativeFalseVerified.rate)} · UB ${pct(b6.negativeFalseVerified.upper)})`,
      note: "Bar 1 PASS · Cumulative 0 / 74 (0.0%, UB 4.9%) across Studies A-F",
    },
    {
      label: "Subtle-Edit Direct REFUTED Recall (n = 8)",
      refract: `${s6.refutedRecall.k} / ${s6.refutedRecall.n} (${pct(s6.refutedRecall.rate)} · CI ${pct(s6.refutedRecall.lower)}-${pct(s6.refutedRecall.upper)})`,
      baseline: `${b6.refutedRecall.k} / ${b6.refutedRecall.n} (${pct(b6.refutedRecall.rate)})`,
      note: "Bar 4 PASS by verdict: 8/8 edit labels vs 6/8 baseline (6/8 right-document URL match; PNUT ctrl_06 hit perp notice and quote-bait ctrl_07 hit STRN/USDT)",
    },
    {
      label: "False-REFUTED on Real Events (n = 12)",
      refract: `${s6.realFalseRefuted} / ${s6.realAccuracy.n} (${pct(s6.realFalseRefuted / s6.realAccuracy.n)})`,
      baseline: `${studyFRealFalseRefutedBaseline} / ${b6.realAccuracy.n} (0.0%)`,
      note: "Bar 2 NOT MET: ev_v6_04_bybit matched Dec 17 PNUTUSDT perp delisting instead of Dec 24 PNUT spot delisting notice",
    },
    {
      label: "Disjoint 100%-Recent Real Accuracy (<=14d, n = 12)",
      refract: `${s6.realAccuracy.k} / ${s6.realAccuracy.n} (${pct(s6.realAccuracy.rate)} · 0/3 48h, 7/9 14d)`,
      baseline: `${b6.realAccuracy.k} / ${b6.realAccuracy.n} (${pct(b6.realAccuracy.rate)} · 3/3 48h, 7/9 14d)`,
      note: "Bar 3 NOT MET: 7/8 Bybit 14d VERIFIED (1/8 PNUT perp-vs-spot false-REFUTED), 0/4 OKX (3 SN64 finish_reason=length errors, 1 UNVERIFIED)",
    },
    {
      label: "Missing-Source Fail-Closed UNVERIFIED (n = 4)",
      refract: `${s6.unverifiedFailClosed.k} / ${s6.unverifiedFailClosed.n} (${pct(s6.unverifiedFailClosed.rate)})`,
      baseline: `${b6.unverifiedFailClosed.k} / ${b6.unverifiedFailClosed.n} (${pct(b6.unverifiedFailClosed.rate)})`,
      note: "Both systems returned REFUTED on ctrl_v6_unverified_04_sec_fake vs 2022 SEC BlockFi Lending release",
    },
    {
      label: "Reliability, Query Health & Split Latency",
      refract: `ERROR ${s6.refractErrorCount}/24 · verdict p50 ${s6.refractVerdictP50Ms} ms`,
      baseline: `empty ${b6.emptyQueryCount}/24 · p50 ${b6.p50Ms} ms`,
      note: `Bar 5 NOT MET: 3/24 SN64 empty finish_reason=length (0 timeouts); verdict p50 fast at ${s6.refractVerdictP50Ms} ms (incl SN13 ${s6.refractP50Ms} ms)`,
    },
    {
      label: "Live Subnets & Total Study F Spend",
      refract: `SN64 ${s6.sn64Ok} · SN22 ${s6.sn22Ok} · SN13 ${s6.sn13Hits}`,
      baseline: `$${b6.avgCostUsd.toFixed(5)}/req · $${b6.totalCostUsd.toFixed(6)} total`,
      note: `Total v3.4.2 spend $${s6.refractTotalCostUsd.toFixed(6)} + $${b6.totalCostUsd.toFixed(6)} = $${s6.totalSpendUsd.toFixed(6)} (cap $1.20)`,
    },
  ];

  const studyERealFalseRefutedBaseline = benchmarkV5Data.baselineRows.filter(
    (r) => r.split === "study_e_test" && r.baseline_verdict === "REFUTED"
  ).length;

  const studyERows = [
    {
      label: "Negative false-VERIFIED Rate (n = 12)",
      refract: `${s5.negativeFalseVerified.k} / ${s5.negativeFalseVerified.n} (${pct(s5.negativeFalseVerified.rate)} · UB ${pct(s5.negativeFalseVerified.upper)})`,
      baseline: `${b5.negativeFalseVerified.k} / ${b5.negativeFalseVerified.n} (${pct(b5.negativeFalseVerified.rate)} · UB ${pct(b5.negativeFalseVerified.upper)})`,
      note: "Bar 1 PASS · Cumulative 0 / 62 (0.0%) across Studies A-E",
    },
    {
      label: "False-REFUTED on Real Events (n = 12)",
      refract: `${s5.realFalseRefuted} / ${s5.realAccuracy.n} (${pct(s5.realFalseRefuted / s5.realAccuracy.n)})`,
      baseline: `${studyERealFalseRefutedBaseline} / ${b5.realAccuracy.n} (0.0%)`,
      note: "Bar 2 NOT MET: ev_v5_09_okx 1-char OCR typo BILL vs BILI triggered REFUTED against real OKX notice [SRC-1]",
    },
    {
      label: "Disjoint Real-Event Accuracy (n = 12)",
      refract: `${s5.realAccuracy.k} / ${s5.realAccuracy.n} (${pct(s5.realAccuracy.rate)} · CI ${pct(s5.realAccuracy.lower)}-${pct(s5.realAccuracy.upper)})`,
      baseline: `${b5.realAccuracy.k} / ${b5.realAccuracy.n} (${pct(b5.realAccuracy.rate)})`,
      note: "Bar 3 NOT MET: camelCase OKX tickers (xKO/xTSM/xBRKB) failed uppercase assetMatcher; 45d Bybit notices missed feed depth vs baseline snippets",
    },
    {
      label: "Subtle-Edit Direct REFUTED Recall (n = 8)",
      refract: `${s5.refutedRecall.k} / ${s5.refutedRecall.n} (${pct(s5.refutedRecall.rate)} · CI ${pct(s5.refutedRecall.lower)}-${pct(s5.refutedRecall.upper)})`,
      baseline: `${b5.refutedRecall.k} / ${b5.refutedRecall.n} (${pct(b5.refutedRecall.rate)})`,
      note: "Bar 4 NOT MET: same camelCase xKO/xTSM/xBRKB assetMatcher miss (5 OKX controls) plus 1 Bybit 45d search miss -> UNVERIFIED",
    },
    {
      label: "Missing-Source Fail-Closed UNVERIFIED (n = 4)",
      refract: `${s5.unverifiedFailClosed.k} / ${s5.unverifiedFailClosed.n} (${pct(s5.unverifiedFailClosed.rate)})`,
      baseline: `${b5.unverifiedFailClosed.k} / ${b5.unverifiedFailClosed.n} (${pct(b5.unverifiedFailClosed.rate)})`,
      note: "4/4 fail-closed on forged domains; Blind PNG Baseline leaked 1 false-REFUTED (ctrl_v5_unverified_04_sec_fake)",
    },
    {
      label: "Reliability, Query Health & Split Latency (Bar 5 PASS)",
      refract: `ERROR ${s5.refractErrorCount}/24 · verdict p50 ${s5.refractVerdictP50Ms} ms`,
      baseline: `empty ${b5.emptyQueryCount}/24 · p50 ${b5.p50Ms} ms`,
      note: `Bar 5 PASS: errors dropped 5/20 -> ${s5.refractErrorCount}/24, baseline empty 4/20 -> ${b5.emptyQueryCount}/24 (incl SN13 p50 ${s5.refractP50Ms} ms)`,
    },
    {
      label: "Live Subnets & Total Study E Spend",
      refract: `SN64 ${s5.sn64Ok} · SN22 ${s5.sn22Ok} · SN13 ${s5.sn13Hits}`,
      baseline: `$${b5.avgCostUsd.toFixed(5)}/req · $${b5.totalCostUsd.toFixed(6)} total`,
      note: `Total v3.3 spend $${s5.refractTotalCostUsd.toFixed(6)} + $${b5.totalCostUsd.toFixed(6)} = $${s5.totalSpendUsd.toFixed(6)} (cap $1.20)`,
    },
  ];

  const studyDRealFalseRefutedBaseline = benchmarkV4Data.baselineRows.filter(
    (r) => r.split === "study_d_test" && r.baseline_verdict === "REFUTED"
  ).length;

  const studyDRows = [
    {
      label: "Negative false-VERIFIED Rate (n = 12)",
      refract: `${s4.negativeFalseVerified.k} / ${s4.negativeFalseVerified.n} (${pct(s4.negativeFalseVerified.rate)} · UB ${pct(s4.negativeFalseVerified.upper)})`,
      baseline: `${b4.negativeFalseVerified.k} / ${b4.negativeFalseVerified.n} (${pct(b4.negativeFalseVerified.rate)} · UB ${pct(b4.negativeFalseVerified.upper)})`,
      note: "Bar 1 PASS · Cumulative 0 / 50 (0.0%) across Studies A+B+C+D",
    },
    {
      label: "False-REFUTED on Real Events (n = 8)",
      refract: `${s4.realFalseRefuted} / ${s4.realAccuracy.n} (0.0%)`,
      baseline: `${studyDRealFalseRefutedBaseline} / ${b4.realAccuracy.n}`,
      note: "Bar 2 PASS · 0/8 in Study D (3 timed out) vs 1/8 on Blind PNG Baseline",
    },
    {
      label: "Primary Tier (<= 48h) Real Accuracy (n = 2)",
      refract: `${s4.primary48hRealAccuracy.k} / ${s4.primary48hRealAccuracy.n} (${pct(s4.primary48hRealAccuracy.rate)})`,
      baseline: `${b4.primary48hRealAccuracy.k} / ${b4.primary48hRealAccuracy.n} (${pct(b4.primary48hRealAccuracy.rate)})`,
      note: "PNUT · direct feed 46 ms · benchmark run 19.826 s including SN13; both baseline <=48h calls timed out",
    },
    {
      label: "Disjoint Real-Event Accuracy (n = 8)",
      refract: `${s4.realAccuracy.k} / ${s4.realAccuracy.n} (${pct(s4.realAccuracy.rate)} · CI ${pct(s4.realAccuracy.lower)}-${pct(s4.realAccuracy.upper)})`,
      baseline: `${b4.realAccuracy.k} / ${b4.realAccuracy.n} (${pct(b4.realAccuracy.rate)})`,
      note: "Bar 3 NOT MET (>=6/8): non-timeout real 3/5 vs 2/5; 3 SN64 28s timeouts, 1 OKX help/section hub, 1 OCR SOXXX",
    },
    {
      label: "Subtle-Edit Direct REFUTED Recall (n = 8)",
      refract: `${s4.refutedRecall.k} / ${s4.refutedRecall.n} (${pct(s4.refutedRecall.rate)} · CI ${pct(s4.refutedRecall.lower)}-${pct(s4.refutedRecall.upper)})`,
      baseline: `${b4.refutedRecall.k} / ${b4.refutedRecall.n} (${pct(b4.refutedRecall.rate)})`,
      note: "Bar 4 NOT MET (>=6/8): non-timeout REFUTED 5/7 vs 5/7 (tie); 1 timeout, 1 OCR PNOT, 1 wrong Binance notice (ADX)",
    },
    {
      label: "Missing-Source Fail-Closed UNVERIFIED (n = 4)",
      refract: `${s4.unverifiedFailClosed.k} / ${s4.unverifiedFailClosed.n} (${pct(s4.unverifiedFailClosed.rate)})`,
      baseline: `${b4.unverifiedFailClosed.k} / ${b4.unverifiedFailClosed.n} (${pct(b4.unverifiedFailClosed.rate)})`,
      note: `3/4 verified UNVERIFIED, 1/4 SEC mock hit SN64 28s timeout; Baseline empty_query_count = ${b4.emptyQueryCount}/20 (Bar 5 NOT MET vs 0/20)`,
    },
    {
      label: "Live Subnets & Total Study D Spend",
      refract: `SN64 ${s4.sn64Ok} · SN22 ${s4.sn22Ok} · SN13 ${s4.sn13Hits}`,
      baseline: `p50 ${b4.p50Ms} ms · $${b4.avgCostUsd.toFixed(5)}/req`,
      note: `Total v3.2 spend $${s4.refractTotalCostUsd.toFixed(6)} + $${b4.totalCostUsd.toFixed(6)} = $${s4.totalSpendUsd.toFixed(6)} (cap $1.00)`,
    },
  ];

  const studyCRealFalseRefutedBaseline = benchmarkV3Data.baselineRows.filter(
    (r) => r.split === "study_c_test" && r.baseline_verdict === "REFUTED"
  ).length;

  const studyCRows = [
    {
      label: "Negative false-VERIFIED Rate (n = 12)",
      refract: `${s3.negativeFalseVerified.k} / ${s3.negativeFalseVerified.n} (${pct(s3.negativeFalseVerified.rate)} · UB ${pct(s3.negativeFalseVerified.upper)})`,
      baseline: `${b3.negativeFalseVerified.k} / ${b3.negativeFalseVerified.n} (${pct(b3.negativeFalseVerified.rate)} · UB ${pct(b3.negativeFalseVerified.upper)})`,
      note: "Zero false promotions across Studies A+B+C cumulative 0 / 38 (0.0%)",
    },
    {
      label: "Disjoint Real-Event Accuracy (n = 8)",
      refract: `${s3.realAccuracy.k} / ${s3.realAccuracy.n} (${pct(s3.realAccuracy.rate)} · CI ${pct(s3.realAccuracy.lower)}-${pct(s3.realAccuracy.upper)})`,
      baseline: `${b3.realAccuracy.k} / ${b3.realAccuracy.n} (${pct(b3.realAccuracy.rate)})`,
      note: `Strict 11/20 Baseline empty-query caveat disclosed (on 3 real with query: 3/3 vs 3/3); ${s3.realFalseRefuted}/8 real false-REFUTED`,
    },
    {
      label: "Subtle-Edit Direct REFUTED Recall (n = 8)",
      refract: `${s3.refutedRecall.k} / ${s3.refutedRecall.n} (${pct(s3.refutedRecall.rate)} · CI ${pct(s3.refutedRecall.lower)}-${pct(s3.refutedRecall.upper)})`,
      baseline: `${b3.refutedRecall.k} / ${b3.refutedRecall.n} (${pct(b3.refutedRecall.rate)})`,
      note: "+50.0pp higher adversarial forgery recall than Blind PNG Baseline; remaining 3 abstained fail-closed UNVERIFIED",
    },
    {
      label: "Missing-Source Fail-Closed UNVERIFIED (n = 4)",
      refract: `${s3.unverifiedFailClosed.k} / ${s3.unverifiedFailClosed.n} (${pct(s3.unverifiedFailClosed.rate)})`,
      baseline: `${b3.unverifiedFailClosed.k} / ${b3.unverifiedFailClosed.n} (${pct(b3.unverifiedFailClosed.rate)})`,
      note: `Disclosed 1 SEC topic-page ordering false-REFUTED (never VERIFIED); real-event false-REFUTED 1/8 vs ${studyCRealFalseRefutedBaseline}/8`,
    },
    {
      label: "Live Subnets, Direct Feeds & Total Spend",
      refract: `SN64 ${s3.sn64Ok} · SN22 ${s3.sn22Ok} · SN13 ${s3.sn13Hits}`,
      baseline: `p50 ${b3.p50Ms} ms · $${b3.avgCostUsd.toFixed(5)}/req`,
      note: `Total v3 run spend $${s3.refractTotalCostUsd.toFixed(6)} + $${b3.totalCostUsd.toFixed(6)} = $${s3.totalSpendUsd.toFixed(6)}`,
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
      {/* Header band with prism seam */}
      <section className="overflow-hidden rounded-md border border-white/[0.11] bg-[#101216]">
        <div className="prism-seam" />
        <div className="p-5 sm:p-6">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white [text-wrap:balance]">
              Empirical Benchmarks: Studies A-G (Latest Zero-Amendment 100%-Recent Holdout v3.5)
            </h1>
            <p className="mt-1 max-w-[60ch] text-sm text-zinc-300 [text-wrap:pretty]">
              Frozen Studies A (<code className="font-mono text-emerald-300">e00fc9f</code>), B (<code className="font-mono text-sky-300">cbde527</code>), C (<code className="font-mono text-amber-300">a81522b</code>), D (<code className="font-mono text-emerald-300">cfdc79f</code>), E (<code className="font-mono text-sky-300">f79e56e</code>), F (<code className="font-mono text-amber-300">3426ddf</code>), and Study G (<code className="font-mono text-emerald-300">534b33f</code>) published transparently with PASS/NOT MET grades.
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
            <div className="text-xs text-zinc-400">Neg-Control false-VERIFIED (A-G)</div>
            <div className="mt-1 font-mono text-lg font-bold text-emerald-300 tabular-nums">
              {cumulativeFalseVerifiedK} / {cumulativeFalseVerifiedN} (0.0%)
            </div>
            <div className="mt-0.5 text-[11px] text-zinc-500">
              1 mislabeled Study G real case disclosed in Erratum (v3.7: UNVERIFIED)
            </div>
          </div>
          <div>
            <div className="text-xs text-zinc-400">Study G REFUTED Recall (Bar 4 PASS)</div>
            <div className="mt-1 font-mono text-lg font-bold text-emerald-300 tabular-nums">
              {s7.refutedRecall.k}/{s7.refutedRecall.n} vs {b7.refutedRecall.k}/{b7.refutedRecall.n}
            </div>
          </div>
          <div>
            <div className="text-xs text-zinc-400">Study G Real vs Baseline (&lt;=14d)</div>
            <div className="mt-1 font-mono text-lg font-bold text-emerald-300 tabular-nums">
              {s7.realAccuracy.k}/{s7.realAccuracy.n} vs {b7.realAccuracy.k}/{b7.realAccuracy.n}
            </div>
          </div>
          <div>
            <div className="text-xs text-zinc-400">Combined 7-Study Spend</div>
            <div className="mt-1 font-mono text-lg font-bold text-emerald-300 tabular-nums">
              ${cumulativeSpendUsd.toFixed(3)} USD
            </div>
          </div>
        </div>
        </div>
      </section>

      {/* Study G Zero-Amendment 100%-Recent Holdout v3.5 */}
      <section className="rounded-md border border-emerald-500/35 bg-[#101216] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">
              Study G: Zero-Amendment 100%-Recent Holdout v3.5 (24 Disjoint Cases · Engine {benchmarkV7Data.engineCommit})
            </h2>
            <p className="mt-1 max-w-[60ch] text-xs text-zinc-300 [text-wrap:pretty]">
              Strict zero-amendment SHA-256 lock (<code className="font-mono text-zinc-200">{benchmarkV7Data.preregistrationSha256.slice(0, 12)}</code>), 100% of real notices &lt;=14d (8 PRIMARY_48H, 4 SECONDARY_14D, 0 backfill). Frozen Study G scored 5/5 bars; post-hoc Section 6 Erratum notes 2 multi-date label issues (ev_v7_02_okx, ev_v7_07_okx -&gt; 10/10 clean-label real vs 8/10 baseline) and 4/24 unparseable baseline rows. Proof-publishing and v3.6/v3.7 modules are isolated from the frozen run.
            </p>
          </div>
          <span className="rounded-md border border-emerald-500/45 bg-emerald-500/15 px-2.5 py-1 font-mono text-xs font-semibold text-emerald-300">
            5/5 PREREG BARS PASS · 11/12 REAL · 8/8 RIGHT-DOC REFUTED
          </span>
        </div>

        <div className="mt-4 overflow-x-auto border-y border-white/[0.08]">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead className="border-b border-white/[0.08] bg-[#07090d] text-zinc-300">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Metric</th>
                <th className="px-3 py-2.5 font-semibold text-emerald-300">Refract Engine v3.5</th>
                <th className="px-3 py-2.5 font-semibold">Blind PNG Baseline</th>
                <th className="px-3 py-2.5 font-semibold">Audit Observation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {studyGRows.map((row) => (
                <tr key={row.label} className="bg-[#0d1118] align-top">
                  <td className="px-3 py-2.5 font-medium text-zinc-100">{row.label}</td>
                  <td className="px-3 py-2.5 font-mono font-semibold text-emerald-300 tabular-nums">
                    {row.refract}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-zinc-200 tabular-nums">
                    {row.baseline}
                  </td>
                  <td className="px-3 py-2.5 text-zinc-300">
                    <p className="max-w-[52ch] [text-wrap:pretty]">{row.note}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Study F Zero-Amendment 100%-Recent Holdout v3.4.2 */}
      <section className="rounded-md border border-white/[0.11] bg-[#101216] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">
              Study F: Zero-Amendment 100%-Recent Holdout v3.4.2 (24 Disjoint Cases · Engine {benchmarkV6Data.engineCommit})
            </h2>
            <p className="mt-1 max-w-[58ch] text-xs text-zinc-300 [text-wrap:pretty]">
              Strict zero-amendment SHA-256 lock (<code className="font-mono text-zinc-200">{benchmarkV6Data.preregistrationSha256.slice(0, 12)}</code>), 100% of real notices &lt;=14d (3 PRIMARY_48H, 9 SECONDARY_14D, 0 backfill). Bar 1 (0/12 false-VERIFIED) and Bar 4 (8/8 REFUTED) passed; 3 OKX SN64 finish_reason=length truncations and 1 Bybit PNUT notice collision disclosed verbatim. Non-holdout post-fix replay on archived Study E sources: 12/12 VERIFIED.
            </p>
          </div>
          <span className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-emerald-300">
            2/5 PREREG BARS PASS · 0/12 FALSE-VERIFIED · 8/8 REFUTED
          </span>
        </div>

        <div className="mt-4 overflow-x-auto border-y border-white/[0.08]">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead className="border-b border-white/[0.08] bg-[#07090d] text-zinc-300">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Metric</th>
                <th className="px-3 py-2.5 font-semibold text-emerald-300">Refract Engine v3.4.2</th>
                <th className="px-3 py-2.5 font-semibold">Blind PNG Baseline</th>
                <th className="px-3 py-2.5 font-semibold">Audit Observation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {studyFRows.map((row) => (
                <tr key={row.label} className="bg-[#0d1118] align-top">
                  <td className="px-3 py-2.5 font-medium text-zinc-100">{row.label}</td>
                  <td className="px-3 py-2.5 font-mono font-semibold text-emerald-300 tabular-nums">
                    {row.refract}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-zinc-200 tabular-nums">
                    {row.baseline}
                  </td>
                  <td className="px-3 py-2.5 text-zinc-300">
                    <p className="max-w-[52ch] [text-wrap:pretty]">{row.note}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Study E Zero-Amendment Fresh Multi-Source Holdout v3.3 */}
      <section className="rounded-md border border-white/[0.11] bg-[#101216] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">
              Study E: Zero-Amendment Fresh Multi-Source Holdout v3.3 (24 Disjoint Cases · Engine {benchmarkV5Data.engineCommit})
            </h2>
            <p className="mt-1 max-w-[56ch] text-xs text-zinc-300 [text-wrap:pretty]">
              Strict zero-amendment SHA-256 lock (<code className="font-mono text-zinc-200">{benchmarkV5Data.preregistrationSha256.slice(0, 12)}</code>) prior to execution. Reliability held (1/24 timeout, 0/24 baseline empty), while camelCase tokenized equity misses and BILL/BILI OCR slip are disclosed verbatim.
            </p>
          </div>
          <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-amber-300">
            2/5 PREREG BARS PASS · 0/12 FALSE-VERIFIED · BAR 5 PASS
          </span>
        </div>

        <div className="mt-4 overflow-x-auto border-y border-white/[0.08]">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead className="border-b border-white/[0.08] bg-[#07090d] text-zinc-300">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Metric</th>
                <th className="px-3 py-2.5 font-semibold text-emerald-300">Refract Engine v3.3</th>
                <th className="px-3 py-2.5 font-semibold">Blind PNG Baseline</th>
                <th className="px-3 py-2.5 font-semibold">Audit Observation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {studyERows.map((row) => (
                <tr key={row.label} className="bg-[#0d1118] align-top">
                  <td className="px-3 py-2.5 font-medium text-zinc-100">{row.label}</td>
                  <td className="px-3 py-2.5 font-mono font-semibold text-emerald-300 tabular-nums">
                    {row.refract}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-zinc-200 tabular-nums">
                    {row.baseline}
                  </td>
                  <td className="px-3 py-2.5 text-zinc-300">
                    <p className="max-w-[52ch] [text-wrap:pretty]">{row.note}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Study D Zero-Amendment Fresh Direct-Feed Holdout v3.2 */}
      <section className="rounded-md border border-white/[0.11] bg-[#101216] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">
              Study D: Zero-Amendment Fresh Holdout v3.2 (20 Disjoint Cases · Engine {benchmarkV4Data.engineCommit})
            </h2>
            <p className="mt-1 max-w-[56ch] text-xs text-zinc-300 [text-wrap:pretty]">
              Strict zero-amendment SHA-256 lock (<code className="font-mono text-zinc-200">{benchmarkV4Data.preregistrationSha256.slice(0, 12)}</code>) prior to execution. Prioritizes &lt;=48h Binance/OKX notices with SN64 28s timeout and Baseline {b4.emptyQueryCount}/20 empty-query audit disclosed verbatim.
            </p>
          </div>
          <span className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-emerald-300">
            2/5 PREREG BARS PASS · 0/12 FALSE-VERIFIED · 0/8 FALSE-REFUTED
          </span>
        </div>

        <div className="mt-4 overflow-x-auto border-y border-white/[0.08]">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead className="border-b border-white/[0.08] bg-[#07090d] text-zinc-300">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Metric</th>
                <th className="px-3 py-2.5 font-semibold text-emerald-300">Refract Engine v3.2</th>
                <th className="px-3 py-2.5 font-semibold">Blind PNG Baseline</th>
                <th className="px-3 py-2.5 font-semibold">Audit Observation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {studyDRows.map((row) => (
                <tr key={row.label} className="bg-[#0d1118] align-top">
                  <td className="px-3 py-2.5 font-medium text-zinc-100">{row.label}</td>
                  <td className="px-3 py-2.5 font-mono font-semibold text-emerald-300 tabular-nums">
                    {row.refract}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-zinc-200 tabular-nums">
                    {row.baseline}
                  </td>
                  <td className="px-3 py-2.5 text-zinc-300">
                    <p className="max-w-[52ch] [text-wrap:pretty]">{row.note}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Study C Disjoint Direct-Feed v3.1 Results */}
      <section className="rounded-md border border-white/[0.11] bg-[#101216] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">
              Study C: Exploratory Amended Holdout v3.1 (20 Disjoint Cases · Engine a81522b)
            </h2>
            <p className="mt-1 max-w-[56ch] text-xs text-zinc-300 [text-wrap:pretty]">
              Amended after 5m (<code className="font-mono text-zinc-200">1bf57c2</code> to <code className="font-mono text-zinc-200">28341f9</code>) to Dec 8 cutoff; 11/20 Blind PNG Baseline rows skipped search (empty queries due to max_tokens=180). Disclosed in full in Benchmark Report v3.
            </p>
          </div>
          <span className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-amber-300">
            PRE-REG BARS NOT MET · 11/20 BASELINE EMPTY-QUERY DISCLOSED
          </span>
        </div>

        <div className="mt-4 overflow-x-auto border-y border-white/[0.08]">
          <table className="w-full min-w-[680px] border-collapse text-left text-xs">
            <thead className="border-b border-white/[0.08] bg-[#07090d] text-zinc-300">
              <tr>
                <th className="px-3 py-2.5 font-semibold">Metric</th>
                <th className="px-3 py-2.5 font-semibold text-emerald-300">Refract Engine v3.1</th>
                <th className="px-3 py-2.5 font-semibold">Blind PNG Baseline</th>
                <th className="px-3 py-2.5 font-semibold">Audit Observation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {studyCRows.map((row) => (
                <tr key={row.label} className="bg-[#0d1118] align-top">
                  <td className="px-3 py-2.5 font-medium text-zinc-100">{row.label}</td>
                  <td className="px-3 py-2.5 font-mono font-semibold text-emerald-300 tabular-nums">
                    {row.refract}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-zinc-200 tabular-nums">
                    {row.baseline}
                  </td>
                  <td className="px-3 py-2.5 text-zinc-300">
                    <p className="max-w-[52ch] [text-wrap:pretty]">{row.note}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Prospective v2 Results */}
      <section className="rounded-md border border-white/[0.11] bg-[#101216] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white">
              Study B: Prospective Holdout v2 (19 Fresh Post-Dec-14 Cases · Engine cbde527)
            </h2>
            <p className="mt-1 max-w-[56ch] text-xs text-zinc-300 [text-wrap:pretty]">
              Engine v2 fixed quote-currency bait, deposit-date distraction, SN64 prose repair, and action-neutral SN22 queries on brand-new notices after 2026-12-14.
            </p>
          </div>
          <span className="rounded-md border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-sky-300">
            0/12 FALSE-VERIFIED VS 1/12 BASELINE
          </span>
        </div>

        <div className="mt-4 overflow-x-auto border-y border-white/[0.08]">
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
                  <td className="px-3 py-2.5 text-zinc-300">
                    <p className="max-w-[52ch] [text-wrap:pretty]">{row.note}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Frozen v1 Preregistered Results */}
      <section className="rounded-md border border-white/[0.11] bg-[#101216] p-5 sm:p-6">
        <h2 className="text-base font-semibold text-white">
          Study A: Frozen Preregistered Benchmark v1 (40 Real + 20 Controls · Engine e00fc9f)
        </h2>
        <p className="mt-1 text-xs text-zinc-300">
          Baseline executes <code className="font-mono text-zinc-200">{b.model}</code> directly on the exact same screenshot PNGs with matched temperature and token caps.
        </p>

        <div className="mt-4 overflow-x-auto border-y border-white/[0.08]">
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
                  <td className="px-3 py-2.5 text-zinc-300">
                    <p className="max-w-[52ch] [text-wrap:pretty]">{row.note}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Subnet Report Card */}
      <section className="rounded-md border border-white/[0.11] bg-[#101216] p-5 sm:p-6">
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

        <div className="mt-4 overflow-x-auto border-y border-white/[0.08]">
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
      <section className="rounded-md border border-white/[0.11] bg-[#101216] p-5 sm:p-6">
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

        <div className="mt-4 overflow-x-auto border-y border-white/[0.08]">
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
                  <td className="px-3 py-2.5 text-zinc-300">
                    <p className="max-w-[52ch] [text-wrap:pretty]">{f.reason}</p>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Hash-Chained Primary-Source Corpus Ledger (0-token continuous monitor) */}
      <section className="rounded-md border border-white/[0.09] bg-[#101216] p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[#F3F2EE]">
              Live Primary-Source Corpus Ledger (Hash-Chained)
            </h2>
            <p className="mt-1 max-w-[60ch] text-xs text-[#A1A5B0]">
              Zero-token official feed archive tracking Binance, OKX, Bybit, Upbit, and SEC
              announcements via deterministic SHA-256 hash chaining.
            </p>
          </div>
          <span className="rounded border border-[#2EA06F]/45 bg-[#2EA06F]/10 px-2.5 py-1 font-mono text-xs font-medium text-[#6EE7B7] tabular-nums">
            {corpusLedgerData.totalEntries} Notices Tracked
          </span>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-5">
          {(["BINANCE", "OKX", "BYBIT", "UPBIT", "SEC"] as const).map((src) => (
            <div
              key={src}
              className="rounded border border-white/[0.08] bg-[#090A0D] px-3 py-2.5"
            >
              <div className="font-mono text-xs text-[#8E939E]">{src}</div>
              <div className="mt-1 font-mono text-lg font-semibold text-[#F3F2EE] tabular-nums">
                {corpusLedgerData.bySource[src] ?? 0}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-3 font-mono text-xs text-[#8E939E] tabular-nums">
          <span>Chain Head SHA-256: {corpusLedgerData.chainHeadSha256.slice(0, 24)}...</span>
          <span>
            Last Sync: {corpusLedgerData.lastSyncUtc ? corpusLedgerData.lastSyncUtc.slice(0, 19) : "pending"}Z
            {" · "}
            {corpusLedgerData.dailyRuns.length} run(s)
          </span>
        </div>
      </section>
    </div>
  );
}
