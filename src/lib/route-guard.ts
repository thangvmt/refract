import { NextResponse, type NextRequest } from "next/server";
import {
  createMemoryBudgetStore,
  createRedisBudgetStore,
  getBudgetConfigFromEnv,
  hashIpAddress,
  isValidJudgeToken,
  verifyTurnstileToken,
  type BudgetConfig,
  type BudgetStore,
  type VerifyPool,
} from "./budget-guard";

export const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

const globalStoreHolder = globalThis as typeof globalThis & {
  __refractFallbackStore?: BudgetStore;
};

export function resolveBudgetStore(): BudgetStore {
  const redisStore = createRedisBudgetStore();
  if (redisStore) return redisStore;
  if (!globalStoreHolder.__refractFallbackStore) {
    globalStoreHolder.__refractFallbackStore = createMemoryBudgetStore();
  }
  return globalStoreHolder.__refractFallbackStore;
}

export interface LiveGateContext {
  pool: VerifyPool;
  config: BudgetConfig;
  store: BudgetStore;
  ipHash: string;
  dayKey: string;
}

export async function authorizeLivePoolRequest(params: {
  request: NextRequest;
  byok?: {
    chutesApiKey?: string;
    desearchApiKey?: string;
    macrocosmosApiKey?: string;
  };
  judgeToken?: string;
  turnstileToken?: string;
  requiredServerEnvKeys: Array<
    "CHUTES_API_KEY" | "DESEARCH_API_KEY" | "MACROCOSMOS_API_KEY"
  >;
}): Promise<{ ok: true; context: LiveGateContext } | { ok: false; response: NextResponse }> {
  const config = getBudgetConfigFromEnv();
  const hasAnyByok = Boolean(
    params.byok &&
      (params.byok.chutesApiKey?.trim() ||
        params.byok.desearchApiKey?.trim() ||
        params.byok.macrocosmosApiKey?.trim())
  );
  const suppliedJudgeToken =
    params.judgeToken ?? params.request.headers.get("x-judge-token");
  const pool: VerifyPool = hasAnyByok
    ? "BYOK"
    : isValidJudgeToken(suppliedJudgeToken)
      ? "JUDGE"
      : "PUBLIC";

  if (!config.liveVerifyEnabled) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "LIVE_VERIFY_KILLSWITCH_ACTIVE",
          budget_mode: "SNAPSHOT_ONLY_KILLSWITCH",
          fallbackMode: "SNAPSHOT",
        },
        { status: 503, headers: NO_STORE_HEADERS }
      ),
    };
  }

  if (
    pool === "PUBLIC" &&
    params.requiredServerEnvKeys.some((k) => !process.env[k]?.trim())
  ) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "LIVE_SUBNET_KEYS_NOT_CONFIGURED",
          fallbackMode: "SNAPSHOT",
        },
        { status: 503, headers: NO_STORE_HEADERS }
      ),
    };
  }

  const forwardedFor = params.request.headers.get("x-forwarded-for") ?? "";
  const clientIp = forwardedFor.split(",")[0]?.trim() || "127.0.0.1";
  const ipHash = hashIpAddress(clientIp);

  if (pool === "PUBLIC") {
    const turnstileOk = await verifyTurnstileToken(params.turnstileToken, clientIp);
    if (!turnstileOk) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "TURNSTILE_VERIFICATION_FAILED", fallbackMode: "SNAPSHOT" },
          { status: 403, headers: NO_STORE_HEADERS }
        ),
      };
    }
  }

  return {
    ok: true,
    context: {
      pool,
      config,
      store: resolveBudgetStore(),
      ipHash,
      dayKey: new Date().toISOString().slice(0, 10),
    },
  };
}
