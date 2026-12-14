"use client";

import { Activity, X } from "lucide-react";
import type { ProofReceipt, SubnetStatus } from "@/lib/schemas";
import { statusBadgeLabel } from "./types";

interface SubnetTraceDrawerProps {
  open: boolean;
  onClose: () => void;
  receipt: ProofReceipt;
}

function badgeClass(status: SubnetStatus): string {
  switch (status) {
    case "LIVE_SUBNET":
      return "border-emerald-500/40 bg-emerald-500/10 text-emerald-300";
    case "SNAPSHOT_REPLAY":
      return "border-sky-500/40 bg-sky-500/10 text-sky-300";
    case "LOCAL_RULE":
      return "border-zinc-600/60 bg-zinc-800/70 text-zinc-200";
    case "UNAVAILABLE":
      return "border-rose-500/40 bg-rose-500/10 text-rose-300";
  }
}

export function SubnetTraceDrawer({
  open,
  onClose,
  receipt,
}: SubnetTraceDrawerProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Bittensor Subnet Trace"
    >
      <div className="flex h-full w-full max-w-3xl flex-col border-l border-[#23252c] bg-[#111216] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#23252c] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <Activity className="h-4 w-4 text-emerald-400" />
            <div>
              <h2 className="text-sm font-semibold text-zinc-100">
                Bittensor Subnet Execution Trace
              </h2>
              <p className="text-xs text-zinc-400">
                Honest runtime telemetry — snapshot replays and local rules never claim LIVE_SUBNET.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
            aria-label="Close subnet trace drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5">
          <div className="mb-4 rounded-lg border border-[#23252c] bg-[#09090b] p-3 font-mono text-xs text-zinc-400">
            <div>
              Receipt Hash:{" "}
              <span className="text-zinc-200 break-all">{receipt.receiptHash}</span>
            </div>
            <div className="mt-1">
              Mode: <span className="text-zinc-200">{receipt.mode}</span> · Generated:{" "}
              <span className="text-zinc-200">{receipt.generatedAtUtc}</span>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-[#23252c]">
            <table className="w-full min-w-[640px] border-collapse text-left text-xs">
              <thead className="border-b border-[#23252c] bg-[#09090b] font-mono uppercase tracking-wider text-zinc-400">
                <tr>
                  <th className="px-3 py-2.5">NetUID</th>
                  <th className="px-3 py-2.5">Component</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">HTTP</th>
                  <th className="px-3 py-2.5">Latency</th>
                  <th className="px-3 py-2.5">Cost</th>
                  <th className="px-3 py-2.5">SHA-256</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#23252c]">
                {receipt.subnetTrace.map((entry, idx) => (
                  <tr key={`${entry.name}-${idx}`} className="bg-[#111216] align-top">
                    <td className="px-3 py-3 font-mono font-semibold text-zinc-200">
                      {entry.netUid ? `SN${entry.netUid}` : "LOCAL"}
                    </td>
                    <td className="px-3 py-3">
                      <div className="font-medium text-zinc-100">{entry.name}</div>
                      <div className="mt-0.5 font-mono text-[11px] text-zinc-400 break-all">
                        {entry.endpoint}
                      </div>
                      <div className="mt-1 text-[11px] text-zinc-400">{entry.role}</div>
                    </td>
                    <td className="px-3 py-3">
                      <span
                        className={`inline-block rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${badgeClass(entry.status)}`}
                      >
                        {statusBadgeLabel(entry.status)}
                      </span>
                    </td>
                    <td className="px-3 py-3 font-mono text-zinc-300">
                      {entry.httpStatus ?? "—"}
                    </td>
                    <td className="px-3 py-3 font-mono text-zinc-300">
                      {entry.latencyMs} ms
                    </td>
                    <td className="px-3 py-3 font-mono text-zinc-300">
                      {entry.actualCostUsd === null
                        ? "—"
                        : `$${entry.actualCostUsd.toFixed(6)}`}
                    </td>
                    <td className="px-3 py-3 font-mono text-[11px] text-zinc-400">
                      {entry.payloadSha256 ? entry.payloadSha256.slice(0, 12) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
