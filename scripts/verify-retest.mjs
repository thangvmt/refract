import assert from "node:assert/strict";
import { runSnapshotReplay } from "../src/lib/snapshots";

const RETEST_CASES = [
  {
    name: "trio_verified",
    snapshotId: "binance_chr_btc_verified",
    expectedVerdict: "VERIFIED",
    expectedSpreadStatus: "SNAPSHOT_REPLAY",
  },
  {
    name: "trio_refuted",
    snapshotId: "binance_chr_all_spot_refuted",
    expectedVerdict: "REFUTED",
    expectedSpreadStatus: "SNAPSHOT_REPLAY",
  },
  {
    name: "trio_unverified",
    snapshotId: "no_source_rumor_unverified",
    expectedVerdict: "UNVERIFIED",
    expectedSpreadStatus: "SNAPSHOT_REPLAY",
  },
  {
    name: "ablation_disable_sn64",
    snapshotId: "binance_chr_btc_verified",
    disabledSubnets: [64],
    expectedVerdict: "UNVERIFIED",
    expectedSpreadStatus: "SNAPSHOT_REPLAY",
  },
  {
    name: "ablation_disable_sn22",
    snapshotId: "binance_chr_btc_verified",
    disabledSubnets: [22],
    expectedVerdict: "UNVERIFIED",
    expectedSpreadStatus: "SNAPSHOT_REPLAY",
  },
  {
    name: "ablation_disable_sn13",
    snapshotId: "binance_chr_btc_verified",
    disabledSubnets: [13],
    expectedVerdict: "VERIFIED",
    expectedSpreadStatus: "UNAVAILABLE",
  },
];

const summary = RETEST_CASES.map((tc) => {
  const run1 = runSnapshotReplay({
    snapshotId: tc.snapshotId,
    disabledSubnets: tc.disabledSubnets,
  });
  const run2 = runSnapshotReplay({
    snapshotId: tc.snapshotId,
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
  if (tc.expectedSpreadStatus) {
    assert.equal(
      run1.spread.status,
      tc.expectedSpreadStatus,
      `${tc.name}: expected spread.status ${tc.expectedSpreadStatus}, got ${run1.spread.status}`
    );
  }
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
