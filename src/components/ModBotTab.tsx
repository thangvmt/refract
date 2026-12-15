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
        <section className="rounded-lg border border-[#242834] bg-[#101218] p-5 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="h-4 w-4 text-emerald-400" />
              <h2 className="text-base font-semibold text-white">
                Telegram Moderator Bot Webhook
              </h2>
            </div>
            <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
              POST /api/telegram/webhook
            </span>
          </div>

          <p className="mt-2 max-w-[70ch] text-sm text-zinc-300 [text-wrap:pretty]">
            Group moderators type <code className="font-mono text-zinc-100">/verify &lt;claim&gt;</code> or attach an exchange screenshot with <code className="font-mono text-zinc-100">/verify</code> to receive an HTML proof card anchored to allowlisted primary sources.
          </p>

          <dl className="mt-4 space-y-2 border-t border-[#242834] pt-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <dt className="text-zinc-400">Auth Header</dt>
              <dd className="font-mono text-zinc-200">X-Telegram-Bot-Api-Secret-Token (timingSafeEqual)</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-zinc-400">Budget Guard</dt>
              <dd className="font-mono text-zinc-200">PUBLIC pool only · $8 Judge Reserve isolated</dd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <dt className="text-zinc-400">/start &amp; /help</dt>
              <dd className="font-mono text-emerald-300">$0.00 (no subnet calls)</dd>
            </div>
          </dl>

          <div className="mt-4 border-t border-[#242834] pt-3">
            <div className="mb-1.5 text-xs font-medium text-zinc-300">
              Live Formatted Reply Preview (Current Receipt)
            </div>
            <pre className="max-h-64 overflow-auto border border-[#242834] bg-[#090b0f] p-3 font-mono text-xs leading-relaxed text-zinc-200 whitespace-pre-wrap">
              {telegramPreview}
            </pre>
          </div>
        </section>

        <section className="rounded-lg border border-[#242834] bg-[#101218] p-5 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Send className="h-4 w-4 text-sky-400" />
              <h2 className="text-base font-semibold text-white">
                SSRF-Safe Discord Alert Webhook Tester
              </h2>
            </div>
            <span className="rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-300">
              $0 SNAPSHOT DISPATCH
            </span>
          </div>

          <p className="mt-2 max-w-[70ch] text-sm text-zinc-300 [text-wrap:pretty]">
            Test formatted Rich Embed proof alerts into any community moderator Discord channel. Restricted strictly to HTTPS <code className="font-mono text-zinc-100">discord.com/api/webhooks/...</code> URLs (10 tests/IP/day).
          </p>

          <form onSubmit={handleSendDiscordTest} className="mt-4 space-y-3">
            <div>
              <label
                htmlFor="discord-preset-select"
                className="mb-1 block text-xs font-medium text-zinc-300"
              >
                Snapshot Proof Case
              </label>
              <select
                id="discord-preset-select"
                value={selectedPreset}
                onChange={(e) => setSelectedPreset(e.target.value as SnapshotScenarioId)}
                className="w-full rounded border border-[#2c313f] bg-[#090b0f] px-3 py-2 text-base sm:text-sm font-mono text-zinc-100"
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
                className="mb-1 block text-xs font-medium text-zinc-300"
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
                className="w-full rounded border border-[#2c313f] bg-[#090b0f] px-3 py-2 text-base sm:text-sm font-mono text-zinc-100 placeholder:text-zinc-400"
              />
            </div>

            <button
              type="submit"
              disabled={isSending}
              className="inline-flex items-center gap-2 rounded bg-emerald-800 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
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
                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200"
                  : "border-rose-500/40 bg-rose-500/10 text-rose-200"
              }`}
            >
              <div className="flex items-center gap-2 font-medium">
                {sendResult.ok ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-rose-400" />
                )}
                <span>{sendResult.message}</span>
              </div>
              {Boolean(sendResult.embedPreview) && (
                <pre className="mt-2 max-h-40 overflow-auto border border-[#242834] bg-[#090b0f] p-2 font-mono text-[11px] text-zinc-200">
                  {JSON.stringify(sendResult.embedPreview, null, 2)}
                </pre>
              )}
            </div>
          )}
        </section>
      </div>

      <section className="border-t border-[#242834] pt-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-amber-300" />
            <h2 className="text-base font-semibold text-white">
              Phase 2 Roadmap: Self-Proving Creator &amp; Exchange Claims (zkTLS + Bittensor Attestors)
            </h2>
          </div>
          <span className="rounded border border-amber-500/40 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-amber-300">
            ROADMAP — NOT ACTIVE IN CURRENT MVP
          </span>
        </div>
        <p className="mt-2 max-w-4xl text-sm leading-relaxed text-zinc-300">
          Beyond verifying exchange and regulator screenshots after publication, Refract Phase 2 flips the trust model: creators and projects sharing X revenue payouts, wallet balances, or official notices attach a TLSNotary / Reclaim zkTLS session proof co-attested by Bittensor validators, eliminating F12 DOM forgery at the source while keeping private cookies and API keys unexposed.
        </p>
      </section>
    </div>
  );
}
