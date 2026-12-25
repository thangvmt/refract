import { describe, expect, it } from "vitest";
import {
  SN28_SAYGM_ENDPOINT,
  auditClaimWithSn28,
} from "../src/lib/subnets/sn28-saygm";

const sampleInput = {
  claim: {
    exchange: "BINANCE",
    asset: "CHR",
    pair: "CHR/BTC",
    scope: "ALL_SPOT" as const,
    action: "DELISTING" as const,
    effectiveDate: "2025-12-12",
    quote: "Binance will delist all CHR spot trading pairs on 2025-12-12.",
  },
  verdict: "REFUTED" as const,
  verdictReason: "Official notice removes only CHR/BTC spot pair, not all spot pairs.",
  sourceProof: {
    officialUrl: "https://www.binance.com/en/support/announcement/detail/example",
    domain: "www.binance.com",
    publishedUtc: "2025-12-05T03:00:00.000Z",
    title: "Notice of Removal of Spot Trading Pairs",
    decisiveClause: "Binance will remove and cease trading on CHR/BTC.",
    fetchedVia: "BINANCE_CMS_API" as const,
  },
  officialTextExcerpt: "Binance will remove and cease trading on CHR/BTC on 2025-12-12 03:00 UTC.",
};

describe("SN28 SayGM Intel TDX TEE cross-auditor", () => {
  it("sends X-GM-Routing cheapest and parses AGREE/CAVEAT/CONFLICT into LIVE_SUBNET trace", async () => {
    let seenUrl = "";
    let seenRouting = "";
    let seenAuth = "";

    const mockFetch: typeof fetch = async (url, init) => {
      seenUrl = String(url);
      const h = init?.headers as Record<string, string>;
      seenRouting = h["X-GM-Routing"] ?? "";
      seenAuth = h.Authorization ?? "";
      return new Response(
        JSON.stringify({
          model: "deepseek-v4.1-flash",
          choices: [
            {
              message: {
                content: JSON.stringify({
                  agreement: "AGREE",
                  summary: "Official clause removes only CHR/BTC — matching REFUTED verdict.",
                }),
              },
            },
          ],
          usage: { prompt_tokens: 180, completion_tokens: 40 },
        }),
        { status: 200 }
      );
    };

    const res = await auditClaimWithSn28({
      ...sampleInput,
      apiKey: "gm_test_key",
      fetchImpl: mockFetch,
    });

    expect(seenUrl).toBe(SN28_SAYGM_ENDPOINT);
    expect(seenRouting).toBe("cheapest");
    expect(seenAuth).toBe("Bearer gm_test_key");
    expect(res.crossAudit?.netUid).toBe(28);
    expect(res.crossAudit?.provider).toBe("SN28_SAYGM");
    expect(res.crossAudit?.agreement).toBe("AGREE");
    expect(res.crossAudit?.summary.includes("\u2014")).toBe(false);
    expect(res.trace.status).toBe("LIVE_SUBNET");
    expect(res.trace.httpStatus).toBe(200);
    expect(res.trace.payloadSha256).toMatch(/^[a-f0-9]{64}$/);
  });

  it("returns UNAVAILABLE with zero fetch calls when API key is missing", async () => {
    let called = false;
    const res = await auditClaimWithSn28({
      ...sampleInput,
      apiKey: "",
      fetchImpl: async () => {
        called = true;
        return new Response("should not happen", { status: 500 });
      },
    });
    expect(called).toBe(false);
    expect(res.crossAudit).toBeNull();
    expect(res.trace.netUid).toBe(28);
    expect(res.trace.status).toBe("UNAVAILABLE");
  });

  it("fails open cleanly on HTTP 402, timeout, and malformed JSON", async () => {
    const r402 = await auditClaimWithSn28({
      ...sampleInput,
      apiKey: "gm_key",
      fetchImpl: async () => new Response("Payment Required", { status: 402 }),
    });
    expect(r402.crossAudit).toBeNull();
    expect(r402.trace.status).toBe("UNAVAILABLE");
    expect(r402.trace.httpStatus).toBe(402);

    const rBad = await auditClaimWithSn28({
      ...sampleInput,
      apiKey: "gm_key",
      fetchImpl: async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: "not json at all" } }] }),
          { status: 200 }
        ),
    });
    expect(rBad.crossAudit).toBeNull();
    expect(rBad.trace.status).toBe("UNAVAILABLE");

    const rTimeout = await auditClaimWithSn28({
      ...sampleInput,
      apiKey: "gm_key",
      fetchImpl: async () => {
        throw new Error("AbortError");
      },
    });
    expect(rTimeout.crossAudit).toBeNull();
    expect(rTimeout.trace.status).toBe("UNAVAILABLE");
  });
});
