"use client";

import {
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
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
  MailCheck,
  RotateCcw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  Sliders,
  Sparkles,
  Trash2,
  UploadCloud,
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
import { SelfProveTab } from "./SelfProveTab";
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
  initialProofSignature?: string | null;
}

type WorkspaceTab = "VERIFY" | "SELF_PROVE" | "BENCHMARK" | "BOTS";

const TAB_TO_QUERY: Record<WorkspaceTab, string> = {
  VERIFY: "verify",
  SELF_PROVE: "payout",
  BENCHMARK: "benchmark",
  BOTS: "bots",
};

const QUERY_TO_TAB: Record<string, WorkspaceTab> = {
  verify: "VERIFY",
  payout: "SELF_PROVE",
  benchmark: "BENCHMARK",
  bots: "BOTS",
};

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
  if (
    receipt.officialClaim?.asset &&
    receipt.officialClaim.asset !== "UNKNOWN" &&
    receipt.officialClaim.asset !== "CRYPTO"
  ) {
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
      file.type === "image/jpeg" || file.type === "image/webp" ? file.type : "image/png";
    const base64DataUrl = canvas.toDataURL(outputMime, 0.9);
    return { base64DataUrl, originalBytes: file.size };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function RefractApp({
  initialReceipt,
  initialScenarioId,
  initialProofSignature,
}: RefractAppProps) {
  const searchParams = useSearchParams();
  const judgeTokenParam = searchParams.get("judge")?.trim() ?? "";
  const caseParam = searchParams.get("case")?.trim().toLowerCase() ?? "";
  const tabParam = searchParams.get("tab")?.trim().toLowerCase() ?? "";

  const [activeTab, setActiveTab] = useState<WorkspaceTab>(
    () => QUERY_TO_TAB[tabParam] ?? "VERIFY"
  );
  const [activeScenarioId, setActiveScenarioId] =
    useState<SnapshotScenarioId>(initialScenarioId);
  const [receipt, setReceipt] = useState<ProofReceipt>(initialReceipt);
  const activeReceiptHashRef = useRef<string>(initialReceipt.receiptHash);
  const [proofSignature, setProofSignature] = useState<string | null>(
    initialProofSignature ?? null
  );
  const [activePool, setActivePool] = useState<VerifyPool>("SNAPSHOT");
  const [cacheHit, setCacheHit] = useState(false);
  const [actualCostUsd, setActualCostUsd] = useState(0);

  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [advancedInputOpen, setAdvancedInputOpen] = useState(false);
  const [isDraggingImage, setIsDraggingImage] = useState(false);

  const [disabledSubnets, setDisabledSubnets] = useState<number[]>([]);
  const [isClaimEdited, setIsClaimEdited] = useState(false);
  const [claimDraft, setClaimDraft] = useState<ClaimFields>(initialReceipt.claim);

  const [isLiveMode, setIsLiveMode] = useState(false);
  const [isSpreadLoading, setIsSpreadLoading] = useState(false);
  const [claimTextInput, setClaimTextInput] = useState("");
  const [officialUrlHint, setOfficialUrlHint] = useState("");
  const [uploadedImageDataUrl, setUploadedImageDataUrl] = useState<string | null>(null);
  const [uploadedImageMeta, setUploadedImageMeta] = useState<string | null>(null);
  const [uploadPreviewError, setUploadPreviewError] = useState(false);

  const [judgeTokenInput, setJudgeTokenInput] = useState("");
  const [byokChutes, setByokChutes] = useState("");
  const [byokDesearch, setByokDesearch] = useState("");
  const [byokMacrocosmos, setByokMacrocosmos] = useState("");
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);

  const [isLoading, setIsLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);
  const [publishedProofUrl, setPublishedProofUrl] = useState<string | null>(null);
  const [isPublishingProof, setIsPublishingProof] = useState(false);
  const [copiedProofUrl, setCopiedProofUrl] = useState(false);
  const [proofCardOpen, setProofCardOpen] = useState(false);
  const [apiModalOpen, setApiModalOpen] = useState(false);
  const [traceDrawerOpen, setTraceDrawerOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const hasByokKey = byokChutes.trim().length > 0;
  const effectiveJudgeToken = judgeTokenParam || judgeTokenInput.trim();
  const hasJudgeToken = effectiveJudgeToken.length > 0;

  const syncUrlParams = (updates: { tab?: WorkspaceTab; caseSlug?: string }) => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("source")) {
      url.searchParams.set("source", "snapshot");
    }
    if (updates.tab) {
      url.searchParams.set("tab", TAB_TO_QUERY[updates.tab]);
    }
    if (updates.caseSlug) {
      url.searchParams.set("case", updates.caseSlug);
    }
    window.history.replaceState({}, "", `${url.pathname}${url.search}`);
  };

  const handleSelectTab = (nextTab: WorkspaceTab) => {
    setActiveTab(nextTab);
    syncUrlParams({ tab: nextTab });
  };

  const triggerAsyncSpread = async (
    verifiedReceipt: ProofReceipt,
    verifiedProofSignature: string | null | undefined,
    blockedSubnets: number[]
  ) => {
    if (blockedSubnets.includes(13)) return;
    if (!hasJudgeToken && !byokMacrocosmos.trim() && !hasByokKey) {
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
          receipt: verifiedReceipt,
          ...(verifiedProofSignature ? { proofSignature: verifiedProofSignature } : {}),
          ...(hasJudgeToken ? { judgeToken: effectiveJudgeToken } : {}),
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
        hydratedReceipt?: ProofReceipt;
        proofSignature?: string | null;
        actualCostUsd?: number;
      };
      if (!spreadData.spread || !spreadData.trace) return;
      if (activeReceiptHashRef.current !== verifiedReceipt.receiptHash) return;

      if (spreadData.hydratedReceipt) {
        activeReceiptHashRef.current = spreadData.hydratedReceipt.receiptHash;
        setReceipt(spreadData.hydratedReceipt);
        if (spreadData.proofSignature) {
          setProofSignature(spreadData.proofSignature);
        }
      } else {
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
      }
      if (typeof spreadData.actualCostUsd === "number" && spreadData.actualCostUsd > 0) {
        setActualCostUsd((prev) => Number((prev + spreadData.actualCostUsd!).toFixed(6)));
      }
    } catch {
      // Non-blocking async spread never alters or breaks primary verdict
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
    setPublishedProofUrl(null);
    setCopiedProofUrl(false);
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
      activeReceiptHashRef.current = data.receipt.receiptHash;
      setReceipt(data.receipt);
      setProofSignature(data.proofSignature ?? null);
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
          data.proofSignature ?? null,
          options.blockedSubnets ?? disabledSubnets
        );
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to verify claim");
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
        activeReceiptHashRef.current = data.receipt.receiptHash;
        setReceipt(data.receipt);
        setProofSignature(data.proofSignature ?? null);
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
        // Keep initial SSR receipt
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [caseParam, initialScenarioId]);

  const handleSelectScenario = async (scenarioId: SnapshotScenarioId) => {
    const meta = SNAPSHOT_SCENARIO_META.find((m) => m.id === scenarioId);
    setActiveScenarioId(scenarioId);
    setIsLiveMode(false);
    setIsClaimEdited(false);
    setDisabledSubnets([]);
    setErrorBanner(null);
    setUploadedImageDataUrl(null);
    setUploadedImageMeta(null);
    setUploadPreviewError(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (meta) syncUrlParams({ caseSlug: meta.querySlug, tab: "VERIFY" });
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
          ...(hasJudgeToken ? { judgeToken: effectiveJudgeToken } : {}),
          ...(!hasJudgeToken && !hasByokKey && turnstileToken ? { turnstileToken } : {}),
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

  const handleQuickDecisionFlip = async () => {
    // When on the built-in F12 inflation preset and unedited, flip straight to the verified CHR/BTC preset (and vice versa)
    if (!isLiveMode && activeScenarioId === "binance_chr_all_spot_refuted" && !isClaimEdited) {
      await handleSelectScenario("binance_chr_btc_verified");
      return;
    }
    if (!isLiveMode && isClaimEdited) {
      await handleResetOcrEdits();
      return;
    }
    if (!isLiveMode && receipt.verdict === "VERIFIED") {
      setIsClaimEdited(true);
      const isRegulator = receipt.claim.action === "REGULATORY_ACTION";
      const overridePayload = isRegulator
        ? {
            exchange: receipt.claim.exchange,
            asset: receipt.claim.asset,
            action: receipt.claim.action,
            scope: receipt.claim.scope,
            pair: receipt.claim.pair,
            effectiveDate: "2026-12-20",
          }
        : {
            exchange: receipt.claim.exchange,
            asset: receipt.claim.asset,
            action: "DELISTING" as const,
            scope: "ALL_SPOT" as const,
            pair: null,
            effectiveDate: receipt.claim.effectiveDate,
          };
      await callVerifyApi({
        mode: "SNAPSHOT",
        snapshotId: activeScenarioId,
        claimOverride: overridePayload,
        ...(disabledSubnets.length > 0 ? { disabledSubnets } : {}),
      });
      return;
    }
    if (isLiveMode) {
      if (isClaimEdited) {
        setIsClaimEdited(false);
        await callVerifyApi(
          {
            mode: "LIVE",
            deferSpread: true,
            ...(claimTextInput.trim() ? { claimText: claimTextInput.trim() } : {}),
            ...(uploadedImageDataUrl ? { imageBase64: uploadedImageDataUrl } : {}),
            ...(officialUrlHint.trim() ? { officialUrlHint: officialUrlHint.trim() } : {}),
            ...(disabledSubnets.length > 0 ? { disabledSubnets } : {}),
            ...(hasJudgeToken ? { judgeToken: effectiveJudgeToken } : {}),
            ...(!hasJudgeToken && !hasByokKey && turnstileToken ? { turnstileToken } : {}),
          },
          { hydrateSpreadAsync: !disabledSubnets.includes(13), blockedSubnets: disabledSubnets }
        );
      } else {
        setIsClaimEdited(true);
        await callVerifyApi({
          mode: "LIVE",
          deferSpread: true,
          claimText: receipt.claim.quote,
          ...(officialUrlHint.trim() ? { officialUrlHint: officialUrlHint.trim() } : {}),
          claimOverride: {
            exchange: receipt.claim.exchange,
            asset: receipt.claim.asset,
            action: "DELISTING",
            scope: "ALL_SPOT",
            pair: null,
            effectiveDate: receipt.claim.effectiveDate,
          },
          ...(hasJudgeToken ? { judgeToken: effectiveJudgeToken } : {}),
          ...(!hasJudgeToken && !hasByokKey && turnstileToken ? { turnstileToken } : {}),
        });
      }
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

  const processScreenshotFile = async (file: File) => {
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
        `${file.name || "pasted-screenshot.png"} (${Math.round(originalBytes / 1024)} KB -> <= 1280px)`
      );
      setIsLiveMode(true);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to process uploaded image");
    }
  };

  const handleImageUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processScreenshotFile(file);
  };

  const handleImageDrop = async (e: DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDraggingImage(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processScreenshotFile(file);
  };

  const handlePasteScreenshot = async (e: ClipboardEvent<HTMLDivElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imgItem = items.find((item) => item.type.startsWith("image/"));
    if (!imgItem) return;
    const file = imgItem.getAsFile();
    if (!file) return;
    e.preventDefault();
    await processScreenshotFile(file);
  };

  const handleClearImage = () => {
    setUploadedImageDataUrl(null);
    setUploadedImageMeta(null);
    setUploadPreviewError(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const runLiveVerifyNow = async () => {
    if (!claimTextInput.trim() && !uploadedImageDataUrl) {
      setErrorBanner(
        "Upload a screenshot or paste an exchange/SEC announcement claim first."
      );
      return;
    }
    setIsLiveMode(true);
    await callVerifyApi(
      {
        mode: "LIVE",
        deferSpread: true,
        ...(claimTextInput.trim() ? { claimText: claimTextInput.trim() } : {}),
        ...(uploadedImageDataUrl ? { imageBase64: uploadedImageDataUrl } : {}),
        ...(officialUrlHint.trim() ? { officialUrlHint: officialUrlHint.trim() } : {}),
        ...(disabledSubnets.length > 0 ? { disabledSubnets } : {}),
        ...(hasJudgeToken ? { judgeToken: effectiveJudgeToken } : {}),
        ...(!hasJudgeToken && !hasByokKey && turnstileToken ? { turnstileToken } : {}),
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

  const handleRunLiveVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    await runLiveVerifyNow();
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

  const handlePublishProofLink = async (): Promise<string | null> => {
    setIsPublishingProof(true);
    try {
      const res = await fetch("/api/proof", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "CLAIM",
          receipt,
          ...(proofSignature ? { proofSignature } : {}),
        }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setErrorBanner(data.error ?? "Failed to publish /proof link.");
        return null;
      }
      const fullUrl =
        typeof window !== "undefined" ? `${window.location.origin}${data.url}` : data.url;
      setPublishedProofUrl(data.url);
      try {
        await navigator.clipboard.writeText(fullUrl);
        setCopiedProofUrl(true);
        setTimeout(() => setCopiedProofUrl(false), 2000);
      } catch {
        // Ignore headless clipboard restrictions
      }
      return fullUrl;
    } catch {
      setErrorBanner("Network error publishing /proof receipt.");
      return null;
    } finally {
      setIsPublishingProof(false);
    }
  };

  const verdictStyle = VERDICT_STYLES[receipt.verdict];
  const poolBadgeText = useMemo(() => {
    if (activePool === "SNAPSHOT") return "SNAPSHOT · $0.00";
    if (activePool === "JUDGE") return "LIVE · JUDGE ($8 POOL)";
    if (activePool === "BYOK") return "LIVE · BYOK";
    return "LIVE · PUBLIC POOL";
  }, [activePool]);

  const sn64Trace = receipt.subnetTrace.find((t) => t.netUid === 64);
  const sn22Trace = receipt.subnetTrace.find((t) => t.netUid === 22);
  const sn13Trace = receipt.subnetTrace.find((t) => t.netUid === 13);
  const sourceFetchTrace = receipt.subnetTrace.find(
    (t) => t.netUid === null && !t.name.includes("Rule Engine")
  );
  const ruleEngineTrace = receipt.subnetTrace.find((t) => t.name.includes("Rule Engine"));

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
      status: receipt.sourceProof ? sourceFetchTrace?.status ?? "LOCAL_RULE" : "UNAVAILABLE",
      meta: receipt.sourceProof ? receipt.sourceProof.domain : "No match",
    },
    {
      step: "4. Rule + Finney",
      status: ruleEngineTrace?.status ?? "LOCAL_RULE",
      meta: receipt.finneyAnchor ? `Finney #${receipt.finneyAnchor.blockNumber}` : "Deterministic",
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

  const showTurnstile =
    (isLiveMode || Boolean(uploadedImageDataUrl) || claimTextInput.trim().length > 0) &&
    !hasJudgeToken &&
    !hasByokKey;

  const canQuickFlip =
    receipt.verdict === "VERIFIED" ||
    isClaimEdited ||
    activeScenarioId === "binance_chr_all_spot_refuted";

  const quickFlipLabel =
    !isLiveMode && activeScenarioId === "binance_chr_all_spot_refuted" && !isClaimEdited
      ? "Restore Authentic CHR/BTC ($0)"
      : isClaimEdited
        ? "Restore Authentic Scope ($0)"
        : receipt.claim.action === "REGULATORY_ACTION"
          ? "Simulate F12 Date Tamper ($0)"
          : "Simulate F12 Scope Tamper ($0)";

  return (
    <div className="min-h-screen bg-[#07090d] text-zinc-100" onPaste={handlePasteScreenshot}>
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-[#07090d]/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-emerald-500/50 bg-emerald-500/15 font-mono text-sm font-bold text-emerald-300">
              R
            </div>
            <div>
              <span className="text-sm font-bold tracking-tight text-white">REFRACT</span>
              <span className="ml-2 hidden font-mono text-xs text-zinc-400 sm:inline">
                PROOF ENGINE
              </span>
            </div>
          </div>

          <nav aria-label="Workspace Sections" className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "VERIFY", label: "Check Screenshot", Icon: ShieldCheck },
                { id: "SELF_PROVE", label: "Prove My Payout", Icon: MailCheck },
                { id: "BENCHMARK", label: "Benchmarks", Icon: BarChart3 },
                { id: "BOTS", label: "Bots & API", Icon: Bot },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSelectTab(id)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    active
                      ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
                      : "border-white/[0.08] bg-[#0d1118] text-zinc-300 hover:border-white/25 hover:text-white"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {label}
                </button>
              );
            })}
          </nav>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-md border px-2.5 py-1 font-mono text-xs font-semibold ${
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
              <span className="rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 font-mono text-xs font-medium text-emerald-300">
                Judge Active
              </span>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-4 py-5 sm:px-6">
        {activeTab === "SELF_PROVE" ? (
          <SelfProveTab />
        ) : activeTab === "BENCHMARK" ? (
          <BenchmarkLabTab />
        ) : activeTab === "BOTS" ? (
          <ModBotTab receipt={receipt} activeScenarioId={activeScenarioId} />
        ) : (
          <>
            {/* Compact Trust Telemetry Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] pb-3 font-mono text-xs text-zinc-300">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="text-emerald-300 font-semibold">
                  0% False-VERIFIED (0/50 across Studies A-D)
                </span>
                <span>SN64 + SN22 + SN13 Live Subnets</span>
                <span>Fail-Closed Primary Diff</span>
                <span>RFC 6376 DKIM Payout Proof</span>
              </div>
              <span className="text-zinc-400">Finney block reference</span>
            </div>

            {/* 2-Column Commercial Workspace: Left Rail (Input + Presets) | Right Panel (Above-the-Fold Verdict + Decision-Flip) */}
            <div className="grid gap-5 lg:grid-cols-12 lg:items-start">
              <div className="min-w-0 space-y-4 lg:col-span-5">
                {/* 1. Unified Command Box */}
                <section className="min-w-0 rounded-xl border border-white/[0.08] bg-[#0d1118] p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h1 className="text-lg font-bold tracking-tight text-white [text-wrap:balance] sm:text-xl">
                        Check a crypto screenshot or claim against primary sources
                      </h1>
                      <p className="mt-1 max-w-[54ch] text-xs leading-relaxed text-zinc-300 [text-wrap:pretty]">
                        Drop a screenshot or paste text. Refract compares claimed pairs, dates, and
                        scope against official notices (fail-closed: unsure -&gt; UNVERIFIED).
                      </p>
                    </div>
                  </div>

                  <form onSubmit={handleRunLiveVerify} className="mt-4 space-y-3.5">
                    <div className="min-w-0">
                      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-1.5">
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                          <ImagePlus className="h-4 w-4 shrink-0 text-emerald-400" />
                          1. Drop, Browse, or Ctrl+V Screenshot
                        </span>
                        <span className="font-mono text-xs text-zinc-400">
                          PNG/JPG/WebP &le; 2MB
                        </span>
                      </div>
                      <label
                        htmlFor="screenshot-upload-input"
                        onDragOver={(e) => {
                          e.preventDefault();
                          setIsDraggingImage(true);
                        }}
                        onDragLeave={() => setIsDraggingImage(false)}
                        onDrop={handleImageDrop}
                        className={`flex min-h-[78px] w-full max-w-full min-w-0 cursor-pointer items-center justify-between gap-2.5 overflow-hidden rounded-lg border border-dashed px-3.5 py-2.5 transition-colors ${
                          isDraggingImage
                            ? "border-emerald-400 bg-emerald-500/10"
                            : "border-white/[0.14] bg-[#07090d] hover:border-emerald-500/50 hover:bg-[#0a0e16]"
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-emerald-500/35 bg-emerald-500/10 text-emerald-300">
                            <UploadCloud className="h-4 w-4" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-medium text-zinc-100">
                              {uploadedImageMeta
                                ? uploadedImageMeta
                                : "Drop screenshot or click to select"}
                            </div>
                            <div className="truncate font-mono text-xs text-zinc-400">
                              Resize &le; 1280px · EXIF/C2PA checked
                            </div>
                          </div>
                        </div>
                        <span className="shrink-0 rounded border border-white/[0.12] bg-[#131823] px-2.5 py-1 font-mono text-xs font-semibold text-zinc-200">
                          Browse
                        </span>
                        <input
                          id="screenshot-upload-input"
                          ref={fileInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          onChange={handleImageUpload}
                          className="sr-only text-base"
                        />
                      </label>

                      {uploadedImageDataUrl && (
                        <div className="mt-2.5 flex items-center justify-between gap-3 border-t border-white/[0.08] pt-2.5">
                          {!uploadPreviewError && (
                            /* eslint-disable-next-line @next/next/no-img-element */
                            <img
                              src={uploadedImageDataUrl}
                              alt="Uploaded verification screenshot preview"
                              onError={() => setUploadPreviewError(true)}
                              className="max-h-20 w-auto rounded border border-white/[0.1] object-contain"
                            />
                          )}
                          <button
                            type="button"
                            onClick={handleClearImage}
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
                          >
                            <Trash2 className="h-3 w-3" />
                            Clear
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="min-w-0">
                      <label
                        htmlFor="claim-text-input"
                        className="mb-1.5 block text-xs font-semibold text-zinc-200"
                      >
                        2. Or Paste Announcement Claim Text
                      </label>
                      <textarea
                        id="claim-text-input"
                        rows={2}
                        value={claimTextInput}
                        onChange={(e) => setClaimTextInput(e.target.value)}
                        placeholder="e.g. Binance will remove and cease trading on spot pairs at 2025-12-12 03:00 (UTC): CHR/BTC."
                        className="box-border min-h-[72px] w-full max-w-full min-w-0 rounded-lg border border-white/[0.12] bg-[#07090d] px-3 py-2 text-base text-zinc-100 placeholder:text-zinc-400 sm:text-sm"
                      />
                    </div>

                    <div>
                      <button
                        type="button"
                        onClick={() => setAdvancedInputOpen((prev) => !prev)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300 hover:text-white"
                      >
                        <KeyRound className="h-3.5 w-3.5 text-zinc-400" />
                        {advancedInputOpen
                          ? "Hide advanced options"
                          : "Advanced options (URL hint · Judge token · BYOK)"}
                        {advancedInputOpen ? (
                          <ChevronUp className="h-3.5 w-3.5" />
                        ) : (
                          <ChevronDown className="h-3.5 w-3.5" />
                        )}
                      </button>

                      {advancedInputOpen && (
                        <div className="mt-3 grid gap-3 border-t border-white/[0.08] pt-3.5 sm:grid-cols-2">
                          <div className="min-w-0 sm:col-span-2">
                            <label
                              htmlFor="official-url-hint"
                              className="mb-1 block text-xs text-zinc-300"
                            >
                              Optional Allowlisted Official URL Hint
                            </label>
                            <input
                              id="official-url-hint"
                              type="url"
                              value={officialUrlHint}
                              onChange={(e) => setOfficialUrlHint(e.target.value)}
                              placeholder="https://www.binance.com/en/support/announcement/detail/..."
                              className="box-border w-full max-w-full rounded-md border border-white/[0.12] bg-[#07090d] px-3 py-1.5 font-mono text-base text-zinc-100 placeholder:text-zinc-400 sm:text-sm"
                            />
                          </div>
                          <div className="min-w-0 sm:col-span-2">
                            <label
                              htmlFor="judge-token-input"
                              className="mb-1 block text-xs text-zinc-300"
                            >
                              Optional Judge Access Token (activates $8 Judge Pool)
                            </label>
                            <input
                              id="judge-token-input"
                              type="password"
                              value={judgeTokenInput}
                              onChange={(e) => setJudgeTokenInput(e.target.value)}
                              placeholder="Paste JUDGE_ACCESS_TOKEN (RAM only)"
                              className="box-border w-full max-w-full rounded-md border border-white/[0.12] bg-[#07090d] px-3 py-1.5 font-mono text-base text-zinc-100 placeholder:text-zinc-400 sm:text-sm"
                            />
                          </div>
                          <input
                            type="password"
                            value={byokChutes}
                            onChange={(e) => setByokChutes(e.target.value)}
                            placeholder="BYOK CHUTES_API_KEY (SN64)"
                            className="box-border w-full max-w-full rounded-md border border-white/[0.12] bg-[#07090d] px-3 py-1.5 font-mono text-base text-zinc-100 placeholder:text-zinc-400 sm:text-sm"
                          />
                          <input
                            type="password"
                            value={byokDesearch}
                            onChange={(e) => setByokDesearch(e.target.value)}
                            placeholder="BYOK DESEARCH_API_KEY (SN22)"
                            className="box-border w-full max-w-full rounded-md border border-white/[0.12] bg-[#07090d] px-3 py-1.5 font-mono text-base text-zinc-100 placeholder:text-zinc-400 sm:text-sm"
                          />
                          <input
                            type="password"
                            value={byokMacrocosmos}
                            onChange={(e) => setByokMacrocosmos(e.target.value)}
                            placeholder="BYOK MACROCOSMOS_API_KEY (SN13)"
                            className="box-border w-full max-w-full rounded-md border border-white/[0.12] bg-[#07090d] px-3 py-1.5 font-mono text-base text-zinc-100 placeholder:text-zinc-400 sm:col-span-2 sm:text-sm"
                          />
                        </div>
                      )}
                    </div>

                    <TurnstileWidget
                      visible={showTurnstile}
                      onToken={setTurnstileToken}
                      onExpire={() => setTurnstileToken(null)}
                    />
                    {showTurnstile && (
                      <p className="max-w-[54ch] text-xs text-zinc-400 [text-wrap:pretty]">
                        Production Public Live verification is gated by Cloudflare Turnstile. For
                        localhost live tests, pass{" "}
                        <code className="font-mono text-zinc-200">JUDGE_ACCESS_TOKEN</code> in
                        Advanced options (or <code className="font-mono text-zinc-200">?judge=...</code>).
                      </p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2.5">
                      <button
                        type="submit"
                        disabled={isLoading}
                        className="rounded-lg bg-emerald-800 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
                      >
                        {isLoading ? "Checking Subnets..." : "Check Against Official Source"}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleSelectTab("SELF_PROVE")}
                        className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
                      >
                        <MailCheck className="h-3.5 w-3.5" />
                        Prove X / Stripe Payout
                      </button>
                    </div>

                    {isLoading && isLiveMode && (
                      <div className="font-mono text-xs text-emerald-300">
                        Running SN64 OCR + Direct Feeds + SN22 Search...
                      </div>
                    )}
                  </form>
                </section>

                {/* 5 Crisp Non-Truncated Offline Presets */}
                <section className="min-w-0 rounded-xl border border-white/[0.08] bg-[#0d1118] p-4">
                  <div className="mb-2.5 flex flex-wrap items-center justify-between gap-1.5 text-xs font-medium text-zinc-300">
                    <span>Zero-key replay presets ($0 offline):</span>
                    <span className="font-mono text-xs text-zinc-400">Reloads preserve choice</span>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
                    {SNAPSHOT_SCENARIO_META.map((item) => {
                      const selected = !isLiveMode && activeScenarioId === item.id;
                      const pillColor =
                        item.expectedVerdict === "VERIFIED"
                          ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                          : item.expectedVerdict === "REFUTED"
                            ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                            : "border-slate-500/40 bg-slate-500/10 text-slate-200";
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => void handleSelectScenario(item.id)}
                          className={`flex min-w-0 w-full flex-col items-start rounded-lg border p-2.5 text-left transition-colors ${
                            selected
                              ? "border-emerald-500/60 bg-[#151c27]"
                              : "border-white/[0.08] bg-[#07090d] hover:border-white/25"
                          }`}
                        >
                          <div className="flex w-full min-w-0 items-start justify-between gap-1.5">
                            <span className="min-w-0 truncate text-xs font-semibold leading-snug text-zinc-100">
                              {item.shortTitle}
                            </span>
                            <span
                              className={`shrink-0 rounded border px-1.5 py-0.5 font-mono text-xs font-bold ${pillColor}`}
                            >
                              {item.expectedVerdict}
                            </span>
                          </div>
                          <p className="mt-1 text-xs leading-snug text-zinc-400">{item.summary}</p>
                        </button>
                      );
                    })}
                  </div>
                </section>
              </div>

              <div className="min-w-0 space-y-4 lg:col-span-7">
                {errorBanner && (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />
                      <span className="break-words">{errorBanner}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {isLiveMode && (Boolean(claimTextInput.trim()) || Boolean(uploadedImageDataUrl)) && (
                        <button
                          type="button"
                          disabled={isLoading}
                          onClick={() => void runLiveVerifyNow()}
                          className="rounded-md border border-emerald-400/50 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                        >
                          Retry Live Check
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleSelectScenario(activeScenarioId)}
                        className="rounded-md border border-rose-400/40 bg-[#07090d] px-3 py-1 text-xs font-semibold text-rose-200 hover:bg-zinc-900"
                      >
                        Open Offline Snapshot ($0)
                      </button>
                    </div>
                  </div>
                )}

                {/* 2. Verdict & Exposed Above-the-Fold Inline Decision-Flip Panel */}
                <section
                  className={`min-w-0 rounded-xl border p-5 ${verdictStyle.border} ${verdictStyle.surface}`}
                >
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span
                    className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1 font-mono text-sm font-bold ${verdictStyle.pill}`}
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
                  <span className="font-mono text-xs font-medium text-zinc-300">
                    {verdictStyle.label}
                  </span>
                  {receipt.finneyAnchor && (
                    <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-xs font-semibold text-emerald-300 tabular-nums">
                      Finney #{receipt.finneyAnchor.blockNumber}
                    </span>
                  )}
                </div>

                <p className="max-w-[58ch] text-base font-semibold leading-relaxed text-white [text-wrap:pretty]">
                  {receipt.verdictReason}
                </p>
                <p className="max-w-[58ch] border-l-2 border-zinc-600 pl-3 text-xs text-zinc-300 [text-wrap:pretty]">
                  <span className="font-semibold text-zinc-400">Checked claim: </span>
                  &ldquo;{receipt.claim.quote}&rdquo;
                </p>

                {/* Primary Share, /proof/[id] Publish, Trace & API */}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isPublishingProof}
                    onClick={() => void handlePublishProofLink()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0d1118] px-3 py-2 text-xs font-semibold text-zinc-100 hover:border-emerald-500/50 disabled:opacity-50"
                  >
                    {copiedProofUrl ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        Copied /proof Link
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-emerald-400" />
                        {isPublishingProof ? "Publishing..." : "Publish /proof Link"}
                      </>
                    )}
                  </button>
                  {publishedProofUrl && (
                    <a
                      href={publishedProofUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/45 bg-emerald-500/10 px-3 py-2 font-mono text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
                    >
                      Open {publishedProofUrl}
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => setProofCardOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    Proof Card
                  </button>
                  <button
                    type="button"
                    onClick={() => setTraceDrawerOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0d1118] px-3 py-2 text-xs font-medium text-zinc-200 hover:border-white/25"
                  >
                    <Activity className="h-3.5 w-3.5 text-sky-400" />
                    Subnet Trace
                  </button>
                  <button
                    type="button"
                    onClick={() => setApiModalOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#0d1118] px-3 py-2 text-xs font-medium text-zinc-200 hover:border-white/25"
                  >
                    <Code2 className="h-3.5 w-3.5 text-zinc-300" />
                    JSON / curl
                  </button>
                </div>
              </div>

              {/* ALWAYS-VISIBLE INLINE DECISION-FLIP BAR */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-4">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-zinc-300">
                    <Sparkles className="h-3.5 w-3.5 text-amber-300" />
                    Decision-Flip Controls:
                  </span>
                  {canQuickFlip && (
                    <button
                      type="button"
                      disabled={isLoading}
                      onClick={() => void handleQuickDecisionFlip()}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                        receipt.verdict === "VERIFIED"
                          ? "border-rose-500/45 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
                          : "border-emerald-500/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                      }`}
                    >
                      {quickFlipLabel}
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {[
                    { netUid: 64, label: "SN64 OCR", role: "verdict" },
                    { netUid: 22, label: "SN22 Search", role: "verdict" },
                    { netUid: 13, label: "SN13 Spread", role: "context" },
                  ].map((s) => {
                    const enabled = !disabledSubnets.includes(s.netUid);
                    return (
                      <button
                        key={s.netUid}
                        type="button"
                        disabled={isLoading}
                        aria-pressed={enabled}
                        onClick={() => void handleToggleAblation(s.netUid)}
                        className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs font-semibold transition-colors disabled:opacity-50 ${
                          enabled
                            ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
                            : "border-rose-500/45 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25"
                        }`}
                      >
                        <span>{s.label}:</span>
                        <span>{enabled ? "ON" : "OFF"}</span>
                      </button>
                    );
                  })}
                  {disabledSubnets.length > 0 && (
                    <button
                      type="button"
                      disabled={isLoading}
                      onClick={() => void handleResetOcrEdits()}
                      className="inline-flex items-center gap-1 text-xs font-medium text-emerald-300 hover:underline"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset Subnets
                    </button>
                  )}
                </div>
              </div>

              {/* Screenshot Claim vs Official Diff Table */}
              <div className="mt-5 border-t border-white/[0.08] pt-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <FileSearch className="h-4 w-4 text-emerald-400" />
                    <h2 className="text-sm font-semibold text-white">
                      Screenshot Claim vs. Official Announcement
                    </h2>
                  </div>
                  {receipt.sourceProof ? (
                    <a
                      href={receipt.sourceProof.officialUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-xs font-medium text-emerald-300 hover:underline"
                    >
                      Open Official Source ({receipt.sourceProof.domain})
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  ) : (
                    <span className="rounded border border-slate-500/40 bg-slate-500/10 px-2 py-0.5 font-mono text-xs font-semibold text-slate-200">
                      NO OFFICIAL SOURCE FOUND
                    </span>
                  )}
                </div>

                <div className="mt-3 overflow-x-auto border-y border-white/[0.08]">
                  <table className="w-full min-w-[460px] border-collapse text-left text-xs">
                    <thead className="border-b border-white/[0.08] bg-[#07090d] text-zinc-300">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Field</th>
                        <th className="px-3 py-2 font-semibold">Screenshot Says</th>
                        <th className="px-3 py-2 font-semibold">Official Source Says</th>
                        <th className="px-3 py-2 font-semibold">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.06]">
                      {receipt.fieldDiffs.map((diff, idx) => {
                        const rowBg =
                          diff.status === "MISMATCH"
                            ? "bg-rose-500/10"
                            : diff.status === "MISSING"
                              ? "bg-amber-500/[0.06]"
                              : "bg-[#0d1118]";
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
                              {diff.claimedValue ?? <span className="text-zinc-400">null</span>}
                            </td>
                            <td className="px-3 py-2.5 font-mono text-zinc-100">
                              {diff.officialValue ?? <span className="text-zinc-400">null</span>}
                            </td>
                            <td className="px-3 py-2.5">
                              <span
                                className={`inline-block rounded border px-2 py-0.5 font-mono text-xs font-bold ${badge}`}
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
                  <div className="mt-4 border-t border-white/[0.08] pt-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-mono font-semibold text-zinc-300">
                        OFFICIAL ANNOUNCEMENT QUOTE ({receipt.sourceProof.domain})
                      </span>
                      {receipt.sourceProof.publishedUtc && (
                        <span className="font-mono text-zinc-400">
                          Published: {receipt.sourceProof.publishedUtc}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 max-w-[58ch] text-sm leading-relaxed text-zinc-100 [text-wrap:pretty]">
                      &ldquo;{renderHighlightedClause(receipt.sourceProof.decisiveClause, receipt)}&rdquo;
                    </p>
                  </div>
                ) : (
                  <p className="mt-3.5 max-w-[58ch] text-xs text-slate-200 [text-wrap:pretty]">
                    Fail-closed: No matching announcement was found on Binance, OKX, Bybit, Upbit,
                    SEC, or CFTC. Refract never guesses or approves rumors without an official link.
                  </p>
                )}

                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-3 font-mono text-xs text-zinc-400 tabular-nums">
                  <div className="flex flex-wrap items-center gap-4">
                    <button
                      type="button"
                      onClick={handleCopyHash}
                      className="inline-flex items-center gap-1 text-zinc-200 hover:text-emerald-300"
                    >
                      <span>Receipt SHA-256: {receipt.receiptHash.slice(0, 12)}...</span>
                      {copiedHash ? (
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <span>
                      Media EXIF/C2PA:{" "}
                      <strong className="text-zinc-200">{receipt.mediaSignals.status}</strong>
                    </span>
                  </div>
                  <span>
                    {activePool} · {cacheHit ? "REDIS_HIT ($0)" : `$${actualCostUsd.toFixed(6)}`}
                  </span>
                </div>
              </div>
            </section>

            {/* 3. Expandable Advanced Inspector (Full 6-field OCR Editor + Pipeline + SN13 Spread) */}
            <section className="rounded-xl border border-white/[0.08] bg-[#0d1118]">
              <button
                type="button"
                onClick={() => setInspectorOpen((prev) => !prev)}
                className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-[#121823]"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <Sliders className="h-4 w-4 text-sky-400" />
                  <span className="text-sm font-semibold text-white">
                    {inspectorOpen
                      ? "Hide Advanced Bittensor Inspector"
                      : "Open Advanced Bittensor Inspector (6-Field OCR Editor · 5-Step Pipeline · SN13 Spread)"}
                  </span>
                  <span className="rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-mono text-xs font-semibold text-sky-300">
                    FOR JUDGES &amp; DEVS
                  </span>
                </div>
                {inspectorOpen ? (
                  <ChevronUp className="h-4 w-4 shrink-0 text-zinc-400" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0 text-zinc-400" />
                )}
              </button>

              {inspectorOpen && (
                <div className="space-y-5 border-t border-white/[0.08] p-5">
                  <div className="grid grid-cols-2 gap-3 border-b border-white/[0.08] pb-4 sm:grid-cols-5">
                    {pipelineSteps.map((s) => (
                      <div key={s.step} className="min-w-0">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-medium text-zinc-200">{s.step}</span>
                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono text-xs font-semibold ${subnetStatusBadge(s.status)}`}
                          >
                            {statusBadgeLabel(s.status)}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate font-mono text-xs text-zinc-400 tabular-nums">
                          {s.meta}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="grid gap-6 lg:grid-cols-12">
                    <div className="lg:col-span-6">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Sliders className="h-4 w-4 text-sky-400" />
                          <h3 className="text-sm font-semibold text-white">
                            Toggle Subnet Ablation (Judge Proof)
                          </h3>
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
                        Turn off any Bittensor subnet to inspect fail-closed verdict degradation.
                      </p>

                      <div className="mt-3 divide-y divide-white/[0.08] border-y border-white/[0.08]">
                        {[
                          {
                            netUid: 64,
                            title: "SN64 Chutes (OCR & Claim Extraction)",
                            impact: "Verdict layer: toggling off fails closed to UNVERIFIED",
                            trace: sn64Trace,
                          },
                          {
                            netUid: 22,
                            title: "SN22 Desearch (Primary Announcement Discovery)",
                            impact: "Verdict layer: toggling off blocks official source retrieval",
                            trace: sn22Trace,
                          },
                          {
                            netUid: 13,
                            title: "SN13 Data Universe (X Spread Context)",
                            impact: "Context layer: toggling off omits X timeline, verdict unchanged",
                            trace: sn13Trace,
                          },
                        ].map((subnet) => {
                          const enabled = !disabledSubnets.includes(subnet.netUid);
                          return (
                            <label
                              key={subnet.netUid}
                              className="flex cursor-pointer items-start justify-between gap-3 py-3 hover:bg-white/[0.02]"
                            >
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="text-xs font-semibold text-zinc-100">
                                    {subnet.title}
                                  </span>
                                  {subnet.trace && (
                                    <span
                                      className={`rounded border px-1.5 py-0.5 font-mono text-xs font-semibold ${subnetStatusBadge(subnet.trace.status)}`}
                                    >
                                      {statusBadgeLabel(subnet.trace.status)}
                                    </span>
                                  )}
                                </div>
                                <p className="mt-0.5 text-xs text-zinc-400">{subnet.impact}</p>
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
                    </div>

                    <div className="border-t border-white/[0.08] pt-5 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0 lg:col-span-6">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Sparkles className="h-4 w-4 text-amber-300" />
                          <h3 className="text-sm font-semibold text-white">
                            Zero-Call OCR Field Editor
                          </h3>
                        </div>
                        <span className="font-mono text-xs text-zinc-300">$0.00 / eval</span>
                      </div>
                      <p className="mt-1 text-xs text-zinc-300">
                        Mutate extracted claim fields locally to test deterministic fail-closed logic live.
                      </p>

                      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-xs text-zinc-300">Exchange</label>
                          <input
                            type="text"
                            value={claimDraft.exchange}
                            onChange={(e) =>
                              setClaimDraft({ ...claimDraft, exchange: e.target.value })
                            }
                            className="w-full rounded-md border border-white/[0.12] bg-[#07090d] px-3 py-1.5 font-mono text-base text-zinc-100 sm:text-sm"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs text-zinc-300">Asset</label>
                          <input
                            type="text"
                            value={claimDraft.asset}
                            onChange={(e) =>
                              setClaimDraft({ ...claimDraft, asset: e.target.value })
                            }
                            className="w-full rounded-md border border-white/[0.12] bg-[#07090d] px-3 py-1.5 font-mono text-base text-zinc-100 sm:text-sm"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs text-zinc-300">Action</label>
                          <select
                            value={claimDraft.action}
                            onChange={(e) =>
                              setClaimDraft({
                                ...claimDraft,
                                action: e.target.value as ClaimFields["action"],
                              })
                            }
                            className="w-full rounded-md border border-white/[0.12] bg-[#07090d] px-3 py-1.5 font-mono text-base text-zinc-100 sm:text-sm"
                          >
                            {CLAIM_ACTION_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-xs text-zinc-300">Scope</label>
                          <select
                            value={claimDraft.scope}
                            onChange={(e) =>
                              setClaimDraft({
                                ...claimDraft,
                                scope: e.target.value as ClaimFields["scope"],
                              })
                            }
                            className="w-full rounded-md border border-white/[0.12] bg-[#07090d] px-3 py-1.5 font-mono text-base text-zinc-100 sm:text-sm"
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
                            Pair(s) (comma-separated)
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
                            className="w-full rounded-md border border-white/[0.12] bg-[#07090d] px-3 py-1.5 font-mono text-base text-zinc-100 placeholder:text-zinc-400 sm:text-sm"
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
                            className="w-full rounded-md border border-white/[0.12] bg-[#07090d] px-3 py-1.5 font-mono text-base text-zinc-100 placeholder:text-zinc-400 sm:text-sm"
                          />
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleApplyOcrOverride()}
                          disabled={isLoading}
                          className="rounded-md bg-zinc-100 px-3.5 py-2 text-xs font-semibold text-zinc-950 hover:bg-white disabled:opacity-50"
                        >
                          Re-evaluate Rule Engine ($0)
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleResetOcrEdits()}
                          disabled={isLoading}
                          className="rounded-md border border-white/[0.12] px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800 disabled:opacity-50"
                        >
                          Reset Edits
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="border-t border-white/[0.08] pt-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-white">
                          3. Social Spread Context (SN13 Data Universe)
                        </h3>
                        <p className="text-xs text-zinc-400">
                          Social Context Only: Never Alters Primary-Source Verdict
                        </p>
                      </div>
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-xs font-semibold ${subnetStatusBadge(
                          isSpreadLoading ? "LIVE_SUBNET" : receipt.spread.status
                        )}`}
                      >
                        {isSpreadLoading
                          ? "ASYNC HYDRATING..."
                          : statusBadgeLabel(receipt.spread.status)}
                      </span>
                    </div>

                    <div className="mt-2.5 flex flex-wrap gap-6 border-y border-white/[0.08] py-2 font-mono text-xs text-zinc-200 tabular-nums">
                      <div>
                        Sample Size: <span className="font-bold text-white">n = {receipt.spread.sampleSizeN}</span>
                      </div>
                      <div>
                        First Seen UTC:{" "}
                        <span className="text-zinc-100">
                          {receipt.spread.firstSeenUtc ?? "None observed"}
                        </span>
                      </div>
                    </div>

                    {receipt.spread.earliestPosts.length > 0 ? (
                      <ul className="mt-2.5 divide-y divide-white/[0.08]">
                        {receipt.spread.earliestPosts.map((post, idx) => (
                          <li key={`${post.url}-${idx}`} className="py-2 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono font-semibold text-zinc-200">
                                {post.platform} · @{post.author}
                              </span>
                              <span className="font-mono text-zinc-400">{post.timestampUtc}</span>
                            </div>
                            <p className="mt-1 max-w-[70ch] text-zinc-300">{post.snippet}</p>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2.5 text-xs text-zinc-400">
                        {isSpreadLoading
                          ? "Querying SN13 Data Universe asynchronously..."
                          : "No X spread posts retrieved in current view (offline snapshots omit live tweets; SN13 hydrates asynchronously in live mode)."}
                      </p>
                    )}
                  </div>
                </div>
              )}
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
        shareProofUrl={
          publishedProofUrl && typeof window !== "undefined"
            ? `${window.location.origin}${publishedProofUrl}`
            : publishedProofUrl
        }
        onPublishProof={handlePublishProofLink}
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
