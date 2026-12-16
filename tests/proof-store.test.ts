import { describe, expect, it } from "vitest";
import { createMemoryBudgetStore } from "../src/lib/budget-guard";
import { createDemoSignedEmail, verifyDkimEmail } from "../src/lib/dkim-verify";
import { getStoredProof, saveStoredProof } from "../src/lib/proof-store";
import { runSnapshotReplay } from "../src/lib/snapshots";

describe("Public /proof/[id] receipt store & PII sanitation", () => {
  it("saves and retrieves CLAIM and EMAIL redacted proofs deterministically", async () => {
    const store = createMemoryBudgetStore();
    const claimReceipt = runSnapshotReplay({ snapshotId: "binance_chr_all_spot_refuted" });

    const savedClaim = await saveStoredProof(
      { kind: "CLAIM", receipt: claimReceipt },
      store
    );
    expect(savedClaim.id).toBe(claimReceipt.receiptHash.slice(0, 12));

    const loadedClaim = await getStoredProof(savedClaim.id, store);
    expect(loadedClaim).not.toBeNull();
    expect(loadedClaim?.kind).toBe("CLAIM");
    expect(loadedClaim?.receiptHash).toBe(claimReceipt.receiptHash);

    const { rawEml, publicKeyBase64 } = createDemoSignedEmail();
    const emailReceipt = await verifyDkimEmail(rawEml, {
      demoPublicKeyBase64: publicKeyBase64,
    });

    const savedEmail = await saveStoredProof(
      { kind: "EMAIL", receipt: emailReceipt },
      store
    );
    const loadedEmail = await getStoredProof(savedEmail.id, store);
    expect(loadedEmail?.kind).toBe("EMAIL");
    expect(JSON.stringify(loadedEmail)).not.toContain("@example.com");
  });

  it("rejects raw .eml payloads or unredacted personal email addresses", async () => {
    const store = createMemoryBudgetStore();
    const claimReceipt = runSnapshotReplay({ snapshotId: "binance_chr_btc_verified" });

    await expect(
      saveStoredProof(
        {
          kind: "CLAIM",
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
