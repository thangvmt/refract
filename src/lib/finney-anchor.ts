export const FINNEY_RPC_URL = "https://entrypoint-finney.opentensor.ai:443";

export interface FinneyAnchor {
  network: "finney-mainnet";
  blockNumber: number;
  blockHash: string;
  anchoredAtUtc: string;
}

async function callFinneyRpc<T>(
  method: string,
  params: unknown[],
  timeoutMs: number,
  fetchFn: typeof fetch
): Promise<T | null> {
  const res = await fetchFn(FINNEY_RPC_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { result?: T; error?: unknown };
  if (json?.error || json?.result === undefined || json?.result === null) {
    return null;
  }
  return json.result;
}

/**
 * Fetches the current Bittensor Finney mainnet block height & block hash to stamp
 * live Proof Receipts with verifiable decentralized consensus timing ($0, fail-open).
 */
export async function fetchFinneyBlockAnchor(options?: {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<FinneyAnchor | null> {
  const timeoutMs = options?.timeoutMs ?? 2500;
  const fetchFn = options?.fetchImpl ?? fetch;

  try {
    const header = await callFinneyRpc<{ number?: string }>(
      "chain_getHeader",
      [],
      timeoutMs,
      fetchFn
    );
    const hexNum = header?.number;
    if (typeof hexNum !== "string" || !/^0x[a-f0-9]+$/i.test(hexNum)) {
      return null;
    }
    const blockNumber = Number.parseInt(hexNum, 16);
    if (!Number.isSafeInteger(blockNumber) || blockNumber <= 0) {
      return null;
    }

    const blockHash = await callFinneyRpc<string>(
      "chain_getBlockHash",
      [blockNumber],
      timeoutMs,
      fetchFn
    );
    if (typeof blockHash !== "string" || !/^0x[a-f0-9]{64}$/i.test(blockHash)) {
      return null;
    }

    return {
      network: "finney-mainnet",
      blockNumber,
      blockHash: blockHash.toLowerCase(),
      anchoredAtUtc: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
