import { createHash } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { authorizeLivePoolRequest, NO_STORE_HEADERS } from "@/lib/route-guard";
import type { SpreadContext, SubnetTraceEntry } from "@/lib/schemas";
import { buildSn13Keywords, fetchSpreadWithSn13 } from "@/lib/subnets/sn13-macrocosmos";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SpreadRequestSchema = z.object({
  exchange: z.string().max(64).default("UNKNOWN"),
  asset: z.string().min(1).max(32),
  pair: z.string().max(48).nullable().optional(),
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
  const gate = await authorizeLivePoolRequest({
    request,
    byok: reqData.byok,
    judgeToken: reqData.judgeToken,
    turnstileToken: reqData.turnstileToken,
    requiredServerEnvKeys: ["MACROCOSMOS_API_KEY"],
  });
  if (!gate.ok) return gate.response;

  const { pool, config, store, ipHash, dayKey } = gate.context;
  const keywords = buildSn13Keywords(reqData.exchange, reqData.asset, reqData.pair);
  const cacheKey = `refract:cache:spread:${createHash("sha256")
    .update(JSON.stringify({ keywords }))
    .digest("hex")}`;

  try {
    if (pool !== "BYOK") {
      const cached = await store.getJson<CachedSpreadResult>(cacheKey);
      if (cached) {
        return NextResponse.json(
          {
            spread: cached.spread,
            trace: cached.trace,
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

      return NextResponse.json(
        {
          spread: result.spread,
          trace: result.trace,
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
