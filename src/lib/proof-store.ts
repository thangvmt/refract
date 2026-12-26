import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { BittensorAttestation } from "./bittensor-attest";
import { createMemoryBudgetStore, type BudgetStore } from "./budget-guard";
import {
  fetchProofFromHippius,
  fetchProofManifestFromHippius,
  isHippiusConfigured,
  type HippiusArchive,
} from "./subnets/sn75-hippius";
import { resolveBudgetStore } from "./route-guard";
import {
  FinneyAnchorSchema,
  ProofReceiptSchema,
  type ProofReceipt,
  type SpreadContext,
  type SubnetTraceEntry,
} from "./schemas";
import { computeReceiptHash } from "./rule-engine";
import { runSnapshotReplay, type SnapshotScenario } from "./snapshots";

export type SnapshotScenarioId = SnapshotScenario["id"];

export const PROOF_TTL_SECONDS = 60 * 24 * 60 * 60;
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

export const SignedProofSubmitSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("CLAIM"),
      receipt: ProofReceiptSchema,
      proofSignature: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("EMAIL"),
      receipt: EmailProofReceiptSchema,
      proofSignature: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    })
    .strict(),
]);

export class ProofStoreError extends Error {
  readonly statusCode: 400 | 403 | 409 | 503;

  constructor(message: string, statusCode: 400 | 403 | 409 | 503) {
    super(message);
    this.name = "ProofStoreError";
    this.statusCode = statusCode;
  }
}

export interface StoredProofRecord {
  id: string;
  kind: "CLAIM" | "EMAIL";
  receiptHash: string;
  serverCanonicalSha256?: string;
  createdAtUtc: string;
  expiresAtUtc: string | null;
  isBuiltinSnapshot: boolean;
  receipt: ProofReceipt | StoredEmailProofReceipt;
  onchainAttestation?: BittensorAttestation | null;
  decentralizedArchive?: HippiusArchive | null;
  storageSource?: "REDIS" | "SN75_MANIFEST" | "SN75_SELF_RECOVERY" | "BUILTIN_SNAPSHOT";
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

function canonicalizeValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const val = (value as Record<string, unknown>)[key];
      if (val !== undefined) {
        out[key] = canonicalizeValue(val);
      }
    }
    return out;
  }
  return value;
}

export function canonicalizeJson(value: unknown): string {
  return JSON.stringify(canonicalizeValue(value));
}

const globalSecretHolder = globalThis as typeof globalThis & {
  __refractProofSecret?: string;
};

function isProductionRuntime(): boolean {
  return process.env.VERCEL === "1" || process.env.NODE_ENV === "production";
}

function getProofSigningSecret(): string {
  const configured = process.env.PROOF_SIGNING_SECRET?.trim();
  if (configured && configured.length >= 16) {
    return configured;
  }
  if (isProductionRuntime()) {
    throw new ProofStoreError(
      "PROOF_SIGNING_NOT_CONFIGURED: set PROOF_SIGNING_SECRET (>= 16 chars) in production",
      503
    );
  }
  if (!globalSecretHolder.__refractProofSecret) {
    globalSecretHolder.__refractProofSecret = randomBytes(32).toString("hex");
  }
  return globalSecretHolder.__refractProofSecret;
}

export function signProofPayload(payload: StoredProofPayload): string {
  return createHmac("sha256", getProofSigningSecret())
    .update(canonicalizeJson(payload), "utf8")
    .digest("hex");
}

export function trySignProofPayload(payload: StoredProofPayload): string | null {
  try {
    return signProofPayload(payload);
  } catch (err) {
    if (err instanceof ProofStoreError && err.statusCode === 503) {
      return null;
    }
    throw err;
  }
}

