import type { ClaimAction, ClaimScope, ProofReceipt, SubnetStatus, Verdict } from "@/lib/schemas";

export type SnapshotScenarioId =
  | "binance_chr_all_spot_refuted"
  | "binance_chr_btc_verified"
  | "no_source_rumor_unverified";

export type VerifyPool = "SNAPSHOT" | "PUBLIC" | "JUDGE" | "BYOK";

export interface VerifyApiResponse {
  receipt: ProofReceipt;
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
  querySlug: "refuted" | "verified" | "unverified";
  shortTitle: string;
  label: string;
  expectedVerdict: Verdict;
  summary: string;
}

export const SNAPSHOT_SCENARIO_META: SnapshotScenarioMeta[] = [
  {
    id: "binance_chr_all_spot_refuted",
    querySlug: "refuted",
    shortTitle: "CHR All Spot (Edited)",
    label: "Edited Screenshot: 'Delist CHR from All Spot Pairs'",
    expectedVerdict: "REFUTED",
    summary: "Catches F12 scope inflation: ALL_SPOT vs SPECIFIC_PAIR (CHR/BTC).",
  },
  {
    id: "binance_chr_btc_verified",
    querySlug: "verified",
    shortTitle: "CHR/BTC Pair Removal",
    label: "Binance 2025-12-12 CHR/BTC Pair Removal",
    expectedVerdict: "VERIFIED",
    summary: "Authentic pair-removal clause matched against Binance CMS API.",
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
