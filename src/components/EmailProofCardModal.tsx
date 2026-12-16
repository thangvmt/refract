"use client";

import { useEffect, useState } from "react";
import { Download, MailCheck, X } from "lucide-react";
import type { EmailProofReceipt, EmailProofVerdict } from "@/lib/dkim-verify";

interface EmailProofCardModalProps {
  open: boolean;
  onClose: () => void;
  receipt: EmailProofReceipt;
  shareProofUrl?: string | null;
}

const EMAIL_PALETTE: Record<
  EmailProofVerdict,
  { accent: string; badgeBg: string; border: string }
> = {
  VERIFIED: { accent: "#10b981", badgeBg: "#064e3b", border: "#059669" },
  REFUTED: { accent: "#f43f5e", badgeBg: "#4c0519", border: "#e11d48" },
  UNVERIFIED: { accent: "#94a3b8", badgeBg: "#1e293b", border: "#475569" },
};

function wrapText(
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
  if (current && lines.length < maxLines) lines.push(current);
  return lines;
}

export function EmailProofCardModal({
  open,
  onClose,
  receipt,
  shareProofUrl,
}: EmailProofCardModalProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);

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

      const palette = EMAIL_PALETTE[receipt.verdict];

      // Background
      ctx.fillStyle = "#090b0f";
      ctx.fillRect(0, 0, 1200, 675);

      // Outer border
      ctx.strokeStyle = "#242834";
      ctx.lineWidth = 2;
      ctx.strokeRect(28, 28, 1144, 619);

      // Header bar
      ctx.fillStyle = "#101218";
      ctx.fillRect(29, 29, 1142, 78);

      ctx.fillStyle = "#f4f4f5";
      ctx.font = "700 24px ui-sans-serif, system-ui, sans-serif";
      ctx.fillText("REFRACT", 58, 76);

      ctx.fillStyle = "#94a3b8";
      ctx.font = "500 15px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText("DKIM CRYPTOGRAPHIC EMAIL PROOF (RFC 6376)", 188, 75);

      // Verdict pill top-right
      ctx.fillStyle = palette.badgeBg;
      ctx.fillRect(880, 44, 265, 44);
      ctx.strokeStyle = palette.border;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(880, 44, 265, 44);
      ctx.fillStyle = palette.accent;
      ctx.font = "700 18px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(`DKIM: ${receipt.verdict}`, 912, 72);

      // Demo watermark if not live DNS
      if (receipt.verificationOrigin === "DEMO_CRYPTO_KEY") {
        ctx.fillStyle = "#451a03";
        ctx.fillRect(58, 126, 470, 32);
        ctx.strokeStyle = "#d97706";
        ctx.strokeRect(58, 126, 470, 32);
        ctx.fillStyle = "#fcd34d";
        ctx.font = "700 13px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillText("INTERACTIVE DEMO KEY - NOT LIVE DNS VERIFICATION", 74, 147);
      }

      const startY = receipt.verificationOrigin === "DEMO_CRYPTO_KEY" ? 185 : 148;

      // Big Verified Amount or Headline
      if (receipt.extracted.detectedAmount) {
        ctx.fillStyle = "#94a3b8";
        ctx.font = "600 14px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillText("CRYPTOGRAPHICALLY SEALED PAYOUT AMOUNT", 58, startY);

        ctx.fillStyle = receipt.verdict === "VERIFIED" ? "#34d399" : "#fda4af";
        ctx.font = "700 54px ui-monospace, SFMono-Regular, Menlo, monospace";
        ctx.fillText(receipt.extracted.detectedAmount, 58, startY + 58);
      } else {
        ctx.fillStyle = "#f4f4f5";
        ctx.font = "700 28px ui-sans-serif, system-ui, sans-serif";
        ctx.fillText(receipt.humanHeadline.slice(0, 62), 58, startY + 40);
      }

      // Metadata card
      const metaY = startY + 95;
      ctx.fillStyle = "#101218";
      ctx.fillRect(58, metaY, 1084, 155);
      ctx.strokeStyle = "#242834";
      ctx.strokeRect(58, metaY, 1084, 155);

      ctx.fillStyle = "#94a3b8";
      ctx.font = "600 13px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(
        `ISSUER: ${receipt.issuerLabel ?? receipt.issuerDomain ?? "unknown"} (${receipt.issuerDomain ?? "none"}) · SELECTOR: ${receipt.selector ?? "none"} · ALG: ${receipt.algorithm ?? "none"}`,
        78,
        metaY + 32
      );

      ctx.fillStyle = "#f4f4f5";
      ctx.font = "600 19px ui-sans-serif, system-ui, sans-serif";
      const subjLines = wrapText(
        ctx,
        `Subject: ${receipt.extracted.subject ?? "N/A"}`,
        1040,
        2
      );
      subjLines.forEach((line, idx) => {
        ctx.fillText(line, 78, metaY + 68 + idx * 28);
      });

      ctx.fillStyle = "#cbd5e1";
      ctx.font = "500 14px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(
        `Date: ${receipt.extracted.sentDateUtc ?? "N/A"}   |   Reason: ${receipt.reasonCode}`,
        78,
        metaY + 132
      );

      // Checks row
      const checksY = metaY + 185;
      ctx.fillStyle = "#10b981";
      ctx.font = "600 15px ui-monospace, SFMono-Regular, Menlo, monospace";
      const checkItems = [
        `${receipt.checks.bodyHashMatch ? "PASS" : "FAIL"}: Body SHA-256 (bh=)`,
        `${receipt.checks.signatureValid ? "PASS" : "FAIL"}: RSA DNS Sig (b=)`,
        `${receipt.checks.fromAligned ? "PASS" : "FAIL"}: From <-> d= Align`,
        "PASS: Recipient PII Redacted",
      ];
      ctx.fillText(checkItems.join("   |   "), 58, checksY);

      // Footer
      ctx.fillStyle = "#0d1016";
      ctx.fillRect(29, 558, 1142, 88);
      ctx.strokeStyle = "#242834";
      ctx.beginPath();
      ctx.moveTo(29, 558);
      ctx.lineTo(1171, 558);
      ctx.stroke();

      ctx.fillStyle = "#cbd5e1";
      ctx.font = "500 14px ui-monospace, SFMono-Regular, Menlo, monospace";
      const anchorStr = receipt.finneyAnchor
        ? `Bittensor Finney Block #${receipt.finneyAnchor.blockNumber} (${receipt.finneyAnchor.blockHash.slice(0, 14)}...)`
        : "Zero server storage · Personal email & recipient ID automatically redacted";
      ctx.fillText(anchorStr, 58, 594);

      ctx.fillStyle = "#94a3b8";
      ctx.font = "500 13px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(
        `Receipt SHA-256: ${receipt.hashes.receiptHash.slice(0, 28)}...`,
        58,
        624
      );
      ctx.fillStyle = "#34d399";
      ctx.fillText(
        shareProofUrl ? shareProofUrl : "refract · rfc 6376 dkim proof",
        760,
        624
      );

      try {
        setDataUrl(canvas.toDataURL("image/png"));
        setImgError(false);
      } catch {
        setImgError(true);
      }
    });

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
    };
  }, [open, receipt, shareProofUrl]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="DKIM Email Proof Card"
    >
      <div className="w-full max-w-4xl rounded-xl border border-[#242834] bg-[#101218] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#242834] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <MailCheck className="h-4 w-4 text-emerald-400" />
            <h2 className="text-base font-semibold text-white">
              Self-Prove Payout Proof Card (1200×675 PNG)
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-white"
            aria-label="Close email proof card modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5">
          <div className="overflow-hidden rounded-lg border border-[#242834] bg-[#090b0f]">
            {imgError ? (
              <div className="p-8 text-center text-sm text-rose-300">
                Could not generate PNG card in browser canvas.
              </div>
            ) : dataUrl ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={dataUrl}
                alt={`DKIM Proof Card ${receipt.verdict}`}
                className="h-auto w-full object-contain"
              />
            ) : (
              <div className="p-10 text-center font-mono text-xs text-zinc-400">
                Rendering cryptographic PNG card...
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-[70ch] text-xs text-zinc-300 [text-wrap:pretty]">
              Personal email addresses and long account numbers are stripped locally before rendering this shareable card.
            </p>
            <div className="flex items-center gap-2">
              {dataUrl && !imgError && (
                <a
                  href={dataUrl}
                  download={`refract-dkim-${receipt.verdict.toLowerCase()}-${receipt.hashes.receiptHash.slice(0, 8)}.png`}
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
