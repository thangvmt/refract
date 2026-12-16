import type { ClaimAction, ClaimScope, ProofReceipt, SubnetStatus, Verdict } from "@/lib/schemas";

export type SnapshotScenarioId =
  | "binance_chr_all_spot_refuted"
  | "binance_chr_btc_verified"
  | "exchange_multi_verified"
  | "regulator_sec_verified"
  | "no_source_rumor_unverified";

export type VerifyPool = "SNAPSHOT" | "PUBLIC" | "JUDGE" | "BYOK";

export interface VerifyApiResponse {
  receipt: ProofReceipt;
  proofSignature?: string;
  cacheHit: boolean;
  pool: VerifyPool;
  actualCostUsd: number;
}

export interface VerifyApiError {
  error: string;
  issues?: string[];
  pool?: string;
  budget_mode?: string;
  fallbackMode?: "SNAPSHOT";
}

export interface SnapshotScenarioMeta {
  id: SnapshotScenarioId;
  querySlug: "refuted" | "verified" | "okx" | "sec" | "unverified";
  shortTitle: string;
  label: string;
  expectedVerdict: Verdict;
  summary: string;
}

export const SNAPSHOT_SCENARIO_META: SnapshotScenarioMeta[] = [
  {
    id: "binance_chr_all_spot_refuted",
    querySlug: "refuted",
    shortTitle: "Binance F12 Inflation",
    label: "Edited Screenshot: 'Delist CHR from All Spot Pairs'",
    expectedVerdict: "REFUTED",
    summary: "Catches F12 scope inflation: ALL_SPOT vs SPECIFIC_PAIR (CHR/BTC).",
  },
  {
    id: "binance_chr_btc_verified",
    querySlug: "verified",
    shortTitle: "Binance CHR/BTC Pair",
    label: "Binance 2025-12-12 CHR/BTC Pair Removal",
    expectedVerdict: "VERIFIED",
    summary: "Authentic pair-removal clause matched against Binance CMS API.",
  },
  {
    id: "exchange_multi_verified",
    querySlug: "okx",
    shortTitle: "OKX STRN/USDT Listing",
    label: "OKX 2026-12-09 STRN/USDT Spot Listing",
    expectedVerdict: "VERIFIED",
    summary: "Multi-exchange HTML proof matched against www.okx.com.",
  },
  {
    id: "regulator_sec_verified",
    querySlug: "sec",
    shortTitle: "SEC 2026-126 Crypto",
    label: "SEC 2026-12-08 Broker-Dealer Crypto Proposal",
    expectedVerdict: "VERIFIED",
    summary: "Regulator press release matched directly on www.sec.gov.",
  },
  {
    id: "no_source_rumor_unverified",
    querySlug: "unverified",
    shortTitle: "Missing Source Rumor",
    label: "Unverified Rumor Screenshot (No Primary Source)",
    expectedVerdict: "UNVERIFIED",
    summary: "Fail-closed: zero allowlisted source -> never marks VERIFIED.",
  },
];

export const CLAIM_ACTION_OPTIONS: ClaimAction[] = [
  "PAIR_REMOVAL",
  "DELISTING",
  "LISTING",
  "TRADING_HALT",
  "REGULATORY_ACTION",
  "UNKNOWN",
];

export const CLAIM_SCOPE_OPTIONS: ClaimScope[] = [
  "SPECIFIC_PAIR",
  "ALL_SPOT",
  "ALL_FUTURES",
  "FULL_ASSET",
  "PLATFORM_WIDE",
  "UNKNOWN",
];

export function statusBadgeLabel(status: SubnetStatus): string {
  switch (status) {
    case "LIVE_SUBNET":
      return "LIVE_SUBNET";
    case "SNAPSHOT_REPLAY":
      return "SNAPSHOT_REPLAY";
    case "LOCAL_RULE":
      return "LOCAL_RULE";
    case "UNAVAILABLE":
      return "UNAVAILABLE";
  }
}
