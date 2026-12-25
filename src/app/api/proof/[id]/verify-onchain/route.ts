import { NextResponse } from "next/server";
import { verifyBittensorAttestationOnchain } from "@/lib/bittensor-attest";
import { SN19_BLOCKMACHINE_RPC_URL } from "@/lib/finney-anchor";
import { getStoredProof } from "@/lib/proof-store";
import { NO_STORE_HEADERS, resolveBudgetStore } from "@/lib/route-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function verifySn19BlockHash(blockNumber: number, expectedHash: string) {
  const startedAt = Date.now();
  try {
    const res = await fetch(SN19_BLOCKMACHINE_RPC_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "chain_getBlockHash",
        params: [blockNumber],
      }),
      signal: AbortSignal.timeout(6000),
    });
    const latencyMs = Math.max(0, Date.now() - startedAt);
    if (!res.ok) {
      return {
        available: true,
        verified: false,
        blockNumber,
        expectedBlockHash: expectedHash,
        liveBlockHash: null,
        rpcProvider: "SN19_BLOCKMACHINE",
        latencyMs,
        error: `HTTP_${res.status}`,
      };
    }
    const json = (await res.json()) as { result?: string };
    const liveHash =
      typeof json.result === "string" ? json.result.toLowerCase() : null;
    return {
      available: true,
      verified: liveHash === expectedHash.toLowerCase(),
      blockNumber,
      expectedBlockHash: expectedHash.toLowerCase(),
      liveBlockHash: liveHash,
      rpcProvider: "SN19_BLOCKMACHINE",
      latencyMs,
    };
  } catch (err) {
    return {
      available: true,
      verified: false,
      blockNumber,
      expectedBlockHash: expectedHash.toLowerCase(),
      liveBlockHash: null,
      rpcProvider: "SN19_BLOCKMACHINE",
      latencyMs: Math.max(0, Date.now() - startedAt),
      error: err instanceof Error ? err.message : "SN19_RPC_FAILED",
    };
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
      ? verifySn19BlockHash(finneyAnchor.blockNumber, finneyAnchor.blockHash)
      : Promise.resolve({
          available: false,
          verified: false,
          blockNumber: null,
          expectedBlockHash: null,
          liveBlockHash: null,
          rpcProvider: "SN19_BLOCKMACHINE",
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
