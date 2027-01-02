"use client";

import Link from "next/link";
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
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  ExternalLink,
  KeyRound,
  RotateCcw,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  Sliders,
  Trash2,
  UploadCloud,
} from "lucide-react";
import { isPayoutOrPrivateRevenueClaim } from "@/lib/rule-engine";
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
import {
  RefractPrismMark,
  buildVerifiedFieldsHeadline,
  extractPrimarySummaryDiff,
  humanizeFieldLabel,
  splitClaimForTamper,
} from "./RefractBrand";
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

const VERDICT_META: Record<
  Verdict,
  {
    seal: string;
    label: string;
    headline: string;
  }
> = {
  VERIFIED: {
    seal: "border-[#2EA06F]/55 bg-[#2EA06F]/10 text-[#6EE7B7]",
    label: "VERIFIED BY PRIMARY SOURCE",
    headline: "Claimed issuer, asset, pairs, scope, and effective date all match the official announcement.",
  },
  REFUTED: {
    seal: "border-[#E5484D]/55 bg-[#E5484D]/10 text-[#FCA5A5]",
    label: "REFUTED BY PRIMARY SOURCE",
    headline: "Direct contradiction found between screenshot claim and official primary notice.",
  },
  DISPUTED: {
    seal: "border-amber-500/50 bg-amber-500/10 text-amber-200",
    label: "DISPUTED",
    headline: "Official sources conflict or are inconclusive under strict deterministic matching.",
  },
  UNVERIFIED: {
    seal: "border-white/20 bg-white/[0.04] text-[#C5C7CE]",
    label: "UNVERIFIED (FAIL-CLOSED)",
    headline: "No matching allowlisted primary-source notice could be confirmed.",
  },
};

