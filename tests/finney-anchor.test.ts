import { describe, expect, it } from "vitest";
import { fetchFinneyBlockAnchor } from "../src/lib/finney-anchor";

describe("Bittensor Finney mainnet block anchor", () => {
  it("parses chain_getHeader hex block height and chain_getBlockHash", async () => {
    const mockFetch: typeof fetch = async (_url, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { method?: string; params?: unknown[] };
      if (payload.method === "chain_getHeader") {
        return new Response(
          JSON.stringify({ jsonrpc: "2.0", id: 1, result: { number: "0x945b0b" } }),
          { status: 200 }
        );
      }
      if (payload.method === "chain_getBlockHash") {
        expect(payload.params).toEqual([9722635]);
        return new Response(
          JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: "0x" + "ab".repeat(32),
          }),
          { status: 200 }
        );
      }
      return new Response("bad method", { status: 400 });
    };

    const anchor = await fetchFinneyBlockAnchor({ fetchImpl: mockFetch });
    expect(anchor).not.toBeNull();
    expect(anchor?.network).toBe("finney-mainnet");
    expect(anchor?.blockNumber).toBe(9722635);
    expect(anchor?.blockHash).toBe("0x" + "ab".repeat(32));
  });

  it("fails open to null on HTTP error or network timeout", async () => {
    const failingFetch: typeof fetch = async () =>
      new Response("upstream unavailable", { status: 503 });
    expect(await fetchFinneyBlockAnchor({ fetchImpl: failingFetch })).toBeNull();

    const throwingFetch: typeof fetch = async () => {
      throw new Error("ETIMEDOUT");
    };
    expect(await fetchFinneyBlockAnchor({ fetchImpl: throwingFetch })).toBeNull();
  });
});
