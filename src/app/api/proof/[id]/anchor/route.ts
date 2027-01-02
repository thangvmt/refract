import { NextResponse, type NextRequest } from "next/server";
import { submitBittensorAttestation } from "@/lib/bittensor-attest";
import { hashIpAddress } from "@/lib/budget-guard";
import {
  attachOnchainAttestation,
  checkProofPublishRateLimit,
  getStoredProof,
} from "@/lib/proof-store";
import { NO_STORE_HEADERS, resolveBudgetStore } from "@/lib/route-guard";

export const maxDuration = 60;

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const store = resolveBudgetStore();
  const record = await getStoredProof(id, store);

  if (!record) {
    return NextResponse.json(
      { error: "Proof not found or expired" },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }
  if (record.isBuiltinSnapshot) {
    return NextResponse.json(
      { error: "Built-in snapshot proofs cannot be anchored on demand" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
  if (record.onchainAttestation) {
    return NextResponse.json(
      {
        anchored: true,
        attestationStatus: "ANCHORED",
        onchainAttestation: record.onchainAttestation,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  const forwardedFor = request.headers.get("x-forwarded-for") ?? "";
  const clientIp = forwardedFor.split(",")[0]?.trim() || "127.0.0.1";
  const ipHash = hashIpAddress(clientIp);
  const dayKey = new Date().toISOString().slice(0, 10);
  const rate = await checkProofPublishRateLimit(ipHash, dayKey, store);
  if (!rate.allowed) {
    return NextResponse.json(
      { error: "PROOF_PUBLISH_DAILY_LIMIT_EXCEEDED" },
      { status: 429, headers: NO_STORE_HEADERS }
    );
  }

  if (
    !process.env.BITTENSOR_ATTESTOR_SEED?.trim() ||
    process.env.BITTENSOR_ONCHAIN_ATTEST_ENABLED === "false"
  ) {
    return NextResponse.json(
      {
        anchored: false,
        attestationStatus: "DISABLED",
        error: "ONCHAIN_ATTEST_DISABLED",
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const attestation = await submitBittensorAttestation({
      kind: record.kind,
      verdict: record.receipt.verdict,
      receiptHash: record.receiptHash,
      timeoutMs: 25_000,
      lockWaitMs: 24_000,
    });
    await attachOnchainAttestation(record.id, attestation, store);
    return NextResponse.json(
      {
        anchored: true,
        attestationStatus: "ANCHORED",
        onchainAttestation: attestation,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch {
    return NextResponse.json(
      {
        anchored: false,
        attestationStatus: "PENDING",
        error: "TESTNET_SIGNER_BUSY",
      },
      { status: 202, headers: NO_STORE_HEADERS }
    );
  }
}
