"use client";

import { type ChangeEvent, type DragEvent, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Lock,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  UploadCloud,
  XCircle,
} from "lucide-react";
import type { EmailProofReceipt } from "@/lib/dkim-verify";
import { EmailProofCardModal } from "./EmailProofCardModal";
import { QrCodeSvg, RefractPrismMark } from "./RefractBrand";

const SUPPORTED_DOMAINS = [
  "x.com",
  "twitter.com",
  "stripe.com",
  "binance.com",
  "okx.com",
  "bybit.com",
  "coinbase.com",
  "kraken.com",
  "upbit.com",
  "paypal.com",
];

type CardSkin = "obsidian" | "paper";

export function SelfProveTab() {
  const [emlText, setEmlText] = useState("");
  const [originalEmlText, setOriginalEmlText] = useState<string | null>(null);
  const [isTamperedUpload, setIsTamperedUpload] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showRawPaste, setShowRawPaste] = useState(false);
  const [showChecksDetail, setShowChecksDetail] = useState(true);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<EmailProofReceipt | null>(null);
  const [proofSignature, setProofSignature] = useState<string | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [cardSkin, setCardSkin] = useState<CardSkin>("obsidian");
  const [hideExcerpt, setHideExcerpt] = useState(true);
  const [fakeAmountInput, setFakeAmountInput] = useState("$12,400.00");
  const [publishedProofUrl, setPublishedProofUrl] = useState<string | null>(null);
  const [publishedTxUrl, setPublishedTxUrl] = useState<string | null>(null);
  const [isPublishingProof, setIsPublishingProof] = useState(false);
  const [copiedProofUrl, setCopiedProofUrl] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function runVerifyEmail(payload: {
    mode: "UPLOAD" | "DEMO_VALID" | "DEMO_TAMPERED";
    emlContent?: string;
    fakeAmount?: string;
    hideExcerpt?: boolean;
  }) {
    setIsLoading(true);
    setErrorMsg(null);
    setPublishedProofUrl(null);
    setPublishedTxUrl(null);
    setCopiedProofUrl(false);
    try {
      const res = await fetch("/api/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        receipt?: EmailProofReceipt;
        proofSignature?: string;
        error?: string;
      };
      if (!res.ok || !data.receipt) {
        setErrorMsg(data.error ?? "Email verification failed.");
        return;
      }
      setReceipt(data.receipt);
      setProofSignature(data.proofSignature ?? null);
    } catch {
      setErrorMsg("Network error calling /api/verify-email.");
    } finally {
      setIsLoading(false);
    }
  }

  function processEmlFile(file: File) {
    if (file.size > 512 * 1024) {
      setErrorMsg("Email file exceeds 512 KB cap.");
      return;
    }
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      setEmlText(text);
      setOriginalEmlText(text || null);
      setIsTamperedUpload(false);
      setErrorMsg(null);
      if (text.trim()) {
        void runVerifyEmail({ mode: "UPLOAD", emlContent: text, hideExcerpt });
      }
    };
    reader.readAsText(file);
  }

  function handleEmlFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    processEmlFile(file);
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setIsDragging(false);
    const file = event.dataTransfer.files?.[0];
    if (!file) return;
    processEmlFile(file);
  }

  function handleTamperUploadedEmail() {
    if (!originalEmlText) return;
    const cleanFake = fakeAmountInput.trim() || "$12,400.00";
    const targetAmount = receipt?.extracted.detectedAmount;
    let mutated: string;
    if (targetAmount && originalEmlText.includes(targetAmount)) {
      mutated = originalEmlText.replaceAll(targetAmount, cleanFake);
    } else {
      const sep = originalEmlText.indexOf("\r\n\r\n");
      mutated =
        sep >= 0
          ? originalEmlText.slice(0, sep + 4) +
            `${cleanFake} [TAMPERED_TEST]\r\n` +
            originalEmlText.slice(sep + 4)
          : `${originalEmlText}\r\n${cleanFake} [TAMPERED_TEST]\r\n`;
    }
    setIsTamperedUpload(true);
    void runVerifyEmail({ mode: "UPLOAD", emlContent: mutated, hideExcerpt });
  }

  function handleRestoreOriginalEmail() {
    if (!originalEmlText) return;
    setIsTamperedUpload(false);
    void runVerifyEmail({ mode: "UPLOAD", emlContent: originalEmlText, hideExcerpt });
  }

  async function handlePublishProofLink() {
    if (!receipt || !proofSignature) return;
    setIsPublishingProof(true);
    try {
      const res = await fetch("/api/proof", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "EMAIL", receipt, proofSignature }),
      });
      const data = (await res.json()) as {
        url?: string;
        onchainAttestation?: { explorerUrl?: string } | null;
        error?: string;
      };
      if (!res.ok || !data.url) {
        setErrorMsg(data.error ?? "Could not publish public /proof link.");
        return;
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
        // Ignore clipboard denial in headless browsers
      }
    } catch {
      setErrorMsg("Network error publishing /proof receipt.");
    } finally {
      setIsPublishingProof(false);
    }
  }

  const resolvedShareUrl =
    publishedProofUrl && typeof window !== "undefined"
      ? `${window.location.origin}${publishedProofUrl}`
      : publishedProofUrl || "https://refract-dusky.vercel.app/?tab=payout";

  const xIntentHref = receipt
    ? `https://x.com/intent/tweet?text=${encodeURIComponent(
        receipt.verdict === "VERIFIED"
          ? `Cryptographically verified ${receipt.extracted.detectedAmount ?? "payout"} via Refract DKIM (${receipt.issuerDomain ?? "live DNS"}). ${resolvedShareUrl}`
          : `Caught an F12 payout tamper with Refract DKIM verification (${receipt.reasonCode}). ${resolvedShareUrl}`
      )}`
    : undefined;

  const isPaper = cardSkin === "paper";

  const verdictLabel =
    receipt?.verdict === "VERIFIED"
      ? receipt.verificationOrigin === "DEMO_CRYPTO_KEY"
        ? "VERIFIED BY CRYPTOGRAPHIC DKIM (DEMO KEY)"
        : "VERIFIED BY CRYPTOGRAPHIC DKIM"
      : receipt?.verdict === "REFUTED"
        ? "REFUTED: TAMPERED EMAIL SIGNATURE"
        : "UNVERIFIED (FAIL-CLOSED)";

  const cardSealStyle =
    receipt?.verdict === "VERIFIED"
      ? isPaper
        ? "border-[#0E7A4B]/50 bg-[#0E7A4B]/10 text-[#0B5E3A]"
        : "border-[#2EA06F]/55 bg-[#2EA06F]/12 text-[#6EE7B7]"
      : receipt?.verdict === "REFUTED"
        ? isPaper
          ? "border-[#C8341E]/55 bg-[#C8341E]/10 text-[#A82714]"
          : "border-[#E5484D]/55 bg-[#E5484D]/12 text-[#FCA5A5]"
        : isPaper
          ? "border-black/20 bg-black/[0.04] text-[#454952]"
          : "border-white/20 bg-white/[0.05] text-[#C5C7CE]";

  return (
    <div className="space-y-8">
      {/* Asymmetric 42 / 58 Optical Bench */}
      <div className="grid gap-8 lg:grid-cols-12 lg:items-start lg:gap-0">
        {/* LEFT COLUMN: Ephemeral DKIM Input Aperture */}
        <div className="min-w-0 space-y-5 lg:col-span-5 lg:pr-9">
          <div>
            <h1 className="max-w-[18ch] text-2xl font-semibold tracking-[-0.03em] leading-[1.12] text-[#F3F2EE] [text-wrap:balance] sm:text-[32px]">
              Prove your X or Stripe payout isn&apos;t F12.
            </h1>
            <p className="mt-2.5 max-w-[44ch] text-sm leading-relaxed text-[#8E939E] [text-wrap:pretty]">
              Drop a Gmail <code className="font-mono text-[#D7D9DF]">.eml</code> file. Refract
              verifies RSA DKIM against live DNS in memory, hides your email address, and discards
              the file.
            </p>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-[#8E939E]">
              <span>Raw Email (.eml / .txt &le; 512 KB)</span>
              <button
                type="button"
                onClick={() => setShowRawPaste((p) => !p)}
                className="font-medium text-[#D7D9DF] underline-offset-4 hover:text-white hover:underline"
              >
                {showRawPaste ? "Hide raw paste" : "Paste headers + body"}
              </button>
            </div>

            <div className="flex flex-col gap-2.5">
              <label
                htmlFor="eml-file-upload"
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`flex min-w-0 cursor-pointer items-center justify-between gap-3 rounded-md border border-dashed px-4 py-3.5 transition-colors ${
                  isDragging
                    ? "border-[#F3F2EE] bg-white/[0.04]"
                    : "border-white/[0.15] bg-[#101216] hover:border-white/[0.32]"
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  <UploadCloud className="h-4 w-4 shrink-0 text-[#8E939E]" />
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-[#F3F2EE]">
                      {fileName ? fileName : "Drop .eml payout email or browse"}
                    </div>
                    <div className="truncate font-mono text-xs text-[#8E939E]">
                      Checks _domainkey DNS · zero storage
                    </div>
                  </div>
                </div>
                <span className="shrink-0 rounded border border-white/[0.14] bg-[#090A0D] px-2.5 py-1 font-mono text-xs text-[#D7D9DF]">
                  Select .eml
                </span>
                <input
                  ref={fileInputRef}
                  id="eml-file-upload"
                  type="file"
                  accept=".eml,.txt,message/rfc822"
                  onChange={handleEmlFile}
                  className="sr-only text-base"
                />
              </label>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#A1A5B0]">
                <input
                  type="checkbox"
                  checked={hideExcerpt}
                  onChange={(e) => setHideExcerpt(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-white/[0.2] bg-[#090A0D] accent-[#2EA06F]"
                />
                <span>Hide email excerpt from public receipt (amount + DKIM proof only)</span>
              </label>

              <button
                type="button"
                disabled={isLoading || !emlText.trim()}
                onClick={() => {
                  setOriginalEmlText(emlText);
                  setIsTamperedUpload(false);
                  void runVerifyEmail({ mode: "UPLOAD", emlContent: emlText, hideExcerpt });
                }}
                className="w-full rounded-md bg-[#F3F2EE] px-4 py-2.5 text-xs font-semibold text-[#090A0D] transition-colors hover:bg-white disabled:opacity-45"
              >
                {isLoading ? "Checking DNS..." : "Verify Email Signature ($0)"}
              </button>
            </div>

            {showRawPaste && (
              <textarea
                rows={4}
                value={emlText}
                onChange={(e) => setEmlText(e.target.value)}
                placeholder="Paste complete raw email headers + body from Gmail 'Show original'..."
                className="w-full rounded-md border border-white/[0.14] bg-[#101216] px-3 py-2 font-mono text-base text-[#F3F2EE] placeholder:text-[#8E939E] sm:text-sm"
              />
            )}
          </div>

          {/* 2-Way Anti-F12 Decision-Flip */}
          <div className="space-y-2.5 border-t border-white/[0.08] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#8E939E]">
                Interactive Anti-F12 Decision-Flip ($0)
              </span>
              <div className="flex items-center gap-2">
                <label htmlFor="fake-amount-input" className="text-xs text-[#8E939E]">
                  Fake amount:
                </label>
                <input
                  id="fake-amount-input"
                  type="text"
                  value={fakeAmountInput}
                  onChange={(e) => setFakeAmountInput(e.target.value)}
                  className="w-28 rounded border border-white/[0.14] bg-[#101216] px-2 py-1 font-mono text-base text-[#F3F2EE] sm:text-xs"
                />
              </div>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <button
                type="button"
                disabled={isLoading}
                onClick={() => {
                  setIsTamperedUpload(false);
                  void runVerifyEmail({ mode: "DEMO_VALID" });
                }}
                className={`rounded border px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
                  receipt?.verdict === "VERIFIED"
                    ? "border-[#2EA06F]/60 bg-[#2EA06F]/15 text-[#6EE7B7]"
                    : "border-white/[0.12] bg-[#101216] text-[#D7D9DF] hover:border-white/[0.28]"
                }`}
              >
                Try Valid Demo Payout ($1,240.00)
              </button>
              <button
                type="button"
                disabled={isLoading}
                onClick={() => {
                  setIsTamperedUpload(false);
                  void runVerifyEmail({ mode: "DEMO_TAMPERED", fakeAmount: fakeAmountInput });
                }}
                className={`rounded border px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
                  receipt?.verdict === "REFUTED"
                    ? "border-[#E5484D]/60 bg-[#E5484D]/15 text-[#FCA5A5]"
                    : "border-white/[0.12] bg-[#101216] text-[#D7D9DF] hover:border-[#E5484D]/45"
                }`}
              >
                Simulate F12 Hack ($1,240 -&gt; {fakeAmountInput})
              </button>
            </div>

            {originalEmlText && receipt?.verificationOrigin === "LIVE_DKIM_DNS" && (
              <div>
                {!isTamperedUpload ? (
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={handleTamperUploadedEmail}
                    className="w-full rounded border border-[#E5484D]/45 bg-[#E5484D]/10 px-3 py-1.5 text-xs font-semibold text-[#FCA5A5] hover:bg-[#E5484D]/20 disabled:opacity-50"
                  >
                    Tamper My Email ({receipt.extracted.detectedAmount ?? "Body"} -&gt;{" "}
                    {fakeAmountInput})
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={handleRestoreOriginalEmail}
                    className="w-full rounded border border-[#2EA06F]/45 bg-[#2EA06F]/10 px-3 py-1.5 text-xs font-semibold text-[#6EE7B7] hover:bg-[#2EA06F]/20 disabled:opacity-50"
                  >
                    Restore Original .eml
                  </button>
                )}
              </div>
            )}
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded border border-[#E5484D]/45 bg-[#E5484D]/10 px-3.5 py-2.5 text-xs text-[#FCA5A5]"
            >
              {errorMsg}
            </div>
          )}

          {/* Quiet 3-Step Hairline Footer */}
          <div className="border-t border-white/[0.08] pt-4 font-mono text-xs text-[#8E939E]">
            1. Gmail More -&gt; Download .eml · 2. Live _domainkey RSA · 3. Export X card
          </div>
        </div>

        {/* RIGHT COLUMN: Live Shareable Proof Card Studio */}
        <div className="min-w-0 space-y-4 lg:col-span-7 lg:border-l lg:border-white/[0.09] lg:pl-9">
          {!receipt ? (
            <div className="overflow-hidden rounded-md border border-white/[0.11] bg-[#101216]">
              <div className="prism-seam" />
              <div className="px-6 py-8">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <RefractPrismMark className="h-4 w-4" stroke="#8E939E" />
                    <span className="font-mono text-xs tracking-[0.14em] text-[#8E939E]">
                      REFRACT CERTIFICATE STUDIO
                    </span>
                  </div>
                  <span className="rounded border border-white/[0.12] px-2 py-0.5 font-mono text-xs text-[#8E939E]">
                    AWAITING .EML OR DEMO
                  </span>
                </div>

                <div className="my-7">
                  <div className="font-mono text-4xl font-semibold tracking-[-0.03em] text-[#8E939E] tabular-nums sm:text-[46px]">
                    $1,240.00
                  </div>
                  <p className="mt-2 max-w-[44ch] text-sm text-[#8E939E] [text-wrap:pretty]">
                    Select a demo action on the left or drop your real Gmail{" "}
                    <code className="font-mono text-[#D7D9DF]">.eml</code> to generate a shareable,
                    recipient-redacted DKIM certificate.
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-4 border-t border-dashed border-white/[0.12] pt-4 font-mono text-xs text-[#8E939E]">
                  <span>RSA-2048 _domainkey · Zero storage</span>
                  <span>Skins: Obsidian / Paper</span>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {/* Live Shareable Certificate Card Preview */}
              <section
                className={`overflow-hidden rounded-md border transition-colors ${
                  isPaper
                    ? "border-[#CFCBC2] bg-[#F5F4F0] text-[#121417]"
                    : "border-white/[0.12] bg-[#101216] text-[#F3F2EE]"
                }`}
              >
                {!isPaper && <div className="prism-seam" />}

                <div className="px-6 py-5">
                  {/* Top Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <RefractPrismMark
                        className="h-4 w-4"
                        stroke={isPaper ? "#121417" : "#F3F2EE"}
                      />
                      <span className="text-xs font-semibold tracking-[0.14em]">REFRACT</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-0.5 font-mono text-xs font-semibold ${cardSealStyle}`}
                      >
                        {receipt.verdict === "VERIFIED" ? (
                          <ShieldCheck className="h-3.5 w-3.5" />
                        ) : receipt.verdict === "REFUTED" ? (
                          <ShieldAlert className="h-3.5 w-3.5" />
                        ) : (
                          <ShieldQuestion className="h-3.5 w-3.5" />
                        )}
                        {verdictLabel}
                      </span>
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-xs ${
                          isPaper
                            ? "border-black/15 text-[#454952]"
                            : "border-white/[0.12] bg-[#090A0D] text-[#A1A5B0]"
                        }`}
                      >
                        {receipt.reasonCode}
                      </span>
                    </div>
                  </div>

                  {/* Hero Monetary Figure */}
                  <div className="my-5">
                    {receipt.extracted.detectedAmount ? (
                      <div className="font-mono text-4xl font-semibold tracking-[-0.03em] tabular-nums sm:text-[46px]">
                        {receipt.verdict === "REFUTED" ? (
                          <span className="f12-hatch">{receipt.extracted.detectedAmount}</span>
                        ) : (
                          receipt.extracted.detectedAmount
                        )}
                      </div>
                    ) : (
                      <div className="text-xl font-semibold">{receipt.humanHeadline}</div>
                    )}

                    <div
                      className={`mt-1.5 text-sm font-medium ${
                        isPaper ? "text-[#2A2E37]" : "text-[#D7D9DF]"
                      }`}
                    >
                      {receipt.verdict === "REFUTED"
                        ? receipt.humanHeadline
                        : `${receipt.issuerLabel ?? receipt.issuerDomain ?? "Trusted Issuer"} · ${receipt.extracted.subject ?? "Payout Confirmation"}`}
                    </div>

                    <div
                      className={`mt-1 flex flex-wrap items-center gap-2 text-xs ${
                        isPaper ? "text-[#575C66]" : "text-[#8E939E]"
                      }`}
                    >
                      <Lock className="h-3 w-3" />
                      <span>
                        Recipient hidden (PII redacted) ·{" "}
                        {receipt.verificationOrigin === "DEMO_CRYPTO_KEY"
                          ? "Interactive Demo Key"
                          : `Live ${receipt.issuerDomain ?? "DNS"} DKIM`}
                      </span>
                    </div>
                  </div>

                  {/* 3 Inline Check Pills */}
                  <div className="flex flex-wrap gap-4 border-y border-white/[0.08] py-2.5 text-xs">
                    {[
                      { label: "RSA DNS Sig (b=)", ok: receipt.checks.signatureValid },
                      { label: "Body Hash (bh=)", ok: receipt.checks.bodyHashMatch },
                      { label: "From Align", ok: receipt.checks.fromAligned },
                    ].map((item) => (
                      <span
                        key={item.label}
                        className={`inline-flex items-center gap-1.5 font-mono ${
                          item.ok
                            ? isPaper
                              ? "text-[#0E7A4B]"
                              : "text-[#6EE7B7]"
                            : isPaper
                              ? "text-[#C8341E]"
                              : "text-[#FCA5A5]"
                        }`}
                      >
                        {item.ok ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        {item.label}
                      </span>
                    ))}
                  </div>

                  {/* Perforated Receipt Stub + Scannable QR */}
                  <div
                    className={`mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-dashed pt-4 ${
                      isPaper ? "border-[#C5C0B6]" : "border-white/[0.14]"
                    }`}
                  >
                    <div
                      className={`space-y-1 font-mono text-xs tabular-nums ${
                        isPaper ? "text-[#454952]" : "text-[#8E939E]"
                      }`}
                    >
                      <div>
                        {receipt.finneyAnchor
                          ? `Finney #${receipt.finneyAnchor.blockNumber}`
                          : "No block reference"}{" "}
                        · {receipt.extracted.sentDateUtc ?? "UTC Verified"}
                      </div>
                      <div>SHA-256: {receipt.hashes.receiptHash.slice(0, 20)}...</div>
                    </div>

                    <div className="flex items-center gap-3">
                      <div
                        className={`text-right font-mono text-xs ${
                          isPaper ? "text-[#454952]" : "text-[#8E939E]"
                        }`}
                      >
                        <div>
                          {publishedProofUrl
                            ? "Scan to verify"
                            : "Open demo (publish for /proof QR)"}
                        </div>
                        <div className={isPaper ? "text-[#121417]" : "text-[#D7D9DF]"}>
                          {publishedProofUrl ?? "/?tab=payout"}
                        </div>
                      </div>
                      <QrCodeSvg
                        value={resolvedShareUrl}
                        size={52}
                        fgColor={isPaper ? "#121417" : "#F3F2EE"}
                        bgColor={isPaper ? "#FFFFFF" : "#090A0D"}
                        label="Verify DKIM proof QR"
                      />
                    </div>
                  </div>
                </div>
              </section>

              {/* Export & Skin Studio Toolbar */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="inline-flex rounded border border-white/[0.12] bg-[#101216] p-0.5 text-xs">
                  {(["obsidian", "paper"] as const).map((skin) => (
                    <button
                      key={skin}
                      type="button"
                      onClick={() => setCardSkin(skin)}
                      className={`rounded px-2.5 py-1 font-medium capitalize transition-colors ${
                        cardSkin === skin
                          ? "bg-[#F3F2EE] text-[#090A0D]"
                          : "text-[#8E939E] hover:text-[#F3F2EE]"
                      }`}
                    >
                      {skin}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isPublishingProof || !proofSignature}
                    onClick={() => void handlePublishProofLink()}
                    className="inline-flex items-center gap-1.5 rounded border border-white/[0.14] bg-[#101216] px-3 py-1.5 text-xs font-medium text-[#D7D9DF] hover:border-white/[0.28] disabled:opacity-45"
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
                      className="inline-flex items-center gap-1 rounded border border-[#2EA06F]/45 bg-[#2EA06F]/10 px-2.5 py-1.5 font-mono text-xs text-[#6EE7B7]"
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
                    onClick={() => setCardOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded bg-[#F3F2EE] px-3.5 py-1.5 text-xs font-semibold text-[#090A0D] hover:bg-white"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    Proof Card (PNG)
                  </button>

                  {xIntentHref && (
                    <a
                      href={xIntentHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded border border-white/[0.14] bg-[#101216] px-3 py-1.5 text-xs font-medium text-[#F3F2EE] hover:border-white/[0.3]"
                    >
                      Post to X -&gt;
                    </a>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Expandable 6-Point Cryptographic Details + Supported Domains */}
      {receipt && (
        <section className="rounded-md border border-white/[0.09] bg-[#101216]">
          <button
            type="button"
            onClick={() => setShowChecksDetail((p) => !p)}
            className="flex w-full items-center justify-between gap-3 px-5 py-3 text-left hover:bg-white/[0.02]"
          >
            <span className="text-xs font-semibold tracking-wide text-[#F3F2EE]">
              6-Point Cryptographic Inspection &amp; Redacted Body Excerpt
            </span>
            {showChecksDetail ? (
              <ChevronUp className="h-4 w-4 text-[#8E939E]" />
            ) : (
              <ChevronDown className="h-4 w-4 text-[#8E939E]" />
            )}
          </button>

          {showChecksDetail && (
            <div className="grid gap-6 border-t border-white/[0.08] p-5 lg:grid-cols-12">
              <div className="space-y-3 lg:col-span-6">
                <p className="max-w-[52ch] text-xs leading-relaxed text-[#A1A5B0] [text-wrap:pretty]">
                  {receipt.humanExplanation}
                </p>
                {receipt.extracted.redactedExcerpt && (
                  <p className="max-w-[52ch] border-y border-white/[0.08] py-2.5 font-mono text-xs leading-relaxed text-[#D7D9DF]">
                    {receipt.extracted.redactedExcerpt}
                  </p>
                )}
              </div>

              <div className="space-y-2 border-t border-white/[0.08] pt-4 lg:col-span-6 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
                <ul className="space-y-1.5 text-xs">
                  {[
                    { label: "Trusted Payout Allowlist", ok: receipt.checks.trustedIssuer },
                    { label: "SHA-256 Body Hash (bh=)", ok: receipt.checks.bodyHashMatch },
                    { label: "RSA DNS Public Key Signature (b=)", ok: receipt.checks.signatureValid },
                    { label: "From <-> d= Domain Alignment", ok: receipt.checks.fromAligned },
                    { label: "From & Subject Signed in h=", ok: receipt.checks.requiredHeadersSigned },
                    { label: "Rejects Partial Body Length (no l=)", ok: receipt.checks.noBodyLengthTag },
                  ].map((c) => (
                    <li key={c.label} className="flex items-center justify-between gap-2">
                      <span className="text-[#C5C7CE]">{c.label}</span>
                      <span
                        className={`inline-flex items-center gap-1 font-mono font-semibold ${
                          c.ok ? "text-[#6EE7B7]" : "text-[#FCA5A5]"
                        }`}
                      >
                        {c.ok ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        {c.ok ? "PASS" : "FAIL"}
                      </span>
                    </li>
                  ))}
                </ul>

                {!receipt.checks.bodyHashMatch &&
                  receipt.hashes.claimedBodyHash &&
                  receipt.hashes.computedBodyHash && (
                    <div className="mt-2.5 space-y-1 border-t border-[#E5484D]/35 pt-2.5 font-mono text-xs break-all">
                      <div className="text-[#6EE7B7]">
                        Signed bh=: {receipt.hashes.claimedBodyHash}
                      </div>
                      <div className="text-[#FCA5A5]">
                        Actual bh=: {receipt.hashes.computedBodyHash}
                      </div>
                    </div>
                  )}
              </div>
            </div>
          )}
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-white/[0.08] pt-4 text-xs">
        <span className="text-[#8E939E]">Supported DKIM Issuers:</span>
        {SUPPORTED_DOMAINS.map((domain) => (
          <span
            key={domain}
            className="rounded border border-white/[0.1] bg-[#101216] px-2 py-0.5 font-mono text-xs text-[#C5C7CE]"
          >
            {domain}
          </span>
        ))}
      </div>

      {receipt && (
        <EmailProofCardModal
          open={cardOpen}
          onClose={() => setCardOpen(false)}
          receipt={receipt}
          shareProofUrl={
            publishedProofUrl && typeof window !== "undefined"
              ? `${window.location.origin}${publishedProofUrl}`
              : publishedProofUrl
          }
          initialSkin={cardSkin}
        />
      )}
    </div>
  );
}
