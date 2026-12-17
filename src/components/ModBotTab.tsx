"use client";

import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Lock, Send, Terminal } from "lucide-react";
import type { ProofReceipt } from "@/lib/schemas";
import { SNAPSHOT_SCENARIO_META, type SnapshotScenarioId } from "./types";

interface ModBotTabProps {
  receipt: ProofReceipt;
  activeScenarioId: SnapshotScenarioId;
}

export function ModBotTab({ receipt, activeScenarioId }: ModBotTabProps) {
  const [webhookUrl, setWebhookUrl] = useState("");
  const [selectedPreset, setSelectedPreset] = useState<SnapshotScenarioId>(activeScenarioId);
  const [isSending, setIsSending] = useState(false);
  const [sendResult, setSendResult] = useState<{
    ok: boolean;
    message: string;
    embedPreview?: unknown;
  } | null>(null);

  const telegramPreview = useMemo(() => {
    const diffs = receipt.fieldDiffs
      .slice(0, 4)
      .map(
        (d) =>
          `• ${d.field}: ${d.claimedValue ?? "null"} -> ${d.officialValue ?? "null"} [${d.status}]`
      )
      .join("\n");
    return [
      `REFRACT PROOF ENGINE · [${receipt.verdict}]`,
      `Target: ${receipt.claim.exchange} · ${receipt.claim.asset} · ${receipt.claim.action} · ${receipt.claim.scope}`,
      "",
      receipt.verdictReason,
      "",
      "Deterministic Diff:",
      diffs,
      "",
      receipt.sourceProof
        ? `Official Source (${receipt.sourceProof.domain}): ${receipt.sourceProof.officialUrl}`
        : "Official Source: None retrieved on allowlist (fail-closed).",
      `Receipt SHA-256: ${receipt.receiptHash.slice(0, 16)}...${
        receipt.finneyAnchor ? ` · Finney #${receipt.finneyAnchor.blockNumber}` : ""
      }`,
    ].join("\n");
  }, [receipt]);

  const handleSendDiscordTest = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSending(true);
    setSendResult(null);
    try {
      const res = await fetch("/api/webhook/discord-test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          webhookUrl: webhookUrl.trim(),
          snapshotId: selectedPreset,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        message?: string;
        discordStatus?: number;
        embedPreview?: unknown;
      };
      if (!res.ok || !data.ok) {
        setSendResult({
          ok: false,
          message: data.message || data.error || `Discord test failed (${res.status})`,
          embedPreview: data.embedPreview,
        });
      } else {
        setSendResult({
          ok: true,
          message: `Discord Rich Embed delivered (HTTP ${data.discordStatus ?? 204}, cost $0.00).`,
          embedPreview: data.embedPreview,
        });
      }
    } catch (err) {
      setSendResult({
        ok: false,
        message: err instanceof Error ? err.message : "Failed to reach Discord webhook endpoint",
      });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="rounded-md border border-white/[0.11] bg-[#101216] p-5 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-[#F3F2EE]" />
              <h2 className="text-base font-semibold text-[#F3F2EE]">
                Telegram Moderator Bot Webhook
              </h2>
            </div>
            <span className="rounded border border-white/[0.14] bg-[#090A0D] px-2 py-0.5 font-mono text-xs text-[#D7D9DF]">
              POST /api/telegram/webhook
            </span>
          </div>

          <p className="mt-2 max-w-[54ch] text-sm text-[#8E939E] [text-wrap:pretty]">
            Group moderators type <code className="font-mono text-[#F3F2EE]">/verify &lt;claim&gt;</code> or attach an exchange screenshot with <code className="font-mono text-[#F3F2EE]">/verify</code> to receive an HTML proof card anchored to allowlisted primary sources.
          </p>

          <dl className="mt-4 space-y-2 border-t border-white/[0.08] pt-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[#8E939E]">Auth Header</dt>
              <dd className="font-mono text-[#D7D9DF]">X-Telegram-Bot-Api-Secret-Token (timingSafeEqual)</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[#8E939E]">Budget Guard</dt>
              <dd className="font-mono text-[#D7D9DF]">PUBLIC pool only · $8 Judge Reserve isolated</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-[#8E939E]">/start &amp; /help</dt>
              <dd className="font-mono text-[#6EE7B7]">$0.00 (no subnet calls)</dd>
            </div>
          </dl>

          <div className="mt-4 border-t border-white/[0.08] pt-3">
            <div className="mb-1.5 text-xs font-medium text-[#A1A5B0]">
              Live Formatted Reply Preview (Current Receipt)
            </div>
            <pre className="max-h-64 overflow-auto border border-white/[0.09] bg-[#090A0D] p-3 font-mono text-xs leading-relaxed text-[#D7D9DF] whitespace-pre-wrap">
              {telegramPreview}
            </pre>
          </div>
        </section>

        <section className="rounded-md border border-white/[0.11] bg-[#101216] p-5 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Send className="h-4 w-4 text-[#F3F2EE]" />
              <h2 className="text-base font-semibold text-[#F3F2EE]">
                SSRF-Safe Discord Alert Webhook Tester
              </h2>
            </div>
            <span className="rounded border border-white/[0.14] bg-[#090A0D] px-2 py-0.5 font-mono text-xs text-[#D7D9DF]">
              $0 SNAPSHOT DISPATCH
            </span>
          </div>

          <p className="mt-2 max-w-[54ch] text-sm text-[#8E939E] [text-wrap:pretty]">
            Test formatted Rich Embed proof alerts into any community moderator Discord channel. Restricted strictly to HTTPS <code className="font-mono text-[#F3F2EE]">discord.com/api/webhooks/...</code> URLs (10 tests/IP/day).
          </p>

          <form onSubmit={handleSendDiscordTest} className="mt-4 space-y-3">
            <div>
              <label
                htmlFor="discord-preset-select"
                className="mb-1 block text-xs font-medium text-[#A1A5B0]"
              >
                Snapshot Proof Case
              </label>
              <select
                id="discord-preset-select"
                value={selectedPreset}
                onChange={(e) => setSelectedPreset(e.target.value as SnapshotScenarioId)}
                className="w-full rounded border border-white/[0.14] bg-[#090A0D] px-3 py-2 text-base sm:text-sm font-mono text-[#F3F2EE]"
              >
                {SNAPSHOT_SCENARIO_META.map((item) => (
                  <option key={item.id} value={item.id}>
                    [{item.expectedVerdict}] {item.shortTitle}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="discord-webhook-input"
                className="mb-1 block text-xs font-medium text-[#A1A5B0]"
              >
                Discord Webhook URL
              </label>
              <input
                id="discord-webhook-input"
                type="url"
                required
                value={webhookUrl}
                onChange={(e) => setWebhookUrl(e.target.value)}
                placeholder="https://discord.com/api/webhooks/123456789012345678/..."
                className="w-full rounded border border-white/[0.14] bg-[#090A0D] px-3 py-2 text-base sm:text-sm font-mono text-[#F3F2EE] placeholder:text-[#8E939E]"
              />
            </div>

            <button
              type="submit"
              disabled={isSending}
              className="inline-flex items-center gap-2 rounded bg-[#F3F2EE] px-4 py-2 text-xs font-semibold text-[#090A0D] hover:bg-white disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              {isSending ? "Sending Proof Embed..." : "Send Test Proof Alert ($0)"}
            </button>
          </form>

          {sendResult && (
            <div
              role="status"
              className={`mt-4 border p-3 text-xs ${
                sendResult.ok
                  ? "border-[#2EA06F]/45 bg-[#2EA06F]/10 text-[#6EE7B7]"
                  : "border-[#E5484D]/45 bg-[#E5484D]/10 text-[#FCA5A5]"
              }`}
            >
              <div className="flex items-center gap-2 font-medium">
                {sendResult.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-[#2EA06F]" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-[#E5484D]" />
                )}
                <span>{sendResult.message}</span>
              </div>
              {Boolean(sendResult.embedPreview) && (
                <pre className="mt-2 max-h-40 overflow-auto border border-white/[0.09] bg-[#090A0D] p-2 font-mono text-xs text-[#D7D9DF]">
                  {JSON.stringify(sendResult.embedPreview, null, 2)}
                </pre>
              )}
            </div>
          )}
        </section>
      </div>

      <section className="border-t border-white/[0.09] pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-[#F3F2EE]" />
            <h2 className="text-base font-semibold text-[#F3F2EE]">
              Self-Prove Roadmap: Live DKIM (.eml) Active · Phase 2 zkTLS (Web Dashboards)
            </h2>
          </div>
          <span className="rounded border border-white/[0.14] bg-[#101216] px-2.5 py-0.5 font-mono text-xs text-[#D7D9DF]">
            DKIM LIVE IN &ldquo;PROVE MY PAYOUT&rdquo; TAB · ZKTLS ROADMAP
          </span>
        </div>
        <p className="mt-2 max-w-[54ch] text-sm leading-relaxed text-[#8E939E] [text-wrap:pretty]">
          Cryptographic RFC 6376 DKIM email verification for X Revenue Share, Stripe, and exchange payouts is live today in the Prove My Payout tab ($0, PII-redacted). Phase 2 adds TLSNotary / Reclaim zkTLS sessions for live dashboards without email receipts.
        </p>
      </section>
    </div>
  );
}
