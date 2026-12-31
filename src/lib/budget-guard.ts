import { createHash, timingSafeEqual } from "node:crypto";
import { Redis } from "@upstash/redis";

export type VerifyPool = "PUBLIC" | "JUDGE" | "BYOK";

export interface BudgetConfig {
  liveVerifyEnabled: boolean;
  globalHardCapUsd: number;
  judgeReserveUsd: number;
  publicDailyCapUsd: number;
  maxInFlight: number;
  publicDailyIpLimit: number;
  estimatedRequestReserveUsd: number;
}

export interface BudgetReservation {
  allowed: boolean;
  pool: VerifyPool;
  reason?: string;
  httpStatus?: number;
  reservedUsd: number;
  reservationId?: string;
  dayKey: string;
  ipHash: string;
  globalSpentUsd?: number;
  poolSpentUsd?: number;
}

export interface BudgetStore {
  reserve(params: {
    pool: VerifyPool;
    ipHash: string;
    dayKey: string;
    config: BudgetConfig;
  }): Promise<BudgetReservation>;
  settle(
    reservation: BudgetReservation,
    actualCostUsd: number
  ): Promise<void>;
  getJson<T>(key: string): Promise<T | null>;
  setJson<T>(key: string, value: T, ttlSeconds: number): Promise<void>;
  setJsonIfAbsent<T>(key: string, value: T, ttlSeconds: number): Promise<boolean>;
}

export function getBudgetConfigFromEnv(): BudgetConfig {
  return {
    liveVerifyEnabled:
      (process.env.LIVE_VERIFY_ENABLED ?? "true").toLowerCase() === "true",
    globalHardCapUsd: Number(process.env.BUDGET_HARD_CAP_USD ?? "25") || 25,
    judgeReserveUsd: Number(process.env.JUDGE_RESERVE_USD ?? "8") || 8,
    publicDailyCapUsd: Number(process.env.PUBLIC_DAILY_CAP_USD ?? "3") || 3,
    maxInFlight: Math.max(1, Number(process.env.MAX_IN_FLIGHT ?? "12") || 12),
    publicDailyIpLimit: Math.max(1, Number(process.env.PUBLIC_DAILY_IP_LIMIT ?? "10") || 10),
    estimatedRequestReserveUsd: 0.05,
  };
}

export function hashIpAddress(ip: string): string {
  return createHash("sha256")
    .update(ip.trim() || "unknown-ip", "utf8")
    .digest("hex")
    .slice(0, 16);
}

export function isValidJudgeToken(candidate: string | null | undefined): boolean {
  const expected = process.env.JUDGE_ACCESS_TOKEN?.trim();
  if (!expected || !candidate) return false;

  const a = Buffer.from(candidate.trim(), "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function verifyTurnstileToken(
  token: string | undefined,
  remoteIp: string
): Promise<boolean> {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    // Fail-closed in production when Turnstile is unconfigured; allow only local dev/test runs
    const isProdRuntime =
      process.env.NODE_ENV === "production" || Boolean(process.env.VERCEL);
    return !isProdRuntime;
  }
  if (!token) return false;

  try {
    const form = new URLSearchParams();
    form.set("secret", secret);
    form.set("response", token);
    if (remoteIp) form.set("remoteip", remoteIp);

    const res = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: form.toString(),
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean };
    return Boolean(data.success);
  } catch {
    return false;
  }
}

