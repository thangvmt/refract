import { describe, expect, it } from "vitest";
import { createMemoryBudgetStore } from "../src/lib/budget-guard";
import { createDemoSignedEmail, verifyDkimEmail } from "../src/lib/dkim-verify";
import {
  deriveServerProofId,
  getStoredProof,
  ProofStoreError,
  saveStoredProof,
  signProofPayload,
} from "../src/lib/proof-store";
import { runSnapshotReplay } from "../src/lib/snapshots";

describe("Public /proof/[id] receipt store, server HMAC signatures & PII sanitation", () => {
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
});
