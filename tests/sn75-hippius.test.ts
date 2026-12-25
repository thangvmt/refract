import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  archiveProofToHippius,
  isHippiusConfigured,
  signS3PutRequest,
} from "../src/lib/subnets/sn75-hippius";

describe("SN75 Hippius pure-Node AWS SigV4 proof vault", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("produces valid AWS4-HMAC-SHA256 headers and exact payload sha256", () => {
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

  it("archives a PII-free proof envelope and returns HippiusArchive metadata", async () => {
    let capturedMethod = "";
    let capturedUrl = "";
    let capturedBody = "";
    let capturedAuth = "";

    const mockFetch: typeof fetch = async (url, init) => {
      capturedUrl = String(url);
      capturedMethod = String(init?.method ?? "");
      capturedBody = Buffer.from(init?.body as Uint8Array).toString("utf8");
      const h = init?.headers as Record<string, string>;
      capturedAuth = h.Authorization ?? "";
      return new Response("", { status: 200 });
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

    expect(capturedMethod).toBe("PUT");
    expect(capturedUrl).toBe("https://s3.hippius.com/refract-proofs/proofs/proof001.json");
    expect(capturedAuth.startsWith("AWS4-HMAC-SHA256 ")).toBe(true);
    expect(result.netUid).toBe(75);
    expect(result.provider).toBe("SN75_HIPPIUS");
    expect(result.status).toBe("LIVE_SUBNET");
    expect(result.objectKey).toBe("proofs/proof001.json");
    expect(result.sha256).toBe(
      createHash("sha256").update(capturedBody, "utf8").digest("hex")
    );
    expect(result.byteLength).toBe(Buffer.byteLength(capturedBody, "utf8"));
  });

  it("throws on non-2xx upload responses and respects isHippiusConfigured gating", async () => {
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
  });
});
