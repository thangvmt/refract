import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  createMemoryBudgetStore,
  createRedisBudgetStore,
  getBudgetConfigFromEnv,
  hashIpAddress,
  isValidJudgeToken,
  verifyTurnstileToken,
  type BudgetStore,
  type VerifyPool,
} from "@/lib/budget-guard";
import { buildPipelineCacheKey, runVerificationPipeline } from "@/lib/pipeline";
import { ClaimFieldsSchema, type ProofReceipt } from "@/lib/schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VerifyRequestSchema = z.object({
  mode: z.enum(["SNAPSHOT", "LIVE"]).default("SNAPSHOT"),
  snapshotId: z
    .enum([
      "binance_chr_btc_verified",
      "binance_chr_all_spot_refuted",
      "no_source_rumor_unverified",
    ])
    .optional(),
  claimText: z.string().max(4000).optional(),
  imageBase64: z.string().max(3_000_000).optional(),
  officialUrlHint: z.string().url().max(500).optional(),
  claimOverride: ClaimFieldsSchema.partial().optional(),
  disabledSubnets: z.array(z.number().int().positive()).max(6).optional(),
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

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

let fallbackStore: BudgetStore | null = null;
function resolveBudgetStore(): BudgetStore {
  const redisStore = createRedisBudgetStore();
  if (redisStore) return redisStore;
  if (!fallbackStore) {
    fallbackStore = createMemoryBudgetStore();
  }
  return fallbackStore;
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

  const parsed = VerifyRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_VERIFY_REQUEST",
        issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const reqData = parsed.data;
  if (reqData.mode === "SNAPSHOT") {
    const { receipt } = await runVerificationPipeline({
      mode: "SNAPSHOT",
      snapshotId: reqData.snapshotId,
      claimOverride: reqData.claimOverride,
      disabledSubnets: reqData.disabledSubnets,
    });
    return NextResponse.json(
      {
        receipt,
        cacheHit: false,
        pool: "SNAPSHOT",
        actualCostUsd: 0,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  const config = getBudgetConfigFromEnv();
  const hasAnyByok = Boolean(
    reqData.byok &&
      (reqData.byok.chutesApiKey?.trim() ||
        reqData.byok.desearchApiKey?.trim() ||
        reqData.byok.macrocosmosApiKey?.trim())
  );
  const suppliedJudgeToken =
    reqData.judgeToken ?? request.headers.get("x-judge-token");
  const pool: VerifyPool = hasAnyByok
    ? "BYOK"
    : isValidJudgeToken(suppliedJudgeToken)
      ? "JUDGE"
      : "PUBLIC";

  if (!config.liveVerifyEnabled) {
    return NextResponse.json(
      {
        error: "LIVE_VERIFY_KILLSWITCH_ACTIVE",
        budget_mode: "SNAPSHOT_ONLY_KILLSWITCH",
        fallbackMode: "SNAPSHOT",
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  if (
    pool === "PUBLIC" &&
    (!process.env.CHUTES_API_KEY || !process.env.DESEARCH_API_KEY)
  ) {
    return NextResponse.json(
      {
        error: "LIVE_SUBNET_KEYS_NOT_CONFIGURED",
        fallbackMode: "SNAPSHOT",
      },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const forwardedFor = request.headers.get("x-forwarded-for") ?? "";
  const clientIp = forwardedFor.split(",")[0]?.trim() || "127.0.0.1";
  const ipHash = hashIpAddress(clientIp);

  if (pool === "PUBLIC") {
    const turnstileOk = await verifyTurnstileToken(reqData.turnstileToken, clientIp);
    if (!turnstileOk) {
      return NextResponse.json(
        { error: "TURNSTILE_VERIFICATION_FAILED", fallbackMode: "SNAPSHOT" },
        { status: 403, headers: NO_STORE_HEADERS }
      );
    }
  }

  const store = resolveBudgetStore();
  const cacheKey = buildPipelineCacheKey(reqData);

  try {
    if (pool !== "BYOK") {
      const cached = await store.getJson<ProofReceipt>(cacheKey);
      if (cached) {
        return NextResponse.json(
          {
            receipt: cached,
            cacheHit: true,
            pool,
            actualCostUsd: 0,
          },
          { status: 200, headers: NO_STORE_HEADERS }
        );
      }
    }

    const dayKey = new Date().toISOString().slice(0, 10);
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
          fallbackMode: "SNAPSHOT",
        },
        { status: reservation.httpStatus ?? 429, headers: NO_STORE_HEADERS }
      );
    }

    let actualCostUsd = 0;
    try {
      const result = await runVerificationPipeline({
        mode: "LIVE",
        claimText: reqData.claimText,
        imageBase64: reqData.imageBase64,
        officialUrlHint: reqData.officialUrlHint,
        claimOverride: reqData.claimOverride,
        disabledSubnets: reqData.disabledSubnets,
        byokOnly: pool === "BYOK",
        byok: reqData.byok,
      });
      actualCostUsd = result.totalCostUsd;

      if (pool !== "BYOK") {
        await store.setJson(cacheKey, result.receipt, 86_400);
      }

      return NextResponse.json(
        {
          receipt: result.receipt,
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
        error: err instanceof Error ? err.message : "LIVE_VERIFICATION_FAILED",
        fallbackMode: "SNAPSHOT",
      },
      { status: 500, headers: NO_STORE_HEADERS }
    );
  }
}