export function verifyProofSignature(
  payload: StoredProofPayload,
  signature: string | undefined
): boolean {
  const expected = signProofPayload(payload);
  if (!signature || !/^[a-f0-9]{64}$/i.test(signature.trim())) {
    return false;
  }
  const a = Buffer.from(signature.trim().toLowerCase(), "utf8");
  const b = Buffer.from(expected.toLowerCase(), "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export function hydrateClaimReceiptWithSpread(params: {
  receipt: ProofReceipt;
  proofSignature: string | undefined;
  spread: SpreadContext;
  trace: SubnetTraceEntry;
}): { receipt: ProofReceipt; proofSignature: string | null } {
  if (!verifyProofSignature({ kind: "CLAIM", receipt: params.receipt }, params.proofSignature)) {
    throw new ProofStoreError("UNSIGNED_OR_INVALID_PROOF_SIGNATURE", 403);
  }
  const hasSn13 = params.receipt.subnetTrace.some((t) => t.netUid === 13);
  const nextTrace = hasSn13
    ? params.receipt.subnetTrace.map((t) => (t.netUid === 13 ? params.trace : t))
    : [...params.receipt.subnetTrace, params.trace];

  const {
    receiptHash: _prevHash,
    generatedAtUtc,
    ...receiptBodyBase
  } = params.receipt;
  void _prevHash;
  const updatedBody = {
    ...receiptBodyBase,
    spread: params.spread,
    subnetTrace: nextTrace,
  };
  const hydrated = ProofReceiptSchema.parse({
    ...updatedBody,
    receiptHash: computeReceiptHash(updatedBody),
    generatedAtUtc,
  });
  return {
    receipt: hydrated,
    proofSignature: trySignProofPayload({ kind: "CLAIM", receipt: hydrated }),
  };
}

export function extractReceiptHash(payload: StoredProofPayload): string {
  return payload.kind === "CLAIM"
    ? payload.receipt.receiptHash
    : payload.receipt.hashes.receiptHash;
}

export function deriveServerProofId(payload: StoredProofPayload): {
  id: string;
  canonicalSha256: string;
} {
  const canonicalSha256 = createHash("sha256")
    .update(canonicalizeJson(payload), "utf8")
    .digest("hex");
  return {
    id: canonicalSha256.slice(0, 12).toLowerCase(),
    canonicalSha256,
  };
}

function proofRedisKey(id: string): string {
  return `refract:proof:v2:${id.toLowerCase()}`;
}

export async function saveStoredProof(
  rawInput: unknown,
  store: BudgetStore = resolveBudgetStore(),
  options?: { onchainAttestation?: BittensorAttestation | null }
): Promise<StoredProofRecord> {
  const violation = scanForbiddenContent(rawInput, "payload");
  if (violation) {
    throw new ProofStoreError(violation, 400);
  }

  let parsedEnvelope: z.infer<typeof SignedProofSubmitSchema>;
  try {
    parsedEnvelope = SignedProofSubmitSchema.parse(rawInput);
  } catch (err) {
    throw new ProofStoreError(
      err instanceof Error ? err.message : "Invalid proof payload",
      400
    );
  }

  const payload: StoredProofPayload =
    parsedEnvelope.kind === "CLAIM"
      ? { kind: "CLAIM", receipt: parsedEnvelope.receipt }
      : { kind: "EMAIL", receipt: parsedEnvelope.receipt };
  const proofSignature = parsedEnvelope.proofSignature;

  if (!verifyProofSignature(payload, proofSignature)) {
    throw new ProofStoreError("UNSIGNED_OR_INVALID_PROOF_SIGNATURE", 403);
  }

  const receiptHash = extractReceiptHash(payload);
  const { id, canonicalSha256 } = deriveServerProofId(payload);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + PROOF_TTL_SECONDS * 1000);

  const record: StoredProofRecord = {
    id,
    kind: payload.kind,
    receiptHash,
    serverCanonicalSha256: canonicalSha256,
    createdAtUtc: now.toISOString(),
    expiresAtUtc: expiresAt.toISOString(),
    isBuiltinSnapshot: false,
    receipt: payload.receipt,
    ...(options?.onchainAttestation ? { onchainAttestation: options.onchainAttestation } : {}),
  };

  const key = proofRedisKey(id);
  const created = await store.setJsonIfAbsent(key, record, PROOF_TTL_SECONDS);
  if (!created) {
    const existing = await store.getJson<StoredProofRecord>(key);
    if (existing && existing.serverCanonicalSha256 === canonicalSha256) {
      if (!existing.onchainAttestation && options?.onchainAttestation) {
        const updated: StoredProofRecord = {
          ...existing,
          onchainAttestation: options.onchainAttestation,
        };
        await store.setJson(key, updated, PROOF_TTL_SECONDS);
        return updated;
      }
      return existing;
    }
    throw new ProofStoreError("PROOF_ID_ALREADY_EXISTS", 409);
  }

  return record;
}

