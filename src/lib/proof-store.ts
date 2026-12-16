import { z } from "zod";
import { createMemoryBudgetStore, type BudgetStore } from "./budget-guard";
import { resolveBudgetStore } from "./route-guard";
import { FinneyAnchorSchema, ProofReceiptSchema, type ProofReceipt } from "./schemas";
import { runSnapshotReplay, type SnapshotScenario } from "./snapshots";

export type SnapshotScenarioId = SnapshotScenario["id"];

export const PROOF_TTL_SECONDS = 30 * 24 * 60 * 60;
export const PROOF_DAILY_IP_LIMIT = 20;

export const SNAPSHOT_PROOF_SLUG_TO_ID: Record<string, SnapshotScenarioId> = {
  "snap-refuted": "binance_chr_all_spot_refuted",
  "snap-verified": "binance_chr_btc_verified",
  "snap-okx": "exchange_multi_verified",
  "snap-sec": "regulator_sec_verified",
  "snap-unverified": "no_source_rumor_unverified",
};

export const SNAPSHOT_ID_TO_PROOF_SLUG: Record<SnapshotScenarioId, string> = {
  binance_chr_all_spot_refuted: "snap-refuted",
  binance_chr_btc_verified: "snap-verified",
  exchange_multi_verified: "snap-okx",
  regulator_sec_verified: "snap-sec",
  no_source_rumor_unverified: "snap-unverified",
};

export const EmailProofReceiptSchema = z
  .object({
    verdict: z.enum(["VERIFIED", "REFUTED", "UNVERIFIED"]),
    reasonCode: z.string().min(1),
    humanHeadline: z.string().min(1),
    humanExplanation: z.string().min(1),
    verificationOrigin: z.enum(["LIVE_DKIM_DNS", "DEMO_CRYPTO_KEY"]),
    issuerDomain: z.string().nullable(),
    issuerLabel: z.string().nullable(),
    selector: z.string().nullable(),
    algorithm: z.string().nullable(),
    checks: z
      .object({
        bodyHashMatch: z.boolean(),
        signatureValid: z.boolean(),
        fromAligned: z.boolean(),
        requiredHeadersSigned: z.boolean(),
        noBodyLengthTag: z.boolean(),
        trustedIssuer: z.boolean(),
      })
      .strict(),
    hashes: z
      .object({
        claimedBodyHash: z.string().nullable(),
        computedBodyHash: z.string().nullable(),
        keyFingerprintSha256: z.string().nullable(),
        receiptHash: z.string().regex(/^[a-f0-9]{64}$/),
      })
      .strict(),
    extracted: z
      .object({
        subject: z.string().nullable(),
        sentDateUtc: z.string().nullable(),
        detectedAmount: z.string().nullable(),
        redactedExcerpt: z.string().nullable(),
        fromDomain: z.string().nullable(),
      })
      .strict(),
    privacy: z
      .object({
        recipientRedacted: z.literal(true),
        storedOnServer: z.literal(false),
      })
      .strict(),
    finneyAnchor: FinneyAnchorSchema.nullable(),
  })
  .strict();

export type StoredEmailProofReceipt = z.infer<typeof EmailProofReceiptSchema>;

export const StoredProofPayloadSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("CLAIM"),
      receipt: ProofReceiptSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("EMAIL"),
      receipt: EmailProofReceiptSchema,
    })
    .strict(),
]);

export type StoredProofPayload = z.infer<typeof StoredProofPayloadSchema>;

export interface StoredProofRecord {
  id: string;
  kind: "CLAIM" | "EMAIL";
  receiptHash: string;
  createdAtUtc: string;
  expiresAtUtc: string | null;
  isBuiltinSnapshot: boolean;
  receipt: ProofReceipt | StoredEmailProofReceipt;
}

const RAW_EML_OR_PII_FORBIDDEN_KEYS = new Set([
  "emlcontent",
  "raweml",
  "recipientemail",
  "recipient",
  "toaddress",
  "deliveredto",
]);

const EMAIL_ADDRESS_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/;
const RAW_SMTP_HEADER_RE = /\b(?:DKIM-Signature|Delivered-To|Return-Path|Authentication-Results):/i;

