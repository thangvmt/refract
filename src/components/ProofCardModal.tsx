"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Download, Share2, X } from "lucide-react";
import type { ProofReceipt, Verdict } from "@/lib/schemas";
import {
  buildVerifiedFieldsHeadline,
  drawPrismMarkOnCanvas,
  drawQrOnCanvas,
  extractPrimarySummaryDiff,
  formatSummaryForCard,
  splitClaimForTamper,
} from "./RefractBrand";
import type { SnapshotScenarioId } from "./types";
import { SNAPSHOT_SCENARIO_META } from "./types";

interface ProofCardModalProps {
  open: boolean;
  onClose: () => void;
  receipt: ProofReceipt;
  activeScenarioId: SnapshotScenarioId;
  shareProofUrl?: string | null;
  onPublishProof?: () => Promise<string | null>;
}

type CardSkin = "obsidian" | "paper";

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.length > 0) {
    const last = lines[maxLines - 1];
    if (ctx.measureText(last).width > maxWidth - 20) {
      lines[maxLines - 1] = `${last.slice(0, Math.max(0, last.length - 4))}...`;
    }
  }
  return lines;
}

function drawReceiptCard(
  ctx: CanvasRenderingContext2D,
  receipt: ProofReceipt,
  skin: CardSkin,
  qrTargetUrl: string,
  isPublished: boolean
) {
  const isPaper = skin === "paper";
  const bg = isPaper ? "#F5F4F0" : "#090A0D";
  const cardBg = isPaper ? "#F9F8F5" : "#101216";
  const border = isPaper ? "#CFCBC2" : "#242833";
  const ink = isPaper ? "#121417" : "#F3F2EE";
  const muted = isPaper ? "#575C66" : "#8E939E";
  const jade = isPaper ? "#0E7A4B" : "#2EA06F";
  const jadeText = isPaper ? "#0B5E3A" : "#6EE7B7";
  const crimson = isPaper ? "#C8341E" : "#E5484D";
  const crimsonText = isPaper ? "#A82714" : "#FCA5A5";

  const verdictPalette: Record<Verdict, { stroke: string; text: string; fill: string }> = {
    VERIFIED: {
      stroke: jade,
      text: jadeText,
      fill: isPaper ? "rgba(14,122,75,0.08)" : "rgba(46,160,111,0.12)",
    },
    REFUTED: {
      stroke: crimson,
      text: crimsonText,
      fill: isPaper ? "rgba(200,52,30,0.08)" : "rgba(229,72,77,0.12)",
    },
    DISPUTED: {
      stroke: "#D97706",
      text: isPaper ? "#92400E" : "#FCD34D",
      fill: "rgba(217,119,6,0.10)",
    },
    UNVERIFIED: {
      stroke: isPaper ? "#94A3B8" : "#3E4452",
      text: muted,
      fill: isPaper ? "rgba(0,0,0,0.04)" : "rgba(255,255,255,0.04)",
    },
  };
  const vp = verdictPalette[receipt.verdict];

  // Studio canvas + framed card
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1200, 675);

  ctx.fillStyle = cardBg;
  ctx.fillRect(28, 28, 1144, 619);
  ctx.strokeStyle = border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(28, 28, 1144, 619);

  // Top 1px Optical Prism Seam
  if (!isPaper) {
    const grad = ctx.createLinearGradient(28, 28, 1172, 28);
    grad.addColorStop(0, "rgba(255,255,255,0.06)");
    grad.addColorStop(0.42, "rgba(196,220,255,0.62)");
    grad.addColorStop(0.5, "rgba(243,242,238,0.95)");
    grad.addColorStop(0.58, "rgba(240,210,168,0.58)");
    grad.addColorStop(1, "rgba(255,255,255,0.06)");
    ctx.fillStyle = grad;
    ctx.fillRect(28, 28, 1144, 2);
  }

  // Top bar
  drawPrismMarkOnCanvas(ctx, 64, 54, 28, ink);
  ctx.fillStyle = ink;
  ctx.font = '600 20px "Schibsted Grotesk", ui-sans-serif, system-ui, sans-serif';
  ctx.fillText("REFRACT", 104, 75);

  // Mode / Finney pill top-right
  const badgeText = receipt.finneyAnchor
    ? `FINNEY #${receipt.finneyAnchor.blockNumber}`
    : receipt.mode === "LIVE"
      ? "LIVE BITTENSOR"
      : "SNAPSHOT REPLAY";
  ctx.font = '500 13px "JetBrains Mono", ui-monospace, monospace';
  const badgeW = ctx.measureText(badgeText).width + 28;
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.strokeRect(1136 - badgeW, 52, badgeW, 30);
  ctx.fillStyle = muted;
  ctx.fillText(badgeText, 1150 - badgeW, 72);

  // Verdict stamp seal
  const sealLabel =
    receipt.verdict === "REFUTED"
      ? "F12 TAMPER · REFUTED"
      : receipt.verdict === "VERIFIED"
        ? "VERIFIED BY PRIMARY SOURCE"
        : "UNVERIFIED (FAIL-CLOSED)";
  ctx.font = '600 14px "JetBrains Mono", ui-monospace, monospace';
  const sealW = ctx.measureText(sealLabel).width + 32;
  ctx.fillStyle = vp.fill;
  ctx.fillRect(64, 114, sealW, 34);
  ctx.strokeStyle = vp.stroke;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(64, 114, sealW, 34);
  ctx.fillStyle = vp.text;
  ctx.fillText(sealLabel, 80, 136);

  ctx.fillStyle = muted;
  ctx.font = '500 13px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillText(
    receipt.verdict === "VERIFIED"
      ? "VERIFIED 6-FIELD SUMMARY"
      : "INCOMING SCREENSHOT CLAIM",
    64,
    178
  );

  // Hero claim sentence with F12 hatch if tampered, or 6-field summary if VERIFIED
  const tamper = splitClaimForTamper(receipt);
  ctx.font = '600 30px "Schibsted Grotesk", ui-sans-serif, system-ui, sans-serif';
  if (receipt.verdict === "VERIFIED") {
    ctx.fillStyle = ink;
    const verifiedLines = wrapCanvasText(ctx, buildVerifiedFieldsHeadline(receipt), 1070, 2);
    verifiedLines.forEach((line, idx) => {
      ctx.fillText(line, 64, 214 + idx * 36);
    });
    const hasExtra = Boolean(receipt.unverifiedExtraText && receipt.unverifiedExtraText.length > 0);
    ctx.fillStyle = hasExtra ? (isPaper ? "#92400E" : "#FCD34D") : muted;
    ctx.font = '400 13px "JetBrains Mono", ui-monospace, monospace';
    const noteText = hasExtra
      ? `UNVERIFIED EXTRA TEXT: ${receipt.unverifiedExtraText!.join(" ")}`
      : `Submitted quote (extra details unverified): "${receipt.claim.quote}"`;
    const quoteLine = wrapCanvasText(ctx, noteText, 1070, 1)[0];
    if (quoteLine) ctx.fillText(quoteLine, 64, 276);
  } else if (tamper.tampered && ctx.measureText(receipt.claim.quote).width < 1040) {
    let cursorX = 64;
    const baseY = 222;
    ctx.fillStyle = ink;
    const beforeTxt = `"${tamper.before}`;
    ctx.fillText(beforeTxt, cursorX, baseY);
    cursorX += ctx.measureText(beforeTxt).width;

    const tamW = ctx.measureText(tamper.tampered).width + 12;
    ctx.save();
    ctx.fillStyle = isPaper ? "rgba(200,52,30,0.12)" : "rgba(229,72,77,0.20)";
    ctx.fillRect(cursorX - 2, baseY - 28, tamW, 36);
    ctx.strokeStyle = isPaper ? "rgba(200,52,30,0.35)" : "rgba(229,72,77,0.35)";
    ctx.beginPath();
    for (let hx = cursorX - 2; hx < cursorX + tamW - 2; hx += 9) {
      ctx.moveTo(hx, baseY + 8);
      ctx.lineTo(hx + 10, baseY - 28);
    }
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = crimsonText;
    ctx.fillText(tamper.tampered, cursorX + 4, baseY);
    ctx.strokeStyle = crimson;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(cursorX, baseY - 10);
    ctx.lineTo(cursorX + tamW - 6, baseY - 10);
    ctx.stroke();
    cursorX += tamW;

    ctx.fillStyle = ink;
    ctx.fillText(`${tamper.after}"`, cursorX, baseY);
  } else {
    ctx.fillStyle = ink;
    const claimLines = wrapCanvasText(ctx, `"${receipt.claim.quote}"`, 1070, 2);
    claimLines.forEach((line, idx) => {
      ctx.fillText(line, 64, 218 + idx * 38);
    });
  }

  // Center 1px Optical Refractive Split Seam with Prism Icon
  const seamY = 294;
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(64, seamY);
  ctx.lineTo(576, seamY);
  ctx.moveTo(624, seamY);
  ctx.lineTo(1136, seamY);
  ctx.stroke();
  drawPrismMarkOnCanvas(ctx, 590, seamY - 11, 22, ink);

  // Lower Primary Truth Section
  ctx.fillStyle = jadeText;
  ctx.font = '600 13px "JetBrains Mono", ui-monospace, monospace';
  const sourceHeader = receipt.sourceProof
    ? `OFFICIAL PRIMARY SOURCE · ${receipt.sourceProof.domain.toUpperCase()} (${receipt.sourceProof.fetchedVia})`
    : "PRIMARY SOURCE · NONE FOUND (FAIL-CLOSED)";
  ctx.fillText(sourceHeader, 64, 336);

  const summaryDiff = extractPrimarySummaryDiff(receipt.fieldDiffs);
  ctx.fillStyle = isPaper ? "#FFFFFF" : "#090A0D";
  ctx.fillRect(64, 352, 1072, 166);
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.strokeRect(64, 352, 1072, 166);

  const clause = receipt.sourceProof
    ? `"${receipt.sourceProof.decisiveClause}"`
    : "No allowlisted official primary announcement matched this claim. Fails closed to UNVERIFIED.";
  ctx.fillStyle = ink;
  ctx.font = '500 21px "Schibsted Grotesk", ui-sans-serif, system-ui, sans-serif';
  const clauseLines = wrapCanvasText(ctx, clause, 1020, 3);
  clauseLines.forEach((line, idx) => {
    ctx.fillText(line, 86, 392 + idx * 30);
  });

  ctx.font = '500 14px "JetBrains Mono", ui-monospace, monospace';
  ctx.fillStyle = muted;
  ctx.fillText("CLAIMED:", 86, 496);
  ctx.fillStyle = receipt.verdict === "REFUTED" ? crimsonText : ink;
  ctx.fillText(formatSummaryForCard(summaryDiff.claimedSummary, 34), 168, 496);

  ctx.fillStyle = muted;
  ctx.fillText("OFFICIAL:", 566, 496);
  ctx.fillStyle = jadeText;
  ctx.fillText(formatSummaryForCard(summaryDiff.officialSummary, 48), 654, 496);

  // Perforated Receipt Stub + Notches
  const stubY = 548;
  ctx.save();
  ctx.strokeStyle = border;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(46, stubY);
  ctx.lineTo(1154, stubY);
  ctx.stroke();
  ctx.restore();

  // Semicircular ticket notches
  for (const nx of [28, 1172]) {
    ctx.fillStyle = bg;
    ctx.beginPath();
    ctx.arc(nx, stubY, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = border;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  ctx.fillStyle = muted;
  ctx.font = '500 13px "JetBrains Mono", ui-monospace, monospace';
  const shortStatus = (st: string) =>
    st === "LIVE_SUBNET"
      ? "LIVE"
      : st === "SNAPSHOT_REPLAY"
        ? "SNAP"
        : st === "LOCAL_RULE"
          ? "LOCAL"
          : "OFF";
  const traceStr = receipt.subnetTrace
    .map((t) =>
      t.netUid
        ? `SN${t.netUid}:${shortStatus(t.status)}`
        : t.name.includes("Rule")
          ? `RULE:${shortStatus(t.status)}`
          : `FEED:${shortStatus(t.status)}`
    )
    .slice(0, 5)
    .join(" · ");
  ctx.fillText(traceStr, 64, 586, 650);
  const spreadTag =
    receipt.spread.sampleSizeN > 0
      ? `  ·  SN13: ${receipt.spread.sampleSizeN} posts`
      : "";
  ctx.fillText(
    `SHA-256 ${receipt.receiptHash.slice(0, 22)}...${spreadTag}  ·  ${receipt.generatedAtUtc.slice(0, 19)}Z`,
    64,
    614,
    650
  );

  // Scannable QR Code + honest link state
  drawQrOnCanvas(
    ctx,
    qrTargetUrl,
    1066,
    562,
    68,
    isPaper ? "#121417" : "#F3F2EE",
    isPaper ? "#FFFFFF" : "#090A0D"
  );
  ctx.fillStyle = muted;
  ctx.textAlign = "right";
  ctx.fillText(
    isPublished ? "SCAN TO VERIFY" : "DEMO · PUBLISH FOR /PROOF QR",
    1052,
    586
  );
  ctx.fillStyle = ink;
  ctx.fillText(qrTargetUrl.replace(/^https?:\/\//, "").slice(0, 34), 1052, 612);
  ctx.textAlign = "left";
}

export function ProofCardModal({
  open,
  onClose,
  receipt,
  activeScenarioId,
  shareProofUrl,
  onPublishProof,
}: ProofCardModalProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);
  const [skin, setSkin] = useState<CardSkin>("obsidian");
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedImg, setCopiedImg] = useState(false);
  const [publishing, setPublishing] = useState(false);

  const meta = SNAPSHOT_SCENARIO_META.find((m) => m.id === activeScenarioId);
  const fallbackShareUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/?case=${meta?.querySlug ?? "refuted"}&source=snapshot`
      : `https://refract-dusky.vercel.app/?case=${meta?.querySlug ?? "refuted"}&source=snapshot`;
  const isPublished = Boolean(shareProofUrl);
  const effectiveShareUrl = shareProofUrl || fallbackShareUrl;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const render = async () => {
      try {
        if (document.fonts?.ready) {
          await document.fonts.ready;
        }
      } catch {
        // Proceed with fallback fonts
      }
      if (cancelled) return;

      const canvas = document.createElement("canvas");
      canvas.width = 1200;
      canvas.height = 675;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        setImgError(true);
        return;
      }

      drawReceiptCard(ctx, receipt, skin, effectiveShareUrl, isPublished);
      if (!cancelled) {
        setImgError(false);
        setDataUrl(canvas.toDataURL("image/png"));
      }
    };

    const rafId = window.requestAnimationFrame(() => {
      void render();
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [open, receipt, skin, effectiveShareUrl, isPublished]);

  if (!open) return null;

  const handleCopyShareLink = async () => {
    try {
      let target = shareProofUrl ?? null;
      if (!target && onPublishProof) {
        setPublishing(true);
        target = await onPublishProof();
        setPublishing(false);
      }
      await navigator.clipboard.writeText(target || effectiveShareUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      setPublishing(false);
      setCopiedLink(false);
    }
  };

  const handleCopyPng = async () => {
    if (!dataUrl) return;
    try {
      const res = await fetch(dataUrl);
      const blob = await res.blob();
      await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]);
      setCopiedImg(true);
      setTimeout(() => setCopiedImg(false), 1800);
    } catch {
      setCopiedImg(false);
    }
  };

  const xIntentHref = `https://x.com/intent/tweet?text=${encodeURIComponent(
    receipt.verdict === "REFUTED"
      ? `Refract flagged a crypto screenshot claim against official ${receipt.sourceProof?.domain ?? "primary"} records (${receipt.claim.asset}). Verify live proof: ${effectiveShareUrl}`
      : `Primary-source check via Refract (${receipt.verdict}): ${receipt.claim.asset} on ${receipt.claim.exchange}. ${effectiveShareUrl}`
  )}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Shareable Proof Card"
    >
      <div className="w-full max-w-4xl rounded-md border border-white/[0.14] bg-[#101216]">
        <div className="prism-seam" />
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.09] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Share2 className="h-4 w-4 text-[#F3F2EE]" />
            <h2 className="text-sm font-semibold text-[#F3F2EE]">
              Shareable Proof Card (1200×675 PNG)
            </h2>
          </div>

          <div className="flex items-center gap-3">
            <div className="inline-flex rounded border border-white/[0.12] bg-[#090A0D] p-0.5 text-xs">
              {(["obsidian", "paper"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setSkin(option)}
                  className={`rounded px-2.5 py-1 font-medium capitalize ${
                    skin === option
                      ? "bg-[#F3F2EE] text-[#090A0D]"
                      : "text-[#8E939E] hover:text-[#F3F2EE]"
                  }`}
                >
                  {option}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1.5 text-[#8E939E] hover:bg-white/[0.06] hover:text-[#F3F2EE]"
              aria-label="Close proof card modal"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-5">
          <div className="overflow-hidden rounded border border-white/[0.12] bg-[#090A0D]">
            {dataUrl && !imgError ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={dataUrl}
                alt={`Refract Proof Card: ${receipt.verdict}`}
                className="h-auto w-full object-contain"
                onError={() => setImgError(true)}
              />
            ) : (
              <div className="flex h-56 items-center justify-center px-4 text-center text-sm text-[#8E939E]">
                Proof card preview unavailable in this browser context. You can still copy the receipt link or JSON.
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="font-mono text-xs text-[#8E939E] break-all">
              Receipt: {receipt.receiptHash.slice(0, 20)}... · {receipt.mode}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyShareLink}
                className="inline-flex items-center gap-1.5 rounded border border-white/[0.14] bg-[#090A0D] px-3 py-2 text-xs font-medium text-[#D7D9DF] hover:border-white/[0.3]"
              >
                {publishing ? (
                  "Publishing..."
                ) : copiedLink ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#2EA06F]" />
                    {shareProofUrl ? "Proof Link Copied" : "Link Copied"}
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    {shareProofUrl ? "Copy /proof Link" : "Publish & Copy /proof Link"}
                  </>
                )}
              </button>
              {dataUrl && !imgError && (
                <>
                  <button
                    type="button"
                    onClick={handleCopyPng}
                    className="inline-flex items-center gap-1.5 rounded border border-white/[0.14] bg-[#090A0D] px-3 py-2 text-xs font-medium text-[#D7D9DF] hover:border-white/[0.3]"
                  >
                    <Copy className="h-3.5 w-3.5" />
                    {copiedImg ? "Copied PNG" : "Copy PNG"}
                  </button>
                  <a
                    href={dataUrl}
                    download={`refract-proof-${receipt.verdict.toLowerCase()}-${receipt.receiptHash.slice(0, 8)}.png`}
                    className="inline-flex items-center gap-1.5 rounded bg-[#F3F2EE] px-3.5 py-2 text-xs font-semibold text-[#090A0D] hover:bg-white"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Download PNG
                  </a>
                </>
              )}
              <a
                href={xIntentHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded border border-white/[0.14] bg-[#090A0D] px-3 py-2 text-xs font-medium text-[#F3F2EE] hover:border-white/[0.3]"
              >
                Post to X -&gt;
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
