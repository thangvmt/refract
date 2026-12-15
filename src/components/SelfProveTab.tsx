"use client";

import { type ChangeEvent, useState } from "react";
import {
  CheckCircle2,
  FileUp,
  Lock,
  MailCheck,
  Share2,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  Sparkles,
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
  const [showRawPaste, setShowRawPaste] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<EmailProofReceipt | null>(null);
  const [cardOpen, setCardOpen] = useState(false);
  const [fakeAmountInput, setFakeAmountInput] = useState("$12,400.00");

  async function runVerifyEmail(payload: {
    mode: "UPLOAD" | "DEMO_VALID" | "DEMO_TAMPERED";
    emlContent?: string;
    fakeAmount?: string;
  }) {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { receipt?: EmailProofReceipt; error?: string };
      if (!res.ok || !data.receipt) {
        setErrorMsg(data.error ?? "Email verification failed.");
        return;
      }
      setReceipt(data.receipt);
    } catch {
      setErrorMsg("Network error calling /api/verify-email.");
    } finally {
      setIsLoading(false);
    }
  }

  function handleEmlFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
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

  const verdictStyle =
    receipt?.verdict === "VERIFIED"
      ? {
          border: "border-emerald-500/50 bg-emerald-500/[0.05]",
          badge: "border-emerald-500/50 bg-emerald-500/15 text-emerald-300",
          label:
            receipt.verificationOrigin === "DEMO_CRYPTO_KEY"
              ? "VERIFIED BY CRYPTOGRAPHIC DKIM (DEMO KEY)"
              : "VERIFIED BY CRYPTOGRAPHIC DKIM",
        }
      : receipt?.verdict === "REFUTED"
        ? {
            border: "border-rose-500/50 bg-rose-500/[0.05]",
            badge: "border-rose-500/50 bg-rose-500/15 text-rose-300",
            label: "REFUTED — TAMPERED EMAIL",
          }
        : {
            border: "border-slate-500/50 bg-slate-500/[0.05]",
            badge: "border-slate-500/50 bg-slate-500/15 text-slate-200",
            label: "UNVERIFIED (FAIL-CLOSED)",
          };

  return (
    <div className="space-y-6">
      {/* Hero + Direct Upload Card */}
      <section className="rounded-lg border border-[#242834] bg-[#101218] p-5 sm:p-6">
        <div className="max-w-3xl">
          <h1 className="text-xl font-bold tracking-tight text-white [text-wrap:balance] sm:text-2xl">
            Prove your X Revenue Share, Stripe payout, or exchange email isn&apos;t F12
          </h1>
          <p className="mt-2 max-w-[70ch] text-sm leading-relaxed text-zinc-300 [text-wrap:pretty]">
            Stop arguing over edited screenshots. Upload your raw email file and Refract checks the
            sender&apos;s cryptographic RSA signature directly against live DNS records while hiding
            your personal email address.
          </p>
        </div>

        {/* 3 simple steps */}
        <div className="mt-4 grid gap-2.5 sm:grid-cols-3">
          <div className="rounded border border-[#242834] bg-[#090b0f] px-3.5 py-2.5">
            <div className="font-mono text-xs font-semibold text-emerald-300">
              STEP 1 · DOWNLOAD
            </div>
            <p className="mt-1 text-xs text-zinc-300">
              In Gmail, open your payout email → click <span className="font-mono text-zinc-100">⋮ → Download message (.eml)</span>.
            </p>
          </div>
          <div className="rounded border border-[#242834] bg-[#090b0f] px-3.5 py-2.5">
            <div className="font-mono text-xs font-semibold text-emerald-300">
              STEP 2 · VERIFY RSA
            </div>
            <p className="mt-1 text-xs text-zinc-300">
              Refract verifies the DKIM signature against live <span className="font-mono text-zinc-100">_domainkey</span> DNS ($0).
            </p>
          </div>
          <div className="rounded border border-[#242834] bg-[#090b0f] px-3.5 py-2.5">
            <div className="font-mono text-xs font-semibold text-emerald-300">
              STEP 3 · SHARE PROOF
            </div>
            <p className="mt-1 text-xs text-zinc-300">
              Download a 1200×675 Proof Card with your email address auto-redacted.
            </p>
          </div>
        </div>

        {/* File Picker + Raw Paste */}
        <div className="mt-5 border-t border-[#242834] pt-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <label
                htmlFor="eml-file-upload"
                className="flex items-center gap-2 text-sm font-semibold text-white"
              >
                <FileUp className="h-4 w-4 text-emerald-400" />
                Upload Raw Email (.eml &le; 512 KB)
              </label>
              <p className="mt-0.5 text-xs text-zinc-400">
                {fileName ? `Selected: ${fileName}` : "Processed in RAM only — never saved to disk or database."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowRawPaste((p) => !p)}
              className="self-start text-xs font-medium text-emerald-300 hover:underline sm:self-center"
            >
              {showRawPaste ? "Hide raw paste box" : "Or paste raw email source"}
            </button>
          </div>

          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
            <input
              id="eml-file-upload"
              type="file"
              accept=".eml,.txt,message/rfc822"
              onChange={handleEmlFile}
              className="block w-full rounded border border-[#2c313f] bg-[#101218] px-3 py-2 text-base text-zinc-200 file:mr-3 file:rounded file:border-0 file:bg-zinc-800 file:px-3 file:py-1 file:text-xs file:font-semibold file:text-zinc-100 sm:text-sm"
            />
            <button
              type="button"
              disabled={isLoading || !emlText.trim()}
              onClick={() => {
                setOriginalEmlText(emlText);
                setIsTamperedUpload(false);
                void runVerifyEmail({ mode: "UPLOAD", emlContent: emlText });
              }}
              className="shrink-0 rounded bg-emerald-800 px-4 py-2.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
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
                className="w-full rounded border border-[#2c313f] bg-[#101218] px-3 py-2 font-mono text-base text-zinc-100 placeholder:text-zinc-400 sm:text-sm"
              />
            </div>
          )}
        </div>

        {/* Interactive Demo Strip */}
        <div className="mt-4 flex flex-col gap-3 border-t border-[#242834] pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-zinc-300">
              <Sparkles className="h-3.5 w-3.5 text-amber-300" />
              Test interactive anti-F12 demo ($0):
            </span>
            <button
              type="button"
              disabled={isLoading}
              onClick={() => {
                setIsTamperedUpload(false);
                void runVerifyEmail({ mode: "DEMO_VALID" });
              }}
              className="rounded border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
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
              className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
            >
              Simulate F12 Hack ($1,240 → {fakeAmountInput})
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
              className="w-32 rounded border border-[#2c313f] bg-[#090b0f] px-2.5 py-1 font-mono text-base text-zinc-100 sm:text-sm"
            />
          </div>
        </div>

        {errorMsg && (
          <div
            role="alert"
            className="mt-4 rounded border border-rose-500/50 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200"
          >
            {errorMsg}
          </div>
        )}
      </section>

      {/* Verdict Output */}
      {receipt && (
        <section className={`rounded-lg border p-5 sm:p-6 ${verdictStyle.border}`}>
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
                <span className="rounded border border-[#2c313f] bg-[#090b0f] px-2 py-0.5 font-mono text-[11px] text-zinc-300">
                  {receipt.reasonCode}
                </span>
                {receipt.finneyAnchor && (
                  <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300 tabular-nums">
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
                    Tamper My Email ({receipt.extracted.detectedAmount ?? "Body"} → {fakeAmountInput})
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
                onClick={() => setCardOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Share2 className="h-3.5 w-3.5" />
                Proof Card (PNG)
              </button>
            </div>
          </div>

          <div className="mt-5 grid gap-5 border-t border-[#242834] pt-5 lg:grid-cols-12">
            {/* Extracted Payout Summary */}
            <div className="lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-semibold text-zinc-300">
                  EXTRACTED PAYOUT DETAILS (PII REDACTED)
                </span>
                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-300">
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

              <dl className="mt-3 space-y-2 border-t border-[#242834] pt-3 text-xs">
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
                <div className="mt-3 border-t border-[#242834] pt-3">
                  <div className="text-xs text-zinc-400">Redacted Body Excerpt</div>
                  <p className="mt-1 max-w-[70ch] font-mono text-xs leading-relaxed text-zinc-300">
                    {receipt.extracted.redactedExcerpt}
                  </p>
                </div>
              )}
            </div>

            {/* Cryptographic Verification Ledger */}
            <div className="border-t border-[#242834] pt-4 lg:border-l lg:border-t-0 lg:pl-5 lg:pt-0 lg:col-span-5">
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
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-emerald-300">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        PASS
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-rose-300">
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
                  <div className="mt-3 space-y-1 border-t border-rose-500/30 pt-2.5 font-mono text-[11px] break-all">
                    <div className="text-emerald-300">
                      Signed bh= (from issuer): {receipt.hashes.claimedBodyHash}
                    </div>
                    <div className="text-rose-300">
                      Actual bh= (after edit): {receipt.hashes.computedBodyHash}
                    </div>
                  </div>
                )}

              <div className="mt-3 border-t border-[#242834] pt-2.5 font-mono text-[11px] text-zinc-400 break-all">
                Receipt Hash: {receipt.hashes.receiptHash.slice(0, 32)}...
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Supported Domains Strip */}
      <section className="rounded-lg border border-[#242834] bg-[#101218] px-5 py-4">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-zinc-300">Supported Trusted DKIM Domains:</span>
          {SUPPORTED_DOMAINS.map((domain) => (
            <span
              key={domain}
              className="rounded border border-[#2c313f] bg-[#090b0f] px-2 py-0.5 font-mono text-[11px] text-zinc-200"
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
        />
      )}
    </div>
  );
}
