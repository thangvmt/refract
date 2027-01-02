import { NextResponse, type NextRequest } from "next/server";
import {
  submitBittensorAttestation,
  type BittensorAttestation,
} from "@/lib/bittensor-attest";
import { hashIpAddress } from "@/lib/budget-guard";
import {
  attachDecentralizedArchive,
  attachOnchainAttestation,
  checkProofPublishRateLimit,
  getStoredProof,
  PROOF_TTL_SECONDS,
  ProofStoreError,
  saveStoredProof,
} from "@/lib/proof-store";
import { NO_STORE_HEADERS, resolveBudgetStore } from "@/lib/route-guard";
import {
  archiveProofManifestToHippius,
  archiveProofToHippius,
  isHippiusConfigured,
  type HippiusArchive,
} from "@/lib/subnets/sn75-hippius";

export const maxDuration = 60;

export async function POST(request: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const forwardedFor = request.headers.get("x-forwarded-for") ?? "";
  const clientIp = forwardedFor.split(",")[0]?.trim() || "127.0.0.1";
  const ipHash = hashIpAddress(clientIp);
  const dayKey = new Date().toISOString().slice(0, 10);
  const store = resolveBudgetStore();

  const rate = await checkProofPublishRateLimit(ipHash, dayKey, store);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "PROOF_PUBLISH_DAILY_LIMIT_EXCEEDED" },
      { status: 429, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const record = await saveStoredProof(rawBody, store);
    let onchainAttestation: BittensorAttestation | null = record.onchainAttestation ?? null;
    let decentralizedArchive: HippiusArchive | null = record.decentralizedArchive ?? null;

    const shouldAttest =
      !onchainAttestation &&
      Boolean(process.env.BITTENSOR_ATTESTOR_SEED?.trim()) &&
      process.env.BITTENSOR_ONCHAIN_ATTEST_ENABLED !== "false";
    const shouldArchive = !decentralizedArchive && isHippiusConfigured();

    if (shouldAttest || shouldArchive) {
      const [attestRes, archiveRes] = await Promise.allSettled([
        shouldAttest
          ? submitBittensorAttestation({
              kind: record.kind,
              verdict: record.receipt.verdict,
              receiptHash: record.receiptHash,
              timeoutMs: 25_000,
              lockWaitMs: 24_000,
            })
          : Promise.resolve(null),
        shouldArchive
          ? archiveProofToHippius({
              id: record.id,
              kind: record.kind,
              receiptHash: record.receiptHash,
              recordPayload: record.receipt,
              timeoutMs: 8_000,
            })
          : Promise.resolve(null),
      ]);

      if (attestRes.status === "fulfilled" && attestRes.value) {
        onchainAttestation = attestRes.value;
        await attachOnchainAttestation(record.id, onchainAttestation, store);
      }
      if (archiveRes.status === "fulfilled" && archiveRes.value) {
        decentralizedArchive = archiveRes.value;
        await attachDecentralizedArchive(record.id, decentralizedArchive, store);
        await archiveProofManifestToHippius({
          id: record.id,
          kind: record.kind,
          receiptHash: record.receiptHash,
          vaultObjectKey: decentralizedArchive.objectKey,
          vaultSha256: decentralizedArchive.sha256,
          onchainAttestation: onchainAttestation ?? null,
          timeoutMs: 5_000,
        }).catch(() => null);
      }
    }

    const attestationStatus = onchainAttestation
      ? "ANCHORED"
      : shouldAttest
        ? "PENDING"
        : "DISABLED";

    return NextResponse.json(
      {
        id: record.id,
        url: `/proof/${record.id}`,
        receiptHash: record.receiptHash,
        kind: record.kind,
        expiresInDays: Math.round(PROOF_TTL_SECONDS / 86_400),
        onchainAttestation,
        attestationStatus,
        decentralizedArchive,
      },
      { status: 201, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    const status = err instanceof ProofStoreError ? err.statusCode : 400;
    const message = err instanceof Error ? err.message : "Invalid proof payload";
    return NextResponse.json(
      { error: message },
      { status, headers: NO_STORE_HEADERS }
    );
  }
}

export async function GET(request: NextRequest) {
  const id = request.nextUrl.searchParams.get("id")?.trim() ?? "";
  if (!id) {
    return NextResponse.json(
      { error: "Missing proof id" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const record = await getStoredProof(id, resolveBudgetStore());
  if (!record) {
    return NextResponse.json(
      { error: "Proof not found or expired" },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  return NextResponse.json({ proof: record }, { headers: NO_STORE_HEADERS });
}
