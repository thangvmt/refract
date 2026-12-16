"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Download, Share2, X } from "lucide-react";
import type { ProofReceipt, Verdict } from "@/lib/schemas";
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

const VERDICT_PALETTE: Record<
  Verdict,
  { accent: string; badgeBg: string; border: string }
> = {
  VERIFIED: { accent: "#10b981", badgeBg: "#064e3b", border: "#059669" },
  REFUTED: { accent: "#f43f5e", badgeBg: "#4c0519", border: "#e11d48" },
  DISPUTED: { accent: "#f59e0b", badgeBg: "#451a03", border: "#d97706" },
  UNVERIFIED: { accent: "#94a3b8", badgeBg: "#1e293b", border: "#475569" },
};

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
  const [copiedLink, setCopiedLink] = useState(false);
  const [publishing, setPublishing] = useState(false);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    const rafId = window.requestAnimationFrame(() => {
      if (cancelled) return;
      const canvas = document.createElement("canvas");
      canvas.width = 1200;
      canvas.height = 675;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        setImgError(true);
        return;
      }

      const palette = VERDICT_PALETTE[receipt.verdict];

      // Background
      ctx.fillStyle = "#090b0f";
      ctx.fillRect(0, 0, 1200, 675);

      // Outer frame
      ctx.strokeStyle = "#242834";
      ctx.lineWidth = 2;
      ctx.strokeRect(28, 28, 1144, 619);

      // Top bar
      ctx.fillStyle = "#101218";
      ctx.fillRect(29, 29, 1142, 76);

      ctx.fillStyle = "#f4f4f5";
      ctx.font = "700 24px ui-sans-serif, system-ui, sans-serif";
      ctx.fillText("REFRACT", 58, 75);

      ctx.fillStyle = "#d4d4d8";
      ctx.font = "500 18px ui-sans-serif, system-ui, sans-serif";
      ctx.fillText("Primary-Source Proof Receipt on Bittensor", 178, 75);

      if (receipt.finneyAnchor) {
        ctx.fillStyle = "#064e3b";
        ctx.fillRect(680, 48, 224, 38);
        ctx.strokeStyle = "#059669";
        ctx.strokeRect(680, 48, 224, 38);
        ctx.fillStyle = "#6ee7b7";
        ctx.font = "600 14px ui-monospace, SFMono-Regular, monospace";
        ctx.fillText(`FINNEY #${receipt.finneyAnchor.blockNumber}`, 698, 72);
      }

      // Mode pill on right
      const modeText = receipt.mode === "LIVE" ? "LIVE VERIFICATION" : "SNAPSHOT REPLAY";
      ctx.fillStyle = "#18181b";
      ctx.fillRect(920, 48, 224, 38);
      ctx.strokeStyle = "#2e313a";
      ctx.strokeRect(920, 48, 224, 38);
      ctx.fillStyle = "#e4e4e7";
      ctx.font = "600 14px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText(modeText, 942, 72);

      // Verdict pill
      ctx.fillStyle = palette.badgeBg;
      ctx.fillRect(58, 134, 240, 52);
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 2;
      ctx.strokeRect(58, 134, 240, 52);
      ctx.fillStyle = palette.accent;
      ctx.font = "700 26px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText(receipt.verdict, 82, 169);

      // Claim target summary
      ctx.fillStyle = "#a1a1aa";
      ctx.font = "500 18px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText(
        `CLAIM: ${receipt.claim.exchange} · ${receipt.claim.asset} · ${receipt.claim.action} · ${receipt.claim.scope}`,
        324,
        166
      );

      // Verdict Reason
      ctx.fillStyle = "#f4f4f5";
      ctx.font = "600 22px ui-sans-serif, system-ui, sans-serif";
      const reasonLines = wrapCanvasText(ctx, receipt.verdictReason, 1084, 3);
      reasonLines.forEach((line, idx) => {
        ctx.fillText(line, 58, 230 + idx * 32);
      });

      // Field diffs box
      ctx.fillStyle = "#111216";
      ctx.fillRect(58, 336, 525, 196);
      ctx.strokeStyle = "#23252c";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(58, 336, 525, 196);

      ctx.fillStyle = "#a1a1aa";
      ctx.font = "700 14px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText("DETERMINISTIC FIELD DIFF (CLAIMED vs OFFICIAL)", 78, 366);

      const statusWeight = (s: ProofReceipt["fieldDiffs"][number]["status"]) =>
        s === "MISMATCH" ? 0 : s === "MISSING" ? 1 : 2;
      const visibleDiffs = [...receipt.fieldDiffs]
        .sort((a, b) => statusWeight(a.status) - statusWeight(b.status))
        .slice(0, 6);
      visibleDiffs.forEach((diff, i) => {
        const y = 394 + i * 23;
        const statusColor =
          diff.status === "MATCH"
            ? "#10b981"
            : diff.status === "MISMATCH"
              ? "#f43f5e"
              : "#f59e0b";
        ctx.fillStyle = statusColor;
        ctx.font = "700 13px ui-monospace, SFMono-Regular, monospace";
        ctx.fillText(diff.status.padEnd(8, " "), 78, y);

        ctx.fillStyle = "#d4d4d8";
        ctx.font = "500 13px ui-monospace, SFMono-Regular, monospace";
        const line = `${diff.field}: ${diff.claimedValue ?? "null"} -> ${diff.officialValue ?? "null"}`;
        ctx.fillText(line.slice(0, 48), 162, y);
      });

      // Primary clause box
      ctx.fillStyle = "#111216";
      ctx.fillRect(606, 336, 536, 196);
      ctx.strokeStyle = "#23252c";
      ctx.strokeRect(606, 336, 536, 196);

      ctx.fillStyle = "#a1a1aa";
      ctx.font = "700 14px ui-monospace, SFMono-Regular, monospace";
      const srcLabel = receipt.sourceProof
        ? `PRIMARY SOURCE: ${receipt.sourceProof.domain.toUpperCase()} (${receipt.sourceProof.fetchedVia})`
        : "PRIMARY SOURCE: NONE FOUND (FAIL-CLOSED)";
      ctx.fillText(srcLabel, 626, 366);

      const clauseText = receipt.sourceProof
        ? `"${receipt.sourceProof.decisiveClause}"`
        : "No allowlisted official primary announcement matched this claim. Marked UNVERIFIED fail-closed.";
      ctx.fillStyle = "#e4e4e7";
      ctx.font = "400 17px ui-sans-serif, system-ui, sans-serif";
      const clauseLines = wrapCanvasText(ctx, clauseText, 496, 4);
      clauseLines.forEach((line, idx) => {
        ctx.fillText(line, 626, 404 + idx * 28);
      });

      // Subnet pills strip
      const traceSummary = receipt.subnetTrace
        .map((t) => {
          if (t.netUid) return `SN${t.netUid}:${t.status}`;
          if (t.name.includes("Rule Engine")) return `RULE:${t.status}`;
          return `SRC:${t.status}`;
        })
        .join("   |   ");
      ctx.fillStyle = "#a1a1aa";
      ctx.font = "500 13px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText(traceSummary, 58, 578);

      // Footer hash & timestamp
      ctx.fillStyle = "#71717a";
      ctx.font = "500 13px ui-monospace, SFMono-Regular, monospace";
      ctx.fillText(
        `SHA-256 ${receipt.receiptHash.slice(0, 24)}...   ·   ${receipt.generatedAtUtc}`,
        58,
        614
      );
      ctx.fillStyle = "#10b981";
      ctx.fillText(
        shareProofUrl ? shareProofUrl : "refract · fail-closed proof receipt",
        shareProofUrl ? 760 : 890,
        614
      );

      if (!cancelled) {
        setImgError(false);
        setDataUrl(canvas.toDataURL("image/png"));
      }
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [open, receipt, shareProofUrl]);

  if (!open) return null;

  const meta = SNAPSHOT_SCENARIO_META.find((m) => m.id === activeScenarioId);
  const fallbackShareUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/?case=${meta?.querySlug ?? "refuted"}&source=snapshot`
      : `/?case=${meta?.querySlug ?? "refuted"}&source=snapshot`;
  const effectiveShareUrl = shareProofUrl || fallbackShareUrl;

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

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Shareable Proof Card"
    >
      <div className="w-full max-w-4xl rounded-xl border border-[#23252c] bg-[#111216] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#23252c] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Share2 className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-zinc-100">
              Shareable Proof Card (1200×675 PNG)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            aria-label="Close proof card modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5">
          <div className="overflow-hidden rounded-lg border border-[#23252c] bg-black">
            {dataUrl && !imgError ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={dataUrl}
                alt={`Refract Proof Card: ${receipt.verdict}`}
                className="h-auto w-full object-contain"
                onError={() => setImgError(true)}
              />
            ) : (
              <div className="flex h-56 items-center justify-center px-4 text-center text-sm text-zinc-400">
                Proof card preview unavailable in this browser context. You can still copy the receipt link or download JSON.
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="font-mono text-xs text-zinc-400 break-all">
              Receipt: {receipt.receiptHash.slice(0, 20)}... · {receipt.mode}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleCopyShareLink}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#2e313a] bg-[#181920] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-zinc-800"
              >
                {publishing
                  ? "Publishing..."
                  : copiedLink ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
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
                <a
                  href={dataUrl}
                  download={`refract-proof-${receipt.verdict.toLowerCase()}-${receipt.receiptHash.slice(0, 8)}.png`}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download PNG
                </a>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
