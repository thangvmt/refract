"use client";

import { useState } from "react";
import { CheckCircle2, Copy, Database, Loader2, ShieldCheck, XCircle } from "lucide-react";

interface OnchainVerifyResponse {
  testnetRemark: {
    available: boolean;
    verified: boolean;
    blockNumber: number | null;
    blockHash: string | null;
    extrinsicHash: string | null;
    remarkPayload: string | null;
    rpcEndpoint: string;
    error?: string;
  };
  sn19FinneyAnchor: {
    available: boolean;
    status?: "VERIFIED" | "MISMATCH" | "UNAVAILABLE";
    verified: boolean;
    blockNumber: number | null;
    expectedBlockHash: string | null;
    liveBlockHash: string | null;
    rpcProvider: string;
    primaryError?: string;
    latencyMs: number;
    error?: string;
  };
}

interface VaultVerifyResponse {
  available: boolean;
  verified: boolean;
  bucket?: string;
  objectKey?: string;
  integritySource?: "REDIS_EXPECTED_SHA" | "SN75_MANIFEST_SHA" | "VAULT_SELF_RECOVERY_ONLY";
  expectedSha256?: string | null;
  fetchedSha256?: string;
  shaMatch?: boolean;
  receiptHashMatch?: boolean;
  recomputedReceiptHashMatch?: boolean | null;
  byteLength?: number;
  latencyMs?: number;
  envelope?: unknown;
  reason?: string;
  error?: string;
}

