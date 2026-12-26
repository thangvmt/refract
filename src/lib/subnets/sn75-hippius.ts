import { createHash, createHmac } from "node:crypto";

export const SN75_HIPPIUS_DEFAULT_ENDPOINT = "https://s3.hippius.com";
export const SN75_HIPPIUS_DEFAULT_REGION = "decentralized";
export const SN75_HIPPIUS_DEFAULT_BUCKET = "refract-proofs";

export interface HippiusArchive {
  netUid: 75;
  provider: "SN75_HIPPIUS";
  status: "LIVE_SUBNET";
  endpoint: string;
  bucket: string;
  objectKey: string;
  objectUrl: string;
  sha256: string;
  byteLength: number;
  archivedAtUtc: string;
  latencyMs: number;
}

export interface SignedS3PutHeaders {
  Authorization: string;
  "Content-Type": string;
  "x-amz-content-sha256": string;
  "x-amz-date": string;
}

function sha256Hex(data: string | Buffer): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: string | Buffer, data: string): Buffer {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, "");
  return {
    amzDate: iso,
    dateStamp: iso.slice(0, 8),
  };
}

function encodeS3Path(objectPath: string): string {
  return objectPath
    .split("/")
    .map((segment) =>
      encodeURIComponent(segment).replace(
        /[!'()*]/g,
        (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
      )
    )
    .join("/");
}

export function isHippiusConfigured(): boolean {
  if (process.env.HIPPIUS_STORAGE_ENABLED === "false") return false;
  return Boolean(
    process.env.HIPPIUS_S3_ACCESS_KEY?.trim() &&
      process.env.HIPPIUS_S3_SECRET_KEY?.trim()
  );
}

/**
 * Pure-Node AWS Signature V4 signer for Hippius (SN75) S3-compatible PUT requests.
 * Signs the exact SHA-256 content hash for end-to-end cryptographic integrity.
 */
export function signS3PutRequest(params: {
  endpoint: string;
  bucket: string;
  objectKey: string;
  region: string;
  accessKey: string;
  secretKey: string;
  body: Buffer;
  contentType?: string;
  now?: Date;
}): {
  url: string;
  payloadSha256: string;
  headers: SignedS3PutHeaders;
} {
  const parsed = new URL(params.endpoint);
  const host = parsed.host;
  const contentType = params.contentType ?? "application/json";
  const payloadSha256 = sha256Hex(params.body);
  const { amzDate, dateStamp } = formatAmzDate(params.now ?? new Date());

  const cleanBucket = params.bucket.replace(/^\/+|\/+$/g, "");
  const cleanKey = params.objectKey.replace(/^\/+/, "");
  const canonicalUri = `/${encodeS3Path(`${cleanBucket}/${cleanKey}`)}`;
  const url = `${parsed.protocol}//${host}${canonicalUri}`;

  const canonicalHeaders =
    `content-type:${contentType}\n` +
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadSha256}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "content-type;host;x-amz-content-sha256;x-amz-date";

  const canonicalRequest = [
    "PUT",
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadSha256,
  ].join("\n");

  const credentialScope = `${dateStamp}/${params.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${params.secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, params.region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${params.accessKey}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url,
    payloadSha256,
    headers: {
      Authorization: authorization,
      "Content-Type": contentType,
      "x-amz-content-sha256": payloadSha256,
      "x-amz-date": amzDate,
    },
  };
}

/**
 * Archives a strictly PII-free Refract Proof Receipt envelope to Bittensor SN75 Hippius
 * decentralized S3-compatible object storage. Throws on non-2xx so callers fail open.
 */
export async function archiveProofToHippius(params: {
  id: string;
  kind: "CLAIM" | "EMAIL";
  receiptHash: string;
  recordPayload: unknown;
  endpoint?: string;
  region?: string;
  bucket?: string;
  accessKey?: string;
  secretKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: Date;
}): Promise<HippiusArchive> {
  const endpoint = (
    params.endpoint ??
    process.env.HIPPIUS_S3_ENDPOINT?.trim() ??
    SN75_HIPPIUS_DEFAULT_ENDPOINT
  ).replace(/\/+$/, "");
  const region =
    params.region ??
    process.env.HIPPIUS_S3_REGION?.trim() ??
    SN75_HIPPIUS_DEFAULT_REGION;
  const bucket =
    params.bucket ??
    process.env.HIPPIUS_S3_BUCKET?.trim() ??
    SN75_HIPPIUS_DEFAULT_BUCKET;
  const accessKey =
    params.accessKey ?? process.env.HIPPIUS_S3_ACCESS_KEY?.trim() ?? "";
  const secretKey =
    params.secretKey ?? process.env.HIPPIUS_S3_SECRET_KEY?.trim() ?? "";

  if (!accessKey || !secretKey) {
    throw new Error("HIPPIUS_S3_CREDENTIALS_MISSING");
  }

  const archivedAtUtc = (params.now ?? new Date()).toISOString();
  const objectKey = `proofs/${params.id}.json`;
  const envelope = {
    schema: "refract-hippius-proof/v1",
    id: params.id,
    kind: params.kind,
    receiptHash: params.receiptHash,
    archivedAtUtc,
    receipt: params.recordPayload,
  };
  const body = Buffer.from(JSON.stringify(envelope, null, 2), "utf8");

  const signed = signS3PutRequest({
    endpoint,
    bucket,
    objectKey,
    region,
    accessKey,
    secretKey,
    body,
    contentType: "application/json",
    now: params.now,
  });

  const startedAt = Date.now();
  const fetchFn = params.fetchImpl ?? fetch;
  const res = await fetchFn(signed.url, {
    method: "PUT",
    headers: { ...signed.headers },
    body,
    signal: AbortSignal.timeout(params.timeoutMs ?? 8000),
  });
  const latencyMs = Math.max(0, Date.now() - startedAt);

  if (!res.ok) {
    throw new Error(`HIPPIUS_S3_PUT_FAILED_HTTP_${res.status}`);
  }

  return {
    netUid: 75,
    provider: "SN75_HIPPIUS",
    status: "LIVE_SUBNET",
    endpoint,
    bucket,
    objectKey,
    objectUrl: signed.url,
    sha256: signed.payloadSha256,
    byteLength: body.byteLength,
    archivedAtUtc,
    latencyMs,
  };
}

export interface HippiusEnvelope {
  schema?: string;
  id: string;
  kind: "CLAIM" | "EMAIL";
  receiptHash: string;
  archivedAtUtc: string;
  receipt: unknown;
}

export interface HippiusFetchResult {
  ok: true;
  endpoint: string;
  bucket: string;
  objectKey: string;
  objectUrl: string;
  fetchedSha256: string;
  byteLength: number;
  latencyMs: number;
  envelope: HippiusEnvelope;
}

/**
 * Pure-Node AWS Signature V4 signer for Hippius (SN75) S3-compatible GET requests.
 */
export function signS3GetRequest(params: {
  endpoint: string;
  bucket: string;
  objectKey: string;
  region: string;
  accessKey: string;
  secretKey: string;
  now?: Date;
}): {
  url: string;
  headers: Record<string, string>;
} {
  const parsed = new URL(params.endpoint);
  const host = parsed.host;
  const payloadSha256 = sha256Hex("");
  const { amzDate, dateStamp } = formatAmzDate(params.now ?? new Date());

  const cleanBucket = params.bucket.replace(/^\/+|\/+$/g, "");
  const cleanKey = params.objectKey.replace(/^\/+/, "");
  const canonicalUri = `/${encodeS3Path(`${cleanBucket}/${cleanKey}`)}`;
  const url = `${parsed.protocol}//${host}${canonicalUri}`;

  const canonicalHeaders =
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadSha256}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = "host;x-amz-content-sha256;x-amz-date";

  const canonicalRequest = [
    "GET",
    canonicalUri,
    "",
    canonicalHeaders,
    signedHeaders,
    payloadSha256,
  ].join("\n");

  const credentialScope = `${dateStamp}/${params.region}/s3/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmacSha256(`AWS4${params.secretKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, params.region);
  const kService = hmacSha256(kRegion, "s3");
  const kSigning = hmacSha256(kService, "aws4_request");
  const signature = createHmac("sha256", kSigning)
    .update(stringToSign, "utf8")
    .digest("hex");

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${params.accessKey}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  return {
    url,
    headers: {
      Authorization: authorization,
      "x-amz-content-sha256": payloadSha256,
      "x-amz-date": amzDate,
    },
  };
}

