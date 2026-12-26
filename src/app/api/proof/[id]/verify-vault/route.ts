import { NextResponse } from "next/server";
import { getStoredProof } from "@/lib/proof-store";
import { computeReceiptHash } from "@/lib/rule-engine";
import { NO_STORE_HEADERS, resolveBudgetStore } from "@/lib/route-guard";
import {
  fetchProofFromHippius,
  isHippiusConfigured,
} from "@/lib/subnets/sn75-hippius";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function recomputeClaimReceiptHash(receipt: unknown): string | null {
  if (!receipt || typeof receipt !== "object") return null;
  const copy = { ...(receipt as Record<string, unknown>) };
  delete copy.receiptHash;
  delete copy.generatedAtUtc;
  try {
    return computeReceiptHash(copy);
  } catch {
    return null;
  }
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const record = await getStoredProof(id, resolveBudgetStore());

  if (!record) {
    return NextResponse.json(
      { error: "Proof not found or expired" },
      { status: 404, headers: NO_STORE_HEADERS }
    );
  }

  const archive = record.decentralizedArchive;
  if (!archive) {
    return NextResponse.json(
      {
        available: false,
        verified: false,
        netUid: 75,
        provider: "SN75_HIPPIUS",
        reason: "Proof was not archived to SN75 Hippius.",
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  if (!isHippiusConfigured()) {
    return NextResponse.json(
      {
        available: false,
        verified: false,
        netUid: 75,
        provider: "SN75_HIPPIUS",
        reason: "SN75 Hippius read credentials are not configured on this server.",
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  try {
    const fetched = await fetchProofFromHippius({
      id: record.id,
      endpoint: archive.endpoint,
      bucket: archive.bucket,
      objectKey: archive.objectKey,
      timeoutMs: 10_000,
    });

    const integritySource =
      record.storageSource === "SN75_MANIFEST"
        ? "SN75_MANIFEST_SHA"
        : record.storageSource === "SN75_SELF_RECOVERY"
          ? "VAULT_SELF_RECOVERY_ONLY"
          : "REDIS_EXPECTED_SHA";
    const hasIndependentExpectedSha = integritySource !== "VAULT_SELF_RECOVERY_ONLY";
    const shaMatch = hasIndependentExpectedSha && fetched.fetchedSha256 === archive.sha256;
    const receiptHashMatch = fetched.envelope.receiptHash === record.receiptHash;
    const recomputedReceiptHash =
      record.kind === "CLAIM" ? recomputeClaimReceiptHash(fetched.envelope.receipt) : null;
    const recomputedReceiptHashMatch =
      recomputedReceiptHash === null ? null : recomputedReceiptHash === record.receiptHash;
    const verified =
      receiptHashMatch &&
      (recomputedReceiptHashMatch === null || recomputedReceiptHashMatch) &&
      (hasIndependentExpectedSha ? shaMatch : false);

    return NextResponse.json(
      {
        available: true,
        verified,
        netUid: 75,
        provider: "SN75_HIPPIUS",
        bucket: fetched.bucket,
        objectKey: fetched.objectKey,
        integritySource,
        expectedSha256: hasIndependentExpectedSha ? archive.sha256 : null,
        fetchedSha256: fetched.fetchedSha256,
        shaMatch,
        receiptHashMatch,
        recomputedReceiptHash,
        recomputedReceiptHashMatch,
        byteLength: fetched.byteLength,
        latencyMs: fetched.latencyMs,
        archivedAtUtc: fetched.envelope.archivedAtUtc,
        envelope: fetched.envelope,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        available: true,
        verified: false,
        netUid: 75,
        provider: "SN75_HIPPIUS",
        bucket: archive.bucket,
        objectKey: archive.objectKey,
        error: err instanceof Error ? err.message : "SN75_READ_FAILED",
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }
}