const RESERVE_LUA = `
local inflightKey = KEYS[1]
local globalKey = KEYS[2]
local poolKey = KEYS[3]
local ipKey = KEYS[4]

local poolType = ARGV[1]
local maxInFlight = tonumber(ARGV[2])
local reserveUsd = tonumber(ARGV[3])
local globalCap = tonumber(ARGV[4])
local poolCap = tonumber(ARGV[5])
local ipCap = tonumber(ARGV[6])
local publicGlobalSubCap = tonumber(ARGV[7])

local inflight = tonumber(redis.call('GET', inflightKey) or '0')
if inflight >= maxInFlight then
  return {0, 'MAX_IN_FLIGHT_EXCEEDED', tostring(inflight), '0'}
end

if poolType == 'BYOK' then
  local byokIpCount = tonumber(redis.call('GET', ipKey) or '0')
  if byokIpCount >= ipCap then
    return {0, 'IP_DAILY_RATE_LIMIT_EXCEEDED', '0', tostring(byokIpCount)}
  end
  local newIp = redis.call('INCR', ipKey)
  if newIp == 1 then
    redis.call('EXPIRE', ipKey, 86400)
  end
  redis.call('INCR', inflightKey)
  redis.call('EXPIRE', inflightKey, 120)
  return {1, 'OK', tostring(redis.call('GET', globalKey) or '0'), '0'}
end

local globalSpent = tonumber(redis.call('GET', globalKey) or '0')
if globalSpent + reserveUsd > globalCap then
  return {0, 'GLOBAL_BUDGET_CAP_EXCEEDED', tostring(globalSpent), '0'}
end

local poolSpent = tonumber(redis.call('GET', poolKey) or '0')
if poolSpent + reserveUsd > poolCap then
  return {0, poolType .. '_POOL_CAP_EXCEEDED', tostring(globalSpent), tostring(poolSpent)}
end

if poolType == 'PUBLIC' then
  if globalSpent + reserveUsd > publicGlobalSubCap then
    return {0, 'PUBLIC_RESERVE_PROTECTING_JUDGE_POOL', tostring(globalSpent), tostring(poolSpent)}
  end
  local ipCount = tonumber(redis.call('GET', ipKey) or '0')
  if ipCount >= ipCap then
    return {0, 'IP_DAILY_RATE_LIMIT_EXCEEDED', tostring(globalSpent), tostring(ipCount)}
  end
  local newIp = redis.call('INCR', ipKey)
  if newIp == 1 then
    redis.call('EXPIRE', ipKey, 86400)
  end
end

redis.call('INCR', inflightKey)
redis.call('EXPIRE', inflightKey, 120)

local nextGlobal = redis.call('INCRBYFLOAT', globalKey, reserveUsd)
local nextPool = redis.call('INCRBYFLOAT', poolKey, reserveUsd)
if poolType == 'PUBLIC' then
  redis.call('EXPIRE', poolKey, 172800)
end

return {1, 'OK', tostring(nextGlobal), tostring(nextPool)}
`;

const SETTLE_LUA = `
local inflightKey = KEYS[1]
local globalKey = KEYS[2]
local poolKey = KEYS[3]
local refundUsd = tonumber(ARGV[1])

local inflight = tonumber(redis.call('GET', inflightKey) or '0')
if inflight > 0 then
  redis.call('DECR', inflightKey)
end

if refundUsd > 0 then
  local g = tonumber(redis.call('GET', globalKey) or '0')
  local nextG = math.max(0, g - refundUsd)
  redis.call('SET', globalKey, tostring(nextG))

  local p = tonumber(redis.call('GET', poolKey) or '0')
  local nextP = math.max(0, p - refundUsd)
  redis.call('SET', poolKey, tostring(nextP))
end

return 1
`;