/**
 * Reads back a proof archive from Bittensor SN75 Hippius S3-compatible storage
 * using signed GET and computes the exact SHA-256 of the returned object bytes.
 */
export async function fetchProofFromHippius(params: {
  id: string;
  endpoint?: string;
  region?: string;
  bucket?: string;
  objectKey?: string;
  accessKey?: string;
  secretKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: Date;
}): Promise<HippiusFetchResult> {
  const endpoint = (
    params.endpoint ??
    process.env.HIPPIUS_S3_ENDPOINT?.trim() ??
    SN75_HIPPIUS_DEFAULT_ENDPOINT
  ).replace(/\/+$/, "");
  const region =
    params.region ??
    process.env.HIPPIUS_S3_REGION?.trim() ??
    SN75_HIPPIUS_DEFAULT_REGION;
  const bucket =
    params.bucket ??
    process.env.HIPPIUS_S3_BUCKET?.trim() ??
    SN75_HIPPIUS_DEFAULT_BUCKET;
  const objectKey = params.objectKey ?? `proofs/${params.id}.json`;
  const accessKey =
    params.accessKey ?? process.env.HIPPIUS_S3_ACCESS_KEY?.trim() ?? "";
  const secretKey =
    params.secretKey ?? process.env.HIPPIUS_S3_SECRET_KEY?.trim() ?? "";

  if (!accessKey || !secretKey) {
    throw new Error("HIPPIUS_S3_CREDENTIALS_MISSING");
  }

  const signed = signS3GetRequest({
    endpoint,
    bucket,
    objectKey,
    region,
    accessKey,
    secretKey,
    now: params.now,
  });

  const startedAt = Date.now();
  const fetchFn = params.fetchImpl ?? fetch;
  const res = await fetchFn(signed.url, {
    method: "GET",
    headers: signed.headers,
    signal: AbortSignal.timeout(params.timeoutMs ?? 8000),
  });
  const latencyMs = Math.max(0, Date.now() - startedAt);

  if (!res.ok) {
    throw new Error(`HIPPIUS_S3_GET_FAILED_HTTP_${res.status}`);
  }

  const rawBuf = Buffer.from(await res.arrayBuffer());
  const fetchedSha256 = sha256Hex(rawBuf);
  const envelope = JSON.parse(rawBuf.toString("utf8")) as HippiusEnvelope;

  return {
    ok: true,
    endpoint,
    bucket,
    objectKey,
    objectUrl: signed.url,
    fetchedSha256,
    byteLength: rawBuf.byteLength,
    latencyMs,
    envelope,
  };
}

