import { randomBytes } from "node:crypto";
import { Redis } from "@upstash/redis";
import { z } from "zod";

export const BITTENSOR_TESTNET_WS = "wss://test.finney.opentensor.ai:443";
export const BITTENSOR_TESTNET_EXPLORER_BASE = "https://taostats.io/extrinsic";
export const REFRACT_REMARK_PREFIX = "REFRACT:v1";

export const AttestationKindSchema = z.enum(["CLAIM", "EMAIL"]);
export const AttestationVerdictSchema = z.enum([
  "VERIFIED",
  "REFUTED",
  "UNVERIFIED",
  "DISPUTED",
]);

export const BittensorAttestationSchema = z
  .object({
    network: z.literal("finney-testnet"),
    signerAddress: z.string().min(10),
    extrinsicHash: z.string().regex(/^0x[a-f0-9]{64}$/i),
    blockHash: z.string().regex(/^0x[a-f0-9]{64}$/i),
    blockNumber: z.number().int().positive(),
    remarkPayload: z.string().min(1),
    explorerUrl: z.string().url(),
    attestedAtUtc: z.string().min(1),
  })
  .strict();

export type BittensorAttestation = z.infer<typeof BittensorAttestationSchema>;

export interface ParsedRefractRemark {
  version: "v1";
  kind: z.infer<typeof AttestationKindSchema>;
  verdict: z.infer<typeof AttestationVerdictSchema>;
  receiptHash: string;
}

const HEX_64_RE = /^[a-f0-9]{64}$/i;

/**
 * Encodes a minimal, PII-free attestation payload for Bittensor system.remark.
 * Only kind, verdict, and the 64-char SHA-256 receipt hash ever touch chain state.
 */
export function encodeRefractRemark(params: {
  kind: "CLAIM" | "EMAIL";
  verdict: "VERIFIED" | "REFUTED" | "UNVERIFIED" | "DISPUTED";
  receiptHash: string;
}): string {
  const kind = AttestationKindSchema.parse(params.kind);
  const verdict = AttestationVerdictSchema.parse(params.verdict);
  const hash = params.receiptHash.trim().toLowerCase();
  if (!HEX_64_RE.test(hash)) {
    throw new Error("Invalid receiptHash: expected 64 lowercase hex characters");
  }
  return `${REFRACT_REMARK_PREFIX}:${kind}:${verdict}:${hash}`;
}

export function parseRefractRemark(raw: string): ParsedRefractRemark | null {
  const trimmed = raw.trim();
  const match = trimmed.match(
    /^REFRACT:(v1):(CLAIM|EMAIL):(VERIFIED|REFUTED|UNVERIFIED|DISPUTED):([a-f0-9]{64})$/i
  );
  if (!match) return null;
  return {
    version: "v1",
    kind: match[2].toUpperCase() as ParsedRefractRemark["kind"],
    verdict: match[3].toUpperCase() as ParsedRefractRemark["verdict"],
    receiptHash: match[4].toLowerCase(),
  };
}

export interface PolkadotSignAndSendResult {
  status: {
    isInBlock: boolean;
    isFinalized: boolean;
    asInBlock?: { toHex: () => string };
    asFinalized?: { toHex: () => string };
  };
  txHash: { toHex: () => string };
  dispatchError?: { toString: () => string };
}

export interface PolkadotLikeApi {
  isReady: Promise<unknown>;
  tx: {
    system: {
      remark: (data: string) => {
        signAndSend: (
          signer: unknown,
          cb: (result: PolkadotSignAndSendResult) => void
        ) => Promise<() => void>;
      };
    };
  };
  rpc: {
    chain: {
      getHeader: (hash?: string) => Promise<{
        number: { toNumber: () => number };
      }>;
      getBlock: (hash: string) => Promise<{
        block: {
          header: { number: { toNumber: () => number } };
          extrinsics: Array<{
            hash: { toHex: () => string };
            method: {
              section: string;
              method: string;
              args: Array<{ toUtf8?: () => string; toString: () => string }>;
            };
          }>;
        };
      }>;
    };
  };
  query: {
    system: {
      account: (address: string) => Promise<{
        data: { free: { toString: () => string } };
      }>;
    };
  };
  disconnect: () => Promise<void>;
}