export function createRedisBudgetStore(
  url = process.env.UPSTASH_REDIS_REST_URL,
  token = process.env.UPSTASH_REDIS_REST_TOKEN
): BudgetStore | null {
  if (!url || !token) return null;
  const redis = new Redis({ url, token });

  return {
    async reserve({ pool, ipHash, dayKey, config }) {
      if (!config.liveVerifyEnabled) {
        return {
          allowed: false,
          pool,
          reason: "LIVE_VERIFY_KILLSWITCH_ACTIVE",
          httpStatus: 503,
          reservedUsd: 0,
          dayKey,
          ipHash,
        };
      }

      const poolKey =
        pool === "JUDGE"
          ? "refract:budget:judge_usd"
          : pool === "BYOK"
            ? `refract:budget:byok:${dayKey}`
            : `refract:budget:public:${dayKey}`;
      const ipKey =
        pool === "BYOK"
          ? `refract:ratelimit:byok:ip:${ipHash}:${dayKey}`
          : `refract:ratelimit:ip:${ipHash}:${dayKey}`;
      const poolCap =
        pool === "JUDGE" ? config.judgeReserveUsd : config.publicDailyCapUsd;
      const publicGlobalSubCap = Math.max(
        0,
        config.globalHardCapUsd - config.judgeReserveUsd
      );
      const effectiveReserveUsd =
        pool === "BYOK" ? 0 : config.estimatedRequestReserveUsd;

      const raw = (await redis.eval(
        RESERVE_LUA,
        [
          "refract:inflight",
          "refract:budget:global_usd",
          poolKey,
          ipKey,
        ],
        [
          pool,
          String(config.maxInFlight),
          String(effectiveReserveUsd),
          String(config.globalHardCapUsd),
          String(poolCap),
          String(config.publicDailyIpLimit),
          String(publicGlobalSubCap),
        ]
      )) as [number | string, string, string, string];

      const ok = Number(raw?.[0]) === 1;
      const code = String(raw?.[1] ?? "RESERVE_FAILED");
      if (!ok) {
        return {
          allowed: false,
          pool,
          reason: code,
          httpStatus: 429,
          reservedUsd: 0,
          dayKey,
          ipHash,
          globalSpentUsd: Number(raw?.[2] ?? 0),
          poolSpentUsd: Number(raw?.[3] ?? 0),
        };
      }

      return {
        allowed: true,
        pool,
        reservedUsd: effectiveReserveUsd,
        reservationId: `${pool}:${dayKey}:${Date.now()}`,
        dayKey,
        ipHash,
        globalSpentUsd: Number(raw?.[2] ?? 0),
        poolSpentUsd: Number(raw?.[3] ?? 0),
      };
    },

    async settle(reservation, actualCostUsd) {
      if (!reservation.allowed) return;
      const clampedActual = Math.max(
        0,
        Math.min(reservation.reservedUsd, actualCostUsd)
      );
      const refund =
        reservation.pool === "BYOK"
          ? 0
          : Math.max(0, reservation.reservedUsd - clampedActual);
      const poolKey =
        reservation.pool === "JUDGE"
          ? "refract:budget:judge_usd"
          : reservation.pool === "BYOK"
            ? `refract:budget:byok:${reservation.dayKey}`
            : `refract:budget:public:${reservation.dayKey}`;

      await redis.eval(
        SETTLE_LUA,
        ["refract:inflight", "refract:budget:global_usd", poolKey],
        [refund.toFixed(6)]
      );
    },

    async getJson<T>(key: string): Promise<T | null> {
      const value = await redis.get<T>(key);
      return value ?? null;
    },

    async setJson<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
      await redis.set(key, value, { ex: ttlSeconds });
    },

    async setJsonIfAbsent<T>(key: string, value: T, ttlSeconds: number): Promise<boolean> {
      const res = await redis.set(key, value, { ex: ttlSeconds, nx: true });
      return res === "OK" || res === true;
    },
  };
}

/**
 * Deterministic in-memory BudgetStore for isolated unit tests & zero-Redis local runs.
 */
