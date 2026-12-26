import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  archiveProofManifestToHippius,
  archiveProofToHippius,
  fetchProofFromHippius,
  fetchProofManifestFromHippius,
  isHippiusConfigured,
  signS3GetRequest,
  signS3PutRequest,
} from "../src/lib/subnets/sn75-hippius";

describe("SN75 Hippius pure-Node AWS SigV4 proof vault", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("produces valid AWS4-HMAC-SHA256 PUT headers and exact payload sha256", () => {
    const body = Buffer.from(JSON.stringify({ ok: true }), "utf8");
    const expectedHash = createHash("sha256").update(body).digest("hex");
    const signed = signS3PutRequest({
      endpoint: "https://s3.hippius.com",
      bucket: "refract-proofs",
      objectKey: "proofs/abc123.json",
      region: "decentralized",
      accessKey: "hip_test_key",
      secretKey: "hip_test_secret",
      body,
      now: new Date("2026-12-25T03:00:00.000Z"),
    });

    expect(signed.url).toBe("https://s3.hippius.com/refract-proofs/proofs/abc123.json");
    expect(signed.payloadSha256).toBe(expectedHash);
    expect(signed.headers["x-amz-content-sha256"]).toBe(expectedHash);
    expect(signed.headers["x-amz-date"]).toBe("20261225T030000Z");
    expect(signed.headers.Authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=hip_test_key\/20261225\/decentralized\/s3\/aws4_request, SignedHeaders=content-type;host;x-amz-content-sha256;x-amz-date, Signature=[a-f0-9]{64}$/
    );
  });

  it("archives a PII-free proof envelope and reads it back with verified SHA-256", async () => {
    let storedBytes = Buffer.alloc(0);
    let capturedMethod = "";
    let capturedUrl = "";

    const mockFetch: typeof fetch = async (url, init) => {
      capturedUrl = String(url);
      capturedMethod = String(init?.method ?? "");
      if (capturedMethod === "PUT") {
        storedBytes = Buffer.from(init?.body as Uint8Array);
        return new Response("", { status: 200 });
      }
      if (capturedMethod === "GET") {
        return new Response(storedBytes, { status: 200 });
      }
      return new Response("Bad Method", { status: 405 });
    };

    const result = await archiveProofToHippius({
      id: "proof001",
      kind: "CLAIM",
      receiptHash: "a".repeat(64),
      recordPayload: { verdict: "REFUTED", receiptHash: "a".repeat(64) },
      accessKey: "ak_demo",
      secretKey: "sk_demo",
      fetchImpl: mockFetch,
      now: new Date("2026-12-25T03:10:00.000Z"),
    });

    expect(capturedUrl).toBe("https://s3.hippius.com/refract-proofs/proofs/proof001.json");
    expect(result.netUid).toBe(75);
    expect(result.provider).toBe("SN75_HIPPIUS");
    expect(result.status).toBe("LIVE_SUBNET");

    const getSigned = signS3GetRequest({
      endpoint: "https://s3.hippius.com",
      bucket: "refract-proofs",
      objectKey: "proofs/proof001.json",
      region: "decentralized",
      accessKey: "ak_demo",
      secretKey: "sk_demo",
      now: new Date("2026-12-25T03:11:00.000Z"),
    });
    expect(getSigned.headers.Authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=ak_demo\/20261225\/decentralized\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[a-f0-9]{64}$/
    );

    const fetched = await fetchProofFromHippius({
      id: "proof001",
      accessKey: "ak_demo",
      secretKey: "sk_demo",
      fetchImpl: mockFetch,
    });
    expect(fetched.ok).toBe(true);
    expect(fetched.fetchedSha256).toBe(result.sha256);
    expect(fetched.byteLength).toBe(result.byteLength);
    expect(fetched.envelope.receiptHash).toBe("a".repeat(64));
  });

  it("throws on non-2xx PUT/GET responses and respects isHippiusConfigured gating", async () => {
    vi.stubEnv("HIPPIUS_S3_ACCESS_KEY", "");
    vi.stubEnv("HIPPIUS_S3_SECRET_KEY", "");
    expect(isHippiusConfigured()).toBe(false);

    vi.stubEnv("HIPPIUS_S3_ACCESS_KEY", "ak");
    vi.stubEnv("HIPPIUS_S3_SECRET_KEY", "sk");
    vi.stubEnv("HIPPIUS_STORAGE_ENABLED", "true");
    expect(isHippiusConfigured()).toBe(true);

    vi.stubEnv("HIPPIUS_STORAGE_ENABLED", "false");
    expect(isHippiusConfigured()).toBe(false);

    await expect(
      archiveProofToHippius({
        id: "proof403",
        kind: "EMAIL",
        receiptHash: "b".repeat(64),
        recordPayload: { verdict: "VERIFIED" },
        accessKey: "ak",
        secretKey: "sk",
        fetchImpl: async () => new Response("Forbidden", { status: 403 }),
      })
    ).rejects.toThrow("HIPPIUS_S3_PUT_FAILED_HTTP_403");

    await expect(
      fetchProofFromHippius({
        id: "proof404",
        accessKey: "ak",
        secretKey: "sk",
        fetchImpl: async () => new Response("Not Found", { status: 404 }),
      })
    ).rejects.toThrow("HIPPIUS_S3_GET_FAILED_HTTP_404");
  });

  it("archives and recovers companion .meta.json manifest with vaultSha256 and onchainAttestation", async () => {
    const store = new Map<string, Uint8Array>();
    const mockFetch: typeof fetch = async (url, init) => {
      const key = String(url);
      if (init?.method === "PUT") {
        store.set(key, Buffer.from(init.body as Uint8Array));
        return new Response("", { status: 200 });
      }
      const val = store.get(key);
      return val ? new Response(Buffer.from(val), { status: 200 }) : new Response("", { status: 404 });
    };

    const putMeta = await archiveProofManifestToHippius({
      id: "proofmeta1",
      kind: "CLAIM",
      receiptHash: "c".repeat(64),
      vaultObjectKey: "proofs/proofmeta1.json",
      vaultSha256: "d".repeat(64),
      onchainAttestation: {
        network: "finney-testnet",
        signerAddress: "5DUHufqqzWXJFHdwk9hTiA51z8FZnHwcUm3Y5TLCTcSDmeDx",
        blockNumber: 8738573,
        blockHash: "0x" + "e".repeat(64),
        extrinsicHash: "0x" + "f".repeat(64),
        remarkPayload: "REFRACT:v1:CLAIM:VERIFIED:" + "c".repeat(64),
        explorerUrl: "https://taostats.io/extrinsic/test",
        attestedAtUtc: "2026-12-26T00:00:00.000Z",
      },
      accessKey: "ak",
      secretKey: "sk",
      fetchImpl: mockFetch,
    });
    expect(putMeta.objectKey).toBe("proofs/proofmeta1.meta.json");

    const loaded = await fetchProofManifestFromHippius({
      id: "proofmeta1",
      accessKey: "ak",
      secretKey: "sk",
      fetchImpl: mockFetch,
    });
    expect(loaded?.vaultSha256).toBe("d".repeat(64));
    expect(loaded?.onchainAttestation?.blockNumber).toBe(8738573);
    expect(loaded?.onchainAttestation?.signerAddress).toBe("5DUHufqqzWXJFHdwk9hTiA51z8FZnHwcUm3Y5TLCTcSDmeDx");
  });
});
