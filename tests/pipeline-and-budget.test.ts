import { describe, expect, it } from "vitest";
import {
  createMemoryBudgetStore,
  verifyTurnstileToken,
  type BudgetConfig,
} from "../src/lib/budget-guard";
import { runVerificationPipeline } from "../src/lib/pipeline";
import { ProofReceiptSchema } from "../src/lib/schemas";
import { parseMacrocosmosSpread, buildSn13Keywords } from "../src/lib/subnets/sn13-macrocosmos";
import { parseDesearchResults, searchOfficialSourcesWithSn22 } from "../src/lib/subnets/sn22-desearch";
import { parseChutesClaimJson } from "../src/lib/subnets/sn64-chutes";

describe("snapshot replay, toggle ablation, and T2 contracts", () => {
  it("validates all 3 snapshot scenarios against ProofReceiptSchema with honest SNAPSHOT_REPLAY labels", async () => {
    const expected: Array<[
      "binance_chr_btc_verified" | "binance_chr_all_spot_refuted" | "no_source_rumor_unverified",
      "VERIFIED" | "REFUTED" | "UNVERIFIED",
    ]> = [
      ["binance_chr_btc_verified", "VERIFIED"],
      ["binance_chr_all_spot_refuted", "REFUTED"],
      ["no_source_rumor_unverified", "UNVERIFIED"],
    ];

    for (const [id, verdict] of expected) {
      const { receipt, totalCostUsd } = await runVerificationPipeline({
        mode: "SNAPSHOT",
        snapshotId: id,
      });
      const parsed = ProofReceiptSchema.parse(receipt);
      expect(parsed.verdict).toBe(verdict);
      expect(totalCostUsd).toBe(0);
      expect(parsed.mediaSignals.status).toBe("UNKNOWN");
      expect(
        parsed.subnetTrace.some((t) => t.status === "LIVE_SUBNET")
      ).toBe(false);
    }
  });

  it("supports zero-call OCR claimOverride flipping VERIFIED to REFUTED", async () => {
    const { receipt } = await runVerificationPipeline({
      mode: "SNAPSHOT",
      snapshotId: "binance_chr_btc_verified",
      claimOverride: {
        scope: "ALL_SPOT",
        pair: null,
        action: "DELISTING",
      },
    });
    expect(receipt.verdict).toBe("REFUTED");
  });

  it("enforces honest Toggle Ablation for SN22, SN64 (even after claimOverride), and SN13", async () => {
    const withoutSn22 = await runVerificationPipeline({
      mode: "SNAPSHOT",
      snapshotId: "binance_chr_btc_verified",
      disabledSubnets: [22],
    });
    expect(withoutSn22.receipt.verdict).toBe("UNVERIFIED");

    const withoutSn64AfterOverride = await runVerificationPipeline({
      mode: "SNAPSHOT",
      snapshotId: "binance_chr_btc_verified",
      claimOverride: {
        asset: "HAEDAL",
        pair: "HAEDAL/FDUSD",
      },
      disabledSubnets: [64],
    });
    expect(withoutSn64AfterOverride.receipt.verdict).toBe("UNVERIFIED");
    expect(withoutSn64AfterOverride.receipt.claim.pairs).toEqual(["HAEDAL/FDUSD"]);
    expect(withoutSn64AfterOverride.receipt.claim.quote).not.toContain("CHR/BTC");
    expect(
      withoutSn64AfterOverride.receipt.subnetTrace.find((t) => t.netUid === 64)?.status
    ).toBe("UNAVAILABLE");

    const withoutSn13 = await runVerificationPipeline({
      mode: "SNAPSHOT",
      snapshotId: "binance_chr_btc_verified",
      disabledSubnets: [13],
    });
    expect(withoutSn13.receipt.verdict).toBe("VERIFIED");
    expect(withoutSn13.receipt.spread.status).toBe("UNAVAILABLE");
    expect(withoutSn13.receipt.spread.sampleSizeN).toBe(0);
  });

  it("parses recorded Gate 1 SN64, SN22, and SN13 payloads strictly under schemas", () => {
    const chutesJson = JSON.stringify({
      exchange: "BINANCE",
      assets: ["CHR", "ENJ"],
      pairs: ["CHR/BTC", "ENJ/BTC"],
      scope: "SPECIFIC_PAIR",
      action: "PAIR_REMOVAL",
      effectiveDate: "2025-12-12",
    });
    const claim = parseChutesClaimJson(
      `<think>extracting</think>\n\`\`\`json\n${chutesJson}\n\`\`\``,
      "fallback"
    );
    expect(claim.exchange).toBe("BINANCE");
    expect(claim.asset).toBe("CHR");
    expect(claim.pair).toBe("CHR/BTC");

    const desearchPayload = JSON.stringify({
      data: [
        {
          title: "Fake X Rumor",
          link: "https://x.com/evil/status/1",
          snippet: "must be filtered out",
        },
        {
          title: "Binance Notice",
          link: "https://www.binance.com/en/support/announcement/detail/4c79639f9d264dbfaa82f6b291d2e52a",
          snippet: "CHR/BTC removal",
        },
      ],
    });
    const hits = parseDesearchResults(desearchPayload);
    expect(hits).toHaveLength(1);
    expect(hits[0].link).toContain("binance.com");

    const macroPayload = JSON.stringify({
      data: [
        {
          datetime: "2026-12-14T09:34:35Z",
          source: "x",
          text: "Binance CHR/BTC announcement discussion",
        },
      ],
    });
    const spread = parseMacrocosmosSpread(macroPayload);
    expect(spread.status).toBe("LIVE_SUBNET");
    expect(spread.sampleSizeN).toBe(1);
  });
});