export interface HippiusManifest {
  schema: "refract-hippius-manifest/v1";
  id: string;
  kind: "CLAIM" | "EMAIL";
  receiptHash: string;
  vaultObjectKey: string;
  vaultSha256: string;
  archivedAtUtc: string;
  onchainAttestation?: {
    network: "finney-testnet";
    signerAddress: string;
    extrinsicHash: string;
    blockHash: string;
    blockNumber: number;
    remarkPayload: string;
    explorerUrl: string;
    attestedAtUtc: string;
  } | null;
}

/**
 * Persists a small companion manifest (`proofs/<id>.meta.json`) on SN75 Hippius
 * holding the expected vault SHA-256 and testnet attestation metadata so proofs
 * remain independently verifiable after the 60-day Redis cache expires.
 */
export async function archiveProofManifestToHippius(params: {
  id: string;
  kind: "CLAIM" | "EMAIL";
  receiptHash: string;
  vaultObjectKey: string;
  vaultSha256: string;
  onchainAttestation?: HippiusManifest["onchainAttestation"];
  endpoint?: string;
  region?: string;
  bucket?: string;
  accessKey?: string;
  secretKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: Date;
}): Promise<{ objectKey: string; sha256: string; byteLength: number }> {
  const endpoint = (
    params.endpoint ??
    process.env.HIPPIUS_S3_ENDPOINT?.trim() ??
    SN75_HIPPIUS_DEFAULT_ENDPOINT
  ).replace(/\/+$/, "");
  const region =
    params.region ??
    process.env.HIPPIUS_S3_REGION?.trim() ??
    SN75_HIPPIUS_DEFAULT_REGION;
  const bucket =
    params.bucket ??
    process.env.HIPPIUS_S3_BUCKET?.trim() ??
    SN75_HIPPIUS_DEFAULT_BUCKET;
  const accessKey =
    params.accessKey ?? process.env.HIPPIUS_S3_ACCESS_KEY?.trim() ?? "";
  const secretKey =
    params.secretKey ?? process.env.HIPPIUS_S3_SECRET_KEY?.trim() ?? "";

  if (!accessKey || !secretKey) {
    throw new Error("HIPPIUS_S3_CREDENTIALS_MISSING");
  }

  const objectKey = `proofs/${params.id}.meta.json`;
  const manifest: HippiusManifest = {
    schema: "refract-hippius-manifest/v1",
    id: params.id,
    kind: params.kind,
    receiptHash: params.receiptHash,
    vaultObjectKey: params.vaultObjectKey,
    vaultSha256: params.vaultSha256,
    archivedAtUtc: (params.now ?? new Date()).toISOString(),
    onchainAttestation: params.onchainAttestation ?? null,
  };
  const body = Buffer.from(JSON.stringify(manifest, null, 2), "utf8");
  const signed = signS3PutRequest({
    endpoint,
    bucket,
    objectKey,
    region,
    accessKey,
    secretKey,
    body,
    contentType: "application/json",
    now: params.now,
  });

  const fetchFn = params.fetchImpl ?? fetch;
  const res = await fetchFn(signed.url, {
    method: "PUT",
    headers: { ...signed.headers },
    body,
    signal: AbortSignal.timeout(params.timeoutMs ?? 5000),
  });
  if (!res.ok) {
    throw new Error(`HIPPIUS_MANIFEST_PUT_FAILED_HTTP_${res.status}`);
  }
  return {
    objectKey,
    sha256: signed.payloadSha256,
    byteLength: body.byteLength,
  };
}