function subnetStatusBadge(status: SubnetStatus): string {
  switch (status) {
    case "LIVE_SUBNET":
      return "border-[#2EA06F]/45 bg-[#2EA06F]/10 text-[#6EE7B7]";
    case "SNAPSHOT_REPLAY":
      return "border-white/20 bg-white/[0.05] text-[#D7D9DF]";
    case "LOCAL_RULE":
      return "border-white/15 bg-[#090A0D] text-[#A1A5B0]";
    case "UNAVAILABLE":
      return "border-[#E5484D]/45 bg-[#E5484D]/10 text-[#FCA5A5]";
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

  const list = Array.from(tokens)
    .filter((t) => t.trim().length >= 2)
    .sort((a, b) => b.length - a.length);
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
            className="rounded bg-[#2EA06F]/20 px-0.5 font-mono text-[#6EE7B7]"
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
  const [turnstileResetNonce, setTurnstileResetNonce] = useState(0);
  const [isInputStaleForReceipt, setIsInputStaleForReceipt] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);
  const [publishedProofUrl, setPublishedProofUrl] = useState<string | null>(null);
  const [publishedTxUrl, setPublishedTxUrl] = useState<string | null>(null);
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
    const usedTurnstile =
      payload.mode === "LIVE" && !hasJudgeToken && !hasByokKey;
    setIsLoading(true);
    setErrorBanner(null);
    setPublishedProofUrl(null);
    setPublishedTxUrl(null);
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
        const rawErr =
          errObj.issues?.join("; ") ||
          errObj.error ||
          `Verification request failed (${res.status})`;
        const friendlyErr =
          rawErr === "IP_DAILY_RATE_LIMIT_EXCEEDED"
            ? "Daily public live-check limit reached for this IP. Try again tomorrow, use $0 Snapshot Replay, or enter a Judge / BYOK key in Advanced options."
            : rawErr === "TURNSTILE_VERIFICATION_FAILED"
              ? "Cloudflare Turnstile verification expired or failed. Wait for the green checkmark and click Verify again."
              : rawErr === "PUBLIC_DAILY_CAP_EXCEEDED"
                ? "Public live pool daily cap reached. Use $0 Snapshot Replay or enter a Judge / BYOK key in Advanced options."
                : rawErr === "MAX_IN_FLIGHT_EXCEEDED"
                  ? "Server busy with concurrent live checks. Please retry in a few seconds."
                  : rawErr;
        throw new Error(friendlyErr);
      }
      setIsInputStaleForReceipt(false);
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
      if (usedTurnstile) {
        setTurnstileToken(null);
        setTurnstileResetNonce((n) => n + 1);
      }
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
    setIsInputStaleForReceipt(false);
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
      setIsInputStaleForReceipt(true);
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
    if (!claimTextInput.trim() && !officialUrlHint.trim()) {
      setIsInputStaleForReceipt(false);
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const runLiveVerifyNow = async () => {
    if (!claimTextInput.trim() && !uploadedImageDataUrl) {
      setErrorBanner(
        "Upload a screenshot or paste an exchange/SEC announcement claim first."
      );
      return;
    }
    const isLocalHost =
      typeof window !== "undefined" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
    if (
      showTurnstile &&
      !turnstileToken &&
      !isLocalHost &&
      Boolean(process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim())
    ) {
      setErrorBanner(
        "Waiting for Cloudflare Turnstile check to complete. Please wait a second and click Verify again."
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
      const data = (await res.json()) as {
        url?: string;
        onchainAttestation?: { explorerUrl?: string } | null;
        error?: string;
      };
      if (!res.ok || !data.url) {
        setErrorBanner(data.error ?? "Failed to publish /proof link.");
        return null;
      }
      const fullUrl =
        typeof window !== "undefined" ? `${window.location.origin}${data.url}` : data.url;
      setPublishedProofUrl(data.url);
      setPublishedTxUrl(data.onchainAttestation?.explorerUrl ?? null);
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

  const verdictMeta = VERDICT_META[receipt.verdict];
  const claimTamper = useMemo(() => splitClaimForTamper(receipt), [receipt]);
  const primaryDiff = useMemo(
    () => extractPrimarySummaryDiff(receipt.fieldDiffs),
    [receipt.fieldDiffs]
  );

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
      step: "4. Rule + SN19 RPC",
      status: ruleEngineTrace?.status ?? "LOCAL_RULE",
      meta: receipt.finneyAnchor
        ? receipt.finneyAnchor.rpcProvider === "SN19_BLOCKMACHINE"
          ? `SN19 #${receipt.finneyAnchor.blockNumber}`
          : `Finney #${receipt.finneyAnchor.blockNumber}`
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

  const showTurnstile =
    (isLiveMode || Boolean(uploadedImageDataUrl) || claimTextInput.trim().length > 0) &&
    !hasJudgeToken &&
    !hasByokKey;

  const canQuickFlip =
    receipt.verdict === "VERIFIED" ||
    isClaimEdited ||
    (!isLiveMode && activeScenarioId === "binance_chr_all_spot_refuted");

  const quickFlipLabel =
    !isLiveMode && activeScenarioId === "binance_chr_all_spot_refuted" && !isClaimEdited
      ? "Restore Authentic CHR/BTC ($0)"
      : isClaimEdited
        ? "Restore Authentic Scope ($0)"
        : receipt.claim.action === "REGULATORY_ACTION"
          ? "Simulate F12 Date Tamper ($0)"
          : "Simulate F12 Scope Tamper ($0)";

  return (
    <div
      className="min-h-screen bg-[#090A0D] obsidian-grid text-[#F3F2EE]"
      onPaste={handlePasteScreenshot}
    >
      {/* Full-bleed architectural top bar */}
      <header className="sticky top-0 z-30 border-b border-white/[0.09] bg-[#090A0D]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 sm:px-8">
          <div className="flex h-14 items-center gap-6">
            <button
              type="button"
              onClick={() => handleSelectTab("VERIFY")}
              className="flex items-center gap-2.5 text-left"
            >
              <RefractPrismMark className="h-5 w-5" stroke="#F3F2EE" />
              <span className="text-sm font-semibold tracking-[0.16em] text-[#F3F2EE]">
                REFRACT
              </span>
            </button>

            <nav aria-label="Workspace Sections" className="hidden items-center gap-6 md:flex">
              {(
                [
                  { id: "VERIFY", label: "Verify Screenshot" },
                  { id: "SELF_PROVE", label: "Prove My Payout" },
                  { id: "BENCHMARK", label: "Benchmarks" },
                  { id: "BOTS", label: "Bots & API" },
                ] as const
              ).map(({ id, label }) => {
                const active = activeTab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleSelectTab(id)}
                    className={`flex h-14 items-center border-b-[1.5px] text-xs font-medium tracking-wide transition-colors ${
                      active
                        ? "border-[#F3F2EE] text-[#F3F2EE]"
                        : "border-transparent text-[#8E939E] hover:text-[#F3F2EE]"
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex h-14 items-center gap-2 sm:gap-3">
            <Link
              href="/proof/89167df33e7d"
              className="inline-flex shrink-0 items-center rounded border border-[#2EA06F]/40 bg-[#2EA06F]/10 px-2 py-1 font-mono text-xs text-[#6EE7B7] hover:bg-[#2EA06F]/20"
            >
              <span className="sm:hidden">4/4 Proof</span>
              <span className="hidden sm:inline">4 Live Subnets (+SN13)</span>
            </Link>
            <span className="hidden font-mono text-xs text-[#8E939E] xl:inline tabular-nums">
              A-G 0/86 Neg-Control False-Verified · G 8/8 Refuted · 10/10 Clean Real
            </span>
            <span className="inline-flex items-center gap-2 rounded border border-white/[0.12] bg-[#101216] px-2.5 py-1 font-mono text-xs text-[#D7D9DF] tabular-nums">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  activePool === "SNAPSHOT" ? "bg-[#2EA06F]" : "bg-[#F3F2EE]"
                }`}
              />
              {poolBadgeText}
            </span>
            {hasJudgeToken && (
              <span className="rounded border border-[#2EA06F]/45 bg-[#2EA06F]/10 px-2 py-1 font-mono text-xs text-[#6EE7B7]">
                Judge Active
              </span>
            )}
          </div>
        </div>

        {/* Mobile / tablet tab row */}
        <nav
          aria-label="Mobile Workspace Sections"
          className="grid grid-cols-4 border-t border-white/[0.06] px-2 md:hidden"
        >
          {(
            [
              { id: "VERIFY", label: "Verify" },
              { id: "SELF_PROVE", label: "Payout" },
              { id: "BENCHMARK", label: "Benchmarks" },
              { id: "BOTS", label: "Bots & API" },
            ] as const
          ).map(({ id, label }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => handleSelectTab(id)}
                className={`min-w-0 truncate border-b-[1.5px] px-1 py-2.5 text-center text-xs font-medium transition-colors ${
                  active
                    ? "border-[#F3F2EE] text-[#F3F2EE]"
                    : "border-transparent text-[#8E939E]"
                }`}
              >
                {label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-7 sm:px-8 sm:py-8">
        {activeTab === "SELF_PROVE" ? (
          <SelfProveTab />
        ) : activeTab === "BENCHMARK" ? (
          <BenchmarkLabTab />
        ) : activeTab === "BOTS" ? (
          <ModBotTab receipt={receipt} activeScenarioId={activeScenarioId} />
        ) : (
          <div className="space-y-8">
            {/* Asymmetric 42 / 58 Optical Bench */}
            <div className="grid gap-8 lg:grid-cols-12 lg:items-start lg:gap-0">
              {/* LEFT COLUMN: Input Aperture */}
              <div className="min-w-0 space-y-5 lg:col-span-5 lg:pr-9">
                <div>
                  <h1 className="max-w-[18ch] text-2xl font-semibold tracking-[-0.03em] leading-[1.12] text-[#F3F2EE] [text-wrap:balance] sm:text-[32px]">
                    Verify the screenshot against the source.
                  </h1>
                  <p className="mt-2.5 max-w-[44ch] text-sm leading-relaxed text-[#8E939E] [text-wrap:pretty]">
                    Drop an exchange listing, delisting, halt, or SEC/CFTC notice screenshot.
                    Refract splits claimed text against official sources and fails closed.
                  </p>
                </div>

                <form onSubmit={handleRunLiveVerify} className="space-y-3.5">
                  <label
                    htmlFor="screenshot-upload-input"
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDraggingImage(true);
                    }}
                    onDragLeave={() => setIsDraggingImage(false)}
                    onDrop={handleImageDrop}
                    className={`flex min-h-[104px] w-full cursor-pointer flex-col items-center justify-center gap-2 rounded-md border border-dashed px-4 py-4 text-center transition-colors ${
                      isDraggingImage
                        ? "border-[#F3F2EE] bg-white/[0.04]"
                        : "border-white/[0.15] bg-[#101216] hover:border-white/[0.32]"
                    }`}
                  >
                    <UploadCloud className="h-5 w-5 text-[#8E939E]" />
                    <div className="text-xs font-medium text-[#D7D9DF]">
                      {uploadedImageMeta
                        ? uploadedImageMeta
                        : "Drop PNG / JPG or press Ctrl+V"}
                    </div>
                    <span className="rounded border border-white/[0.14] bg-[#090A0D] px-2.5 py-0.5 font-mono text-xs text-[#C5C7CE]">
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
                    <div className="flex items-center justify-between gap-3 rounded border border-white/[0.09] bg-[#101216] px-3 py-2">
                      {!uploadPreviewError && (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={uploadedImageDataUrl}
                          alt="Uploaded verification screenshot preview"
                          onError={() => setUploadPreviewError(true)}
                          className="max-h-16 w-auto rounded border border-white/[0.1] object-contain"
                        />
                      )}
                      <button
                        type="button"
                        onClick={handleClearImage}
                        className="inline-flex shrink-0 items-center gap-1 rounded border border-[#E5484D]/40 bg-[#E5484D]/10 px-2.5 py-1 text-xs font-medium text-[#FCA5A5] hover:bg-[#E5484D]/20"
                      >
                        <Trash2 className="h-3 w-3" />
                        Clear
                      </button>
                    </div>
                  )}

                  <div className="flex flex-col gap-2 sm:flex-row">
                    <textarea
                      id="claim-text-input"
                      rows={2}
                      value={claimTextInput}
                      onChange={(e) => {
                        const next = e.target.value;
                        setClaimTextInput(next);
                        if (next.trim().length > 0) setIsInputStaleForReceipt(true);
                        else if (!uploadedImageDataUrl && !officialUrlHint.trim()) {
                          setIsInputStaleForReceipt(false);
                        }
                      }}
                      placeholder="Paste exchange or SEC claim text..."
                      className="box-border min-h-[46px] w-full flex-1 rounded-md border border-white/[0.14] bg-[#101216] px-3 py-2 text-base text-[#F3F2EE] placeholder:text-[#8E939E] sm:text-sm"
                    />
                    <button
                      type="submit"
                      disabled={isLoading}
                      className="shrink-0 rounded-md bg-[#F3F2EE] px-4 py-2.5 text-xs font-semibold text-[#090A0D] transition-colors hover:bg-white disabled:opacity-50"
                    >
                      {isLoading ? "Checking..." : "Verify Against Official Source"}
                    </button>
                  </div>

                  <div>
                    <button
                      type="button"
                      onClick={() => setAdvancedInputOpen((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 text-xs text-[#8E939E] hover:text-[#F3F2EE]"
                    >
                      <KeyRound className="h-3.5 w-3.5" />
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
                      <div className="mt-3 grid gap-2.5 border-t border-white/[0.08] pt-3 sm:grid-cols-2">
                        <div className="min-w-0 sm:col-span-2">
                          <input
                            id="official-url-hint"
                            type="url"
                            value={officialUrlHint}
                            onChange={(e) => {
                              const next = e.target.value;
                              setOfficialUrlHint(next);
                              if (next.trim().length > 0) setIsInputStaleForReceipt(true);
                              else if (!uploadedImageDataUrl && !claimTextInput.trim()) {
                                setIsInputStaleForReceipt(false);
                              }
                            }}
                            placeholder="Optional Allowlisted Official URL Hint (https://www.binance.com/...)"
                            className="box-border w-full rounded border border-white/[0.12] bg-[#101216] px-3 py-1.5 font-mono text-base text-[#F3F2EE] placeholder:text-[#8E939E] sm:text-sm"
                          />
                        </div>
                        <div className="min-w-0 sm:col-span-2">
                          <input
                            id="judge-token-input"
                            type="password"
                            value={judgeTokenInput}
                            onChange={(e) => setJudgeTokenInput(e.target.value)}
                            placeholder="Optional Judge Access Token (activates $8 Judge Pool)"
                            className="box-border w-full rounded border border-white/[0.12] bg-[#101216] px-3 py-1.5 font-mono text-base text-[#F3F2EE] placeholder:text-[#8E939E] sm:text-sm"
                          />
                        </div>
                        <input
                          type="password"
                          value={byokChutes}
                          onChange={(e) => setByokChutes(e.target.value)}
                          placeholder="BYOK CHUTES_API_KEY"
                          className="box-border w-full rounded border border-white/[0.12] bg-[#101216] px-3 py-1.5 font-mono text-base text-[#F3F2EE] placeholder:text-[#8E939E] sm:text-sm"
                        />
                        <input
                          type="password"
                          value={byokDesearch}
                          onChange={(e) => setByokDesearch(e.target.value)}
                          placeholder="BYOK DESEARCH_API_KEY"
                          className="box-border w-full rounded border border-white/[0.12] bg-[#101216] px-3 py-1.5 font-mono text-base text-[#F3F2EE] placeholder:text-[#8E939E] sm:text-sm"
                        />
                        <input
                          type="password"
                          value={byokMacrocosmos}
                          onChange={(e) => setByokMacrocosmos(e.target.value)}
                          placeholder="BYOK MACROCOSMOS_API_KEY"
                          className="box-border w-full rounded border border-white/[0.12] bg-[#101216] px-3 py-1.5 font-mono text-base text-[#F3F2EE] placeholder:text-[#8E939E] sm:col-span-2 sm:text-sm"
                        />
                      </div>
                    )}
                  </div>

                  <TurnstileWidget
                    visible={showTurnstile}
                    onToken={setTurnstileToken}
                    onExpire={() => setTurnstileToken(null)}
                    resetNonce={turnstileResetNonce}
                  />
                  {showTurnstile && (
                    <p className="max-w-[46ch] text-xs text-[#8E939E] [text-wrap:pretty]">
                      Public Live mode uses Cloudflare Turnstile. For judge live calls, pass{" "}
                      <code className="font-mono text-[#D7D9DF]">JUDGE_ACCESS_TOKEN</code> in
                      Advanced options.
                    </p>
                  )}
                </form>

                {/* Quiet Offline Presets */}
                <div className="border-t border-white/[0.08] pt-4">
                  <div className="mb-2.5 flex items-center justify-between text-xs text-[#8E939E]">
                    <span>Replay Presets ($0 offline)</span>
                    <button
                      type="button"
                      onClick={() => handleSelectTab("SELF_PROVE")}
                      className="text-xs font-medium text-[#D7D9DF] underline-offset-4 hover:text-white hover:underline"
                    >
                      Or prove X / Stripe payout -&gt;
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {SNAPSHOT_SCENARIO_META.map((item) => {
                      const selected = !isLiveMode && activeScenarioId === item.id;
                      const dotColor =
                        item.expectedVerdict === "VERIFIED"
                          ? "bg-[#2EA06F]"
                          : item.expectedVerdict === "REFUTED"
                            ? "bg-[#E5484D]"
                            : "bg-[#8E939E]";
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => void handleSelectScenario(item.id)}
                          title={item.summary}
                          className={`inline-flex items-center gap-2 rounded border px-2.5 py-1.5 text-xs transition-colors ${
                            selected && isClaimEdited
                              ? "border-dashed border-[#E5484D]/45 bg-[#101216] text-[#A1A5B0]"
                              : selected
                                ? "border-[#F3F2EE]/55 bg-[#15181F] font-semibold text-[#F3F2EE]"
                                : "border-white/[0.09] bg-[#101216] text-[#A1A5B0] hover:border-white/[0.22] hover:text-[#F3F2EE]"
                          }`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />
                          <span>{item.shortTitle}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* RIGHT COLUMN: Refracted Proof Certificate */}
              <div className="min-w-0 space-y-4 lg:col-span-7 lg:border-l lg:border-white/[0.09] lg:pl-9">
                {errorBanner && (
                  <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#E5484D]/45 bg-[#E5484D]/10 px-4 py-3 text-xs text-[#FCA5A5]"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <AlertTriangle className="h-4 w-4 shrink-0" />
                      <span className="break-words">{errorBanner}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {isLiveMode && (Boolean(claimTextInput.trim()) || Boolean(uploadedImageDataUrl)) && (
                        <button
                          type="button"
                          disabled={isLoading}
                          onClick={() => void runLiveVerifyNow()}
                          className="rounded border border-white/[0.2] bg-[#090A0D] px-3 py-1 font-semibold text-[#F3F2EE] hover:bg-white/[0.06] disabled:opacity-50"
                        >
                          Retry Live Check
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleSelectScenario(activeScenarioId)}
                        className="rounded border border-[#E5484D]/45 bg-[#090A0D] px-3 py-1 font-semibold text-[#FCA5A5] hover:bg-[#E5484D]/15"
                      >
                        Open Offline Snapshot ($0)
                      </button>
                    </div>
                  </div>
                )}

                {isInputStaleForReceipt && (
                  <div className="flex items-center gap-2 rounded-md border border-amber-500/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      New input staged · click Verify Against Official Source (previous result
                      shown below).
                    </span>
                  </div>
                )}

                <section
                  className={`overflow-hidden rounded-md border border-white/[0.11] bg-[#101216] transition-opacity ${
                    isInputStaleForReceipt && errorBanner ? "opacity-60" : ""
                  }`}
                >
                  <div className="prism-seam" />

                  {/* Upper Chamber: Incoming Screenshot Claim */}
                  <div className="px-5 pb-4 pt-5 sm:px-6">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-0.5 font-mono text-xs font-semibold ${verdictMeta.seal}`}
                        >
                          {receipt.verdict === "VERIFIED" ? (
                            <ShieldCheck className="h-3.5 w-3.5" />
                          ) : receipt.verdict === "REFUTED" ? (
                            <ShieldAlert className="h-3.5 w-3.5" />
                          ) : (
                            <ShieldQuestion className="h-3.5 w-3.5" />
                          )}
                          {receipt.verdict}
                        </span>
                        <span className="font-mono text-xs tracking-wide text-[#8E939E]">
                          {verdictMeta.label}
                        </span>
                        {isClaimEdited && (
                          <span className="rounded border border-[#E5484D]/45 bg-[#E5484D]/12 px-2 py-0.5 font-mono text-xs font-medium text-[#FCA5A5]">
                            F12 Override Active
                          </span>
                        )}
                      </div>

                      {receipt.finneyAnchor && (
                        <span className="rounded border border-white/[0.12] bg-[#090A0D] px-2.5 py-0.5 font-mono text-xs text-[#C5C7CE] tabular-nums">
                          {receipt.finneyAnchor.rpcProvider === "SN19_BLOCKMACHINE"
                            ? `SN19 Finney #${receipt.finneyAnchor.blockNumber}`
                            : `Finney #${receipt.finneyAnchor.blockNumber}`}
                        </span>
                      )}
                    </div>

                    <p className="mt-3.5 max-w-[44ch] text-lg font-medium leading-snug tracking-[-0.015em] text-[#F3F2EE] [text-wrap:pretty] sm:text-[21px]">
                      {receipt.verdict === "VERIFIED" ? (
                        buildVerifiedFieldsHeadline(receipt)
                      ) : (
                        <>
                          &ldquo;{claimTamper.before}
                          {claimTamper.tampered && (
                            <span className="f12-hatch">{claimTamper.tampered}</span>
                          )}
                          {claimTamper.after}&rdquo;
                        </>
                      )}
                    </p>

                    <p className="mt-2 max-w-[54ch] text-xs leading-relaxed text-[#A1A5B0] [text-wrap:pretty]">
                      {receipt.verdictReason}
                    </p>

                    {receipt.verdict === "VERIFIED" && (
                      <div className="mt-2.5 space-y-2">
                        {receipt.unverifiedExtraText && receipt.unverifiedExtraText.length > 0 && (
                          <div className="rounded border border-amber-500/35 bg-amber-500/10 px-3 py-2">
                            <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                              Unverified extra text (not in official source)
                            </div>
                            <p className="mt-1 max-w-[56ch] text-xs leading-relaxed text-amber-100 break-words">
                              {receipt.unverifiedExtraText.join(" ")}
                            </p>
                          </div>
                        )}
                        <div className="rounded border border-white/[0.08] bg-[#090A0D]/70 px-3 py-2">
                          <div className="font-mono text-[10px] uppercase tracking-wider text-[#8E939E]">
                            {receipt.verdictReason.includes("Dual-Subnet") ||
                            receipt.claim.action === "UNKNOWN"
                              ? "Submitted claim (verified via Dual-Subnet primary-source quote grounding)"
                              : "Submitted quote (only the structured fields below are verified)"}
                          </div>
                          <p className="mt-1 max-w-[56ch] text-xs leading-relaxed text-[#A1A5B0] break-words">
                            &ldquo;{receipt.claim.quote}&rdquo;
                          </p>
                        </div>
                      </div>
                    )}

                    {receipt.verdict === "UNVERIFIED" &&
                      isPayoutOrPrivateRevenueClaim(receipt.claim) && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#2EA06F]/35 bg-[#2EA06F]/10 px-3.5 py-2.5 text-xs text-[#D7D9DF]">
                          <p className="max-w-[46ch] leading-relaxed text-[#C5E8D5]">
                            Private payout dashboards cannot be verified from a screenshot because
                            browser DevTools edits leave no trace. Use the DKIM-signed email flow
                            instead.
                          </p>
                          <button
                            type="button"
                            onClick={() => handleSelectTab("SELF_PROVE")}
                            className="shrink-0 rounded border border-[#2EA06F]/55 bg-[#090A0D] px-3 py-1.5 font-semibold text-[#6EE7B7] hover:bg-[#2EA06F]/20"
                          >
                            Prove My Payout via DKIM Email -&gt;
                          </button>
                        </div>
                      )}

                    <p className="mt-2 font-mono text-xs text-[#8E939E] tabular-nums">
                      {isSpreadLoading
                        ? "SN13 X Spread: querying Bittensor Data Universe..."
                        : disabledSubnets.includes(13)
                          ? "SN13 X Spread: OFF (ablation toggle)"
                          : typeof receipt.spread.relevantSampleSizeN === "number"
                            ? (receipt.spread.rawSampleSizeN ?? 0) > 0 &&
                              receipt.spread.relevantSampleSizeN === 0
                              ? `SN13 X Spread: ${receipt.spread.rawSampleSizeN} raw matches, 0 confirmed relevant (earliest hidden; context only)`
                              : receipt.spread.relevantSampleSizeN > 0
                                ? `SN13 X Spread: ${receipt.spread.relevantSampleSizeN}/${receipt.spread.rawSampleSizeN ?? receipt.spread.relevantSampleSizeN} relevant · earliest ${receipt.spread.firstSeenUtc?.slice(0, 16) ?? "recorded"}Z (context only, never alters verdict)`
                                : "SN13 X Spread: async live telemetry (0 calls in offline snapshot)"
                            : receipt.spread.sampleSizeN > 0
                              ? `SN13 X Spread: ${receipt.spread.sampleSizeN} legacy unfiltered posts (not relevance-checked; earliest hidden; context only)`
                              : "SN13 X Spread: async live telemetry (0 calls in offline snapshot)"}
                    </p>

                    {/* Decision-Flip & Subnet Instrument Strip (high inside 1440x900 fold) */}
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-3.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {canQuickFlip && (
                          <button
                            type="button"
                            disabled={isLoading}
                            onClick={() => void handleQuickDecisionFlip()}
                            className={`rounded border px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                              receipt.verdict === "VERIFIED"
                                ? "border-[#E5484D]/55 bg-[#E5484D]/12 text-[#FCA5A5] hover:bg-[#E5484D]/22"
                                : "border-[#2EA06F]/55 bg-[#2EA06F]/12 text-[#6EE7B7] hover:bg-[#2EA06F]/22"
                            }`}
                          >
                            {quickFlipLabel}
                          </button>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5">
                          {[
                            { netUid: 64, label: "SN64 OCR" },
                            { netUid: 22, label: "SN22 Search" },
                            { netUid: 13, label: "SN13 Spread" },
                          ].map((s) => {
                            const enabled = !disabledSubnets.includes(s.netUid);
                            return (
                              <button
                                key={s.netUid}
                                type="button"
                                disabled={isLoading}
                                aria-pressed={enabled}
                                onClick={() => void handleToggleAblation(s.netUid)}
                                className={`rounded border px-2 py-1 font-mono text-xs transition-colors disabled:opacity-50 ${
                                  enabled
                                    ? "border-white/[0.12] bg-[#090A0D] text-[#D7D9DF] hover:border-white/[0.25]"
                                    : "border-[#E5484D]/45 bg-[#E5484D]/10 text-[#FCA5A5]"
                                }`}
                              >
                                {s.label}: {enabled ? "ON" : "OFF"}
                              </button>
                            );
                          })}
                          {disabledSubnets.length > 0 && (
                            <button
                              type="button"
                              disabled={isLoading}
                              onClick={() => void handleResetOcrEdits()}
                              className="inline-flex items-center gap-1 px-1.5 text-xs font-medium text-[#6EE7B7] hover:underline"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Reset Subnets
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isPublishingProof || isInputStaleForReceipt}
                          title={
                            isInputStaleForReceipt
                              ? "Verify current input before publishing a /proof link"
                              : undefined
                          }
                          onClick={() => void handlePublishProofLink()}
                          className="inline-flex items-center gap-1.5 rounded border border-white/[0.14] bg-[#090A0D] px-2.5 py-1.5 text-xs font-medium text-[#D7D9DF] hover:border-white/[0.28] disabled:opacity-50"
                        >
                          {copiedProofUrl ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-[#2EA06F]" />
                              Copied /proof Link
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              {isPublishingProof ? "Publishing..." : "Publish /proof Link"}
                            </>
                          )}
                        </button>
                        {publishedProofUrl && (
                          <a
                            href={publishedProofUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-[#2EA06F]/45 bg-[#2EA06F]/10 px-2.5 py-1.5 font-mono text-xs text-[#6EE7B7] hover:bg-[#2EA06F]/20"
                          >
                            Open {publishedProofUrl}
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        {publishedTxUrl && (
                          <a
                            href={publishedTxUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded border border-[#2EA06F]/45 bg-[#090A0D] px-2.5 py-1.5 font-mono text-xs text-[#6EE7B7] hover:bg-[#2EA06F]/15"
                          >
                            Taostats TX
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                        <button
                          type="button"
                          onClick={() => setProofCardOpen(true)}
                          className="inline-flex items-center gap-1.5 rounded bg-[#F3F2EE] px-3 py-1.5 text-xs font-semibold text-[#090A0D] hover:bg-white"
                        >
                          <Share2 className="h-3.5 w-3.5" />
                          Proof Card
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Center Optical Refractive Split */}
                  <div className="relative flex items-center">
                    <div className="prism-seam" />
                    <span className="mx-3 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/[0.15] bg-[#090A0D]">
                      <RefractPrismMark className="h-3.5 w-3.5" stroke="#F3F2EE" />
                    </span>
                    <div className="prism-seam" />
                  </div>

                  {/* Lower Chamber: Primary Source Ground Truth */}
                  <div className="px-5 pb-5 pt-4 sm:px-6">
                    {receipt.crossAudit && receipt.crossAudit.status === "LIVE_SUBNET" && (
                      <div
                        className={`mb-3 rounded border px-3 py-2 font-mono text-xs ${
                          receipt.crossAudit.agreement === "CONFLICT"
                            ? "border-[#E5484D]/50 bg-[#E5484D]/10 text-[#FCA5A5]"
                            : receipt.crossAudit.agreement === "CAVEAT"
                              ? "border-amber-500/45 bg-amber-500/10 text-amber-200"
                              : "border-sky-500/35 bg-sky-500/[0.06] text-sky-300"
                        }`}
                      >
                        SN28 Blind Cross-Model Audit ({receipt.crossAudit.agreement}):{" "}
                        {receipt.crossAudit.summary}
                      </div>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs font-semibold tracking-wider text-[#8E939E]">
                        {receipt.sourceProof
                          ? `PRIMARY SOURCE · ${receipt.sourceProof.domain.toUpperCase()}`
                          : "PRIMARY SOURCE · NONE MATCHED"}
                      </span>
                      {receipt.sourceProof && (
                        <a
                          href={receipt.sourceProof.officialUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-mono text-xs font-medium text-[#6EE7B7] hover:underline"
                        >
                          Open Official Source ({receipt.sourceProof.domain})
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>

                    {receipt.sourceProof ? (
                      <div className="mt-2.5 border-y border-white/[0.08] py-3">
                        <p className="max-w-[54ch] text-sm leading-relaxed text-[#F3F2EE] [text-wrap:pretty]">
                          &ldquo;{renderHighlightedClause(receipt.sourceProof.decisiveClause, receipt)}&rdquo;
                        </p>
                        <div className="mt-3 grid gap-3 border-t border-white/[0.08] pt-2.5 text-xs sm:grid-cols-2">
                          <div>
                            <span className="text-[#8E939E]">Screenshot says: </span>
                            <span
                              className={
                                receipt.verdict === "REFUTED"
                                  ? "font-medium text-[#FCA5A5]"
                                  : "font-medium text-[#F3F2EE]"
                              }
                            >
                              {primaryDiff.claimedSummary}
                            </span>
                          </div>
                          <div>
                            <span className="text-[#8E939E]">Official source says: </span>
                            <span className="font-medium text-[#6EE7B7]">
                              {primaryDiff.officialSummary}
                            </span>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <p className="mt-2.5 max-w-[54ch] border-y border-white/[0.08] py-3 text-xs leading-relaxed text-[#A1A5B0] [text-wrap:pretty]">
                        Fail-closed: No matching official announcement was found on Binance, OKX,
                        Bybit, Upbit, SEC, or CFTC. Refract never approves claims without a verified
                        primary link.
                      </p>
                    )}

                    {/* Compact Provenance Footer */}
                    <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-[#8E939E] tabular-nums">
                      <div className="flex flex-wrap items-center gap-3 font-mono">
                        <button
                          type="button"
                          onClick={handleCopyHash}
                          className="inline-flex items-center gap-1 hover:text-[#F3F2EE]"
                        >
                          <span>SHA-256: {receipt.receiptHash.slice(0, 12)}...</span>
                          {copiedHash ? (
                            <Check className="h-3 w-3 text-[#2EA06F]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                        <span>
                          {activePool} · {cacheHit ? "REDIS_HIT" : `$${actualCostUsd.toFixed(6)}`}
                        </span>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setTraceDrawerOpen(true)}
                          className="inline-flex items-center gap-1 rounded border border-white/[0.11] bg-[#090A0D] px-2.5 py-1 text-xs text-[#D7D9DF] hover:border-white/[0.25]"
                        >
                          <Activity className="h-3 w-3" />
                          Subnet Trace
                        </button>
                        <button
                          type="button"
                          onClick={() => setApiModalOpen(true)}
                          className="inline-flex items-center gap-1 rounded border border-white/[0.11] bg-[#090A0D] px-2.5 py-1 text-xs text-[#D7D9DF] hover:border-white/[0.25]"
                        >
                          <Code2 className="h-3 w-3" />
                          JSON / curl
                        </button>
                      </div>
                    </div>
                  </div>
                </section>
              </div>
            </div>

            {/* Expandable Forensic Inspector (Field Diff Table · Subnet Ablation · 6-Field OCR Editor · SN13) */}
            <section className="rounded-md border border-white/[0.09] bg-[#101216]">
              <button
                type="button"
                onClick={() => setInspectorOpen((prev) => !prev)}
                className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-white/[0.02]"
              >
                <div className="flex flex-wrap items-center gap-2.5">
                  <Sliders className="h-4 w-4 text-[#8E939E]" />
                  <span className="text-xs font-semibold tracking-wide text-[#F3F2EE]">
                    {inspectorOpen
                      ? "Hide Advanced Bittensor Inspector"
                      : "Open Advanced Bittensor Inspector (Field Diff · 6-Field OCR Editor · SN13 Spread)"}
                  </span>
                </div>
                {inspectorOpen ? (
                  <ChevronUp className="h-4 w-4 shrink-0 text-[#8E939E]" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0 text-[#8E939E]" />
                )}
              </button>

              {inspectorOpen && (
                <div className="space-y-6 border-t border-white/[0.08] p-5 sm:p-6">
                  {/* Deterministic Field Diff Table */}
                  <div>
                    <h2 className="text-sm font-semibold text-[#F3F2EE]">
                      Deterministic Field-by-Field Diff
                    </h2>
                    <div className="mt-2.5 overflow-x-auto border-y border-white/[0.08]">
                      <table className="w-full min-w-[460px] border-collapse text-left text-xs">
                        <thead className="border-b border-white/[0.08] bg-[#090A0D] text-[#8E939E]">
                          <tr>
                            <th className="px-3 py-2 font-medium">Field</th>
                            <th className="px-3 py-2 font-medium">Screenshot Says</th>
                            <th className="px-3 py-2 font-medium">Official Source Says</th>
                            <th className="px-3 py-2 font-medium">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/[0.06]">
                          {receipt.fieldDiffs.map((diff, idx) => (
                            <tr
                              key={`${diff.field}-${idx}`}
                              className={
                                diff.status === "MISMATCH"
                                  ? "bg-[#E5484D]/[0.08]"
                                  : "bg-[#101216]"
                              }
                            >
                              <td className="px-3 py-2 text-[#D7D9DF]">
                                {humanizeFieldLabel(diff.field)}{" "}
                                <span className="font-mono text-[#8E939E]">({diff.field})</span>
                              </td>
                              <td className="px-3 py-2 font-mono text-[#F3F2EE]">
                                {diff.claimedValue ?? <span className="text-[#8E939E]">null</span>}
                              </td>
                              <td className="px-3 py-2 font-mono text-[#F3F2EE]">
                                {diff.officialValue ?? <span className="text-[#8E939E]">null</span>}
                              </td>
                              <td className="px-3 py-2 font-mono font-semibold">
                                <span
                                  className={
                                    diff.status === "MATCH"
                                      ? "text-[#6EE7B7]"
                                      : diff.status === "MISMATCH"
                                        ? "text-[#FCA5A5]"
                                        : "text-amber-200"
                                  }
                                >
                                  {diff.status}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* 5-step telemetry strip */}
                  <div className="grid grid-cols-2 gap-3 border-b border-white/[0.08] pb-4 sm:grid-cols-5">
                    {pipelineSteps.map((s) => (
                      <div key={s.step} className="min-w-0">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-xs font-medium text-[#D7D9DF]">{s.step}</span>
                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono text-xs ${subnetStatusBadge(s.status)}`}
                          >
                            {statusBadgeLabel(s.status)}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate font-mono text-xs text-[#8E939E] tabular-nums">
                          {s.meta}
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="grid gap-6 lg:grid-cols-12">
                    <div className="lg:col-span-6">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-[#F3F2EE]">
                          Toggle Subnet Ablation (Judge Proof)
                        </h3>
                        {disabledSubnets.length > 0 && (
                          <button
                            type="button"
                            onClick={() => void handleResetOcrEdits()}
                            className="inline-flex items-center gap-1 text-xs font-medium text-[#6EE7B7] hover:underline"
                          >
                            <RotateCcw className="h-3 w-3" />
                            Enable All
                          </button>
                        )}
                      </div>
                      <p className="mt-1 max-w-[48ch] text-xs text-[#8E939E]">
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
                                  <span className="text-xs font-semibold text-[#F3F2EE]">
                                    {subnet.title}
                                  </span>
                                  {subnet.trace && (
                                    <span
                                      className={`rounded border px-1.5 py-0.5 font-mono text-xs ${subnetStatusBadge(subnet.trace.status)}`}
                                    >
                                      {statusBadgeLabel(subnet.trace.status)}
                                    </span>
                                  )}
                                </div>
                                <p className="mt-0.5 text-xs text-[#8E939E]">{subnet.impact}</p>
                              </div>
                              <input
                                type="checkbox"
                                checked={enabled}
                                onChange={() => void handleToggleAblation(subnet.netUid)}
                                disabled={isLoading}
                                className="mt-1 h-4 w-4 shrink-0 accent-[#F3F2EE]"
                              />
                            </label>
                          );
                        })}
                      </div>
                    </div>

                    <div className="border-t border-white/[0.08] pt-5 lg:col-span-6 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold text-[#F3F2EE]">
                          Zero-Call OCR Field Editor
                        </h3>
                        <span className="font-mono text-xs text-[#8E939E]">$0.00 / eval</span>
                      </div>
                      <p className="mt-1 max-w-[48ch] text-xs text-[#8E939E]">
                        Mutate extracted claim fields locally to test deterministic fail-closed logic live.
                      </p>

                      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div>
                          <label className="mb-1 block text-xs text-[#A1A5B0]">Exchange</label>
                          <input
                            type="text"
                            value={claimDraft.exchange}
                            onChange={(e) =>
                              setClaimDraft({ ...claimDraft, exchange: e.target.value })
                            }
                            className="w-full rounded border border-white/[0.12] bg-[#090A0D] px-3 py-1.5 font-mono text-base text-[#F3F2EE] sm:text-sm"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs text-[#A1A5B0]">Asset</label>
                          <input
                            type="text"
                            value={claimDraft.asset}
                            onChange={(e) =>
                              setClaimDraft({ ...claimDraft, asset: e.target.value })
                            }
                            className="w-full rounded border border-white/[0.12] bg-[#090A0D] px-3 py-1.5 font-mono text-base text-[#F3F2EE] sm:text-sm"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs text-[#A1A5B0]">Action</label>
                          <select
                            value={claimDraft.action}
                            onChange={(e) =>
                              setClaimDraft({
                                ...claimDraft,
                                action: e.target.value as ClaimFields["action"],
                              })
                            }
                            className="w-full rounded border border-white/[0.12] bg-[#090A0D] px-3 py-1.5 font-mono text-base text-[#F3F2EE] sm:text-sm"
                          >
                            {CLAIM_ACTION_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-xs text-[#A1A5B0]">Scope</label>
                          <select
                            value={claimDraft.scope}
                            onChange={(e) =>
                              setClaimDraft({
                                ...claimDraft,
                                scope: e.target.value as ClaimFields["scope"],
                              })
                            }
                            className="w-full rounded border border-white/[0.12] bg-[#090A0D] px-3 py-1.5 font-mono text-base text-[#F3F2EE] sm:text-sm"
                          >
                            {CLAIM_SCOPE_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-xs text-[#A1A5B0]">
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
                            className="w-full rounded border border-white/[0.12] bg-[#090A0D] px-3 py-1.5 font-mono text-base text-[#F3F2EE] placeholder:text-[#8E939E] sm:text-sm"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-xs text-[#A1A5B0]">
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
                            className="w-full rounded border border-white/[0.12] bg-[#090A0D] px-3 py-1.5 font-mono text-base text-[#F3F2EE] placeholder:text-[#8E939E] sm:text-sm"
                          />
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handleApplyOcrOverride()}
                          disabled={isLoading}
                          className="rounded bg-[#F3F2EE] px-3.5 py-2 text-xs font-semibold text-[#090A0D] hover:bg-white disabled:opacity-50"
                        >
                          Re-evaluate Rule Engine ($0)
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleResetOcrEdits()}
                          disabled={isLoading}
                          className="rounded border border-white/[0.12] px-3 py-2 text-xs font-medium text-[#D7D9DF] hover:bg-white/[0.04] disabled:opacity-50"
                        >
                          Reset Edits
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* SN13 Social Spread Context */}
                  <div className="border-t border-white/[0.08] pt-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-semibold text-[#F3F2EE]">
                          Social Spread Context (SN13 Data Universe)
                        </h3>
                        <p className="text-xs text-[#8E939E]">
                          Social context only: never alters primary-source verdict.
                        </p>
                      </div>
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-xs ${subnetStatusBadge(
                          isSpreadLoading ? "LIVE_SUBNET" : receipt.spread.status
                        )}`}
                      >
                        {isSpreadLoading
                          ? "ASYNC HYDRATING..."
                          : statusBadgeLabel(receipt.spread.status)}
                      </span>
                    </div>

                    <div className="mt-2.5 flex flex-wrap gap-6 border-y border-white/[0.08] py-2 font-mono text-xs text-[#D7D9DF] tabular-nums">
                      <div>
                        Sample Size:{" "}
                        <span className="font-semibold text-[#F3F2EE]">
                          n = {receipt.spread.sampleSizeN}
                        </span>
                      </div>
                      <div>
                        First Seen UTC:{" "}
                        <span className="text-[#F3F2EE]">
                          {receipt.spread.firstSeenUtc ?? "None observed"}
                        </span>
                      </div>
                    </div>

                    {receipt.spread.earliestPosts.length > 0 ? (
                      <ul className="mt-2.5 divide-y divide-white/[0.08]">
                        {receipt.spread.earliestPosts.map((post, idx) => (
                          <li key={`${post.url}-${idx}`} className="py-2 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-mono font-semibold text-[#D7D9DF]">
                                {post.platform} · @{post.author}
                              </span>
                              <span className="font-mono text-[#8E939E]">{post.timestampUtc}</span>
                            </div>
                            <p className="mt-1 max-w-[56ch] text-[#A1A5B0]">{post.snippet}</p>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mt-2.5 max-w-[56ch] text-xs text-[#8E939E]">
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
