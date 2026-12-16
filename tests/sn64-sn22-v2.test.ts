import { describe, expect, it } from "vitest";
import { ClaimFieldsSchema } from "../src/lib/schemas";
import {
  buildDateFreeFallbackQuery,
  buildDesearchQuery,
  searchOfficialSourcesWithSn22,
} from "../src/lib/subnets/sn22-desearch";
import { extractClaimWithSn64 } from "../src/lib/subnets/sn64-chutes";

describe("Engine v2: SN64 JSON repair & SN22 action-neutral search", () => {
  it("falls back when response_format is rejected (HTTP 400) and repairs prose into strict JSON with summed cost", async () => {
    const requests: Array<Record<string, unknown>> = [];

    const mockFetch: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      requests.push(body);

      if (requests.length === 1) {
        expect(body.response_format).toEqual({ type: "json_object" });
        return new Response("response_format json_object unsupported for multimodal model", {
          status: 400,
        });
      }

      if (requests.length === 2) {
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

      expect(body.response_format).toEqual({ type: "json_object" });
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

    expect(requests).toHaveLength(3);
    expect(res.claim.exchange).toBe("BINANCE");
    expect(res.claim.asset).toBe("OKZ");
    expect(res.claim.effectiveDate).toBe("2026-12-15");
    expect(res.trace.role).toContain("json-repaired");
    expect(res.trace.status).toBe("LIVE_SUBNET");
    expect(res.trace.actualCostUsd).toBeGreaterThan(0);
    // Sum of both 200 completions: (1000+500)*0.029/1e6 + (100+100)*0.175/1e6 = 0.000044 + 0.000032 -> ~0.000079
    expect(res.trace.actualCostUsd).toBeCloseTo(0.000079, 5);
  });

  it("builds action-neutral SN22 queries without injecting delist or listing verbs", () => {
    const flippedDelistClaim = ClaimFieldsSchema.parse({
      exchange: "BYBIT",
      asset: "FET",
      pair: "FET/USDT",
      scope: "SPECIFIC_PAIR",
      action: "DELISTING",
      effectiveDate: "2026-12-15",
      quote: "Bybit will delist FET/USDT spot trading pair on 2026-12-15.",
    });

    const query = buildDesearchQuery(flippedDelistClaim);
    expect(query.toLowerCase()).not.toContain("delist");
    expect(query.toLowerCase()).not.toContain("will list");
    expect(query).toContain("BYBIT");
    expect(query).toContain("FET");
    expect(query).toContain("2026-12-15");
    expect(query).toContain("site:announcements.bybit.com");

    const dateFree = buildDateFreeFallbackQuery(flippedDelistClaim);
    expect(dateFree).not.toContain("2026-12-15");
    expect(dateFree).not.toContain("site:");
    expect(dateFree).toContain("FET");
    expect(dateFree).toContain("announcement");
  });

  it("executes 1 broad fallback when primary query returns 0 hits or lacks target asset", async () => {
    const calledQueries: string[] = [];

    const mockFetch: typeof fetch = async (input) => {
      const url = new URL(String(input));
      const q = url.searchParams.get("query") ?? "";
      calledQueries.push(q);

      if (calledQueries.length === 1) {
        expect(q).toContain("2026-12-20");
        // Return an unrelated allowlisted article missing target asset ABC
        return new Response(
          JSON.stringify({
            data: [
              {
                title: "OKX Token Management Rules",
                link: "https://www.okx.com/help/token-management-rules",
                snippet: "General rules without the requested token.",
              },
            ],
          }),
          { status: 200 }
        );
      }

      expect(q).not.toContain("2026-12-20");
      expect(q).not.toContain("site:");
      return new Response(
        JSON.stringify({
          data: [
            {
              title: "OKX to list ABC/USDT",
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
      effectiveDate: "2026-12-20",
      quote: "OKX to list ABC/USDT spot trading on 2026-12-20.",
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
