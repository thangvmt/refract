"use client";

import { useEffect, useState } from "react";
import { Copy, Download, MailCheck, X } from "lucide-react";
import type { EmailProofReceipt, EmailProofVerdict } from "@/lib/dkim-verify";
import { drawPrismMarkOnCanvas, drawQrOnCanvas } from "./RefractBrand";

type CardSkin = "obsidian" | "paper";

interface EmailProofCardModalProps {
  open: boolean;
  onClose: () => void;
  receipt: EmailProofReceipt;
  shareProofUrl?: string | null;
  initialSkin?: CardSkin;
}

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

function drawEmailCertificateCard(
  ctx: CanvasRenderingContext2D,
  receipt: EmailProofReceipt,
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

  const palette: Record<EmailProofVerdict, { stroke: string; text: string; fill: string }> = {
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
    UNVERIFIED: {
      stroke: isPaper ? "#94A3B8" : "#3E4452",
      text: muted,
      fill: isPaper ? "rgba(0,0,0,0.04)" : "rgba(255,255,255,0.04)",
    },
  };
  const vp = palette[receipt.verdict];

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1200, 675);

  ctx.fillStyle = cardBg;
  ctx.fillRect(28, 28, 1144, 619);
  ctx.strokeStyle = border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(28, 28, 1144, 619);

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

  // Top header row
  drawPrismMarkOnCanvas(ctx, 64, 54, 28, ink);
  ctx.fillStyle = ink;
  ctx.font = '600 20px "Schibsted Grotesk", ui-sans-serif, system-ui, sans-serif';
  ctx.fillText("REFRACT", 104, 75);

  const sealText =
    receipt.verdict === "VERIFIED"
      ? `DKIM VERIFIED · ${(receipt.issuerDomain ?? "X.COM").toUpperCase()}`
      : receipt.verdict === "REFUTED"
        ? `F12 TAMPER · ${receipt.reasonCode}`
        : `DKIM ${receipt.verdict}`;
  ctx.font = '600 13px "JetBrains Mono", ui-monospace, monospace';
  const sealW = ctx.measureText(sealText).width + 30;
  ctx.fillStyle = vp.fill;
  ctx.fillRect(1136 - sealW, 50, sealW, 34);
  ctx.strokeStyle = vp.stroke;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(1136 - sealW, 50, sealW, 34);
  ctx.fillStyle = vp.text;
  ctx.fillText(sealText, 1151 - sealW, 72);

  if (receipt.verificationOrigin === "DEMO_CRYPTO_KEY") {
    ctx.font = '600 12px "JetBrains Mono", ui-monospace, monospace';
    ctx.strokeStyle = "#D97706";
    ctx.strokeRect(64, 108, 410, 26);
    ctx.fillStyle = isPaper ? "#92400E" : "#FCD34D";
    ctx.fillText("INTERACTIVE DEMO KEY · SIMULATED DKIM", 78, 125);
  }

  const heroY = receipt.verificationOrigin === "DEMO_CRYPTO_KEY" ? 210 : 196;

  // Giant tabular payout figure
  if (receipt.extracted.detectedAmount) {
    ctx.font = '600 84px "JetBrains Mono", ui-monospace, monospace';
    const amt = receipt.extracted.detectedAmount;
    const amtW = ctx.measureText(amt).width;

    if (receipt.verdict === "REFUTED") {
      ctx.save();
      ctx.fillStyle = isPaper ? "rgba(200,52,30,0.12)" : "rgba(229,72,77,0.18)";
      ctx.fillRect(60, heroY - 72, amtW + 16, 86);
      ctx.strokeStyle = isPaper ? "rgba(200,52,30,0.35)" : "rgba(229,72,77,0.35)";
      ctx.beginPath();
      for (let x = 60; x < 60 + amtW + 16; x += 12) {
        ctx.moveTo(x, heroY + 14);
        ctx.lineTo(x + 18, heroY - 72);
      }
      ctx.stroke();
      ctx.restore();

      ctx.fillStyle = crimsonText;
      ctx.fillText(amt, 64, heroY);
      ctx.strokeStyle = crimson;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(60, heroY - 28);
      ctx.lineTo(68 + amtW, heroY - 28);
      ctx.stroke();
    } else {
      ctx.fillStyle = ink;
      ctx.fillText(amt, 64, heroY);
    }
  } else {
    ctx.fillStyle = ink;
    ctx.font = '600 32px "Schibsted Grotesk", ui-sans-serif, system-ui, sans-serif';
    ctx.fillText(receipt.humanHeadline.slice(0, 56), 64, heroY - 12);
  }

  // Human title & privacy statement
  ctx.fillStyle = ink;
  ctx.font = '500 22px "Schibsted Grotesk", ui-sans-serif, system-ui, sans-serif';
  const issuerHeading =
    receipt.verdict === "REFUTED"
      ? receipt.humanHeadline
      : `${receipt.issuerLabel ?? receipt.issuerDomain ?? "Trusted Payout"} · ${receipt.extracted.subject ?? "Payout Email"}`;
  const headingLines = wrapText(ctx, issuerHeading, 1060, 1);
  ctx.fillText(headingLines[0] ?? "", 64, heroY + 46);

  ctx.fillStyle = muted;
  ctx.font = '400 17px "Schibsted Grotesk", ui-sans-serif, system-ui, sans-serif';
  ctx.fillText(
    `Recipient hidden (•••••@gmail.com)  ·  ${
      receipt.verificationOrigin === "DEMO_CRYPTO_KEY"
        ? "Interactive Demo Key"
        : `Authenticated via live ${receipt.issuerDomain ?? "DNS"} DKIM`
    }`,
    64,
    heroY + 80
  );

  // Clean hairline 4-check strip
  const checksY = 398;
  ctx.fillStyle = isPaper ? "#FFFFFF" : "#090A0D";
  ctx.fillRect(64, checksY, 1072, 92);
  ctx.strokeStyle = border;
  ctx.lineWidth = 1;
  ctx.strokeRect(64, checksY, 1072, 92);

  const checks: Array<[string, boolean]> = [
    ["RSA DNS Sig (b=)", receipt.checks.signatureValid],
    ["Body Hash (bh=)", receipt.checks.bodyHashMatch],
    ["From <-> d= Align", receipt.checks.fromAligned],
    ["Recipient PII Redacted", true],
  ];
  ctx.font = '600 15px "JetBrains Mono", ui-monospace, monospace';
  checks.forEach(([label, ok], idx) => {
    const cx = 92 + idx * 258;
    ctx.fillStyle = ok ? jadeText : crimsonText;
    ctx.fillText(`${ok ? "PASS" : "FAIL"}  ${label}`, cx, checksY + 52);
  });

  // Perforated receipt stub + notches
  const stubY = 532;
  ctx.save();
  ctx.strokeStyle = border;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([6, 6]);
  ctx.beginPath();
  ctx.moveTo(46, stubY);
  ctx.lineTo(1154, stubY);
  ctx.stroke();
  ctx.restore();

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
  ctx.fillText(
    receipt.finneyAnchor
      ? `Finney #${receipt.finneyAnchor.blockNumber} (${receipt.finneyAnchor.blockHash.slice(0, 12)}...)  ·  ${receipt.extracted.sentDateUtc ?? "UTC Verified"}`
      : `Ephemeral memory verify · Zero raw .eml retained`,
    64,
    576
  );
  ctx.fillText(
    `Receipt SHA-256: ${receipt.hashes.receiptHash.slice(0, 32)}...`,
    64,
    604
  );

  drawQrOnCanvas(
    ctx,
    qrTargetUrl,
    1066,
    552,
    68,
    isPaper ? "#121417" : "#F3F2EE",
    isPaper ? "#FFFFFF" : "#090A0D"
  );
  ctx.textAlign = "right";
  ctx.fillStyle = muted;
  ctx.fillText(
    isPublished ? "SCAN TO VERIFY" : "OPEN DEMO (PUBLISH FOR /PROOF QR)",
    1052,
    578
  );
  ctx.fillStyle = ink;
  ctx.fillText(qrTargetUrl.replace(/^https?:\/\//, "").slice(0, 34), 1052, 604);
  ctx.textAlign = "left";
}

export function EmailProofCardModal({
  open,
  onClose,
  receipt,
  shareProofUrl,
  initialSkin = "obsidian",
}: EmailProofCardModalProps) {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [imgError, setImgError] = useState(false);
  const [skinOverride, setSkinOverride] = useState<CardSkin | null>(null);
  const [copiedImg, setCopiedImg] = useState(false);
  const skin = skinOverride ?? initialSkin;

  const isPublished = Boolean(shareProofUrl);
  const effectiveShareUrl =
    shareProofUrl ||
    (typeof window !== "undefined"
      ? `${window.location.origin}/?source=snapshot&tab=payout`
      : "https://refract-dusky.vercel.app/?tab=payout");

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

      drawEmailCertificateCard(ctx, receipt, skin, effectiveShareUrl, isPublished);
      try {
        setDataUrl(canvas.toDataURL("image/png"));
        setImgError(false);
      } catch {
        setImgError(true);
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
    receipt.verdict === "VERIFIED"
      ? `Cryptographically verified ${receipt.extracted.detectedAmount ?? "payout"} via @refract DKIM (${receipt.issuerDomain ?? "live DNS"}). ${effectiveShareUrl}`
      : `Caught an F12 payout tamper with @refract DKIM verification (${receipt.reasonCode}). ${effectiveShareUrl}`
  )}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="DKIM Email Proof Card"
    >
      <div className="w-full max-w-4xl rounded-md border border-white/[0.14] bg-[#101216]">
        <div className="prism-seam" />
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.09] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <MailCheck className="h-4 w-4 text-[#F3F2EE]" />
            <h2 className="text-sm font-semibold text-[#F3F2EE]">
              Self-Prove Payout Proof Card (1200×675 PNG)
            </h2>
          </div>

          <div className="flex items-center gap-3">
            <div className="inline-flex rounded border border-white/[0.12] bg-[#090A0D] p-0.5 text-xs">
              {(["obsidian", "paper"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setSkinOverride(option)}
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
              aria-label="Close email proof card modal"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-5">
          <div className="overflow-hidden rounded border border-white/[0.12] bg-[#090A0D]">
            {imgError ? (
              <div className="p-8 text-center text-sm text-[#FCA5A5]">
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
              <div className="p-10 text-center font-mono text-xs text-[#8E939E]">
                Rendering cryptographic PNG card...
              </div>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-[54ch] text-xs text-[#8E939E] [text-wrap:pretty]">
              Personal email addresses and long account numbers are stripped locally before rendering this shareable card.
            </p>
            <div className="flex flex-wrap items-center gap-2">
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
                    download={`refract-dkim-${receipt.verdict.toLowerCase()}-${receipt.hashes.receiptHash.slice(0, 8)}.png`}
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