export type PolkadotApiFactory = (wsUrl: string) => Promise<{
  api: PolkadotLikeApi;
  deriveSigner?: (seed: string) => Promise<{ address: string; pair: unknown }>;
}>;

async function createDefaultPolkadotApi(wsUrl: string): Promise<{
  api: PolkadotLikeApi;
  deriveSigner: (seed: string) => Promise<{ address: string; pair: unknown }>;
}> {
  const [{ ApiPromise, WsProvider }, { Keyring }, { cryptoWaitReady }] =
    await Promise.all([
      import("@polkadot/api"),
      import("@polkadot/keyring"),
      import("@polkadot/util-crypto"),
    ]);
  await cryptoWaitReady();
  const provider = new WsProvider(wsUrl);
  const api = (await ApiPromise.create({
    provider,
    noInitWarn: true,
  })) as unknown as PolkadotLikeApi;
  return {
    api,
    deriveSigner: async (seed: string) => {
      const keyring = new Keyring({ type: "sr25519", ss58Format: 42 });
      const pair = keyring.addFromUri(seed.trim());
      return { address: pair.address, pair };
    },
  };
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${timeoutMs}ms`)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export const SIGNER_LOCK_KEY = "refract:lock:testnet-signer";
export const SIGNER_LOCK_TTL_SECONDS = 35;
export const DEFAULT_SIGN_TIMEOUT_MS = 25_000;
export const DEFAULT_LOCK_WAIT_MS = 25_000;
const SIGNER_TOTAL_BUDGET_MS = 45_000;

async function withSignerRedisLock<T>(
  enabled: boolean,
  lockWaitMs: number,
  fn: () => Promise<T>
): Promise<T> {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!enabled || !url || !token) {
    return fn();
  }
  const redis = new Redis({ url, token });
  const lockId = randomBytes(12).toString("hex");
  const cappedWait = Math.min(Math.max(1_000, lockWaitMs), DEFAULT_LOCK_WAIT_MS);
  const deadline = Date.now() + cappedWait;
  let acquired = false;

  while (Date.now() < deadline) {
    const res = await redis.set(SIGNER_LOCK_KEY, lockId, {
      nx: true,
      ex: SIGNER_LOCK_TTL_SECONDS,
    });
    if (res === "OK") {
      acquired = true;
      break;
    }
    await new Promise((r) => setTimeout(r, 350));
  }

  if (!acquired) {
    throw new Error("TESTNET_SIGNER_LOCK_TIMEOUT");
  }

  try {
    return await fn();
  } finally {
    if (acquired) {
      await redis
        .eval(
          "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end",
          [SIGNER_LOCK_KEY],
          [lockId]
        )
        .catch(() => null);
    }
  }
}

export async function submitBittensorAttestation(params: {
  kind: "CLAIM" | "EMAIL";
  verdict: "VERIFIED" | "REFUTED" | "UNVERIFIED" | "DISPUTED";
  receiptHash: string;
  seed?: string;
  wsUrl?: string;
  timeoutMs?: number;
  lockWaitMs?: number;
  apiFactory?: PolkadotApiFactory;
}): Promise<BittensorAttestation> {
  const seed = (params.seed ?? process.env.BITTENSOR_ATTESTOR_SEED ?? "").trim();
  if (!seed) {
    throw new Error("BITTENSOR_ATTESTOR_SEED is not configured");
  }
  const wsUrl = (params.wsUrl ?? process.env.BITTENSOR_TESTNET_WS ?? BITTENSOR_TESTNET_WS).trim();
  const startedAt = Date.now();
  const requestedTimeoutMs = params.timeoutMs ?? DEFAULT_SIGN_TIMEOUT_MS;
  const lockWaitMs = Math.min(params.lockWaitMs ?? DEFAULT_LOCK_WAIT_MS, DEFAULT_LOCK_WAIT_MS);
  const remarkPayload = encodeRefractRemark({
    kind: params.kind,
    verdict: params.verdict,
    receiptHash: params.receiptHash,
  });

  const isRealSigner = !params.apiFactory;
  const factory = params.apiFactory ?? createDefaultPolkadotApi;

  return withSignerRedisLock(isRealSigner, lockWaitMs, async () => {
    const remainingBudgetMs = SIGNER_TOTAL_BUDGET_MS - (Date.now() - startedAt);
    const timeoutMs = isRealSigner
      ? Math.min(requestedTimeoutMs, DEFAULT_SIGN_TIMEOUT_MS, remainingBudgetMs)
      : requestedTimeoutMs;
    if (isRealSigner && timeoutMs < 3_000) {
      throw new Error("TESTNET_SIGNER_BUDGET_EXHAUSTED");
    }
    const signDeadline = Date.now() + timeoutMs;
    const stepTimeout = (capMs: number) =>
      Math.max(1_000, Math.min(capMs, signDeadline - Date.now()));
    const { api, deriveSigner } = await withTimeout(
      factory(wsUrl),
      stepTimeout(timeoutMs),
      "Bittensor WS connect"
    );

    try {
      await withTimeout(api.isReady, stepTimeout(timeoutMs), "Bittensor API ready");
      let signerAddress = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
      let signerPair: unknown = seed;
      if (deriveSigner) {
        const derived = await deriveSigner(seed);
        signerAddress = derived.address;
        signerPair = derived.pair;
      }

      const sendOnce = () =>
        withTimeout(
          new Promise<{ extrinsicHash: string; blockHash: string }>((resolve, reject) => {
            let settled = false;
            let unsub: (() => void) | null = null;
            const finish = (fn: () => void) => {
              if (settled) return;
              settled = true;
              try {
                if (unsub) unsub();
              } catch {
                // Ignore unsubscribe error after settlement
              }
              fn();
            };

            const onStatus = (result: {
              status: {
                isInBlock: boolean;
                isFinalized: boolean;
                asInBlock?: { toHex: () => string };
                asFinalized?: { toHex: () => string };
              };
              txHash: { toHex: () => string };
              dispatchError?: { toString: () => string };
            }) => {
              if (result.dispatchError) {
                finish(() =>
                  reject(
                    new Error(`Extrinsic dispatch error: ${result.dispatchError?.toString()}`)
                  )
                );
                return;
              }
              if (result.status.isInBlock || result.status.isFinalized) {
                const blockHash =
                  (result.status.isInBlock
                    ? result.status.asInBlock?.toHex()
                    : result.status.asFinalized?.toHex()) ?? "";
                const extrinsicHash = result.txHash.toHex();
                if (!HEX_64_RE.test(blockHash.replace(/^0x/i, ""))) {
                  finish(() => reject(new Error("Missing blockHash in inclusion callback")));
                  return;
                }
                finish(() =>
                  resolve({
                    extrinsicHash: extrinsicHash.toLowerCase(),
                    blockHash: blockHash.toLowerCase(),
                  })
                );
              }
            };

            const txObj = api.tx.system.remark(remarkPayload);
            const sendPromise = isRealSigner
              ? (
                  txObj.signAndSend as unknown as (
                    signer: unknown,
                    options: { nonce: number },
                    cb: (result: PolkadotSignAndSendResult) => void
                  ) => Promise<() => void>
                )(signerPair, { nonce: -1 }, onStatus)
              : txObj.signAndSend(signerPair, onStatus);

            sendPromise
              .then((u) => {
                unsub = u;
              })
              .catch((err) => {
                finish(() => reject(err));
              });
          }),
          stepTimeout(timeoutMs),
          "Bittensor system.remark inclusion"
        );

      let txResult: { extrinsicHash: string; blockHash: string };
      try {
        txResult = await sendOnce();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          isRealSigner &&
          signDeadline - Date.now() > 4_000 &&
          /1010|priority is too low|outdated|already imported|nonce/i.test(msg)
        ) {
          await new Promise((r) => setTimeout(r, 800));
          txResult = await sendOnce();
        } else {
          throw err;
        }
      }

      const header = await withTimeout(
        api.rpc.chain.getHeader(txResult.blockHash),
        stepTimeout(Math.min(10_000, timeoutMs)),
        "Bittensor header fetch"
      );
      const blockNumber = header.number.toNumber();

      return BittensorAttestationSchema.parse({
        network: "finney-testnet",
        signerAddress,
        extrinsicHash: txResult.extrinsicHash,
        blockHash: txResult.blockHash,
        blockNumber,
        remarkPayload,
        explorerUrl: `${BITTENSOR_TESTNET_EXPLORER_BASE}/${txResult.extrinsicHash}?network=test`,
        attestedAtUtc: new Date().toISOString(),
      });
    } finally {
      try {
        await api.disconnect();
      } catch {
        // Ignore disconnect errors cleanly
      }
    }
  });
}

export async function verifyBittensorAttestationOnchain(params: {
  blockHash: string;
  extrinsicHash: string;
  expectedReceiptHash: string;
  wsUrl?: string;
  timeoutMs?: number;
  apiFactory?: PolkadotApiFactory;
}): Promise<{ verified: boolean; remarkPayload: string | null; blockNumber: number | null }> {
  const wsUrl = (params.wsUrl ?? process.env.BITTENSOR_TESTNET_WS ?? BITTENSOR_TESTNET_WS).trim();
  const timeoutMs = params.timeoutMs ?? 15_000;
  const factory = params.apiFactory ?? createDefaultPolkadotApi;
  const { api } = await withTimeout(factory(wsUrl), timeoutMs, "Bittensor verify connect");

  try {
    await withTimeout(api.isReady, timeoutMs, "Bittensor verify ready");
    const signedBlock = await withTimeout(
      api.rpc.chain.getBlock(params.blockHash),
      timeoutMs,
      "Bittensor getBlock"
    );
    const blockNumber = signedBlock.block.header.number.toNumber();
    const targetTx = params.extrinsicHash.trim().toLowerCase();
    const expectedHash = params.expectedReceiptHash.trim().toLowerCase();

    for (const ex of signedBlock.block.extrinsics) {
      if (ex.hash.toHex().toLowerCase() !== targetTx) continue;
      if (ex.method.section !== "system" || ex.method.method !== "remark") {
        return { verified: false, remarkPayload: null, blockNumber };
      }
      const rawArg = ex.method.args[0];
      const payload =
        typeof rawArg?.toUtf8 === "function" ? rawArg.toUtf8() : String(rawArg?.toString() ?? "");
      const parsed = parseRefractRemark(payload);
      return {
        verified: Boolean(parsed && parsed.receiptHash === expectedHash),
        remarkPayload: payload,
        blockNumber,
      };
    }

    return { verified: false, remarkPayload: null, blockNumber };
  } finally {
    try {
      await api.disconnect();
    } catch {
      // Ignore disconnect errors cleanly
    }
  }
}

export async function checkAttestorBalance(params: {
  address: string;
  wsUrl?: string;
  timeoutMs?: number;
  apiFactory?: PolkadotApiFactory;
}): Promise<{ freeTao: number; freeRao: string }> {
  const wsUrl = (params.wsUrl ?? process.env.BITTENSOR_TESTNET_WS ?? BITTENSOR_TESTNET_WS).trim();
  const timeoutMs = params.timeoutMs ?? 15_000;
  const factory = params.apiFactory ?? createDefaultPolkadotApi;
  const { api } = await withTimeout(factory(wsUrl), timeoutMs, "Bittensor balance connect");

  try {
    await withTimeout(api.isReady, timeoutMs, "Bittensor balance ready");
    const account = await withTimeout(
      api.query.system.account(params.address.trim()),
      timeoutMs,
      "Bittensor account query"
    );
    const freeRao = account.data.free.toString();
    const freeTao = Number(BigInt(freeRao)) / 1e9;
    return { freeTao, freeRao };
  } finally {
    try {
      await api.disconnect();
    } catch {
      // Ignore disconnect errors cleanly
    }
  }
}