export async function attachOnchainAttestation(
  id: string,
  onchainAttestation: BittensorAttestation,
  store: BudgetStore = resolveBudgetStore()
): Promise<StoredProofRecord | null> {
  const key = proofRedisKey(id);
  const existing = await store.getJson<StoredProofRecord>(key);
  if (!existing) return null;
  const updated: StoredProofRecord = {
    ...existing,
    onchainAttestation,
  };
  await store.setJson(key, updated, PROOF_TTL_SECONDS);
  return updated;
}

export async function attachDecentralizedArchive(
  id: string,
  decentralizedArchive: HippiusArchive,
  store: BudgetStore = resolveBudgetStore()
): Promise<StoredProofRecord | null> {
  const key = proofRedisKey(id);
  const existing = await store.getJson<StoredProofRecord>(key);
  if (!existing) return null;
  const updated: StoredProofRecord = {
    ...existing,
    decentralizedArchive,
  };
  await store.setJson(key, updated, PROOF_TTL_SECONDS);
  return updated;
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
      storageSource: "BUILTIN_SNAPSHOT",
    };
  }

  const existing = await store.getJson<StoredProofRecord>(proofRedisKey(cleanId));
  if (existing) {
    return { ...existing, storageSource: existing.storageSource ?? "REDIS" };
  }

  // Read-through fallback from permanent SN75 Hippius S3 archive + companion manifest if Redis entry expired
  if (isHippiusConfigured()) {
    try {
      const [vaultRes, manifestRes] = await Promise.allSettled([
        fetchProofFromHippius({ id: cleanId, timeoutMs: 8_000 }),
        fetchProofManifestFromHippius({ id: cleanId, timeoutMs: 6_000 }),
      ]);
      if (vaultRes.status === "fulfilled") {
        const fetched = vaultRes.value;
        const manifest = manifestRes.status === "fulfilled" ? manifestRes.value : null;
        const env = fetched.envelope;
        if (env && env.receiptHash && env.receipt) {
          const hasManifest = Boolean(manifest && manifest.vaultSha256);
          const archive: HippiusArchive = {
            netUid: 75,
            provider: "SN75_HIPPIUS",
            status: "LIVE_SUBNET",
            endpoint: fetched.endpoint,
            bucket: fetched.bucket,
            objectKey: fetched.objectKey,
            objectUrl: fetched.objectUrl,
            sha256: hasManifest ? manifest!.vaultSha256 : fetched.fetchedSha256,
            byteLength: fetched.byteLength,
            archivedAtUtc: env.archivedAtUtc,
            latencyMs: fetched.latencyMs,
          };
          return {
            id: cleanId,
            kind: env.kind === "EMAIL" ? "EMAIL" : "CLAIM",
            receiptHash: hasManifest ? manifest!.receiptHash : env.receiptHash,
            createdAtUtc: env.archivedAtUtc,
            expiresAtUtc: null,
            isBuiltinSnapshot: false,
            receipt: env.receipt as ProofReceipt | StoredEmailProofReceipt,
            onchainAttestation: hasManifest
              ? ((manifest!.onchainAttestation as BittensorAttestation | null | undefined) ?? null)
              : null,
            decentralizedArchive: archive,
            storageSource: hasManifest ? "SN75_MANIFEST" : "SN75_SELF_RECOVERY",
          };
        }
      }
    } catch {
      // Fail-open cleanly to null when object does not exist in SN75
    }
  }

  return null;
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
