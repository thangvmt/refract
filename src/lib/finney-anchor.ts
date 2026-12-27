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

export interface BlockHashVerifyResult {
  available: boolean;
  status: "VERIFIED" | "MISMATCH" | "UNAVAILABLE";
  verified: boolean;
  blockNumber: number;
  expectedBlockHash: string;
  liveBlockHash: string | null;
  rpcProvider: "SN19_BLOCKMACHINE" | "OPENTENSOR_FINNEY_FALLBACK";
  primaryError?: string;
  error?: string;
  latencyMs: number;
}

async function fetchBlockHashDetailed(
  rpcUrl: string,
  blockNumber: number,
  timeoutMs: number,
  fetchFn: typeof fetch
): Promise<{ hash: string | null; error?: string }> {
  try {
    const res = await fetchFn(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "chain_getBlockHash",
        params: [blockNumber],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      return { hash: null, error: `HTTP_${res.status}` };
    }
    const json = (await res.json()) as {
      result?: unknown;
      error?: { code?: number; message?: string };
    };
    if (json?.error) {
      const code = json.error.code !== undefined ? `_${json.error.code}` : "";
      return { hash: null, error: `JSON_RPC${code}` };
    }
    if (typeof json?.result === "string" && /^0x[a-f0-9]{64}$/i.test(json.result)) {
      return { hash: json.result.toLowerCase() };
    }
    return { hash: null, error: "EMPTY_BLOCK_HASH" };
  } catch (err) {
    return { hash: null, error: err instanceof Error ? err.message : "RPC_FAILED" };
  }
}

/**
 * Verifies a stored Finney mainnet block hash via SN19 Blockmachine first,
 * falling back to Opentensor's Finney archive RPC when SN19 prunes older blocks
 * (e.g. JSON-RPC -32002 outside Blockmachine's 10,000-block window).
 * Never emits MISMATCH when no block hash could be retrieved.
 */
export async function verifyFinneyBlockHashOnchain(params: {
  blockNumber: number;
  expectedHash: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<BlockHashVerifyResult> {
  const startedAt = Date.now();
  const timeoutMs = params.timeoutMs ?? 6000;
  const fetchFn = params.fetchImpl ?? fetch;
  const exp = params.expectedHash.toLowerCase();

  const primary = await fetchBlockHashDetailed(
    SN19_BLOCKMACHINE_RPC_URL,
    params.blockNumber,
    timeoutMs,
    fetchFn
  );
  if (primary.hash) {
    const matched = primary.hash === exp;
    return {
      available: true,
      status: matched ? "VERIFIED" : "MISMATCH",
      verified: matched,
      blockNumber: params.blockNumber,
      expectedBlockHash: exp,
      liveBlockHash: primary.hash,
      rpcProvider: "SN19_BLOCKMACHINE",
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  }

  const fallback = await fetchBlockHashDetailed(
    FINNEY_RPC_URL,
    params.blockNumber,
    timeoutMs,
    fetchFn
  );
  if (fallback.hash) {
    const matched = fallback.hash === exp;
    return {
      available: true,
      status: matched ? "VERIFIED" : "MISMATCH",
      verified: matched,
      blockNumber: params.blockNumber,
      expectedBlockHash: exp,
      liveBlockHash: fallback.hash,
      rpcProvider: "OPENTENSOR_FINNEY_FALLBACK",
      primaryError: primary.error,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  }

  return {
    available: true,
    status: "UNAVAILABLE",
    verified: false,
    blockNumber: params.blockNumber,
    expectedBlockHash: exp,
    liveBlockHash: null,
    rpcProvider: "SN19_BLOCKMACHINE",
    primaryError: primary.error,
    error: fallback.error ?? primary.error ?? "RPC_UNAVAILABLE",
    latencyMs: Math.max(0, Date.now() - startedAt),
  };
}
