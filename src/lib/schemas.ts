import { z } from "zod";

export const ClaimActionSchema = z.enum([
  "LISTING",
  "DELISTING",
  "PAIR_REMOVAL",
  "TRADING_HALT",
  "REGULATORY_ACTION",
  "UNKNOWN",
]);
export type ClaimAction = z.infer<typeof ClaimActionSchema>;

export const ClaimScopeSchema = z.enum([
  "SPECIFIC_PAIR",
  "ALL_SPOT",
  "ALL_FUTURES",
  "FULL_ASSET",
  "PLATFORM_WIDE",
  "UNKNOWN",
]);
export type ClaimScope = z.infer<typeof ClaimScopeSchema>;

export const ClaimFieldsSchema = z.object({
  exchange: z.string().min(1),
  asset: z.string().min(1),
  pair: z.string().nullable(),
  pairs: z.array(z.string()).optional(),
  scope: ClaimScopeSchema,
  action: ClaimActionSchema,
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  quote: z.string(),
});
export type ClaimFields = z.infer<typeof ClaimFieldsSchema>;

export const VerdictSchema = z.enum([
  "VERIFIED",
  "REFUTED",
  "DISPUTED",
  "UNVERIFIED",
]);
export type Verdict = z.infer<typeof VerdictSchema>;

export const FieldDiffSchema = z.object({
  field: z.enum([
    "exchange",
    "asset",
    "action",
    "scope",
    "pair",
    "effectiveDate",
    "product",
    "amount",
  ]),
  claimedValue: z.string().nullable(),
  officialValue: z.string().nullable(),
  status: z.enum(["MATCH", "MISMATCH", "MISSING"]),
});
export type FieldDiff = z.infer<typeof FieldDiffSchema>;

export const SourceProofSchema = z.object({
  officialUrl: z.string().url(),
  domain: z.string().min(1),
  publishedUtc: z.string().nullable(),
  title: z.string().min(1),
  decisiveClause: z.string().min(1),
  fetchedVia: z.enum([
    "BINANCE_CMS_API",
    "UPBIT_NOTICE_API",
    "NEXT_DATA_JSON",
    "DIRECT_HTML",
    "SN22_EXTRACT",
    "SNAPSHOT",
  ]),
  discoveredBy: z
    .enum([
      "DIRECT_OFFICIAL_FEED",
      "SN22_DESEARCH",
      "BOTH",
      "URL_HINT",
      "SNAPSHOT",
    ])
    .optional(),
});
export type SourceProof = z.infer<typeof SourceProofSchema>;

export const SpreadPostSchema = z.object({
  platform: z.enum(["X", "REDDIT"]),
  author: z.string(),
  url: z.string().url(),
  timestampUtc: z.string(),
  snippet: z.string(),
});
export type SpreadPost = z.infer<typeof SpreadPostSchema>;

export const SpreadContextSchema = z.object({
  status: z.enum(["LIVE_SUBNET", "SNAPSHOT_REPLAY", "UNAVAILABLE"]),
  sampleSizeN: z.number().int().nonnegative(),
  rawSampleSizeN: z.number().int().nonnegative().optional(),
  relevantSampleSizeN: z.number().int().nonnegative().optional(),
  firstSeenUtc: z.string().nullable(),
  earliestPosts: z.array(SpreadPostSchema),
});
export type SpreadContext = z.infer<typeof SpreadContextSchema>;

export const MediaSignalsSchema = z.object({
  status: z.enum(["SIGNAL_DETECTED", "UNKNOWN"]),
  format: z.enum(["PNG", "JPEG", "WEBP", "UNKNOWN"]),
  byteLength: z.number().int().nonnegative(),
  softwareTags: z.array(z.string()),
  hasExif: z.boolean(),
  hasC2pa: z.boolean(),
  note: z.string().min(1),
});
export type MediaSignals = z.infer<typeof MediaSignalsSchema>;

export const SubnetStatusSchema = z.enum([
  "LIVE_SUBNET",
  "SNAPSHOT_REPLAY",
  "LOCAL_RULE",
  "UNAVAILABLE",
]);
export type SubnetStatus = z.infer<typeof SubnetStatusSchema>;

export const SubnetTraceEntrySchema = z.object({
  netUid: z.number().int().positive().nullable(),
  name: z.string().min(1),
  endpoint: z.string().min(1),
  status: SubnetStatusSchema,
  httpStatus: z.number().int().nullable(),
  latencyMs: z.number().nonnegative(),
  actualCostUsd: z.number().nonnegative().nullable(),
  payloadSha256: z.string().nullable(),
  role: z.string().min(1),
});
export type SubnetTraceEntry = z.infer<typeof SubnetTraceEntrySchema>;

export const FinneyAnchorSchema = z.object({
  network: z.literal("finney-mainnet"),
  blockNumber: z.number().int().positive(),
  blockHash: z.string().regex(/^0x[a-f0-9]{64}$/),
  anchoredAtUtc: z.string(),
  rpcProvider: z.enum(["SN19_BLOCKMACHINE", "OPENTENSOR_FINNEY"]).optional(),
  latencyMs: z.number().nonnegative().optional(),
});
export type FinneyAnchor = z.infer<typeof FinneyAnchorSchema>;

export const CrossAuditSchema = z.object({
  netUid: z.literal(28),
  provider: z.literal("SN28_SAYGM"),
  status: z.enum(["LIVE_SUBNET", "SNAPSHOT_REPLAY", "UNAVAILABLE"]),
  model: z.string().nullable(),
  agreement: z.enum(["AGREE", "CAVEAT", "CONFLICT", "UNAVAILABLE"]),
  blindVerdict: VerdictSchema.optional(),
  evidenceQuote: z.string().optional(),
  summary: z.string().min(1),
  latencyMs: z.number().nonnegative(),
  actualCostUsd: z.number().nonnegative().nullable(),
});
export type CrossAudit = z.infer<typeof CrossAuditSchema>;

export const ProofReceiptSchema = z.object({
  receiptVersion: z.literal("1.0"),
  receiptHash: z.string().regex(/^[a-f0-9]{64}$/),
  mode: z.enum(["LIVE", "SNAPSHOT"]),
  verdict: VerdictSchema,
  verdictReason: z.string().min(1),
  claim: ClaimFieldsSchema,
  officialClaim: ClaimFieldsSchema.nullable(),
  fieldDiffs: z.array(FieldDiffSchema),
  sourceProof: SourceProofSchema.nullable(),
  spread: SpreadContextSchema,
  mediaSignals: MediaSignalsSchema,
  subnetTrace: z.array(SubnetTraceEntrySchema),
  finneyAnchor: FinneyAnchorSchema.nullable().optional(),
  crossAudit: CrossAuditSchema.nullable().optional(),
  unverifiedExtraText: z.array(z.string()).optional(),
  generatedAtUtc: z.string(),
});
export type ProofReceipt = z.infer<typeof ProofReceiptSchema>;
