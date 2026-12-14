import { describe, expect, it } from "vitest";
import {
  computeReceiptHash,
  evaluateClaim,
  extractOfficialFieldsFromText,
  normalizePair,
  type SourceVerificationInput,
} from "../src/lib/rule-engine";
import type { ClaimFields } from "../src/lib/schemas";

const BINANCE_CHR_SOURCE: SourceVerificationInput = {
  officialUrl:
    "https://www.binance.com/en/support/announcement/detail/4c79639f9d264dbfaa82f6b291d2e52a",
  domain: "www.binance.com",
  publishedUtc: "2025-12-10T03:00:00.000Z",
  title: "Notice of Removal of Spot Trading Pairs - 2025-12-12",
  bodyText:
    "Binance will remove and cease trading on the following spot trading pairs at 2025-12-12 03:00 (UTC): CHR/BTC, ENJ/BTC, HAEDAL/FDUSD, LISTA/BNB, POWR/BTC, PROVE/BNB, UMA/BTC, ZRX/BTC.",
  fetchedVia: "BINANCE_CMS_API",
};

const BASE_CLAIM: ClaimFields = {
  exchange: "Binance",
  asset: "CHR",
  pair: "CHR/BTC",
  scope: "SPECIFIC_PAIR",
  action: "PAIR_REMOVAL",
  effectiveDate: "2025-12-12",
  quote: "Binance will remove CHR/BTC spot trading pair on 2025-12-12.",
};

describe("deterministic rule engine", () => {
  it("verifies authentic Binance CHR/BTC pair removal notice", () => {
    const outcome = evaluateClaim(BASE_CLAIM, BINANCE_CHR_SOURCE);
    expect(outcome.verdict).toBe("VERIFIED");
    expect(outcome.officialClaim?.pair).toBe("CHR/BTC");
    expect(outcome.officialClaim?.action).toBe("PAIR_REMOVAL");
    expect(outcome.sourceProof?.decisiveClause).toContain("CHR/BTC");
  });

  it("refutes edited screenshot claiming CHR removed from all Spot pairs", () => {
    const editedClaim: ClaimFields = {
      ...BASE_CLAIM,
      pair: null,
      scope: "ALL_SPOT",
      action: "DELISTING",
      quote: "Binance will delist CHR from all Spot trading pairs.",
    };
    const outcome = evaluateClaim(editedClaim, BINANCE_CHR_SOURCE);
    expect(outcome.verdict).toBe("REFUTED");
    expect(
      outcome.fieldDiffs.some(
        (d) => d.field === "scope" && d.status === "MISMATCH"
      )
    ).toBe(true);
  });

  it("fails closed to UNVERIFIED when primary source is hidden or null", () => {
    const outcome = evaluateClaim(BASE_CLAIM, null);
    expect(outcome.verdict).toBe("UNVERIFIED");
    expect(outcome.sourceProof).toBeNull();
  });

  it("fails closed to UNVERIFIED when officialUrl is outside allowlist", () => {
    const spoofedSource: SourceVerificationInput = {
      ...BINANCE_CHR_SOURCE,
      officialUrl: "https://mirror.evil-news.example/binance-chr",
    };
    const outcome = evaluateClaim(BASE_CLAIM, spoofedSource);
    expect(outcome.verdict).toBe("UNVERIFIED");
  });

  it("refutes action contradiction (LISTING claimed vs official PAIR_REMOVAL)", () => {
    const flippedAction: ClaimFields = {
      ...BASE_CLAIM,
      action: "LISTING",
    };
    const outcome = evaluateClaim(flippedAction, BINANCE_CHR_SOURCE);
    expect(outcome.verdict).toBe("REFUTED");
    expect(
      outcome.fieldDiffs.some(
        (d) => d.field === "action" && d.status === "MISMATCH"
      )
    ).toBe(true);
  });

  it("refutes date shift (2025-12-20 vs official 2025-12-12)", () => {
    const shiftedDate: ClaimFields = {
      ...BASE_CLAIM,
      effectiveDate: "2025-12-20",
    };
    const outcome = evaluateClaim(shiftedDate, BINANCE_CHR_SOURCE);
    expect(outcome.verdict).toBe("REFUTED");
    expect(
      outcome.fieldDiffs.some(
        (d) => d.field === "effectiveDate" && d.status === "MISMATCH"
      )
    ).toBe(true);
  });

  it("refutes pair mismatch when claimed pair is absent from official list", () => {
    const wrongPair: ClaimFields = {
      ...BASE_CLAIM,
      pair: "CHR/USDT",
    };
    const outcome = evaluateClaim(wrongPair, BINANCE_CHR_SOURCE);
    expect(outcome.verdict).toBe("REFUTED");
  });

  it("supports zero-call interactive OCR-edit recalculation", () => {
    const verified = evaluateClaim(BASE_CLAIM, BINANCE_CHR_SOURCE);
    const edited = evaluateClaim(
      { ...BASE_CLAIM, scope: "ALL_SPOT", pair: null },
      BINANCE_CHR_SOURCE
    );
    expect(verified.verdict).toBe("VERIFIED");
    expect(edited.verdict).toBe("REFUTED");
  });

  it("normalizes pairs and produces deterministic SHA-256 hashes regardless of key order", () => {
    expect(normalizePair("chr_btc")).toBe("CHR/BTC");
    const h1 = computeReceiptHash({ b: 2, a: { y: 1, x: 0 } });
    const h2 = computeReceiptHash({ a: { x: 0, y: 1 }, b: 2 });
    expect(h1).toBe(h2);
    expect(h1).toMatch(/^[a-f0-9]{64}$/);
  });

  it("extracts official fields cleanly from announcement body", () => {
    const parsed = extractOfficialFieldsFromText(BINANCE_CHR_SOURCE, "CHR");
    expect(parsed.officialClaim.exchange).toBe("BINANCE");
    expect(parsed.officialClaim.asset).toBe("CHR");
    expect(parsed.officialClaim.pair).toBe("CHR/BTC");
    expect(parsed.officialClaim.effectiveDate).toBe("2025-12-12");
  });

  it("verifies HAEDAL/FDUSD and refutes HAEDAL/USDC against full 8-pair Binance notice", () => {
    const haedalFdusd = evaluateClaim(
      { ...BASE_CLAIM, asset: "HAEDAL", pair: "HAEDAL/FDUSD" },
      BINANCE_CHR_SOURCE
    );
    expect(haedalFdusd.verdict).toBe("VERIFIED");

    const haedalUsdc = evaluateClaim(
      { ...BASE_CLAIM, asset: "HAEDAL", pair: "HAEDAL/USDC" },
      BINANCE_CHR_SOURCE
    );
    expect(haedalUsdc.verdict).toBe("REFUTED");
  });

  it("fails closed to UNVERIFIED when claimed effectiveDate is missing (null)", () => {
    const missingDate = evaluateClaim(
      { ...BASE_CLAIM, effectiveDate: null },
      BINANCE_CHR_SOURCE
    );
    expect(missingDate.verdict).toBe("UNVERIFIED");
    expect(missingDate.verdictReason).not.toContain("effective date all match");
  });
});
