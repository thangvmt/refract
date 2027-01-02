import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOCK_WAIT_MS,
  DEFAULT_SIGN_TIMEOUT_MS,
  SIGNER_LOCK_TTL_SECONDS,
  checkAttestorBalance,
  encodeRefractRemark,
  parseRefractRemark,
  submitBittensorAttestation,
  verifyBittensorAttestationOnchain,
  type PolkadotLikeApi,
} from "../src/lib/bittensor-attest";

const VALID_HASH = "a".repeat(64);
const VALID_TX = `0x${"b".repeat(64)}`;
const VALID_BLOCK = `0x${"c".repeat(64)}`;
const MOCK_SS58 = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty";

function makeMockApi(remarkPayload: string): PolkadotLikeApi {
  return {
    isReady: Promise.resolve(true),
    tx: {
      system: {
        remark: () => ({
          signAndSend: async (_signer, cb) => {
            cb({
              status: {
                isInBlock: true,
                isFinalized: false,
                asInBlock: { toHex: () => VALID_BLOCK },
              },
              txHash: { toHex: () => VALID_TX },
            });
            return () => {};
          },
        }),
      },
    },
    rpc: {
      chain: {
        getHeader: async () => ({
          number: { toNumber: () => 9_800_123 },
        }),
        getBlock: async () => ({
          block: {
            header: { number: { toNumber: () => 9_800_123 } },
            extrinsics: [
              {
                hash: { toHex: () => VALID_TX },
                method: {
                  section: "system",
                  method: "remark",
                  args: [{ toUtf8: () => remarkPayload, toString: () => remarkPayload }],
                },
              },
            ],
          },
        }),
      },
    },
    query: {
      system: {
        account: async () => ({
          data: { free: { toString: () => "20000000000" } },
        }),
      },
    },
    disconnect: async () => {},
  };
}

describe("bittensor testnet onchain attestation (system.remark)", () => {
  it("roundtrips PII-free REFRACT:v1 remarks and rejects invalid hashes", () => {
    const encoded = encodeRefractRemark({
      kind: "EMAIL",
      verdict: "VERIFIED",
      receiptHash: VALID_HASH,
    });
    expect(encoded).toBe(`REFRACT:v1:EMAIL:VERIFIED:${VALID_HASH}`);
    expect(parseRefractRemark(encoded)).toEqual({
      version: "v1",
      kind: "EMAIL",
      verdict: "VERIFIED",
      receiptHash: VALID_HASH,
    });
    expect(parseRefractRemark("alice@example.com")).toBeNull();
    expect(() =>
      encodeRefractRemark({
        kind: "CLAIM",
        verdict: "REFUTED",
        receiptHash: "not-a-hash",
      })
    ).toThrow(/64 lowercase hex/i);
  });

  it("submits and verifies a system.remark attestation on mocked Polkadot API", async () => {
    const expectedPayload = encodeRefractRemark({
      kind: "CLAIM",
      verdict: "REFUTED",
      receiptHash: VALID_HASH,
    });
    const mockApi = makeMockApi(expectedPayload);

    const att = await submitBittensorAttestation({
      kind: "CLAIM",
      verdict: "REFUTED",
      receiptHash: VALID_HASH,
      seed: "mock-seed-for-unit-test-only",
      apiFactory: async () => ({
        api: mockApi,
        deriveSigner: async () => ({ address: MOCK_SS58, pair: {} }),
      }),
    });

    expect(att.network).toBe("finney-testnet");
    expect(att.blockNumber).toBe(9_800_123);
    expect(att.extrinsicHash).toBe(VALID_TX);
    expect(att.explorerUrl).toBe(`https://taostats.io/extrinsic/${VALID_TX}?network=test`);
    expect(att.remarkPayload).toBe(expectedPayload);

    const checkOk = await verifyBittensorAttestationOnchain({
      blockHash: VALID_BLOCK,
      extrinsicHash: VALID_TX,
      expectedReceiptHash: VALID_HASH,
      apiFactory: async () => ({ api: mockApi }),
    });
    expect(checkOk.verified).toBe(true);
    expect(checkOk.blockNumber).toBe(9_800_123);

    const checkMismatch = await verifyBittensorAttestationOnchain({
      blockHash: VALID_BLOCK,
      extrinsicHash: VALID_TX,
      expectedReceiptHash: "d".repeat(64),
      apiFactory: async () => ({ api: mockApi }),
    });
    expect(checkMismatch.verified).toBe(false);

    const bal = await checkAttestorBalance({
      address: MOCK_SS58,
      apiFactory: async () => ({ api: mockApi }),
    });
    expect(bal.freeTao).toBe(20);
  });

  it("fails closed when BITTENSOR_ATTESTOR_SEED is missing", async () => {
    const prev = process.env.BITTENSOR_ATTESTOR_SEED;
    delete process.env.BITTENSOR_ATTESTOR_SEED;
    try {
      await expect(
        submitBittensorAttestation({
          kind: "EMAIL",
          verdict: "VERIFIED",
          receiptHash: VALID_HASH,
        })
      ).rejects.toThrow(/BITTENSOR_ATTESTOR_SEED/);
    } finally {
      if (prev !== undefined) process.env.BITTENSOR_ATTESTOR_SEED = prev;
    }
  });

  it("keeps signer lock TTL strictly above default sign timeout and within Vercel 60s budget", () => {
    expect(SIGNER_LOCK_TTL_SECONDS * 1000).toBeGreaterThan(DEFAULT_SIGN_TIMEOUT_MS);
    expect(DEFAULT_LOCK_WAIT_MS + DEFAULT_SIGN_TIMEOUT_MS).toBeLessThan(60_000);
  });
});
