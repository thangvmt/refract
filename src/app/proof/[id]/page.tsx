import Link from "next/link";
import {
  ArrowLeft,
  CheckCircle2,
  ExternalLink,
  Lock,
  MailCheck,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
  XCircle,
} from "lucide-react";
import type { EmailProofReceipt } from "@/lib/dkim-verify";
import { getStoredProof } from "@/lib/proof-store";
import type { ProofReceipt } from "@/lib/schemas";

export const dynamic = "force-dynamic";

interface ProofPageProps {
  params: Promise<{ id: string }>;
}

function ClaimReceiptView({
  id,
  receipt,
  isBuiltinSnapshot,
  expiresAtUtc,
}: {
  id: string;
  receipt: ProofReceipt;
  isBuiltinSnapshot: boolean;
  expiresAtUtc: string | null;
}) {
  const verdictMeta =
    receipt.verdict === "VERIFIED"
      ? {
          pill: "border-emerald-500/50 bg-emerald-500/15 text-emerald-300",
          panel: "border-emerald-500/40 bg-emerald-500/[0.04]",
          label: "VERIFIED BY PRIMARY SOURCE",
          Icon: ShieldCheck,
        }
      : receipt.verdict === "REFUTED"
        ? {
            pill: "border-rose-500/50 bg-rose-500/15 text-rose-300",
            panel: "border-rose-500/40 bg-rose-500/[0.04]",
            label: "REFUTED BY PRIMARY SOURCE",
            Icon: ShieldAlert,
          }
        : {
            pill: "border-slate-500/50 bg-slate-500/15 text-slate-200",
            panel: "border-slate-500/40 bg-slate-500/[0.04]",
            label: "UNVERIFIED (FAIL-CLOSED)",
            Icon: ShieldQuestion,
          };

  const VerdictIcon = verdictMeta.Icon;

  return (
    <div className="space-y-6">
      <section className={`rounded-xl border p-6 ${verdictMeta.panel}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded border px-3 py-1 font-mono text-sm font-bold ${verdictMeta.pill}`}
            >
              <VerdictIcon className="h-4 w-4" />
              {receipt.verdict}
            </span>
            <span className="font-mono text-xs font-medium text-zinc-200">
              {verdictMeta.label}
            </span>
            <span className="rounded border border-sky-500/40 bg-sky-500/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-sky-300">
              {receipt.mode === "LIVE" ? "LIVE BITTENSOR" : "SNAPSHOT REPLAY"}
            </span>
            {receipt.finneyAnchor && (
              <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-300 tabular-nums">
                Finney #{receipt.finneyAnchor.blockNumber}
              </span>
            )}
          </div>
          <span className="font-mono text-xs text-zinc-400">Proof ID: {id}</span>
        </div>

        <h1 className="mt-4 max-w-[56ch] text-lg font-semibold leading-relaxed text-white [text-wrap:pretty]">
          {receipt.verdictReason}
        </h1>
        <p className="mt-2 max-w-[56ch] border-l-2 border-zinc-600 pl-3 text-xs text-zinc-300 [text-wrap:pretty]">
          <span className="font-semibold text-zinc-400">Checked claim: </span>
          &ldquo;{receipt.claim.quote}&rdquo;
        </p>

        <div className="mt-5 border-t border-white/[0.08] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">
              Claim vs. Official Primary Source
            </h2>
            {receipt.sourceProof ? (
              <a
                href={receipt.sourceProof.officialUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-mono text-xs font-medium text-emerald-300 hover:underline"
              >
                {receipt.sourceProof.domain}
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : (
              <span className="rounded border border-slate-500/40 bg-slate-500/10 px-2 py-0.5 font-mono text-xs font-semibold text-slate-200">
                NO ALLOWLISTED SOURCE FOUND
              </span>
            )}
          </div>

          <div className="mt-3 overflow-x-auto border-y border-[#242834]">
            <table className="w-full min-w-[460px] border-collapse text-left text-xs">
              <thead className="border-b border-[#242834] bg-[#090b0f] text-zinc-300">
                <tr>
                  <th className="px-3 py-2 font-semibold">Field</th>
                  <th className="px-3 py-2 font-semibold">Claimed Value</th>
                  <th className="px-3 py-2 font-semibold">Official Value</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#242834]">
                {receipt.fieldDiffs.map((diff, idx) => (
                  <tr
                    key={`${diff.field}-${idx}`}
                    className={
                      diff.status === "MISMATCH"
                        ? "bg-rose-500/10"
                        : diff.status === "MISSING"
                          ? "bg-amber-500/[0.06]"
                          : "bg-[#101218]"
                    }
                  >
                    <td className="px-3 py-2 font-mono font-semibold text-zinc-200">
                      {diff.field}
                    </td>
                    <td className="px-3 py-2 font-mono text-zinc-100">
                      {diff.claimedValue ?? "null"}
                    </td>
                    <td className="px-3 py-2 font-mono text-zinc-100">
                      {diff.officialValue ?? "null"}
                    </td>
                    <td className="px-3 py-2 font-mono font-bold text-zinc-200">
                      {diff.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {receipt.sourceProof && (
            <div className="mt-4 border-t border-white/[0.08] pt-3">
              <div className="font-mono text-xs font-semibold text-zinc-400">
                OFFICIAL DECISIVE CLAUSE ({receipt.sourceProof.domain})
              </div>
              <p className="mt-1 max-w-[56ch] text-sm leading-relaxed text-zinc-100 [text-wrap:pretty]">
                &ldquo;{receipt.sourceProof.decisiveClause}&rdquo;
              </p>
            </div>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-[#242834] bg-[#0d1017] p-6">
        <h2 className="text-sm font-semibold text-white">Bittensor Subnet &amp; Rule Execution Trace</h2>
        <div className="mt-3 overflow-x-auto border-y border-[#242834]">
          <table className="w-full min-w-[520px] border-collapse text-left text-xs">
            <thead className="border-b border-[#242834] bg-[#090b0f] text-zinc-300">
              <tr>
                <th className="px-3 py-2 font-semibold">Component</th>
                <th className="px-3 py-2 font-semibold">Status</th>
                <th className="px-3 py-2 font-semibold">HTTP</th>
                <th className="px-3 py-2 font-semibold">Latency</th>
                <th className="px-3 py-2 font-semibold">Cost</th>
                <th className="px-3 py-2 font-semibold">Role</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242834]">
              {receipt.subnetTrace.map((t, idx) => (
                <tr key={`${t.name}-${idx}`} className="bg-[#101218]">
                  <td className="px-3 py-2 font-mono font-semibold text-zinc-100">
                    {t.netUid ? `SN${t.netUid} ${t.name}` : t.name}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-200">{t.status}</td>
                  <td className="px-3 py-2 font-mono text-zinc-300 tabular-nums">
                    {t.httpStatus ?? "-"}
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-300 tabular-nums">
                    {t.latencyMs} ms
                  </td>
                  <td className="px-3 py-2 font-mono text-zinc-300 tabular-nums">
                    {t.actualCostUsd === null ? "$0.00" : `$${t.actualCostUsd.toFixed(6)}`}
                  </td>
                  <td className="px-3 py-2 text-zinc-300">{t.role}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.08] pt-3 font-mono text-xs text-zinc-400 tabular-nums">
          <span>SHA-256: {receipt.receiptHash}</span>
          <span>
            Media EXIF/C2PA: {receipt.mediaSignals.status} · Generated: {receipt.generatedAtUtc}
            {isBuiltinSnapshot
              ? " · Permanent Preset"
              : expiresAtUtc
                ? ` · Expires: ${expiresAtUtc.slice(0, 10)}`
                : ""}
          </span>
        </div>
      </section>
    </div>
  );
}

function EmailReceiptView({
  id,
  receipt,
  expiresAtUtc,
}: {
  id: string;
  receipt: EmailProofReceipt;
  expiresAtUtc: string | null;
}) {
  const isVerified = receipt.verdict === "VERIFIED";
  const isRefuted = receipt.verdict === "REFUTED";
  const panelStyle = isVerified
    ? "border-emerald-500/45 bg-emerald-500/[0.05]"
    : isRefuted
      ? "border-rose-500/45 bg-rose-500/[0.05]"
      : "border-slate-500/45 bg-slate-500/[0.05]";
  const badgeStyle = isVerified
    ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
    : isRefuted
      ? "border-rose-500/50 bg-rose-500/15 text-rose-300"
      : "border-slate-500/50 bg-slate-500/15 text-slate-200";

  const checkItems: Array<[string, boolean]> = [
    ["Trusted Payout Allowlist", receipt.checks.trustedIssuer],
    ["SHA-256 Body Hash (bh=)", receipt.checks.bodyHashMatch],
    ["RSA DNS Public Key Signature (b=)", receipt.checks.signatureValid],
    ["From <-> d= Domain Alignment", receipt.checks.fromAligned],
    ["From & Subject Signed in h=", receipt.checks.requiredHeadersSigned],
    ["No Partial Body Length (no l=)", receipt.checks.noBodyLengthTag],
  ];

  return (
    <div className="space-y-6">
      <section className={`rounded-xl border p-6 ${panelStyle}`}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded border px-3 py-1 font-mono text-sm font-bold ${badgeStyle}`}
            >
              <MailCheck className="h-4 w-4" />
              DKIM {receipt.verdict}
            </span>
            <span className="rounded border border-zinc-600 bg-zinc-900 px-2.5 py-0.5 font-mono text-xs font-semibold text-zinc-200">
              {receipt.verificationOrigin === "DEMO_CRYPTO_KEY"
                ? "INTERACTIVE DEMO KEY"
                : "LIVE DNS DKIM RECORD"}
            </span>
            {receipt.finneyAnchor && (
              <span className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-xs font-semibold text-emerald-300 tabular-nums">
                Finney #{receipt.finneyAnchor.blockNumber}
              </span>
            )}
          </div>
          <span className="inline-flex items-center gap-1 font-mono text-xs text-emerald-300">
            <Lock className="h-3.5 w-3.5" />
            Recipient PII Redacted · Proof ID: {id}
          </span>
        </div>

        <h1 className="mt-4 text-xl font-bold text-white">{receipt.humanHeadline}</h1>
        <p className="mt-1.5 max-w-[56ch] text-sm text-zinc-300 [text-wrap:pretty]">{receipt.humanExplanation}</p>

        <div className="mt-5 grid gap-6 border-t border-white/[0.08] pt-5 lg:grid-cols-2">
          <div className="space-y-3">
            <div className="font-mono text-xs font-semibold text-zinc-400">
              REDACTED PAYOUT SUMMARY (NO RAW EMAIL STORED)
            </div>
            {receipt.extracted.detectedAmount && (
              <div className="font-mono text-3xl font-bold text-emerald-300 tabular-nums">
                {receipt.extracted.detectedAmount}
              </div>
            )}
            <dl className="space-y-1.5 text-xs">
              <div className="flex justify-between gap-4 border-b border-white/[0.06] py-1">
                <dt className="text-zinc-400">Issuer</dt>
                <dd className="font-mono text-zinc-100">
                  {receipt.issuerLabel ?? receipt.issuerDomain ?? "Unknown"}
                </dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-white/[0.06] py-1">
                <dt className="text-zinc-400">Selector / Alg</dt>
                <dd className="font-mono text-zinc-100">
                  {receipt.selector ?? "-"} · {receipt.algorithm ?? "-"}
                </dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-white/[0.06] py-1">
                <dt className="text-zinc-400">Subject</dt>
                <dd className="text-right text-zinc-100">{receipt.extracted.subject ?? "-"}</dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-white/[0.06] py-1">
                <dt className="text-zinc-400">Sent Timestamp (UTC)</dt>
                <dd className="font-mono text-zinc-100">
                  {receipt.extracted.sentDateUtc ?? "Unspecified"}
                </dd>
              </div>
            </dl>
            {receipt.extracted.redactedExcerpt && (
              <p className="border-l-2 border-emerald-500/40 bg-[#090b0f]/60 px-3 py-2 font-mono text-xs text-zinc-300">
                {receipt.extracted.redactedExcerpt}
              </p>
            )}
          </div>

          <div className="space-y-3">
            <div className="font-mono text-xs font-semibold text-zinc-400">
              CRYPTOGRAPHIC RFC 6376 CHECKS
            </div>
            <ul className="space-y-2 text-xs">
              {checkItems.map(([label, pass]) => (
                <li
                  key={label}
                  className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-1.5"
                >
                  <span className="text-zinc-200">{label}</span>
                  <span
                    className={`inline-flex items-center gap-1 font-mono font-semibold ${
                      pass ? "text-emerald-300" : "text-rose-300"
                    }`}
                  >
                    {pass ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                    {pass ? "PASS" : "FAIL"}
                  </span>
                </li>
              ))}
            </ul>
            <div className="space-y-1 pt-2 font-mono text-xs text-zinc-400 break-all">
              <div>Signed bh=: {receipt.hashes.claimedBodyHash ?? "none"}</div>
              <div>Actual bh=: {receipt.hashes.computedBodyHash ?? "none"}</div>
              <div>Receipt SHA-256: {receipt.hashes.receiptHash}</div>
              {expiresAtUtc && <div>Proof expires: {expiresAtUtc.slice(0, 10)}</div>}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export default async function PublicProofPage({ params }: ProofPageProps) {
  const { id } = await params;
  const record = await getStoredProof(id);

  return (
    <div className="min-h-screen bg-[#07090d] text-zinc-100">
      <header className="border-b border-[#1d222e] bg-[#090b0f]">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <Link href="/?source=snapshot" className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded border border-emerald-500/50 bg-emerald-500/15 font-mono text-sm font-bold text-emerald-300">
              R
            </div>
            <span className="text-sm font-bold tracking-tight text-white">
              REFRACT PUBLIC PROOF
            </span>
          </Link>
          <Link
            href="/?source=snapshot"
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Verify Your Own Screenshot or Payout
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-6 sm:px-6">
        {!record ? (
          <section className="rounded-xl border border-[#242834] bg-[#0d1017] p-8 text-center">
            <ShieldQuestion className="mx-auto h-10 w-10 text-zinc-400" />
            <h1 className="mt-4 text-lg font-bold text-white">
              Proof Record Not Found or Expired
            </h1>
            <p className="mx-auto mt-2 max-w-[60ch] text-sm text-zinc-300">
              Public Refract proofs are stored redacted for 30 days. Raw emails and recipient
              addresses are never retained on the server.
            </p>
            <Link
              href="/?source=snapshot"
              className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              Open Refract Proof Engine
            </Link>
          </section>
        ) : record.kind === "CLAIM" ? (
          <ClaimReceiptView
            id={record.id}
            receipt={record.receipt as ProofReceipt}
            isBuiltinSnapshot={record.isBuiltinSnapshot}
            expiresAtUtc={record.expiresAtUtc}
          />
        ) : (
          <EmailReceiptView
            id={record.id}
            receipt={record.receipt as EmailProofReceipt}
            expiresAtUtc={record.expiresAtUtc}
          />
        )}
      </main>
    </div>
  );
}
