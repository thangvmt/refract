"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  ExternalLink,
  FileSearch,
  ImagePlus,
  KeyRound,
  RotateCcw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  Sliders,
  Sparkles,
  Trash2,
} from "lucide-react";
import type {
  ClaimFields,
  ProofReceipt,
  SpreadContext,
  SubnetStatus,
  SubnetTraceEntry,
  Verdict,
} from "@/lib/schemas";
import { BenchmarkLabTab } from "./BenchmarkLabTab";
import { ModBotTab } from "./ModBotTab";
import { ProofCardModal } from "./ProofCardModal";
import { ReceiptApiModal } from "./ReceiptApiModal";
import { SubnetTraceDrawer } from "./SubnetTraceDrawer";
import { TurnstileWidget } from "./TurnstileWidget";
import {
  CLAIM_ACTION_OPTIONS,
  CLAIM_SCOPE_OPTIONS,
  SNAPSHOT_SCENARIO_META,
  type SnapshotScenarioId,
  type VerifyApiError,
  type VerifyApiResponse,
  type VerifyPool,
  statusBadgeLabel,
} from "./types";

interface RefractAppProps {
  initialReceipt: ProofReceipt;
  initialScenarioId: SnapshotScenarioId;
}

type WorkspaceTab = "VERIFY" | "BENCHMARK" | "BOTS";

const VERDICT_STYLES: Record<
  Verdict,
  {
    pill: string;
    border: string;
    surface: string;
    label: string;
  }
> = {
  VERIFIED: {
    pill: "border-emerald-500/50 bg-emerald-500/15 text-emerald-300",
    border: "border-emerald-500/40",
    surface: "bg-emerald-500/[0.04]",
    label: "VERIFIED BY PRIMARY SOURCE",
  },
  REFUTED: {
    pill: "border-rose-500/50 bg-rose-500/15 text-rose-300",
    border: "border-rose-500/40",
    surface: "bg-rose-500/[0.04]",
    label: "REFUTED BY PRIMARY SOURCE",
  },
  DISPUTED: {
    pill: "border-amber-500/50 bg-amber-500/15 text-amber-300",
    border: "border-amber-500/40",
    surface: "bg-amber-500/[0.04]",
    label: "DISPUTED",
  },
  UNVERIFIED: {
    pill: "border-slate-500/50 bg-slate-500/15 text-slate-200",
    border: "border-slate-500/40",
    surface: "bg-slate-500/[0.04]",
    label: "UNVERIFIED (FAIL-CLOSED)",
  },
};

