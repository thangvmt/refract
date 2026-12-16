"use client";

import { type ChangeEvent, type DragEvent, useRef, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileUp,
  Lock,
  MailCheck,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  Sparkles,
  UploadCloud,
  XCircle,
} from "lucide-react";
import type { EmailProofReceipt } from "@/lib/dkim-verify";
import { EmailProofCardModal } from "./EmailProofCardModal";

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

export function SelfProveTab() {
  const [emlText, setEmlText] = useState("");
  const [originalEmlText, setOriginalEmlText] = useState<string | null>(null);
  const [isTamperedUpload, setIsTamperedUpload] = useState(false);
  const [fileName, setFileName] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [showRawPaste, setShowRawPaste] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<EmailProofReceipt | null>(null);
  const [proofSignature, setProofSignature] = useState<string | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [fakeAmountInput, setFakeAmountInput] = useState("$12,400.00");
  const [publishedProofUrl, setPublishedProofUrl] = useState<string | null>(null);
  const [isPublishingProof, setIsPublishingProof] = useState(false);
  const [copiedProofUrl, setCopiedProofUrl] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function runVerifyEmail(payload: {
    mode: "UPLOAD" | "DEMO_VALID" | "DEMO_TAMPERED";
    emlContent?: string;
    fakeAmount?: string;
  }) {
    setIsLoading(true);
    setErrorMsg(null);
    setPublishedProofUrl(null);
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
        void runVerifyEmail({ mode: "UPLOAD", emlContent: text });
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
    void runVerifyEmail({ mode: "UPLOAD", emlContent: mutated });
  }

  function handleRestoreOriginalEmail() {
    if (!originalEmlText) return;
    setIsTamperedUpload(false);
    void runVerifyEmail({ mode: "UPLOAD", emlContent: originalEmlText });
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
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) {
        setErrorMsg(data.error ?? "Could not publish public /proof link.");
        return;
      }
      const fullUrl =
        typeof window !== "undefined" ? `${window.location.origin}${data.url}` : data.url;
      setPublishedProofUrl(data.url);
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

  const verdictStyle =
    receipt?.verdict === "VERIFIED"
      ? {
          border: "border-emerald-500/45 bg-emerald-500/[0.04]",
          badge: "border-emerald-500/50 bg-emerald-500/15 text-emerald-300",
          label:
            receipt.verificationOrigin === "DEMO_CRYPTO_KEY"
              ? "VERIFIED BY CRYPTOGRAPHIC DKIM (DEMO KEY)"
              : "VERIFIED BY CRYPTOGRAPHIC DKIM",
        }
      : receipt?.verdict === "REFUTED"
        ? {
            border: "border-rose-500/45 bg-rose-500/[0.04]",
            badge: "border-rose-500/50 bg-rose-500/15 text-rose-300",
            label: "REFUTED: TAMPERED EMAIL SIGNATURE",
          }
        : {
            border: "border-slate-500/45 bg-slate-500/[0.04]",
            badge: "border-slate-500/50 bg-slate-500/15 text-slate-200",
            label: "UNVERIFIED (FAIL-CLOSED)",
          };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-white/[0.08] bg-[#0d1118] p-5 sm:p-6">
        <div className="max-w-3xl">
          <div className="inline-flex items-center gap-1.5 rounded border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-300">
            RFC 6376 CRYPTOGRAPHIC SELF-PROOF · EPHEMERAL VERIFY
          </div>
          <h1 className="mt-2.5 text-xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-2xl">
            Prove your X Revenue Share, Stripe payout, or exchange email isn&apos;t F12
          </h1>
          <p className="mt-1.5 max-w-[60ch] text-sm leading-relaxed text-zinc-300 [text-wrap:pretty]">
            Upload your .eml file and /api/verify-email verifies the RSA DKIM signature in ephemeral
            server memory against live DNS records, then immediately discards the raw email. DKIM
            proves authentic email content (not F12 edits), not bank settlement.
          </p>
        </div>

        <div className="mt-5 grid gap-4 border-t border-white/[0.08] pt-4 sm:grid-cols-3">
          <div className="min-w-0">
            <div className="font-mono text-xs font-semibold text-emerald-300">
              STEP 1 · DOWNLOAD
            </div>
            <p className="mt-1 text-xs text-zinc-300">
              In Gmail, open your payout email and click <span className="font-mono text-zinc-100">More -&gt; Download message (.eml)</span>.
            </p>
          </div>
          <div className="min-w-0">
            <div className="font-mono text-xs font-semibold text-emerald-300">
              STEP 2 · EPHEMERAL RSA CHECK
            </div>
            <p className="mt-1 text-xs text-zinc-300">
              Server verifies DKIM <span className="font-mono text-zinc-100">bh=</span> and <span className="font-mono text-zinc-100">_domainkey</span> DNS ($0), strips recipient PII, and drops the .eml.
            </p>
          </div>
          <div className="min-w-0">
            <div className="font-mono text-xs font-semibold text-emerald-300">
              STEP 3 · PUBLISH SIGNED PROOF
            </div>
            <p className="mt-1 text-xs text-zinc-300">
              Publish a server-signed <span className="font-mono text-zinc-100">/proof/&lt;id&gt;</span> link (Finney block timestamped) or export a 1200x675 PNG.
            </p>
          </div>
        </div>

        <div className="mt-5 border-t border-white/[0.08] pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
              <FileUp className="h-4 w-4 text-emerald-400" />
              Raw Email Upload (.eml / .txt &le; 512 KB)
            </span>
            <button
              type="button"
              onClick={() => setShowRawPaste((p) => !p)}
              className="text-xs font-medium text-emerald-300 hover:underline"
            >
              {showRawPaste ? "Hide raw source paste" : "Or paste raw email headers + body"}
            </button>
          </div>

          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-stretch">
            <label
              htmlFor="eml-file-upload"
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`flex w-full max-w-full min-w-0 flex-1 cursor-pointer items-center justify-between gap-3 overflow-hidden rounded-lg border border-dashed px-4 py-3.5 transition-colors ${
                isDragging
                  ? "border-emerald-400 bg-emerald-500/10"
                  : "border-white/[0.14] bg-[#07090d] hover:border-emerald-500/50 hover:bg-[#0a0e16]"
              }`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-emerald-500/35 bg-emerald-500/10 text-emerald-300">
                  <UploadCloud className="h-4 w-4" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-zinc-100">
                    {fileName ? fileName : "Drop .eml payout email here or click to browse"}
                  </div>
                  <div className="truncate font-mono text-xs text-zinc-400">
                    {fileName
                      ? "Ephemeral server verify · recipient PII redacted · raw .eml discarded"
                      : "Checks live _domainkey DNS · raw .eml is never stored"}
                  </div>
                </div>
              </div>
              <span className="shrink-0 rounded border border-white/[0.12] bg-[#131823] px-2.5 py-1 font-mono text-xs font-semibold text-zinc-200">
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

            <button
              type="button"
              disabled={isLoading || !emlText.trim()}
              onClick={() => {
                setOriginalEmlText(emlText);
                setIsTamperedUpload(false);
                void runVerifyEmail({ mode: "UPLOAD", emlContent: emlText });
              }}
              className="shrink-0 rounded-lg bg-emerald-800 px-5 py-3 text-xs font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50"
            >
              {isLoading ? "Checking DNS..." : "Verify Email Signature ($0)"}
            </button>
          </div>

          {showRawPaste && (
            <div className="mt-3">
              <textarea
                rows={5}
                value={emlText}
                onChange={(e) => setEmlText(e.target.value)}
                placeholder="Paste complete raw email headers + body from Gmail 'Show original'..."
                className="w-full rounded-lg border border-white/[0.12] bg-[#07090d] px-3 py-2.5 font-mono text-base text-zinc-100 placeholder:text-zinc-400 sm:text-sm"
              />
            </div>
          )}
        </div>

        <div className="mt-5 flex flex-col gap-3 border-t border-white/[0.08] pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              1-Click Anti-F12 Decision-Flip ($0):
            </span>
            <button
              type="button"
              disabled={isLoading}
              onClick={() => {
                setIsTamperedUpload(false);
                void runVerifyEmail({ mode: "DEMO_VALID" });
              }}
              className="rounded-md border border-emerald-500/45 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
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
              className="rounded-md border border-rose-500/45 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
            >
              Simulate F12 Hack ($1,240 -&gt; {fakeAmountInput})
            </button>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="fake-amount-input" className="text-xs text-zinc-400">
              Fake edit amount:
            </label>
            <input
              id="fake-amount-input"
              type="text"
              value={fakeAmountInput}
              onChange={(e) => setFakeAmountInput(e.target.value)}
              className="w-32 rounded-md border border-white/[0.12] bg-[#07090d] px-2.5 py-1 font-mono text-base text-zinc-100 sm:text-sm"
            />
          </div>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-rose-500/50 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200"
          >
            {errorMsg}
          </div>
        )}
      </section>

      {receipt && (
        <section className={`rounded-xl border p-5 sm:p-6 ${verdictStyle.border}`}>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-xs font-bold ${verdictStyle.badge}`}
                >
                  {receipt.verdict === "VERIFIED" ? (
                    <ShieldCheck className="h-3.5 w-3.5" />
                  ) : receipt.verdict === "REFUTED" ? (
                    <ShieldAlert className="h-3.5 w-3.5" />
                  ) : (
                    <ShieldQuestion className="h-3.5 w-3.5" />
                  )}
                  {verdictStyle.label}
                </span>
                <span className="rounded border border-white/[0.1] bg-[#07090d] px-2 py-0.5 font-mono text-xs text-zinc-300">
                  {receipt.reasonCode}
                </span>
                {receipt.finneyAnchor && (
                  <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-xs text-emerald-300 tabular-nums">
                    Finney #{receipt.finneyAnchor.blockNumber}
                  </span>
                )}
              </div>

              <h2 className="mt-3 text-lg font-bold text-white">{receipt.humanHeadline}</h2>
              <p className="mt-1.5 max-w-[70ch] text-sm leading-relaxed text-zinc-200 [text-wrap:pretty]">
                {receipt.humanExplanation}
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {originalEmlText && receipt.verificationOrigin === "LIVE_DKIM_DNS" && (
                !isTamperedUpload ? (
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={handleTamperUploadedEmail}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/50 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                  >
                    Tamper My Email ({receipt.extracted.detectedAmount ?? "Body"} -&gt; {fakeAmountInput})
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isLoading}
                    onClick={handleRestoreOriginalEmail}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
                  >
                    Restore Original .eml
                  </button>
                )
              )}
              <button
                type="button"
                disabled={isPublishingProof}
                onClick={() => void handlePublishProofLink()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#07090d] px-3 py-2 text-xs font-semibold text-zinc-100 hover:border-emerald-500/50 disabled:opacity-50"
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
                onClick={() => setCardOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Share2 className="h-3.5 w-3.5" />
                Proof Card (PNG)
              </button>
            </div>
          </div>

          <div className="mt-5 grid gap-5 border-t border-white/[0.08] pt-5 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-zinc-300">
                  EXTRACTED PAYOUT DETAILS (PII REDACTED)
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-xs text-emerald-300">
                  <Lock className="h-3 w-3" />
                  Recipient hidden
                </span>
              </div>

              {receipt.extracted.detectedAmount && (
                <div className="mt-3">
                  <div className="text-xs text-zinc-400">Detected Amount</div>
                  <div
                    className={`font-mono text-2xl font-bold tabular-nums ${
                      receipt.verdict === "VERIFIED" ? "text-emerald-300" : "text-rose-300"
                    }`}
                  >
                    {receipt.extracted.detectedAmount}
                  </div>
                </div>
              )}

              <dl className="mt-3 space-y-2 border-t border-white/[0.08] pt-3 text-xs">
                <div className="flex justify-between gap-3">
                  <dt className="text-zinc-400">Trusted Issuer</dt>
                  <dd className="font-mono text-zinc-100">
                    {receipt.issuerLabel ?? receipt.issuerDomain ?? "Unknown"}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-zinc-400">Subject</dt>
                  <dd className="text-right font-medium text-zinc-100">
                    {receipt.extracted.subject ?? "N/A"}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-zinc-400">Sent Timestamp (UTC)</dt>
                  <dd className="font-mono text-zinc-200 tabular-nums">
                    {receipt.extracted.sentDateUtc ?? "N/A"}
                  </dd>
                </div>
              </dl>

              {receipt.extracted.redactedExcerpt && (
                <div className="mt-3 border-t border-white/[0.08] pt-3">
                  <div className="text-xs text-zinc-400">Redacted Body Excerpt</div>
                  <p className="mt-1 max-w-[70ch] font-mono text-xs leading-relaxed text-zinc-300">
                    {receipt.extracted.redactedExcerpt}
                  </p>
                </div>
              )}
            </div>

            <div className="border-t border-white/[0.08] pt-4 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0 lg:col-span-5">
              <div className="flex items-center gap-1.5 font-mono text-xs font-semibold text-zinc-300">
                <MailCheck className="h-3.5 w-3.5 text-emerald-400" />
                CRYPTOGRAPHIC CHECKS
              </div>
              <ul className="mt-3 space-y-2 text-xs">
                {[
                  { label: "Trusted Payout Allowlist", ok: receipt.checks.trustedIssuer },
                  { label: "SHA-256 Body Hash (bh=)", ok: receipt.checks.bodyHashMatch },
                  { label: "RSA DNS Public Key Signature (b=)", ok: receipt.checks.signatureValid },
                  { label: "From <-> d= Domain Alignment", ok: receipt.checks.fromAligned },
                  { label: "From & Subject Signed in h=", ok: receipt.checks.requiredHeadersSigned },
                  { label: "Rejects Partial Body Length (no l=)", ok: receipt.checks.noBodyLengthTag },
                ].map((c) => (
                  <li key={c.label} className="flex items-center justify-between gap-2">
                    <span className="text-zinc-300">{c.label}</span>
                    {c.ok ? (
                      <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        PASS
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-rose-300">
                        <XCircle className="h-3.5 w-3.5" />
                        FAIL
                      </span>
                    )}
                  </li>
                ))}
              </ul>

              {!receipt.checks.bodyHashMatch &&
                receipt.hashes.claimedBodyHash &&
                receipt.hashes.computedBodyHash && (
                  <div className="mt-3 space-y-1 border-t border-rose-500/30 pt-2.5 font-mono text-xs break-all">
                    <div className="text-emerald-300">
                      Signed bh= (from issuer): {receipt.hashes.claimedBodyHash}
                    </div>
                    <div className="text-rose-300">
                      Actual bh= (after edit): {receipt.hashes.computedBodyHash}
                    </div>
                  </div>
                )}

              <div className="mt-3 border-t border-white/[0.08] pt-2.5 font-mono text-xs text-zinc-400 break-all">
                Receipt Hash: {receipt.hashes.receiptHash.slice(0, 32)}...
              </div>
            </div>
          </div>
        </section>
      )}

      <section className="rounded-xl border border-white/[0.08] bg-[#0d1118] px-5 py-4">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-zinc-300">Supported Trusted DKIM Domains:</span>
          {SUPPORTED_DOMAINS.map((domain) => (
            <span
              key={domain}
              className="rounded border border-white/[0.1] bg-[#07090d] px-2 py-0.5 font-mono text-xs text-zinc-200"
            >
              {domain}
            </span>
          ))}
        </div>
      </section>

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
        />
      )}
    </div>
  );
}
