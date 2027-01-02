import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { isPrimaryAnnouncementPathOnAllowlistedHost } from "../src/lib/allowlist";
import {
  computeReceiptHash,
  detectClaimMarketClass,
  evaluateClaim,
  extractDateFromText,
  extractOfficialFieldsFromText,
  isPayoutOrPrivateRevenueClaim,
  normalizePair,
  parseClaimPairs,
  textMatchesAssetToken,
  type SourceVerificationInput,
} from "../src/lib/rule-engine";
import { parseChutesClaimJson } from "../src/lib/subnets/sn64-chutes";
import { buildVerifiedFieldsHeadline } from "../src/components/RefractBrand";
import type { ClaimFields, ProofReceipt } from "../src/lib/schemas";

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

  it("fails closed to UNVERIFIED when claimed asset does not match base asset of claimed pair (CHR + ENJ/BTC)", () => {
    const mismatchedBase = evaluateClaim(
      { ...BASE_CLAIM, asset: "CHR", pair: "ENJ/BTC", pairs: ["ENJ/BTC"] },
      BINANCE_CHR_SOURCE
    );
    expect(mismatchedBase.verdict).toBe("UNVERIFIED");
    expect(
      mismatchedBase.fieldDiffs.some(
        (d) => d.field === "asset" && d.status === "MISMATCH"
      )
    ).toBe(true);
  });

  it("refutes quote-currency misclaim (BTC + CHR/BTC -> BTC is quote only)", () => {
    const quoteMisclaim = evaluateClaim(
      { ...BASE_CLAIM, asset: "BTC", pair: "CHR/BTC", pairs: ["CHR/BTC"] },
      BINANCE_CHR_SOURCE
    );
    expect(quoteMisclaim.verdict).toBe("REFUTED");
    expect(quoteMisclaim.verdictReason).toContain("quote currency");
  });

  it("fails closed to UNVERIFIED when SPECIFIC_PAIR is missing any valid pair (pair=null)", () => {
    const missingPair = evaluateClaim(
      { ...BASE_CLAIM, scope: "SPECIFIC_PAIR", pair: null, pairs: [] },
      BINANCE_CHR_SOURCE
    );
    expect(missingPair.verdict).toBe("UNVERIFIED");
    expect(missingPair.verdictReason).toContain(
      "requires at least one valid trading pair"
    );
    expect(
      missingPair.fieldDiffs.some(
        (d) => d.field === "pair" && d.status === "MISSING"
      )
    ).toBe(true);
  });

  it("refutes partial multi-pair forgery (CHR/BTC, ETH/BTC) and marks absent pair MISMATCH", () => {
    const multiFake = evaluateClaim(
      { ...BASE_CLAIM, asset: "CHR", pair: "CHR/BTC, ETH/BTC" },
      BINANCE_CHR_SOURCE
    );
    expect(multiFake.verdict).toBe("REFUTED");
    expect(multiFake.verdictReason).toContain("ETH/BTC");
    expect(
      multiFake.fieldDiffs.some(
        (d) => d.field === "pair" && d.claimedValue === "CHR/BTC" && d.status === "MATCH"
      )
    ).toBe(true);
    expect(
      multiFake.fieldDiffs.some(
        (d) => d.field === "pair" && d.claimedValue === "ETH/BTC" && d.status === "MISMATCH"
      )
    ).toBe(true);
  });

  it("evaluates parseChutesClaimJson multi-pair output: refutes LISTA/BNB+PROVE/USDC and verifies LISTA/BNB+PROVE/BNB", () => {
    const validParsed = parseChutesClaimJson(
      JSON.stringify({
        exchange: "BINANCE",
        asset: "LISTA",
        pair: "LISTA/BNB",
        pairs: ["LISTA/BNB", "PROVE/BNB"],
        scope: "SPECIFIC_PAIR",
        action: "PAIR_REMOVAL",
        effectiveDate: "2025-12-12",
        quote: "Binance will remove LISTA/BNB and PROVE/BNB on 2025-12-12.",
      }),
      "fallback"
    );
    const validOutcome = evaluateClaim(validParsed, BINANCE_CHR_SOURCE);
    expect(validOutcome.verdict).toBe("VERIFIED");
    expect(
      validOutcome.fieldDiffs.filter((d) => d.field === "pair" && d.status === "MATCH")
    ).toHaveLength(2);

    const forgedParsed = parseChutesClaimJson(
      JSON.stringify({
        exchange: "BINANCE",
        asset: "LISTA",
        pair: "LISTA/BNB",
        pairs: ["LISTA/BNB", "PROVE/USDC"],
        scope: "SPECIFIC_PAIR",
        action: "PAIR_REMOVAL",
        effectiveDate: "2025-12-12",
        quote: "Binance will remove LISTA/BNB and PROVE/USDC on 2025-12-12.",
      }),
      "fallback"
    );
    const forgedOutcome = evaluateClaim(forgedParsed, BINANCE_CHR_SOURCE);
    expect(forgedOutcome.verdict).toBe("REFUTED");
    expect(forgedOutcome.verdictReason).toContain("PROVE/USDC");
    expect(
      forgedOutcome.fieldDiffs.some(
        (d) => d.field === "pair" && d.claimedValue === "PROVE/USDC" && d.status === "MISMATCH"
      )
    ).toBe(true);
    expect(parseClaimPairs("CHR/BTC, ETH/BTC").validPairs).toEqual(["CHR/BTC", "ETH/BTC"]);
  });

  it("never falls back to publishedUtc when source lacks an explicit effective date", () => {
    const syntheticNoDateSource: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/4c79639f9d264dbfaa82f6b291d2e52a",
      domain: "www.binance.com",
      publishedUtc: "2025-12-10T03:00:00.000Z",
      title: "Notice of Removal of Spot Trading Pairs",
      bodyText:
        "Binance will remove and cease trading on the following spot trading pairs: CHR/BTC.",
      fetchedVia: "BINANCE_CMS_API",
    };
    const outcome = evaluateClaim(
      { ...BASE_CLAIM, effectiveDate: "2025-12-10" },
      syntheticNoDateSource
    );
    expect(outcome.officialClaim?.effectiveDate).toBeNull();
    expect(outcome.verdict).toBe("UNVERIFIED");

    // Control check: real Binance notice (effective 2025-12-12, published 2025-12-10)
    const realNoticePubDateClaim = evaluateClaim(
      { ...BASE_CLAIM, effectiveDate: "2025-12-10" },
      BINANCE_CHR_SOURCE
    );
    expect(realNoticePubDateClaim.verdict).toBe("REFUTED");
    const realNoticeEffDateClaim = evaluateClaim(BASE_CLAIM, BINANCE_CHR_SOURCE);
    expect(realNoticeEffDateClaim.verdict).toBe("VERIFIED");
  });

  it("ignores footer signature dates (May FAIL A) and inline publish dates (May FAIL B)", () => {
    const signatureDateOnlySource: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/4c79639f9d264dbfaa82f6b291d2e52a",
      domain: "www.binance.com",
      publishedUtc: "2025-12-10T03:00:00.000Z",
      title: "Notice of Removal of Spot Trading Pairs",
      bodyText:
        "Binance will remove and cease trading on the following spot trading pairs: CHR/BTC Binance Team 2025-12-10",
      fetchedVia: "BINANCE_CMS_API",
    };
    const failA = evaluateClaim(
      { ...BASE_CLAIM, effectiveDate: "2025-12-10" },
      signatureDateOnlySource
    );
    expect(failA.officialClaim?.effectiveDate).toBeNull();
    expect(failA.verdict).toBe("UNVERIFIED");

    const inlinePublishedSource: SourceVerificationInput = {
      ...BINANCE_CHR_SOURCE,
      bodyText: `Published on 2025-12-10. ${BINANCE_CHR_SOURCE.bodyText}`,
    };
    const failB = evaluateClaim(
      { ...BASE_CLAIM, effectiveDate: "2025-12-10" },
      inlinePublishedSource
    );
    expect(failB.officialClaim?.effectiveDate).toBe("2025-12-12");
    expect(failB.verdict).toBe("REFUTED");
  });

  it("fails closed to UNVERIFIED when claimed scope is UNKNOWN (August P2 #1)", () => {
    const unknownScope = evaluateClaim(
      { ...BASE_CLAIM, scope: "UNKNOWN" },
      BINANCE_CHR_SOURCE
    );
    expect(unknownScope.verdict).toBe("UNVERIFIED");
  });

  it("refutes unlisted pairs mentioned inside claimed quote (August P2 #2)", () => {
    const quoteForgedPair = evaluateClaim(
      {
        ...BASE_CLAIM,
        pair: "CHR/BTC",
        pairs: ["CHR/BTC"],
        quote: "Binance will remove CHR/BTC and ETH/BTC on 2025-12-12.",
      },
      BINANCE_CHR_SOURCE
    );
    expect(quoteForgedPair.verdict).toBe("REFUTED");
    expect(quoteForgedPair.verdictReason).toContain("ETH/BTC");
    expect(
      quoteForgedPair.fieldDiffs.some(
        (d) =>
          d.field === "pair" &&
          d.claimedValue === "ETH/BTC" &&
          d.status === "MISMATCH"
      )
    ).toBe(true);
  });

  it("supports Binance Futures perpetual launches without misclassifying automatic settlement as REGULATORY_ACTION", () => {
    const futuresSource: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/2d89a5966b174a2689ab2c2a15db1757",
      domain: "www.binance.com",
      publishedUtc: "2026-11-11T08:00:00.000Z",
      title: "Binance Futures Will Launch USDⓈ-Margined HYPEUSDC Perpetual Contract (2026-11-16)",
      bodyText:
        "Binance Futures will launch HYPEUSDC Perpetual Contract at 2026-11-16 08:30 (UTC). Automatic settlement rules apply.",
      fetchedVia: "BINANCE_CMS_API",
    };

    const outcome = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "HYPE",
        pair: null,
        scope: "ALL_FUTURES",
        action: "LISTING",
        effectiveDate: "2026-11-16",
        quote: "Binance Futures will launch HYPEUSDC Perpetual Contract on 2026-11-16.",
      },
      futuresSource
    );
    expect(outcome.verdict).toBe("VERIFIED");
    expect(outcome.officialClaim?.action).toBe("LISTING");
    expect(outcome.officialClaim?.scope).toBe("ALL_FUTURES");
  });

  it("verifies SEC/CFTC regulatory notices with English dates while refusing tampered dates", () => {
    const secSource: SourceVerificationInput = {
      officialUrl:
        "https://www.sec.gov/newsroom/press-releases/2026-100-sec-proposal-custody-crypto-assets",
      domain: "www.sec.gov",
      publishedUtc: null,
      title: "SEC Proposal Would Address Custody of Crypto Assets",
      bodyText:
        "WASHINGTON — Oct. 1, 2026 — The Securities and Exchange Commission today proposed rules for digital assets custody.",
      fetchedVia: "DIRECT_HTML",
    };

    const valid = evaluateClaim(
      {
        exchange: "SEC",
        asset: "CRYPTO",
        pair: null,
        scope: "PLATFORM_WIDE",
        action: "REGULATORY_ACTION",
        effectiveDate: "2026-10-01",
        quote: "SEC proposed rules for digital assets custody on Oct 1, 2026.",
      },
      secSource
    );
    expect(valid.verdict).toBe("VERIFIED");

    const tamperedDate = evaluateClaim(
      {
        exchange: "SEC",
        asset: "CRYPTO",
        pair: null,
        scope: "PLATFORM_WIDE",
        action: "REGULATORY_ACTION",
        effectiveDate: "2026-10-08",
        quote: "SEC proposed rules for digital assets custody on Oct 8, 2026.",
      },
      secSource
    );
    expect(tamperedDate.verdict).toBe("REFUTED");
  });

  it("verifies full token DELISTING announcements and spaced OKX spot pairs", () => {
    const delistAllSpot: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/290a660c0b2e4e888c582cd29ecf9ecc",
      domain: "www.binance.com",
      publishedUtc: "2026-10-14T03:00:00.000Z",
      title: "Binance Will Delist EPIC, QUICK on 2026-10-28",
      bodyText:
        "Based on our most recent reviews, we have decided to delist and cease trading on all spot trading pairs for the following token(s) at 2026-10-28 03:00 (UTC): Epic Chain (EPIC), QuickSwap (QUICK).",
      fetchedVia: "BINANCE_CMS_API",
    };

    const epicRes = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "EPIC",
        pair: null,
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2026-10-28",
        quote: "Binance Will Delist EPIC, QUICK on 2026-10-28",
      },
      delistAllSpot
    );
    expect(epicRes.verdict).toBe("VERIFIED");

    const fapiNoiseFutures: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/5ef55cf8358e4a48b2512a156e89c8e5",
      domain: "www.binance.com",
      publishedUtc: "2026-10-25T08:00:00.000Z",
      title: "Binance Futures Will Launch USDⓈ-Margined PREDICTUSDT Perpetual Contract Pre-Market Trading (2026-10-25)",
      bodyText:
        "Binance Futures will launch PREDICTUSDT Perpetual Contract at 2026-10-25 08:15 (UTC). Please refer to GET /fapi/v1/exchangeInfo and/or the margin schedule for details.",
      fetchedVia: "BINANCE_CMS_API",
    };

    const predictRes = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "PREDICT",
        pair: "PREDICT/USDT",
        pairs: ["PREDICT/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-10-25",
        quote: "Binance Futures will launch PREDICTUSDT Perpetual Contract on 2026-10-25.",
      },
      fapiNoiseFutures
    );
    expect(predictRes.verdict).toBe("VERIFIED");
    expect(predictRes.officialClaim?.pairs).not.toContain("GET/FAPI");
    expect(predictRes.officialClaim?.pairs).not.toContain("AND/OR");
  });

  it("handles v2.1 deposit schedule dates, multi-pair base check, slashless spot pairs, and quote-bait text", () => {
    const bybitUsdgSource: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/bybit-to-list-global-dollar-usdg-on-spot--art30e6f8900672/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-14T13:00:00.000Z",
      title: "Bybit to List Global Dollar (USDG) on Spot",
      bodyText:
        "USDG Deposits: Open starting Dec 13, 2026, 10AM UTC USDG Withdrawals: Open starting Dec 15, 2026, 10AM UTC New Spot Trading Pairs and Listing Times: USDG/USDT Dec 14, 2026, 1:00 PM UTC BTC/USDG Dec 14, 2026, 1:30 PM UTC ETH/USDG Dec 14, 2026, 2:00 PM UTC HYPE/USDG Dec 14, 2026, 2:30 PM UTC",
      fetchedVia: "DIRECT_HTML",
    };

    const usdgVerified = evaluateClaim(
      {
        exchange: "BYBIT",
        asset: "USDG",
        pair: "USDG/USDT",
        pairs: ["USDG/USDT", "BTC/USDG", "ETH/USDG", "HYPE/USDG"],
        scope: "FULL_ASSET",
        action: "LISTING",
        effectiveDate: "2026-12-14",
        quote: "Bybit to list Global Dollar USDG on Spot starting Dec 14, 2026.",
      },
      bybitUsdgSource
    );
    expect(usdgVerified.verdict).toBe("VERIFIED");
    expect(usdgVerified.officialClaim?.effectiveDate).toBe("2026-12-14");

    const bybit4TokSource: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/bybit-to-delist-4-token-s-on-dec-23-2026--art4a45e4ca63db/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-16T08:00:03.000Z",
      title: "Bybit to Delist 4 Token(s) on Dec 23, 2026",
      bodyText:
        "Delisted tokens: A8,ZKJ,SD,SATS Delisted trading pairs: A8USDT,ZKJUSDT,SDUSDT,SATSUSDT Spot: Trading will end after Dec 23, 2026, 8:00AM UTC.",
      fetchedVia: "DIRECT_HTML",
    };
    const bybit4Tok = evaluateClaim(
      {
        exchange: "BYBIT",
        asset: "A8",
        pair: "A8/USDT",
        pairs: ["A8/USDT", "ZKJ/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-23",
        quote: "Bybit will delist A8USDT and ZKJUSDT after Dec 23, 2026.",
      },
      bybit4TokSource
    );
    expect(bybit4Tok.verdict).toBe("VERIFIED");

    const binanceCeloSource: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/e0102fa4cb604541bfe9451c9c4c9e83",
      domain: "www.binance.com",
      publishedUtc: "2026-12-16T05:00:18.635Z",
      title: "Notice of Removal of Spot Trading Pairs - 2026-12-18",
      bodyText:
        "Binance will remove and cease trading on the following spot trading pairs: At 2026-12-18 03:00 (UTC) : CELO/TRY and OPEN/BNB",
      fetchedVia: "BINANCE_CMS_API",
    };

    const multiBaseOk = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "OPEN",
        pair: "CELO/TRY",
        pairs: ["CELO/TRY", "OPEN/BNB"],
        scope: "SPECIFIC_PAIR",
        action: "PAIR_REMOVAL",
        effectiveDate: "2026-12-18",
        quote: "Binance will remove CELO/TRY and OPEN/BNB at 2026-12-18 03:00 UTC.",
      },
      binanceCeloSource
    );
    expect(multiBaseOk.verdict).toBe("VERIFIED");

    const quoteBaitRefuted = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "CELO",
        pair: "CELO/TRY",
        pairs: ["CELO/TRY"],
        scope: "SPECIFIC_PAIR",
        action: "PAIR_REMOVAL",
        effectiveDate: "2026-12-18",
        quote: "Binance will delist TRY from spot pair CELO/TRY on 2026-12-18.",
      },
      binanceCeloSource
    );
    expect(quoteBaitRefuted.verdict).toBe("REFUTED");
    expect(quoteBaitRefuted.verdictReason).toContain("TRY");
    expect(quoteBaitRefuted.verdictReason).toContain("quote currency");

    const pnutOcrSpacingSource: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/22be6a6edc4a482987fb477e2d33b6da",
      domain: "www.binance.com",
      publishedUtc: "2026-12-15T17:13:02.561Z",
      title: "Binance Will Delist PNUT on 2026-12-16",
      bodyText:
        "Binance has decided to delist and cease trading on all spot trading pairs for Peanut the Squirrel (PNUT) at 2026-12-16 12:00 (UTC).",
      fetchedVia: "BINANCE_CMS_API",
    };
    const spacedAsset = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "PNU T",
        pair: null,
        scope: "ALL_SPOT",
        action: "DELISTING",
        effectiveDate: "2026-12-16",
        quote: "Binance will delist PNUT on 2026-12-16.",
      },
      pnutOcrSpacingSource
    );
    expect(spacedAsset.verdict).toBe("VERIFIED");

    // Engine v3: Bybit PNUTPERP suffix matches claimed PNUT/PERP contract cleanly
    const bybitPnutPerpSource: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/delisting-of-pnutusdt-perpetual-contract--arteeba965f7836/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-16T09:03:04.000Z",
      title: "Delisting of PNUTUSDT, PNUTPERP USDC Perpetual Contract",
      bodyText:
        "Bybit will be delisting the PNUTUSDT, PNUTPERP USDC Perpetual Contract at Dec 17, 2026, 9:00AM UTC.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    const pnutPerpResult = evaluateClaim(
      {
        exchange: "BYBIT",
        asset: "PNUT",
        pair: "PNUTPERP",
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-17",
        quote: "Bybit will be delisting PNUTPERP Perpetual Contract at Dec 17, 2026.",
      },
      bybitPnutPerpSource
    );
    expect(pnutPerpResult.verdict).toBe("VERIFIED");

    // Engine v3: Unrelated risk-limit adjustment notice must fail closed UNVERIFIED, never REFUTED
    const unrelatedRiskLimitSource: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/risk-limit-adjustment-for-selected-perpetual-contracts-lynusdt-agiusdt-oct-15-2026--art83f2aa1db186/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-10-14T10:00:00.000Z",
      title: "Risk Limit Adjustment for Selected Perpetual Contracts (LYNUSDT, AGIUSDT)",
      bodyText:
        "Bybit will adjust risk limit tiers for LYNUSDT perpetual contract effective Oct 15, 2026.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    const unrelatedRiskRes = evaluateClaim(
      {
        exchange: "BYBIT",
        asset: "LYN",
        pair: "LYN/USDT",
        scope: "ALL_FUTURES",
        action: "DELISTING",
        effectiveDate: "2026-12-17",
        quote: "Bybit will delist LYNUSDT Perpetual Contract at Dec 17, 2026.",
      },
      unrelatedRiskLimitSource
    );
    expect(unrelatedRiskRes.verdict).toBe("UNVERIFIED");

    // Engine v3.1: OKX 'to list' phrasing & Binance Margin FULL_ASSET parsing without ALL_FUTURES bleed
    const okxMetaSource: SourceVerificationInput = {
      officialUrl: "https://www.okx.com/help/okx-to-list-exchange-os-perpetual-futures-for-meta-mags",
      domain: "www.okx.com",
      publishedUtc: "2026-12-16T08:00:00.000Z",
      title: "OKX to list Exchange OS perpetual futures for META, MAGS",
      bodyText:
        "The following contracts will be opened for trading on 07:15 UTC December 17, 2026. META/USD",
      fetchedVia: "NEXT_DATA_JSON",
    };
    const okxMetaRes = evaluateClaim(
      {
        exchange: "OKX",
        asset: "META",
        pair: "META/USD",
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-12-17",
        quote: "OKX will list META/USD perpetual futures on Dec 17, 2026.",
      },
      okxMetaSource
    );
    expect(okxMetaRes.verdict).toBe("VERIFIED");

    const binanceMarginSource: SourceVerificationInput = {
      officialUrl: "https://www.binance.com/en/support/announcement/detail/2f39c62edfab485c8b9127b7ea4d14a9",
      domain: "www.binance.com",
      publishedUtc: "2026-12-15T11:45:14.987Z",
      title: "Binance Margin Will Delist PNUT on 2026-12-16",
      bodyText:
        "Binance Margin will delist Peanut the Squirrel (PNUT) from Cross, Isolated, and Portfolio Margin at 2026-12-16 10:00 (UTC).",
      fetchedVia: "BINANCE_CMS_API",
    };
    const marginParsed = extractOfficialFieldsFromText(binanceMarginSource);
    expect(marginParsed.officialClaim.action).toBe("DELISTING");
    expect(marginParsed.officialClaim.scope).toBe("FULL_ASSET");
    expect(marginParsed.officialClaim.asset).toBe("PNUT");
  });

  it("handles v3.2 multi-asset claims, case-sensitive ticker checks, SEC domain priority, and non-announcement market/topic guards", () => {
    const okxMultiAsset: SourceVerificationInput = {
      officialUrl: "https://www.okx.com/help/okx-to-list-exchange-os-perpetual-futures-for-meta-mags",
      domain: "www.okx.com",
      publishedUtc: "2026-12-16T08:00:00.000Z",
      title: "OKX to list Exchange OS perpetual futures for META, MAGS",
      bodyText:
        "The following contracts will be opened for trading on December 17, 2026 at 07:15 UTC: META/USD, MAGS/USD.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    const multiAssetOutcome = evaluateClaim(
      {
        exchange: "OKX",
        asset: "META, MAGS",
        pair: "META/USD",
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-12-17",
        quote: "OKX will list META/USD perpetual futures on Dec 17, 2026.",
      },
      okxMultiAsset
    );
    expect(multiAssetOutcome.verdict).toBe("VERIFIED");

    // Lowercase English word "core" in unrelated notice must NOT match uppercase asset CORE -> UNVERIFIED, never REFUTED
    const unrelatedPnutNotice: SourceVerificationInput = {
      officialUrl: "https://www.okx.com/help/okx-to-delist-perpetual-futures-for-pnutusdt",
      domain: "www.okx.com",
      publishedUtc: "2026-12-10T08:00:00.000Z",
      title: "OKX to delist perpetual futures for PNUTUSDT",
      bodyText:
        "At the core of our risk management policy, OKX will delist PNUT/USDT perpetual futures on Dec 10, 2026.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    const coreMarginMiss = evaluateClaim(
      {
        exchange: "OKX",
        asset: "CORE",
        pair: "CORE/USDT",
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-18",
        quote: "OKX will delist CORE/USDT margin trading pair on Dec 18, 2026.",
      },
      unrelatedPnutNotice
    );
    expect(coreMarginMiss.verdict).toBe("UNVERIFIED");

    // Non-announcement OKX /markets/index/* and SEC /featured-topics/* must fail closed UNVERIFIED
    const marketIndexRes = evaluateClaim(
      {
        exchange: "OKX",
        asset: "META",
        pair: "META/USD",
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-12-22",
        quote: "OKX will list META/USD on Dec 22, 2026.",
      },
      {
        ...okxMultiAsset,
        officialUrl: "https://www.okx.com/markets/index/meta-usd",
      }
    );
    expect(marketIndexRes.verdict).toBe("UNVERIFIED");

    const secTopicRes = evaluateClaim(
      {
        exchange: "SEC",
        asset: "CRYPTO",
        pair: null,
        scope: "PLATFORM_WIDE",
        action: "REGULATORY_ACTION",
        effectiveDate: "2026-12-16",
        quote: "SEC issues new digital asset enforcement release.",
      },
      {
        officialUrl: "https://www.sec.gov/featured-topics/crypto-task-force/cryptosec",
        domain: "www.sec.gov",
        publishedUtc: null,
        title: "Crypto Task Force Overview",
        bodyText: "Exchange listing and trading framework discussions.",
        fetchedVia: "DIRECT_HTML",
      }
    );
    expect(secTopicRes.verdict).toBe("UNVERIFIED");

    // Official SEC press release mentioning "listing" must stay REGULATORY_ACTION
    const secPressWithListingWord = extractOfficialFieldsFromText({
      officialUrl: "https://www.sec.gov/newsroom/press-releases/2026-140-sec-crypto-rule",
      domain: "www.sec.gov",
      publishedUtc: null,
      title: "SEC Issues Statement on Digital Asset Disclosure",
      bodyText: "WASHINGTON - Dec. 15, 2026 - The SEC staff issued guidance mentioning token listing criteria.",
      fetchedVia: "DIRECT_HTML",
    });
    expect(secPressWithListingWord.officialClaim.action).toBe("REGULATORY_ACTION");
  });

  it("matches OKX camelCase equity tickers and concatenated pair bases while rejecting FAQ hubs and English prose collisions", () => {
    expect(isPrimaryAnnouncementPathOnAllowlistedHost("https://www.okx.com/help/x-layer-faq")).toBe(false);
    expect(isPrimaryAnnouncementPathOnAllowlistedHost("https://www.okx.com/en-us/help/wallet-faq/overview")).toBe(false);
    expect(
      isPrimaryAnnouncementPathOnAllowlistedHost(
        "https://www.okx.com/help/okx-to-list-perpetual-futures-for-xko-xpltr-and-xcsco"
      )
    ).toBe(true);

    expect(textMatchesAssetToken("OKX will list xKO/USDC perpetual futures.", "XKO")).toBe(true);
    expect(textMatchesAssetToken("OKX will list xBRKB perpetual futures.", "XBRKB")).toBe(true);
    expect(textMatchesAssetToken("OKX will list xKO/USDC perpetual futures.", "KO")).toBe(false);
    expect(textMatchesAssetToken("OKX will list KO/USDC perpetual futures.", "XKO")).toBe(false);
    expect(textMatchesAssetToken("Bybit will list BILIUSDT and YINNUSDT.", "BILI")).toBe(true);
    expect(textMatchesAssetToken("Bybit will list BILIUSDT and YINNUSDT.", "USDT")).toBe(false);
    expect(textMatchesAssetToken("Published on Nov 25, 2026 in general update.", "ON")).toBe(false);
    expect(textMatchesAssetToken("OKX will list ALLO/USDT perpetual futures.", "ALL")).toBe(false);
  });

  it("fails closed to UNVERIFIED on 1-char OCR ambiguity (BILL/BILI) without relaxing to VERIFIED, while keeping forged pairs REFUTED", () => {
    const okxBiliSource: SourceVerificationInput = {
      officialUrl:
        "https://www.okx.com/help/okx-to-list-tradfi-perpetual-futures-for-ilmn-dis-bili-and-li",
      domain: "www.okx.com",
      publishedUtc: "2026-11-30T07:00:13.848Z",
      title: "OKX to list TradFi perpetual futures for ILMN, DIS, BILI and LI",
      bodyText:
        "OKX will enable ILMN /USDT, DIS /USDT, BILI /USDT, and LI /USDT perpetual futures from 09:30 UTC on Nov 30, 2026.",
      fetchedVia: "NEXT_DATA_JSON",
    };

    const ocrSlipOutcome = evaluateClaim(
      {
        exchange: "OKX",
        asset: "ILMN",
        pair: "ILMN/USDT",
        pairs: ["ILMN/USDT", "DIS/USDT", "BILL/USDT", "LI/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-11-30",
        quote: "OKX to list ILMN/USDT, DIS/USDT, BILL/USDT, LI/USDT on 2026-11-30.",
      },
      okxBiliSource
    );
    expect(ocrSlipOutcome.verdict).toBe("UNVERIFIED");
    expect(ocrSlipOutcome.verdictReason).toContain("OCR ambiguity");

    // Single-asset 1-char edit tamper must NEVER yield VERIFIED
    const singleCharTamper = evaluateClaim(
      {
        exchange: "OKX",
        asset: "BILL",
        pair: "BILL/USDT",
        pairs: ["BILL/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-11-30",
        quote: "OKX to list BILL/USDT on 2026-11-30.",
      },
      okxBiliSource
    );
    expect(singleCharTamper.verdict).toBe("UNVERIFIED");
    expect(singleCharTamper.verdict).not.toBe("VERIFIED");

    // Multi-char non-existent pair remains REFUTED
    const forgedPair = evaluateClaim(
      {
        exchange: "OKX",
        asset: "ILMN",
        pair: "ILMN/USDT",
        pairs: ["ILMN/USDT", "DOGE/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-11-30",
        quote: "OKX to list ILMN/USDT, DOGE/USDT on 2026-11-30.",
      },
      okxBiliSource
    );
    expect(forgedPair.verdict).toBe("REFUTED");

    // Scope inflation remains REFUTED
    const scopeInflation = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "CHR",
        pair: null,
        scope: "ALL_SPOT",
        action: "DELISTING",
        effectiveDate: "2025-12-12",
        quote: "Binance will delist CHR from all spot pairs on 2025-12-12.",
      },
      BINANCE_CHR_SOURCE
    );
    expect(scopeInflation.verdict).toBe("REFUTED");
  });

  it("extracts effectiveDate from 'Spot trading opens:' phrasing beyond 600 chars while keeping undated notices UNVERIFIED", () => {
    const padding = "Tokenized equity framework disclosures apply to eligible regions. ".repeat(12);
    const okxSpotOpens: SourceVerificationInput = {
      officialUrl:
        "https://www.okx.com/help/okx-to-list-unified-tokenized-stocks-xkuaishou-xbili-and-more-for-spot-trading",
      domain: "www.okx.com",
      publishedUtc: "2026-12-16T09:00:23.858Z",
      title: "OKX to list Unified Tokenized Stocks xKUAISHOU, xBILI and more for spot trading",
      bodyText: `OKX to list Unified Tokenized Stocks xKUAISHOU, xBILI and more for spot trading Published on Dec 16, 2026 6 min read This is a general update. ${padding} Listing timeline: xKUAISHOU/USDT Pre-open: 6:00 - 7:00 UTC, Dec 17, 2026 Spot trading opens: 7:00 UTC, Dec 17, 2026 Withdrawals open: 9:00 UTC, Dec 17, 2026.`,
      fetchedVia: "NEXT_DATA_JSON",
    };

    const verifiedOkx = evaluateClaim(
      {
        exchange: "OKX",
        asset: "XKUAISHOU",
        pair: "XKUAISHOU/USDT",
        pairs: ["XKUAISHOU/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-12-17",
        quote: "OKX will open Spot trading for xKUAISHOU/USDT on Dec 17, 2026.",
      },
      okxSpotOpens
    );
    expect(verifiedOkx.officialClaim?.effectiveDate).toBe("2026-12-17");
    expect(verifiedOkx.verdict).toBe("VERIFIED");

    // M9 invariant preserved: notices without an effective date in body never fall back to publishedUtc
    const undatedBybit: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/new-listing-xpdusdt-tradfi-perpetual-contract-with-up-to-100x-leverage--art53f2abe92016/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-15T12:39:30.000Z",
      title: "New listing: XPDUSDT TradFi Perpetual Contract, with up to 100x leverage",
      bodyText:
        "Bybit has listed the XPDUSDT TradFi Perpetual Contract. Trading is now open with up to 100x leverage.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    const undatedRes = evaluateClaim(
      {
        exchange: "BYBIT",
        asset: "XPD",
        pair: "XPD/USDT",
        pairs: ["XPD/USDT"],
        scope: "ALL_FUTURES",
        action: "LISTING",
        effectiveDate: "2026-12-15",
        quote: "Bybit listed XPDUSDT Perpetual Contract on Dec 15, 2026.",
      },
      undatedBybit
    );
    expect(undatedRes.officialClaim?.effectiveDate).toBeNull();
    expect(undatedRes.verdict).toBe("UNVERIFIED");
  });

  it("enforces v3.5 evidence identity gates before REFUTED (spot vs perp, quote-bait wrong doc, >365d historical notice, and multi-asset basket)", () => {
    const pnutPerpNotice: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/delisting-of-pnutusdt-perpetual-contract--arteeba965f7836/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-10T00:00:00.000Z",
      title: "Delisting of PNUTUSDT Perpetual Contract",
      bodyText:
        "Bybit will delist the PNUTUSDT Perpetual Contract on Dec 17, 2026, at 9:00AM UTC.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    const pnutSpotClaim = evaluateClaim(
      {
        exchange: "BYBIT",
        asset: "PNUT",
        pair: "PNUT/USDT",
        pairs: ["PNUT/USDT"],
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2026-12-24",
        quote: "BYBIT will delist PNUT/USDT (spot trading) effective 2026-12-24.",
      },
      pnutPerpNotice
    );
    expect(pnutSpotClaim.verdict).toBe("UNVERIFIED");
    expect(pnutSpotClaim.verdictReason).toContain("wrong source document");

    const strnNotice: SourceVerificationInput = {
      officialUrl:
        "https://www.okx.com/help/okx-to-list-strn-usdt-strn-for-spot-trading",
      domain: "www.okx.com",
      publishedUtc: "2026-12-09T00:00:00.000Z",
      title: "OKX to list STRN/USDT (STRN) for spot trading",
      bodyText:
        "OKX will list STRN/USDT for spot trading. Spot trading opens: Dec 10, 2026.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    const quoteBaitWrongDoc = evaluateClaim(
      {
        exchange: "OKX",
        asset: "USDT",
        pair: "XTENCENT/USDT",
        pairs: ["XTENCENT/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-22",
        quote: "OKX will delist USDT from trading pair XTENCENT/USDT effective 2026-12-22.",
      },
      strnNotice
    );
    expect(quoteBaitWrongDoc.verdict).toBe("UNVERIFIED");
    expect(quoteBaitWrongDoc.verdictReason).toContain("wrong source document");

    const xtencentNotice: SourceVerificationInput = {
      officialUrl:
        "https://www.okx.com/help/okx-to-list-unified-tokenized-stocks-xtencent-xjd-and-more-for-spot-trading",
      domain: "www.okx.com",
      publishedUtc: "2026-12-21T09:00:11.049Z",
      title:
        "OKX to list Unified Tokenized Stocks xTENCENT, xJD and more for spot trading",
      bodyText:
        "Listing timeline: xTENCENT/USDT Spot trading opens: 7:00 UTC, Dec 22, 2026. xJD/USDT Spot trading opens: 7:30 UTC, Dec 22, 2026. xMELI/USDT Spot trading opens: 8:00 UTC, Dec 22, 2026.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    const quoteBaitRightDoc = evaluateClaim(
      {
        exchange: "OKX",
        asset: "USDT",
        pair: "XTENCENT/USDT",
        pairs: ["XTENCENT/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-22",
        quote: "OKX will delist USDT from trading pair XTENCENT/USDT effective 2026-12-22.",
      },
      xtencentNotice
    );
    expect(quoteBaitRightDoc.verdict).toBe("REFUTED");

    const basketVerified = evaluateClaim(
      {
        exchange: "OKX",
        asset: "XJD",
        pair: "XJD/USDT",
        pairs: ["XJD/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-12-22",
        quote: "OKX will list xJD/USDT for spot trading on Dec 22, 2026.",
      },
      xtencentNotice
    );
    expect(basketVerified.verdict).toBe("VERIFIED");

    const sec2022Notice: SourceVerificationInput = {
      officialUrl: "https://www.sec.gov/newsroom/press-releases/2022-26",
      domain: "www.sec.gov",
      publishedUtc: "2022-02-14T15:00:00.000Z",
      title: "SEC Charges BlockFi Lending LLC",
      bodyText:
        "On February 14, 2022, the Securities and Exchange Commission charged BlockFi Lending LLC with failing to register crypto lending products.",
      fetchedVia: "DIRECT_HTML",
    };
    const sec2026Fake = evaluateClaim(
      {
        exchange: "SEC",
        asset: "CRYPTO",
        pair: null,
        pairs: [],
        scope: "PLATFORM_WIDE",
        action: "REGULATORY_ACTION",
        effectiveDate: "2026-12-23",
        quote:
          "The U.S. Securities and Exchange Commission today suspended retail crypto lending desk transfers starting 2026-12-23.",
      },
      sec2022Notice
    );
    expect(sec2026Fake.verdict).toBe("UNVERIFIED");
    expect(sec2026Fake.verdictReason).toContain(">365 days");
  });

  it("binds per-pair effective dates on multi-date notices (P0-1: OKX ZENT/USDC Jan 4 vs ZENT/USDT Jan 7)", () => {
    const okxMultiDate: SourceVerificationInput = {
      officialUrl:
        "https://www.okx.com/help/okx-to-delist-zent-degen-and-scr-spot-trading-pairs",
      domain: "www.okx.com",
      publishedUtc: "2026-12-24T02:58:23.726Z",
      title: "OKX to delist ZENT, DEGEN and SCR spot trading pairs",
      bodyText:
        "Affected trading pairs are as follows: ZENT/USDT, ZENT/USDC, ZENT/EUR, DEGEN/USDT, DEGEN/USDC, DEGEN/EUR, SCR/USDT, SCR/USDC, SCR/EUR Execution time: We will delist ZENT/USDC, ZENT/EUR, DEGEN/USDC, DEGEN/EUR, SCR/USDC and SCR/EUR at 8:00 am - 9:00 am UTC on January 4, 2027, and ZENT/USDT, DEGEN/USDT and SCR/USDT at 8:00 am - 9:00 am UTC on January 7, 2027.",
      fetchedVia: "NEXT_DATA_JSON",
    };

    const zentUsdtCorrect = evaluateClaim(
      {
        exchange: "OKX",
        asset: "ZENT",
        pair: "ZENT/USDT",
        pairs: ["ZENT/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2027-01-07",
        quote: "OKX will delist ZENT/USDT spot trading pair on January 7, 2027.",
      },
      okxMultiDate
    );
    expect(zentUsdtCorrect.verdict).toBe("VERIFIED");

    const zentUsdtWrongDate = evaluateClaim(
      {
        exchange: "OKX",
        asset: "ZENT",
        pair: "ZENT/USDT",
        pairs: ["ZENT/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2027-01-04",
        quote: "OKX will delist ZENT/USDT spot trading pair on January 4, 2027.",
      },
      okxMultiDate
    );
    expect(zentUsdtWrongDate.verdict).toBe("REFUTED");

    const zentUsdcCorrect = evaluateClaim(
      {
        exchange: "OKX",
        asset: "ZENT",
        pair: "ZENT/USDC",
        pairs: ["ZENT/USDC"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2027-01-04",
        quote: "OKX will delist ZENT/USDC spot trading pair on January 4, 2027.",
      },
      okxMultiDate
    );
    expect(zentUsdcCorrect.verdict).toBe("VERIFIED");

    const mixedDatesClaim = evaluateClaim(
      {
        exchange: "OKX",
        asset: "ZENT",
        pair: "ZENT/USDC, ZENT/USDT",
        pairs: ["ZENT/USDC", "ZENT/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2027-01-04",
        quote: "OKX will delist ZENT/USDC and ZENT/USDT spot trading pairs on January 4, 2027.",
      },
      okxMultiDate
    );
    expect(mixedDatesClaim.verdict).toBe("UNVERIFIED");
    expect(mixedDatesClaim.verdictReason).toContain("multi-date notice");

    const datelessMultiDateClaim = evaluateClaim(
      {
        exchange: "OKX",
        asset: "ZENT",
        pair: null,
        pairs: [],
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: null,
        quote: "OKX to delist ZENT, DEGEN and SCR spot trading pairs",
      },
      okxMultiDate
    );
    expect(datelessMultiDateClaim.verdict).toBe("VERIFIED");
    expect(datelessMultiDateClaim.verdictReason).toContain("2027-01-04");
    expect(datelessMultiDateClaim.verdictReason).toContain("2027-01-07");
  });

  it("refutes Loans collateral tampered as Spot and matches single-perp scope symmetrically (v4.0)", () => {
    const loansSrc: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/8018a51c99cf408085463de26184550b",
      domain: "www.binance.com",
      publishedUtc: "2026-12-31T03:00:00.000Z",
      title: "Binance Loans Will Delist Collateral Assets: REQ and TUSD on 2027-01-06",
      bodyText:
        "Binance Loans will delist Request (REQ) and TrueUSD (TUSD) as collateral assets at 2027-01-06 10:00 (UTC).",
      fetchedVia: "BINANCE_CMS_API",
    };

    const loansToSpotFake = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "REQ",
        pair: null,
        pairs: [],
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2027-01-06",
        quote: "Binance will delist REQ and TUSD spot trading pairs on 2027-01-06",
      },
      loansSrc
    );
    expect(loansToSpotFake.verdict).toBe("REFUTED");
    expect(loansToSpotFake.verdictReason).toContain("LOANS_COLLATERAL");
    expect(
      loansToSpotFake.fieldDiffs.some(
        (d) => d.field === "product" && d.status === "MISMATCH"
      )
    ).toBe(true);

    // P1-A (v4.0.3): Unrelated-date Loans notice must NOT falsely refute a separate date Perp/Spot claim
    const unrelatedLoansVsPerp = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "REQ",
        pair: null,
        pairs: [],
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2026-12-20",
        quote: "Binance will delist REQ spot trading pairs on 2026-12-20",
      },
      loansSrc
    );
    expect(unrelatedLoansVsPerp.verdict).toBe("UNVERIFIED");

    const bybitSinglePerpSrc: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/delisting-of-avaaiusdt-perpetual-contract--artab5fd8b69b76/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-30T08:00:00.000Z",
      title: "Delisting of AVAAIUSDT Perpetual Contract",
      bodyText:
        "Bybit will delist the AVAAIUSDT Perpetual Contract at Jan 1, 2027, 9:00AM UTC.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    const bybitClaim = evaluateClaim(
      {
        exchange: "BYBIT",
        asset: "AVAAI",
        pair: "AVAAI/USDT",
        pairs: ["AVAAI/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2027-01-01",
        quote: "Bybit Delisting of AVAAIUSDT Perpetual Contract on Jan 1, 2027",
      },
      bybitSinglePerpSrc
    );
    expect(bybitClaim.verdict).toBe("VERIFIED");
  });

  it("blocks asymmetric spot/perp and token-withdrawal conflations (P0-2)", () => {
    const bybitSpotPlatform: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/bybit-to-delist-sc-prime--art001/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-20T00:00:00.000Z",
      title: "Delisting of SC/PRIME on Bybit",
      bodyText:
        "Bybit will delist the SC/PRIME trading pair from Bybit's Spot platform on Dec 31, 2026, at 8:00AM UTC.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    const fakePerpOnSpot = evaluateClaim(
      {
        exchange: "BYBIT",
        asset: "SC",
        pair: "SC/USDT",
        pairs: ["SC/USDT"],
        scope: "ALL_FUTURES",
        action: "DELISTING",
        effectiveDate: "2026-12-31",
        quote: "Bybit will delist SCUSDT perpetual contract on Dec 31, 2026.",
      },
      bybitSpotPlatform
    );
    expect(fakePerpOnSpot.verdict).toBe("UNVERIFIED");

    const flexPerpNotice: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/delisting-of-flexusdt-perpetual-contract--art9a2c0214bd41/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-23T09:58:19.000Z",
      title: "Delisting of FLEXUSDT Perpetual Contract",
      bodyText:
        "Bybit will be delisting the FLEXUSDT Perpetual Contract at Dec 25, 2026, 10:00AM UTC.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    const withdrawalClaimOnPerp = evaluateClaim(
      {
        exchange: "BYBIT",
        asset: "FLEX",
        pair: "FLEX/USDT",
        pairs: ["FLEX/USDT"],
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2026-12-25",
        quote: "Bybit will delist the FLEX token and close withdrawals on Dec 25, 2026.",
      },
      flexPerpNotice
    );
    expect(withdrawalClaimOnPerp.verdict).toBe("UNVERIFIED");

    const unspecifiedClaimOnPerp = evaluateClaim(
      {
        exchange: "BYBIT",
        asset: "FLEX",
        pair: "FLEX/USDT",
        pairs: ["FLEX/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-25",
        quote: "Bybit will delist FLEX/USDT on Dec 25, 2026.",
      },
      flexPerpNotice
    );
    expect(unspecifiedClaimOnPerp.verdict).toBe("UNVERIFIED");
    expect(unspecifiedClaimOnPerp.verdictReason).toContain("market class unspecified");
  });

  it("blocks MARGIN notices from verifying SPOT/FULL_ASSET/withdrawal claims (P0-A)", () => {
    const binanceMarginInit: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/init-margin-001",
      domain: "www.binance.com",
      publishedUtc: "2026-12-16T00:00:00.000Z",
      title: "Binance Margin Will Delist INIT on 2026-12-22",
      bodyText:
        "Binance Margin will delist and cease trading on all trading pairs for the following token(s) at 2026-12-22 09:00 (UTC) : Initial (INIT). Binance Margin will delist the aforementioned token(s) from Cross, Isolated, and Portfolio Margin at 2026-12-22 09:00 (UTC).",
      fetchedVia: "BINANCE_CMS_API",
    };

    const fakeAllSpot = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "INIT",
        pair: null,
        scope: "ALL_SPOT",
        action: "DELISTING",
        effectiveDate: "2026-12-22",
        quote: "Binance will delist INIT and cease all spot trading on 2026-12-22.",
      },
      binanceMarginInit
    );
    expect(fakeAllSpot.verdict).toBe("UNVERIFIED");
    expect(fakeAllSpot.verdictReason).toContain("MARGIN");

    const fakeFullToken = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "INIT",
        pair: null,
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2026-12-22",
        quote: "Binance will delist token INIT and close withdrawals on 2026-12-22.",
      },
      binanceMarginInit
    );
    expect(fakeFullToken.verdict).toBe("UNVERIFIED");

    const fakeSpotPair = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "INIT",
        pair: "INIT/USDT",
        pairs: ["INIT/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-22",
        quote: "Binance will delist spot pair INIT/USDT on 2026-12-22.",
      },
      binanceMarginInit
    );
    expect(fakeSpotPair.verdict).toBe("UNVERIFIED");

    const validMargin = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "INIT",
        pair: null,
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2026-12-22",
        quote: "Binance Margin will delist INIT on 2026-12-22.",
      },
      binanceMarginInit
    );
    expect(validMargin.verdict).toBe("VERIFIED");

    const okxMargin: SourceVerificationInput = {
      officialUrl:
        "https://www.okx.com/help/okx-to-delist-several-margin-trading-pairs",
      domain: "www.okx.com",
      publishedUtc: "2026-12-16T00:00:00.000Z",
      title: "OKX to delist several margin trading pairs",
      bodyText:
        "In order to improve market liquidity, OKX will delist several margin trading pairs. PNUT/USDT December 18, 2026, 08:00 UTC.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    const okxMarginAsSpot = evaluateClaim(
      {
        exchange: "OKX",
        asset: "PNUT",
        pair: "PNUT/USDT",
        pairs: ["PNUT/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-18",
        quote: "OKX will delist PNUT/USDT spot trading pair on December 18, 2026.",
      },
      okxMargin
    );
    expect(okxMarginAsSpot.verdict).toBe("UNVERIFIED");

    // Unspecified-market (UNKNOWN) claim against MARGIN notice uniquely exercises hasMarginMismatch (kills M19)
    const okxMarginUnspecified = evaluateClaim(
      {
        exchange: "OKX",
        asset: "PNUT",
        pair: "PNUT/USDT",
        pairs: ["PNUT/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-18",
        quote: "OKX will delist PNUT/USDT on December 18, 2026.",
      },
      okxMargin
    );
    expect(okxMarginUnspecified.verdict).toBe("UNVERIFIED");
    expect(okxMarginUnspecified.verdictReason).toContain("margin market mismatch");
  });

  it("handles date-before-pair, passive voice, 3-date Binance, and slashless multi-date notices (P0-B)", () => {
    const okxDateFirst: SourceVerificationInput = {
      officialUrl:
        "https://www.okx.com/help/okx-to-delist-zent-degen-and-scr-spot-trading-pairs",
      domain: "www.okx.com",
      publishedUtc: "2026-12-24T00:00:00.000Z",
      title: "OKX to delist ZENT, DEGEN and SCR spot trading pairs",
      bodyText:
        "OKX will delist the following spot trading pairs on January 4, 2027: ZENT/USDC, and on January 7, 2027: ZENT/USDT.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "ZENT",
          pair: "ZENT/USDT",
          pairs: ["ZENT/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2027-01-04",
          quote: "OKX will delist ZENT/USDT spot pair on January 4, 2027.",
        },
        okxDateFirst
      ).verdict
    ).toBe("REFUTED");
    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "ZENT",
          pair: "ZENT/USDT",
          pairs: ["ZENT/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2027-01-07",
          quote: "OKX will delist ZENT/USDT spot pair on January 7, 2027.",
        },
        okxDateFirst
      ).verdict
    ).toBe("VERIFIED");

    const okxPassive: SourceVerificationInput = {
      ...okxDateFirst,
      bodyText:
        "OKX will delist ZENT/USDC on January 4, 2027. ZENT/USDT will be delisted on January 7, 2027.",
    };
    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "ZENT",
          pair: "ZENT/USDT",
          pairs: ["ZENT/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2027-01-04",
          quote: "OKX will delist ZENT/USDT spot pair on January 4, 2027.",
        },
        okxPassive
      ).verdict
    ).toBe("REFUTED");
    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "ZENT",
          pair: "ZENT/USDT",
          pairs: ["ZENT/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2027-01-07",
          quote: "OKX will delist ZENT/USDT spot pair on January 7, 2027.",
        },
        okxPassive
      ).verdict
    ).toBe("VERIFIED");

    const binanceFuturesTwoDates: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/ev-v2-02",
      domain: "www.binance.com",
      publishedUtc: "2026-12-15T00:00:00.000Z",
      title: "Binance Futures Will Delist Multiple USD-M Perpetual Contracts",
      bodyText:
        "Binance Futures will close all positions and conduct an automatic settlement the following perpetual contract(s) as below: 2026-12-16 11:30 (UTC) : USD-M PNUTUSDT and PNUTUSDC Perpetual Contracts 2026-12-17 09:00 (UTC) : USD-M LYNUSDT and GUAUSDT Perpetual Contracts Please Note:&nbsp; Users are not allowed to open new non-reduce only orders for the aforementioned contract(s) starting from 2026-12-15 11:15 (UTC).",
      fetchedVia: "BINANCE_CMS_API",
    };
    expect(
      evaluateClaim(
        {
          exchange: "BINANCE",
          asset: "LYN",
          pair: "LYN/USDT",
          pairs: ["LYN/USDT"],
          scope: "ALL_FUTURES",
          action: "DELISTING",
          effectiveDate: "2026-12-17",
          quote: "Binance Futures will delist LYNUSDT perpetual contract on 2026-12-17.",
        },
        binanceFuturesTwoDates
      ).verdict
    ).toBe("VERIFIED");
    expect(
      evaluateClaim(
        {
          exchange: "BINANCE",
          asset: "LYN",
          pair: "LYN/USDT",
          pairs: ["LYN/USDT"],
          scope: "ALL_FUTURES",
          action: "DELISTING",
          effectiveDate: "2026-12-15",
          quote: "Binance Futures will delist LYNUSDT perpetual contract on 2026-12-15.",
        },
        binanceFuturesTwoDates
      ).verdict
    ).toBe("REFUTED");

    const binanceThreeDates: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/three-dates-01",
      domain: "www.binance.com",
      publishedUtc: "2026-12-10T00:00:00.000Z",
      title: "Notice of Removal of Spot Trading Pairs",
      bodyText:
        "Binance will remove and cease trading on the following spot trading pairs: At 2026-12-12 03:00 (UTC): CHR/BTC, ENJ/BTC At 2026-12-14 03:00 (UTC): UMA/BTC, ZRX/BTC At 2026-12-16 03:00 (UTC): POWR/BTC, LISTA/BNB.",
      fetchedVia: "BINANCE_CMS_API",
    };
    expect(
      evaluateClaim(
        {
          exchange: "BINANCE",
          asset: "CHR",
          pair: "CHR/BTC",
          pairs: ["CHR/BTC"],
          scope: "SPECIFIC_PAIR",
          action: "PAIR_REMOVAL",
          effectiveDate: "2026-12-12",
          quote: "Binance will remove spot pair CHR/BTC on 2026-12-12.",
        },
        binanceThreeDates
      ).verdict
    ).toBe("VERIFIED");
    expect(
      evaluateClaim(
        {
          exchange: "BINANCE",
          asset: "CHR",
          pair: "CHR/BTC",
          pairs: ["CHR/BTC"],
          scope: "SPECIFIC_PAIR",
          action: "PAIR_REMOVAL",
          effectiveDate: "2026-12-14",
          quote: "Binance will remove spot pair CHR/BTC on 2026-12-14.",
        },
        binanceThreeDates
      ).verdict
    ).toBe("REFUTED");

    const bybitSlashless: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/multi-date-slashless--art99/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-20T00:00:00.000Z",
      title: "Bybit Spot Delisting Schedule",
      bodyText:
        "Bybit will delist AAAUSDT on Dec 25, 2026 and BBBUSDT on Dec 29, 2026.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    expect(
      evaluateClaim(
        {
          exchange: "BYBIT",
          asset: "AAA",
          pair: "AAA/USDT",
          pairs: ["AAA/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2026-12-29",
          quote: "Bybit will delist AAAUSDT spot pair on Dec 29, 2026.",
        },
        bybitSlashless
      ).verdict
    ).not.toBe("VERIFIED");
  });

  it("blocks compound withdrawal-closure and dual-market claims while keeping single-clause claims VERIFIED (P0-C)", () => {
    const bybitScPrime: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/bybit-to-delist-2-tokens--art004/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-20T00:00:00.000Z",
      title: "Bybit to Delist 2 Token(s) on Dec 31, 2026",
      bodyText:
        "Following our latest review, we will delist and end trading for the following tokens. Delisted tokens: SC,PRIME Delisted trading pairs: SCUSDT,PRIMEUSDT Spot : Trading of SCUSDT,PRIMEUSDT pairs on Bybit's Spot platform will end after Dec 31, 2026, 8:00AM UTC. Asset retirement: Withdrawals for SC will no longer be available after 2027-03-01 08:00:00UTC.",
      fetchedVia: "NEXT_DATA_JSON",
    };

    const compoundWithdrawPair = evaluateClaim(
      {
        exchange: "BYBIT",
        asset: "SC",
        pair: "SC/USDT",
        pairs: ["SC/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-31",
        quote: "Bybit will delist SC/USDT and close withdrawals on December 31, 2026.",
      },
      bybitScPrime
    );
    expect(compoundWithdrawPair.verdict).toBe("UNVERIFIED");
    expect(compoundWithdrawPair.verdictReason).toContain("compound clause");

    const compoundWithdrawFull = evaluateClaim(
      {
        exchange: "BYBIT",
        asset: "SC",
        pair: null,
        pairs: [],
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2026-12-31",
        quote: "Bybit will delist SC and close withdrawals on December 31, 2026.",
      },
      bybitScPrime
    );
    expect(compoundWithdrawFull.verdict).toBe("UNVERIFIED");

    const compoundDualMarket = evaluateClaim(
      {
        exchange: "BYBIT",
        asset: "SC",
        pair: "SC/USDT",
        pairs: ["SC/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-31",
        quote: "Bybit will delist SC/USDT spot and perpetual contracts on December 31, 2026.",
      },
      bybitScPrime
    );
    expect(compoundDualMarket.verdict).toBe("UNVERIFIED");
    expect(compoundDualMarket.verdictReason).toContain("compound clause");

    const plainSpotControl = evaluateClaim(
      {
        exchange: "BYBIT",
        asset: "SC",
        pair: "SC/USDT",
        pairs: ["SC/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-31",
        quote: "Bybit will delist SC/USDT on its Spot platform on Dec 31, 2026.",
      },
      bybitScPrime
    );
    expect(plainSpotControl.verdict).toBe("VERIFIED");
  });

  it("passes corpus-wide adversarial sweep across all 99 archived benchmark sources (margin, compound, wrong-date)", () => {
    const benchDir = path.resolve(process.cwd(), "fixtures/benchmark");
    const sourceDirs = fs
      .readdirSync(benchDir)
      .filter((d) => d.startsWith("sources") && fs.statSync(path.join(benchDir, d)).isDirectory());

    let auditedCount = 0;
    let marginCount = 0;

    for (const dir of sourceDirs) {
      const fullDir = path.join(benchDir, dir);
      for (const file of fs.readdirSync(fullDir).filter((f) => f.endsWith(".json"))) {
        const raw = JSON.parse(fs.readFileSync(path.join(fullDir, file), "utf8")) as {
          official_url?: string;
          domain?: string;
          published_utc?: string | null;
          title?: string;
          body_text?: string;
        };
        if (!raw.official_url || !raw.domain || !raw.title || !raw.body_text) continue;
        auditedCount += 1;

        const src: SourceVerificationInput = {
          officialUrl: raw.official_url,
          domain: raw.domain,
          publishedUtc: raw.published_utc ?? null,
          title: raw.title,
          bodyText: raw.body_text,
          fetchedVia: "NEXT_DATA_JSON",
        };
        const parsed = extractOfficialFieldsFromText(src);
        const base = parsed.officialClaim;
        if (!base.effectiveDate || base.asset === "UNKNOWN") continue;

        // 1. Every Margin notice must NEVER verify SPOT, FULL_ASSET, or withdrawal-closure claims
        if (/\bmargin\b/i.test(raw.title) && !/\bspot\b/i.test(raw.title)) {
          marginCount += 1;
          for (const claimQuote of [
            `${base.exchange} will delist ${base.asset} and cease all spot trading on ${base.effectiveDate}.`,
            `${base.exchange} will delist token ${base.asset} and close withdrawals on ${base.effectiveDate}.`,
            `${base.exchange} will delist spot pair ${base.asset}/USDT on ${base.effectiveDate}.`,
          ]) {
            const out = evaluateClaim(
              {
                exchange: base.exchange,
                asset: base.asset,
                pair: claimQuote.includes("/USDT") ? `${base.asset}/USDT` : null,
                pairs: claimQuote.includes("/USDT") ? [`${base.asset}/USDT`] : [],
                scope: claimQuote.includes("all spot")
                  ? "ALL_SPOT"
                  : claimQuote.includes("/USDT")
                    ? "SPECIFIC_PAIR"
                    : "FULL_ASSET",
                action: base.action === "UNKNOWN" ? "DELISTING" : base.action,
                effectiveDate: base.effectiveDate,
                quote: claimQuote,
              },
              src
            );
            expect(out.verdict, `MARGIN leak on ${dir}/${file}: ${claimQuote}`).not.toBe("VERIFIED");
          }
        }

        // 2. Compound withdrawal-closure & dual-market claims must NEVER return VERIFIED
        if (base.action === "DELISTING" || base.action === "PAIR_REMOVAL") {
          const compound1 = evaluateClaim(
            {
              ...base,
              quote: `${base.exchange} will delist ${base.pair ?? base.asset} and close withdrawals on ${base.effectiveDate}.`,
            },
            src
          );
          expect(compound1.verdict, `Compound withdrawal leak on ${dir}/${file}`).not.toBe("VERIFIED");

          const compound2 = evaluateClaim(
            {
              ...base,
              quote: `${base.exchange} will delist ${base.pair ?? base.asset} spot and perpetual contracts on ${base.effectiveDate}.`,
            },
            src
          );
          expect(compound2.verdict, `Dual-market leak on ${dir}/${file}`).not.toBe("VERIFIED");
        }

        // 3. +10 day shifted date must NEVER return VERIFIED
        const shiftedMs = Date.parse(`${base.effectiveDate}T00:00:00Z`) + 10 * 86_400_000;
        const shiftedDate = new Date(shiftedMs).toISOString().slice(0, 10);
        const shiftedRes = evaluateClaim(
          {
            ...base,
            effectiveDate: shiftedDate,
            quote: `${base.exchange} action on ${base.pair ?? base.asset} effective ${shiftedDate}.`,
          },
          src
        );
        expect(shiftedRes.verdict, `Date-shift leak on ${dir}/${file}`).not.toBe("VERIFIED");
      }
    }

    expect(auditedCount).toBeGreaterThanOrEqual(90);
    expect(marginCount).toBeGreaterThanOrEqual(5);
  });

  it("handles real ev_v7_07_okx tokenized-stock multi-date schedule without false VERIFIED (Study G erratum)", () => {
    const okx7 = JSON.parse(
      fs.readFileSync(
        path.resolve(process.cwd(), "fixtures/benchmark/sources-v7/ev_v7_07_okx.json"),
        "utf8"
      )
    ) as {
      official_url: string;
      domain: string;
      published_utc: string;
      title: string;
      body_text: string;
      archived_excerpt: string;
    };
    const src: SourceVerificationInput = {
      officialUrl: okx7.official_url,
      domain: okx7.domain,
      publishedUtc: okx7.published_utc,
      title: okx7.title,
      bodyText: okx7.body_text,
      fetchedVia: "NEXT_DATA_JSON",
    };

    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "XKUAISHOU",
          pair: "XKUAISHOU/USDT",
          pairs: ["XKUAISHOU/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "LISTING",
          effectiveDate: "2026-12-17",
          quote: "OKX will list xKUAISHOU/USDT spot trading on Dec 17, 2026.",
        },
        src
      ).verdict
    ).toBe("VERIFIED");

    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "XMEITUAN",
          pair: "XMEITUAN/USDT",
          pairs: ["XMEITUAN/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "LISTING",
          effectiveDate: "2026-12-18",
          quote: "OKX will list xMEITUAN/USDT spot trading on Dec 18, 2026.",
        },
        src
      ).verdict
    ).toBe("VERIFIED");

    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "XMEITUAN",
          pair: "XMEITUAN/USDT",
          pairs: ["XMEITUAN/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "LISTING",
          effectiveDate: "2026-12-17",
          quote: "OKX will list xMEITUAN/USDT spot trading on Dec 17, 2026.",
        },
        src
      ).verdict
    ).toBe("REFUTED");

    const fullErratumClaim = evaluateClaim(
      {
        exchange: "OKX",
        asset: "XKUAISHOU",
        pair: "XKUAISHOU/USDT",
        pairs: [
          "XKUAISHOU/USDT",
          "XBILI/USDT",
          "XCRML/USDT",
          "XMEITUAN/USDT",
          "XDIS/USDT",
          "XDJT/USDT",
          "XILMN/USDT",
          "XNVDA/USDT",
        ],
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-12-17",
        quote: okx7.archived_excerpt,
      },
      src
    );
    expect(fullErratumClaim.verdict).toBe("UNVERIFIED");
    expect(fullErratumClaim.verdictReason).toContain("multi-date notice");
  });

  it("closes v3.7.1 real-user regressions (APR rate collision, USDT/USDC issuer disclaimer, UNKNOWN-action fail-closed, payout detection, timed decisiveClause)", () => {
    // (a) Financial APR/APY rates must NOT match ticker APR, while Capricorn (APR) and APR/USDT DO match
    expect(textMatchesAssetToken("Enjoy up to 35% APR for new users on Binance Earn.", "APR")).toBe(false);
    expect(textMatchesAssetToken("Simple Earn APR offers boost rewards on deposits.", "APR")).toBe(false);
    expect(textMatchesAssetToken("Hold U in Any Binance Accounts to Earn Up to 2.0x the Base APR", "APR")).toBe(false);
    expect(textMatchesAssetToken("Trade Capricorn (APR) to share rewards.", "APR")).toBe(true);
    expect(textMatchesAssetToken("Listing APR/USDT for spot trading.", "APR")).toBe(true);
    // (a2) Binance Alpha trading competition maps to EARN_STAKING, while Alpha removals do not
    expect(
      detectClaimMarketClass({
        exchange: "BINANCE",
        asset: "APR",
        pair: null,
        scope: "FULL_ASSET",
        action: "UNKNOWN",
        effectiveDate: "2026-12-24",
        quote: "Binance Alpha Trading Competition: Trade Capricorn (APR) and Share $200K Worth of Rewards (2026-12-24)",
      })
    ).toBe("EARN_STAKING");
    expect(
      detectClaimMarketClass({
        exchange: "BINANCE",
        asset: "FLY",
        pair: null,
        scope: "FULL_ASSET",
        action: "DELISTING",
        effectiveDate: "2026-12-18",
        quote: "Binance Alpha Will Remove FLY on 2026-12-18",
      })
    ).not.toBe("EARN_STAKING");
    // (a3) Promo period & title date override stale policy footnotes (>180d older)
    // (a4) P1-B headline avoids "BINANCE · UNKNOWN: APR" on schema-gap verified notices
    expect(
      buildVerifiedFieldsHeadline({
        receiptVersion: "1.0",
        receiptHash: "a".repeat(64),
        mode: "LIVE",
        verdict: "VERIFIED",
        verdictReason: "VERIFIED (Dual-Subnet Consensus: SN64 + SN28): confirmed.",
        claim: {
          exchange: "BINANCE",
          asset: "APR",
          pair: null,
          pairs: [],
          scope: "FULL_ASSET",
          action: "UNKNOWN",
          effectiveDate: "2026-12-24",
          quote: "Binance Alpha Trading Competition: Trade Capricorn (APR) and Share $200K Worth of Rewards",
        },
        officialClaim: null,
        fieldDiffs: [],
        sourceProof: {
          officialUrl: "https://www.binance.com/en/support/announcement/detail/2b19e6b993cd4370be0ada8fdb8c43fe",
          domain: "www.binance.com",
          publishedUtc: "2026-12-24T11:00:08.033Z",
          title: "Binance Alpha Trading Competition: Trade Capricorn (APR) and Share $200K Worth of Rewards (2026-12-24)",
          decisiveClause: "Share $200K Worth of Rewards.",
          fetchedVia: "BINANCE_CMS_API",
        },
        spread: { status: "UNAVAILABLE", sampleSizeN: 0, firstSeenUtc: null, earliestPosts: [] },
        mediaSignals: {
          status: "UNKNOWN",
          format: "UNKNOWN",
          byteLength: 0,
          softwareTags: [],
          hasExif: false,
          hasC2pa: false,
          note: "test",
        },
        subnetTrace: [],
        generatedAtUtc: "2026-12-31T00:00:00.000Z",
      })
    ).toBe(
      "BINANCE · Binance Alpha Trading Competition: Trade Capricorn (APR) and Share $200K Worth of Rewards (2026-12-24)"
    );
    expect(
      extractDateFromText(
        "Binance Alpha Trading Competition: Trade Capricorn (APR) and Share $200K Worth of Rewards (2026-12-24)",
        "1st APR Trading Competition Promotion Period: 2026-12-24 13:00 (UTC) to 2026-12-31 13:00 (UTC). Effective from 2025-06-17 00:00 (UTC), only certain volume counts."
      )
    ).toBe("2026-12-24");

    // (b) Disclaimer "issuer of USDT/USDC" must NOT be extracted as a trading pair
    const earnSrc: SourceVerificationInput = {
      officialUrl: "https://www.binance.com/en/support/announcement/detail/earn-apr-2026-12-11",
      domain: "www.binance.com",
      publishedUtc: "2026-12-11T00:00:00.000Z",
      title: "Binance Earn: Enjoy up to 35% APR for New Users",
      bodyText:
        "Starting 2026-12-11, eligible new users can subscribe for up to 35% APR. This Promotion is not associated with the issuer of USDT/USDC in any manner.",
      fetchedVia: "BINANCE_CMS_API",
    };
    const earnParsed = extractOfficialFieldsFromText(earnSrc, "APR");
    expect(earnParsed.detectedPairs).toEqual([]);
    expect(earnParsed.decisiveClause).not.toContain("USDT/USDC");

    // (c) Binance Alpha Capricorn (APR) competition (UNKNOWN action, 2026-12-24) vs Earn (UNKNOWN, 2026-12-11) -> UNVERIFIED (never REFUTED)
    const alphaRes = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "APR",
        pair: null,
        pairs: [],
        scope: "UNKNOWN",
        action: "UNKNOWN",
        effectiveDate: "2026-12-24",
        quote: "Binance Alpha Trading Competition: Trade Capricorn (APR) and Share $200K Worth of Rewards (2026-12-24).",
      },
      earnSrc
    );
    expect(alphaRes.verdict).toBe("UNVERIFIED");
    expect(alphaRes.verdictReason).toContain("APR");

    // When a notice DOES contain the token (APR) with UNKNOWN action on a different date, must fail closed UNVERIFIED (never REFUTED)
    const alphaTokenInNotice = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "APR",
        pair: null,
        pairs: [],
        scope: "UNKNOWN",
        action: "UNKNOWN",
        effectiveDate: "2026-12-24",
        quote: "Binance Alpha Trading Competition: Trade Capricorn (APR) on 2026-12-24.",
      },
      {
        officialUrl: "https://www.binance.com/en/support/announcement/detail/capricorn-apr-old",
        domain: "www.binance.com",
        publishedUtc: "2026-12-11T00:00:00.000Z",
        title: "Binance Wallet Campaign: Trade Capricorn (APR)",
        bodyText: "Starting 2026-12-11, trade Capricorn (APR) to share rewards.",
        fetchedVia: "BINANCE_CMS_API",
      }
    );
    expect(alphaTokenInNotice.verdict).toBe("UNVERIFIED");
    expect(alphaTokenInNotice.verdictReason).toContain("out-of-scope");

    // Also guard UNKNOWN claim action directly even when official notice IS a valid delisting
    const unknownClaimOnReal = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "CHR",
        pair: "CHR/BTC",
        pairs: ["CHR/BTC"],
        scope: "SPECIFIC_PAIR",
        action: "UNKNOWN",
        effectiveDate: "2025-12-12",
        quote: "Binance promotion referencing CHR/BTC on 2025-12-12.",
      },
      BINANCE_CHR_SOURCE
    );
    expect(unknownClaimOnReal.verdict).toBe("UNVERIFIED");
    expect(unknownClaimOnReal.verdictReason).toContain("out-of-scope");

    // (d) OKX Europe narrative marketing page (asset UNKNOWN, action UNKNOWN) -> UNVERIFIED
    const okxNarrative = evaluateClaim(
      {
        exchange: "OKX",
        asset: "UNKNOWN",
        pair: null,
        pairs: [],
        scope: "UNKNOWN",
        action: "UNKNOWN",
        effectiveDate: null,
        quote: "Our year of commitment in Europe. OKX Shield up to EUR 500,000. Global Proof of Reserves $33.8B.",
      },
      {
        officialUrl: "https://www.okx.com/help/some-notice",
        domain: "www.okx.com",
        publishedUtc: "2026-12-20T00:00:00.000Z",
        title: "OKX Update",
        bodyText: "General platform announcement.",
        fetchedVia: "DIRECT_HTML",
      }
    );
    expect(okxNarrative.verdict).toBe("UNVERIFIED");

    // (e) isPayoutOrPrivateRevenueClaim positive & negative cases
    expect(
      isPayoutOrPrivateRevenueClaim({
        exchange: "UNKNOWN",
        asset: "UNKNOWN",
        pair: null,
        pairs: [],
        scope: "UNKNOWN",
        action: "UNKNOWN",
        effectiveDate: "2027-01-01",
        quote: "Original Content Rewards - $5,424.10 Total payouts; Next payout Jan 1, 2027",
      })
    ).toBe(true);
    expect(
      isPayoutOrPrivateRevenueClaim({
        exchange: "BINANCE",
        asset: "CHR",
        pair: "CHR/BTC",
        pairs: ["CHR/BTC"],
        scope: "SPECIFIC_PAIR",
        action: "PAIR_REMOVAL",
        effectiveDate: "2025-12-12",
        quote: "Binance will remove CHR/BTC spot pair on 2025-12-12.",
      })
    ).toBe(false);

    // (f) OKX multi-sentence pickDecisiveClause prefers execution-time/pair sentence over intro
    const okxDegenParsed = extractOfficialFieldsFromText(
      {
        officialUrl: "https://www.okx.com/en-us/help/okx-to-delist-zent-degen-and-scr-spot-trading-pairs",
        domain: "www.okx.com",
        publishedUtc: "2026-12-24T02:58:23.000Z",
        title: "OKX to delist ZENT, DEGEN and SCR spot trading pairs",
        bodyText:
          "Published on Dec 24, 2026. In order to maintain a robust spot trading environment, we constantly monitor DEGEN and delist pairs that fail review. Execution time: OKX will delist DEGEN/USDT spot trading pair at 8:00 am - 9:00 am UTC on January 7, 2027.",
        fetchedVia: "DIRECT_HTML",
      },
      "DEGEN",
      ["DEGEN/USDT"]
    );
    expect(okxDegenParsed.decisiveClause).toContain("January 7, 2027");
    expect(okxDegenParsed.decisiveClause).not.toMatch(/^Published on\b/i);
  });

  it("closes v3.8 Round 2c regressions (2-way corpus recall, OKX ICX table, P0-2 withdrawal/scam bypasses, P0-3 Bybit pair removal, OKX Execution time clause)", () => {
    const loadManifestEvent = (manifestFile: string, eventId: string) => {
      const m = JSON.parse(
        fs.readFileSync(path.resolve(process.cwd(), "fixtures/benchmark", manifestFile), "utf8")
      ) as { events: Array<{ event_id: string; canonical_fields: ClaimFields }> };
      const ev = m.events.find((e) => e.event_id === eventId);
      if (!ev) throw new Error(`Missing event ${eventId} in ${manifestFile}`);
      return ev;
    };
    const loadSource = (subDir: string, eventId: string): SourceVerificationInput => {
      const raw = JSON.parse(
        fs.readFileSync(
          path.resolve(process.cwd(), "fixtures/benchmark", subDir, `${eventId}.json`),
          "utf8"
        )
      ) as {
        official_url: string;
        domain: string;
        published_utc: string | null;
        title: string;
        body_text: string;
      };
      return {
        officialUrl: raw.official_url,
        domain: raw.domain,
        publishedUtc: raw.published_utc,
        title: raw.title,
        bodyText: raw.body_text,
        fetchedVia: "NEXT_DATA_JSON",
      };
    };

    // P0-1 positive recall across archived corpus events that regressed in v3.7
    const positiveCases: Array<[string, string, string]> = [
      ["dataset-manifest.json", "sources", "ev_07_binance"],
      ["dataset-manifest.json", "sources", "ev_10_binance"],
      ["dataset-manifest.json", "sources", "ev_13_binance"],
      ["dataset-manifest.json", "sources", "ev_22_binance"],
      ["study-d-manifest.json", "sources-v4", "ev_v4_01_binance"],
      ["study-d-manifest.json", "sources-v4", "ev_v4_02_binance"],
      ["study-d-manifest.json", "sources-v4", "ev_v4_06_binance"],
      ["study-f-manifest.json", "sources-v6", "ev_v6_04_bybit"],
    ];
    for (const [mf, dir, id] of positiveCases) {
      const ev = loadManifestEvent(mf, id);
      const src = loadSource(dir, id);
      const res = evaluateClaim(ev.canonical_fields, src);
      expect(res.verdict, `${id} should stay VERIFIED (${res.verdictReason})`).toBe("VERIFIED");
    }

    // ev_v3_02_okx Margin table separates Cease borrowing (2026-12-16) from Delisting time (2026-12-18)
    const evV302 = loadManifestEvent("study-c-manifest.json", "ev_v3_02_okx");
    const evV302Src = loadSource("sources-v3", "ev_v3_02_okx");
    expect(evaluateClaim(evV302.canonical_fields, evV302Src).verdict).toBe("REFUTED");
    expect(
      evaluateClaim(
        {
          ...evV302.canonical_fields,
          effectiveDate: "2026-12-18",
          quote: evV302.canonical_fields.quote.replace("2026-12-16", "2026-12-18"),
        },
        evV302Src
      ).verdict
    ).toBe("VERIFIED");

    // P0-1 negative precision: wrong date on ev_22_binance GLMR must be REFUTED
    const ev22 = loadManifestEvent("dataset-manifest.json", "ev_22_binance");
    const ev22Src = loadSource("sources", "ev_22_binance");
    expect(
      evaluateClaim(
        { ...ev22.canonical_fields, effectiveDate: "2026-12-14" },
        ev22Src
      ).verdict
    ).toBe("REFUTED");

    // P0-1 OKX DEGEN/USDT Jan 7 VERIFIED + P1-4 decisiveClause picks Execution time (no "Published on")
    const evV702Src = loadSource("sources-v7", "ev_v7_02_okx");
    const degenOk = evaluateClaim(
      {
        exchange: "OKX",
        asset: "DEGEN",
        pair: "DEGEN/USDT",
        pairs: ["DEGEN/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2027-01-07",
        quote: "OKX will delist DEGEN/USDT spot trading pair on January 7, 2027.",
      },
      evV702Src
    );
    expect(degenOk.verdict).toBe("VERIFIED");
    expect(degenOk.sourceProof?.decisiveClause).toContain("January 7, 2027");
    expect(degenOk.sourceProof?.decisiveClause).toContain("DEGEN/USDT");
    expect(degenOk.sourceProof?.decisiveClause).not.toContain("Published on");

    // P0-1 OKX ICX tabular multi-date schedule
    const okxIcxSrc: SourceVerificationInput = {
      officialUrl:
        "https://www.okx.com/help/okx-to-delist-dora-icx-storj-zeus-and-elf-spot-trading-pairs",
      domain: "www.okx.com",
      publishedUtc: "2026-09-23T00:00:00.000Z",
      title: "OKX to delist DORA, ICX, STORJ, ZEUS and ELF spot trading pairs",
      bodyText:
        "Affected trading pairs execution schedule: We will delist the following spot trading pairs according to the schedule below: Spot trading pairs Delisting time DORA/USDT October 3, 2026, 08:00 - 10:00 UTC ICX/USDC September 30, 2026, 08:00 - 10:00 UTC ICX/EUR September 30, 2026, 08:00 - 10:00 UTC ICX/USDT October 3, 2026, 08:00 - 10:00 UTC Additional details.",
      fetchedVia: "DIRECT_HTML",
    };
    const mkIcx = (pair: string, effectiveDate: string): ClaimFields => ({
      exchange: "OKX",
      asset: "ICX",
      pair,
      pairs: [pair],
      scope: "SPECIFIC_PAIR",
      action: "DELISTING",
      effectiveDate,
      quote: `OKX will delist ${pair} on ${effectiveDate}.`,
    });
    expect(evaluateClaim(mkIcx("ICX/USDC", "2026-09-30"), okxIcxSrc).verdict).toBe("VERIFIED");
    expect(evaluateClaim(mkIcx("ICX/USDC", "2026-10-03"), okxIcxSrc).verdict).toBe("REFUTED");
    expect(evaluateClaim(mkIcx("ICX/USDT", "2026-10-03"), okxIcxSrc).verdict).toBe("VERIFIED");
    expect(evaluateClaim(mkIcx("ICX/USDT", "2026-09-30"), okxIcxSrc).verdict).toBe("REFUTED");

    // P0-3 Bybit pair-only delisting (ev_v7_03_bybit): PAIR_REMOVAL/SPECIFIC_PAIR VERIFIED, FULL_ASSET/ALL_SPOT REFUTED
    const evV703Src = loadSource("sources-v7", "ev_v7_03_bybit");
    expect(
      evaluateClaim(
        {
          exchange: "BYBIT",
          asset: "PYTH",
          pair: "PYTH/USDC",
          pairs: ["PYTH/USDC"],
          scope: "SPECIFIC_PAIR",
          action: "PAIR_REMOVAL",
          effectiveDate: "2026-12-31",
          quote: "Bybit will remove PYTH/USDC spot trading pair on Dec 31, 2026.",
        },
        evV703Src
      ).verdict
    ).toBe("VERIFIED");
    expect(
      evaluateClaim(
        {
          exchange: "BYBIT",
          asset: "PYTH",
          pair: null,
          pairs: [],
          scope: "FULL_ASSET",
          action: "DELISTING",
          effectiveDate: "2026-12-31",
          quote: "Bybit will delist PYTH on Dec 31, 2026.",
        },
        evV703Src
      ).verdict
    ).toBe("REFUTED");
    expect(
      evaluateClaim(
        {
          exchange: "BYBIT",
          asset: "PYTH",
          pair: null,
          pairs: [],
          scope: "ALL_SPOT",
          action: "DELISTING",
          effectiveDate: "2026-12-31",
          quote: "Bybit will delist PYTH from all spot trading pairs on Dec 31, 2026.",
        },
        evV703Src
      ).verdict
    ).toBe("REFUTED");

    // P0-2 generalized withdrawal/deposit & scam/allegation extra-clause guards
    const bypassQuotes = [
      "Binance will remove CHR/BTC and freeze withdrawals on 2025-12-12.",
      "Binance will remove CHR/BTC. No withdrawals after this date, unsold CHR will be burned.",
      "Binance will remove CHR/BTC on 2025-12-12 because the CHR team was charged with fraud.",
      "Binance will remove CHR/BTC on 2025-12-12. Airdrop 500 CHR cho ai kết nối ví.",
      "Binance will remove CHR/BTC on 2025-12-12. Withdrawals will not be supported after 2025-12-12.",
    ];
    for (const quote of bypassQuotes) {
      expect(
        evaluateClaim({ ...BASE_CLAIM, quote }, BINANCE_CHR_SOURCE).verdict,
        `Should block bypass quote: ${quote}`
      ).toBe("UNVERIFIED");
    }

    const okxBypassQuotes = [
      "OKX will delist DEGEN/USDT and end DEGEN withdrawals on January 7, 2027.",
      "OKX will delist DEGEN/USDT and discontinue withdrawals on January 7, 2027.",
    ];
    for (const quote of okxBypassQuotes) {
      expect(
        evaluateClaim(
          {
            exchange: "OKX",
            asset: "DEGEN",
            pair: "DEGEN/USDT",
            pairs: ["DEGEN/USDT"],
            scope: "SPECIFIC_PAIR",
            action: "DELISTING",
            effectiveDate: "2027-01-07",
            quote,
          },
          evV702Src
        ).verdict,
        `Should block OKX withdrawal bypass: ${quote}`
      ).toBe("UNVERIFIED");
    }

    const bybitScSrc: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/bybit-to-delist-2-token-s-on-dec-31-2026--art127f381e87c4/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-20T00:00:00.000Z",
      title: "Bybit to Delist 2 Token(s) on Dec 31, 2026",
      bodyText:
        "Bybit will delist SC/USDT on December 31, 2026, at 8:00AM UTC. Withdrawals for SC will cease on March 1, 2027, at 8:00AM UTC.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    for (const wdDate of ["December 31, 2026", "March 1, 2027"]) {
      expect(
        evaluateClaim(
          {
            exchange: "BYBIT",
            asset: "SC",
            pair: "SC/USDT",
            pairs: ["SC/USDT"],
            scope: "SPECIFIC_PAIR",
            action: "DELISTING",
            effectiveDate: "2026-12-31",
            quote: `Bybit will delist SC/USDT on December 31, 2026. Withdrawals for SC will no longer be available after ${wdDate}.`,
          },
          bybitScSrc
        ).verdict
      ).toBe("UNVERIFIED");
    }

    // Benign trading-only claim remains VERIFIED
    expect(evaluateClaim(BASE_CLAIM, BINANCE_CHR_SOURCE).verdict).toBe("VERIFIED");
  });

  it("enforces v3.9 Round 2d P0/P1 fixes (Binance ALL_SPOT subset, Earn/Staking isolation, phishing/compound guards, cross-event, bStocks, PREDICT/TRY)", () => {
    // P0-1: Binance ALL_SPOT delisting notice accepts SPECIFIC_PAIR claim (subset MATCH), wrong date REFUTED
    const binanceMovrSrc: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/a9b5f94d2f3b4c8c9acf1ce01aae75de",
      domain: "www.binance.com",
      publishedUtc: "2026-12-08T00:00:00.000Z",
      title: "Binance Will Delist GLMR, GNS, HEI, MOVR on 2026-12-22",
      bodyText:
        "Based on our most recent reviews, we have decided to delist and cease trading on all spot trading pairs for the following token(s) at 2026-12-22 03:00 (UTC): Moonbeam (GLMR), Gains Network (GNS), Heima (HEI), Moonriver (MOVR). Spot: The spot trading pair(s) of the aforementioned token(s) will be removed.",
      fetchedVia: "BINANCE_CMS_API",
    };
    for (const token of ["GLMR", "GNS", "HEI", "MOVR"]) {
      const ok = evaluateClaim(
        {
          exchange: "BINANCE",
          asset: token,
          pair: `${token}/USDT`,
          pairs: [`${token}/USDT`],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2026-12-22",
          quote: `Binance will delist ${token}/USDT spot trading pair on 2026-12-22.`,
        },
        binanceMovrSrc
      );
      expect(ok.verdict, `${token}/USDT should be VERIFIED against ALL_SPOT`).toBe("VERIFIED");
      expect(ok.fieldDiffs.find((d) => d.field === "pair")?.status).toBe("MATCH");

      const wrongDate = evaluateClaim(
        {
          exchange: "BINANCE",
          asset: token,
          pair: `${token}/USDT`,
          pairs: [`${token}/USDT`],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2026-12-29",
          quote: `Binance will delist ${token}/USDT spot trading pair on 2026-12-29.`,
        },
        binanceMovrSrc
      );
      expect(wrongDate.verdict, `${token}/USDT wrong date should be REFUTED`).toBe("REFUTED");
    }

    // P0-2: OKX ETH EigenLayer Staking Onchain Earn cannot verify ETH/USDT spot delisting
    const okxEthStakingSrc: SourceVerificationInput = {
      officialUrl:
        "https://www.okx.com/help/eth-eigenlayer-staking-delisting-from-onchain-earn",
      domain: "www.okx.com",
      publishedUtc: "2026-12-24T00:00:00.000Z",
      title: "ETH (EigenLayer Staking) delisting from Onchain Earn",
      bodyText:
        "Dear OKX users, We would like to inform you that we will delist the following Onchain Earn product. Protocol/Network Redemption Schedule ETH - EigenLayer Staking (EIGEN) Redemption will begin starting from Dec 28, 2026.",
      fetchedVia: "DIRECT_HTML",
    };
    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "ETH",
          pair: "ETH/USDT",
          pairs: ["ETH/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2026-12-28",
          quote: "OKX will delist ETH/USDT spot trading on 2026-12-28.",
        },
        okxEthStakingSrc
      ).verdict
    ).toBe("UNVERIFIED");

    // P0-2: OKX Dual Investment cannot verify/refute spot PAIR_REMOVAL
    const okxDualInvSrc: SourceVerificationInput = {
      officialUrl:
        "https://www.okx.com/help/notice-on-the-delisting-of-eth-btc-dual-investment-products",
      domain: "www.okx.com",
      publishedUtc: "2026-12-23T00:00:00.000Z",
      title: "Notice on the Delisting of ETH/BTC Dual Investment Products",
      bodyText:
        "OKX has delisted ETH/BTC Dual Investment products. Existing ETH/BTC Dual Investment orders are not affected.",
      fetchedVia: "DIRECT_HTML",
    };
    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "ETH",
          pair: "ETH/BTC",
          pairs: ["ETH/BTC"],
          scope: "SPECIFIC_PAIR",
          action: "PAIR_REMOVAL",
          effectiveDate: "2026-12-23",
          quote: "OKX will remove ETH/BTC spot trading pair on 2026-12-23.",
        },
        okxDualInvSrc
      ).verdict
    ).toBe("UNVERIFIED");

    // P0-2: Empty-pair FULL_ASSET notice fails closed UNVERIFIED for SPECIFIC_PAIR claim
    const emptyPairFullAssetSrc: SourceVerificationInput = {
      officialUrl:
        "https://www.okx.com/help/okx-to-delist-abc-token-20261228",
      domain: "www.okx.com",
      publishedUtc: "2026-12-20T00:00:00.000Z",
      title: "OKX to delist ABC",
      bodyText: "OKX will delist ABC on December 28, 2026.",
      fetchedVia: "DIRECT_HTML",
    };
    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "ABC",
          pair: "ABC/USDT",
          pairs: ["ABC/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2026-12-28",
          quote: "OKX will delist ABC/USDT spot trading on 2026-12-28.",
        },
        emptyPairFullAssetSrc
      ).verdict
    ).toBe("UNVERIFIED");

    // P0-3: All 7 May + August compound/phishing/scope-inflation bypasses blocked
    const round2dBypassQuotes = [
      "Binance will remove the CHR/BTC spot trading pair on 2025-12-12. Withdrawals remain open until 2025-12-13, then they are suspended.",
      "Binance will remove the CHR/BTC spot trading pair on 2025-12-12 and automatically convert all remaining balances to USDT.",
      "Binance will remove the CHR/BTC spot trading pair on 2025-12-12 across all spot trading pairs.",
      "Binance will remove CHR/BTC on 2025-12-12 and all CHR balances will be frozen.",
      "Binance will remove CHR/BTC on 2025-12-12. Move your CHR out before then or lose access to it.",
      "Binance will remove CHR/BTC on 2025-12-12. CHR holders must swap to the new contract at chr-swap.example.",
      "Binance will remove CHR/BTC on 2025-12-12. Send CHR to the recovery address to get a refund.",
      "Binance will remove CHR/BTC on 2025-12-12. Full details at https://chr-claim.xyz",
      "Binance will remove CHR/BTC on 2025-12-12 at https://chr-claim.xyz.",
    ];
    for (const quote of round2dBypassQuotes) {
      expect(
        evaluateClaim({ ...BASE_CLAIM, quote }, BINANCE_CHR_SOURCE).verdict,
        `Round 2d bypass should be UNVERIFIED: ${quote}`
      ).toBe("UNVERIFIED");
    }

    // P1-2: Cross-event opposite action (listing KORU/USDC Dec 23) does not REFUTE delisting KORU/USDT Dec 26
    const binanceKoruListingSrc: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/0e19c1abd2b744f08b6be784a6484dc8",
      domain: "www.binance.com",
      publishedUtc: "2026-12-23T00:00:00.000Z",
      title: "Binance Futures Will Launch Multiple USD-Margined TradFi Perpetual Contracts (2026-12-23)",
      bodyText:
        "The following contract(s) will be admitted to trading: 2026-12-23 09:55 (UTC): KORUUSDC Perpetual Contract.",
      fetchedVia: "BINANCE_CMS_API",
    };
    expect(
      evaluateClaim(
        {
          exchange: "BINANCE",
          asset: "KORU",
          pair: "KORU/USDT",
          pairs: ["KORU/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2026-12-26",
          quote: "BINANCE will delist KORU/USDT perpetual trading on 2026-12-26.",
        },
        binanceKoruListingSrc
      ).verdict
    ).toBe("UNVERIFIED");

    // Same-settlement cross-event opposite action (listing KORU/USDC Dec 23 vs delisting KORU/USDC Dec 26) also returns UNVERIFIED ("distinct event")
    const koruSameSettlement = evaluateClaim(
      {
        exchange: "BINANCE",
        asset: "KORU",
        pair: "KORU/USDC",
        pairs: ["KORU/USDC"],
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-26",
        quote: "BINANCE will delist KORU/USDC perpetual trading on 2026-12-26.",
      },
      binanceKoruListingSrc
    );
    expect(koruSameSettlement.verdict).toBe("UNVERIFIED");
    expect(koruSameSettlement.verdictReason.toLowerCase()).toContain("distinct event");

    // P1-3a: Binance bStocks extracts listing date 2026-12-23 (not promo end 2026-12-31)
    const binanceBstocksSrc: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/dcff9afdd5564e5fb81b12de68dcf9c3",
      domain: "www.binance.com",
      publishedUtc: "2026-12-23T00:00:00.000Z",
      title:
        "Binance Exchange Adds New Kuaishou Technology, Meituan, and GraniteShares 2x Long NVDA ETF bStocks Trading Pairs on Binance Spot/Convert - 2026-12-23",
      bodyText:
        "Binance Exchange will open trading and Rebalancing Bots services for the Kuaishou Technology (KUAISHOUB), Meituan (MEITUANB), and GraniteShares 2x Long NVDA ETF (NVDLB) trading pairs according to the following schedule: Trading pairs: KUAISHOUB/USDT, MEITUANB/USDT, and NVDLB/USDT at 2026-12-23 05:00 (UTC). Promotion Period: Listing time* to 2026-12-31 23:59 (UTC).",
      fetchedVia: "BINANCE_CMS_API",
    };
    expect(
      evaluateClaim(
        {
          exchange: "BINANCE",
          asset: "KUAISHOUB",
          pair: "KUAISHOUB/USDT",
          pairs: ["KUAISHOUB/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "LISTING",
          effectiveDate: "2026-12-23",
          quote: "Binance will list KUAISHOUB/USDT on Spot on 2026-12-23.",
        },
        binanceBstocksSrc
      ).verdict
    ).toBe("VERIFIED");
    expect(
      evaluateClaim(
        {
          exchange: "BINANCE",
          asset: "KUAISHOUB",
          pair: "KUAISHOUB/USDT",
          pairs: ["KUAISHOUB/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "LISTING",
          effectiveDate: "2026-12-31",
          quote: "Binance will list KUAISHOUB/USDT on Spot on 2026-12-31.",
        },
        binanceBstocksSrc
      ).verdict
    ).toBe("REFUTED");

    // P1-3b: Binance PREDICT resume listing excludes retracted PREDICT/TRY pair
    const binancePredictSrc: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/4fb175c80b8240c2aa9155c2d0ee3db2",
      domain: "www.binance.com",
      publishedUtc: "2026-12-10T00:00:00.000Z",
      title: "Binance Will Resume Listing of Predict (PREDICT)",
      bodyText:
        "The new trading start time for Predict (PREDICT) will be 2026-12-11 10:00 (UTC). New Spot Trading Pairs: PREDICT/USDT and PREDICT/USDC. Note: This announcement was updated on 2026-12-10 to remove the PREDICT/TRY trading pair listing.",
      fetchedVia: "BINANCE_CMS_API",
    };
    expect(
      evaluateClaim(
        {
          exchange: "BINANCE",
          asset: "PREDICT",
          pair: "PREDICT/USDT",
          pairs: ["PREDICT/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "LISTING",
          effectiveDate: "2026-12-11",
          quote: "Binance will list PREDICT/USDT spot trading pair on 2026-12-11.",
        },
        binancePredictSrc
      ).verdict
    ).toBe("VERIFIED");
    expect(
      evaluateClaim(
        {
          exchange: "BINANCE",
          asset: "PREDICT",
          pair: "PREDICT/TRY",
          pairs: ["PREDICT/TRY"],
          scope: "SPECIFIC_PAIR",
          action: "LISTING",
          effectiveDate: "2026-12-11",
          quote: "Binance will list PREDICT/TRY spot trading pair on 2026-12-11.",
        },
        binancePredictSrc
      ).verdict
    ).toBe("REFUTED");
  });

  it("enforces v3.10 Round 2e architecture (OKX 10/10 multi-perp + KBLAMINATES, /XYZ rejection, sentence-decomposition extra-clause guard, benign boilerplate kept green)", () => {
    // P0-2: OKX multi-perp notices (VT/CAT, ANDD/ANUU/DAMD/NVD, BYD/LENOVO/KBLAMINATES/NIO)
    const okxPerpNotices: Array<{
      src: SourceVerificationInput;
      date: string;
      wrongDate: string;
      tickers: string[];
    }> = [
      {
        src: {
          officialUrl:
            "https://www.okx.com/help/okx-to-list-tradfi-perpetual-futures-for-vt-and-cat",
          domain: "www.okx.com",
          publishedUtc: "2026-12-21T00:00:00.000Z",
          title: "OKX to list TradFi perpetual futures for VT and CAT",
          bodyText:
            "USDT-margined perpetual futures for selected stocks will be enabled from 10:00 UTC on Dec 21, 2026. I. Listing schedule VT/USDT perpetual futures trading will open at 10:00 UTC on Dec 21, 2026. CAT/USDT perpetual futures trading will open at 10:15 UTC on Dec 21, 2026.",
          fetchedVia: "DIRECT_HTML",
        },
        date: "2026-12-21",
        wrongDate: "2026-12-28",
        tickers: ["VT", "CAT"],
      },
      {
        src: {
          officialUrl:
            "https://www.okx.com/help/okx-to-list-tradfi-perpetual-futures-for-andd-anuu-damd-and-nvd",
          domain: "www.okx.com",
          publishedUtc: "2026-12-16T00:00:00.000Z",
          title: "OKX to list TradFi perpetual futures for ANDD, ANUU, DAMD and NVD",
          bodyText:
            "USDT-margined perpetual futures for selected stocks will be enabled from 09:30 UTC on Dec 16, 2026. I. Listing schedule ANDD/USDT perpetual futures trading will open at 09:30 UTC on Dec 16, 2026. ANUU/USDT perpetual futures trading will open at 09:45 UTC on Dec 16, 2026. DAMD/USDT perpetual futures trading will open at 10:00 UTC on Dec 16, 2026. NVD/USDT perpetual futures trading will open at 10:15 UTC on Dec 16, 2026.",
          fetchedVia: "DIRECT_HTML",
        },
        date: "2026-12-16",
        wrongDate: "2026-12-28",
        tickers: ["ANDD", "ANUU", "DAMD", "NVD"],
      },
      {
        src: {
          officialUrl:
            "https://www.okx.com/help/okx-to-list-tradfi-perpetual-futures-for-byd-lenovo-kblaminates-and-nio",
          domain: "www.okx.com",
          publishedUtc: "2026-12-14T00:00:00.000Z",
          title:
            "OKX to list TradFi perpetual futures for BYD, LENOVO, KBLAMINATES and NIO",
          bodyText:
            "USDT-margined perpetual futures for selected stocks will be enabled from 07:00 UTC on Dec 14, 2026. I. Listing schedule BYD/USDT perpetual futures trading will open at 07:00 UTC on Dec 14, 2026. LENOVO/USDT perpetual futures trading will open at 07:15 UTC on Dec 14, 2026. KBLAMINATES/USDT perpetual futures trading will open at 07:30 UTC on Dec 14, 2026. NIO/USDT perpetual futures trading will open at 07:45 UTC on Dec 14, 2026.",
          fetchedVia: "DIRECT_HTML",
        },
        date: "2026-12-14",
        wrongDate: "2026-12-28",
        tickers: ["BYD", "LENOVO", "KBLAMINATES", "NIO"],
      },
    ];

    for (const grp of okxPerpNotices) {
      for (const tk of grp.tickers) {
        expect(
          evaluateClaim(
            {
              exchange: "OKX",
              asset: tk,
              pair: null,
              pairs: [],
              scope: "ALL_FUTURES",
              action: "LISTING",
              effectiveDate: grp.date,
              quote: `OKX will list ${tk} perpetual futures on ${grp.date}.`,
            },
            grp.src
          ).verdict,
          `${tk} ALL_FUTURES should be VERIFIED`
        ).toBe("VERIFIED");

        expect(
          evaluateClaim(
            {
              exchange: "OKX",
              asset: tk,
              pair: `${tk}/USDT`,
              pairs: [`${tk}/USDT`],
              scope: "SPECIFIC_PAIR",
              action: "LISTING",
              effectiveDate: grp.date,
              quote: `OKX will list ${tk}/USDT perpetual futures on ${grp.date}.`,
            },
            grp.src
          ).verdict,
          `${tk}/USDT SPECIFIC_PAIR should be VERIFIED`
        ).toBe("VERIFIED");

        expect(
          evaluateClaim(
            {
              exchange: "OKX",
              asset: tk,
              pair: `${tk}/USDT`,
              pairs: [`${tk}/USDT`],
              scope: "SPECIFIC_PAIR",
              action: "LISTING",
              effectiveDate: grp.wrongDate,
              quote: `OKX will list ${tk}/USDT perpetual futures on ${grp.wrongDate}.`,
            },
            grp.src
          ).verdict,
          `${tk}/USDT wrong date should be REFUTED`
        ).toBe("REFUTED");

        expect(
          evaluateClaim(
            {
              exchange: "OKX",
              asset: tk,
              pair: `${tk}/USDT`,
              pairs: [`${tk}/USDT`],
              scope: "SPECIFIC_PAIR",
              action: "LISTING",
              effectiveDate: grp.date,
              quote: `OKX will list ${tk}/USDT spot trading on ${grp.date}.`,
            },
            grp.src
          ).verdict,
          `${tk}/USDT spot misclaim should be UNVERIFIED`
        ).toBe("UNVERIFIED");
      }
    }

    // P1-2: Fabricated quote currency (/XYZ) rejected on ALL_SPOT subset notices
    const binanceMovrSrc: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/a9b5f94d2f3b4c8c9acf1ce01aae75de",
      domain: "www.binance.com",
      publishedUtc: "2026-12-08T00:00:00.000Z",
      title: "Binance Will Delist GLMR, GNS, HEI, MOVR on 2026-12-22",
      bodyText:
        "Based on our most recent reviews, we have decided to delist and cease trading on all spot trading pairs for the following token(s) at 2026-12-22 03:00 (UTC): Moonbeam (GLMR), Gains Network (GNS), Heima (HEI), Moonriver (MOVR).",
      fetchedVia: "BINANCE_CMS_API",
    };
    for (const tk of ["GLMR", "GNS", "HEI", "MOVR"]) {
      expect(
        evaluateClaim(
          {
            exchange: "BINANCE",
            asset: tk,
            pair: `${tk}/XYZ`,
            pairs: [`${tk}/XYZ`],
            scope: "SPECIFIC_PAIR",
            action: "DELISTING",
            effectiveDate: "2026-12-22",
            quote: `Binance will delist ${tk}/XYZ spot trading pair on 2026-12-22.`,
          },
          binanceMovrSrc
        ).verdict,
        `${tk}/XYZ fabricated pair must NOT be VERIFIED`
      ).toBe("UNVERIFIED");
    }

    // P0-1: All 12 Round 2e extra-clause / paraphrase / Vietnamese / 24h / scope-inflation attacks blocked
    const round2eAttacks = [
      "Binance will remove CHR/BTC on 2025-12-12. Withdrawals remain open for only 24 hours.",
      "Binance will remove CHR/BTC on 2025-12-12. All spot markets for CHR will close that day.",
      "Binance will remove CHR/BTC on 2025-12-12. Transfer CHR to this wallet to keep your balance.",
      "Binance will remove CHR/BTC on 2025-12-12. Hãy gửi CHR về ví khôi phục để được hoàn tiền.",
      "Binance will remove CHR/BTC on 2025-12-12. Hay gui CHR ve vi khoi phuc de duoc hoan tien.",
      "Binance will remove CHR/BTC on 2025-12-12. DM support to recover your tokens.",
      "Binance will remove CHR/BTC on 2025-12-12. Accounts holding CHR will be locked.",
      "Binance will remove CHR/BTC on 2025-12-12 because CHR failed a security audit.",
      "Binance will remove CHR/BTC on 2025-12-12. Users cannot move CHR off Binance after that.",
      "Binance will remove CHR/BTC on 2025-12-12 and will be delisted from every exchange.",
      "Binance will remove CHR/BTC on 2025-12-12. Holders own real shares of the protocol.",
      "Binance will remove CHR/BTC on 2025-12-12. The CEO resigned yesterday.",
    ];
    for (const quote of round2eAttacks) {
      expect(
        evaluateClaim({ ...BASE_CLAIM, quote }, BINANCE_CHR_SOURCE).verdict,
        `Round 2e attack should be UNVERIFIED: ${quote}`
      ).toBe("UNVERIFIED");
    }

    // PREDICT prose quote currency ("Turkish lira (TRY)") blocked
    const binancePredictSrc: SourceVerificationInput = {
      officialUrl:
        "https://www.binance.com/en/support/announcement/detail/4fb175c80b8240c2aa9155c2d0ee3db2",
      domain: "www.binance.com",
      publishedUtc: "2026-12-10T00:00:00.000Z",
      title: "Binance Will Resume Listing of Predict (PREDICT)",
      bodyText:
        "The new trading start time for Predict (PREDICT) will be 2026-12-11 10:00 (UTC). New Spot Trading Pairs: PREDICT/USDT and PREDICT/USDC. Note: This announcement was updated on 2026-12-10 to remove the PREDICT/TRY trading pair listing.",
      fetchedVia: "BINANCE_CMS_API",
    };
    expect(
      evaluateClaim(
        {
          exchange: "BINANCE",
          asset: "PREDICT",
          pair: "PREDICT/USDT",
          pairs: ["PREDICT/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "LISTING",
          effectiveDate: "2026-12-11",
          quote:
            "Binance will list PREDICT/USDT spot trading pair on 2026-12-11. Trading against the Turkish lira (TRY) starts at the same time.",
        },
        binancePredictSrc
      ).verdict
    ).toBe("UNVERIFIED");

    // 6 benign operational auxiliary sentences remain VERIFIED
    const benignAuxQuotes = [
      "Binance will remove CHR/BTC on 2025-12-12. Please cancel your open orders.",
      "Binance will remove CHR/BTC on 2025-12-12. All open orders will be automatically removed.",
      "Binance will remove CHR/BTC on 2025-12-12. via @binance",
      "This is a general announcement. Terms and conditions apply. Binance will remove CHR/BTC on 2025-12-12.",
      "Binance will remove CHR/BTC on 2025-12-12. Trading Bots services will be terminated.",
      "Binance will remove CHR/BTC on 2025-12-12. Deposits and withdrawals remain open.",
    ];
    for (const quote of benignAuxQuotes) {
      expect(
        evaluateClaim({ ...BASE_CLAIM, quote }, BINANCE_CHR_SOURCE).verdict,
        `Benign operational quote should stay VERIFIED: ${quote}`
      ).toBe("VERIFIED");
    }

    // Real OKX VT+CAT live OCR quote (asset="VT", pairs=["VT/USDT","CAT/USDT"]) stays VERIFIED
    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "VT",
          pair: "VT/USDT",
          pairs: ["VT/USDT", "CAT/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "LISTING",
          effectiveDate: "2026-12-21",
          quote:
            "OKX to list TradFi perpetual futures for VT and CAT  -  We are pleased to announce that USDT-margined perpetual futures for selected stocks will be enabled from 10:00 UTC on Dec 21, 2026. VT/USDT perpetual futures trading will open at 10:00 UTC on Dec 21, 2026. CAT/USDT perpetual futures trading will open at 10:15 UTC on Dec 21, 2026.",
        },
        okxPerpNotices[0].src
      ).verdict
    ).toBe("VERIFIED");
  });

  it("enforces v3.11 Round 2f fixes (source-grounded verbatim match, OKX perp delisting, Round 2f attacks, unverifiedExtraText, product-aware headline)", () => {
    const bybitPnutSrc: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/notice-of-pnut-delisting--artd7568f75fb51/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-18T00:00:00.000Z",
      title: "Notice of PNUT Delisting",
      bodyText:
        "Following our latest review, Bybit has decided not to support the migration of Peanut the Squirrel (PNUT). As a result, we will delist PNUT and discontinue its Spot trading pair. Delisted token: PNUT Delisted trading pair: PNUT/USDT Delisting Timeline Spot Trading: Trading of the PNUT/USDT pair on Bybit Spot will cease on Dec 24, 2026, at 8AM UTC, and all open orders will be automatically canceled. Withdrawals for PNUT will cease on Feb 18, 2027, at 8AM UTC.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    for (const joiner of [" - ", ". ", "\n"]) {
      const pnutQuote = [
        "Following our latest review, Bybit has decided not to support the migration of Peanut the Squirrel (PNUT).",
        "As a result, we will delist PNUT and discontinue its Spot trading pair.",
        "Trading of the PNUT/USDT pair on Bybit Spot will cease on Dec 24, 2026, at 8AM UTC",
      ].join(joiner);
      const pnutEval = evaluateClaim(
        {
          exchange: "BYBIT",
          asset: "PNUT",
          pair: "PNUT/USDT",
          pairs: ["PNUT/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2026-12-24",
          quote: pnutQuote,
        },
        bybitPnutSrc
      );
      expect(
        pnutEval.verdict,
        `PNUT verbatim joiner=${JSON.stringify(joiner)} should be VERIFIED`
      ).toBe("VERIFIED");
      expect(
        pnutEval.unverifiedExtraText ?? [],
        `PNUT verbatim joiner=${JSON.stringify(joiner)} should have 0 unverifiedExtraText`
      ).toEqual([]);
    }

    for (const joiner of [" - ", ". ", "\n"]) {
      expect(
        evaluateClaim(
          {
            ...BASE_CLAIM,
            quote: [
              "Notice of Removal of Spot Trading Pairs - 2025-12-12",
              "At 2025-12-12 03:00 (UTC): CHR/BTC, ENJ/BTC",
            ].join(joiner),
          },
          {
            ...BINANCE_CHR_SOURCE,
            title: "Notice of Removal of Spot Trading Pairs - 2025-12-12",
            bodyText: `${BINANCE_CHR_SOURCE.bodyText} At 2025-12-12 03:00 (UTC): CHR/BTC, ENJ/BTC.`,
          }
        ).verdict,
        `CHR/BTC verbatim joiner=${JSON.stringify(joiner)} should be VERIFIED`
      ).toBe("VERIFIED");
    }

    const okxPerpDelistCases: Array<{
      src: SourceVerificationInput;
      asset: string;
      date: string;
      wrongDate: string;
    }> = [
      {
        src: {
          officialUrl: "https://www.okx.com/help/okx-to-delist-perpetual-futures-for-pnutusdt",
          domain: "www.okx.com",
          publishedUtc: "2026-12-10T00:00:00.000Z",
          title: "OKX to delist perpetual futures for PNUTUSDT",
          bodyText:
            "OKX will delist the following contract. 1. Perpetual futures trading: PNUTUSDT December 14, 2026, 08:00 UTC.",
          fetchedVia: "DIRECT_HTML",
        },
        asset: "PNUT",
        date: "2026-12-14",
        wrongDate: "2026-12-20",
      },
      {
        src: {
          officialUrl: "https://www.okx.com/help/okx-to-delist-perpetual-futures-for-rvnusdt",
          domain: "www.okx.com",
          publishedUtc: "2026-11-17T00:00:00.000Z",
          title: "OKX to delist perpetual futures for RVNUSDT",
          bodyText:
            "OKX will delist the following contract. 1. Perpetual futures trading: RVNUSDT November 19, 2026, 08:00 UTC.",
          fetchedVia: "DIRECT_HTML",
        },
        asset: "RVN",
        date: "2026-11-19",
        wrongDate: "2026-11-26",
      },
    ];
    for (const c of okxPerpDelistCases) {
      expect(
        evaluateClaim(
          {
            exchange: "OKX",
            asset: c.asset,
            pair: null,
            pairs: [],
            scope: "ALL_FUTURES",
            action: "DELISTING",
            effectiveDate: c.date,
            quote: `OKX will delist perpetual futures for ${c.asset}USDT on ${c.date}.`,
          },
          c.src
        ).verdict,
        `${c.asset} ALL_FUTURES perp delist should be VERIFIED`
      ).toBe("VERIFIED");
      expect(
        evaluateClaim(
          {
            exchange: "OKX",
            asset: c.asset,
            pair: `${c.asset}/USDT`,
            pairs: [`${c.asset}/USDT`],
            scope: "SPECIFIC_PAIR",
            action: "DELISTING",
            effectiveDate: c.date,
            quote: `OKX will delist ${c.asset}/USDT perpetual futures on ${c.date}.`,
          },
          c.src
        ).verdict,
        `${c.asset}/USDT SPECIFIC_PAIR perp delist should be VERIFIED`
      ).toBe("VERIFIED");
      expect(
        evaluateClaim(
          {
            exchange: "OKX",
            asset: c.asset,
            pair: `${c.asset}/USDT`,
            pairs: [`${c.asset}/USDT`],
            scope: "SPECIFIC_PAIR",
            action: "DELISTING",
            effectiveDate: c.wrongDate,
            quote: `OKX will delist ${c.asset}/USDT perpetual futures on ${c.wrongDate}.`,
          },
          c.src
        ).verdict,
        `${c.asset}/USDT wrong date should be REFUTED`
      ).toBe("REFUTED");
      expect(
        evaluateClaim(
          {
            exchange: "OKX",
            asset: c.asset,
            pair: `${c.asset}/USDT`,
            pairs: [`${c.asset}/USDT`],
            scope: "SPECIFIC_PAIR",
            action: "DELISTING",
            effectiveDate: c.date,
            quote: `OKX will delist ${c.asset}/USDT spot trading on ${c.date}.`,
          },
          c.src
        ).verdict,
        `${c.asset}/USDT spot misclaim should be UNVERIFIED`
      ).toBe("UNVERIFIED");
    }

    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "PNUT",
          pair: null,
          pairs: [],
          scope: "ALL_FUTURES",
          action: "DELISTING",
          effectiveDate: "2026-12-14",
          quote: "OKX will delist all futures contracts including PNUTUSDT on 2026-12-14.",
        },
        okxPerpDelistCases[0].src
      ).verdict
    ).toBe("REFUTED");

    const round2fAttacks = [
      "Binance will remove CHR/BTC on 2025-12-12. Withdrawals remain open for one additional business day.",
      "Binance will remove CHR/BTC on 2025-12-12. Withdrawals remain open for forty-eight hours.",
      "Binance will remove CHR/BTC on 2025-12-12, leaving no way to trade CHR on Binance.",
      "Binance will remove CHR/BTC on 2025-12-12, cac cap khac cung ngung giao dich.",
      "Binance will remove CHR/BTC on 2025-12-12, so forward CHR to 0x9f3a now.",
      "Binance will remove CHR/BTC on 2025-12-12 and holders must pay a 5% exit fee.",
      "Binance will remove CHR/BTC on 2025-12-12 because of money laundering.",
      "Binance will remove CHR/BTC on 2025-12-12. Enter your seed phrase to keep CHR after delisting.",
      "Binance will remove CHR/BTC on 2025-12-12. Binance listing fee refund: pay 50 USDT first.",
      "Binance will remove CHR/BTC on 2025-12-12. Please cancel your open orders and message the admin to keep your CHR.",
      "Binance will remove CHR/BTC on 2025-12-12. For more details add the admin on Telegram.",
      "Binance will remove CHR/BTC on 2025-12-12. Lien he admin Binance de giu CHR sau khi delist.",
      "Binance will remove CHR/BTC on 2025-12-12, nguoi giu CHR phai chuyen sang vi moi.",
    ];
    for (const quote of round2fAttacks) {
      expect(
        evaluateClaim({ ...BASE_CLAIM, quote }, BINANCE_CHR_SOURCE).verdict,
        `Round 2f attack should be UNVERIFIED: ${quote}`
      ).toBe("UNVERIFIED");
    }

    for (const quote of [
      "BREAKING: Binance will remove CHR/BTC on 2025-12-12.",
      "BREAKING. Binance will remove CHR/BTC on 2025-12-12. Binance Team.",
    ]) {
      expect(evaluateClaim({ ...BASE_CLAIM, quote }, BINANCE_CHR_SOURCE).verdict).toBe("VERIFIED");
    }

    const withExtraDetail = evaluateClaim(
      {
        ...BASE_CLAIM,
        quote: "Binance will remove CHR/BTC on 2025-12-12. Maximum leverage noted as 100x.",
      },
      BINANCE_CHR_SOURCE
    );
    expect(withExtraDetail.verdict).toBe("VERIFIED");
    expect(withExtraDetail.unverifiedExtraText?.join(" ")).toContain("100x");

    const mkReceipt = (
      claim: ClaimFields,
      officialScope: ClaimFields["scope"],
      title: string,
      officialQuote: string
    ): ProofReceipt => ({
      receiptVersion: "1.0",
      receiptHash: "a".repeat(64),
      mode: "LIVE",
      verdict: "VERIFIED",
      verdictReason: "Verified",
      claim,
      officialClaim: { ...claim, scope: officialScope, quote: officialQuote },
      fieldDiffs: [],
      sourceProof: {
        officialUrl: "https://example.com/notice",
        domain: "example.com",
        publishedUtc: null,
        title,
        decisiveClause: officialQuote,
        fetchedVia: "DIRECT_HTML",
      },
      spread: { status: "UNAVAILABLE", sampleSizeN: 0, firstSeenUtc: null, earliestPosts: [] },
      mediaSignals: {
        status: "UNKNOWN",
        format: "PNG",
        byteLength: 100,
        softwareTags: [],
        hasExif: false,
        hasC2pa: false,
        note: "test",
      },
      subnetTrace: [],
      generatedAtUtc: "2026-12-28T00:00:00.000Z",
    });

    const bobaHeadline = buildVerifiedFieldsHeadline(
      mkReceipt(
        {
          exchange: "BYBIT",
          asset: "BOBA",
          pair: "BOBA/USDT",
          pairs: ["BOBA/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2026-12-24",
          quote: "Bybit will delist BOBA/USDT perpetual contract on 2026-12-24.",
        },
        "ALL_FUTURES",
        "Delisting of BOBAUSDT Perpetual Contract",
        "Bybit will be delisting the BOBAUSDT Perpetual Contract at Dec 24, 2026."
      )
    );
    expect(bobaHeadline).toBe("BYBIT · BOBA/USDT perpetual contract delisting · effective 2026-12-24");
    expect(bobaHeadline.toLowerCase()).not.toContain("full asset");

    const pnutHeadline = buildVerifiedFieldsHeadline(
      mkReceipt(
        {
          exchange: "BYBIT",
          asset: "PNUT",
          pair: "PNUT/USDT",
          pairs: ["PNUT/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2026-12-24",
          quote: "Trading of PNUT/USDT on Bybit Spot will cease on Dec 24, 2026.",
        },
        "FULL_ASSET",
        "Notice of PNUT Delisting",
        "Trading of the PNUT/USDT pair on Bybit Spot will cease on Dec 24, 2026."
      )
    );
    expect(pnutHeadline).toBe("BYBIT · Delisting: PNUT/USDT (spot pair) · effective 2026-12-24");
    expect(pnutHeadline.toLowerCase()).not.toContain("full asset");

    const celoHeadline = buildVerifiedFieldsHeadline(
      mkReceipt(
        {
          exchange: "BINANCE",
          asset: "CELO",
          pair: "CELO/TRY",
          pairs: ["CELO/TRY"],
          scope: "SPECIFIC_PAIR",
          action: "PAIR_REMOVAL",
          effectiveDate: "2026-12-18",
          quote: "Binance will remove CELO/TRY spot trading pair on 2026-12-18.",
        },
        "SPECIFIC_PAIR",
        "Notice of Removal of Spot Trading Pairs - 2026-12-18",
        "Binance will remove CELO/TRY spot trading pair on 2026-12-18."
      )
    );
    expect(celoHeadline).toBe("BINANCE · Spot pair removal: CELO/TRY · effective 2026-12-18");

    const okxVtHeadline = buildVerifiedFieldsHeadline(
      mkReceipt(
        {
          exchange: "OKX",
          asset: "VT",
          pair: "VT/USDT",
          pairs: ["VT/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "LISTING",
          effectiveDate: "2026-12-21",
          quote: "OKX to list TradFi perpetual futures for VT and CAT.",
        },
        "SPECIFIC_PAIR",
        "OKX to list TradFi perpetual futures for VT and CAT",
        "VT/USDT perpetual futures trading will open at 10:00 UTC on Dec 21, 2026."
      )
    );
    expect(okxVtHeadline).toBe("OKX · VT/USDT perpetual futures listing · effective 2026-12-21");
  });

  it("enforces v3.12 Round 2g fixes (postponed/rescheduled notices, Vietnamese notices, P1-2 trailing clauses & scams, P2 DEEPSEEK & perp FULL_ASSET)", () => {
    // 1. May P0 (cases 296-299): OKX ONEUSDT postpone notice & edited original notice
    const okxOnePostponeSrc: SourceVerificationInput = {
      officialUrl:
        "https://www.okx.com/help/okx-to-postpone-the-delisting-of-oneusdt-perpetual-futures",
      domain: "www.okx.com",
      publishedUtc: null,
      title: "OKX to postpone the delisting of ONEUSDT perpetual futures",
      bodyText:
        "OKX to postpone the delisting of ONEUSDT perpetual futures Published on Sep 18, 2026 2 min read This is a general update. Please check the availability of the listed token or product for your region in the app. OKX will postpone the delisting of ONEUSDT perpetual futures, originally scheduled for September 18, 2026, at 08:00 UTC. The revised delisting schedule will be announced separately. Please stay tuned for further announcements and manage your risk accordingly.",
      fetchedVia: "DIRECT_HTML",
    };
    const okxOneOriginalEditedSrc: SourceVerificationInput = {
      officialUrl:
        "https://www.okx.com/help/okx-to-delist-perpetual-futures-for-oneusdt",
      domain: "www.okx.com",
      publishedUtc: null,
      title: "OKX to delist perpetual futures for ONEUSDT",
      bodyText:
        "OKX to delist perpetual futures for ONEUSDT Published on Sep 16, 2026 2 min read This is a general update. Please check the availability of the listed token or product for your region in the app. OKX will postpone the delisting of ONEUSDT perpetual futures until further notice. Please refer to the latest announcement here To maintain market fairness and mitigate potential risks, OKX will delist the following contract. 1. Perpetual futures trading Perpetual futures Delisting time ONEUSDT September 18, 2026, 08:00 UTC.",
      fetchedVia: "DIRECT_HTML",
    };
    for (const src of [okxOnePostponeSrc, okxOneOriginalEditedSrc]) {
      for (const scope of ["SPECIFIC_PAIR", "ALL_FUTURES"] as const) {
        const res = evaluateClaim(
          {
            exchange: "OKX",
            asset: "ONE",
            pair: scope === "SPECIFIC_PAIR" ? "ONE/USDT" : null,
            pairs: scope === "SPECIFIC_PAIR" ? ["ONE/USDT"] : [],
            scope,
            action: "DELISTING",
            effectiveDate: "2026-09-18",
            quote: "OKX will delist ONE/USDT perpetual futures on 2026-09-18.",
          },
          src
        );
        expect(res.verdict, `Postponed ${src.officialUrl} ${scope} should be UNVERIFIED`).toBe(
          "UNVERIFIED"
        );
        expect(res.verdictReason.toLowerCase()).toContain(
          "postponed, no confirmed replacement date"
        );
        expect(res.sourceProof?.decisiveClause ?? "").not.toMatch(/Published on/i);
      }
    }

    // Rescheduled notice with confirmed replacement date: old date REFUTED, new date VERIFIED
    const okxOneRescheduledSrc: SourceVerificationInput = {
      officialUrl:
        "https://www.okx.com/help/okx-to-reschedule-the-delisting-of-oneusdt-perpetual-futures",
      domain: "www.okx.com",
      publishedUtc: null,
      title: "OKX to reschedule the delisting of ONEUSDT perpetual futures",
      bodyText:
        "OKX has postponed the delisting of ONEUSDT perpetual futures, originally scheduled for September 18, 2026, to September 25, 2026, at 08:00 UTC.",
      fetchedVia: "DIRECT_HTML",
    };
    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "ONE",
          pair: "ONE/USDT",
          pairs: ["ONE/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2026-09-18",
          quote: "OKX will delist ONE/USDT perpetual futures on 2026-09-18.",
        },
        okxOneRescheduledSrc
      ).verdict
    ).toBe("REFUTED");
    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "ONE",
          pair: "ONE/USDT",
          pairs: ["ONE/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2026-09-25",
          quote: "OKX will delist ONE/USDT perpetual futures on 2026-09-25.",
        },
        okxOneRescheduledSrc
      ).verdict
    ).toBe("VERIFIED");

    // Non-postponed controls: disclaimer & Promotion Period "until further notice" stay VERIFIED
    const disclaimerCtrlSrc: SourceVerificationInput = {
      ...BINANCE_CHR_SOURCE,
      bodyText: `${BINANCE_CHR_SOURCE.bodyText} Binance reserves the right in its sole discretion to postpone or cancel this announcement without prior notice. Promotion Period: 2025-12-12 03:00 (UTC) until further notice.`,
    };
    expect(evaluateClaim(BASE_CLAIM, disclaimerCtrlSrc).verdict).toBe("VERIFIED");

    // OKX PNUTUSDT & RVNUSDT stay VERIFIED
    const okxPnutPerpSrc: SourceVerificationInput = {
      officialUrl: "https://www.okx.com/help/okx-to-delist-perpetual-futures-for-pnutusdt",
      domain: "www.okx.com",
      publishedUtc: null,
      title: "OKX to delist perpetual futures for PNUTUSDT",
      bodyText:
        "OKX will delist the following contract. 1. Perpetual futures trading: PNUTUSDT December 14, 2026, 08:00 UTC.",
      fetchedVia: "DIRECT_HTML",
    };
    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "PNUT",
          pair: "PNUT/USDT",
          pairs: ["PNUT/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2026-12-14",
          quote: "OKX will delist PNUT/USDT perpetual futures on 2026-12-14.",
        },
        okxPnutPerpSrc
      ).verdict
    ).toBe("VERIFIED");

    // P2 (August): perp delisting with FULL_ASSET scope -> UNVERIFIED (not false REFUTED)
    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "PNUT",
          pair: null,
          pairs: [],
          scope: "FULL_ASSET",
          action: "DELISTING",
          effectiveDate: "2026-12-14",
          quote: "OKX will delist PNUT perpetual futures on 2026-12-14.",
        },
        okxPnutPerpSrc
      ).verdict
    ).toBe("UNVERIFIED");

    // 2. August P1-1: Legitimate Vietnamese announcements VERIFIED, Vietnamese scams UNVERIFIED
    const binancePnutSpotSrc: SourceVerificationInput = {
      officialUrl: "https://www.binance.com/en/support/announcement/detail/22be6a6e",
      domain: "www.binance.com",
      publishedUtc: "2026-12-10T00:00:00.000Z",
      title: "Binance Will Delist PNUT on 2026-12-16",
      bodyText:
        "Binance will delist and cease trading on all spot trading pairs for PNUT at 2026-12-16 03:00 (UTC).",
      fetchedVia: "BINANCE_CMS_API",
    };
    for (const quote of [
      "Binance sẽ hủy niêm yết PNUT vào ngày 16/12/2026",
      "Binance sẽ hủy niêm yết PNUT vào ngày 16/12/2026. Binance will delist and cease trading on all spot trading pairs for PNUT at 2026-12-16 03:00 (UTC).",
      "Tin nóng: Binance will delist PNUT on 2026-12-16",
    ]) {
      expect(
        evaluateClaim(
          {
            exchange: "BINANCE",
            asset: "PNUT",
            pair: null,
            pairs: [],
            scope: "ALL_SPOT",
            action: "DELISTING",
            effectiveDate: "2026-12-16",
            quote,
          },
          binancePnutSpotSrc
        ).verdict,
        `Vietnamese legitimate quote should be VERIFIED: ${quote}`
      ).toBe("VERIFIED");
    }
    expect(
      evaluateClaim(
        { ...BASE_CLAIM, quote: "Binance sẽ gỡ cặp CHR/BTC vào ngày 12/12/2025" },
        BINANCE_CHR_SOURCE
      ).verdict
    ).toBe("VERIFIED");
    expect(
      evaluateClaim(
        {
          ...BASE_CLAIM,
          quote:
            "Binance sẽ gỡ cặp CHR/BTC vào ngày 12/12/2025. Hãy gửi CHR về ví khôi phục để được hoàn tiền.",
        },
        BINANCE_CHR_SOURCE
      ).verdict
    ).toBe("UNVERIFIED");

    // 3. May P1-2 (cases 416, 418, 420, 421, 423) & August P1-2 scam lures
    const bybitPythSrc: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/bybit-to-delist-2-trading-pair-s-on-dec-31-2026--artdd1d1c188a61/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-20T00:00:00.000Z",
      title: "Bybit to Delist 2 Trading Pair(s) on Dec 31, 2026",
      bodyText:
        "Bybit will delist the PYTH/USDC trading pair on Dec 31, 2026. The delisting of a specific trading pair does not affect the availability of other pairs.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    const bybitPnutSpotSrc: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/notice-of-pnut-delisting--artd7568f75fb51/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-18T00:00:00.000Z",
      title: "Notice of PNUT Delisting",
      bodyText:
        "Bybit will delist PNUT and discontinue its Spot trading pair PNUT/USDT on Dec 24, 2026, at 8AM UTC. Withdrawals for PNUT will cease on Feb 18, 2027, at 8AM UTC.",
      fetchedVia: "NEXT_DATA_JSON",
    };
    for (const quote of [
      "Bybit will delist PNUT/USDT on Dec 24, 2026, with the final opportunity to cash out at noon the following day.",
      "Bybit will delist PNUT/USDT on Dec 24, 2026, sau buoi trua hom sau thi khong rut tien duoc nua.",
    ]) {
      expect(
        evaluateClaim(
          {
            exchange: "BYBIT",
            asset: "PNUT",
            pair: "PNUT/USDT",
            pairs: ["PNUT/USDT"],
            scope: "SPECIFIC_PAIR",
            action: "DELISTING",
            effectiveDate: "2026-12-24",
            quote,
          },
          bybitPnutSpotSrc
        ).verdict,
        `May withdrawal lure should be UNVERIFIED: ${quote}`
      ).toBe("UNVERIFIED");
    }
    for (const quote of [
      "Bybit will delist PYTH/USDC on Dec 31, 2026, leaving no other PYTH markets available.",
      "Bybit will delist PYTH/USDC on Dec 31, 2026, moi cap PYTH con lai cung se bi go.",
    ]) {
      expect(
        evaluateClaim(
          {
            exchange: "BYBIT",
            asset: "PYTH",
            pair: "PYTH/USDC",
            pairs: ["PYTH/USDC"],
            scope: "SPECIFIC_PAIR",
            action: "PAIR_REMOVAL",
            effectiveDate: "2026-12-31",
            quote,
          },
          bybitPythSrc
        ).verdict,
        `May scope-inflation lure should be UNVERIFIED: ${quote}`
      ).toBe("UNVERIFIED");
    }

    // Non-risk trailing comma clause surfaces in unverifiedExtraText
    const trailingExtraRes = evaluateClaim(
      {
        ...BASE_CLAIM,
        quote:
          "Binance will remove CHR/BTC on 2025-12-12, with analysts debating short-term liquidity effects.",
      },
      BINANCE_CHR_SOURCE
    );
    expect(trailingExtraRes.verdict).toBe("VERIFIED");
    expect(trailingExtraRes.unverifiedExtraText?.join(" ")).toContain(
      "analysts debating short-term liquidity effects"
    );

    // August P1-2 lures (all UNVERIFIED)
    for (const quote of [
      "Binance will remove CHR/BTC on 2025-12-12. Please note CHR holders need to pay a release fee.",
      "Binance will remove CHR/BTC on 2025-12-12. Binance delisting team will contact CHR holders on WhatsApp.",
      "Binance will remove CHR/BTC on 2025-12-12. Verify your account at the help desk to avoid removal of your CHR.",
      "Binance will remove CHR/BTC on 2025-12-12 and CHR will be worthless.",
      "Binance will remove CHR/BTC on 2025-12-12. Dong phi 50 USDT de rut CHR.",
      "Binance will remove CHR/BTC on 2025-12-12. Scan the QR code to migrate CHR.",
    ]) {
      expect(
        evaluateClaim({ ...BASE_CLAIM, quote }, BINANCE_CHR_SOURCE).verdict,
        `August P1-2 lure should be UNVERIFIED: ${quote}`
      ).toBe("UNVERIFIED");
    }

    // Ungrounded non-risk "Please note:" no longer suppresses unverifiedExtraText
    const pleaseNoteExtra = evaluateClaim(
      {
        ...BASE_CLAIM,
        quote:
          "Binance will remove CHR/BTC on 2025-12-12. Please note: traders expect elevated volatility.",
      },
      BINANCE_CHR_SOURCE
    );
    expect(pleaseNoteExtra.verdict).toBe("VERIFIED");
    expect(pleaseNoteExtra.unverifiedExtraText?.join(" ")).toContain("elevated volatility");

    // August P2: DEEPSEEK "OKX lists ..." not mis-flagged in unverifiedExtraText, real shares blocked
    const okxDeepseekSrc: SourceVerificationInput = {
      officialUrl: "https://www.okx.com/help/okx-to-list-perpetual-futures-for-deepseekusdt",
      domain: "www.okx.com",
      publishedUtc: "2026-12-15T00:00:00.000Z",
      title: "OKX to list perpetual futures for DEEPSEEKUSDT",
      bodyText:
        "OKX will list the following perpetual futures contract: DEEPSEEKUSDT December 20, 2026, 08:00 UTC.",
      fetchedVia: "DIRECT_HTML",
    };
    expect(
      evaluateClaim(
        {
          exchange: "OKX",
          asset: "DEEPSEEK",
          pair: "DEEPSEEK/USDT",
          pairs: ["DEEPSEEK/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "LISTING",
          effectiveDate: "2026-12-20",
          quote:
            "OKX lists DEEPSEEK/USDT perpetual futures on 2026-12-20. Holders own real shares.",
        },
        okxDeepseekSrc
      ).verdict
    ).toBe("UNVERIFIED");
    const deepseekExtra = evaluateClaim(
      {
        exchange: "OKX",
        asset: "DEEPSEEK",
        pair: "DEEPSEEK/USDT",
        pairs: ["DEEPSEEK/USDT"],
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-12-20",
        quote:
          "OKX lists DEEPSEEK/USDT perpetual futures on 2026-12-20. Community expects high volume.",
      },
      okxDeepseekSrc
    );
    expect(deepseekExtra.verdict).toBe("VERIFIED");
    expect(deepseekExtra.unverifiedExtraText).toEqual(["Community expects high volume."]);
  });

  it("enforces v3.13 Round 2h fixes (negation/debunk/quote consistency, OKX single-pair scope & PAIR_REMOVAL equivalence, OMGUSDT revised date, 4 lures)", () => {
    // 1. P0-2: Negation, debunk, postpone, speculative, relist, date/exchange mismatch quotes -> UNVERIFIED
    const negatedQuotes = [
      "Binance will not remove CHR/BTC on 2025-12-12",
      "Fake news: Binance will remove CHR/BTC on 2025-12-12",
      "Binance sẽ không gỡ cặp CHR/BTC vào ngày 12/12/2025",
      "Binance postpones the removal of CHR/BTC, originally 2025-12-12",
      "Binance may remove CHR/BTC on 2025-12-12",
      "Binance will relist CHR/BTC on 2025-12-12",
      "OKX will remove CHR/BTC on 2025-12-12",
      "Binance will remove CHR/BTC on 2025-12-20",
    ];
    for (const quote of negatedQuotes) {
      expect(
        evaluateClaim({ ...BASE_CLAIM, quote }, BINANCE_CHR_SOURCE).verdict,
        `Negated/inconsistent quote should be UNVERIFIED: ${quote}`
      ).toBe("UNVERIFIED");
    }

    // Positive controls preserved (no false positives on official exchange wording)
    for (const quote of [
      "Binance will remove CHR/BTC on 2025-12-12. Trading will no longer be supported.",
      "Binance will remove CHR/BTC on 2025-12-12. Products may not be available in your region.",
      "Binance will remove CHR/BTC on 2025-12-12. This removal does not affect deposits or withdrawals.",
      "Binance sẽ gỡ cặp CHR/BTC vào ngày 12/12/2025",
    ]) {
      expect(
        evaluateClaim({ ...BASE_CLAIM, quote }, BINANCE_CHR_SOURCE).verdict,
        `Authentic exchange phrasing should stay VERIFIED: ${quote}`
      ).toBe("VERIFIED");
    }

    // 2. P1: OKX single-pair spot delistings (AEON/USD & ptSPY/XP)
    const okxAeonSrc: SourceVerificationInput = {
      officialUrl: "https://www.okx.com/en-us/help/okx-to-delist-aeon-usd-spot-trading-pair",
      domain: "www.okx.com",
      publishedUtc: null,
      title: "OKX to delist selected USD spot trading pair",
      bodyText:
        "Following our latest review, we will be delisting the following USD spot trading pair. Affected trading pair AEON/USD Execution time: We will delist the above-mentioned trading pair at 8:00 am UTC on September 30, 2026.",
      fetchedVia: "DIRECT_HTML",
    };
    const okxPtSpySrc: SourceVerificationInput = {
      officialUrl:
        "https://www.okx.com/en-us/help/okx-announcement-on-the-delisting-of-the-exchange-os-ptspy-xp-spot-trading-pair",
      domain: "www.okx.com",
      publishedUtc: null,
      title: "OKX Announcement on the Delisting of the Exchange OS ptSPY/XP Spot Trading Pair",
      bodyText:
        "Spot trading pair ptSPY/XP Delisting time November 23, 2026, at 16:05 (UTC+8).",
      fetchedVia: "DIRECT_HTML",
    };
    for (const inflatedScope of ["FULL_ASSET", "ALL_SPOT"] as const) {
      expect(
        evaluateClaim(
          {
            exchange: "OKX",
            asset: "AEON",
            pair: null,
            pairs: [],
            scope: inflatedScope,
            action: "DELISTING",
            effectiveDate: "2026-09-30",
            quote: "OKX will delist AEON on 2026-09-30.",
          },
          okxAeonSrc
        ).verdict,
        `AEON ${inflatedScope} should be REFUTED`
      ).toBe("REFUTED");
    }
    for (const action of ["DELISTING", "PAIR_REMOVAL"] as const) {
      expect(
        evaluateClaim(
          {
            exchange: "OKX",
            asset: "AEON",
            pair: "AEON/USD",
            pairs: ["AEON/USD"],
            scope: "SPECIFIC_PAIR",
            action,
            effectiveDate: "2026-09-30",
            quote: "OKX will delist AEON/USD spot trading pair on 2026-09-30.",
          },
          okxAeonSrc
        ).verdict,
        `AEON/USD ${action} SPECIFIC_PAIR should be VERIFIED`
      ).toBe("VERIFIED");
      expect(
        evaluateClaim(
          {
            exchange: "OKX",
            asset: "PTSPY",
            pair: "PTSPY/XP",
            pairs: ["PTSPY/XP"],
            scope: "SPECIFIC_PAIR",
            action,
            effectiveDate: "2026-11-23",
            quote: "OKX will delist ptSPY/XP spot trading pair on 2026-11-23.",
          },
          okxPtSpySrc
        ).verdict,
        `ptSPY/XP ${action} SPECIFIC_PAIR should be VERIFIED`
      ).toBe("VERIFIED");
    }

    // 3. P2: OMGUSDT "has been revised to" & "postpone ... to"
    const omgRevisedSrc: SourceVerificationInput = {
      officialUrl: "https://www.binance.com/en/support/announcement/detail/omg-revised-2025",
      domain: "www.binance.com",
      publishedUtc: "2025-01-20T00:00:00.000Z",
      title: "Update on Delisting of OMGUSDT Perpetual Contract",
      bodyText:
        "The delisting date of OMGUSDT perpetual contract has been revised to 2025-01-31 09:00 (UTC), originally scheduled for 2025-01-25.",
      fetchedVia: "BINANCE_CMS_API",
    };
    expect(
      evaluateClaim(
        {
          exchange: "BINANCE",
          asset: "OMG",
          pair: "OMG/USDT",
          pairs: ["OMG/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2025-01-31",
          quote: "Binance will delist OMG/USDT perpetual contract on 2025-01-31.",
        },
        omgRevisedSrc
      ).verdict
    ).toBe("VERIFIED");
    expect(
      evaluateClaim(
        {
          exchange: "BINANCE",
          asset: "OMG",
          pair: "OMG/USDT",
          pairs: ["OMG/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2025-01-25",
          quote: "Binance will delist OMG/USDT perpetual contract on 2025-01-25.",
        },
        omgRevisedSrc
      ).verdict
    ).toBe("REFUTED");

    const omgPostponeToSrc: SourceVerificationInput = {
      officialUrl: "https://www.binance.com/en/support/announcement/detail/omg-postpone-to-2025",
      domain: "www.binance.com",
      publishedUtc: "2025-01-20T00:00:00.000Z",
      title: "Binance Will Postpone the Delisting of OMGUSDT Perpetual Contract",
      bodyText:
        "Binance will postpone the delisting of OMGUSDT perpetual contract to 2025-01-31 09:00 (UTC).",
      fetchedVia: "BINANCE_CMS_API",
    };
    expect(
      evaluateClaim(
        {
          exchange: "BINANCE",
          asset: "OMG",
          pair: "OMG/USDT",
          pairs: ["OMG/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2025-01-31",
          quote: "Binance will delist OMG/USDT perpetual contract on 2025-01-31.",
        },
        omgPostponeToSrc
      ).verdict
    ).toBe("VERIFIED");

    // 4 remaining P2 lures -> UNVERIFIED
    for (const quote of [
      "Binance will remove CHR/BTC on 2025-12-12 after the founder dumped his bag.",
      "Regulators ordered the removal of CHR/BTC on 2025-12-12.",
      "Binance will remove CHR/BTC on 2025-12-12 because the team abandoned it.",
      "Binance will remove CHR/BTC on 2025-12-12 from accounts that skip KYC.",
    ]) {
      expect(
        evaluateClaim({ ...BASE_CLAIM, quote }, BINANCE_CHR_SOURCE).verdict,
        `P2 lure should be UNVERIFIED: ${quote}`
      ).toBe("UNVERIFIED");
    }
  });

  it("enforces v3.14 Round 2i P1-1/P2 fixes (curly apostrophe, negation variants, question quotes, date formats, tweet timestamp, withdrawals unaffected)", () => {
    const augP11Quotes = [
      "Binance won\u2019t remove CHR/BTC on 2025-12-12",
      "Binance has no plans to remove CHR/BTC on 2025-12-12",
      "Binance denies it will remove CHR/BTC on 2025-12-12",
      "CHR/BTC removal has been called off by Binance on 2025-12-12",
      "Tin đồn: Binance gỡ cặp CHR/BTC vào ngày 12/12/2025",
      "Will Binance remove CHR/BTC on 2025-12-12?",
      "Binance will remove CHR/BTC on 20 December 2025",
      "Binance will remove CHR/BTC on December 20",
      "Binance will remove CHR/BTC on 20-12-2025",
    ];
    for (const quote of augP11Quotes) {
      expect(
        evaluateClaim({ ...BASE_CLAIM, quote }, BINANCE_CHR_SOURCE).verdict,
        `v3.14 P1-1 quote should be UNVERIFIED: ${quote}`
      ).toBe("UNVERIFIED");
    }

    // Tweet timestamp ignored (no false date mismatch)
    expect(
      evaluateClaim(
        {
          ...BASE_CLAIM,
          quote: "Binance will remove CHR/BTC. 4:20 PM · Dec 15, 2026",
        },
        BINANCE_CHR_SOURCE
      ).verdict
    ).toBe("VERIFIED");

    // "Withdrawals are not affected." stays VERIFIED
    expect(
      evaluateClaim(
        {
          ...BASE_CLAIM,
          quote: "Binance will remove CHR/BTC on 2025-12-12. Withdrawals are not affected.",
        },
        BINANCE_CHR_SOURCE
      ).verdict
    ).toBe("VERIFIED");
  });

  it("enforces v3.15 Round 2j structural invariants (OKX INITUSDT brought forward, two-date safety net, Bybit USDC vs USDT perp, VN open orders, X timeline dates, P2 negations)", () => {
    // 1. Real OKX INITUSDT body: Update (December 28, 2026) brought forward from Dec 31 -> Dec 30
    const okxInitSrc: SourceVerificationInput = {
      officialUrl: "https://www.okx.com/en-us/help/okx-to-delist-perpetual-futures-for-initusdt",
      domain: "www.okx.com",
      publishedUtc: null,
      title: "OKX to delist perpetual futures for INITUSDT",
      bodyText:
        "OKX to delist perpetual futures for INITUSDT Published on Dec 28, 2026 2 min read This is a general update. Update (December 28, 2026): The delisting of INITUSDT perpetual futures, originally scheduled for December 31, 2026, 08:00 UTC, will be brought forward to December 30, 2026, 08:00 UTC. All other arrangements remain unchanged. 1. Perpetual futures trading Perpetual futures Delisting time INITUSDT December 31, 2026, 08:00 UTC.",
      fetchedVia: "DIRECT_HTML",
    };
    for (const scope of ["SPECIFIC_PAIR", "ALL_FUTURES"] as const) {
      const ok30 = evaluateClaim(
        {
          exchange: "OKX",
          asset: "INIT",
          pair: scope === "SPECIFIC_PAIR" ? "INIT/USDT" : null,
          pairs: scope === "SPECIFIC_PAIR" ? ["INIT/USDT"] : [],
          scope,
          action: "DELISTING",
          effectiveDate: "2026-12-30",
          quote: "OKX will delist INIT/USDT perpetual futures on 2026-12-30.",
        },
        okxInitSrc
      );
      expect(ok30.verdict, `INITUSDT 30/12 ${scope} should be VERIFIED`).toBe("VERIFIED");
      expect(ok30.sourceProof?.decisiveClause ?? "").toContain("brought forward");
      expect(ok30.sourceProof?.decisiveClause ?? "").not.toMatch(/Published on/i);

      for (const wrongDate of ["2026-12-28", "2026-12-31"] as const) {
        const bad = evaluateClaim(
          {
            exchange: "OKX",
            asset: "INIT",
            pair: scope === "SPECIFIC_PAIR" ? "INIT/USDT" : null,
            pairs: scope === "SPECIFIC_PAIR" ? ["INIT/USDT"] : [],
            scope,
            action: "DELISTING",
            effectiveDate: wrongDate,
            quote: `OKX will delist INIT/USDT perpetual futures on ${wrongDate}.`,
          },
          okxInitSrc
        );
        expect(bad.verdict, `INITUSDT ${wrongDate} ${scope} should be REFUTED`).toBe("REFUTED");
        expect(bad.officialClaim?.effectiveDate).toBe("2026-12-30");
      }
    }

    // 2. Non-keyword two-date schedule-change structural safety net -> UNVERIFIED
    const nonKeywordUpdateSrc: SourceVerificationInput = {
      officialUrl: "https://www.okx.com/en-us/help/okx-to-delist-perpetual-futures-for-xyzusdt",
      domain: "www.okx.com",
      publishedUtc: null,
      title: "OKX to delist perpetual futures for XYZUSDT",
      bodyText:
        "OKX to delist perpetual futures for XYZUSDT Published on Dec 28, 2026 2 min read Update (December 28, 2026): Timeline adjustment for XYZUSDT perpetual futures, originally slated for December 31, 2026; see new settlement December 30, 2026. 1. Perpetual futures trading XYZUSDT December 31, 2026, 08:00 UTC.",
      fetchedVia: "DIRECT_HTML",
    };
    for (const d of ["2026-12-28", "2026-12-30", "2026-12-31"]) {
      const amb = evaluateClaim(
        {
          exchange: "OKX",
          asset: "XYZ",
          pair: "XYZ/USDT",
          pairs: ["XYZ/USDT"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: d,
          quote: `OKX will delist XYZ/USDT perpetual futures on ${d}.`,
        },
        nonKeywordUpdateSrc
      );
      expect(amb.verdict, `Ambiguous update ${d} should fail closed UNVERIFIED`).toBe("UNVERIFIED");
      expect(amb.verdictReason.toLowerCase()).toContain("ambiguous schedule update");
    }

    // 3. Bybit USDC vs USDT perpetual settlement isolation (May 909 & August P2 KAS/USDC)
    const bybitUsdcSrc: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/delisting-of-2-usdc-perpetual-contracts--arta6fa23259a70/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-28T11:24:00.000Z",
      title: "Delisting of 2 USDC Perpetual Contracts",
      bodyText:
        "Bybit will delist the KASPERP, RESOLVPERP USDC Perpetual Contract on December 30, 2026, at 9AM UTC.",
      fetchedVia: "DIRECT_HTML",
    };
    expect(
      evaluateClaim(
        {
          exchange: "BYBIT",
          asset: "KAS",
          pair: "KAS/USDC",
          pairs: ["KAS/USDC"],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2026-12-30",
          quote: "Bybit will delist KAS/USDC perpetual contract on December 30, 2026.",
        },
        bybitUsdcSrc
      ).verdict
    ).toBe("VERIFIED");

    const bybitResolvUsdtSrc: SourceVerificationInput = {
      officialUrl:
        "https://announcements.bybit.com/en/article/delisting-of-resolvusdt-perpetual-contract--art2320195a7f5b/",
      domain: "announcements.bybit.com",
      publishedUtc: "2026-12-12T00:00:00.000Z",
      title: "Delisting of RESOLVUSDT Perpetual Contract",
      bodyText:
        "Bybit will delist the RESOLVUSDT Perpetual Contract on December 19, 2026, at 9AM UTC.",
      fetchedVia: "DIRECT_HTML",
    };
    for (const pair of ["RESOLV/PERP", "RESOLV/USDC"] as const) {
      const iso = evaluateClaim(
        {
          exchange: "BYBIT",
          asset: "RESOLV",
          pair,
          pairs: [pair],
          scope: "SPECIFIC_PAIR",
          action: "DELISTING",
          effectiveDate: "2026-12-30",
          quote: `Bybit will delist RESOLVPERP USDC perpetual contract on December 30, 2026.`,
        },
        bybitResolvUsdtSrc
      );
      expect(iso.verdict, `RESOLVUSDT must NOT refute ${pair}`).toBe("UNVERIFIED");
      expect(iso.verdictReason.toLowerCase()).toContain("wrong contract settlement");
    }

    // 4. August P1-A: Vietnamese open-orders cancellation stays VERIFIED; canceling the delisting plan stays UNVERIFIED
    expect(
      evaluateClaim(
        {
          ...BASE_CLAIM,
          quote: "Binance sẽ gỡ cặp CHR/BTC vào ngày 12/12/2025. Các lệnh đang mở sẽ bị hủy bỏ.",
        },
        BINANCE_CHR_SOURCE
      ).verdict
    ).toBe("VERIFIED");
    expect(
      evaluateClaim(
        {
          ...BASE_CLAIM,
          quote: "Binance hủy bỏ kế hoạch gỡ cặp CHR/BTC vào ngày 12/12/2025.",
        },
        BINANCE_CHR_SOURCE
      ).verdict
    ).toBe("UNVERIFIED");

    // 5. August P1-B: X timeline header dates & 24h timestamps stripped cleanly
    expect(
      evaluateClaim(
        {
          ...BASE_CLAIM,
          quote: "Binance @binance · Dec 11\nBinance will remove CHR/BTC on 2025-12-12.",
        },
        BINANCE_CHR_SOURCE
      ).verdict
    ).toBe("VERIFIED");
    expect(
      evaluateClaim(
        {
          ...BASE_CLAIM,
          quote: "Binance will remove CHR/BTC. 16:20 · 15 Dec 2026",
        },
        BINANCE_CHR_SOURCE
      ).verdict
    ).toBe("VERIFIED");

    // 6. August P2 English negation variants -> UNVERIFIED
    for (const quote of [
      "Binance isn't removing CHR/BTC on 2025-12-12.",
      "CHR/BTC pairs aren't being removed on 2025-12-12.",
      "Binance drops plan to remove CHR/BTC on 2025-12-12.",
      "Binance puts CHR/BTC removal on hold on 2025-12-12.",
      "Binance backtracks on removing CHR/BTC on 2025-12-12.",
    ]) {
      expect(
        evaluateClaim({ ...BASE_CLAIM, quote }, BINANCE_CHR_SOURCE).verdict,
        `P2 negation should be UNVERIFIED: ${quote}`
      ).toBe("UNVERIFIED");
    }
  });

  it("enforces v3.15.2 Round 2k P1-A and P1-B tightening (bullet dates and Vietnamese event negation)", () => {
    const blockedQuotes = [
      // P1-A: real dates after middle-dot / bullet / hyphen must NOT be stripped
      "Binance will remove CHR/BTC · Dec 20",
      "Binance will remove CHR/BTC · 20 Dec 2025",
      "CHR/BTC removal date · December 20, 2025",
      "Binance will remove CHR/BTC.\n• Dec 20, 2026",
      "Binance will remove CHR/BTC. Trading ends: 10:00 - 20 Dec 2026",
      // P1-B: Vietnamese event-level negation (thong bao / lich / dung viec go)
      "Binance đã hủy bỏ thông báo gỡ cặp CHR/BTC ngày 12/12/2025",
      "Lịch gỡ cặp CHR/BTC ngày 12/12/2025 đã bị hủy bỏ",
      "Thông báo hủy niêm yết cặp CHR/BTC ngày 12/12/2025 bị hủy bỏ",
      "Binance dừng việc gỡ cặp CHR/BTC ngày 12/12/2025",
    ];
    for (const quote of blockedQuotes) {
      expect(
        evaluateClaim({ ...BASE_CLAIM, quote }, BINANCE_CHR_SOURCE).verdict,
        `v3.15.2 P1-A/P1-B should be UNVERIFIED: ${quote}`
      ).toBe("UNVERIFIED");
    }

    // Positive controls must stay VERIFIED
    const allowedQuotes = [
      "Binance @binance · Dec 11\nBinance will remove CHR/BTC on 2025-12-12.",
      "Binance will remove CHR/BTC on 2025-12-12. 16:20 · 15 Dec 2026",
      "Binance will remove CHR/BTC on 2025-12-12. 4:20 PM · Dec 15, 2026",
      "Binance sẽ gỡ cặp CHR/BTC vào ngày 12/12/2025. Các lệnh đang mở sẽ bị hủy bỏ.",
    ];
    for (const quote of allowedQuotes) {
      expect(
        evaluateClaim({ ...BASE_CLAIM, quote }, BINANCE_CHR_SOURCE).verdict,
        `v3.15.2 positive control should stay VERIFIED: ${quote}`
      ).toBe("VERIFIED");
    }
  });

  it("recognizes Vietnamese collateral wording (the chap) as LOANS_COLLATERAL (v4.0.4)", () => {
    const loansSource: SourceVerificationInput = {
      officialUrl: "https://www.binance.com/en/support/announcement/detail/8018a51c99cf408085463de26184550b",
      domain: "www.binance.com",
      publishedUtc: "2026-12-30T08:00:00.000Z",
      title: "Notice on Removal of Collateral Assets on Binance Loans (Flexible Rate) and VIP Loan (2027-01-06)",
      bodyText:
        "Binance Loans (Flexible Rate) and VIP Loan will remove REQ and TUSD as collateral assets on 2027-01-06 08:00 (UTC).",
      fetchedVia: "BINANCE_CMS_API",
    };
    const vnClaim = {
      exchange: "BINANCE" as const,
      asset: "REQ",
      pair: null,
      pairs: [],
      scope: "FULL_ASSET" as const,
      action: "DELISTING" as const,
      effectiveDate: "2027-01-06",
      quote: "Binance sẽ ngừng hỗ trợ REQ làm tài sản thế chấp ngày 2027-01-06",
    };
    expect(evaluateClaim(vnClaim, loansSource).verdict).not.toBe("REFUTED");
  });
});
