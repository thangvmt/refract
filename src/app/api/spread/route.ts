import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  hydrateClaimReceiptWithSpread,
  ProofStoreError,
  verifyProofSignature,
} from "@/lib/proof-store";
import { authorizeLivePoolRequest, NO_STORE_HEADERS } from "@/lib/route-guard";
import {
  ProofReceiptSchema,
  type ProofReceipt,
  type SpreadContext,
  type SubnetTraceEntry,
} from "@/lib/schemas";
import { buildSn13Keywords, fetchSpreadWithSn13 } from "@/lib/subnets/sn13-macrocosmos";
import { parseClaimAssets } from "@/lib/rule-engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SpreadRequestSchema = z.object({
  exchange: z.string().max(64).default("UNKNOWN"),
  asset: z.string().min(1).max(32),
  pair: z.string().max(48).nullable().optional(),
  receipt: ProofReceiptSchema.optional(),
  proofSignature: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  turnstileToken: z.string().max(2048).optional(),
  judgeToken: z.string().max(256).optional(),
  byok: z
    .object({
      chutesApiKey: z.string().max(256).optional(),
      desearchApiKey: z.string().max(256).optional(),
      macrocosmosApiKey: z.string().max(256).optional(),
    })
    .optional(),
});

interface CachedSpreadResult {
  spread: SpreadContext;
  trace: SubnetTraceEntry;
}

export async function POST(request: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON_BODY" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = SpreadRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_SPREAD_REQUEST",
        issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const reqData = parsed.data;
  if (reqData.receipt) {
    try {
      if (!verifyProofSignature({ kind: "CLAIM", receipt: reqData.receipt }, reqData.proofSignature)) {
        return NextResponse.json(
          { error: "UNSIGNED_OR_INVALID_PROOF_SIGNATURE" },
          { status: 403, headers: NO_STORE_HEADERS }
        );
      }
    } catch (err) {
      if (err instanceof ProofStoreError) {
        return NextResponse.json(
          { error: err.message },
          { status: err.statusCode, headers: NO_STORE_HEADERS }
        );
      }
      throw err;
    }
  }

  const gate = await authorizeLivePoolRequest({
    request,
    byok: reqData.byok,
    judgeToken: reqData.judgeToken,
    turnstileToken: reqData.turnstileToken,
    requiredServerEnvKeys: ["MACROCOSMOS_API_KEY"],
  });
  if (!gate.ok) return gate.response;

  const { pool, config, store, ipHash, dayKey } = gate.context;
  const boundClaim = reqData.receipt?.claim;
  const boundExchange = boundClaim ? boundClaim.exchange : reqData.exchange;
  const boundAssetRaw = boundClaim ? boundClaim.asset : reqData.asset;
  const boundAsset = parseClaimAssets(boundAssetRaw)[0] ?? boundAssetRaw;
  const boundPair = boundClaim ? boundClaim.pair : reqData.pair;
  const keywords = buildSn13Keywords(boundExchange, boundAsset, boundPair);
  const cacheKey = `refract:cache:spread:${createHash("sha256")
    .update(JSON.stringify({ keywords }))
    .digest("hex")}`;

  try {
    if (pool !== "BYOK") {
      const cached = await store.getJson<CachedSpreadResult>(cacheKey);
      if (cached) {
        let hydratedReceipt: ProofReceipt | undefined;
        let hydratedSignature: string | null | undefined;
        if (reqData.receipt) {
          const hydrated = hydrateClaimReceiptWithSpread({
            receipt: reqData.receipt,
            proofSignature: reqData.proofSignature,
            spread: cached.spread,
            trace: cached.trace,
          });
          hydratedReceipt = hydrated.receipt;
          hydratedSignature = hydrated.proofSignature;
        }
        return NextResponse.json(
          {
            spread: cached.spread,
            trace: cached.trace,
            ...(hydratedReceipt ? { hydratedReceipt } : {}),
            ...(hydratedSignature ? { proofSignature: hydratedSignature } : {}),
            cacheHit: true,
            pool,
            actualCostUsd: 0,
          },
          { status: 200, headers: NO_STORE_HEADERS }
        );
      }
    }

    const reservation = await store.reserve({
      pool,
      ipHash,
      dayKey,
      config,
    });
    if (!reservation.allowed) {
      return NextResponse.json(
        {
          error: reservation.reason ?? "BUDGET_OR_RATE_LIMIT_EXCEEDED",
          pool,
          fallbackMode: "UNAVAILABLE",
        },
        { status: reservation.httpStatus ?? 429, headers: NO_STORE_HEADERS }
      );
    }

    let actualCostUsd = 0;
    try {
      const result = await fetchSpreadWithSn13({
        keywords,
        apiKey: reqData.byok?.macrocosmosApiKey,
        allowServerEnvKey: pool !== "BYOK",
        timeoutMs: 18_000,
      });
      actualCostUsd = result.trace.actualCostUsd ?? 0;

      if (pool !== "BYOK" && result.spread.status === "LIVE_SUBNET") {
        await store.setJson(cacheKey, result, 86_400);
      }

      let hydratedReceipt: ProofReceipt | undefined;
      let hydratedSignature: string | null | undefined;
      if (reqData.receipt) {
        const hydrated = hydrateClaimReceiptWithSpread({
          receipt: reqData.receipt,
          proofSignature: reqData.proofSignature,
          spread: result.spread,
          trace: result.trace,
        });
        hydratedReceipt = hydrated.receipt;
        hydratedSignature = hydrated.proofSignature;
      }

      return NextResponse.json(
        {
          spread: result.spread,
          trace: result.trace,
          ...(hydratedReceipt ? { hydratedReceipt } : {}),
          ...(hydratedSignature ? { proofSignature: hydratedSignature } : {}),
          cacheHit: false,
          pool,
          actualCostUsd,
        },
        { status: 200, headers: NO_STORE_HEADERS }
      );
    } finally {
      await store.settle(reservation, actualCostUsd);
    }
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : "SN13_SPREAD_FAILED",
        fallbackMode: "UNAVAILABLE",
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