function subnetStatusBadge(status: SubnetStatus): string {
  switch (status) {
    case "LIVE_SUBNET":
      return "border-emerald-500/40 bg-emerald-500/10 text-emerald-300";
    case "SNAPSHOT_REPLAY":
      return "border-sky-500/40 bg-sky-500/10 text-sky-300";
    case "LOCAL_RULE":
      return "border-zinc-600 bg-zinc-800/80 text-zinc-200";
    case "UNAVAILABLE":
      return "border-rose-500/40 bg-rose-500/10 text-rose-300";
  }
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function renderHighlightedClause(clause: string, receipt: ProofReceipt) {
  const tokens = new Set<string>();
  if (receipt.claim.asset && receipt.claim.asset !== "UNKNOWN" && receipt.claim.asset !== "CRYPTO") {
    tokens.add(receipt.claim.asset);
  }
  if (receipt.officialClaim?.asset && receipt.officialClaim.asset !== "UNKNOWN" && receipt.officialClaim.asset !== "CRYPTO") {
    tokens.add(receipt.officialClaim.asset);
  }
  for (const p of receipt.claim.pairs ?? []) tokens.add(p);
  for (const p of receipt.officialClaim?.pairs ?? []) tokens.add(p);
  if (receipt.claim.pair) tokens.add(receipt.claim.pair);
  if (receipt.officialClaim?.pair) tokens.add(receipt.officialClaim.pair);
  if (receipt.claim.effectiveDate) tokens.add(receipt.claim.effectiveDate);
  if (receipt.officialClaim?.effectiveDate) tokens.add(receipt.officialClaim.effectiveDate);

  const list = Array.from(tokens).filter((t) => t.trim().length >= 2);
  if (list.length === 0) {
    return <span>{clause}</span>;
  }

  const pattern = new RegExp(`(${list.map(escapeRegExp).join("|")})`, "gi");
  const segments = clause.split(pattern);
  const lowerSet = new Set(list.map((t) => t.toLowerCase()));

  return (
    <>
      {segments.map((part, idx) =>
        lowerSet.has(part.toLowerCase()) ? (
          <mark
            key={`${part}-${idx}`}
            className="rounded bg-emerald-500/20 px-1 py-0.5 font-mono text-emerald-200"
          >
            {part}
          </mark>
        ) : (
          <span key={`${part}-${idx}`}>{part}</span>
        )
      )}
    </>
  );
}

async function downscaleImageToBase64(file: File): Promise<{
  base64DataUrl: string;
  originalBytes: number;
}> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Could not decode uploaded image"));
      el.src = objectUrl;
    });

    const maxDim = 1280;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas context unavailable");
    }
    ctx.drawImage(img, 0, 0, width, height);

    const outputMime =
      file.type === "image/jpeg" || file.type === "image/webp"
        ? file.type
        : "image/png";
    const base64DataUrl = canvas.toDataURL(outputMime, 0.9);
    return { base64DataUrl, originalBytes: file.size };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function RefractApp({
  initialReceipt,
  initialScenarioId,
}: RefractAppProps) {
  const searchParams = useSearchParams();
  const judgeTokenParam = searchParams.get("judge")?.trim() ?? "";
  const caseParam = searchParams.get("case")?.trim().toLowerCase() ?? "";

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("VERIFY");
  const [activeScenarioId, setActiveScenarioId] =
    useState<SnapshotScenarioId>(initialScenarioId);
  const [receipt, setReceipt] = useState<ProofReceipt>(initialReceipt);
  const [activePool, setActivePool] = useState<VerifyPool>("SNAPSHOT");
  const [cacheHit, setCacheHit] = useState(false);
  const [actualCostUsd, setActualCostUsd] = useState(0);

  // Interactive Judge Proof Controls
  const [disabledSubnets, setDisabledSubnets] = useState<number[]>([]);
  const [isClaimEdited, setIsClaimEdited] = useState(false);
  const [claimDraft, setClaimDraft] = useState<ClaimFields>(initialReceipt.claim);

  // Live Verification State
  const [isLiveMode, setIsLiveMode] = useState(false);
  const [isSpreadLoading, setIsSpreadLoading] = useState(false);
  const [claimTextInput, setClaimTextInput] = useState("");
  const [officialUrlHint, setOfficialUrlHint] = useState("");
  const [uploadedImageDataUrl, setUploadedImageDataUrl] = useState<string | null>(
    null
  );
  const [uploadedImageMeta, setUploadedImageMeta] = useState<string | null>(null);
  const [uploadPreviewError, setUploadPreviewError] = useState(false);

  // Optional BYOK keys in React memory only (never localStorage)
  const [showByok, setShowByok] = useState(false);
  const [byokChutes, setByokChutes] = useState("");
  const [byokDesearch, setByokDesearch] = useState("");
  const [byokMacrocosmos, setByokMacrocosmos] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);

  // UI feedback & modals
  const [isLoading, setIsLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);
  const [proofCardOpen, setProofCardOpen] = useState(false);
  const [apiModalOpen, setApiModalOpen] = useState(false);
  const [traceDrawerOpen, setTraceDrawerOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const hasByokKey = byokChutes.trim().length > 0;
  const hasJudgeToken = judgeTokenParam.length > 0;

  const triggerAsyncSpread = async (
    verifiedReceipt: ProofReceipt,
    blockedSubnets: number[]
  ) => {
    if (blockedSubnets.includes(13)) return;
    if (!hasJudgeToken && !byokMacrocosmos.trim() && !hasByokKey) {
      // Single-use public Turnstile token is already consumed by /api/verify
      return;
    }

    setIsSpreadLoading(true);
    try {
      const res = await fetch("/api/spread", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          exchange: verifiedReceipt.claim.exchange,
          asset: verifiedReceipt.claim.asset,
          pair: verifiedReceipt.claim.pair,
          ...(hasJudgeToken ? { judgeToken: judgeTokenParam } : {}),
          ...(byokMacrocosmos.trim() || hasByokKey
            ? {
                byok: {
                  ...(byokChutes.trim() ? { chutesApiKey: byokChutes.trim() } : {}),
                  ...(byokMacrocosmos.trim()
                    ? { macrocosmosApiKey: byokMacrocosmos.trim() }
                    : {}),
                },
              }
            : {}),
        }),
      });
      if (!res.ok) return;
      const spreadData = (await res.json()) as {
        spread?: SpreadContext;
        trace?: SubnetTraceEntry;
        actualCostUsd?: number;
      };
      if (!spreadData.spread || !spreadData.trace) return;

      setReceipt((prev) => {
        if (prev.receiptHash !== verifiedReceipt.receiptHash) return prev;
        return {
          ...prev,
          spread: spreadData.spread!,
          subnetTrace: prev.subnetTrace.map((t) =>
            t.netUid === 13 ? spreadData.trace! : t
          ),
        };
      });
      if (typeof spreadData.actualCostUsd === "number" && spreadData.actualCostUsd > 0) {
        setActualCostUsd((prev) => Number((prev + spreadData.actualCostUsd!).toFixed(6)));
      }
    } catch {
      // Non-blocking async spread never overrides or breaks Verdict
    } finally {
      setIsSpreadLoading(false);
    }
  };

  const callVerifyApi = async (
    payload: Record<string, unknown>,
    options?: { hydrateSpreadAsync?: boolean; blockedSubnets?: number[] }
  ) => {
    setIsLoading(true);
    setErrorBanner(null);
    try {
      const res = await fetch("/api/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as VerifyApiResponse | VerifyApiError;
      if (!res.ok || !("receipt" in data)) {
        const errObj = data as VerifyApiError;
        throw new Error(
          errObj.issues?.join("; ") ||
            errObj.error ||
            `Verification request failed (${res.status})`
        );
      }
      setReceipt(data.receipt);
      setActivePool(data.pool);
      setCacheHit(data.cacheHit);
      setActualCostUsd(data.actualCostUsd);
      setClaimDraft({
        ...data.receipt.claim,
        pair:
          data.receipt.claim.pairs && data.receipt.claim.pairs.length > 1
            ? data.receipt.claim.pairs.join(", ")
            : data.receipt.claim.pair,
      });

      if (options?.hydrateSpreadAsync) {
        void triggerAsyncSpread(
          data.receipt,
          options.blockedSubnets ?? disabledSubnets
        );
      }
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to verify claim"
      );
    } finally {
      setIsLoading(false);
    }
  };

  const initializedFromQueryRef = useRef(false);
  useEffect(() => {
    if (initializedFromQueryRef.current) return;
    initializedFromQueryRef.current = true;
    if (!caseParam) return;

    const matched = SNAPSHOT_SCENARIO_META.find(
      (m) => m.querySlug === caseParam || m.id === caseParam
    );
    if (!matched || matched.id === initialScenarioId) return;

    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch("/api/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ mode: "SNAPSHOT", snapshotId: matched.id }),
        });
        const data = (await res.json()) as VerifyApiResponse | VerifyApiError;
        if (cancelled || !res.ok || !("receipt" in data)) return;
        setActiveScenarioId(matched.id);
        setIsClaimEdited(false);
        setDisabledSubnets([]);
        setReceipt(data.receipt);
        setActivePool(data.pool);
        setCacheHit(data.cacheHit);
        setActualCostUsd(data.actualCostUsd);
        setClaimDraft({
          ...data.receipt.claim,
          pair:
            data.receipt.claim.pairs && data.receipt.claim.pairs.length > 1
              ? data.receipt.claim.pairs.join(", ")
              : data.receipt.claim.pair,
        });
      } catch {
        // Initial SSR receipt remains visible
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [caseParam, initialScenarioId]);

  const handleSelectScenario = async (scenarioId: SnapshotScenarioId) => {
    setActiveScenarioId(scenarioId);
    setIsLiveMode(false);
    setIsClaimEdited(false);
    setDisabledSubnets([]);
    setErrorBanner(null);
    setUploadedImageDataUrl(null);
    setUploadedImageMeta(null);
    setUploadPreviewError(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
    await callVerifyApi({ mode: "SNAPSHOT", snapshotId: scenarioId });
  };

  const handleToggleAblation = async (netUid: number) => {
    const nextDisabled = disabledSubnets.includes(netUid)
      ? disabledSubnets.filter((id) => id !== netUid)
      : [...disabledSubnets, netUid];
    setDisabledSubnets(nextDisabled);

    if (isLiveMode) {
      const { exchange, asset, action, scope, pair, effectiveDate } = claimDraft;
      await callVerifyApi(
        {
          mode: "LIVE",
          deferSpread: true,
          claimText: claimTextInput.trim() || receipt.claim.quote,
          ...(officialUrlHint.trim() ? { officialUrlHint: officialUrlHint.trim() } : {}),
          ...(uploadedImageDataUrl ? { imageBase64: uploadedImageDataUrl } : {}),
          ...(isClaimEdited
            ? { claimOverride: { exchange, asset, action, scope, pair, effectiveDate } }
            : {}),
          ...(nextDisabled.length > 0 ? { disabledSubnets: nextDisabled } : {}),
          ...(hasJudgeToken ? { judgeToken: judgeTokenParam } : {}),
          ...(!hasJudgeToken && !hasByokKey && turnstileToken
            ? { turnstileToken }
            : {}),
          ...(hasByokKey
            ? {
                byok: {
                  chutesApiKey: byokChutes.trim(),
                  ...(byokDesearch.trim() ? { desearchApiKey: byokDesearch.trim() } : {}),
                  ...(byokMacrocosmos.trim()
                    ? { macrocosmosApiKey: byokMacrocosmos.trim() }
                    : {}),
                },
              }
            : {}),
        },
        {
          hydrateSpreadAsync: !nextDisabled.includes(13),
          blockedSubnets: nextDisabled,
        }
      );
    } else {
      const { exchange, asset, action, scope, pair, effectiveDate } = claimDraft;
      await callVerifyApi({
        mode: "SNAPSHOT",
        snapshotId: activeScenarioId,
        ...(isClaimEdited
          ? { claimOverride: { exchange, asset, action, scope, pair, effectiveDate } }
          : {}),
        ...(nextDisabled.length > 0 ? { disabledSubnets: nextDisabled } : {}),
      });
    }
  };

  const handleApplyOcrOverride = async () => {
    setIsClaimEdited(true);
    const { exchange, asset, action, scope, pair, effectiveDate } = claimDraft;
    await callVerifyApi({
      mode: "SNAPSHOT",
      snapshotId: activeScenarioId,
      claimOverride: {
        exchange,
        asset,
        action,
        scope,
        pair,
        effectiveDate,
      },
      ...(disabledSubnets.length > 0 ? { disabledSubnets } : {}),
    });
  };

  const handleResetOcrEdits = async () => {
    setIsClaimEdited(false);
    setDisabledSubnets([]);
    await callVerifyApi({
      mode: "SNAPSHOT",
      snapshotId: activeScenarioId,
    });
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorBanner(null);
    setUploadPreviewError(false);

    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setErrorBanner("Unsupported file type. Upload PNG, JPEG, or WebP (<= 2 MB).");
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setErrorBanner("Image exceeds 2 MB limit. Choose a smaller screenshot.");
      return;
    }
    try {
      const { base64DataUrl, originalBytes } = await downscaleImageToBase64(file);
      setUploadedImageDataUrl(base64DataUrl);
      setUploadedImageMeta(
        `${file.name} (${Math.round(originalBytes / 1024)} KB -> resized <= 1280px)`
      );
      setIsLiveMode(true);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Failed to process uploaded image"
      );
    }
  };

  const handleClearImage = () => {
    setUploadedImageDataUrl(null);
    setUploadedImageMeta(null);
    setUploadPreviewError(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleRunLiveVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!claimTextInput.trim() && !uploadedImageDataUrl) {
      setErrorBanner(
        "Provide announcement claim text or upload a PNG/JPEG/WebP screenshot to run live verification."
      );
      return;
    }
    await callVerifyApi(
      {
        mode: "LIVE",
        deferSpread: true,
        ...(claimTextInput.trim() ? { claimText: claimTextInput.trim() } : {}),
        ...(uploadedImageDataUrl ? { imageBase64: uploadedImageDataUrl } : {}),
        ...(officialUrlHint.trim() ? { officialUrlHint: officialUrlHint.trim() } : {}),
        ...(disabledSubnets.length > 0 ? { disabledSubnets } : {}),
        ...(hasJudgeToken ? { judgeToken: judgeTokenParam } : {}),
        ...(!hasJudgeToken && !hasByokKey && turnstileToken
          ? { turnstileToken }
          : {}),
        ...(hasByokKey
          ? {
              byok: {
                chutesApiKey: byokChutes.trim(),
                ...(byokDesearch.trim() ? { desearchApiKey: byokDesearch.trim() } : {}),
                ...(byokMacrocosmos.trim()
                  ? { macrocosmosApiKey: byokMacrocosmos.trim() }
                  : {}),
              },
            }
          : {}),
      },
      {
        hydrateSpreadAsync: !disabledSubnets.includes(13),
        blockedSubnets: disabledSubnets,
      }
    );
  };

  const handleCopyHash = async () => {
    try {
      await navigator.clipboard.writeText(receipt.receiptHash);
      setCopiedHash(true);
      setTimeout(() => setCopiedHash(false), 1800);
    } catch {
      setCopiedHash(false);
    }
  };

  const verdictStyle = VERDICT_STYLES[receipt.verdict];
  const poolBadgeText = useMemo(() => {
    if (activePool === "SNAPSHOT") return "SNAPSHOT REPLAY · $0.00";
    if (activePool === "JUDGE") return "LIVE · JUDGE RESERVE ($8 POOL)";
    if (activePool === "BYOK") return "LIVE · BYOK";
    return "LIVE · PUBLIC POOL";
  }, [activePool]);

  const sn64Trace = receipt.subnetTrace.find((t) => t.netUid === 64);
  const sn22Trace = receipt.subnetTrace.find((t) => t.netUid === 22);
  const sn13Trace = receipt.subnetTrace.find((t) => t.netUid === 13);
  const sourceFetchTrace = receipt.subnetTrace.find(
    (t) => t.netUid === null && !t.name.includes("Rule Engine")
  );
  const ruleEngineTrace = receipt.subnetTrace.find((t) =>
    t.name.includes("Rule Engine")
  );

  const pipelineSteps = [
    {
      step: "1. SN64 OCR",
      status: sn64Trace?.status ?? "UNAVAILABLE",
      meta: sn64Trace?.latencyMs ? `${sn64Trace.latencyMs}ms` : "Chutes",
    },
    {
      step: "2. SN22 Allowlist",
      status: sn22Trace?.status ?? "UNAVAILABLE",
      meta: sn22Trace?.latencyMs ? `${sn22Trace.latencyMs}ms` : "Desearch",
    },
    {
      step: "3. Primary Fetch",
      status:
        receipt.sourceProof
          ? sourceFetchTrace?.status ?? "LOCAL_RULE"
          : "UNAVAILABLE",
      meta: receipt.sourceProof ? receipt.sourceProof.domain : "No match",
    },
    {
      step: "4. Rule + Finney",
      status: ruleEngineTrace?.status ?? "LOCAL_RULE",
      meta: receipt.finneyAnchor
        ? `Finney #${receipt.finneyAnchor.blockNumber}`
        : "Deterministic",
    },
    {
      step: "5. SN13 Spread",
      status: isSpreadLoading
        ? ("LIVE_SUBNET" as const)
        : sn13Trace?.status ?? receipt.spread.status,
      meta: isSpreadLoading
        ? "Hydrating..."
        : receipt.spread.sampleSizeN > 0
          ? `n=${receipt.spread.sampleSizeN}`
          : "Async",
    },
  ];

  return (
    <div className="min-h-screen bg-[#090b0f] text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-[#242834] bg-[#090b0f]">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded border border-emerald-500/50 bg-emerald-500/15 font-mono text-sm font-bold text-emerald-300">
              R
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold tracking-tight text-white">
                  REFRACT
                </span>
                <span className="hidden text-xs text-zinc-400 sm:inline">·</span>
                <span className="hidden text-xs text-zinc-300 md:inline">
                  Primary-Source Proof Engine on Bittensor
                </span>
              </div>
            </div>
          </div>

          <nav aria-label="Workspace Sections" className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveTab("VERIFY")}
              className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-semibold ${
                activeTab === "VERIFY"
                  ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
                  : "border-[#2c313f] bg-[#101218] text-zinc-300 hover:border-zinc-500"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Verify Desk
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("BENCHMARK")}
              className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-semibold ${
                activeTab === "BENCHMARK"
                  ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
                  : "border-[#2c313f] bg-[#101218] text-zinc-300 hover:border-zinc-500"
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              Benchmark Lab (40+20)
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("BOTS")}
              className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-semibold ${
                activeTab === "BOTS"
                  ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
                  : "border-[#2c313f] bg-[#101218] text-zinc-300 hover:border-zinc-500"
              }`}
            >
              <Bot className="h-3.5 w-3.5" />
              Mod Bot &amp; API
            </button>
          </nav>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded border px-2.5 py-1 font-mono text-[11px] font-semibold ${
                activePool === "SNAPSHOT"
                  ? "border-sky-500/40 bg-sky-500/10 text-sky-300"
                  : activePool === "JUDGE"
                    ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-300"
                    : "border-amber-500/40 bg-amber-500/10 text-amber-300"
              }`}
            >
              {poolBadgeText}
            </span>
            {hasJudgeToken && (
              <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 font-mono text-[11px] font-medium text-emerald-300">
                Judge Reserve Active
              </span>
            )}
            <button
              type="button"
              onClick={() => setProofCardOpen(true)}
              className="inline-flex items-center gap-1.5 rounded border border-[#2c313f] bg-[#101218] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-500"
            >
              <Share2 className="h-3.5 w-3.5 text-emerald-400" />
              Proof Card
            </button>
            <button
              type="button"
              onClick={() => setApiModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded border border-[#2c313f] bg-[#101218] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-500"
            >
              <Code2 className="h-3.5 w-3.5 text-zinc-300" />
              JSON / curl
            </button>
            <button
              type="button"
              onClick={() => setTraceDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded border border-[#2c313f] bg-[#101218] px-3 py-1.5 text-xs font-medium text-zinc-200 hover:border-zinc-500"
            >
              <Activity className="h-3.5 w-3.5 text-sky-400" />
              Subnet Trace
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-5 px-4 py-6 sm:px-6">
        {activeTab === "BENCHMARK" ? (
          <BenchmarkLabTab />
        ) : activeTab === "BOTS" ? (
          <ModBotTab receipt={receipt} activeScenarioId={activeScenarioId} />
        ) : (
          <>
            {/* Compact Command Deck + 5-Preset Multi-Source Selector */}
            <section className="rounded-lg border border-[#242834] bg-[#101218] p-5">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
                <div className="min-w-0 max-w-3xl">
                  <h1 className="text-xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-2xl">
                    Does this viral crypto screenshot match an official primary announcement?
                  </h1>
                  <p className="mt-1.5 max-w-[70ch] text-sm text-zinc-300 [text-wrap:pretty]">
                    Fail-closed deterministic comparison across SN64 OCR, SN22 allowlist search, primary exchange/regulator fetches, and decoupled SN13 spread timeline.
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 rounded border border-[#242834] bg-[#090b0f] p-1">
                  <button
                    type="button"
                    onClick={() => void handleSelectScenario(activeScenarioId)}
                    className={`rounded px-3 py-1.5 text-xs font-semibold ${
                      !isLiveMode
                        ? "bg-zinc-800 text-white"
                        : "text-zinc-300 hover:text-white"
                    }`}
                  >
                    Snapshot Replay ($0)
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsLiveMode(true)}
                    className={`rounded px-3 py-1.5 text-xs font-semibold ${
                      isLiveMode
                        ? "bg-emerald-800 text-white hover:bg-emerald-700"
                        : "text-zinc-300 hover:text-white"
                    }`}
                  >
                    Live Subnets
                  </button>
                </div>
              </div>

              <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
                {SNAPSHOT_SCENARIO_META.map((item) => {
                  const selected = !isLiveMode && activeScenarioId === item.id;
                  const pillColor =
                    item.expectedVerdict === "VERIFIED"
                      ? "text-emerald-300 border-emerald-500/40 bg-emerald-500/10"
                      : item.expectedVerdict === "REFUTED"
                        ? "text-rose-300 border-rose-500/40 bg-rose-500/10"
                        : "text-slate-200 border-slate-500/40 bg-slate-500/10";
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => void handleSelectScenario(item.id)}
                      className={`flex min-w-0 flex-col items-start rounded border p-2.5 text-left ${
                        selected
                          ? "border-emerald-500/60 bg-[#161b24]"
                          : "border-[#242834] bg-[#090b0f] hover:border-zinc-600"
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-1.5">
                        <span className="truncate text-xs font-semibold text-zinc-100">
                          {item.shortTitle}
                        </span>
                        <span
                          className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-[11px] font-bold ${pillColor}`}
                        >
                          {item.expectedVerdict}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-zinc-300">{item.summary}</p>
                    </button>
                  );
                })}
              </div>

              {/* 5-Step Pipeline Stepper */}
              <div className="mt-4 grid grid-cols-2 gap-2 border-t border-[#242834] pt-3.5 sm:grid-cols-5">
                {pipelineSteps.map((s) => (
                  <div key={s.step} className="min-w-0">
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-medium text-zinc-200">
                        {s.step}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${subnetStatusBadge(s.status)}`}
                      >
                        {statusBadgeLabel(s.status)}
                      </span>
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-zinc-400 tabular-nums">
                      {s.meta}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {errorBanner && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
              >
                <div className="flex min-w-0 items-center gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                  <span className="break-words">{errorBanner}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSelectScenario(activeScenarioId)}
                  className="rounded border border-rose-400/40 bg-[#090b0f] px-3 py-1 text-xs font-semibold text-rose-200 hover:bg-zinc-900"
                >
                  Fallback to Snapshot ($0)
                </button>
              </div>
            )}

            {/* Block 1: Verdict Banner + Flat Ledger Telemetry */}
            <section
              className={`rounded-lg border p-5 ${verdictStyle.border} ${verdictStyle.surface}`}
            >
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div className="min-w-0 flex-1 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span
                      className={`inline-flex items-center gap-1.5 rounded border px-3 py-1 font-mono text-sm font-bold ${verdictStyle.pill}`}
                    >
                      {receipt.verdict === "VERIFIED" ? (
                        <ShieldCheck className="h-4 w-4" />
                      ) : receipt.verdict === "REFUTED" ? (
                        <ShieldAlert className="h-4 w-4" />
                      ) : (
                        <ShieldQuestion className="h-4 w-4" />
                      )}
                      {receipt.verdict}
                    </span>
                    <span className="font-mono text-xs text-zinc-300">
                      {verdictStyle.label}
                    </span>
                    {receipt.finneyAnchor && (
                      <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300 tabular-nums">
                        Finney #{receipt.finneyAnchor.blockNumber}
                      </span>
                    )}
                    {isLoading && (
                      <span className="font-mono text-xs text-emerald-300">
                        Re-evaluating...
                      </span>
                    )}
                  </div>
                  <p className="text-base font-medium text-zinc-100">
                    {receipt.verdictReason}
                  </p>
                  <div className="border-l border-zinc-600 pl-3 text-xs text-zinc-300">
                    <span className="font-mono font-semibold text-zinc-400">
                      EXTRACTED CLAIM QUOTE:{" "}
                    </span>
                    &ldquo;{receipt.claim.quote}&rdquo;
                  </div>
                </div>

                <dl className="shrink-0 space-y-2 border-t border-[#242834] pt-3 font-mono text-xs lg:w-80 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0 tabular-nums">
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-zinc-400">Receipt SHA-256</dt>
                    <dd>
                      <button
                        type="button"
                        onClick={handleCopyHash}
                        className="inline-flex items-center gap-1 text-zinc-100 hover:text-emerald-300"
                      >
                        <span>{receipt.receiptHash.slice(0, 12)}...</span>
                        {copiedHash ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-zinc-400">Pool / Cache</dt>
                    <dd className="text-zinc-100">
                      {activePool} · {cacheHit ? "REDIS_HIT ($0)" : "FRESH"}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <dt className="text-zinc-400">Measured Cost</dt>
                    <dd className="text-emerald-300">
                      ${actualCostUsd.toFixed(6)}
                    </dd>
                  </div>
                </dl>
              </div>
            </section>

            {/* Main 2-Column Forensic Workspace */}
            <div className="grid gap-5 lg:grid-cols-12">
              <div className="min-w-0 space-y-5 lg:col-span-7">
                {/* Block 2: Primary Source Proof & Deterministic Field Diff */}
                <section className="rounded-lg border border-[#242834] bg-[#101218] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <FileSearch className="h-4 w-4 text-emerald-400" />
                      <h2 className="text-sm font-semibold text-white">
                        2. Primary Source Proof &amp; Deterministic Field Diff
                      </h2>
                    </div>
                    {receipt.sourceProof ? (
                      <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                        {receipt.sourceProof.fetchedVia}
                      </span>
                    ) : (
                      <span className="rounded border border-slate-500/40 bg-slate-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-200">
                        NO ALLOWLISTED SOURCE
                      </span>
                    )}
                  </div>

                  <div className="mt-3 overflow-x-auto border border-[#242834]">
                    <table className="w-full min-w-[460px] border-collapse text-left text-xs">
                      <thead className="border-b border-[#242834] bg-[#090b0f] text-zinc-300">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Field</th>
                          <th className="px-3 py-2 font-semibold">Claimed (OCR / Input)</th>
                          <th className="px-3 py-2 font-semibold">Official Primary Source</th>
                          <th className="px-3 py-2 font-semibold">Diff</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#242834]">
                        {receipt.fieldDiffs.map((diff, idx) => {
                          const rowBg =
                            diff.status === "MISMATCH"
                              ? "bg-rose-500/10"
                              : diff.status === "MISSING"
                                ? "bg-amber-500/[0.06]"
                                : "bg-[#101218]";
                          const badge =
                            diff.status === "MATCH"
                              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                              : diff.status === "MISMATCH"
                                ? "border-rose-500/40 bg-rose-500/15 text-rose-300"
                                : "border-amber-500/40 bg-amber-500/10 text-amber-300";
                          return (
                            <tr key={`${diff.field}-${idx}`} className={rowBg}>
                              <td className="px-3 py-2.5 font-mono font-semibold text-zinc-200">
                                {diff.field}
                              </td>
                              <td className="px-3 py-2.5 font-mono text-zinc-100">
                                {diff.claimedValue ?? (
                                  <span className="text-zinc-400">null</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5 font-mono text-zinc-100">
                                {diff.officialValue ?? (
                                  <span className="text-zinc-400">null</span>
                                )}
                              </td>
                              <td className="px-3 py-2.5">
                                <span
                                  className={`inline-block rounded border px-2 py-0.5 font-mono text-[11px] font-bold ${badge}`}
                                >
                                  {diff.status}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {receipt.sourceProof ? (
                    <div className="mt-4 border-t border-[#242834] pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-mono font-semibold text-zinc-200">
                          VERBATIM DECISIVE CLAUSE ({receipt.sourceProof.domain})
                        </span>
                        {receipt.sourceProof.publishedUtc && (
                          <span className="font-mono text-zinc-300">
                            Published: {receipt.sourceProof.publishedUtc}
                          </span>
                        )}
                      </div>
                      <p className="mt-2 max-w-[70ch] text-sm leading-relaxed text-zinc-100">
                        &ldquo;{renderHighlightedClause(receipt.sourceProof.decisiveClause, receipt)}&rdquo;
                      </p>
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="max-w-md truncate text-zinc-300">
                          {receipt.sourceProof.title}
                        </span>
                        <a
                          href={receipt.sourceProof.officialUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono font-medium text-emerald-300 hover:underline"
                        >
                          Open Official Source
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-4 border-t border-[#242834] pt-4 text-xs text-slate-200">
                      Fail-closed: No official allowlisted announcement was retrieved or verified. Refract never promotes uncorroborated screenshots to VERIFIED or REFUTED without primary text.
                    </div>
                  )}
                </section>

                {/* Block 3: Spread Context (SN13 Data Universe) */}
                <section className="rounded-lg border border-[#242834] bg-[#101218] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-white">
                        3. Social Spread Context (SN13 Data Universe)
                      </h2>
                      <p className="text-xs text-zinc-300">
                        Social Context Only — Does NOT Affect Primary-Source Verdict
                      </p>
                    </div>
                    <span
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${subnetStatusBadge(
                        isSpreadLoading ? "LIVE_SUBNET" : receipt.spread.status
                      )}`}
                    >
                      {isSpreadLoading
                        ? "ASYNC HYDRATING..."
                        : statusBadgeLabel(receipt.spread.status)}
                    </span>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-6 border-y border-[#242834] py-2.5 font-mono text-xs text-zinc-200 tabular-nums">
                    <div>
                      Sample Size:{" "}
                      <span className="font-bold text-white">
                        n = {receipt.spread.sampleSizeN}
                      </span>
                    </div>
                    <div>
                      First Seen UTC:{" "}
                      <span className="text-zinc-100">
                        {receipt.spread.firstSeenUtc ?? "None observed"}
                      </span>
                    </div>
                  </div>

                  {receipt.spread.earliestPosts.length > 0 ? (
                    <ul className="mt-3 divide-y divide-[#242834]">
                      {receipt.spread.earliestPosts.map((post, idx) => (
                        <li
                          key={`${post.url}-${idx}`}
                          className="py-2.5 text-xs"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-mono font-semibold text-zinc-200">
                              {post.platform} · @{post.author}
                            </span>
                            <span className="font-mono text-zinc-300">
                              {post.timestampUtc}
                            </span>
                          </div>
                          <p className="mt-1 text-zinc-300">{post.snippet}</p>
                          <a
                            href={post.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="mt-1 inline-flex items-center gap-1 break-all font-mono text-[11px] text-sky-300 hover:underline"
                          >
                            {post.url}
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-3 text-xs text-zinc-300">
                      {isSpreadLoading
                        ? "Querying SN13 Data Universe asynchronously in background without blocking Primary Verdict..."
                        : "No X spread posts retrieved in current view (offline snapshots omit live social posts; SN13 hydrates asynchronously in live mode)."}
                    </p>
                  )}
                </section>

                {/* Block 4: Media Signals (Local Container Forensics) */}
                <section className="rounded-lg border border-[#242834] bg-[#101218] p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-white">
                        4. Media Container Signals (Local Check)
                      </h2>
                      <p className="text-xs text-zinc-300">
                        Metadata Only — Absence of editing tags returns UNKNOWN (never &ldquo;clean&rdquo;)
                      </p>
                    </div>
                    <span
                      className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                        receipt.mediaSignals.status === "SIGNAL_DETECTED"
                          ? "border-amber-500/40 bg-amber-500/10 text-amber-300"
                          : "border-slate-500/40 bg-slate-500/10 text-slate-200"
                      }`}
                    >
                      {receipt.mediaSignals.status}
                    </span>
                  </div>

                  <dl className="mt-3 grid grid-cols-2 gap-4 border-y border-[#242834] py-3 font-mono text-xs sm:grid-cols-4 tabular-nums">
                    <div>
                      <dt className="text-zinc-400">Format</dt>
                      <dd className="mt-0.5 font-semibold text-zinc-100">
                        {receipt.mediaSignals.format}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-zinc-400">Size</dt>
                      <dd className="mt-0.5 font-semibold text-zinc-100">
                        {receipt.mediaSignals.byteLength.toLocaleString()} B
                      </dd>
                    </div>
                    <div>
                      <dt className="text-zinc-400">EXIF / C2PA</dt>
                      <dd className="mt-0.5 font-semibold text-zinc-100">
                        {receipt.mediaSignals.hasExif ? "EXIF " : "no-EXIF "} /{" "}
                        {receipt.mediaSignals.hasC2pa ? "C2PA" : "no-C2PA"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-zinc-400">Software Tags</dt>
                      <dd className="mt-0.5 truncate font-semibold text-zinc-100">
                        {receipt.mediaSignals.softwareTags.length > 0
                          ? receipt.mediaSignals.softwareTags.join(", ")
                          : "None"}
                      </dd>
                    </div>
                  </dl>
                  <p className="mt-2.5 text-xs text-zinc-300">
                    {receipt.mediaSignals.note}
                  </p>
                </section>
              </div>

              {/* RIGHT 5 COLS: Interactive Judge Controls */}
              <div className="min-w-0 space-y-5 lg:col-span-5">
                {/* Control A: Toggle Ablation */}
                <section className="rounded-lg border border-[#242834] bg-[#101218] p-5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sliders className="h-4 w-4 text-sky-400" />
                      <h2 className="text-sm font-semibold text-white">
                        Toggle Subnet Ablation (Judge Proof)
                      </h2>
                    </div>
                    {disabledSubnets.length > 0 && (
                      <button
                        type="button"
                        onClick={() => void handleResetOcrEdits()}
                        className="inline-flex items-center gap-1 text-xs font-medium text-emerald-300 hover:underline"
                      >
                        <RotateCcw className="h-3 w-3" />
                        Enable All
                      </button>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-zinc-300">
                    Turn off any Bittensor subnet to inspect live verdict, spread, and trace degradation.
                  </p>

                  <div className="mt-3 divide-y divide-[#242834] border-y border-[#242834]">
                    {[
                      {
                        netUid: 64,
                        title: "SN64 Chutes (OCR & Claim Extraction)",
                        impact: "Verdict layer — toggling off fails closed to UNVERIFIED",
                        trace: sn64Trace,
                      },
                      {
                        netUid: 22,
                        title: "SN22 Desearch (Primary Announcement Discovery)",
                        impact: "Verdict layer — toggling off blocks official source retrieval",
                        trace: sn22Trace,
                      },
                      {
                        netUid: 13,
                        title: "SN13 Data Universe (X Spread Context)",
                        impact: "Context layer — toggling off omits X timeline, verdict unchanged",
                        trace: sn13Trace,
                      },
                    ].map((subnet) => {
                      const enabled = !disabledSubnets.includes(subnet.netUid);
                      return (
                        <label
                          key={subnet.netUid}
                          className="flex cursor-pointer items-start justify-between gap-3 py-3 hover:bg-[#141822]"
                        >
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-zinc-100">
                                {subnet.title}
                              </span>
                              {subnet.trace && (
                                <span
                                  className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${subnetStatusBadge(subnet.trace.status)}`}
                                >
                                  {statusBadgeLabel(subnet.trace.status)}
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs text-zinc-300">
                              {subnet.impact}
                            </p>
                          </div>
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={() => void handleToggleAblation(subnet.netUid)}
                            disabled={isLoading}
                            className="mt-1 h-4 w-4 shrink-0 accent-emerald-500"
                          />
                        </label>
                      );
                    })}
                  </div>
                </section>

                {/* Control B: Zero-Call OCR Field Editor */}
                <section className="rounded-lg border border-[#242834] bg-[#101218] p-5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Sparkles className="h-4 w-4 text-amber-300" />
                      <h2 className="text-sm font-semibold text-white">
                        Zero-Call OCR Field Editor
                      </h2>
                    </div>
                    <span className="font-mono text-xs text-zinc-300">$0.00 / eval</span>
                  </div>
                  <p className="mt-1 text-xs text-zinc-300">
                    Edit extracted fields below (e.g., flip Scope from ALL_SPOT to SPECIFIC_PAIR and Pair to CHR/BTC) to test deterministic fail-closed logic live.
                  </p>

                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-xs text-zinc-300">
                        Exchange
                      </label>
                      <input
                        type="text"
                        value={claimDraft.exchange}
                        onChange={(e) =>
                          setClaimDraft({ ...claimDraft, exchange: e.target.value })
                        }
                        className="w-full rounded border border-[#2c313f] bg-[#090b0f] px-3 py-2 text-base sm:text-sm font-mono text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-zinc-300">
                        Asset
                      </label>
                      <input
                        type="text"
                        value={claimDraft.asset}
                        onChange={(e) =>
                          setClaimDraft({ ...claimDraft, asset: e.target.value })
                        }
                        className="w-full rounded border border-[#2c313f] bg-[#090b0f] px-3 py-2 text-base sm:text-sm font-mono text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-zinc-300">
                        Action
                      </label>
                      <select
                        value={claimDraft.action}
                        onChange={(e) =>
                          setClaimDraft({
                            ...claimDraft,
                            action: e.target.value as ClaimFields["action"],
                          })
                        }
                        className="w-full rounded border border-[#2c313f] bg-[#090b0f] px-3 py-2 text-base sm:text-sm font-mono text-zinc-100"
                      >
                        {CLAIM_ACTION_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-zinc-300">
                        Scope
                      </label>
                      <select
                        value={claimDraft.scope}
                        onChange={(e) =>
                          setClaimDraft({
                            ...claimDraft,
                            scope: e.target.value as ClaimFields["scope"],
                          })
                        }
                        className="w-full rounded border border-[#2c313f] bg-[#090b0f] px-3 py-2 text-base sm:text-sm font-mono text-zinc-100"
                      >
                        {CLAIM_SCOPE_OPTIONS.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-zinc-300">
                        Pair(s) (comma-separated, nullable)
                      </label>
                      <input
                        type="text"
                        value={claimDraft.pair ?? ""}
                        placeholder="e.g. CHR/BTC"
                        onChange={(e) =>
                          setClaimDraft({
                            ...claimDraft,
                            pair: e.target.value.trim() ? e.target.value : null,
                          })
                        }
                        className="w-full rounded border border-[#2c313f] bg-[#090b0f] px-3 py-2 text-base sm:text-sm font-mono text-zinc-100 placeholder:text-zinc-400"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-xs text-zinc-300">
                        Effective Date (YYYY-MM-DD)
                      </label>
                      <input
                        type="text"
                        value={claimDraft.effectiveDate ?? ""}
                        placeholder="2025-12-12"
                        onChange={(e) =>
                          setClaimDraft({
                            ...claimDraft,
                            effectiveDate: e.target.value.trim() ? e.target.value : null,
                          })
                        }
                        className="w-full rounded border border-[#2c313f] bg-[#090b0f] px-3 py-2 text-base sm:text-sm font-mono text-zinc-100 placeholder:text-zinc-400"
                      />
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleApplyOcrOverride()}
                      disabled={isLoading}
                      className="rounded bg-zinc-100 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50"
                    >
                      Re-evaluate Rule Engine ($0)
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleResetOcrEdits()}
                      disabled={isLoading}
                      className="rounded border border-[#2c313f] px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                    >
                      Reset Edits
                    </button>
                  </div>
                </section>

                {/* Control C: Live Bittensor Verification */}
                <section className="rounded-lg border border-[#242834] bg-[#101218] p-5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <ImagePlus className="h-4 w-4 text-emerald-400" />
                      <h2 className="text-sm font-semibold text-white">
                        Live Bittensor Verification
                      </h2>
                    </div>
                    <span className="font-mono text-xs text-zinc-300">
                      {hasByokKey
                        ? "Pool: BYOK"
                        : hasJudgeToken
                          ? "Pool: JUDGE ($8)"
                          : "Pool: PUBLIC (3/IP/day)"}
                    </span>
                  </div>

                  <form onSubmit={handleRunLiveVerify} className="mt-3 space-y-3">
                    <div>
                      <label className="mb-1 block text-xs text-zinc-300">
                        Upload Screenshot (PNG / JPEG / WebP &le; 2 MB)
                      </label>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handleImageUpload}
                        className="block w-full rounded border border-[#2c313f] bg-[#090b0f] px-3 py-2 text-base sm:text-sm text-zinc-200 file:mr-3 file:rounded file:border-0 file:bg-zinc-800 file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-zinc-100"
                      />
                      {uploadedImageDataUrl && (
                        <div className="mt-2 border-t border-[#242834] pt-2">
                          <div className="flex items-center justify-between gap-2 text-xs text-zinc-300">
                            <span className="truncate">{uploadedImageMeta}</span>
                            <button
                              type="button"
                              onClick={handleClearImage}
                              className="inline-flex items-center gap-1 text-rose-300 hover:underline"
                            >
                              <Trash2 className="h-3 w-3" />
                              Clear
                            </button>
                          </div>
                          {!uploadPreviewError ? (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={uploadedImageDataUrl}
                              alt="Uploaded verification screenshot preview"
                              onError={() => setUploadPreviewError(true)}
                              className="mt-2 max-h-40 w-auto rounded border border-[#242834] object-contain"
                            />
                          ) : (
                            <p className="mt-2 text-xs text-amber-300">
                              Preview failed to decode, image data cleared.
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="mb-1 block text-xs text-zinc-300">
                        Paste Announcement Claim Text
                      </label>
                      <textarea
                        rows={3}
                        value={claimTextInput}
                        onChange={(e) => setClaimTextInput(e.target.value)}
                        placeholder="e.g. Binance will remove and cease trading on the following spot trading pairs at 2025-12-12 03:00 (UTC): CHR/BTC."
                        className="w-full rounded border border-[#2c313f] bg-[#090b0f] px-3 py-2 text-base sm:text-sm text-zinc-100 placeholder:text-zinc-400"
                      />
                    </div>

                    <div>
                      <label className="mb-1 block text-xs text-zinc-300">
                        Optional Allowlisted Primary URL Hint
                      </label>
                      <input
                        type="url"
                        value={officialUrlHint}
                        onChange={(e) => setOfficialUrlHint(e.target.value)}
                        placeholder="https://www.binance.com/en/support/announcement/detail/..."
                        className="w-full rounded border border-[#2c313f] bg-[#090b0f] px-3 py-2 text-base sm:text-sm font-mono text-zinc-100 placeholder:text-zinc-400"
                      />
                    </div>

                    <div className="border-t border-[#242834] pt-2">
                      <button
                        type="button"
                        onClick={() => setShowByok((prev) => !prev)}
                        className="flex w-full items-center justify-between py-1.5 text-xs font-medium text-zinc-200 hover:text-white"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <KeyRound className="h-3.5 w-3.5 text-zinc-300" />
                          Optional BYOK (RAM only — never stored)
                        </span>
                        {showByok ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>
                      {showByok && (
                        <div className="mt-2 space-y-2">
                          <input
                            type="password"
                            value={byokChutes}
                            onChange={(e) => setByokChutes(e.target.value)}
                            placeholder="CHUTES_API_KEY (SN64)"
                            className="w-full rounded border border-[#2c313f] bg-[#090b0f] px-2.5 py-1.5 text-base sm:text-sm font-mono text-zinc-100 placeholder:text-zinc-400"
                          />
                          <input
                            type="password"
                            value={byokDesearch}
                            onChange={(e) => setByokDesearch(e.target.value)}
                            placeholder="DESEARCH_API_KEY (SN22, optional)"
                            className="w-full rounded border border-[#2c313f] bg-[#090b0f] px-2.5 py-1.5 text-base sm:text-sm font-mono text-zinc-100 placeholder:text-zinc-400"
                          />
                          <input
                            type="password"
                            value={byokMacrocosmos}
                            onChange={(e) => setByokMacrocosmos(e.target.value)}
                            placeholder="MACROCOSMOS_API_KEY (SN13, optional)"
                            className="w-full rounded border border-[#2c313f] bg-[#090b0f] px-2.5 py-1.5 text-base sm:text-sm font-mono text-zinc-100 placeholder:text-zinc-400"
                          />
                        </div>
                      )}
                    </div>

                    <TurnstileWidget
                      visible={isLiveMode && !hasJudgeToken && !hasByokKey}
                      onToken={setTurnstileToken}
                      onExpire={() => setTurnstileToken(null)}
                    />

                    {isLoading && isLiveMode && (
                      <p className="font-mono text-xs text-emerald-300">
                        Step: SN64 OCR extraction -&gt; SN22 primary source search -&gt; Official CMS/HTML fetch -&gt; Rule Engine...
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={isLoading}
                      className="w-full rounded bg-emerald-800 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                    >
                      {isLoading ? "Running Bittensor Pipeline..." : "Verify Live via Subnets"}
                    </button>
                  </form>
                </section>
              </div>
            </div>
          </>
        )}
      </main>

      <ProofCardModal
        open={proofCardOpen}
        onClose={() => setProofCardOpen(false)}
        receipt={receipt}
        activeScenarioId={activeScenarioId}
      />
      <ReceiptApiModal
        open={apiModalOpen}
        onClose={() => setApiModalOpen(false)}
        receipt={receipt}
        activeScenarioId={activeScenarioId}
      />
      <SubnetTraceDrawer
        open={traceDrawerOpen}
        onClose={() => setTraceDrawerOpen(false)}
        receipt={receipt}
      />
    </div>
  );
}