describe("6-layer anti-abuse atomic budget guard", () => {
  const BASE_CONFIG: BudgetConfig = {
    liveVerifyEnabled: true,
    globalHardCapUsd: 25,
    judgeReserveUsd: 8,
    publicDailyCapUsd: 0.1, // tiny cap for deterministic exhaustion testing
    maxInFlight: 3,
    publicDailyIpLimit: 3,
    estimatedRequestReserveUsd: 0.05,
  };

  it("blocks non-BYOK live requests when LIVE_VERIFY_ENABLED kill-switch is false", async () => {
    const store = createMemoryBudgetStore();
    const res = await store.reserve({
      pool: "JUDGE",
      ipHash: "ip1",
      dayKey: "2026-12-14",
      config: { ...BASE_CONFIG, liveVerifyEnabled: false },
    });
    expect(res.allowed).toBe(false);
    expect(res.httpStatus).toBe(503);
    expect(res.reason).toBe("LIVE_VERIFY_KILLSWITCH_ACTIVE");
  });

  it("isolates Judge Reserve Pool ($8) when Public Daily Cap ($0.10) is exhausted", async () => {
    const store = createMemoryBudgetStore();
    const pub1 = await store.reserve({
      pool: "PUBLIC",
      ipHash: "ipA",
      dayKey: "2026-12-14",
      config: BASE_CONFIG,
    });
    await store.settle(pub1, 0.05);

    const pub2 = await store.reserve({
      pool: "PUBLIC",
      ipHash: "ipB",
      dayKey: "2026-12-14",
      config: BASE_CONFIG,
    });
    await store.settle(pub2, 0.05);

    const pub3 = await store.reserve({
      pool: "PUBLIC",
      ipHash: "ipC",
      dayKey: "2026-12-14",
      config: BASE_CONFIG,
    });
    expect(pub3.allowed).toBe(false);
    expect(pub3.reason).toBe("PUBLIC_POOL_CAP_EXCEEDED");

    const judgeAttempt = await store.reserve({
      pool: "JUDGE",
      ipHash: "judge-ip",
      dayKey: "2026-12-14",
      config: BASE_CONFIG,
    });
    expect(judgeAttempt.allowed).toBe(true);
    await store.settle(judgeAttempt, 0.01);
  });

  it("enforces per-IP daily limit (3/day) and max_in_flight = 3 concurrency lock", async () => {
    const store = createMemoryBudgetStore();
    const cfg: BudgetConfig = { ...BASE_CONFIG, publicDailyCapUsd: 3 };

    const r1 = await store.reserve({ pool: "PUBLIC", ipHash: "same-ip", dayKey: "2026-12-14", config: cfg });
    const r2 = await store.reserve({ pool: "PUBLIC", ipHash: "same-ip", dayKey: "2026-12-14", config: cfg });
    const r3 = await store.reserve({ pool: "PUBLIC", ipHash: "same-ip", dayKey: "2026-12-14", config: cfg });
    expect(r1.allowed && r2.allowed && r3.allowed).toBe(true);

    // 4th concurrent call rejected by max_in_flight=3 even from another IP
    const r4Concurrent = await store.reserve({ pool: "PUBLIC", ipHash: "other-ip", dayKey: "2026-12-14", config: cfg });
    expect(r4Concurrent.allowed).toBe(false);
    expect(r4Concurrent.reason).toBe("MAX_IN_FLIGHT_EXCEEDED");

    await store.settle(r1, 0.01);
    await store.settle(r2, 0.01);
    await store.settle(r3, 0.01);

    // Same IP's 4th call blocked by IP daily cap after slots freed
    const r4Ip = await store.reserve({ pool: "PUBLIC", ipHash: "same-ip", dayKey: "2026-12-14", config: cfg });
    expect(r4Ip.allowed).toBe(false);
    expect(r4Ip.reason).toBe("IP_DAILY_RATE_LIMIT_EXCEEDED");

    // Another IP succeeds once concurrency slots freed
    const otherOk = await store.reserve({ pool: "PUBLIC", ipHash: "other-ip", dayKey: "2026-12-14", config: cfg });
    expect(otherOk.allowed).toBe(true);
    await store.settle(otherOk, 0.01);
  });

  it("hard-stops all non-BYOK pools once global cap is reached while keeping Judge Reserve protected from Public", async () => {
    const store = createMemoryBudgetStore();
    const cfg: BudgetConfig = {
      liveVerifyEnabled: true,
      globalHardCapUsd: 0.15,
      judgeReserveUsd: 0.10, // leaves 0.05 max for public before protecting Judge reserve
      publicDailyCapUsd: 1.0,
      maxInFlight: 3,
      publicDailyIpLimit: 10,
      estimatedRequestReserveUsd: 0.05,
    };

    const p1 = await store.reserve({ pool: "PUBLIC", ipHash: "ip1", dayKey: "2026-12-14", config: cfg });
    await store.settle(p1, 0.05);

    const p2 = await store.reserve({ pool: "PUBLIC", ipHash: "ip2", dayKey: "2026-12-14", config: cfg });
    expect(p2.allowed).toBe(false);
    expect(p2.reason).toBe("PUBLIC_RESERVE_PROTECTING_JUDGE_POOL");

    const j1 = await store.reserve({ pool: "JUDGE", ipHash: "j1", dayKey: "2026-12-14", config: cfg });
    const j2 = await store.reserve({ pool: "JUDGE", ipHash: "j2", dayKey: "2026-12-14", config: cfg });
    expect(j1.allowed && j2.allowed).toBe(true);
    await store.settle(j1, 0.05);
    await store.settle(j2, 0.05);

    const j3 = await store.reserve({ pool: "JUDGE", ipHash: "j3", dayKey: "2026-12-14", config: cfg });
    expect(j3.allowed).toBe(false);
    expect(j3.reason).toBe("GLOBAL_BUDGET_CAP_EXCEEDED");
  });

  it("enforces BYOK rate-limit, max_in_flight, kill-switch, and isolates server env keys", async () => {
    const store = createMemoryBudgetStore();
    const cfg: BudgetConfig = { ...BASE_CONFIG, publicDailyCapUsd: 1, maxInFlight: 2, publicDailyIpLimit: 2 };

    const ks = await store.reserve({
      pool: "BYOK",
      ipHash: "byok-ip",
      dayKey: "2026-12-14",
      config: { ...cfg, liveVerifyEnabled: false },
    });
    expect(ks.allowed).toBe(false);
    expect(ks.httpStatus).toBe(503);

    const b1 = await store.reserve({ pool: "BYOK", ipHash: "byok-ip", dayKey: "2026-12-14", config: cfg });
    const b2 = await store.reserve({ pool: "BYOK", ipHash: "byok-ip", dayKey: "2026-12-14", config: cfg });
    expect(b1.allowed && b2.allowed).toBe(true);
    const b3Concurrent = await store.reserve({ pool: "BYOK", ipHash: "other-byok", dayKey: "2026-12-14", config: cfg });
    expect(b3Concurrent.reason).toBe("MAX_IN_FLIGHT_EXCEEDED");

    await store.settle(b1, 0);
    await store.settle(b2, 0);

    const b3Ip = await store.reserve({ pool: "BYOK", ipHash: "byok-ip", dayKey: "2026-12-14", config: cfg });
    expect(b3Ip.allowed).toBe(false);
    expect(b3Ip.reason).toBe("IP_DAILY_RATE_LIMIT_EXCEEDED");

    // Partial BYOK must NOT use process.env.DESEARCH_API_KEY
    const prevKey = process.env.DESEARCH_API_KEY;
    process.env.DESEARCH_API_KEY = "mock_server_key_isolated";
    try {
      const sn22 = await searchOfficialSourcesWithSn22({
        claim: {
          exchange: "BINANCE",
          asset: "CHR",
          pair: "CHR/BTC",
          scope: "SPECIFIC_PAIR",
          action: "PAIR_REMOVAL",
          effectiveDate: "2025-12-12",
          quote: "test",
        },
        allowServerEnvKey: false,
      });
      expect(sn22.trace.status).toBe("UNAVAILABLE");
      expect(sn22.hits).toHaveLength(0);
    } finally {
      if (prevKey === undefined) delete process.env.DESEARCH_API_KEY;
      else process.env.DESEARCH_API_KEY = prevKey;
    }
  });

  it("fails closed in verifyTurnstileToken when TURNSTILE_SECRET_KEY is missing in production", async () => {
    const prevSecret = process.env.TURNSTILE_SECRET_KEY;
    const prevNodeEnv = process.env.NODE_ENV;
    delete process.env.TURNSTILE_SECRET_KEY;
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    try {
      const ok = await verifyTurnstileToken(undefined, "1.2.3.4");
      expect(ok).toBe(false);
    } finally {
      if (prevSecret !== undefined) process.env.TURNSTILE_SECRET_KEY = prevSecret;
      if (prevNodeEnv !== undefined) (process.env as Record<string, string | undefined>).NODE_ENV = prevNodeEnv;
    }
  });

  it("defers SN13 cleanly when deferSpread is true and builds focused SN13 keywords", async () => {
    expect(buildSn13Keywords("BINANCE", "CHR", "CHR/BTC")).toEqual(["CHR/BTC", "CHR"]);
    expect(buildSn13Keywords("BINANCE", "UNKNOWN", null)).toEqual(["BINANCE"]);

    const { receipt, totalCostUsd } = await runVerificationPipeline({
      mode: "LIVE",
      deferSpread: true,
      disabledSubnets: [22],
      finneyAnchorFn: async () => null,
      claimOverride: {
        exchange: "BINANCE",
        asset: "CHR",
        pair: "CHR/BTC",
        scope: "SPECIFIC_PAIR",
        action: "PAIR_REMOVAL",
        effectiveDate: "2025-12-12",
      },
    });
    expect(totalCostUsd).toBe(0);
    expect(receipt.verdict).toBe("UNVERIFIED");
    const sn13 = receipt.subnetTrace.find((t) => t.netUid === 13);
    expect(sn13?.status).toBe("UNAVAILABLE");
    expect(sn13?.role).toContain("Deferred to non-blocking async /api/spread");
  });
});
