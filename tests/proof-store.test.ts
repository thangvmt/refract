import { createHmac } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { createMemoryBudgetStore } from "../src/lib/budget-guard";
import { createDemoSignedEmail, verifyDkimEmail } from "../src/lib/dkim-verify";
import {
  canonicalizeJson,
  deriveServerProofId,
  getStoredProof,
  hydrateClaimReceiptWithSpread,
  ProofStoreError,
  saveStoredProof,
  signProofPayload,
  trySignProofPayload,
} from "../src/lib/proof-store";
import { runSnapshotReplay } from "../src/lib/snapshots";

describe("Public /proof/[id] receipt store, server HMAC signatures & PII sanitation", () => {
  const origProofSecret = process.env.PROOF_SIGNING_SECRET;
  const origJudgeToken = process.env.JUDGE_ACCESS_TOKEN;
  const origNodeEnv = process.env.NODE_ENV;
  const origVercel = process.env.VERCEL;

  afterEach(() => {
    if (origProofSecret === undefined) delete process.env.PROOF_SIGNING_SECRET;
    else process.env.PROOF_SIGNING_SECRET = origProofSecret;
    if (origJudgeToken === undefined) delete process.env.JUDGE_ACCESS_TOKEN;
    else process.env.JUDGE_ACCESS_TOKEN = origJudgeToken;
    if (origNodeEnv === undefined) delete (process.env as Record<string, string | undefined>).NODE_ENV;
    else (process.env as Record<string, string | undefined>).NODE_ENV = origNodeEnv;
    if (origVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = origVercel;
  });
  it("saves and retrieves server-signed CLAIM and EMAIL proofs deterministically", async () => {
    const store = createMemoryBudgetStore();
    const claimReceipt = runSnapshotReplay({ snapshotId: "binance_chr_all_spot_refuted" });
    const claimSig = signProofPayload({ kind: "CLAIM", receipt: claimReceipt });
    const expectedClaimId = deriveServerProofId({ kind: "CLAIM", receipt: claimReceipt }).id;

    const savedClaim = await saveStoredProof(
      { kind: "CLAIM", receipt: claimReceipt, proofSignature: claimSig },
      store
    );
    expect(savedClaim.id).toBe(expectedClaimId);

    // Idempotent re-publish of exact same signed payload returns existing record
    const rePublished = await saveStoredProof(
      { kind: "CLAIM", receipt: claimReceipt, proofSignature: claimSig },
      store
    );
    expect(rePublished.id).toBe(savedClaim.id);

    const loadedClaim = await getStoredProof(savedClaim.id, store);
    expect(loadedClaim).not.toBeNull();
    expect(loadedClaim?.kind).toBe("CLAIM");
    expect(loadedClaim?.receiptHash).toBe(claimReceipt.receiptHash);

    const { rawEml, publicKeyBase64 } = createDemoSignedEmail();
    const emailReceipt = await verifyDkimEmail(rawEml, {
      demoPublicKeyBase64: publicKeyBase64,
    });
    const emailSig = signProofPayload({ kind: "EMAIL", receipt: emailReceipt });

    const savedEmail = await saveStoredProof(
      { kind: "EMAIL", receipt: emailReceipt, proofSignature: emailSig },
      store
    );
    const loadedEmail = await getStoredProof(savedEmail.id, store);
    expect(loadedEmail?.kind).toBe("EMAIL");
    expect(JSON.stringify(loadedEmail)).not.toContain("@example.com");
  });

  it("rejects unsigned, forged, or post-signature tampered receipts (P0-1)", async () => {
    const store = createMemoryBudgetStore();
    const { rawEml, publicKeyBase64 } = createDemoSignedEmail();
    const validEmail = await verifyDkimEmail(rawEml, {
      demoPublicKeyBase64: publicKeyBase64,
    });

    const forgedEmail = {
      ...validEmail,
      verificationOrigin: "LIVE_DKIM_DNS" as const,
      extracted: {
        ...validEmail.extracted,
        detectedAmount: "$48,250.00",
      },
      hashes: {
        ...validEmail.hashes,
        receiptHash: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
      },
    };

    // Unsigned forged receipt MUST fail with 403
    await expect(
      saveStoredProof({ kind: "EMAIL", receipt: forgedEmail }, store)
    ).rejects.toThrow(/UNSIGNED_OR_INVALID_PROOF_SIGNATURE/);

    // Attaching signature from another payload MUST also fail with 403
    const validSig = signProofPayload({ kind: "EMAIL", receipt: validEmail });
    await expect(
      saveStoredProof(
        { kind: "EMAIL", receipt: forgedEmail, proofSignature: validSig },
        store
      )
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("prevents overwrite collision via SET NX when proof ID already exists with different content", async () => {
    const store = createMemoryBudgetStore();
    const r1 = runSnapshotReplay({ snapshotId: "binance_chr_all_spot_refuted" });
    const sig1 = signProofPayload({ kind: "CLAIM", receipt: r1 });
    const id1 = deriveServerProofId({ kind: "CLAIM", receipt: r1 }).id;

    // Pre-populate same key with different canonical SHA-256
    await store.setJson(`refract:proof:v2:${id1}`, {
      id: id1,
      kind: "CLAIM",
      receiptHash: r1.receiptHash,
      serverCanonicalSha256: "0".repeat(64),
      createdAtUtc: new Date().toISOString(),
      expiresAtUtc: new Date(Date.now() + 60_000).toISOString(),
      isBuiltinSnapshot: false,
      receipt: r1,
    }, 60);

    await expect(
      saveStoredProof({ kind: "CLAIM", receipt: r1, proofSignature: sig1 }, store)
    ).rejects.toThrow(ProofStoreError);
    await expect(
      saveStoredProof({ kind: "CLAIM", receipt: r1, proofSignature: sig1 }, store)
    ).rejects.toMatchObject({ statusCode: 409, message: "PROOF_ID_ALREADY_EXISTS" });
  });

  it("rejects raw .eml payloads or unredacted personal email addresses", async () => {
    const store = createMemoryBudgetStore();
    const claimReceipt = runSnapshotReplay({ snapshotId: "binance_chr_btc_verified" });
    const sig = signProofPayload({ kind: "CLAIM", receipt: claimReceipt });

    await expect(
      saveStoredProof(
        {
          kind: "CLAIM",
          proofSignature: sig,
          receipt: {
            ...claimReceipt,
            verdictReason: "Leaked recipient alice.secret@gmail.com in reason",
          },
        },
        store
      )
    ).rejects.toThrow(/PII/i);

    await expect(
      saveStoredProof(
        {
          kind: "CLAIM",
          proofSignature: sig,
          receipt: claimReceipt,
          emlContent: "DKIM-Signature: v=1; a=rsa-sha256;",
        },
        store
      )
    ).rejects.toThrow(/Forbidden|SMTP|unrecognized/i);
  });

  it("resolves built-in snapshot slugs and returns null for missing IDs", async () => {
    const store = createMemoryBudgetStore();
    const snap = await getStoredProof("snap-refuted", store);
    expect(snap).not.toBeNull();
    expect(snap?.isBuiltinSnapshot).toBe(true);
    expect((snap?.receipt as { verdict: string }).verdict).toBe("REFUTED");

    const missing = await getStoredProof("deadbeef1234", store);
    expect(missing).toBeNull();
  });

  it("never falls back to JUDGE_ACCESS_TOKEN and fails closed HTTP 503 in unconfigured production (P1-A)", async () => {
    const store = createMemoryBudgetStore();
    delete process.env.PROOF_SIGNING_SECRET;
    process.env.JUDGE_ACCESS_TOKEN = "public-judge-token-shared-with-judges";

    const receipt = runSnapshotReplay({ snapshotId: "binance_chr_btc_verified" });
    const payload = { kind: "CLAIM" as const, receipt };
    const forgedWithJudgeToken = createHmac("sha256", process.env.JUDGE_ACCESS_TOKEN)
      .update(canonicalizeJson(payload), "utf8")
      .digest("hex");

    await expect(
      saveStoredProof(
        { kind: "CLAIM", receipt, proofSignature: forgedWithJudgeToken },
        store
      )
    ).rejects.toMatchObject({ statusCode: 403, message: "UNSIGNED_OR_INVALID_PROOF_SIGNATURE" });

    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    expect(trySignProofPayload(payload)).toBeNull();
    await expect(
      saveStoredProof(
        { kind: "CLAIM", receipt, proofSignature: forgedWithJudgeToken },
        store
      )
    ).rejects.toMatchObject({ statusCode: 503 });
  });

  it("re-signs hydrated SN13 spread receipts on server so Publish /proof Link succeeds after async SN13 (P0)", async () => {
    process.env.PROOF_SIGNING_SECRET = "dedicated-production-proof-secret-32b";
    const store = createMemoryBudgetStore();
    const baseReceipt = runSnapshotReplay({ snapshotId: "binance_chr_btc_verified" });
    const baseSig = signProofPayload({ kind: "CLAIM", receipt: baseReceipt });

    const newSpread = {
      status: "LIVE_SUBNET" as const,
      sampleSizeN: 3,
      firstSeenUtc: "2025-12-10T03:01:00.000Z",
      earliestPosts: [
        {
          platform: "X" as const,
          author: "@binance",
          url: "https://x.com/binance/status/12345",
          timestampUtc: "2025-12-10T03:01:00.000Z",
          snippet: "Notice of Removal of Spot Trading Pairs - CHR/BTC",
        },
      ],
    };
    const newTrace = {
      netUid: 13 as const,
      name: "Data Universe OnDemand",
      endpoint: "https://constellation.api.cloud.macrocosmos.ai/sn13.v1.Sn13Service/OnDemandData",
      status: "LIVE_SUBNET" as const,
      httpStatus: 200,
      latencyMs: 912,
      actualCostUsd: 0.0003,
      payloadSha256: "b".repeat(64),
      role: "Async social spread hydrated",
    };

    // Client-side spread mutation without server re-sign MUST be rejected (403)
    const unresignedClientReceipt = {
      ...baseReceipt,
      spread: newSpread,
      subnetTrace: baseReceipt.subnetTrace.map((t) => (t.netUid === 13 ? newTrace : t)),
    };
    await expect(
      saveStoredProof(
        { kind: "CLAIM", receipt: unresignedClientReceipt, proofSignature: baseSig },
        store
      )
    ).rejects.toMatchObject({ statusCode: 403 });

    // Invalid base signature passed to hydrateClaimReceiptWithSpread MUST fail (403)
    expect(() =>
      hydrateClaimReceiptWithSpread({
        receipt: baseReceipt,
        proofSignature: "a".repeat(64),
        spread: newSpread,
        trace: newTrace,
      })
    ).toThrow(ProofStoreError);

    // Server hydration produces fresh valid receipt + proofSignature accepted by saveStoredProof
    const hydrated = hydrateClaimReceiptWithSpread({
      receipt: baseReceipt,
      proofSignature: baseSig,
      spread: newSpread,
      trace: newTrace,
    });
    expect(hydrated.proofSignature).toMatch(/^[a-f0-9]{64}$/);
    expect(hydrated.receipt.spread.sampleSizeN).toBe(3);

    const saved = await saveStoredProof(
      { kind: "CLAIM", receipt: hydrated.receipt, proofSignature: hydrated.proofSignature ?? undefined },
      store
    );
    expect(saved.receiptHash).toBe(hydrated.receipt.receiptHash);
  });

  it("recovers vault + onchain attestation from SN75 manifest on Redis miss and flags self-recovery otherwise", async () => {
    const store = createMemoryBudgetStore();
    const claimReceipt = runSnapshotReplay({ snapshotId: "binance_chr_all_spot_refuted" });
    const proofId = "sn75miss01";
    const vaultEnvelope = {
      schema: "refract-hippius-proof/v1",
      id: proofId,
      kind: "CLAIM",
      receiptHash: claimReceipt.receiptHash,
      archivedAtUtc: "2026-12-26T00:00:00.000Z",
      receipt: claimReceipt,
    };
    const manifestObj = {
      schema: "refract-hippius-manifest/v1",
      id: proofId,
      kind: "CLAIM",
      receiptHash: claimReceipt.receiptHash,
      vaultObjectKey: `proofs/${proofId}.json`,
      vaultSha256: "a".repeat(64),
      archivedAtUtc: "2026-12-26T00:00:00.000Z",
      onchainAttestation: {
        network: "finney-testnet",
        signerAddress: "5DUHufqqzWXJFHdwk9hTiA51z8FZnHwcUm3Y5TLCTcSDmeDx",
        extrinsicHash: "0x" + "b".repeat(64),
        blockHash: "0x" + "c".repeat(64),
        blockNumber: 8738573,
        remarkPayload: "REFRACT:v1:CLAIM:REFUTED:" + claimReceipt.receiptHash,
        explorerUrl: "https://taostats.io/extrinsic/test",
        attestedAtUtc: "2026-12-26T00:00:00.000Z",
      },
    };

    const origFetch = globalThis.fetch;
    const origAk = process.env.HIPPIUS_S3_ACCESS_KEY;
    const origSk = process.env.HIPPIUS_S3_SECRET_KEY;
    const origEn = process.env.HIPPIUS_STORAGE_ENABLED;

    try {
      process.env.HIPPIUS_S3_ACCESS_KEY = "ak_test";
      process.env.HIPPIUS_S3_SECRET_KEY = "sk_test";
      process.env.HIPPIUS_STORAGE_ENABLED = "true";

      globalThis.fetch = (async (url: string | URL | Request) => {
        const u = String(url);
        if (u.endsWith(`.meta.json`)) {
          return new Response(JSON.stringify(manifestObj), { status: 200 });
        }
        if (u.endsWith(`.json`)) {
          return new Response(JSON.stringify(vaultEnvelope), { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      const withManifest = await getStoredProof(proofId, store);
      expect(withManifest?.storageSource).toBe("SN75_MANIFEST");
      expect(withManifest?.decentralizedArchive?.sha256).toBe("a".repeat(64));
      expect(withManifest?.onchainAttestation?.blockNumber).toBe(8738573);

      globalThis.fetch = (async (url: string | URL | Request) => {
        const u = String(url);
        if (u.endsWith(`.meta.json`)) {
          return new Response("Not Found", { status: 404 });
        }
        if (u.endsWith(`.json`)) {
          return new Response(JSON.stringify(vaultEnvelope), { status: 200 });
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch;

      const withoutManifest = await getStoredProof(proofId, store);
      expect(withoutManifest?.storageSource).toBe("SN75_SELF_RECOVERY");
      expect(withoutManifest?.onchainAttestation).toBeNull();
    } finally {
      globalThis.fetch = origFetch;
      if (origAk === undefined) delete process.env.HIPPIUS_S3_ACCESS_KEY;
      else process.env.HIPPIUS_S3_ACCESS_KEY = origAk;
      if (origSk === undefined) delete process.env.HIPPIUS_S3_SECRET_KEY;
      else process.env.HIPPIUS_S3_SECRET_KEY = origSk;
      if (origEn === undefined) delete process.env.HIPPIUS_STORAGE_ENABLED;
      else process.env.HIPPIUS_STORAGE_ENABLED = origEn;
    }
  });
});
