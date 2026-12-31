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

describe("SN28 SayGM blind cross-model auditor", () => {
  it("omits Refract verdict from prompt and computes AGREE/CAVEAT/CONFLICT locally", async () => {
    let seenUrl = "";
    let seenRouting = "";
    let seenUserBody = "";

    const makeFetch =
      (independentVerdict: string): typeof fetch =>
      async (url, init) => {
        seenUrl = String(url);
        const h = init?.headers as Record<string, string>;
        seenRouting = h["X-GM-Routing"] ?? "";
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          messages: Array<{ role: string; content: string }>;
        };
        seenUserBody = body.messages[1]?.content ?? "";
        return new Response(
          JSON.stringify({
            model: "deepseek-v4.1-flash",
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    independentVerdict,
                    summary: "Excerpt removes only CHR/BTC — not all spot pairs.",
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 180, completion_tokens: 40 },
          }),
          { status: 200 }
        );
      };

    const agreeRes = await auditClaimWithSn28({
      ...sampleInput,
      apiKey: "gm_test_key",
      fetchImpl: makeFetch("REFUTED"),
    });
    expect(seenUrl).toBe(SN28_SAYGM_ENDPOINT);
    expect(seenRouting).toBe("cheapest");
    expect(seenUserBody).not.toContain("deterministicVerdict");
    expect(seenUserBody).not.toContain("verdictReason");
    expect(agreeRes.crossAudit?.agreement).toBe("AGREE");
    expect(agreeRes.crossAudit?.summary.includes("\u2014")).toBe(false);
    expect(agreeRes.trace.name).toBe("SayGM Blind Cross-Auditor");
    expect(agreeRes.trace.status).toBe("LIVE_SUBNET");

    const caveatRes = await auditClaimWithSn28({
      ...sampleInput,
      apiKey: "gm_test_key",
      fetchImpl: makeFetch("UNVERIFIED"),
    });
    expect(caveatRes.crossAudit?.agreement).toBe("CAVEAT");

    const conflictRes = await auditClaimWithSn28({
      ...sampleInput,
      apiKey: "gm_test_key",
      fetchImpl: makeFetch("VERIFIED"),
    });
    expect(conflictRes.crossAudit?.agreement).toBe("CONFLICT");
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

  it("uses max_tokens >= 1200, exposes blindVerdict/evidenceQuote, and retries length-empty once", async () => {
    let calls = 0;
    let seenMaxTokens = 0;
    const res = await auditClaimWithSn28({
      ...sampleInput,
      apiKey: "gm_key",
      fetchImpl: async (_url, init) => {
        calls += 1;
        const body = JSON.parse(String(init?.body ?? "{}")) as { max_tokens?: number };
        seenMaxTokens = body.max_tokens ?? 0;
        if (calls === 1) {
          return new Response(
            JSON.stringify({
              model: "deepseek-v4.1-flash",
              choices: [{ finish_reason: "length", message: { content: "" } }],
            }),
            { status: 200 }
          );
        }
        return new Response(
          JSON.stringify({
            model: "deepseek-v4.1-flash",
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content: JSON.stringify({
                    independentVerdict: "REFUTED",
                    evidenceQuote: "Binance will remove and cease trading on CHR/BTC.",
                    summary: "Only CHR/BTC is removed, not all spot pairs.",
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 120, completion_tokens: 190 },
          }),
          { status: 200 }
        );
      },
    });
    expect(calls).toBe(2);
    expect(seenMaxTokens).toBeGreaterThanOrEqual(1200);
    expect(res.crossAudit?.blindVerdict).toBe("REFUTED");
    expect(res.crossAudit?.evidenceQuote).toBe(
      "Binance will remove and cease trading on CHR/BTC."
    );
    expect(res.crossAudit?.agreement).toBe("AGREE");
    expect(res.trace.role).toContain("retried");
  });
});
