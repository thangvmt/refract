import { describe, expect, it } from "vitest";
import {
  FINNEY_RPC_URL,
  SN19_BLOCKMACHINE_RPC_URL,
  fetchFinneyBlockAnchor,
} from "../src/lib/finney-anchor";

function okRpcResponse(method: string, params: unknown[]) {
  if (method === "chain_getHeader") {
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: 1, result: { number: "0x945b0b" } }),
      { status: 200 }
    );
  }
  if (method === "chain_getBlockHash") {
    expect(params).toEqual([9722635]);
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: 1, result: "0x" + "ab".repeat(32) }),
      { status: 200 }
    );
  }
  return new Response("bad method", { status: 400 });
}

describe("Bittensor SN19 Blockmachine & Finney block anchor", () => {
  it("routes primarily through SN19 Blockmachine decentralized RPC", async () => {
    const seenUrls: string[] = [];
    const mockFetch: typeof fetch = async (url, init) => {
      seenUrls.push(String(url));
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        method: string;
        params: unknown[];
      };
      return okRpcResponse(payload.method, payload.params);
    };

    const anchor = await fetchFinneyBlockAnchor({ fetchImpl: mockFetch });
    expect(anchor).not.toBeNull();
    expect(anchor?.network).toBe("finney-mainnet");
    expect(anchor?.rpcProvider).toBe("SN19_BLOCKMACHINE");
    expect(anchor?.blockNumber).toBe(9722635);
    expect(anchor?.blockHash).toBe("0x" + "ab".repeat(32));
    expect(anchor?.latencyMs).toBeGreaterThanOrEqual(0);
    expect(seenUrls.every((u) => u === SN19_BLOCKMACHINE_RPC_URL)).toBe(true);
  });

  it("falls back to Opentensor Finney RPC when SN19 returns 503", async () => {
    const seenUrls: string[] = [];
    const mockFetch: typeof fetch = async (url, init) => {
      seenUrls.push(String(url));
      if (String(url) === SN19_BLOCKMACHINE_RPC_URL) {
        return new Response("upstream unavailable", { status: 503 });
      }
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        method: string;
        params: unknown[];
      };
      return okRpcResponse(payload.method, payload.params);
    };

    const anchor = await fetchFinneyBlockAnchor({ fetchImpl: mockFetch });
    expect(anchor).not.toBeNull();
    expect(anchor?.rpcProvider).toBe("OPENTENSOR_FINNEY");
    expect(seenUrls[0]).toBe(SN19_BLOCKMACHINE_RPC_URL);
    expect(seenUrls).toContain(FINNEY_RPC_URL);
  });

  it("skips SN19 when disableSn19 is true", async () => {
    const seenUrls: string[] = [];
    const mockFetch: typeof fetch = async (url, init) => {
      seenUrls.push(String(url));
      const payload = JSON.parse(String(init?.body ?? "{}")) as {
        method: string;
        params: unknown[];
      };
      return okRpcResponse(payload.method, payload.params);
    };

    const anchor = await fetchFinneyBlockAnchor({
      fetchImpl: mockFetch,
      disableSn19: true,
    });
    expect(anchor?.rpcProvider).toBe("OPENTENSOR_FINNEY");
    expect(seenUrls.every((u) => u === FINNEY_RPC_URL)).toBe(true);
  });

  it("fails open to null when both SN19 and Finney RPC fail", async () => {
    const failingFetch: typeof fetch = async () =>
      new Response("upstream unavailable", { status: 503 });
    expect(await fetchFinneyBlockAnchor({ fetchImpl: failingFetch })).toBeNull();

    const throwingFetch: typeof fetch = async () => {
      throw new Error("ETIMEDOUT");
    };
    expect(await fetchFinneyBlockAnchor({ fetchImpl: throwingFetch })).toBeNull();
  });
});
