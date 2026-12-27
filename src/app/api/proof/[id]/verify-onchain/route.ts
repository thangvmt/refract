import { NextResponse } from "next/server";
import { verifyBittensorAttestationOnchain } from "@/lib/bittensor-attest";
import { verifyFinneyBlockHashOnchain } from "@/lib/finney-anchor";
import { getStoredProof } from "@/lib/proof-store";
import { NO_STORE_HEADERS, resolveBudgetStore } from "@/lib/route-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

  const attestation = record.onchainAttestation ?? null;
  const finneyAnchor = record.receipt.finneyAnchor ?? null;
  const wsEndpoint =
    process.env.BITTENSOR_TESTNET_WS?.trim() ||
    "wss://test.finney.opentensor.ai:443";

  const [remarkRes, sn19Res] = await Promise.all([
    attestation
      ? verifyBittensorAttestationOnchain({
          blockHash: attestation.blockHash,
          extrinsicHash: attestation.extrinsicHash,
          expectedReceiptHash: record.receiptHash,
          wsUrl: wsEndpoint,
          timeoutMs: 18_000,
        })
          .then((r) => ({
            available: true,
            verified: r.verified,
            blockNumber: r.blockNumber,
            blockHash: attestation.blockHash,
            extrinsicHash: attestation.extrinsicHash,
            remarkPayload: r.remarkPayload,
            rpcEndpoint: wsEndpoint,
          }))
          .catch((err) => ({
            available: true,
            verified: false,
            blockNumber: attestation.blockNumber,
            blockHash: attestation.blockHash,
            extrinsicHash: attestation.extrinsicHash,
            remarkPayload: null,
            rpcEndpoint: wsEndpoint,
            error: err instanceof Error ? err.message : "TESTNET_RPC_FAILED",
          }))
      : Promise.resolve({
          available: false,
          verified: false,
          blockNumber: null,
          blockHash: null,
          extrinsicHash: null,
          remarkPayload: null,
          rpcEndpoint: wsEndpoint,
        }),
    finneyAnchor
      ? verifyFinneyBlockHashOnchain({
          blockNumber: finneyAnchor.blockNumber,
          expectedHash: finneyAnchor.blockHash,
        })
      : Promise.resolve({
          available: false,
          status: "UNAVAILABLE" as const,
          verified: false,
          blockNumber: null,
          expectedBlockHash: null,
          liveBlockHash: null,
          rpcProvider: "SN19_BLOCKMACHINE" as const,
          latencyMs: 0,
        }),
  ]);

  return NextResponse.json(
    {
      proofId: record.id,
      receiptHash: record.receiptHash,
      testnetRemark: remarkRes,
      sn19FinneyAnchor: sn19Res,
    },
    { status: 200, headers: NO_STORE_HEADERS }
  );
}