export function createMemoryBudgetStore(): BudgetStore & {
  inspect(): {
    inflight: number;
    globalUsd: number;
    judgeUsd: number;
    publicByDay: Record<string, number>;
  };
} {
  let inflight = 0;
  let globalUsd = 0;
  let judgeUsd = 0;
  const publicByDay = new Map<string, number>();
  const ipCounts = new Map<string, number>();
  const kv = new Map<string, { value: unknown; expiresAt: number }>();

  return {
    async reserve({ pool, ipHash, dayKey, config }) {
      if (!config.liveVerifyEnabled) {
        return {
          allowed: false,
          pool,
          reason: "LIVE_VERIFY_KILLSWITCH_ACTIVE",
          httpStatus: 503,
          reservedUsd: 0,
          dayKey,
          ipHash,
        };
      }
      if (inflight >= config.maxInFlight) {
        return {
          allowed: false,
          pool,
          reason: "MAX_IN_FLIGHT_EXCEEDED",
          httpStatus: 429,
          reservedUsd: 0,
          dayKey,
          ipHash,
        };
      }

      if (pool === "BYOK") {
        const byokIpKey = `byok:${ipHash}:${dayKey}`;
        const count = ipCounts.get(byokIpKey) ?? 0;
        if (count >= config.publicDailyIpLimit) {
          return {
            allowed: false,
            pool,
            reason: "IP_DAILY_RATE_LIMIT_EXCEEDED",
            httpStatus: 429,
            reservedUsd: 0,
            dayKey,
            ipHash,
          };
        }
        ipCounts.set(byokIpKey, count + 1);
        inflight += 1;
        return {
          allowed: true,
          pool,
          reservedUsd: 0,
          reservationId: `BYOK:${Date.now()}`,
          dayKey,
          ipHash,
          globalSpentUsd: globalUsd,
          poolSpentUsd: 0,
        };
      }

      const reserveUsd = config.estimatedRequestReserveUsd;
      if (globalUsd + reserveUsd > config.globalHardCapUsd + 1e-9) {
        return {
          allowed: false,
          pool,
          reason: "GLOBAL_BUDGET_CAP_EXCEEDED",
          httpStatus: 429,
          reservedUsd: 0,
          dayKey,
          ipHash,
          globalSpentUsd: globalUsd,
        };
      }

      if (pool === "JUDGE") {
        if (judgeUsd + reserveUsd > config.judgeReserveUsd + 1e-9) {
          return {
            allowed: false,
            pool,
            reason: "JUDGE_POOL_CAP_EXCEEDED",
            httpStatus: 429,
            reservedUsd: 0,
            dayKey,
            ipHash,
            poolSpentUsd: judgeUsd,
          };
        }
        inflight += 1;
        globalUsd += reserveUsd;
        judgeUsd += reserveUsd;
        return {
          allowed: true,
          pool,
          reservedUsd: reserveUsd,
          reservationId: `JUDGE:${Date.now()}`,
          dayKey,
          ipHash,
          globalSpentUsd: globalUsd,
          poolSpentUsd: judgeUsd,
        };
      }

      const publicGlobalSubCap = Math.max(
        0,
        config.globalHardCapUsd - config.judgeReserveUsd
      );
      if (globalUsd + reserveUsd > publicGlobalSubCap + 1e-9) {
        return {
          allowed: false,
          pool,
          reason: "PUBLIC_RESERVE_PROTECTING_JUDGE_POOL",
          httpStatus: 429,
          reservedUsd: 0,
          dayKey,
          ipHash,
          globalSpentUsd: globalUsd,
        };
      }

      const currentPub = publicByDay.get(dayKey) ?? 0;
      if (currentPub + reserveUsd > config.publicDailyCapUsd + 1e-9) {
        return {
          allowed: false,
          pool,
          reason: "PUBLIC_POOL_CAP_EXCEEDED",
          httpStatus: 429,
          reservedUsd: 0,
          dayKey,
          ipHash,
          poolSpentUsd: currentPub,
        };
      }

      const ipKey = `${ipHash}:${dayKey}`;
      const count = ipCounts.get(ipKey) ?? 0;
      if (count >= config.publicDailyIpLimit) {
        return {
          allowed: false,
          pool,
          reason: "IP_DAILY_RATE_LIMIT_EXCEEDED",
          httpStatus: 429,
          reservedUsd: 0,
          dayKey,
          ipHash,
        };
      }

      ipCounts.set(ipKey, count + 1);
      inflight += 1;
      globalUsd += reserveUsd;
      publicByDay.set(dayKey, currentPub + reserveUsd);

      return {
        allowed: true,
        pool,
        reservedUsd: reserveUsd,
        reservationId: `PUBLIC:${Date.now()}`,
        dayKey,
        ipHash,
        globalSpentUsd: globalUsd,
        poolSpentUsd: currentPub + reserveUsd,
      };
    },

    async settle(reservation, actualCostUsd) {
      if (!reservation.allowed) return;
      if (inflight > 0) inflight -= 1;
      if (reservation.pool === "BYOK") return;

      const clampedActual = Math.max(
        0,
        Math.min(reservation.reservedUsd, actualCostUsd)
      );
      const refund = Math.max(0, reservation.reservedUsd - clampedActual);
      if (refund > 0) {
        globalUsd = Math.max(0, globalUsd - refund);
        if (reservation.pool === "JUDGE") {
          judgeUsd = Math.max(0, judgeUsd - refund);
        } else {
          const prev = publicByDay.get(reservation.dayKey) ?? 0;
          publicByDay.set(reservation.dayKey, Math.max(0, prev - refund));
        }
      }
    },

    async getJson<T>(key: string): Promise<T | null> {
      const entry = kv.get(key);
      if (!entry) return null;
      if (Date.now() > entry.expiresAt) {
        kv.delete(key);
        return null;
      }
      return entry.value as T;
    },

    async setJson<T>(key: string, value: T, ttlSeconds: number): Promise<void> {
      kv.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
    },

    async setJsonIfAbsent<T>(key: string, value: T, ttlSeconds: number): Promise<boolean> {
      const entry = kv.get(key);
      if (entry && Date.now() <= entry.expiresAt) {
        return false;
      }
      kv.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
      return true;
    },

    inspect() {
      return {
        inflight,
        globalUsd,
        judgeUsd,
        publicByDay: Object.fromEntries(publicByDay.entries()),
      };
    },
  };
}
