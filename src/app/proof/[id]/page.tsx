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
import type { BittensorAttestation } from "@/lib/bittensor-attest";
import type { EmailProofReceipt } from "@/lib/dkim-verify";
import { getStoredProof } from "@/lib/proof-store";
import type { ProofReceipt } from "@/lib/schemas";
import type { HippiusArchive } from "@/lib/subnets/sn75-hippius";
import { isHippiusConfigured } from "@/lib/subnets/sn75-hippius";
import { ProofSelfVerifyBar } from "@/components/ProofSelfVerifyBar";
import {
  QrCodeSvg,
  RefractPrismMark,
  buildVerifiedFieldsHeadline,
  extractPrimarySummaryDiff,
  humanizeFieldLabel,
  splitClaimForTamper,
} from "@/components/RefractBrand";

export const dynamic = "force-dynamic";

interface ProofPageProps {
  params: Promise<{ id: string }>;
}

function ClaimReceiptView({
  id,
  receipt,
  isBuiltinSnapshot,
  expiresAtUtc,
  onchainAttestation,
  decentralizedArchive,
  hippiusLiveEnabled,
}: {
  id: string;
  receipt: ProofReceipt;
  isBuiltinSnapshot: boolean;
  expiresAtUtc: string | null;
  onchainAttestation?: BittensorAttestation | null;
  decentralizedArchive?: HippiusArchive | null;
  hippiusLiveEnabled: boolean;
}) {
  const verdictMeta =
    receipt.verdict === "VERIFIED"
      ? {
          seal: "border-[#2EA06F]/55 bg-[#2EA06F]/10 text-[#6EE7B7]",
          label: "VERIFIED BY PRIMARY SOURCE",
          Icon: ShieldCheck,
        }
      : receipt.verdict === "REFUTED"
        ? {
            seal: "border-[#E5484D]/55 bg-[#E5484D]/10 text-[#FCA5A5]",
            label: "REFUTED BY PRIMARY SOURCE",
            Icon: ShieldAlert,
          }
        : {
            seal: "border-white/20 bg-white/[0.04] text-[#C5C7CE]",
            label: "UNVERIFIED (FAIL-CLOSED)",
            Icon: ShieldQuestion,
          };

  const VerdictIcon = verdictMeta.Icon;
  const claimTamper = splitClaimForTamper(receipt);
  const isDualSubnetGrounded =
    receipt.verdictReason.includes("Dual-Subnet") || receipt.claim.action === "UNKNOWN";
  const visibleFieldDiffs = receipt.fieldDiffs.filter((diff) => {
    if (
      diff.status === "MISSING" &&
      (!diff.claimedValue || diff.claimedValue === "UNKNOWN") &&
      (!diff.officialValue || diff.officialValue === "UNKNOWN")
    ) {
      return false;
    }
    if (receipt.verdict === "VERIFIED" && isDualSubnetGrounded) {
      if (!diff.officialValue || diff.officialValue === "UNKNOWN") {
        return false;
      }
      if (diff.field === "effectiveDate" && !receipt.claim.effectiveDate) {
        return false;
      }
    }
    return true;
  });
  const summaryDiff = extractPrimarySummaryDiff(visibleFieldDiffs);
  const useQuoteSummary =
    receipt.verdict === "VERIFIED" &&
    isDualSubnetGrounded &&
    (visibleFieldDiffs.length === 0 ||
      summaryDiff.officialSummary === "UNKNOWN" ||
      summaryDiff.officialSummary === "Unspecified");
  const conciseDecisiveClause = receipt.sourceProof
    ? receipt.sourceProof.decisiveClause.length > 110
      ? `${receipt.sourceProof.decisiveClause.slice(0, 107).trimEnd()}...`
      : receipt.sourceProof.decisiveClause
    : "";
  const proofUrl = `https://refract-dusky.vercel.app/proof/${id}`;

  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-md border border-white/[0.11] bg-[#101216]">
        <div className="prism-seam" />
        <div className="p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <span
                className={`inline-flex items-center gap-1.5 rounded border px-3 py-1 font-mono text-xs font-semibold ${verdictMeta.seal}`}
              >
                <VerdictIcon className="h-3.5 w-3.5" />
                {receipt.verdict}
              </span>
              <span className="font-mono text-xs text-[#A1A5B0]">{verdictMeta.label}</span>
              <span className="rounded border border-white/[0.12] bg-[#090A0D] px-2.5 py-0.5 font-mono text-xs text-[#D7D9DF]">
                {receipt.mode === "LIVE" ? "LIVE BITTENSOR" : "SNAPSHOT REPLAY"}
              </span>
              {receipt.finneyAnchor && (
                <span className="rounded border border-[#2EA06F]/45 bg-[#2EA06F]/10 px-2.5 py-0.5 font-mono text-xs text-[#6EE7B7] tabular-nums">
                  {receipt.finneyAnchor.rpcProvider === "SN19_BLOCKMACHINE"
                    ? `SN19 Finney #${receipt.finneyAnchor.blockNumber}`
                    : `Finney #${receipt.finneyAnchor.blockNumber}`}
                </span>
              )}
            </div>
            <span className="font-mono text-xs text-[#8E939E]">Proof ID: {id}</span>
          </div>

          <h1 className="mt-5 max-w-[46ch] text-xl font-medium leading-snug tracking-[-0.015em] text-[#F3F2EE] [text-wrap:pretty] sm:text-2xl">
            {receipt.verdict === "VERIFIED" ? (
              buildVerifiedFieldsHeadline(receipt)
            ) : (
              <>
                &ldquo;{claimTamper.before}
                {claimTamper.tampered && (
                  <span className="f12-hatch">{claimTamper.tampered}</span>
                )}
                {claimTamper.after}&rdquo;
              </>
            )}
          </h1>

          <p className="mt-2.5 max-w-[56ch] text-sm leading-relaxed text-[#A1A5B0] [text-wrap:pretty]">
            {receipt.verdictReason}
          </p>
          {receipt.verdict === "VERIFIED" && (
            <div className="mt-3 space-y-2">
              {receipt.unverifiedExtraText && receipt.unverifiedExtraText.length > 0 && (
                <div className="rounded border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5">
                  <div className="font-mono text-[10px] font-semibold uppercase tracking-wider text-amber-300">
                    Unverified extra text (not in official source)
                  </div>
                  <p className="mt-1 max-w-[58ch] text-xs leading-relaxed text-amber-100 break-words">
                    {receipt.unverifiedExtraText.join(" ")}
                  </p>
                </div>
              )}
              <div className="rounded border border-white/[0.09] bg-[#090A0D] px-3.5 py-2.5">
                <div className="font-mono text-[10px] uppercase tracking-wider text-[#8E939E]">
                  {isDualSubnetGrounded
                    ? "Submitted claim (verified via Dual-Subnet primary-source quote grounding)"
                    : "Submitted quote (only the structured fields below are verified)"}
                </div>
                <p className="mt-1 max-w-[58ch] text-xs leading-relaxed text-[#A1A5B0] break-words">
                  &ldquo;{receipt.claim.quote}&rdquo;
                </p>
              </div>
            </div>
          )}

          {/* Center Optical Split Seam */}
          <div className="my-5 flex items-center">
            <div className="prism-seam" />
            <span className="mx-3 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/[0.15] bg-[#090A0D]">
              <RefractPrismMark className="h-3.5 w-3.5" stroke="#F3F2EE" />
            </span>
            <div className="prism-seam" />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[#F3F2EE]">
              Claim vs. Official Primary Source
            </h2>
            {receipt.sourceProof ? (
              <a
                href={receipt.sourceProof.officialUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-mono text-xs font-medium text-[#6EE7B7] hover:underline"
              >
                {receipt.sourceProof.domain}
                <ExternalLink className="h-3 w-3" />
              </a>
            ) : (
              <span className="rounded border border-white/[0.12] bg-[#090A0D] px-2 py-0.5 font-mono text-xs text-[#C5C7CE]">
                NO ALLOWLISTED SOURCE FOUND
              </span>
            )}
          </div>

          {receipt.sourceProof && (
            <div className="mt-3 border-t border-white/[0.09] pt-3">
              <div className="font-mono text-xs text-[#8E939E]">
                OFFICIAL DECISIVE CLAUSE ({receipt.sourceProof.domain})
              </div>
              <p className="mt-1.5 max-w-[56ch] text-sm leading-relaxed text-[#F3F2EE] [text-wrap:pretty]">
                &ldquo;{receipt.sourceProof.decisiveClause}&rdquo;
              </p>
              <div className="mt-3 grid gap-3 border-t border-white/[0.08] pt-2.5 text-xs sm:grid-cols-2">
                {useQuoteSummary ? (
                  <>
                    <div>
                      <span className="text-[#8E939E]">Verification: </span>
                      <span className="font-medium text-[#F3F2EE]">
                        Dual-Subnet Quote Grounding (SN64 + SN28)
                      </span>
                    </div>
                    <div>
                      <span className="text-[#8E939E]">Official Match: </span>
                      <span className="font-medium text-[#6EE7B7]">
                        &ldquo;{conciseDecisiveClause}&rdquo;
                      </span>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <span className="text-[#8E939E]">Claimed: </span>
                      <span
                        className={
                          receipt.verdict === "REFUTED"
                            ? "font-medium text-[#FCA5A5]"
                            : "font-medium text-[#F3F2EE]"
                        }
                      >
                        {summaryDiff.claimedSummary}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#8E939E]">Official: </span>
                      <span className="font-medium text-[#6EE7B7]">
                        {summaryDiff.officialSummary}
                      </span>
                    </div>
                  </>
                )}
              </div>
            </div>
          )}

          {visibleFieldDiffs.length === 0 && receipt.verdict === "VERIFIED" ? (
            <div className="mt-4 rounded border border-[#2EA06F]/30 bg-[#2EA06F]/[0.06] px-3.5 py-2.5 font-mono text-xs text-[#6EE7B7]">
              Verified via Dual-Subnet verbatim primary-source quote grounding.
            </div>
          ) : (
            <>
          {/* Mobile 390px stacked diff cards (shows Claimed, Official, and Status without horizontal scroll) */}
          <div className="mt-4 divide-y divide-white/[0.08] border-y border-white/[0.09] sm:hidden">
            {visibleFieldDiffs.map((diff, idx) => {
              const isSubsetScopeMatch =
                diff.field === "scope" &&
                diff.status === "MATCH" &&
                Boolean(diff.claimedValue) &&
                Boolean(diff.officialValue) &&
                diff.claimedValue !== diff.officialValue;
              const statusLabel = isSubsetScopeMatch ? "MATCH (subset)" : diff.status;
              return (
                <div
                  key={`${diff.field}-m-${idx}`}
                  className={`space-y-1 px-3 py-2.5 text-xs ${
                    diff.status === "MISMATCH"
                      ? "bg-[#E5484D]/[0.08]"
                      : diff.status === "MISSING"
                        ? "bg-amber-500/[0.05]"
                        : "bg-[#101216]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#D7D9DF]">
                      {humanizeFieldLabel(diff.field)}{" "}
                      <span className="font-mono text-[#8E939E]">({diff.field})</span>
                    </span>
                    <span
                      className={`shrink-0 font-mono font-semibold ${
                        diff.status === "MATCH"
                          ? "text-[#6EE7B7]"
                          : diff.status === "MISMATCH"
                            ? "text-[#FCA5A5]"
                            : "text-amber-200"
                      }`}
                    >
                      {statusLabel}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 pt-0.5 font-mono">
                    <div className="min-w-0 break-words">
                      <span className="block text-[10px] uppercase text-[#8E939E]">Claimed</span>
                      <span className="text-[#F3F2EE]">{diff.claimedValue ?? "Not specified"}</span>
                    </div>
                    <div className="min-w-0 break-words">
                      <span className="block text-[10px] uppercase text-[#8E939E]">Official</span>
                      <span className="text-[#F3F2EE]">{diff.officialValue ?? "Not specified"}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="mt-4 hidden overflow-x-auto border-y border-white/[0.09] sm:block">
            <table className="w-full min-w-[460px] border-collapse text-left text-xs">
              <thead className="border-b border-white/[0.09] bg-[#090A0D] text-[#8E939E]">
                <tr>
                  <th className="px-3 py-2 font-medium">Field</th>
                  <th className="px-3 py-2 font-medium">Claimed Value</th>
                  <th className="px-3 py-2 font-medium">Official Value</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {visibleFieldDiffs.map((diff, idx) => {
                  const isSubsetScopeMatch =
                    diff.field === "scope" &&
                    diff.status === "MATCH" &&
                    Boolean(diff.claimedValue) &&
                    Boolean(diff.officialValue) &&
                    diff.claimedValue !== diff.officialValue;
                  const statusLabel = isSubsetScopeMatch ? "MATCH (subset)" : diff.status;
                  return (
                    <tr
                      key={`${diff.field}-${idx}`}
                      className={
                        diff.status === "MISMATCH"
                          ? "bg-[#E5484D]/[0.08]"
                          : diff.status === "MISSING"
                            ? "bg-amber-500/[0.05]"
                            : "bg-[#101216]"
                      }
                    >
                      <td className="px-3 py-2 text-[#D7D9DF]">
                        {humanizeFieldLabel(diff.field)}{" "}
                        <span className="font-mono text-[#8E939E]">({diff.field})</span>
                      </td>
                      <td className="px-3 py-2 font-mono text-[#F3F2EE]">
                        {diff.claimedValue ?? "Not specified"}
                      </td>
                      <td className="px-3 py-2 font-mono text-[#F3F2EE]">
                        {diff.officialValue ?? "Not specified"}
                      </td>
                      <td className="px-3 py-2 font-mono font-semibold">
                        <span
                          className={
                            diff.status === "MATCH"
                              ? "text-[#6EE7B7]"
                              : diff.status === "MISMATCH"
                                ? "text-[#FCA5A5]"
                                : "text-amber-200"
                          }
                        >
                          {statusLabel}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
            </>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-dashed border-white/[0.14] pt-4">
            <div className="min-w-0 flex-1 space-y-1 font-mono text-xs text-[#8E939E] tabular-nums">
              <div className="break-all">SHA-256: {receipt.receiptHash}</div>
              {typeof receipt.spread.relevantSampleSizeN === "number" ? (
                (receipt.spread.rawSampleSizeN ?? 0) > 0 &&
                receipt.spread.relevantSampleSizeN === 0 ? (
                  <div className="break-words text-[#A1A5B0]">
                    SN13 X Spread: {receipt.spread.rawSampleSizeN} raw matches, 0 confirmed relevant
                    (earliest hidden; context only)
                  </div>
                ) : receipt.spread.relevantSampleSizeN > 0 ? (
                  <div className="break-words text-[#D7D9DF]">
                    SN13 X Spread: {receipt.spread.relevantSampleSizeN} confirmed relevant posts
                    {typeof receipt.spread.rawSampleSizeN === "number"
                      ? ` (of ${receipt.spread.rawSampleSizeN} sampled)`
                      : ""}
                    {receipt.spread.firstSeenUtc
                      ? ` · earliest ${receipt.spread.firstSeenUtc.slice(0, 16)}Z`
                      : ""}{" "}
                    (context only)
                  </div>
                ) : null
              ) : receipt.spread.sampleSizeN > 0 ? (
                <div className="break-words text-[#A1A5B0]">
                  SN13 X Spread: {receipt.spread.sampleSizeN} legacy unfiltered posts (not
                  relevance-checked; earliest hidden; context only)
                </div>
              ) : null}
              {receipt.crossAudit && receipt.crossAudit.status === "LIVE_SUBNET" && (
                <div
                  className={
                    receipt.crossAudit.agreement === "CONFLICT"
                      ? "rounded border border-[#E5484D]/50 bg-[#E5484D]/10 px-2.5 py-1.5 break-words text-[#FCA5A5]"
                      : receipt.crossAudit.agreement === "CAVEAT"
                        ? "rounded border border-amber-500/45 bg-amber-500/10 px-2.5 py-1.5 break-words text-amber-200"
                        : "break-words text-sky-300"
                  }
                >
                  SN28 Blind Cross-Model Audit ({receipt.crossAudit.agreement}):{" "}
                  {receipt.crossAudit.summary}
                </div>
              )}
              <div className="break-words">
                Media EXIF/C2PA: {receipt.mediaSignals.status} · Generated: {receipt.generatedAtUtc}
                {isBuiltinSnapshot
                  ? " · Permanent Preset"
                  : expiresAtUtc
                    ? ` · Expires: ${expiresAtUtc.slice(0, 10)}`
                    : ""}
              </div>
            </div>
            <QrCodeSvg
              value={proofUrl}
              size={54}
              fgColor="#F3F2EE"
              bgColor="#090A0D"
              label={`QR code for proof ${id}`}
            />
          </div>

          <ProofSelfVerifyBar
            proofId={id}
            hasOnchain={Boolean(onchainAttestation)}
            canAnchor={!isBuiltinSnapshot && !onchainAttestation}
            hasHippius={Boolean(decentralizedArchive)}
            hippiusLiveEnabled={hippiusLiveEnabled}
            hasFinneyAnchor={Boolean(receipt.finneyAnchor)}
            blockNumber={onchainAttestation?.blockNumber}
            extrinsicHash={onchainAttestation?.extrinsicHash}
            remarkPayload={onchainAttestation?.remarkPayload}
            vaultBucket={decentralizedArchive?.bucket}
            vaultKey={decentralizedArchive?.objectKey}
            vaultSha256={decentralizedArchive?.sha256}
          />
        </div>
      </section>

      <section className="rounded-md border border-white/[0.1] bg-[#101216] p-6">
        <h2 className="text-sm font-semibold text-[#F3F2EE]">
          Bittensor Subnet &amp; Rule Execution Trace
        </h2>
        <div className="mt-3 overflow-x-auto border-y border-white/[0.09]">
          <table className="w-full min-w-[520px] border-collapse text-left text-xs">
            <thead className="border-b border-white/[0.09] bg-[#090A0D] text-[#8E939E]">
              <tr>
                <th className="px-3 py-2 font-medium">Component</th>
                <th className="px-3 py-2 font-medium">Status</th>
                <th className="px-3 py-2 font-medium">HTTP</th>
                <th className="px-3 py-2 font-medium">Latency</th>
                <th className="px-3 py-2 font-medium">Cost</th>
                <th className="px-3 py-2 font-medium">Role</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {receipt.subnetTrace.map((t, idx) => (
                <tr key={`${t.name}-${idx}`} className="bg-[#101216]">
                  <td className="px-3 py-2 font-mono font-semibold text-[#F3F2EE]">
                    {t.netUid ? `SN${t.netUid} ${t.name}` : t.name}
                  </td>
                  <td className="px-3 py-2 font-mono text-[#D7D9DF]">{t.status}</td>
                  <td className="px-3 py-2 font-mono text-[#A1A5B0] tabular-nums">
                    {t.httpStatus ?? "-"}
                  </td>
                  <td className="px-3 py-2 font-mono text-[#A1A5B0] tabular-nums">
                    {t.latencyMs} ms
                  </td>
                  <td className="px-3 py-2 font-mono text-[#A1A5B0] tabular-nums">
                    {t.actualCostUsd === null ? "$0.00" : `$${t.actualCostUsd.toFixed(6)}`}
                  </td>
                  <td className="px-3 py-2 text-[#A1A5B0]">{t.role}</td>
                </tr>
              ))}
              {decentralizedArchive && (
                <tr className="bg-[#101216]">
                  <td className="px-3 py-2 font-mono font-semibold text-[#F3F2EE]">
                    SN75 Hippius S3 Vault
                  </td>
                  <td className="px-3 py-2 font-mono text-[#D7D9DF]">
                    {decentralizedArchive.status}
                  </td>
                  <td className="px-3 py-2 font-mono text-[#A1A5B0] tabular-nums">200</td>
                  <td className="px-3 py-2 font-mono text-[#A1A5B0] tabular-nums">
                    {decentralizedArchive.latencyMs} ms
                  </td>
                  <td className="px-3 py-2 font-mono text-[#A1A5B0] tabular-nums">$0.000000</td>
                  <td className="px-3 py-2 text-[#A1A5B0]">
                    Signed SigV4 S3 archive ({decentralizedArchive.objectKey}, {decentralizedArchive.byteLength} B)
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function EmailReceiptView({
  id,
  receipt,
  expiresAtUtc,
  onchainAttestation,
  decentralizedArchive,
  hippiusLiveEnabled,
}: {
  id: string;
  receipt: EmailProofReceipt;
  expiresAtUtc: string | null;
  onchainAttestation?: BittensorAttestation | null;
  decentralizedArchive?: HippiusArchive | null;
  hippiusLiveEnabled: boolean;
}) {
  const isVerified = receipt.verdict === "VERIFIED";
  const isRefuted = receipt.verdict === "REFUTED";
  const badgeStyle = isVerified
    ? "border-[#2EA06F]/55 bg-[#2EA06F]/10 text-[#6EE7B7]"
    : isRefuted
      ? "border-[#E5484D]/55 bg-[#E5484D]/10 text-[#FCA5A5]"
      : "border-white/20 bg-white/[0.05] text-[#C5C7CE]";

  const checkItems: Array<[string, boolean]> = [
    ["Trusted Payout Allowlist", receipt.checks.trustedIssuer],
    ["SHA-256 Body Hash (bh=)", receipt.checks.bodyHashMatch],
    ["RSA DNS Public Key Signature (b=)", receipt.checks.signatureValid],
    ["From <-> d= Domain Alignment", receipt.checks.fromAligned],
    ["From & Subject Signed in h=", receipt.checks.requiredHeadersSigned],
    ["No Partial Body Length (no l=)", receipt.checks.noBodyLengthTag],
  ];

  const proofUrl = `https://refract-dusky.vercel.app/proof/${id}`;

  return (
    <section className="overflow-hidden rounded-md border border-white/[0.11] bg-[#101216]">
      <div className="prism-seam" />
      <div className="p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded border px-3 py-1 font-mono text-xs font-semibold ${badgeStyle}`}
            >
              <MailCheck className="h-3.5 w-3.5" />
              DKIM {receipt.verdict}
            </span>
            <span className="rounded border border-white/[0.12] bg-[#090A0D] px-2.5 py-0.5 font-mono text-xs text-[#D7D9DF]">
              {receipt.verificationOrigin === "DEMO_CRYPTO_KEY"
                ? "INTERACTIVE DEMO KEY"
                : "LIVE DNS DKIM RECORD"}
            </span>
            {receipt.finneyAnchor && (
              <span className="rounded border border-[#2EA06F]/45 bg-[#2EA06F]/10 px-2.5 py-0.5 font-mono text-xs text-[#6EE7B7] tabular-nums">
                {receipt.finneyAnchor.rpcProvider === "SN19_BLOCKMACHINE"
                  ? `SN19 Finney #${receipt.finneyAnchor.blockNumber}`
                  : `Finney #${receipt.finneyAnchor.blockNumber}`}
              </span>
            )}
          </div>
          <span className="inline-flex items-center gap-1 font-mono text-xs text-[#6EE7B7]">
            <Lock className="h-3.5 w-3.5" />
            Recipient PII Redacted · Proof ID: {id}
          </span>
        </div>

        {receipt.extracted.detectedAmount && (
          <div className="mt-5 font-mono text-4xl font-semibold tracking-[-0.03em] tabular-nums text-[#F3F2EE] sm:text-5xl">
            {isRefuted ? (
              <span className="f12-hatch">{receipt.extracted.detectedAmount}</span>
            ) : (
              receipt.extracted.detectedAmount
            )}
          </div>
        )}

        <h1 className="mt-3 text-lg font-semibold text-[#F3F2EE]">{receipt.humanHeadline}</h1>
        <p className="mt-1.5 max-w-[54ch] text-sm text-[#A1A5B0] [text-wrap:pretty]">
          {receipt.humanExplanation}
        </p>

        <div className="mt-6 grid gap-6 border-t border-white/[0.08] pt-5 lg:grid-cols-2">
          <div className="space-y-3">
            <div className="font-mono text-xs text-[#8E939E]">
              REDACTED PAYOUT SUMMARY (NO RAW EMAIL STORED)
            </div>
            <dl className="space-y-1.5 text-xs">
              <div className="flex justify-between gap-4 border-b border-white/[0.06] py-1.5">
                <dt className="text-[#8E939E]">Issuer</dt>
                <dd className="font-mono text-[#F3F2EE]">
                  {receipt.issuerLabel ?? receipt.issuerDomain ?? "Unknown"}
                </dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-white/[0.06] py-1.5">
                <dt className="text-[#8E939E]">Selector / Alg</dt>
                <dd className="font-mono text-[#F3F2EE]">
                  {receipt.selector ?? "-"} · {receipt.algorithm ?? "-"}
                </dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-white/[0.06] py-1.5">
                <dt className="text-[#8E939E]">Subject</dt>
                <dd className="text-right text-[#F3F2EE]">{receipt.extracted.subject ?? "-"}</dd>
              </div>
              <div className="flex justify-between gap-4 border-b border-white/[0.06] py-1.5">
                <dt className="text-[#8E939E]">Sent Timestamp (UTC)</dt>
                <dd className="font-mono text-[#F3F2EE]">
                  {receipt.extracted.sentDateUtc ?? "Unspecified"}
                </dd>
              </div>
            </dl>
            {receipt.extracted.redactedExcerpt && (
              <p className="border-y border-white/[0.09] py-2.5 font-mono text-xs text-[#D7D9DF]">
                {receipt.extracted.redactedExcerpt}
              </p>
            )}
          </div>

          <div className="space-y-3">
            <div className="font-mono text-xs text-[#8E939E]">CRYPTOGRAPHIC RFC 6376 CHECKS</div>
            <ul className="space-y-2 text-xs">
              {checkItems.map(([label, pass]) => (
                <li
                  key={label}
                  className="flex items-center justify-between gap-2 border-b border-white/[0.06] pb-1.5"
                >
                  <span className="text-[#D7D9DF]">{label}</span>
                  <span
                    className={`inline-flex items-center gap-1 font-mono font-semibold ${
                      pass ? "text-[#6EE7B7]" : "text-[#FCA5A5]"
                    }`}
                  >
                    {pass ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                    {pass ? "PASS" : "FAIL"}
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-end justify-between gap-4 border-t border-dashed border-white/[0.12] pt-3">
              <div className="space-y-1 font-mono text-xs text-[#8E939E] break-all">
                <div>Signed bh=: {receipt.hashes.claimedBodyHash ?? "none"}</div>
                <div>Actual bh=: {receipt.hashes.computedBodyHash ?? "none"}</div>
                <div>Receipt SHA-256: {receipt.hashes.receiptHash.slice(0, 28)}...</div>
                {expiresAtUtc && <div>Proof expires: {expiresAtUtc.slice(0, 10)}</div>}
              </div>
              <QrCodeSvg
                value={proofUrl}
                size={54}
                fgColor="#F3F2EE"
                bgColor="#090A0D"
                label={`QR code for DKIM proof ${id}`}
              />
            </div>
          </div>
        </div>

        <ProofSelfVerifyBar
          proofId={id}
          hasOnchain={Boolean(onchainAttestation)}
          canAnchor={!onchainAttestation}
          hasHippius={Boolean(decentralizedArchive)}
          hippiusLiveEnabled={hippiusLiveEnabled}
          hasFinneyAnchor={Boolean(receipt.finneyAnchor)}
          blockNumber={onchainAttestation?.blockNumber}
          extrinsicHash={onchainAttestation?.extrinsicHash}
          remarkPayload={onchainAttestation?.remarkPayload}
          vaultBucket={decentralizedArchive?.bucket}
          vaultKey={decentralizedArchive?.objectKey}
          vaultSha256={decentralizedArchive?.sha256}
        />
      </div>
    </section>
  );
}

export default async function PublicProofPage({ params }: ProofPageProps) {
  const { id } = await params;
  const record = await getStoredProof(id);
  const hippiusLiveEnabled = isHippiusConfigured();

  return (
    <div className="min-h-screen bg-[#090A0D] obsidian-grid text-[#F3F2EE]">
      <header className="border-b border-white/[0.09] bg-[#090A0D]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <Link href="/?source=snapshot" className="flex items-center gap-2.5">
            <RefractPrismMark className="h-5 w-5" stroke="#F3F2EE" />
            <span className="text-xs font-semibold tracking-[0.14em] text-[#F3F2EE]">
              REFRACT PUBLIC PROOF
            </span>
          </Link>
          <Link
            href="/?source=snapshot"
            className="inline-flex items-center gap-1.5 rounded bg-[#F3F2EE] px-3.5 py-2 text-xs font-semibold text-[#090A0D] hover:bg-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Verify Your Own Screenshot or Payout
          </Link>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-4 py-7 sm:px-6">
        {!record ? (
          <section className="rounded-md border border-white/[0.11] bg-[#101216] p-8 text-center">
            <ShieldQuestion className="mx-auto h-10 w-10 text-[#8E939E]" />
            <h1 className="mt-4 text-lg font-semibold text-[#F3F2EE]">
              Proof Record Not Found or Expired
            </h1>
            <p className="mx-auto mt-2 max-w-[54ch] text-sm text-[#8E939E]">
              Public Refract proofs are stored redacted for 60 days. Raw emails and recipient
              addresses are never retained on the server.
            </p>
            <Link
              href="/?source=snapshot"
              className="mt-5 inline-flex items-center gap-1.5 rounded bg-[#F3F2EE] px-4 py-2 text-xs font-semibold text-[#090A0D] hover:bg-white"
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
            onchainAttestation={record.onchainAttestation}
            decentralizedArchive={record.decentralizedArchive}
            hippiusLiveEnabled={hippiusLiveEnabled}
          />
        ) : (
          <EmailReceiptView
            id={record.id}
            receipt={record.receipt as EmailProofReceipt}
            expiresAtUtc={record.expiresAtUtc}
            onchainAttestation={record.onchainAttestation}
            decentralizedArchive={record.decentralizedArchive}
            hippiusLiveEnabled={hippiusLiveEnabled}
          />
        )}
      </main>
    </div>
  );
}
