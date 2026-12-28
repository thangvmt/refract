import { describe, expect, it } from "vitest";
import { ClaimFieldsSchema } from "../src/lib/schemas";
import {
  buildDateFreeFallbackQuery,
  buildDesearchQuery,
  searchOfficialSourcesWithSn22,
} from "../src/lib/subnets/sn22-desearch";
import { extractClaimWithSn64, parseChutesClaimJson } from "../src/lib/subnets/sn64-chutes";

describe("Engine v2: SN64 JSON repair & SN22 action-neutral search", () => {
  it("runs fast primary OCR without response_format and repairs prose into strict JSON with summed cost", async () => {
    const requests: Array<Record<string, unknown>> = [];

    const mockFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      requests.push(body);

      if (requests.length === 1) {
        expect(body.response_format).toBeUndefined();
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content:
                    "Output commentary: Binance plans to list OKZOO (OKZ) on spot market effective 2026-12-15.",
                },
                finish_reason: "stop",
              },
            ],
            usage: { prompt_tokens: 1000, completion_tokens: 100 },
          }),
          { status: 200 }
        );
      }

      expect(body.response_format).toBeUndefined();
      return new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  exchange: "BINANCE",
                  asset: "OKZ",
                  pair: "OKZ/USDT",
                  pairs: ["OKZ/USDT"],
                  scope: "SPECIFIC_PAIR",
                  action: "LISTING",
                  effectiveDate: "2026-12-15",
                  quote: "Binance will list OKZOO (OKZ) on 2026-12-15.",
                }),
              },
              finish_reason: "stop",
            },
          ],
          usage: { prompt_tokens: 500, completion_tokens: 100 },
        }),
        { status: 200 }
      );
    };

    const res = await extractClaimWithSn64({
      apiKey: "test-chutes-key",
      imageDataUrl: "data:image/png;base64,iVBORw0KGgo=",
      fetchImpl: mockFetch,
    });

    expect(requests).toHaveLength(2);
    expect(res.claim.exchange).toBe("BINANCE");
    expect(res.claim.asset).toBe("OKZ");
    expect(res.claim.effectiveDate).toBe("2026-12-15");
    expect(res.trace.role).toContain("json-repaired");
    expect(res.trace.status).toBe("LIVE_SUBNET");
    expect(res.trace.actualCostUsd).toBeCloseTo(0.000079, 5);
  });

  it("builds action-neutral SN22 queries with perpetual instrument disambiguation", () => {
    const flippedPerpClaim = ClaimFieldsSchema.parse({
      exchange: "BYBIT",
      asset: "FET",
      pair: null,
      scope: "ALL_FUTURES",
      action: "DELISTING",
      effectiveDate: "2026-12-15",
      quote: "Bybit will delist FETUSDT Perpetual Contract on 2026-12-15.",
    });

    const query = buildDesearchQuery(flippedPerpClaim);
    expect(query.toLowerCase()).not.toContain("delist");
    expect(query.toLowerCase()).not.toContain("will list");
    expect(query).toContain("BYBIT");
    expect(query).toContain("FET");
    expect(query).toContain("perpetual");
    expect(query).toContain("2026-12-15");
    expect(query).toContain("site:announcements.bybit.com");

    const dateFree = buildDateFreeFallbackQuery(flippedPerpClaim);
    expect(dateFree).not.toContain("2026-12-15");
    expect(dateFree).not.toContain("site:");
    expect(dateFree).toContain("FET");
    expect(dateFree).toContain("perpetual");
    expect(dateFree).toContain("announcement");
  });

  it("infers LISTING and SPECIFIC_PAIR when SN64 returns UNKNOWN on explicit exchange headlines, while keeping competitions UNKNOWN (v3.11)", () => {
    const inferred = parseChutesClaimJson(
      JSON.stringify({
        exchange: "OKX",
        asset: "VT,CAT",
        pair: "VT/USDT,CAT/USDT",
        pairs: ["VT/USDT", "CAT/USDT"],
        scope: "UNKNOWN",
        action: "UNKNOWN",
        effectiveDate: "2026-12-21",
        quote: "OKX to list TradFi perpetual futures for VT and CAT",
      }),
      ""
    );
    expect(inferred.action).toBe("LISTING");
    expect(inferred.scope).toBe("SPECIFIC_PAIR");

    const comp = parseChutesClaimJson(
      JSON.stringify({
        exchange: "BINANCE",
        asset: "APR",
        pair: null,
        pairs: [],
        scope: "UNKNOWN",
        action: "UNKNOWN",
        effectiveDate: "2026-12-24",
        quote: "Binance Alpha Trading Competition: Trade Capricorn (APR) and Share $200K Worth of Rewards",
      }),
      ""
    );
    expect(comp.action).toBe("UNKNOWN");
    expect(comp.scope).toBe("UNKNOWN");
  });

  it("triggers broad fallback when Tier 1 returns only promo/staking hits and ranks genuine listing first", async () => {
    const calledQueries: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const q = url.searchParams.get("query") ?? "";
      calledQueries.push(q);

      if (calledQueries.length === 1) {
        return new Response(
          JSON.stringify({
            data: [
              {
                title: "Zero-Fee Spot Trading Promotion on ABC/USDT",
                link: "https://www.okx.com/help/zero-fees-promotion-abc-usdt",
                snippet: "Enjoy zero fees on ABC/USDT for 30 days.",
              },
            ],
          }),
          { status: 200 }
        );
      }

      return new Response(
        JSON.stringify({
          data: [
            {
              title: "OKX to list ABC/USDT for spot trading",
              link: "https://www.okx.com/help/okx-to-list-abc-usdt",
              snippet: "Spot trading starts 2026-12-15",
            },
          ],
        }),
        { status: 200 }
      );
    };

    const claim = ClaimFieldsSchema.parse({
      exchange: "OKX",
      asset: "ABC",
      pair: "ABC/USDT",
      scope: "SPECIFIC_PAIR",
      action: "LISTING",
      effectiveDate: "2026-12-15",
      quote: "OKX to list ABC/USDT spot trading on 2026-12-15.",
    });

    const res = await searchOfficialSourcesWithSn22({
      claim,
      apiKey: "test-desearch-key",
      fetchImpl: mockFetch,
    });

    expect(calledQueries).toHaveLength(2);
    expect(res.hits).toHaveLength(2);
    expect(res.hits[0].link).toContain("okx-to-list-abc-usdt");
    expect(res.trace.status).toBe("LIVE_SUBNET");
    expect(res.trace.actualCostUsd).toBeCloseTo(0.01, 6);
    expect(res.trace.role).toContain("broad asset fallback");
  });
});
