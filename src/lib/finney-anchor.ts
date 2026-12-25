export const SN19_BLOCKMACHINE_RPC_URL = "https://rpc.blockmachine.io/";
export const FINNEY_RPC_URL = "https://entrypoint-finney.opentensor.ai:443";

export type FinneyRpcProvider = "SN19_BLOCKMACHINE" | "OPENTENSOR_FINNEY";

export interface FinneyAnchor {
  network: "finney-mainnet";
  blockNumber: number;
  blockHash: string;
  anchoredAtUtc: string;
  rpcProvider?: FinneyRpcProvider;
  latencyMs?: number;
}

async function callFinneyRpc<T>(
  rpcUrl: string,
  method: string,
  params: unknown[],
  timeoutMs: number,
  fetchFn: typeof fetch
): Promise<T | null> {
  const res = await fetchFn(rpcUrl, {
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

async function queryAnchorEndpoint(
  rpcUrl: string,
  rpcProvider: FinneyRpcProvider,
  timeoutMs: number,
  fetchFn: typeof fetch
): Promise<FinneyAnchor | null> {
  const startedAt = Date.now();
  try {
    const header = await callFinneyRpc<{ number?: string }>(
      rpcUrl,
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
      rpcUrl,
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
      rpcProvider,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  } catch {
    return null;
  }
}

/**
 * Fetches the current Bittensor Finney mainnet block height & block hash to stamp
 * live Proof Receipts with verifiable decentralized consensus timing ($0, fail-open).
 * Routes primarily through Bittensor SN19 Blockmachine decentralized RPC and falls
 * back to the Opentensor Finney endpoint if SN19 is unreachable or disabled.
 */
export async function fetchFinneyBlockAnchor(options?: {
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  disableSn19?: boolean;
}): Promise<FinneyAnchor | null> {
  const timeoutMs = options?.timeoutMs ?? 2500;
  const fetchFn = options?.fetchImpl ?? fetch;

  if (!options?.disableSn19) {
    const sn19Anchor = await queryAnchorEndpoint(
      SN19_BLOCKMACHINE_RPC_URL,
      "SN19_BLOCKMACHINE",
      timeoutMs,
      fetchFn
    );
    if (sn19Anchor) return sn19Anchor;
  }

  return queryAnchorEndpoint(
    FINNEY_RPC_URL,
    "OPENTENSOR_FINNEY",
    timeoutMs,
    fetchFn
  );
}
