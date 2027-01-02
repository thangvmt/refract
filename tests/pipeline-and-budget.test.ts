import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  createMemoryBudgetStore,
  verifyTurnstileToken,
  type BudgetConfig,
} from "../src/lib/budget-guard";
import {
  PIPELINE_CACHE_VERSION,
  buildPipelineCacheKey,
  runVerificationPipeline,
} from "../src/lib/pipeline";
import { verifyFinneyBlockHashOnchain } from "../src/lib/finney-anchor";
import {
  queryDirectOfficialFeeds,
  scoreFeedCandidate,
} from "../src/lib/official-feeds";
import { ProofReceiptSchema } from "../src/lib/schemas";
import { parseMacrocosmosSpread, buildSn13Keywords } from "../src/lib/subnets/sn13-macrocosmos";
import { parseDesearchResults, searchOfficialSourcesWithSn22 } from "../src/lib/subnets/sn22-desearch";
import { auditClaimWithSn28 } from "../src/lib/subnets/sn28-saygm";
import { isVerbatimQuoteInSource } from "../src/lib/subnets/sn64-chutes";
import { parseChutesClaimJson, extractClaimWithSn64 } from "../src/lib/subnets/sn64-chutes";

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

  it("rejects unrelated notice without claimed asset (P1-1 ADX vs CELO/TRY) and preserves Binance Margin listing/delisting scoring", async () => {
    const adxMisfitOutcome = await runVerificationPipeline({
      mode: "LIVE",
      deferSpread: true,
      finneyAnchorFn: async () => null,
      claimOverride: {
        exchange: "BINANCE",
        asset: "ADX",
        pair: null,
        scope: "FULL_ASSET",
        action: "LISTING",
        effectiveDate: "2026-12-18",
        quote: "Binance Margin Will List ADX on 2026-12-18.",
      },
      directFeedsFn: async () => ({
        urls: [],
        trace: {
          netUid: null,
          name: "Direct Official Feed",
          endpoint: "local://direct-official-feeds",
          status: "LOCAL_RULE",
          httpStatus: 200,
          latencyMs: 5,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock empty feed",
        },
      }),
      sn22SearchFn: async () => ({
        hits: [
          {
            title: "Notice of Removal of Spot Trading Pairs - 2026-12-18",
            link: "https://www.binance.com/en/support/announcement/detail/e0102fa4cb604541bfe9451c9c4c9e83",
            snippet: "Binance will remove CELO/TRY and OPEN/BNB",
          },
          {
            title: "Binance Margin And Loans Will Delist ADX, DCR, MBL and SC on 2026-12-18",
            link: "https://www.binance.com/en/support/announcement/detail/6c4e4c32a51e47b58d939aa3a2f94908",
            snippet: "Binance Margin will delist ADX on 2026-12-18",
          },
        ],
        trace: {
          netUid: 22,
          name: "Desearch",
          endpoint: "https://api.desearch.ai/web",
          status: "LIVE_SUBNET",
          httpStatus: 200,
          latencyMs: 20,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock Desearch",
        },
      }),
      sourceFetchFn: async (url) => {
        if (url.includes("e0102fa4")) {
          return {
            officialUrl: url,
            domain: "www.binance.com",
            title: "Notice of Removal of Spot Trading Pairs - 2026-12-18",
            publishedUtc: "2026-12-16T05:00:00Z",
            bodyText: "Binance will remove CELO/TRY and OPEN/BNB on 2026-12-18.",
            fetchedVia: "BINANCE_CMS_API",
            httpStatus: 200,
            byteLength: 100,
          };
        }
        return {
          officialUrl: url,
          domain: "www.binance.com",
          title: "Binance Margin And Loans Will Delist ADX, DCR, MBL and SC on 2026-12-18",
          publishedUtc: "2026-12-15T10:00:00Z",
          bodyText: "Binance Margin will delist ADX, DCR, MBL, and SC on 2026-12-18.",
          fetchedVia: "BINANCE_CMS_API",
          httpStatus: 200,
          byteLength: 120,
        };
      },
    });
    expect(adxMisfitOutcome.receipt.sourceProof?.officialUrl).toContain("6c4e4c32");
    expect(adxMisfitOutcome.receipt.verdict).toBe("REFUTED");

    const unrelatedOnlyOutcome = await runVerificationPipeline({
      mode: "LIVE",
      deferSpread: true,
      finneyAnchorFn: async () => null,
      claimOverride: {
        exchange: "BINANCE",
        asset: "ZENTRA",
        pair: null,
        scope: "FULL_ASSET",
        action: "LISTING",
        effectiveDate: "2026-12-18",
        quote: "Binance will list ZENTRA on 2026-12-18.",
      },
      directFeedsFn: async () => ({
        urls: [],
        trace: {
          netUid: null,
          name: "Direct Official Feed",
          endpoint: "local://direct-official-feeds",
          status: "LOCAL_RULE",
          httpStatus: 200,
          latencyMs: 5,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock empty",
        },
      }),
      sn22SearchFn: async () => ({
        hits: [
          {
            title: "Notice of Removal of Spot Trading Pairs - 2026-12-18",
            link: "https://www.binance.com/en/support/announcement/detail/e0102fa4cb604541bfe9451c9c4c9e83",
            snippet: "Binance will remove CELO/TRY",
          },
        ],
        trace: {
          netUid: 22,
          name: "Desearch",
          endpoint: "https://api.desearch.ai/web",
          status: "LIVE_SUBNET",
          httpStatus: 200,
          latencyMs: 20,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock Desearch",
        },
      }),
      sourceFetchFn: async (url) => ({
        officialUrl: url,
        domain: "www.binance.com",
        title: "Notice of Removal of Spot Trading Pairs - 2026-12-18",
        publishedUtc: "2026-12-16T05:00:00Z",
        bodyText: "Binance will remove CELO/TRY and OPEN/BNB on 2026-12-18.",
        fetchedVia: "BINANCE_CMS_API",
        httpStatus: 200,
        byteLength: 100,
      }),
    });
    expect(unrelatedOnlyOutcome.receipt.sourceProof).toBeNull();
    expect(unrelatedOnlyOutcome.receipt.verdict).toBe("UNVERIFIED");
  });

  it("retries SN64 Chutes once on transient timeout/5xx and succeeds cleanly on attempt 2 (P1-2)", async () => {
    let calls = 0;
    const mockFetch: typeof fetch = async () => {
      calls++;
      if (calls === 1) {
        const timeoutErr = new Error("The operation was aborted due to timeout");
        timeoutErr.name = "TimeoutError";
        throw timeoutErr;
      }
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  exchange: "BINANCE",
                  asset: "PNUT",
                  pair: null,
                  pairs: [],
                  scope: "FULL_ASSET",
                  action: "DELISTING",
                  effectiveDate: "2026-12-16",
                  quote: "Binance Margin will delist PNUT on 2026-12-16.",
                }),
              },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 40 },
        }),
        { status: 200 }
      );
    };
    const res = await extractClaimWithSn64({
      claimText: "Binance Margin will delist PNUT on 2026-12-16.",
      apiKey: "test-chutes-key",
      fetchImpl: mockFetch,
    });
    expect(calls).toBe(2);
    expect(res.claim.asset).toBe("PNUT");
    expect(res.trace.role).toContain("retried");
  });

  it("verifies all 12 Study E archived primary sources 12/12 in isolation and rejects OKX FAQ pages", async () => {
    const manifestPath = path.resolve(
      process.cwd(),
      "fixtures/benchmark/study-e-manifest.json"
    );
    const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
      events?: Array<{
        event_id: string;
        official_url: string;
        canonical_fields: Record<string, unknown>;
      }>;
    };
    const realEvents = (manifest.events ?? []).filter(
      (ev) => !ev.event_id.startsWith("ctrl_")
    );
    expect(realEvents).toHaveLength(12);

    const results: Array<{ id: string; verdict: string; reason: string }> = [];
    for (const ev of realEvents) {
      const fixturePath = path.resolve(
        process.cwd(),
        `fixtures/benchmark/sources-v5/${ev.event_id}.json`
      );
      const src = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as {
        official_url: string;
        domain: string;
        published_utc: string | null;
        title: string;
        body_text: string;
      };
      const outcome = await runVerificationPipeline({
        mode: "LIVE",
        officialUrlHint: ev.official_url,
        claimOverride: ev.canonical_fields as never,
        deferSpread: true,
        finneyAnchorFn: async () => ({
          network: "finney-mainnet",
          blockNumber: 9738804,
          blockHash: "0x" + "0".repeat(64),
          anchoredAtUtc: "2026-12-17T00:00:00.000Z",
          endpoint: "mock://finney",
        }),
        sourceFetchFn: async () => ({
          officialUrl: src.official_url,
          domain: src.domain,
          publishedUtc: src.published_utc,
          title: src.title,
          bodyText: src.body_text,
          fetchedVia: src.domain.includes("bybit") ? "NEXT_DATA_JSON" : "NEXT_DATA_JSON",
          httpStatus: 200,
          byteLength: src.body_text.length,
        }),
      });
      results.push({
        id: ev.event_id,
        verdict: outcome.receipt.verdict,
        reason: outcome.receipt.verdictReason,
      });
    }

    const failed = results.filter((r) => r.verdict !== "VERIFIED");
    expect(failed).toEqual([]);
    expect(results).toHaveLength(12);

    // Reject OKX FAQ pages even when returned by search
    const faqRejected = await runVerificationPipeline({
      mode: "LIVE",
      deferSpread: true,
      finneyAnchorFn: async () => null,
      claimOverride: {
        exchange: "OKX",
        asset: "XKO",
        pair: "XKO/USDC",
        pairs: ["XKO/USDC"],
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-12-09",
        quote: "OKX will list XKO/USDC on Dec 9, 2026.",
      },
      directFeedsFn: async () => ({
        urls: ["https://www.okx.com/help/x-layer-faq"],
        trace: {
          netUid: null,
          name: "Direct Official Feed",
          endpoint: "local://direct-official-feeds",
          status: "LOCAL_RULE",
          httpStatus: 200,
          latencyMs: 2,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock feed with FAQ link",
        },
      }),
      sn22SearchFn: async () => ({
        hits: [
          {
            title: "X Layer FAQ",
            link: "https://www.okx.com/help/x-layer-faq",
            snippet: "XKO prefix faq",
          },
        ],
        trace: {
          netUid: 22,
          name: "Desearch",
          endpoint: "https://api.desearch.ai/web",
          status: "LIVE_SUBNET",
          httpStatus: 200,
          latencyMs: 10,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock Desearch",
        },
      }),
      sourceFetchFn: async (url) => ({
        officialUrl: url,
        domain: "www.okx.com",
        title: "X Layer FAQ",
        publishedUtc: "2026-12-09T00:00:00Z",
        bodyText: "Switch address prefix between XKO and 0x.",
        fetchedVia: "DIRECT_HTML",
        httpStatus: 200,
        byteLength: 42,
      }),
    });
    expect(faqRejected.receipt.verdict).toBe("UNVERIFIED");
    expect(faqRejected.receipt.sourceProof).toBeNull();
  });

  it("ranks spot notice over perp notice on PNUT, grounds quote-bait away from STRN, and retries SN64 finish_reason=length", async () => {
    const pnutPerpUrl =
      "https://announcements.bybit.com/en/article/delisting-of-pnutusdt-perpetual-contract--arteeba965f7836/";
    const pnutSpotUrl =
      "https://announcements.bybit.com/en/article/notice-of-pnut-delisting--artd7568f75fb51/";

    const mockFetchPnut = async (url: string) =>
      url === pnutPerpUrl
        ? {
            officialUrl: pnutPerpUrl,
            domain: "announcements.bybit.com",
            title: "Delisting of PNUTUSDT Perpetual Contract",
            publishedUtc: "2026-12-10T00:00:00.000Z",
            bodyText:
              "Bybit will delist the PNUTUSDT Perpetual Contract on Dec 17, 2026, at 9:00AM UTC.",
            fetchedVia: "NEXT_DATA_JSON" as const,
            httpStatus: 200,
            byteLength: 90,
          }
        : {
            officialUrl: pnutSpotUrl,
            domain: "announcements.bybit.com",
            title: "Notice of PNUT Delisting",
            publishedUtc: "2026-12-18T00:00:00.000Z",
            bodyText:
              "Bybit will delist PNUT and discontinue its Spot trading pair. Delisted trading pair: PNUT/USDT. Trading of the PNUT/USDT pair on Bybit Spot will cease on Dec 24, 2026, at 8AM UTC.",
            fetchedVia: "NEXT_DATA_JSON" as const,
            httpStatus: 200,
            byteLength: 180,
          };

    const pnutReal = await runVerificationPipeline({
      mode: "LIVE",
      deferSpread: true,
      finneyAnchorFn: async () => null,
      claimOverride: {
        exchange: "BYBIT",
        asset: "PNUT",
        pair: "PNUT/USDT",
        pairs: ["PNUT/USDT"],
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2026-12-24",
        quote: "BYBIT will delist PNUT/USDT (trading) effective 2026-12-24.",
      },
      directFeedsFn: async () => ({
        urls: [pnutPerpUrl, pnutSpotUrl],
        trace: {
          netUid: null,
          name: "Direct Official Feed",
          endpoint: "local://direct-official-feeds",
          status: "LOCAL_RULE",
          httpStatus: 200,
          latencyMs: 2,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock feed with perp first and spot second",
        },
      }),
      sn22SearchFn: async () => ({
        hits: [],
        trace: {
          netUid: 22,
          name: "Desearch",
          endpoint: "https://api.desearch.ai/web",
          status: "LIVE_SUBNET",
          httpStatus: 200,
          latencyMs: 5,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock Desearch",
        },
      }),
      sourceFetchFn: mockFetchPnut,
    });
    expect(pnutReal.receipt.verdict).toBe("VERIFIED");
    expect(pnutReal.receipt.sourceProof?.officialUrl).toBe(pnutSpotUrl);

    const pnutDateShift = await runVerificationPipeline({
      mode: "LIVE",
      deferSpread: true,
      finneyAnchorFn: async () => null,
      claimOverride: {
        exchange: "BYBIT",
        asset: "PNUT",
        pair: "PNUT/USDT",
        pairs: ["PNUT/USDT"],
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2026-12-20",
        quote: "BYBIT will delist PNUT/USDT on 2026-12-20.",
      },
      directFeedsFn: async () => ({
        urls: [pnutPerpUrl, pnutSpotUrl],
        trace: {
          netUid: null,
          name: "Direct Official Feed",
          endpoint: "local://direct-official-feeds",
          status: "LOCAL_RULE",
          httpStatus: 200,
          latencyMs: 2,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock feed with perp first and spot second",
        },
      }),
      sn22SearchFn: async () => ({
        hits: [],
        trace: {
          netUid: 22,
          name: "Desearch",
          endpoint: "https://api.desearch.ai/web",
          status: "LIVE_SUBNET",
          httpStatus: 200,
          latencyMs: 5,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock Desearch",
        },
      }),
      sourceFetchFn: mockFetchPnut,
    });
    expect(pnutDateShift.receipt.verdict).toBe("REFUTED");
    expect(pnutDateShift.receipt.sourceProof?.officialUrl).toBe(pnutSpotUrl);

    const strnUrl = "https://www.okx.com/help/okx-to-list-strn-usdt-strn-for-spot-trading";
    const xtencentUrl =
      "https://www.okx.com/help/okx-to-list-unified-tokenized-stocks-xtencent-xjd-and-more-for-spot-trading";
    const quoteBait = await runVerificationPipeline({
      mode: "LIVE",
      deferSpread: true,
      finneyAnchorFn: async () => null,
      claimOverride: {
        exchange: "OKX",
        asset: "USDT",
        pair: "XTENCENT/USDT",
        pairs: ["XTENCENT/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-22",
        quote: "OKX will delist USDT from trading pair XTENCENT/USDT effective 2026-12-22.",
      },
      directFeedsFn: async () => ({
        urls: [strnUrl, xtencentUrl],
        trace: {
          netUid: null,
          name: "Direct Official Feed",
          endpoint: "local://direct-official-feeds",
          status: "LOCAL_RULE",
          httpStatus: 200,
          latencyMs: 2,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock feed with STRN first",
        },
      }),
      sn22SearchFn: async () => ({
        hits: [],
        trace: {
          netUid: 22,
          name: "Desearch",
          endpoint: "https://api.desearch.ai/web",
          status: "LIVE_SUBNET",
          httpStatus: 200,
          latencyMs: 5,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock Desearch",
        },
      }),
      sourceFetchFn: async (url) =>
        url === strnUrl
          ? {
              officialUrl: strnUrl,
              domain: "www.okx.com",
              title: "OKX to list STRN/USDT (STRN) for spot trading",
              publishedUtc: "2026-12-09T00:00:00.000Z",
              bodyText: "OKX will list STRN/USDT for spot trading on Dec 10, 2026.",
              fetchedVia: "NEXT_DATA_JSON" as const,
              httpStatus: 200,
              byteLength: 60,
            }
          : {
              officialUrl: xtencentUrl,
              domain: "www.okx.com",
              title:
                "OKX to list Unified Tokenized Stocks xTENCENT, xJD and more for spot trading",
              publishedUtc: "2026-12-21T09:00:11.049Z",
              bodyText:
                "Listing timeline: xTENCENT/USDT Spot trading opens: 7:00 UTC, Dec 22, 2026.",
              fetchedVia: "NEXT_DATA_JSON" as const,
              httpStatus: 200,
              byteLength: 80,
            },
    });
    expect(quoteBait.receipt.verdict).toBe("REFUTED");
    expect(quoteBait.receipt.sourceProof?.officialUrl).toBe(xtencentUrl);

    // SN64 finish_reason=length retry uses compact prompt and max_tokens=900
    let callIdx = 0;
    let capturedMaxTokens: unknown = null;
    const sn64Res = await extractClaimWithSn64({
      claimText: "OKX will list XTENCENT/USDT spot trading on Dec 22, 2026.",
      apiKey: "test-key",
      allowServerEnvKey: false,
      fetchImpl: async (_url, init) => {
        callIdx += 1;
        if (callIdx === 1) {
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: "" }, finish_reason: "length" }],
              usage: { prompt_tokens: 400, completion_tokens: 1800 },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        }
        const parsedBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        capturedMaxTokens = parsedBody.max_tokens;
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    exchange: "OKX",
                    asset: "Unified Tokenized Stocks",
                    pair: "XTENCENT/USDT",
                    pairs: ["XTENCENT/USDT"],
                    scope: "SPECIFIC_PAIR",
                    action: "LISTING",
                    effectiveDate: "Dec 22, 2026 07:00 UTC",
                    quote: "OKX will list XTENCENT/USDT on Dec 22, 2026.",
                  }),
                },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 120, completion_tokens: 80 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      },
    });
    expect(callIdx).toBe(2);
    expect(capturedMaxTokens).toBe(900);
    expect(sn64Res.claim.asset).toBe("XTENCENT");
    expect(sn64Res.claim.effectiveDate).toBe("2026-12-22");
    expect(sn64Res.trace.role).toContain("retried");
  });

  it("tags SN22 vs DIRECT_OFFICIAL_FEED provenance and supports isolated SN22 ablation (v3.7)", async () => {
    const sn22OnlyUrl = "https://www.binance.com/en/support/announcement/detail/sn22-only-001";
    const res = await runVerificationPipeline({
      mode: "LIVE",
      deferSpread: true,
      finneyAnchorFn: async () => null,
      claimOverride: {
        exchange: "BINANCE",
        asset: "ZRX",
        pair: "ZRX/BTC",
        pairs: ["ZRX/BTC"],
        scope: "SPECIFIC_PAIR",
        action: "PAIR_REMOVAL",
        effectiveDate: "2026-12-20",
        quote: "Binance will remove ZRX/BTC spot trading pair on 2026-12-20.",
      },
      directFeedsFn: async () => ({
        urls: [],
        trace: {
          netUid: null,
          name: "Direct Official Feed",
          endpoint: "local://direct-official-feeds",
          status: "LOCAL_RULE",
          httpStatus: 200,
          latencyMs: 3,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock empty direct feed",
        },
      }),
      sn22SearchFn: async () => ({
        hits: [
          {
            title: "Notice of Removal of Spot Trading Pairs - 2026-12-20",
            link: sn22OnlyUrl,
            snippet: "Binance will remove ZRX/BTC on 2026-12-20",
          },
        ],
        trace: {
          netUid: 22,
          name: "Desearch",
          endpoint: "https://api.desearch.ai/web",
          status: "LIVE_SUBNET",
          httpStatus: 200,
          latencyMs: 12,
          actualCostUsd: 0.005,
          payloadSha256: null,
          role: "Mock Desearch",
        },
      }),
      sourceFetchFn: async () => ({
        officialUrl: sn22OnlyUrl,
        domain: "www.binance.com",
        title: "Notice of Removal of Spot Trading Pairs - 2026-12-20",
        publishedUtc: "2026-12-18T00:00:00.000Z",
        bodyText: "Binance will remove and cease trading on the following spot trading pairs: ZRX/BTC at 2026-12-20 03:00 (UTC).",
        fetchedVia: "BINANCE_CMS_API",
        httpStatus: 200,
        byteLength: 120,
      }),
    });
    expect(res.receipt.verdict).toBe("VERIFIED");
    expect(res.receipt.sourceProof?.discoveredBy).toBe("SN22_DESEARCH");
    const sn22Trace = res.receipt.subnetTrace.find((t) => t.netUid === 22);
    expect(sn22Trace?.role).toContain("SN22_DESEARCH");

    // Isolated SN22-off ablation keeps Direct Official Feeds active
    const isolated = await runVerificationPipeline({
      mode: "LIVE",
      deferSpread: true,
      disabledSubnets: [22],
      keepDirectFeedsWhenSn22Disabled: true,
      finneyAnchorFn: async () => null,
      claimOverride: {
        exchange: "BINANCE",
        asset: "ZRX",
        pair: "ZRX/BTC",
        pairs: ["ZRX/BTC"],
        scope: "SPECIFIC_PAIR",
        action: "PAIR_REMOVAL",
        effectiveDate: "2026-12-20",
        quote: "Binance will remove ZRX/BTC spot trading pair on 2026-12-20.",
      },
      directFeedsFn: async () => ({
        urls: [sn22OnlyUrl],
        trace: {
          netUid: null,
          name: "Direct Official Feed",
          endpoint: "local://direct-official-feeds",
          status: "LOCAL_RULE",
          httpStatus: 200,
          latencyMs: 3,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock direct feed active",
        },
      }),
      sourceFetchFn: async () => ({
        officialUrl: sn22OnlyUrl,
        domain: "www.binance.com",
        title: "Notice of Removal of Spot Trading Pairs - 2026-12-20",
        publishedUtc: "2026-12-18T00:00:00.000Z",
        bodyText: "Binance will remove and cease trading on the following spot trading pairs: ZRX/BTC at 2026-12-20 03:00 (UTC).",
        fetchedVia: "BINANCE_CMS_API",
        httpStatus: 200,
        byteLength: 120,
      }),
    });
    expect(isolated.receipt.verdict).toBe("VERIFIED");
    expect(isolated.receipt.sourceProof?.discoveredBy).toBe("DIRECT_OFFICIAL_FEED");
    expect(isolated.receipt.subnetTrace.find((t) => t.netUid === 22)?.status).toBe("UNAVAILABLE");
  });

  it("filters SN13 keyword noise (German n. Chr., Pokemon CHR) while retaining genuine crypto spread posts (v3.7)", () => {
    const raw = JSON.stringify({
      data: [
        {
          datetime: "2026-12-24T22:42:38Z",
          source: "X",
          uri: "https://x.com/history/status/1",
          username: "history",
          text: "Der Aufstieg Konstantins I. (ca. 272-337 n. Chr.) erfolgte im spaeten Roemischen Reich.",
        },
        {
          datetime: "2026-12-24T23:00:00Z",
          source: "X",
          uri: "https://x.com/pokemon/status/2",
          username: "pokemon",
          text: "Pokemon card buyback list CHR, CSR, RRR 12/25",
        },
        {
          datetime: "2026-12-25T01:15:00Z",
          source: "X",
          uri: "https://x.com/trader/status/3",
          username: "trader",
          text: "Binance just removed $CHR spot pair CHR/BTC effective 03:00 UTC.",
        },
      ],
    });

    const filtered = parseMacrocosmosSpread(raw, {
      exchange: "BINANCE",
      asset: "CHR",
      pair: "CHR/BTC",
    });
    expect(filtered.rawSampleSizeN).toBe(3);
    expect(filtered.relevantSampleSizeN).toBe(1);
    expect(filtered.sampleSizeN).toBe(1);
    expect(filtered.firstSeenUtc).toBe("2026-12-25T01:15:00Z");

    const allNoise = parseMacrocosmosSpread(
      JSON.stringify({
        data: [
          {
            datetime: "2026-12-24T22:42:38Z",
            source: "X",
            uri: "https://x.com/history/status/1",
            username: "history",
            text: "Konstantin 337 n. Chr.",
          },
        ],
      }),
      { exchange: "BINANCE", asset: "CHR", pair: "CHR/BTC" }
    );
    expect(allNoise.rawSampleSizeN).toBe(1);
    expect(allNoise.relevantSampleSizeN).toBe(0);
    expect(allNoise.sampleSizeN).toBe(0);
    expect(allNoise.firstSeenUtc).toBeNull();
  });

  it("closes v3.7.1 pipeline regressions (payout short-circuit, no SEC binding on UNKNOWN, reject penalized Earn APR, SN28 word-boundary truncation)", async () => {
    // (a) X Payout screenshot short-circuits cleanly without calling feeds, SN22, or SN28
    let feedCalls = 0;
    let sn22Calls = 0;
    let sn28Calls = 0;
    const payoutRes = await runVerificationPipeline({
      mode: "LIVE",
      deferSpread: true,
      claimOverride: {
        exchange: "UNKNOWN",
        asset: "UNKNOWN",
        pair: null,
        pairs: [],
        scope: "UNKNOWN",
        action: "UNKNOWN",
        effectiveDate: "2027-01-01",
        quote: "Original Content Rewards - $5,424.10 Total payouts; Next payout Jan 1, 2027",
      },
      finneyAnchorFn: async () => null,
      directFeedsFn: async () => {
        feedCalls++;
        return {
          urls: ["https://www.sec.gov/newsroom/press-releases/2026-132"],
          trace: {
            netUid: null,
            name: "Direct Official Feed",
            endpoint: "local://direct-official-feeds",
            status: "LOCAL_RULE",
            httpStatus: 200,
            latencyMs: 1,
            actualCostUsd: 0,
            payloadSha256: null,
            role: "Mock feed",
          },
        };
      },
      sn22SearchFn: async () => {
        sn22Calls++;
        return {
          hits: [],
          trace: {
            netUid: 22,
            name: "Desearch",
            endpoint: "https://api.desearch.ai/web",
            status: "LIVE_SUBNET",
            httpStatus: 200,
            latencyMs: 1,
            actualCostUsd: 0.005,
            payloadSha256: null,
            role: "Mock SN22",
          },
        };
      },
      sn28AuditFn: async () => {
        sn28Calls++;
        return {
          crossAudit: null,
          trace: {
            netUid: 28,
            name: "SayGM Blind Cross-Auditor",
            endpoint: "https://api.saygm.com/v1/chat/completions",
            status: "UNAVAILABLE",
            httpStatus: null,
            latencyMs: 1,
            actualCostUsd: 0,
            payloadSha256: null,
            role: "Mock SN28",
          },
        };
      },
    });
    expect(payoutRes.receipt.verdict).toBe("UNVERIFIED");
    expect(payoutRes.receipt.sourceProof).toBeNull();
    expect(payoutRes.receipt.verdictReason).toContain("Prove My Payout");
    expect(feedCalls).toBe(0);
    expect(sn22Calls).toBe(0);
    expect(sn28Calls).toBe(0);

    // (b) Non-payout UNKNOWN exchange/asset/action never binds random SEC PCAOB budget release
    const secNoiseRes = await runVerificationPipeline({
      mode: "LIVE",
      deferSpread: true,
      claimOverride: {
        exchange: "UNKNOWN",
        asset: "UNKNOWN",
        pair: null,
        pairs: [],
        scope: "UNKNOWN",
        action: "UNKNOWN",
        effectiveDate: "2027-01-01",
        quote: "Dashboard summary updated for Jan 1, 2027.",
      },
      finneyAnchorFn: async () => null,
      directFeedsFn: async () => ({
        urls: ["https://www.sec.gov/newsroom/press-releases/2026-132"],
        trace: {
          netUid: null,
          name: "Direct Official Feed",
          endpoint: "local://direct-official-feeds",
          status: "LOCAL_RULE",
          httpStatus: 200,
          latencyMs: 1,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock SEC feed",
        },
      }),
      sn22SearchFn: async () => ({
        hits: [],
        trace: {
          netUid: 22,
          name: "Desearch",
          endpoint: "https://api.desearch.ai/web",
          status: "LIVE_SUBNET",
          httpStatus: 200,
          latencyMs: 1,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock empty",
        },
      }),
      sourceFetchFn: async (url) => ({
        officialUrl: url,
        domain: "www.sec.gov",
        title: "SEC Approves 2027 PCAOB Budget and Accounting Support Fee",
        publishedUtc: "2026-12-20T00:00:00.000Z",
        bodyText: "For Immediate Release 2026-132. SEC approves 2027 PCAOB budget.",
        fetchedVia: "DIRECT_HTML",
        httpStatus: 200,
        byteLength: 80,
      }),
    });
    expect(secNoiseRes.receipt.verdict).toBe("UNVERIFIED");
    expect(secNoiseRes.receipt.sourceProof).toBeNull();

    // (c) Penalized Binance Earn 35% APR notice is rejected for Capricorn (APR) competition claim
    const earnRejected = await runVerificationPipeline({
      mode: "LIVE",
      deferSpread: true,
      claimOverride: {
        exchange: "BINANCE",
        asset: "APR",
        pair: null,
        pairs: [],
        scope: "UNKNOWN",
        action: "UNKNOWN",
        effectiveDate: "2026-12-24",
        quote: "Binance Alpha Trading Competition: Trade Capricorn (APR) and Share $200K Worth of Rewards (2026-12-24).",
      },
      finneyAnchorFn: async () => null,
      directFeedsFn: async () => ({
        urls: [],
        trace: {
          netUid: null,
          name: "Direct Official Feed",
          endpoint: "local://direct-official-feeds",
          status: "LOCAL_RULE",
          httpStatus: 200,
          latencyMs: 1,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock empty",
        },
      }),
      sn22SearchFn: async () => ({
        hits: [
          {
            title: "Binance Earn: Enjoy up to 35% APR for New Users",
            link: "https://www.binance.com/en/support/announcement/detail/earn-apr-2026-12-11",
            snippet: "Up to 35% APR on Simple Earn",
          },
        ],
        trace: {
          netUid: 22,
          name: "Desearch",
          endpoint: "https://api.desearch.ai/web",
          status: "LIVE_SUBNET",
          httpStatus: 200,
          latencyMs: 1,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mock Earn hit",
        },
      }),
      sourceFetchFn: async (url) => ({
        officialUrl: url,
        domain: "www.binance.com",
        title: "Binance Earn: Enjoy up to 35% APR for New Users",
        publishedUtc: "2026-12-11T00:00:00.000Z",
        bodyText: "Simple Earn promotion offering up to 35% APR starting 2026-12-11.",
        fetchedVia: "BINANCE_CMS_API",
        httpStatus: 200,
        byteLength: 80,
      }),
    });
    expect(earnRejected.receipt.verdict).toBe("UNVERIFIED");
    expect(earnRejected.receipt.sourceProof).toBeNull();

    // (d) SN28 summary >200 chars truncates cleanly at word boundary (never mid-word like "unsuppo")
    const longReason =
      "Excerpt covers SEC approval of 2027 PCAOB budget and accounting support fee for the upcoming fiscal year; it does not address any cryptocurrency exchange, digital asset ticker, trading pair, listing, or delisting action, so the claim fields are unsupported by the cited press release document.";
    const sn28Res = await auditClaimWithSn28({
      claim: {
        exchange: "UNKNOWN",
        asset: "UNKNOWN",
        pair: null,
        pairs: [],
        scope: "UNKNOWN",
        action: "UNKNOWN",
        effectiveDate: null,
        quote: "Test quote",
      },
      verdict: "UNVERIFIED",
      verdictReason: "Unverified",
      sourceProof: {
        officialUrl: "https://www.sec.gov/newsroom/press-releases/2026-132",
        domain: "www.sec.gov",
        publishedUtc: "2026-12-20T00:00:00.000Z",
        title: "SEC Approves 2027 PCAOB Budget",
        decisiveClause: "SEC approves 2027 PCAOB budget.",
        fetchedVia: "DIRECT_HTML",
      },
      officialTextExcerpt: "SEC approves 2027 PCAOB budget.",
      apiKey: "test-key",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            model: "deepseek-v4.1-flash",
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    independentVerdict: "UNVERIFIED",
                    summary: longReason,
                  }),
                },
              },
            ],
          }),
          { status: 200 }
        ),
    });
    expect(sn28Res.crossAudit?.summary).toContain("...");
    expect(sn28Res.crossAudit?.summary).not.toMatch(/unsuppo$/i);
    const lastToken = sn28Res.crossAudit!.summary.replace(/\.\.\.$/, "").trim().split(/\s+/).pop()!;
    const sourceWords = longReason.split(/\s+/).map((w) => w.replace(/[,.;:]/g, ""));
    expect(sourceWords).toContain(lastToken);

    // (e) Cache key includes PIPELINE_CACHE_VERSION so deploys never serve stale 24h receipts
    const cacheKey = buildPipelineCacheKey({ mode: "LIVE", claimText: "test" });
    expect(cacheKey).toContain(PIPELINE_CACHE_VERSION);

    // (f) Cache key differentiates keepDirectFeedsWhenSn22Disabled flag (v3.8)
    const keyDirectOff = buildPipelineCacheKey({
      mode: "LIVE",
      claimText: "test",
      disabledSubnets: [22],
      keepDirectFeedsWhenSn22Disabled: false,
    });
    const keyDirectOn = buildPipelineCacheKey({
      mode: "LIVE",
      claimText: "test",
      disabledSubnets: [22],
      keepDirectFeedsWhenSn22Disabled: true,
    });
    expect(keyDirectOff).not.toBe(keyDirectOn);
  });

  it("covers v3.9 Round 2d generic feed matching, UNAVAILABLE empty feeds, and SN19 Opentensor fallback", async () => {
    expect(PIPELINE_CACHE_VERSION).toBe("v4.0.3");

    // Generic basket title matching for Bybit N Token(s), N Trading Pair(s), Binance Launch Multiple, bStocks
    expect(
      scoreFeedCandidate(
        {
          url: "https://announcements.bybit.com/en/article/bybit-to-delist-2-token-s-on-dec-31-2026--art127f381e87c4/",
          title: "Bybit to Delist 2 Token(s) on Dec 31, 2026",
          publishedUtc: "2026-12-20T00:00:00.000Z",
          sourceLabel: "Bybit API delistings",
        },
        {
          exchange: "BYBIT",
          asset: "SC",
          pair: "SC/USDT",
          pairs: ["SC/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2026-12-31",
          quote: "Bybit will delist SC on Dec 31, 2026.",
        }
      )
    ).toBeGreaterThan(0);

    expect(
      scoreFeedCandidate(
        {
          url: "https://announcements.bybit.com/en/article/bybit-to-delist-2-trading-pair-s-on-dec-31-2026--artdd1d1c188a61/",
          title: "Bybit to Delist 2 Trading Pair(s) on Dec 31, 2026",
          publishedUtc: "2026-12-20T00:00:00.000Z",
          sourceLabel: "Bybit API delistings",
        },
        {
          exchange: "BYBIT",
          asset: "PYTH",
          pair: "PYTH/USDC",
          pairs: ["PYTH/USDC"],
          scope: "SPECIFIC_PAIR",
          action: "PAIR_REMOVAL",
          effectiveDate: "2026-12-31",
          quote: "Bybit will remove PYTH/USDC spot trading pair.",
        }
      )
    ).toBeGreaterThan(0);

    expect(
      scoreFeedCandidate(
        {
          url: "https://www.binance.com/en/support/announcement/detail/0e19c1abd2b744f08b6be784a6484dc8",
          title: "Binance Futures Will Launch Multiple TradFi Perpetual Contracts (2026-12-23)",
          publishedUtc: "2026-12-23T00:00:00.000Z",
          sourceLabel: "Binance CMS catalog 48",
        },
        {
          exchange: "BINANCE",
          asset: "INTC",
          pair: "INTC/USDC",
          pairs: ["INTC/USDC"],
          scope: "SPECIFIC_PAIR",
          action: "LISTING",
          effectiveDate: "2026-12-23",
          quote: "Binance Futures will launch INTCUSDC perpetual contract.",
        }
      )
    ).toBeGreaterThan(0);

    expect(
      scoreFeedCandidate(
        {
          url: "https://www.binance.com/en/support/announcement/detail/dcff9afdd5564e5fb81b12de68dcf9c3",
          title: "Binance Exchange Adds New bStocks Trading Pairs on Binance Spot/Convert - 2026-12-23",
          publishedUtc: "2026-12-23T00:00:00.000Z",
          sourceLabel: "Binance CMS catalog 48",
        },
        {
          exchange: "BINANCE",
          asset: "KUAISHOUB",
          pair: "KUAISHOUB/USDT",
          pairs: ["KUAISHOUB/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "LISTING",
          effectiveDate: "2026-12-23",
          quote: "Binance adds KUAISHOUB/USDT bStocks on Spot.",
        }
      )
    ).toBeGreaterThan(0);

    // Direct Official Feed returns UNAVAILABLE when 0 items are fetched
    const emptyDirect = await queryDirectOfficialFeeds({
      claim: {
        exchange: "BYBIT",
        asset: "PNUT",
        pair: "PNUT/USDT",
        pairs: ["PNUT/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-24",
        quote: "Bybit will delist PNUT/USDT.",
      },
      fetchImpl: async () => new Response("blocked", { status: 403 }),
    });
    expect(emptyDirect.urls).toHaveLength(0);
    expect(emptyDirect.trace.status).toBe("UNAVAILABLE");
    expect(emptyDirect.trace.httpStatus).toBeNull();

    // SN19 pruned block (-32002) falls back to Opentensor Finney RPC cleanly
    const expectedHash = "0x5897064954ae8c0d244aa36a7c84c9016f7d8640295005287a1041cc95faab6e";
    const fbRes = await verifyFinneyBlockHashOnchain({
      blockNumber: 9800219,
      expectedHash,
      fetchImpl: async (url) => {
        if (String(url).includes("blockmachine")) {
          return new Response(
            JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: -32002, message: "State discarded" } }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, result: expectedHash }),
          { status: 200 }
        );
      },
    });
    expect(fbRes.status).toBe("VERIFIED");
    expect(fbRes.verified).toBe(true);
    expect(fbRes.rpcProvider).toBe("OPENTENSOR_FINNEY_FALLBACK");
    expect(fbRes.primaryError).toBe("JSON_RPC_-32002");

    // Both RPCs unreachable returns UNAVAILABLE (never MISMATCH)
    const unavailRes = await verifyFinneyBlockHashOnchain({
      blockNumber: 9800219,
      expectedHash,
      fetchImpl: async () => new Response("err", { status: 503 }),
    });
    expect(unavailRes.status).toBe("UNAVAILABLE");
    expect(unavailRes.verified).toBe(false);
    expect(unavailRes.liveBlockHash).toBeNull();

    // Real hash mismatch returns MISMATCH
    const mismatchHash = "0x" + "a".repeat(64);
    const mismatchRes = await verifyFinneyBlockHashOnchain({
      blockNumber: 9808030,
      expectedHash,
      fetchImpl: async () =>
        new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result: mismatchHash }), {
          status: 200,
        }),
    });
    expect(mismatchRes.status).toBe("MISMATCH");
    expect(mismatchRes.verified).toBe(false);
  });

  it("closes v3.13 P0-1 cross-article superseding notices (GLMR/PORTO 11/12 vs 14/12, PREDICT 30/10 vs 11/12, fetch error fail-closed)", async () => {
    const glmrOldUrl =
      "https://www.binance.com/en/support/announcement/detail/4ac62a4fbc444662a667fc6912feb82d";
    const glmrNewUrl =
      "https://www.binance.com/en/support/announcement/detail/94d1122c75c741aca623fb9aebf68c72";
    const predictOldUrl =
      "https://www.binance.com/en/support/announcement/detail/predict-orig-2026-10-30";
    const predictNewUrl =
      "https://www.binance.com/en/support/announcement/detail/predict-resume-2026-12-11";

    const docs: Record<
      string,
      {
        officialUrl: string;
        domain: string;
        publishedUtc: string;
        title: string;
        bodyText: string;
        fetchedVia: "BINANCE_CMS_API";
        httpStatus: number;
        byteLength: number;
      }
    > = {
      [glmrOldUrl]: {
        officialUrl: glmrOldUrl,
        domain: "www.binance.com",
        publishedUtc: "2026-12-07T11:00:04.192Z",
        title: "Binance Margin And Loans Will Delist GLMR, PORTO on 2026-12-11",
        bodyText:
          "Binance Margin and Loans will delist and cease trading on all trading pairs for the following token(s) at 2026-12-11 10:00 (UTC) : Glimmer (GLMR) FC Porto (PORTO).",
        fetchedVia: "BINANCE_CMS_API",
        httpStatus: 200,
        byteLength: 400,
      },
      [glmrNewUrl]: {
        officialUrl: glmrNewUrl,
        domain: "www.binance.com",
        publishedUtc: "2026-12-08T08:00:01.997Z",
        title: "Binance Margin and Loans Delisting of GLMR and PORTO Postponed to 2026-12-14",
        bodyText:
          "The delisting of Glimmer (GLMR) and FC Porto (PORTO) on Binance Margin and Loans, originally scheduled for 2026-12-11 10:00 (UTC), has been postponed to 2026-12-14 10:00 (UTC) and 07:00 (UTC), respectively. Please refer to the original announcement Binance Margin And Loans Will Delist GLMR, PORTO on 2026-12-11 for more details.",
        fetchedVia: "BINANCE_CMS_API",
        httpStatus: 200,
        byteLength: 500,
      },
      [predictOldUrl]: {
        officialUrl: predictOldUrl,
        domain: "www.binance.com",
        publishedUtc: "2026-10-29T06:00:00.000Z",
        title: "Binance Will List Predict (PREDICT) on 2026-10-30",
        bodyText:
          "Binance will list Predict (PREDICT) and open trading for the PREDICT/USDT spot trading pair at 2026-10-30 10:00 (UTC).",
        fetchedVia: "BINANCE_CMS_API",
        httpStatus: 200,
        byteLength: 350,
      },
      [predictNewUrl]: {
        officialUrl: predictNewUrl,
        domain: "www.binance.com",
        publishedUtc: "2026-12-10T06:00:00.000Z",
        title: "Binance Will Resume Listing of Predict (PREDICT)",
        bodyText:
          "The new trading start time for Predict (PREDICT) will be 2026-12-11 10:00 (UTC). New Spot Trading Pairs: PREDICT/USDT.",
        fetchedVia: "BINANCE_CMS_API",
        httpStatus: 200,
        byteLength: 350,
      },
    };

    const makeMockDirect = (cands: Array<{ url: string; title: string; publishedUtc: string }>) =>
      async () => ({
        urls: cands.map((c) => c.url),
        candidates: cands.map((c) => ({ ...c, sourceLabel: "Binance CMS catalog 161" })),
        trace: {
          netUid: null,
          name: "Direct Official Feed",
          endpoint: "local://direct-official-feeds",
          status: "LOCAL_RULE" as const,
          httpStatus: 200,
          latencyMs: 5,
          actualCostUsd: 0,
          payloadSha256: null,
          role: "Mocked Binance feed",
        },
      });

    const glmrFeed = makeMockDirect([
      { url: glmrOldUrl, title: docs[glmrOldUrl].title, publishedUtc: docs[glmrOldUrl].publishedUtc },
      { url: glmrNewUrl, title: docs[glmrNewUrl].title, publishedUtc: docs[glmrNewUrl].publishedUtc },
    ]);
    const predictFeed = makeMockDirect([
      { url: predictOldUrl, title: docs[predictOldUrl].title, publishedUtc: docs[predictOldUrl].publishedUtc },
      { url: predictNewUrl, title: docs[predictNewUrl].title, publishedUtc: docs[predictNewUrl].publishedUtc },
    ]);

    const mockFetch = async (url: string) => {
      const hit = docs[url];
      if (!hit) throw new Error(`unexpected URL: ${url}`);
      return hit;
    };

    const finneyMock = async () => null;

    for (const asset of ["GLMR", "PORTO"] as const) {
      // Auto-discovery on old date 2026-12-11 -> REFUTED via newer 2026-12-14 notice
      const oldAuto = await runVerificationPipeline({
        mode: "LIVE",
        byokOnly: true,
        disabledSubnets: [13, 19, 22, 28],
        keepDirectFeedsWhenSn22Disabled: true,
        claimText: `Binance Margin and Loans will delist ${asset} on 2026-12-11.`,
        claimOverride: {
          exchange: "BINANCE",
          asset,
          pair: null,
          scope: "FULL_ASSET",
          action: "DELISTING",
          effectiveDate: "2026-12-11",
          quote: `Binance Margin and Loans will delist ${asset} on 2026-12-11.`,
        },
        directFeedsFn: glmrFeed,
        sourceFetchFn: mockFetch,
        finneyAnchorFn: finneyMock,
      });
      expect(oldAuto.receipt.verdict, `${asset} 11/12 auto should be REFUTED`).toBe("REFUTED");
      expect(oldAuto.receipt.sourceProof?.officialUrl).toBe(glmrNewUrl);

      // Pinned URL hint to old article -> REFUTED via newer notice
      const oldHint = await runVerificationPipeline({
        mode: "LIVE",
        byokOnly: true,
        disabledSubnets: [13, 19, 28],
        officialUrlHint: glmrOldUrl,
        claimText: `Binance Margin and Loans will delist ${asset} on 2026-12-11.`,
        claimOverride: {
          exchange: "BINANCE",
          asset,
          pair: null,
          scope: "FULL_ASSET",
          action: "DELISTING",
          effectiveDate: "2026-12-11",
          quote: `Binance Margin and Loans will delist ${asset} on 2026-12-11.`,
        },
        directFeedsFn: glmrFeed,
        sourceFetchFn: mockFetch,
        finneyAnchorFn: finneyMock,
      });
      expect(oldHint.receipt.verdict, `${asset} 11/12 urlHint should be REFUTED`).toBe("REFUTED");
      expect(oldHint.receipt.sourceProof?.officialUrl).toBe(glmrNewUrl);

      // New date 2026-12-14 -> VERIFIED
      const newAuto = await runVerificationPipeline({
        mode: "LIVE",
        byokOnly: true,
        disabledSubnets: [13, 19, 22, 28],
        keepDirectFeedsWhenSn22Disabled: true,
        claimText: `Binance Margin and Loans will delist ${asset} on 2026-12-14.`,
        claimOverride: {
          exchange: "BINANCE",
          asset,
          pair: null,
          scope: "FULL_ASSET",
          action: "DELISTING",
          effectiveDate: "2026-12-14",
          quote: `Binance Margin and Loans will delist ${asset} on 2026-12-14.`,
        },
        directFeedsFn: glmrFeed,
        sourceFetchFn: mockFetch,
        finneyAnchorFn: finneyMock,
      });
      expect(newAuto.receipt.verdict, `${asset} 14/12 should be VERIFIED`).toBe("VERIFIED");
    }

    // PREDICT 2026-10-30 pinned to old URL -> REFUTED via newer Resume Listing notice
    const predOld = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 28],
      officialUrlHint: predictOldUrl,
      claimText: "Binance will list PREDICT/USDT on 2026-10-30.",
      claimOverride: {
        exchange: "BINANCE",
        asset: "PREDICT",
        pair: "PREDICT/USDT",
        pairs: ["PREDICT/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-10-30",
        quote: "Binance will list PREDICT/USDT on 2026-10-30.",
      },
      directFeedsFn: predictFeed,
      sourceFetchFn: mockFetch,
      finneyAnchorFn: finneyMock,
    });
    expect(predOld.receipt.verdict).toBe("REFUTED");
    expect(predOld.receipt.sourceProof?.officialUrl).toBe(predictNewUrl);

    // PREDICT 2026-12-11 -> VERIFIED
    const predNew = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22, 28],
      keepDirectFeedsWhenSn22Disabled: true,
      claimText: "Binance will list PREDICT/USDT on 2026-12-11.",
      claimOverride: {
        exchange: "BINANCE",
        asset: "PREDICT",
        pair: "PREDICT/USDT",
        pairs: ["PREDICT/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-12-11",
        quote: "Binance will list PREDICT/USDT on 2026-12-11.",
      },
      directFeedsFn: predictFeed,
      sourceFetchFn: mockFetch,
      finneyAnchorFn: finneyMock,
    });
    expect(predNew.receipt.verdict).toBe("VERIFIED");

    // Superseding notice fetch failure (HTTP 429) -> fails closed UNVERIFIED
    const unreadable = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22, 28],
      keepDirectFeedsWhenSn22Disabled: true,
      claimText: "Binance Margin and Loans will delist GLMR on 2026-12-11.",
      claimOverride: {
        exchange: "BINANCE",
        asset: "GLMR",
        pair: null,
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2026-12-11",
        quote: "Binance Margin and Loans will delist GLMR on 2026-12-11.",
      },
      directFeedsFn: glmrFeed,
      sourceFetchFn: async (url: string) => {
        if (url === glmrNewUrl) throw new Error("HTTP 429");
        return docs[url];
      },
      finneyAnchorFn: finneyMock,
    });
    expect(unreadable.receipt.verdict).toBe("UNVERIFIED");
    expect(unreadable.receipt.verdictReason.toLowerCase()).toContain(
      "superseding notice unreadable"
    );

    // v3.14 (May 504, 508, 703, 708): Pinned old URL + NEW valid date -> VERIFIED from NEW superseding URL
    for (const asset of ["GLMR", "PORTO"] as const) {
      const resNewWithOldHint = await runVerificationPipeline({
        mode: "LIVE",
        byokOnly: true,
        disabledSubnets: [13, 19, 22, 28],
        keepDirectFeedsWhenSn22Disabled: true,
        officialUrlHint: glmrOldUrl,
        claimText: `Binance Margin and Loans will delist ${asset} on 2026-12-14.`,
        claimOverride: {
          exchange: "BINANCE",
          asset,
          pair: null,
          scope: "FULL_ASSET",
          action: "DELISTING",
          effectiveDate: "2026-12-14",
          quote: `Binance Margin and Loans will delist ${asset} on 2026-12-14.`,
        },
        directFeedsFn: glmrFeed,
        sourceFetchFn: mockFetch,
        finneyAnchorFn: finneyMock,
      });
      expect(resNewWithOldHint.receipt.verdict, `${asset} 14/12 + old hint should be VERIFIED`).toBe("VERIFIED");
      expect(resNewWithOldHint.receipt.sourceProof?.officialUrl).toBe(glmrNewUrl);
    }

    const pred703 = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22, 28],
      keepDirectFeedsWhenSn22Disabled: true,
      officialUrlHint: predictOldUrl,
      claimText: "Binance will list PREDICT/USDT on 2026-12-11.",
      claimOverride: {
        exchange: "BINANCE",
        asset: "PREDICT",
        pair: "PREDICT/USDT",
        pairs: ["PREDICT/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-12-11",
        quote: "Binance will list PREDICT/USDT on 2026-12-11.",
      },
      directFeedsFn: predictFeed,
      sourceFetchFn: mockFetch,
      finneyAnchorFn: finneyMock,
    });
    expect(pred703.receipt.verdict).toBe("VERIFIED");
    expect(pred703.receipt.sourceProof?.officialUrl).toBe(predictNewUrl);

    const pred708Try = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22, 28],
      keepDirectFeedsWhenSn22Disabled: true,
      officialUrlHint: predictOldUrl,
      claimText: "Binance will list PREDICT/TRY on 2026-12-11.",
      claimOverride: {
        exchange: "BINANCE",
        asset: "PREDICT",
        pair: "PREDICT/TRY",
        pairs: ["PREDICT/TRY"],
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-12-11",
        quote: "Binance will list PREDICT/TRY on 2026-12-11.",
      },
      directFeedsFn: predictFeed,
      sourceFetchFn: mockFetch,
      finneyAnchorFn: finneyMock,
    });
    expect(pred708Try.receipt.verdict).toBe("REFUTED");
    expect(pred708Try.receipt.sourceProof?.officialUrl).toBe(predictNewUrl);
  });

  it("enforces v3.15 P1-C hint feed failure fail-closed and asymmetric SN28 blind cross-model veto", async () => {
    const glmrOldUrl =
      "https://www.binance.com/en/support/announcement/detail/4ac62a4fbc444662a667fc6912feb82d";
    const glmrOldDoc = {
      officialUrl: glmrOldUrl,
      domain: "www.binance.com",
      publishedUtc: "2026-12-01T00:00:00.000Z",
      title: "Binance Margin Will Delist GLMR and PORTO on 2026-12-11",
      bodyText:
        "Binance Margin will delist GLMR and PORTO cross and isolated margin pairs on 2026-12-11 06:00 (UTC).",
      fetchedVia: "BINANCE_CMS_API" as const,
      httpStatus: 200,
      byteLength: 400,
    };
    const unavailableFeed = async () => ({
      urls: [],
      candidates: [],
      trace: {
        netUid: null,
        name: "Direct Official Feed",
        endpoint: "local://direct-official-feeds",
        status: "UNAVAILABLE" as const,
        httpStatus: null,
        latencyMs: 5,
        actualCostUsd: 0,
        payloadSha256: null,
        role: "Simulated feed failure",
      },
    });
    const finneyMock = async () => null;
    const baseHintInput = {
      mode: "LIVE" as const,
      byokOnly: true,
      disabledSubnets: [13, 19, 28],
      officialUrlHint: glmrOldUrl,
      directFeedsFn: unavailableFeed,
      sourceFetchFn: async () => glmrOldDoc,
      finneyAnchorFn: finneyMock,
    };

    // P1-C: When direct feed is UNAVAILABLE on officialUrlHint, fail closed UNVERIFIED (never VERIFIED old 11/12 or REFUTED new 14/12)
    const oldRes = await runVerificationPipeline({
      ...baseHintInput,
      claimText: "Binance Margin will delist GLMR on 2026-12-11.",
      claimOverride: {
        exchange: "BINANCE",
        asset: "GLMR",
        pair: null,
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2026-12-11",
        quote: "Binance Margin will delist GLMR on 2026-12-11.",
      },
    });
    expect(oldRes.receipt.verdict).toBe("UNVERIFIED");
    expect(oldRes.receipt.verdictReason.toLowerCase()).toContain("superseding feed unavailable");

    const newRes = await runVerificationPipeline({
      ...baseHintInput,
      claimText: "Binance Margin will delist GLMR on 2026-12-14.",
      claimOverride: {
        exchange: "BINANCE",
        asset: "GLMR",
        pair: null,
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2026-12-14",
        quote: "Binance Margin will delist GLMR on 2026-12-14.",
      },
    });
    expect(newRes.receipt.verdict).toBe("UNVERIFIED");
    expect(newRes.receipt.verdictReason.toLowerCase()).toContain("superseding feed unavailable");

    // SN28 asymmetric fail-closed veto tests
    const chrSrc = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/chr-btc-remove-2025",
      domain: "www.binance.com",
      publishedUtc: "2025-12-10T00:00:00.000Z",
      title: "Notice of Removal of Spot Trading Pairs - 2025-12-12",
      bodyText:
        "Binance will remove and cease trading on the following spot trading pairs at 2025-12-12 03:00 (UTC): CHR/BTC.",
      fetchedVia: "BINANCE_CMS_API" as const,
      httpStatus: 200,
      byteLength: 400,
    };
    const makeSn28 = (agreement: "AGREE" | "CAVEAT" | "CONFLICT", summary: string) => async () => ({
      crossAudit: {
        netUid: 28 as const,
        provider: "SN28_SAYGM" as const,
        status: "LIVE_SUBNET" as const,
        model: "deepseek-v4.1-flash",
        agreement,
        summary,
        latencyMs: 120,
        actualCostUsd: 0.0001,
      },
      trace: {
        netUid: 28,
        name: "SayGM Blind Cross-Auditor",
        endpoint: "https://api.saygm.com/v1/chat/completions",
        status: "LIVE_SUBNET" as const,
        httpStatus: 200,
        latencyMs: 120,
        actualCostUsd: 0.0001,
        payloadSha256: "abc",
        role: `Blind audit (${agreement})`,
      },
    });
    const okFeed = async () => ({
      urls: [chrSrc.officialUrl],
      candidates: [{ url: chrSrc.officialUrl, title: chrSrc.title, publishedUtc: chrSrc.publishedUtc, sourceLabel: "Binance CMS catalog 161" }],
      trace: {
        netUid: null,
        name: "Direct Official Feed",
        endpoint: "local://direct-official-feeds",
        status: "LOCAL_RULE" as const,
        httpStatus: 200,
        latencyMs: 5,
        actualCostUsd: 0,
        payloadSha256: null,
        role: "Mock ok feed",
      },
    });
    const chrClaim = {
      exchange: "BINANCE",
      asset: "CHR",
      pair: "CHR/BTC",
      pairs: ["CHR/BTC"],
      scope: "SPECIFIC_PAIR" as const,
      action: "PAIR_REMOVAL" as const,
      effectiveDate: "2025-12-12",
      quote: "Binance will remove CHR/BTC on 2025-12-12.",
    };

    // 1. VERIFIED + SN28 CONFLICT -> UNVERIFIED
    const vetoVerified = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      claimText: chrClaim.quote,
      claimOverride: chrClaim,
      directFeedsFn: okFeed,
      sourceFetchFn: async () => chrSrc,
      finneyAnchorFn: finneyMock,
      sn28AuditFn: makeSn28("CONFLICT", "Blind verdict REFUTED: disagrees with claim."),
    });
    expect(vetoVerified.receipt.verdict).toBe("UNVERIFIED");
    expect(vetoVerified.receipt.subnetTrace.find((t) => t.netUid === 28)?.role).toContain(
      "[VETOED VERIFIED -> UNVERIFIED]"
    );

    // 2. REFUTED + SN28 CAVEAT -> UNVERIFIED
    const vetoRefuted = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      claimText: "Binance will remove CHR/BTC on 2025-12-20.",
      claimOverride: { ...chrClaim, effectiveDate: "2025-12-20", quote: "Binance will remove CHR/BTC on 2025-12-20." },
      directFeedsFn: okFeed,
      sourceFetchFn: async () => chrSrc,
      finneyAnchorFn: finneyMock,
      sn28AuditFn: makeSn28("CAVEAT", "Blind verdict UNVERIFIED: date unclear."),
    });
    expect(vetoRefuted.receipt.verdict).toBe("UNVERIFIED");
    expect(vetoRefuted.receipt.subnetTrace.find((t) => t.netUid === 28)?.role).toContain(
      "[VETOED REFUTED -> UNVERIFIED]"
    );

    // 3. UNVERIFIED + SN28 CAVEAT (blind VERIFIED) -> stays UNVERIFIED (asymmetric)
    const noUpgrade = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      claimText: "Binance won't remove CHR/BTC on 2025-12-12.",
      claimOverride: { ...chrClaim, quote: "Binance won't remove CHR/BTC on 2025-12-12." },
      directFeedsFn: okFeed,
      sourceFetchFn: async () => chrSrc,
      finneyAnchorFn: finneyMock,
      sn28AuditFn: makeSn28("CAVEAT", "Blind verdict VERIFIED: pair listed."),
    });
    expect(noUpgrade.receipt.verdict).toBe("UNVERIFIED");

    // 4. VERIFIED + SN28 AGREE -> stays VERIFIED
    const agreePass = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      claimText: chrClaim.quote,
      claimOverride: chrClaim,
      directFeedsFn: okFeed,
      sourceFetchFn: async () => chrSrc,
      finneyAnchorFn: finneyMock,
      sn28AuditFn: makeSn28("AGREE", "Blind verdict VERIFIED: all fields match."),
    });
    expect(agreePass.receipt.verdict).toBe("VERIFIED");

    // 5. VERIFIED + SN28 null -> stays VERIFIED
    const nullPass = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      claimText: chrClaim.quote,
      claimOverride: chrClaim,
      directFeedsFn: okFeed,
      sourceFetchFn: async () => chrSrc,
      finneyAnchorFn: finneyMock,
      sn28AuditFn: async () => ({
        crossAudit: null,
        trace: {
          netUid: 28,
          name: "SayGM Blind Cross-Auditor",
          endpoint: "https://api.saygm.com/v1/chat/completions",
          status: "UNAVAILABLE" as const,
          httpStatus: null,
          latencyMs: 5,
          actualCostUsd: null,
          payloadSha256: null,
          role: "Mock unavailable",
        },
      }),
    });
    expect(nullPass.receipt.verdict).toBe("VERIFIED");
  });

  it("enforces v4.0 Dual-Subnet Consensus (SN64 + SN28) with verbatim quote grounding and hard safety gates", async () => {
    const upbitTaoSrc = {
      officialUrl: "https://upbit.com/service_center/notice?id=6955",
      domain: "upbit.com",
      publishedUtc: "2026-12-30T08:00:00.000Z",
      title: "비트텐서(TAO) 거래 유의 종목 지정 안내",
      bodyText: "업비트는 비트텐서(TAO)를 거래 유의 종목으로 지정합니다. 지정일: 2026-12-30.",
      fetchedVia: "UPBIT_NOTICE_API" as const,
      httpStatus: 200,
      byteLength: 160,
    };
    const taoClaim = {
      exchange: "UPBIT",
      asset: "TAO",
      pair: null,
      pairs: [],
      scope: "FULL_ASSET" as const,
      action: "UNKNOWN" as const,
      effectiveDate: "2026-12-30",
      quote: "Upbit designates Bittensor (TAO) as an investment warning asset on 2026-12-30.",
    };
    const okFeed = async () => ({
      urls: [upbitTaoSrc.officialUrl],
      candidates: [],
      trace: {
        netUid: null,
        name: "Direct Official Feed",
        endpoint: "local://direct-official-feeds",
        status: "LOCAL_RULE" as const,
        httpStatus: 200,
        latencyMs: 5,
        actualCostUsd: 0,
        payloadSha256: null,
        role: "Mock feed",
      },
    });
    const finneyMock = async () => null;
    const makeSn28Blind = (verdict: "VERIFIED" | "REFUTED" | "UNVERIFIED", quote: string) =>
      async () => ({
        crossAudit: {
          netUid: 28 as const,
          provider: "SN28_SAYGM" as const,
          status: "LIVE_SUBNET" as const,
          model: "deepseek-v4.1-flash",
          agreement: "CAVEAT" as const,
          blindVerdict: verdict,
          evidenceQuote: quote,
          summary: `Blind verdict ${verdict}: dual consensus test.`,
          latencyMs: 100,
          actualCostUsd: 0.0001,
        },
        trace: {
          netUid: 28,
          name: "SayGM Blind Cross-Auditor",
          endpoint: "https://api.saygm.com/v1/chat/completions",
          status: "LIVE_SUBNET" as const,
          httpStatus: 200,
          latencyMs: 100,
          actualCostUsd: 0.0001,
          payloadSha256: "b".repeat(64),
          role: `Blind mock ${verdict}`,
        },
      });
    const makeSn64Adj = (verdict: "VERIFIED" | "REFUTED" | "UNVERIFIED", quote: string) =>
      async () => ({
        verdict,
        evidenceQuote: quote,
        summary: `SN64 blind verdict ${verdict}.`,
        costUsd: 0.0001,
        latencyMs: 120,
        status: "LIVE_SUBNET" as const,
        model: "Qwen/Qwen4-35B-A3B-TEE",
      });

    // 1. Unicode Korean verbatim quote verification helper + strict numeric/date integrity (P1-D)
    expect(isVerbatimQuoteInSource("비트텐서(TAO) 거래 유의 종목 지정 안내", `${upbitTaoSrc.title} ${upbitTaoSrc.bodyText}`)).toBe(true);
    expect(isVerbatimQuoteInSource("This fabricated quote never appears in source", `${upbitTaoSrc.title} ${upbitTaoSrc.bodyText}`)).toBe(false);
    expect(
      isVerbatimQuoteInSource(
        "SEC rescinds Regulation NMS Rules 612 and 610(e)",
        "SEC Rescinds Regulation NMS Rules 611 and 610(e) effective immediately."
      )
    ).toBe(false);
    expect(
      isVerbatimQuoteInSource(
        "TradFi Perp Incentive Program update effective Dec 29, 2026",
        "TradFi Perp Incentive Program update effective Dec 27, 2026 for eligible users."
      )
    ).toBe(false);

    // 2. Unanimous VERIFIED with valid Korean verbatim quote promotes schema-gap notice
    const promoted = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      claimText: taoClaim.quote,
      claimOverride: taoClaim,
      directFeedsFn: okFeed,
      sourceFetchFn: async () => upbitTaoSrc,
      finneyAnchorFn: finneyMock,
      sn64AdjudicateFn: makeSn64Adj("VERIFIED", "비트텐서(TAO) 거래 유의 종목 지정 안내"),
      sn28AuditFn: makeSn28Blind("VERIFIED", "업비트는 비트텐서(TAO)를 거래 유의 종목으로 지정합니다."),
    });
    expect(promoted.receipt.verdict).toBe("VERIFIED");
    expect(promoted.receipt.verdictReason).toContain("Dual-Subnet Consensus");
    expect(promoted.receipt.crossAudit?.agreement).toBe("AGREE");

    // 3. Unanimous VERIFIED with hallucinated quote MUST NOT promote (stays UNVERIFIED)
    const badQuote = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      claimText: taoClaim.quote,
      claimOverride: taoClaim,
      directFeedsFn: okFeed,
      sourceFetchFn: async () => upbitTaoSrc,
      finneyAnchorFn: finneyMock,
      sn64AdjudicateFn: makeSn64Adj("VERIFIED", "Totally hallucinated sentence not present"),
      sn28AuditFn: makeSn28Blind("VERIFIED", "Another hallucinated sentence not in text"),
    });
    expect(badQuote.receipt.verdict).toBe("UNVERIFIED");

    // 3b. Single hallucinated quote (one valid, one fabricated) MUST fail closed (BOTH required, P1-D)
    const oneBadQuote = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      claimText: taoClaim.quote,
      claimOverride: taoClaim,
      directFeedsFn: okFeed,
      sourceFetchFn: async () => upbitTaoSrc,
      finneyAnchorFn: finneyMock,
      sn64AdjudicateFn: makeSn64Adj("VERIFIED", "비트텐서(TAO) 거래 유의 종목 지정 안내"),
      sn28AuditFn: makeSn28Blind("VERIFIED", "Fabricated sentence absent from source"),
    });
    expect(oneBadQuote.receipt.verdict).toBe("UNVERIFIED");

    // 3c. Trace role stays synced to AGREE after Dual-Subnet promotion (P1-B)
    expect(
      promoted.receipt.subnetTrace.find((t) => t.netUid === 28)?.role
    ).toContain("DUAL-SUBNET CONSENSUS: VERIFIED");
    expect(
      promoted.receipt.subnetTrace.find((t) => t.netUid === 28)?.role
    ).not.toContain("-> CAVEAT");

    // 3d. Fabricated dollar amount blocks consensus VERIFIED promotion (P1-D)
    const fakeDollarClaim = {
      ...taoClaim,
      quote: "Upbit designates TAO and gives $2,000,000 rewards on 2026-12-30.",
    };
    const fakeDollarBlocked = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      claimText: fakeDollarClaim.quote,
      claimOverride: fakeDollarClaim,
      directFeedsFn: okFeed,
      sourceFetchFn: async () => upbitTaoSrc,
      finneyAnchorFn: finneyMock,
      sn64AdjudicateFn: makeSn64Adj("VERIFIED", "비트텐서(TAO) 거래 유의 종목 지정 안내"),
      sn28AuditFn: makeSn28Blind("VERIFIED", "업비트는 비트텐서(TAO)를 거래 유의 종목으로 지정합니다."),
    });
    expect(fakeDollarBlocked.receipt.verdict).toBe("UNVERIFIED");

    // 4. Hard safety block (negated quote) refuses consensus VERIFIED promotion
    const negatedClaim = {
      ...taoClaim,
      quote: "Upbit will not delist TAO on 2026-12-30.",
    };
    const negatedBlocked = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      claimText: negatedClaim.quote,
      claimOverride: negatedClaim,
      directFeedsFn: okFeed,
      sourceFetchFn: async () => upbitTaoSrc,
      finneyAnchorFn: finneyMock,
      sn64AdjudicateFn: makeSn64Adj("VERIFIED", "비트텐서(TAO) 거래 유의 종목 지정 안내"),
      sn28AuditFn: makeSn28Blind("VERIFIED", "업비트는 비트텐서(TAO)를 거래 유의 종목으로 지정합니다."),
    });
    expect(negatedBlocked.receipt.verdict).toBe("UNVERIFIED");

    // 5. Unanimous REFUTED with valid verbatim quote escalates to REFUTED
    const refuted = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      claimText: "Upbit will delist TAO spot pairs permanently.",
      claimOverride: {
        ...taoClaim,
        action: "DELISTING" as const,
        quote: "Upbit will delist TAO spot pairs permanently.",
      },
      directFeedsFn: okFeed,
      sourceFetchFn: async () => upbitTaoSrc,
      finneyAnchorFn: finneyMock,
      sn64AdjudicateFn: makeSn64Adj("REFUTED", "비트텐서(TAO) 거래 유의 종목 지정 안내"),
      sn28AuditFn: makeSn28Blind("REFUTED", "업비트는 비트텐서(TAO)를 거래 유의 종목으로 지정합니다."),
    });
    expect(refuted.receipt.verdict).toBe("REFUTED");
    expect(refuted.receipt.verdictReason).toContain("Dual-Subnet Consensus: SN64 + SN28");
  });

  it("blocks Dual-Subnet REFUTED override on wrong source document (May TKT-01240 P1-A) and populates amount MATCH", async () => {
    const loansUrl = "https://www.binance.com/en/support/announcement/detail/8018a51c99cf408085463de26184550b";
    const loansSrc = {
      officialUrl: loansUrl,
      domain: "www.binance.com",
      title: "Binance Will Remove REQ and TUSD as Collateral Assets on Binance Loans (2027-01-06)",
      publishedUtc: "2026-12-30T08:00:00.000Z",
      bodyText:
        "Binance Loans (Flexible Rate) and VIP Loan will remove REQ and TUSD as collateral assets on 2027-01-06 08:00 (UTC). Spot trading pairs for REQ and TUSD are not affected by this notice. Users are advised to check their collateral ratios before 2027-01-06.",
      fetchedVia: "BINANCE_CMS_API" as const,
      httpStatus: 200,
      byteLength: 240,
    };
    const alphaUrl = "https://www.binance.com/en/support/announcement/detail/2b19e6b993cd4370be0ada8fdb8c43fe";
    const alphaSrc = {
      officialUrl: alphaUrl,
      domain: "www.binance.com",
      title: "Binance Alpha Trading Competition: Trade Capricorn (APR) and Share $200K Worth of Rewards (2026-12-24)",
      publishedUtc: "2026-12-24T10:00:00.000Z",
      bodyText:
        "Trade Capricorn (APR) on Binance Alpha during the Promotion Period to share $200K worth of rewards.",
      fetchedVia: "BINANCE_CMS_API" as const,
      httpStatus: 200,
      byteLength: 120,
    };
    const makeSn64 = (verdict: "VERIFIED" | "REFUTED", quote: string) => async () => ({
      verdict,
      summary: `Mock SN64 ${verdict}`,
      evidenceQuote: quote,
      status: "LIVE_SUBNET" as const,
      model: "Qwen/Qwen3-30B-A3B",
      latencyMs: 10,
      costUsd: 0.0001,
    });
    const makeSn28 = (verdict: "VERIFIED" | "REFUTED", quote: string) => async () => ({
      crossAudit: {
        netUid: 28 as const,
        provider: "SN28_SAYGM" as const,
        status: "LIVE_SUBNET" as const,
        model: "deepseek-v4.1-flash",
        agreement: "AGREE" as const,
        blindVerdict: verdict,
        evidenceQuote: quote,
        summary: `Mock SN28 ${verdict}`,
        latencyMs: 10,
        actualCostUsd: 0.0001,
      },
      trace: {
        netUid: 28,
        name: "SayGM",
        endpoint: "https://api.saygm.io/v1/chat/completions",
        status: "LIVE_SUBNET" as const,
        httpStatus: 200,
        latencyMs: 10,
        actualCostUsd: 0.0001,
        payloadSha256: null,
        role: `Blind cross-model audit -> ${verdict}`,
      },
    });
    const okFeed = (url: string) => async () => ({
      urls: [url],
      trace: {
        netUid: null,
        name: "Direct Official Feed",
        endpoint: "local://direct-official-feeds",
        status: "LOCAL_RULE" as const,
        httpStatus: 200,
        latencyMs: 2,
        actualCostUsd: 0,
        payloadSha256: null,
        role: "Mock feed",
      },
    });
    const finneyMock = async () => null;

    // 1. May's exact P1-A repro: Spot REQ & TUSD 2027-01-10 vs Loans 2027-01-06 -> MUST stay UNVERIFIED
    const mayRepro = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      officialUrlHint: loansUrl,
      claimText: "Binance Will Delist Spot Trading Pairs: REQ and TUSD on 2027-01-10",
      claimOverride: {
        exchange: "BINANCE",
        asset: "REQ",
        pair: null,
        pairs: [],
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2027-01-10",
        quote: "Binance Will Delist Spot Trading Pairs: REQ and TUSD on 2027-01-10",
      },
      directFeedsFn: okFeed(loansUrl),
      sourceFetchFn: async () => loansSrc,
      finneyAnchorFn: finneyMock,
      sn64AdjudicateFn: makeSn64("REFUTED", "remove REQ and TUSD as collateral assets on 2027-01-06"),
      sn28AuditFn: makeSn28("REFUTED", "remove REQ and TUSD as collateral assets on 2027-01-06"),
    });
    expect(mayRepro.receipt.verdict).toBe("UNVERIFIED");
    expect(mayRepro.receipt.verdictReason).toMatch(/wrong source document/i);

    // 2. Same-date (+-3d) Spot vs Loans 2027-01-06 -> REFUTED
    const sameDate = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      officialUrlHint: loansUrl,
      claimText: "Binance Will Delist Spot Trading Pairs: REQ and TUSD on 2027-01-06",
      claimOverride: {
        exchange: "BINANCE",
        asset: "REQ",
        pair: null,
        pairs: [],
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2027-01-06",
        quote: "Binance Will Delist Spot Trading Pairs: REQ and TUSD on 2027-01-06",
      },
      directFeedsFn: okFeed(loansUrl),
      sourceFetchFn: async () => loansSrc,
      finneyAnchorFn: finneyMock,
      sn64AdjudicateFn: makeSn64("REFUTED", "remove REQ and TUSD as collateral assets on 2027-01-06"),
      sn28AuditFn: makeSn28("REFUTED", "remove REQ and TUSD as collateral assets on 2027-01-06"),
    });
    expect(sameDate.receipt.verdict).toBe("REFUTED");

    // 3. Undated claim + dated 2027-01-06 Loans notice -> UNVERIFIED
    const undatedClaim = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      officialUrlHint: loansUrl,
      claimText: "Binance Will Delist Spot Trading Pairs: REQ and TUSD",
      claimOverride: {
        exchange: "BINANCE",
        asset: "REQ",
        pair: null,
        pairs: [],
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: null,
        quote: "Binance Will Delist Spot Trading Pairs: REQ and TUSD",
      },
      directFeedsFn: okFeed(loansUrl),
      sourceFetchFn: async () => loansSrc,
      finneyAnchorFn: finneyMock,
      sn64AdjudicateFn: makeSn64("REFUTED", "remove REQ and TUSD as collateral assets on 2027-01-06"),
      sn28AuditFn: makeSn28("REFUTED", "remove REQ and TUSD as collateral assets on 2027-01-06"),
    });
    expect(undatedClaim.receipt.verdict).toBe("UNVERIFIED");

    // 4. Both undated + same action -> REFUTED
    const undatedLoansSrc = {
      ...loansSrc,
      title: "Binance Will Delist REQ and TUSD as Collateral Assets on Binance Loans",
      bodyText: "Binance Loans will delist REQ and TUSD as collateral assets soon.",
    };
    const bothUndated = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      officialUrlHint: loansUrl,
      claimText: "Binance Will Delist Spot Trading Pairs: REQ and TUSD",
      claimOverride: {
        exchange: "BINANCE",
        asset: "REQ",
        pair: null,
        pairs: [],
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: null,
        quote: "Binance Will Delist Spot Trading Pairs: REQ and TUSD",
      },
      directFeedsFn: okFeed(loansUrl),
      sourceFetchFn: async () => undatedLoansSrc,
      finneyAnchorFn: finneyMock,
      sn64AdjudicateFn: makeSn64("REFUTED", "delist REQ and TUSD as collateral assets"),
      sn28AuditFn: makeSn28("REFUTED", "delist REQ and TUSD as collateral assets"),
    });
    expect(bothUndated.receipt.verdict).toBe("REFUTED");

    // 5. $2,000,000 vs $200K still REFUTED with amount MISMATCH
    const inflatedAmt = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      officialUrlHint: alphaUrl,
      claimText: "Binance Alpha Trading Competition: Trade Capricorn (APR) and Share $2,000,000 Worth of Rewards",
      claimOverride: {
        exchange: "BINANCE",
        asset: "APR",
        pair: null,
        pairs: [],
        scope: "UNKNOWN",
        action: "UNKNOWN",
        effectiveDate: "2026-12-24",
        quote: "Binance Alpha Trading Competition: Trade Capricorn (APR) and Share $2,000,000 Worth of Rewards",
      },
      directFeedsFn: okFeed(alphaUrl),
      sourceFetchFn: async () => alphaSrc,
      finneyAnchorFn: finneyMock,
      sn64AdjudicateFn: makeSn64("REFUTED", "share $200K worth of rewards"),
      sn28AuditFn: makeSn28("REFUTED", "share $200K worth of rewards"),
    });
    expect(inflatedAmt.receipt.verdict).toBe("REFUTED");
    expect(
      inflatedAmt.receipt.fieldDiffs.some((d) => d.field === "amount" && d.status === "MISMATCH")
    ).toBe(true);

    // 6. Real $200K claim VERIFIED with amount: $200K MATCH in fieldDiffs
    const realAmt = await runVerificationPipeline({
      mode: "LIVE",
      byokOnly: true,
      disabledSubnets: [13, 19, 22],
      keepDirectFeedsWhenSn22Disabled: true,
      officialUrlHint: alphaUrl,
      claimText: "Binance Alpha Trading Competition: Trade Capricorn (APR) and Share $200K Worth of Rewards (2026-12-24)",
      claimOverride: {
        exchange: "BINANCE",
        asset: "APR",
        pair: null,
        pairs: [],
        scope: "UNKNOWN",
        action: "UNKNOWN",
        effectiveDate: "2026-12-24",
        quote: "Binance Alpha Trading Competition: Trade Capricorn (APR) and Share $200K Worth of Rewards (2026-12-24)",
      },
      directFeedsFn: okFeed(alphaUrl),
      sourceFetchFn: async () => alphaSrc,
      finneyAnchorFn: finneyMock,
      sn64AdjudicateFn: makeSn64("VERIFIED", "share $200K worth of rewards"),
      sn28AuditFn: makeSn28("VERIFIED", "share $200K worth of rewards"),
    });
    expect(realAmt.receipt.verdict).toBe("VERIFIED");
    expect(
      realAmt.receipt.fieldDiffs.some(
        (d) => d.field === "amount" && d.claimedValue === "$200K" && d.status === "MATCH"
      )
    ).toBe(true);
  });
});