function scanForbiddenContent(value: unknown, pathLabel: string): string | null {
  if (typeof value === "string") {
    if (RAW_SMTP_HEADER_RE.test(value)) {
      return `Raw SMTP/DKIM email headers are forbidden at ${pathLabel}`;
    }
    if (EMAIL_ADDRESS_RE.test(value)) {
      return `Unredacted email address detected at ${pathLabel}; PII cannot be published`;
    }
    return null;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      const hit = scanForbiddenContent(value[i], `${pathLabel}[${i}]`);
      if (hit) return hit;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (RAW_EML_OR_PII_FORBIDDEN_KEYS.has(k.toLowerCase())) {
        return `Forbidden PII/raw email field "${k}"`;
      }
      const hit = scanForbiddenContent(v, `${pathLabel}.${k}`);
      if (hit) return hit;
    }
  }
  return null;
}

export function validateAndSanitizeProofInput(rawInput: unknown): StoredProofPayload {
  const violation = scanForbiddenContent(rawInput, "payload");
  if (violation) {
    throw new Error(violation);
  }
  return StoredProofPayloadSchema.parse(rawInput);
}

export function extractReceiptHash(payload: StoredProofPayload): string {
  return payload.kind === "CLAIM"
    ? payload.receipt.receiptHash
    : payload.receipt.hashes.receiptHash;
}

export function deriveProofId(payload: StoredProofPayload): string {
  const hash = extractReceiptHash(payload);
  return hash.slice(0, 12).toLowerCase();
}

function proofRedisKey(id: string): string {
  return `refract:proof:v1:${id.toLowerCase()}`;
}

export async function saveStoredProof(
  rawInput: unknown,
  store: BudgetStore = resolveBudgetStore()
): Promise<StoredProofRecord> {
  const payload = validateAndSanitizeProofInput(rawInput);
  const receiptHash = extractReceiptHash(payload);
  const id = deriveProofId(payload);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + PROOF_TTL_SECONDS * 1000);

  const record: StoredProofRecord = {
    id,
    kind: payload.kind,
    receiptHash,
    createdAtUtc: now.toISOString(),
    expiresAtUtc: expiresAt.toISOString(),
    isBuiltinSnapshot: false,
    receipt: payload.receipt,
  };

  await store.setJson(proofRedisKey(id), record, PROOF_TTL_SECONDS);
  return record;
}

export async function getStoredProof(
  rawId: string,
  store: BudgetStore = resolveBudgetStore()
): Promise<StoredProofRecord | null> {
  const cleanId = rawId.trim().toLowerCase();
  if (!/^[a-z0-9-]{6,32}$/.test(cleanId)) {
    return null;
  }

  const builtinScenario = SNAPSHOT_PROOF_SLUG_TO_ID[cleanId];
  if (builtinScenario) {
    const receipt = runSnapshotReplay({ snapshotId: builtinScenario });
    return {
      id: cleanId,
      kind: "CLAIM",
      receiptHash: receipt.receiptHash,
      createdAtUtc: receipt.generatedAtUtc,
      expiresAtUtc: null,
      isBuiltinSnapshot: true,
      receipt,
    };
  }

  return await store.getJson<StoredProofRecord>(proofRedisKey(cleanId));
}

let memoryRateFallback: BudgetStore | null = null;
export async function checkProofPublishRateLimit(
  ipHash: string,
  dayKey: string,
  store: BudgetStore = resolveBudgetStore()
): Promise<{ allowed: boolean; remaining: number }> {
  const activeStore = store ?? (memoryRateFallback ??= createMemoryBudgetStore());
  const key = `refract:proof-ip:v1:${dayKey}:${ipHash}`;
  try {
    const existing = await activeStore.getJson<{ count: number }>(key);
    const count = existing?.count ?? 0;
    if (count >= PROOF_DAILY_IP_LIMIT) {
      return { allowed: false, remaining: 0 };
    }
    await activeStore.setJson(key, { count: count + 1 }, 86_400);
    return { allowed: true, remaining: Math.max(0, PROOF_DAILY_IP_LIMIT - (count + 1)) };
  } catch {
    return { allowed: true, remaining: PROOF_DAILY_IP_LIMIT };
  }
}
