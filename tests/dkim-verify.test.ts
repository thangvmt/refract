import { generateKeyPairSync } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildSignedEmlForTesting,
  createDemoSignedEmail,
  redactEmailPii,
  verifyDkimEmail,
} from "../src/lib/dkim-verify";

function createTestKeyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pubDer = publicKey.export({ type: "spki", format: "der" });
  const publicKeyBase64 = Buffer.from(pubDer).toString("base64");
  return { privateKey, publicKeyBase64 };
}

describe("DKIM Email Verification (RFC 6376)", () => {
  it("1. verifies authentic relaxed/relaxed x.com creator payout email and redacts PII", async () => {
    const { privateKey, publicKeyBase64 } = createTestKeyPair();
    const rawEml = buildSignedEmlForTesting({
      from: "X Creator Revenue <payouts@x.com>",
      to: "secretcreator99@gmail.com",
      subject: "Your Creator Revenue Sharing payout of $1,850.25 has been sent",
      bodyText:
        "Hello creator,\r\nYour payout of $1,850.25 has been processed for account secretcreator99@gmail.com (ID 8877665544).\r\n",
      domain: "x.com",
      selector: "dkim-202308",
      privateKey,
      canon: "relaxed/relaxed",
    });

    const receipt = await verifyDkimEmail(rawEml, {
      resolveTxt: async (fqdn) => {
        expect(fqdn).toBe("dkim-202308._domainkey.x.com");
        return [`v=DKIM1; k=rsa; p=${publicKeyBase64}`];
      },
    });

    expect(receipt.verdict).toBe("VERIFIED");
    expect(receipt.reasonCode).toBe("DKIM_VERIFIED_TRUSTED_ISSUER");
    expect(receipt.issuerDomain).toBe("x.com");
    expect(receipt.extracted.detectedAmount).toBe("$1,850.25");
    expect(receipt.checks.bodyHashMatch).toBe(true);
    expect(receipt.checks.signatureValid).toBe(true);
    expect(receipt.checks.fromAligned).toBe(true);
    // Personal recipient email & long numeric ID must never leak into receipt output.
    const serialized = JSON.stringify(receipt);
    expect(serialized).not.toContain("secretcreator99@gmail.com");
    expect(serialized).not.toContain("8877665544");
  });

  it("2. verifies authentic simple/simple stripe.com payout email", async () => {
    const { privateKey, publicKeyBase64 } = createTestKeyPair();
    const rawEml = buildSignedEmlForTesting({
      from: "Stripe <support@stripe.com>",
      subject: "Payout sent: $4,200.00",
      bodyText: "Stripe sent $4,200.00 to your connected bank account.\r\n",
      domain: "stripe.com",
      selector: "s2026",
      privateKey,
      canon: "simple/simple",
    });

    const receipt = await verifyDkimEmail(rawEml, {
      resolveTxt: async () => [`v=DKIM1; p=${publicKeyBase64}`],
    });

    expect(receipt.verdict).toBe("VERIFIED");
    expect(receipt.issuerDomain).toBe("stripe.com");
    expect(receipt.extracted.detectedAmount).toBe("$4,200.00");
  });

  it("3. verifies demo payout then refutes 1-digit F12 tamper inside body as DKIM_BODY_HASH_MISMATCH", async () => {
    const { rawEml, publicKeyBase64 } = createDemoSignedEmail();
    const validDemo = await verifyDkimEmail(rawEml, {
      demoPublicKeyBase64: publicKeyBase64,
      demoDomain: "demo-payout.refract.local",
    });
    expect(validDemo.verdict).toBe("VERIFIED");
    expect(validDemo.reasonCode).toBe("DKIM_DEMO_VERIFIED");
    expect(validDemo.extracted.detectedAmount).toBe("$1,240.00");
    expect(validDemo.humanHeadline).not.toContain("\u2014");

    const tampered = rawEml.replaceAll("$1,240.00", "$12,400.00");

    const receipt = await verifyDkimEmail(tampered, {
      demoPublicKeyBase64: publicKeyBase64,
      demoDomain: "demo-payout.refract.local",
    });

    expect(receipt.verdict).toBe("REFUTED");
    expect(receipt.reasonCode).toBe("DKIM_BODY_HASH_MISMATCH");
    expect(receipt.extracted.detectedAmount).toBe("$12,400.00");
    expect(receipt.checks.bodyHashMatch).toBe(false);
    expect(receipt.humanHeadline).not.toContain("\u2014");
  });

  it("4. refutes forged Subject header even when body hash is untouched", async () => {
    const { privateKey, publicKeyBase64 } = createTestKeyPair();
    const rawEml = buildSignedEmlForTesting({
      from: "Binance <do-not-reply@binance.com>",
      subject: "Deposit confirmed: $50.00",
      bodyText: "Deposit completed.\r\n",
      domain: "binance.com",
      selector: "m1",
      privateKey,
    });
    const forgedHeader = rawEml.replace("Deposit confirmed: $50.00", "Deposit confirmed: $500,000.00");

    const receipt = await verifyDkimEmail(forgedHeader, {
      resolveTxt: async () => [`v=DKIM1; p=${publicKeyBase64}`],
    });

    expect(receipt.verdict).toBe("REFUTED");
    expect(receipt.reasonCode).toBe("DKIM_SIGNATURE_INVALID");
    expect(receipt.checks.bodyHashMatch).toBe(true);
    expect(receipt.checks.signatureValid).toBe(false);
  });

  it("5. fails closed as UNVERIFIED on non-allowlisted domain", async () => {
    const { privateKey, publicKeyBase64 } = createTestKeyPair();
    const rawEml = buildSignedEmlForTesting({
      from: "Payouts <payouts@fake-x-payouts.xyz>",
      subject: "You earned $99,000.00",
      bodyText: "Payout of $99,000.00.\r\n",
      domain: "fake-x-payouts.xyz",
      selector: "s1",
      privateKey,
    });

    const receipt = await verifyDkimEmail(rawEml, {
      resolveTxt: async () => [`v=DKIM1; p=${publicKeyBase64}`],
    });

    expect(receipt.verdict).toBe("UNVERIFIED");
    expect(receipt.reasonCode).toBe("DKIM_UNTRUSTED_ISSUER");
  });

  it("6. fails closed as UNVERIFIED on From vs DKIM d= alignment mismatch", async () => {
    const { privateKey, publicKeyBase64 } = createTestKeyPair();
    const rawEml = buildSignedEmlForTesting({
      from: "X <payouts@x.com>",
      subject: "X Payout $500.00",
      bodyText: "Payout $500.00\r\n",
      domain: "stripe.com",
      selector: "s1",
      privateKey,
    });

    const receipt = await verifyDkimEmail(rawEml, {
      resolveTxt: async () => [`v=DKIM1; p=${publicKeyBase64}`],
    });

    expect(receipt.verdict).toBe("UNVERIFIED");
    expect(receipt.reasonCode).toBe("DKIM_FROM_ALIGNMENT_MISMATCH");
  });

  it("7. rejects l= body-length tag fail-closed to prevent unsigned suffix injection", async () => {
    const { privateKey, publicKeyBase64 } = createTestKeyPair();
    const rawEml = buildSignedEmlForTesting({
      from: "OKX <notice@okx.com>",
      subject: "OKX Payout $300.00",
      bodyText: "Confirmed.\r\n",
      domain: "okx.com",
      selector: "k1",
      privateKey,
      extraDkimTags: "l=12",
    });

    const receipt = await verifyDkimEmail(rawEml, {
      resolveTxt: async () => [`v=DKIM1; p=${publicKeyBase64}`],
    });

    expect(receipt.verdict).toBe("UNVERIFIED");
    expect(receipt.reasonCode).toBe("DKIM_BODY_LENGTH_TAG_REJECTED");
  });

  it("8. handles hardened redaction (URL, bank last-4, greeting name), hideExcerpt, nested multipart, and multi-DKIM fallback", async () => {
    const { privateKey, publicKeyBase64 } = createTestKeyPair();
    const { privateKey: staleKey } = createTestKeyPair();
    const nestedBody = [
      "--outer",
      'Content-Type: multipart/alternative; boundary="inner"',
      "",
      "--inner",
      "Content-Type: text/plain; charset=UTF-8",
      "",
      "Hi John Doe,",
      "Your payout of $2,450.00 to bank ending in 4321 is complete.",
      "Receipt: https://dashboard.stripe.com/payouts/po_secret123",
      "--inner--",
      "--outer--",
      "",
    ].join("\r\n");

    const validEml = buildSignedEmlForTesting({
      from: "Stripe <support@stripe.com>",
      subject: "Payout sent: $2,450.00",
      bodyText: nestedBody,
      domain: "stripe.com",
      selector: "s-new",
      privateKey,
      canon: "relaxed/relaxed",
      contentType: 'multipart/mixed; boundary="outer"',
    });
    const staleSigLine = buildSignedEmlForTesting({
      from: "Stripe <support@stripe.com>",
      subject: "Payout sent: $2,450.00",
      bodyText: nestedBody,
      domain: "stripe.com",
      selector: "s-old",
      privateKey: staleKey,
      canon: "relaxed/relaxed",
      contentType: 'multipart/mixed; boundary="outer"',
    }).split("\r\n")[0];
    // Prepend stale trusted signature; verifier MUST fall through to s-new and VERIFY.
    const multiSigEml = `${staleSigLine}\r\n${validEml}`;

    const fullReceipt = await verifyDkimEmail(multiSigEml, {
      resolveTxt: async (fqdn) =>
        fqdn.startsWith("s-new.")
          ? [`v=DKIM1; p=${publicKeyBase64}`]
          : [],
    });
    expect(fullReceipt.verdict).toBe("VERIFIED");
    expect(fullReceipt.selector).toBe("s-new");
    expect(fullReceipt.extracted.detectedAmount).toBe("$2,450.00");
    expect(fullReceipt.extracted.redactedExcerpt).not.toContain("John Doe");
    expect(fullReceipt.extracted.redactedExcerpt).not.toContain("4321");
    expect(fullReceipt.extracted.redactedExcerpt).not.toContain("po_secret123");

    const hiddenReceipt = await verifyDkimEmail(multiSigEml, {
      hideExcerpt: true,
      resolveTxt: async (fqdn) =>
        fqdn.startsWith("s-new.")
          ? [`v=DKIM1; p=${publicKeyBase64}`]
          : [],
    });
    expect(hiddenReceipt.verdict).toBe("VERIFIED");
    expect(hiddenReceipt.extracted.redactedExcerpt).toBeNull();
  });

  it("9. redacts spaced and hyphenated payment card numbers (P1-3)", () => {
    const out = redactEmailPii(
      "Card 4242 4242 4242 4242 and backup 4242-4242-4242-4242 charged successfully."
    );
    expect(out).not.toContain("4242");
    expect(out).toBe("Card [redacted-card] and backup [redacted-card] charged successfully.");
  });
});
