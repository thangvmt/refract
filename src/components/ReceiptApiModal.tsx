"use client";

import { useState } from "react";
import { Check, Code2, Copy, X } from "lucide-react";
import type { ProofReceipt } from "@/lib/schemas";
import type { SnapshotScenarioId } from "./types";

interface ReceiptApiModalProps {
  open: boolean;
  onClose: () => void;
  receipt: ProofReceipt;
  activeScenarioId: SnapshotScenarioId;
}

export function ReceiptApiModal({
  open,
  onClose,
  receipt,
  activeScenarioId,
}: ReceiptApiModalProps) {
  const [copiedTarget, setCopiedTarget] = useState<"json" | "snapshotCurl" | "liveCurl" | null>(
    null
  );

  if (!open) return null;

  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://refract-dusky.vercel.app";

  const snapshotCurl = `curl -sS -X POST "${origin}/api/verify" \\
  -H "Content-Type: application/json" \\
  -d '{"mode":"SNAPSHOT","snapshotId":"${activeScenarioId}"}'`;

  const liveCurl = `curl -sS -X POST "${origin}/api/verify" \\
  -H "Content-Type: application/json" \\
  -H "x-judge-token: <YOUR_JUDGE_TOKEN>" \\
  -d '{"mode":"LIVE","claimText":"Binance will remove and cease trading on spot pairs at 2025-12-12 03:00 (UTC): CHR/BTC."}'`;

  const formattedJson = JSON.stringify(receipt, null, 2);

  const handleCopy = async (
    text: string,
    target: "json" | "snapshotCurl" | "liveCurl"
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(target);
      setTimeout(() => setCopiedTarget(null), 1800);
    } catch {
      setCopiedTarget(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Proof Receipt JSON and API"
    >
      <div className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-md border border-white/[0.14] bg-[#101216]">
        <div className="prism-seam" />
        <div className="flex items-center justify-between border-b border-white/[0.09] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <Code2 className="h-4 w-4 text-[#F3F2EE]" />
            <h2 className="text-sm font-semibold text-[#F3F2EE]">
              Machine-Readable Proof Receipt &amp; POST /api/verify
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            aria-label="Close API modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto p-5">
          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-mono text-xs uppercase tracking-wider text-zinc-300">
                1. Zero-Cost Snapshot Replay (curl)
              </span>
              <button
                type="button"
                onClick={() => handleCopy(snapshotCurl, "snapshotCurl")}
                className="inline-flex items-center gap-1 rounded border border-[#2e313a] px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
              >
                {copiedTarget === "snapshotCurl" ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto rounded border border-white/[0.1] bg-[#090A0D] p-3 font-mono text-xs text-[#6EE7B7]">
              {snapshotCurl}
            </pre>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-mono text-xs uppercase tracking-wider text-zinc-300">
                2. Live Bittensor Pipeline Endpoint (curl)
              </span>
              <button
                type="button"
                onClick={() => handleCopy(liveCurl, "liveCurl")}
                className="inline-flex items-center gap-1 rounded border border-[#2e313a] px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
              >
                {copiedTarget === "liveCurl" ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy
                  </>
                )}
              </button>
            </div>
            <pre className="overflow-x-auto rounded border border-white/[0.1] bg-[#090A0D] p-3 font-mono text-xs text-[#D7D9DF]">
              {liveCurl}
            </pre>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-mono text-xs uppercase tracking-wider text-zinc-300">
                3. Current ProofReceipt JSON (SHA-256: {receipt.receiptHash.slice(0, 16)}...)
              </span>
              <button
                type="button"
                onClick={() => handleCopy(formattedJson, "json")}
                className="inline-flex items-center gap-1 rounded border border-[#2e313a] px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
              >
                {copiedTarget === "json" ? (
                  <>
                    <Check className="h-3 w-3 text-emerald-400" />
                    Copied JSON
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3" />
                    Copy JSON
                  </>
                )}
              </button>
            </div>
            <pre className="max-h-72 overflow-auto rounded border border-white/[0.1] bg-[#090A0D] p-3 font-mono text-xs text-[#D7D9DF]">
              {formattedJson}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}