export function ProofSelfVerifyBar({
  proofId,
  hasOnchain,
  canAnchor = false,
  hasHippius,
  hippiusLiveEnabled = true,
  hasFinneyAnchor,
  blockNumber,
  extrinsicHash,
  remarkPayload,
  vaultBucket,
  vaultKey,
  vaultSha256,
}: {
  proofId: string;
  hasOnchain: boolean;
  canAnchor?: boolean;
  hasHippius: boolean;
  hippiusLiveEnabled?: boolean;
  hasFinneyAnchor: boolean;
  blockNumber?: number | null;
  extrinsicHash?: string | null;
  remarkPayload?: string | null;
  vaultBucket?: string | null;
  vaultKey?: string | null;
  vaultSha256?: string | null;
}) {
  const [onchainLoading, setOnchainLoading] = useState(false);
  const [onchainResult, setOnchainResult] = useState<OnchainVerifyResponse | null>(null);
  const [vaultLoading, setVaultLoading] = useState(false);
  const [vaultResult, setVaultResult] = useState<VaultVerifyResponse | null>(null);
  const [showVaultJson, setShowVaultJson] = useState(false);
  const [copiedTx, setCopiedTx] = useState(false);
  const [anchorLoading, setAnchorLoading] = useState(false);
  const [anchorNotice, setAnchorNotice] = useState<string | null>(null);
  const [anchoredBlock, setAnchoredBlock] = useState<number | null>(null);
  const [anchoredTx, setAnchoredTx] = useState<string | null>(null);
  const [anchoredRemark, setAnchoredRemark] = useState<string | null>(null);

  const effectiveHasOnchain = hasOnchain || anchoredBlock !== null;
  const effectiveBlockNumber = anchoredBlock ?? blockNumber;
  const effectiveTx = anchoredTx ?? extrinsicHash;
  const effectiveRemark = anchoredRemark ?? remarkPayload;

  async function handleAnchor() {
    setAnchorLoading(true);
    setAnchorNotice(null);
    try {
      const res = await fetch(`/api/proof/${encodeURIComponent(proofId)}/anchor`, {
        method: "POST",
      });
      const json = (await res.json()) as {
        anchored?: boolean;
        attestationStatus?: string;
        onchainAttestation?: {
          blockNumber?: number;
          extrinsicHash?: string;
          remarkPayload?: string;
        } | null;
        error?: string;
      };
      if (json.anchored && json.onchainAttestation) {
        setAnchoredBlock(json.onchainAttestation.blockNumber ?? null);
        setAnchoredTx(json.onchainAttestation.extrinsicHash ?? null);
        setAnchoredRemark(json.onchainAttestation.remarkPayload ?? null);
        setAnchorNotice(null);
      } else {
        setAnchorNotice("Signer busy (PENDING) - retry in a few seconds.");
      }
    } catch {
      setAnchorNotice("Signer busy (PENDING) - retry in a few seconds.");
    } finally {
      setAnchorLoading(false);
    }
  }

  async function handleVerifyOnchain() {
    setOnchainLoading(true);
    try {
      const res = await fetch(`/api/proof/${encodeURIComponent(proofId)}/verify-onchain`);
      const json = (await res.json()) as OnchainVerifyResponse;
      setOnchainResult(json);
    } catch {
      setOnchainResult({
        testnetRemark: {
          available: hasOnchain,
          verified: false,
          blockNumber: blockNumber ?? null,
          blockHash: null,
          extrinsicHash: extrinsicHash ?? null,
          remarkPayload: null,
          rpcEndpoint: "wss://test.finney.opentensor.ai:443",
          error: "NETWORK_ERROR",
        },
        sn19FinneyAnchor: {
          available: hasFinneyAnchor,
          verified: false,
          blockNumber: null,
          expectedBlockHash: null,
          liveBlockHash: null,
          rpcProvider: "SN19_BLOCKMACHINE",
          latencyMs: 0,
          error: "NETWORK_ERROR",
        },
      });
    } finally {
      setOnchainLoading(false);
    }
  }

  async function handleVerifyVault() {
    setVaultLoading(true);
    try {
      const res = await fetch(`/api/proof/${encodeURIComponent(proofId)}/verify-vault`);
      const json = (await res.json()) as VaultVerifyResponse;
      setVaultResult(json);
    } catch {
      setVaultResult({
        available: hasHippius,
        verified: false,
        error: "NETWORK_ERROR",
      });
    } finally {
      setVaultLoading(false);
    }
  }

  async function handleCopyTx() {
    if (!effectiveTx) return;
    try {
      await navigator.clipboard.writeText(effectiveTx);
      setCopiedTx(true);
      setTimeout(() => setCopiedTx(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted browsers
    }
  }

  return (
    <div className="mt-4 space-y-2.5">
      {/* Onchain Testnet Remark + SN19 Blockmachine */}
      <div className="rounded border border-[#2EA06F]/35 bg-[#2EA06F]/[0.06] px-3.5 py-3 text-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1 font-mono">
            <div className="text-[#6EE7B7]">
              {effectiveHasOnchain
                ? `Bittensor Testnet Remark · Block #${effectiveBlockNumber}`
                : "Bittensor Testnet Remark: Off-chain receipt (live proofs anchor via system.remark)"}
            </div>
            {effectiveTx && (
              <div className="break-all text-[#A1A5B0]">TX: {effectiveTx}</div>
            )}
            {effectiveRemark && (
              <div className="break-all text-[#8E939E]">Remark: {effectiveRemark}</div>
            )}
            {anchorNotice && (
              <div className="text-amber-200">{anchorNotice}</div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {effectiveTx && (
              <button
                type="button"
                onClick={() => void handleCopyTx()}
                className="inline-flex items-center gap-1 rounded border border-white/[0.14] bg-[#090A0D] px-2.5 py-1.5 font-mono text-xs text-[#D7D9DF] hover:border-white/[0.28]"
              >
                <Copy className="h-3 w-3" />
                {copiedTx ? "Copied TX" : "Copy TX"}
              </button>
            )}
            {!effectiveHasOnchain && canAnchor && (
              <button
                type="button"
                disabled={anchorLoading}
                onClick={() => void handleAnchor()}
                className="inline-flex items-center gap-1.5 rounded border border-amber-500/45 bg-[#090A0D] px-2.5 py-1.5 font-mono text-xs font-medium text-amber-200 hover:bg-amber-500/15 disabled:opacity-50"
              >
                {anchorLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                {anchorLoading ? "Anchoring..." : "Anchor to Testnet"}
              </button>
            )}
            {(effectiveHasOnchain || hasFinneyAnchor) && (
              <button
                type="button"
                disabled={onchainLoading}
                onClick={() => void handleVerifyOnchain()}
                className="inline-flex items-center gap-1.5 rounded border border-[#2EA06F]/50 bg-[#090A0D] px-2.5 py-1.5 font-mono text-xs font-medium text-[#6EE7B7] hover:bg-[#2EA06F]/15 disabled:opacity-50"
              >
                {onchainLoading ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ShieldCheck className="h-3.5 w-3.5" />
                )}
                {onchainLoading ? "Checking RPC..." : "Verify Onchain Live"}
              </button>
            )}
          </div>
        </div>

        {onchainResult && (
          <div className="mt-2.5 space-y-1.5 border-t border-white/[0.08] pt-2.5 font-mono text-xs">
            {onchainResult.testnetRemark.available && (
              <div className="flex flex-wrap items-center gap-1.5">
                {onchainResult.testnetRemark.verified ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#6EE7B7]" />
                ) : (
                  <XCircle className="h-3.5 w-3.5 shrink-0 text-[#FCA5A5]" />
                )}
                <span className={onchainResult.testnetRemark.verified ? "text-[#6EE7B7]" : "text-[#FCA5A5]"}>
                  Testnet RPC Read-Back: {onchainResult.testnetRemark.verified ? "VERIFIED" : "FAILED"}
                </span>
                <span className="break-all text-[#8E939E]">
                  (Block #{onchainResult.testnetRemark.blockNumber ?? "-"}
                  {onchainResult.testnetRemark.error ? `, ${onchainResult.testnetRemark.error}` : ""})
                </span>
              </div>
            )}
            {onchainResult.sn19FinneyAnchor.available && (() => {
              const anchor = onchainResult.sn19FinneyAnchor;
              const isUnavailable =
                anchor.status === "UNAVAILABLE" || (!anchor.verified && !anchor.liveBlockHash);
              const isFallback = anchor.rpcProvider === "OPENTENSOR_FINNEY_FALLBACK";
              const label = anchor.verified
                ? isFallback
                  ? "Finney RPC Hash Match (Opentensor fallback; SN19 window pruned): VERIFIED"
                  : "SN19 Blockmachine Hash Match: VERIFIED"
                : isUnavailable
                  ? "Finney Block Hash Check: UNAVAILABLE"
                  : "SN19 Blockmachine Hash Match: MISMATCH";
              const colorClass = anchor.verified
                ? "text-[#6EE7B7]"
                : isUnavailable
                  ? "text-amber-200"
                  : "text-[#FCA5A5]";
              return (
                <div className="flex flex-wrap items-center gap-1.5">
                  {anchor.verified ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#6EE7B7]" />
                  ) : (
                    <XCircle
                      className={`h-3.5 w-3.5 shrink-0 ${isUnavailable ? "text-amber-300" : "text-[#FCA5A5]"}`}
                    />
                  )}
                  <span className={colorClass}>{label}</span>
                  <span className="break-all text-[#8E939E]">
                    (#{anchor.blockNumber ?? "-"} · {anchor.latencyMs} ms
                    {anchor.primaryError ? ` · SN19: ${anchor.primaryError}` : ""}
                    {anchor.error ? ` · ${anchor.error}` : ""})
                  </span>
                </div>
              );
            })()}
          </div>
        )}
      </div>

      {/* SN75 Hippius Vault (shown only when proof actually has an archive) */}
      {hasHippius && (
      <div className="rounded border border-sky-500/35 bg-sky-500/[0.06] px-3.5 py-3 text-xs">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1 space-y-1 font-mono">
            <div className="text-sky-300">
              {`SN75 Hippius S3 Vault · ${vaultBucket}/${vaultKey}`}
            </div>
            {vaultSha256 && (
              <div className="break-all text-[#A1A5B0]">Vault SHA-256: {vaultSha256}</div>
            )}
            {!hippiusLiveEnabled && (
              <div className="text-[#8E939E]">
                Archived at creation · live vault read disabled (HIPPIUS_STORAGE_ENABLED=false)
              </div>
            )}
          </div>
          {hippiusLiveEnabled && (
            <button
              type="button"
              disabled={vaultLoading}
              onClick={() => void handleVerifyVault()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded border border-sky-500/50 bg-[#090A0D] px-2.5 py-1.5 font-mono text-xs font-medium text-sky-300 hover:bg-sky-500/15 disabled:opacity-50"
            >
              {vaultLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Database className="h-3.5 w-3.5" />
              )}
              {vaultLoading ? "Reading SN75..." : "Verify & Read SN75 Vault"}
            </button>
          )}
        </div>

        {vaultResult && (
          <div className="mt-2.5 space-y-2 border-t border-white/[0.08] pt-2.5 font-mono text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              {vaultResult.verified ? (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#6EE7B7]" />
              ) : (
                <XCircle className="h-3.5 w-3.5 shrink-0 text-[#FCA5A5]" />
              )}
              <span className={vaultResult.verified ? "text-[#6EE7B7]" : "text-[#FCA5A5]"}>
                {vaultResult.verified
                  ? `SN75 VAULT VERIFIED · SHA-256 MATCH (${vaultResult.byteLength} B · ${vaultResult.latencyMs} ms)`
                  : vaultResult.integritySource === "VAULT_SELF_RECOVERY_ONLY"
                    ? `SN75 RECOVERED WITHOUT INDEPENDENT MANIFEST (receiptHash ${vaultResult.recomputedReceiptHashMatch === true ? "recomputed OK" : "check failed"})`
                    : `SN75 CHECK FAILED (${vaultResult.error ?? vaultResult.reason ?? "HASH_MISMATCH"})`}
              </span>
            </div>
            {vaultResult.integritySource && (
              <div className="text-[#8E939E]">
                Integrity source: {vaultResult.integritySource}
              </div>
            )}
            {vaultResult.fetchedSha256 && (
              <div className="break-all text-[#A1A5B0]">
                Fetched SHA-256: {vaultResult.fetchedSha256}
              </div>
            )}
            {vaultResult.envelope !== undefined && (
              <div>
                <button
                  type="button"
                  onClick={() => setShowVaultJson((v) => !v)}
                  className="text-sky-300 underline hover:text-sky-200"
                >
                  {showVaultJson ? "Hide verified SN75 JSON" : "View verified SN75 JSON"}
                </button>
                {showVaultJson && (
                  <pre className="mt-2 max-h-64 overflow-auto rounded border border-white/[0.08] bg-[#090A0D] p-3 text-xs text-[#D7D9DF] break-all whitespace-pre-wrap">
                    {JSON.stringify(vaultResult.envelope, null, 2)}
                  </pre>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      )}
    </div>
  );
}