export async function fetchProofManifestFromHippius(params: {
  id: string;
  endpoint?: string;
  region?: string;
  bucket?: string;
  accessKey?: string;
  secretKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  now?: Date;
}): Promise<HippiusManifest | null> {
  const endpoint = (
    params.endpoint ??
    process.env.HIPPIUS_S3_ENDPOINT?.trim() ??
    SN75_HIPPIUS_DEFAULT_ENDPOINT
  ).replace(/\/+$/, "");
  const region =
    params.region ??
    process.env.HIPPIUS_S3_REGION?.trim() ??
    SN75_HIPPIUS_DEFAULT_REGION;
  const bucket =
    params.bucket ??
    process.env.HIPPIUS_S3_BUCKET?.trim() ??
    SN75_HIPPIUS_DEFAULT_BUCKET;
  const objectKey = `proofs/${params.id}.meta.json`;
  const accessKey =
    params.accessKey ?? process.env.HIPPIUS_S3_ACCESS_KEY?.trim() ?? "";
  const secretKey =
    params.secretKey ?? process.env.HIPPIUS_S3_SECRET_KEY?.trim() ?? "";

  if (!accessKey || !secretKey) {
    return null;
  }

  const signed = signS3GetRequest({
    endpoint,
    bucket,
    objectKey,
    region,
    accessKey,
    secretKey,
    now: params.now,
  });
  const fetchFn = params.fetchImpl ?? fetch;
  const res = await fetchFn(signed.url, {
    method: "GET",
    headers: signed.headers,
    signal: AbortSignal.timeout(params.timeoutMs ?? 6000),
  });
  if (!res.ok) {
    return null;
  }
  const parsed = (await res.json()) as Partial<HippiusManifest>;
  if (
    parsed &&
    parsed.schema === "refract-hippius-manifest/v1" &&
    typeof parsed.vaultSha256 === "string" &&
    typeof parsed.receiptHash === "string"
  ) {
    return parsed as HippiusManifest;
  }
  return null;
}
