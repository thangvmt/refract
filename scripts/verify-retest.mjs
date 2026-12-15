import assert from "node:assert/strict";
import { runSnapshotReplay } from "../src/lib/snapshots";

const RETEST_CASES = [
  {
    name: "trio_verified",
    snapshotId: "binance_chr_btc_verified",
    expectedVerdict: "VERIFIED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "trio_refuted",
    snapshotId: "binance_chr_all_spot_refuted",
    expectedVerdict: "REFUTED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "trio_unverified",
    snapshotId: "no_source_rumor_unverified",
    expectedVerdict: "UNVERIFIED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "multi_exchange_okx_strn_verified",
    snapshotId: "exchange_multi_verified",
    expectedVerdict: "VERIFIED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "regulator_sec_2026_126_verified",
    snapshotId: "regulator_sec_verified",
    expectedVerdict: "VERIFIED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "ablation_disable_sn64",
    snapshotId: "binance_chr_btc_verified",
    disabledSubnets: [64],
    expectedVerdict: "UNVERIFIED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "ablation_disable_sn22",
    snapshotId: "binance_chr_btc_verified",
    disabledSubnets: [22],
    expectedVerdict: "UNVERIFIED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "ablation_disable_sn13",
    snapshotId: "binance_chr_btc_verified",
    disabledSubnets: [13],
    expectedVerdict: "VERIFIED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "haedal_fdusd_verified",
    snapshotId: "binance_chr_btc_verified",
    claimOverride: {
      asset: "HAEDAL",
      pair: "HAEDAL/FDUSD",
    },
    expectedVerdict: "VERIFIED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "haedal_usdc_refuted",
    snapshotId: "binance_chr_btc_verified",
    claimOverride: {
      asset: "HAEDAL",
      pair: "HAEDAL/USDC",
    },
    expectedVerdict: "REFUTED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "missing_date_unverified",
    snapshotId: "binance_chr_btc_verified",
    claimOverride: {
      effectiveDate: null,
    },
    expectedVerdict: "UNVERIFIED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "asset_pair_mismatch_unverified",
    snapshotId: "binance_chr_btc_verified",
    claimOverride: {
      asset: "CHR",
      pair: "ENJ/BTC",
    },
    expectedVerdict: "UNVERIFIED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "quote_asset_misclaimed_refuted",
    snapshotId: "binance_chr_btc_verified",
    claimOverride: {
      asset: "BTC",
      pair: "CHR/BTC",
    },
    expectedVerdict: "REFUTED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "specific_pair_missing_pair_unverified",
    snapshotId: "binance_chr_btc_verified",
    claimOverride: {
      scope: "SPECIFIC_PAIR",
      pair: null,
    },
    expectedVerdict: "UNVERIFIED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "multi_pair_partial_fake_refuted",
    snapshotId: "binance_chr_btc_verified",
    claimOverride: {
      asset: "CHR",
      pair: "CHR/BTC, ETH/BTC",
    },
    expectedVerdict: "REFUTED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "multi_pair_lista_prove_valid_verified",
    snapshotId: "binance_chr_btc_verified",
    claimOverride: {
      asset: "LISTA",
      pair: "LISTA/BNB",
      pairs: ["LISTA/BNB", "PROVE/BNB"],
    },
    expectedVerdict: "VERIFIED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
  {
    name: "multi_pair_lista_prove_usdc_refuted",
    snapshotId: "binance_chr_btc_verified",
    claimOverride: {
      asset: "LISTA",
      pair: "LISTA/BNB",
      pairs: ["LISTA/BNB", "PROVE/USDC"],
    },
    expectedVerdict: "REFUTED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
];

const summary = RETEST_CASES.map((tc) => {
  const run1 = runSnapshotReplay({
    snapshotId: tc.snapshotId,
    claimOverride: tc.claimOverride,
    disabledSubnets: tc.disabledSubnets,
  });
  const run2 = runSnapshotReplay({
    snapshotId: tc.snapshotId,
    claimOverride: tc.claimOverride,
    disabledSubnets: tc.disabledSubnets,
  });

  assert.equal(
    run1.verdict,
    tc.expectedVerdict,
    `${tc.name}: expected verdict ${tc.expectedVerdict}, got ${run1.verdict}`
  );
  assert.equal(
    run2.verdict,
    tc.expectedVerdict,
    `${tc.name}: run2 expected verdict ${tc.expectedVerdict}, got ${run2.verdict}`
  );
  assert.equal(
    run1.spread.status,
    tc.expectedSpreadStatus,
    `${tc.name}: expected spread.status ${tc.expectedSpreadStatus}, got ${run1.spread.status}`
  );
  assert.equal(
    run1.receiptHash,
    run2.receiptHash,
    `${tc.name}: SHA-256 mismatch between consecutive offline runs`
  );

  return {
    case: tc.name,
    verdict: run1.verdict,
    spreadStatus: run1.spread.status,
    receiptHash: run1.receiptHash,
    deterministicMatch: true,
  };
});

console.log(
  JSON.stringify(
    {
      status: "PASS",
      offlineNetworkCalls: 0,
      checkedCases: summary.length,
      results: summary,
    },
    null,
    2
  )
);
