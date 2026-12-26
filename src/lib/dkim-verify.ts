import {
  createHash,
  createPublicKey,
  createVerify,
  generateKeyPairSync,
  sign as cryptoSign,
  timingSafeEqual,
  verify as cryptoVerify,
  type KeyObject,
} from "node:crypto";
import dns from "node:dns/promises";
import type { FinneyAnchor } from "./finney-anchor";

export const MAX_EML_BYTES = 512 * 1024;
export const DEMO_ISSUER_DOMAIN = "demo-payout.refract.local";
export const DEMO_SELECTOR = "demo-2026";

export interface TrustedIssuerInfo {
  domain: string;
  label: string;
  category: "CREATOR_PLATFORM" | "PAYMENT_PROCESSOR" | "EXCHANGE";
}

export const DKIM_TRUSTED_ISSUERS: TrustedIssuerInfo[] = [
  { domain: "x.com", label: "X (Twitter / Creator Payouts)", category: "CREATOR_PLATFORM" },
  { domain: "twitter.com", label: "X (Legacy twitter.com)", category: "CREATOR_PLATFORM" },
  { domain: "stripe.com", label: "Stripe (Payouts & Billing)", category: "PAYMENT_PROCESSOR" },
  { domain: "paypal.com", label: "PayPal", category: "PAYMENT_PROCESSOR" },
  { domain: "binance.com", label: "Binance", category: "EXCHANGE" },
  { domain: "okx.com", label: "OKX", category: "EXCHANGE" },
  { domain: "bybit.com", label: "Bybit", category: "EXCHANGE" },
  { domain: "coinbase.com", label: "Coinbase", category: "EXCHANGE" },
  { domain: "kraken.com", label: "Kraken", category: "EXCHANGE" },
  { domain: "upbit.com", label: "Upbit", category: "EXCHANGE" },
];

export type EmailProofVerdict = "VERIFIED" | "REFUTED" | "UNVERIFIED";

export interface EmailProofReceipt {
  verdict: EmailProofVerdict;
  reasonCode: string;
  humanHeadline: string;
  humanExplanation: string;
  verificationOrigin: "LIVE_DKIM_DNS" | "DEMO_CRYPTO_KEY";
  issuerDomain: string | null;
  issuerLabel: string | null;
  selector: string | null;
  algorithm: string | null;
  checks: {
    bodyHashMatch: boolean;
    signatureValid: boolean;
    fromAligned: boolean;
    requiredHeadersSigned: boolean;
    noBodyLengthTag: boolean;
    trustedIssuer: boolean;
  };
  hashes: {
    claimedBodyHash: string | null;
    computedBodyHash: string | null;
    keyFingerprintSha256: string | null;
    receiptHash: string;
  };
  extracted: {
    subject: string | null;
    sentDateUtc: string | null;
    detectedAmount: string | null;
    redactedExcerpt: string | null;
    fromDomain: string | null;
  };
  privacy: {
    recipientRedacted: true;
    storedOnServer: false;
  };
  finneyAnchor: FinneyAnchor | null;
}

export type TxtResolverFn = (fqdn: string) => Promise<string[]>;

export interface VerifyDkimOptions {
  resolveTxt?: TxtResolverFn;
  demoPublicKeyBase64?: string;
  demoDomain?: string;
  finneyAnchor?: FinneyAnchor | null;
  hideExcerpt?: boolean;
}

interface ParsedHeader {
  nameLower: string;
  rawLine: string;
  value: string;
}

type CanonMode = "simple" | "relaxed";

export function resolveTrustedIssuer(domain: string | null | undefined): TrustedIssuerInfo | null {
  if (!domain) return null;
  const clean = domain.trim().toLowerCase().replace(/\.$/, "");
  for (const issuer of DKIM_TRUSTED_ISSUERS) {
    if (clean === issuer.domain || clean.endsWith(`.${issuer.domain}`)) {
      return issuer;
    }
  }
  return null;
}

function normalizeEmailLineEndings(raw: string): string {
  // Preserve genuine SMTP CRLF bytes verbatim; only upgrade LF-only clipboard pastes.
  if (raw.includes("\r\n")) return raw;
  return raw.replace(/\n/g, "\r\n");
}

function parseHeaders(headerSection: string): ParsedHeader[] {
  const rawLines = headerSection.split("\r\n");
  const unfolded: string[] = [];

  for (const line of rawLines) {
    if ((line.startsWith(" ") || line.startsWith("\t")) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += `\r\n${line}`;
    } else if (line.length > 0) {
      unfolded.push(line);
    }
  }

  return unfolded
    .map((rawLine) => {
      const colonIdx = rawLine.indexOf(":");
      if (colonIdx <= 0) return null;
      return {
        nameLower: rawLine.slice(0, colonIdx).trim().toLowerCase(),
        rawLine,
        value: rawLine.slice(colonIdx + 1),
      };
    })
    .filter((h): h is ParsedHeader => h !== null);
}

function parseDkimTags(rawHeaderValue: string): Record<string, string> {
  const unfolded = rawHeaderValue.replace(/\r\n/g, " ");
  const tags: Record<string, string> = {};
  for (const part of unfolded.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim().toLowerCase();
    const val = part.slice(eqIdx + 1).trim();
    tags[key] = val;
  }
  return tags;
}

function parseCanonModes(cTag: string | undefined): { header: CanonMode; body: CanonMode } | null {
  const raw = (cTag ?? "simple/simple").trim().toLowerCase();
  const [hRaw, bRaw] = raw.split("/");
  const h = (hRaw || "simple") as string;
  const b = (bRaw || "simple") as string;
  if ((h !== "simple" && h !== "relaxed") || (b !== "simple" && b !== "relaxed")) {
    return null;
  }
  return { header: h, body: b };
}

function canonicalizeHeaderLine(mode: CanonMode, rawLine: string): string {
  if (mode === "simple") return rawLine;
  const colonIdx = rawLine.indexOf(":");
  if (colonIdx <= 0) return rawLine;
  const name = rawLine.slice(0, colonIdx).trim().toLowerCase();
  const value = rawLine
    .slice(colonIdx + 1)
    .replace(/\r\n/g, "")
    .replace(/[ \t]+/g, " ")
    .trim();
  return `${name}:${value}`;
}

export function canonicalizeBody(mode: CanonMode, bodyRaw: string): string {
  if (mode === "simple") {
    const stripped = bodyRaw.replace(/(?:\r\n)+$/, "");
    return `${stripped}\r\n`;
  }

  const lines = bodyRaw.split("\r\n");
  if (bodyRaw.endsWith("\r\n")) {
    lines.pop();
  }
  const normalized = lines.map((line) => line.replace(/[ \t]+$/, "").replace(/[ \t]+/g, " "));
  while (normalized.length > 0 && normalized[normalized.length - 1] === "") {
    normalized.pop();
  }
  if (normalized.length === 0) return "";
  return `${normalized.join("\r\n")}\r\n`;
}

function stripSignatureValueFromDkimHeader(rawDkimLine: string): string {
  // Empty only the `b=` tag value (never `bh=`) per RFC 6376 §3.7.
  return rawDkimLine.replace(/([:;][ \t\r\n]*)b[ \t\r\n]*=[^;]*/i, "$1b=");
}

function extractDomainFromHeader(fromValue: string | null): string | null {
  if (!fromValue) return null;
  const unfolded = fromValue.replace(/\r\n/g, " ").trim();
  const bracketMatch = unfolded.match(/<[^<>]*@([a-z0-9.-]+\.[a-z]{2,})>/i);
  if (bracketMatch?.[1]) return bracketMatch[1].toLowerCase();
  const plainMatch = unfolded.match(/[a-z0-9._%+-]+@([a-z0-9.-]+\.[a-z]{2,})/i);
  return plainMatch?.[1]?.toLowerCase() ?? null;
}

function isDomainAligned(fromDomain: string | null, dkimDomain: string): boolean {
  if (!fromDomain) return false;
  const f = fromDomain.toLowerCase().replace(/\.$/, "");
  const d = dkimDomain.toLowerCase().replace(/\.$/, "");
  if (f === d) return true;
  const trustedFrom = resolveTrustedIssuer(f);
  const trustedDkim = resolveTrustedIssuer(d);
  if (trustedFrom && trustedDkim && trustedFrom.domain === trustedDkim.domain) {
    return true;
  }
  return f.endsWith(`.${d}`) || d.endsWith(`.${f}`);
}

function parseMimeHeaderDate(rawDate: string | null): string | null {
  if (!rawDate) return null;
  const ms = Date.parse(rawDate.replace(/\r\n/g, " ").trim());
  if (Number.isNaN(ms)) return null;
  return new Date(ms).toISOString();
}

function decodeQuotedPrintable(input: string): string {
  const softJoined = input.replace(/=\r?\n/g, "");
  const bytes: number[] = [];
  for (let i = 0; i < softJoined.length; i++) {
    if (softJoined[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(softJoined.slice(i + 1, i + 3))) {
      bytes.push(Number.parseInt(softJoined.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      const encoded = Buffer.from(softJoined[i], "utf8");
      for (const byte of encoded) bytes.push(byte);
    }
  }
  return Buffer.from(bytes).toString("utf8");
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&#36;/gi, "$")
    .replace(/&#(\d{2,4});/g, (_m, code: string) => {
      const n = Number.parseInt(code, 10);
      return Number.isFinite(n) && n >= 32 && n <= 126 ? String.fromCharCode(n) : _m;
    });
}

function decodeEncodedWord(raw: string): string {
  return raw
    .replace(/\r\n[ \t]+/g, " ")
    .replace(
      /=\?(utf-8|iso-8859-1|us-ascii)\?([bqBQ])\?([^?]+)\?=/gi,
      (_full, charset: string, enc: string, payload: string) => {
        try {
          const isLatin1 = charset.toLowerCase() === "iso-8859-1";
          if (enc.toUpperCase() === "B") {
            return Buffer.from(payload, "base64").toString(isLatin1 ? "latin1" : "utf8");
          }
          return decodeQuotedPrintable(payload.replace(/_/g, " "));
        } catch {
          return payload;
        }
      }
    )
    .trim();
}

function extractReadableTextFromMime(
  headers: ParsedHeader[],
  bodyRaw: string,
  depth = 0
): string {
  if (depth > 5) return "";
  const ctHeader = headers.find((h) => h.nameLower === "content-type")?.value ?? "";
  const boundaryMatch = ctHeader.match(/boundary\s*=\s*"?([^";\r\n]+)"?/i);

  if (boundaryMatch?.[1]) {
    const boundary = `--${boundaryMatch[1].trim()}`;
    const parts = bodyRaw.split(boundary).slice(1);
    let plainText = "";
    let htmlText = "";

    for (const part of parts) {
      if (part.startsWith("--")) break;
      const trimmed = part.replace(/^\r\n/, "");
      const sep = trimmed.indexOf("\r\n\r\n");
      if (sep < 0) continue;
      const pHdrRaw = trimmed.slice(0, sep);
      const pBody = trimmed.slice(sep + 4).replace(/\r\n$/, "");
      const pHeaders = parseHeaders(pHdrRaw);
      const pCt = pHeaders.find((h) => h.nameLower === "content-type")?.value ?? "";

      if (/multipart\//i.test(pCt)) {
        const nested = extractReadableTextFromMime(pHeaders, pBody, depth + 1);
        if (nested && !plainText) plainText = nested;
      } else if (/text\/plain/i.test(pCt) && !plainText) {
        plainText = extractReadableTextFromMime(pHeaders, pBody, depth + 1);
      } else if (/text\/html/i.test(pCt) && !htmlText) {
        htmlText = extractReadableTextFromMime(pHeaders, pBody, depth + 1);
      }
    }

    const best = plainText || htmlText;
    if (best) return best;
  }

  const selectedHeadersRaw = headers.map((h) => h.rawLine).join("\r\n");
  let decoded = bodyRaw;
  if (/content-transfer-encoding:\s*base64/i.test(selectedHeadersRaw)) {
    try {
      decoded = Buffer.from(bodyRaw.replace(/\s+/g, ""), "base64").toString("utf8");
    } catch {
      decoded = bodyRaw;
    }
  } else if (/content-transfer-encoding:\s*quoted-printable/i.test(selectedHeadersRaw)) {
    decoded = decodeQuotedPrintable(bodyRaw);
  }

  if (/content-type:\s*text\/html/i.test(selectedHeadersRaw) || /<html|<body|<div/i.test(decoded)) {
    decoded = decoded
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ");
  }

  decoded = decodeHtmlEntities(decoded);
  return decoded.replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

export function redactEmailPii(text: string): string {
  return text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted-email]")
    .replace(/https?:\/\/[^\s<>"')]+/gi, "[redacted-url]")
    .replace(/(?:ending\s+in|••••|\*{4}|x{4})\s*\d{3,4}\b/gi, "[redacted-account]")
    .replace(
      /(^|\n)\s*(?:hi|hello|dear)\s+[A-Z][A-Za-z.' -]{1,48}(?=[,!\n])/gi,
      "$1Hi [redacted-name]"
    )
    .replace(/\b\d(?:[ -]?\d){12,18}\b/g, "[redacted-card]")
    .replace(/\b\d{8,}\b/g, "[redacted-id]")
    .trim();
}

export function extractPayoutAmount(subject: string | null, cleanText: string): string | null {
  const combined = `${subject ?? ""}\n${cleanText}`;
  const patterns = [
    /(?:\$|USD\s*)(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)/i,
    /(\d{1,3}(?:,\d{3})*(?:\.\d{2})?)\s*(?:USD|USDT|USDC|EUR|GBP|BTC|ETH|TAO)\b/i,
    /€\s*(\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?)/,
  ];
  for (const rx of patterns) {
    const m = combined.match(rx);
    if (m?.[0]) return m[0].trim();
  }
  return null;
}

async function defaultResolveTxt(fqdn: string): Promise<string[]> {
  try {
    const records = await Promise.race([
      dns.resolveTxt(fqdn),
      new Promise<string[][]>((_, reject) =>
        setTimeout(() => reject(new Error("DNS timeout")), 4000)
      ),
    ]);
    if (records.length > 0) {
      return records.map((chunks) => chunks.join(""));
    }
  } catch {
    // Fall through to DoH JSON lookup
  }

  try {
    const res = await fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(fqdn)}&type=TXT`,
      {
        headers: { Accept: "application/dns-json" },
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      Answer?: Array<{ type?: number; data?: string }>;
    };
    return (data.Answer ?? [])
      .filter((a) => typeof a.data === "string")
      .map((a) => a.data!.replace(/^"|"$/g, "").replace(/"\s*"/g, ""));
  } catch {
    return [];
  }
}

function buildPublicKeyPemFromDkimTxt(txtRecords: string[], keyType: string): {
  pem: string | null;
  fingerprint: string | null;
} {
  for (const rec of txtRecords) {
    const cleanRec = rec.replace(/\s+/g, " ");
    const pMatch = cleanRec.match(/(?:^|;)\s*p\s*=\s*([A-Za-z0-9+/=\s]*)/i);
    if (!pMatch) continue;
    const base64Key = pMatch[1].replace(/\s+/g, "");
    if (!base64Key) continue; // revoked empty p=
    const fingerprint = createHash("sha256").update(base64Key).digest("hex");

    if (keyType === "ed25519") {
      const derPrefix = Buffer.from("302a300506032b6570032100", "hex");
      const rawPub = Buffer.from(base64Key, "base64");
      const spki = Buffer.concat([derPrefix, rawPub]).toString("base64");
      const lines = spki.match(/.{1,64}/g)?.join("\n") ?? spki;
      return {
        pem: `-----BEGIN PUBLIC KEY-----\n${lines}\n-----END PUBLIC KEY-----`,
        fingerprint,
      };
    }

    const lines = base64Key.match(/.{1,64}/g)?.join("\n") ?? base64Key;
    return {
      pem: `-----BEGIN PUBLIC KEY-----\n${lines}\n-----END PUBLIC KEY-----`,
      fingerprint,
    };
  }
  return { pem: null, fingerprint: null };
}

function computeEmailReceiptHash(input: object): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function makeReceipt(
  base: Omit<EmailProofReceipt, "hashes" | "privacy"> & {
    claimedBodyHash: string | null;
    computedBodyHash: string | null;
    keyFingerprintSha256: string | null;
  }
): EmailProofReceipt {
  const { claimedBodyHash, computedBodyHash, keyFingerprintSha256, ...rest } = base;
  const receiptHash = computeEmailReceiptHash({
    ...rest,
    claimedBodyHash,
    computedBodyHash,
    keyFingerprintSha256,
  });
  return {
    ...rest,
    hashes: {
      claimedBodyHash,
      computedBodyHash,
      keyFingerprintSha256,
      receiptHash,
    },
    privacy: {
      recipientRedacted: true,
      storedOnServer: false,
    },
  };
}

export async function verifyDkimEmail(
  rawInput: string,
  options: VerifyDkimOptions = {}
): Promise<EmailProofReceipt> {
  const finneyAnchor = options.finneyAnchor ?? null;
  const demoDomain = options.demoDomain?.toLowerCase() ?? null;
  const byteSize = Buffer.byteLength(rawInput, "utf8");
  if (byteSize === 0 || byteSize > MAX_EML_BYTES) {
    return makeReceipt({
      verdict: "UNVERIFIED",
      reasonCode: byteSize === 0 ? "DKIM_EMPTY_EMAIL" : "DKIM_EMAIL_TOO_LARGE",
      humanHeadline: "Could not read email file",
      humanExplanation:
        byteSize === 0
          ? "Please upload a non-empty .eml file or paste the raw email source."
          : "Email exceeds the 512 KB upload cap.",
      verificationOrigin: "LIVE_DKIM_DNS",
      issuerDomain: null,
      issuerLabel: null,
      selector: null,
      algorithm: null,
      checks: {
        bodyHashMatch: false,
        signatureValid: false,
        fromAligned: false,
        requiredHeadersSigned: false,
        noBodyLengthTag: false,
        trustedIssuer: false,
      },
      claimedBodyHash: null,
      computedBodyHash: null,
      keyFingerprintSha256: null,
      extracted: {
        subject: null,
        sentDateUtc: null,
        detectedAmount: null,
        redactedExcerpt: null,
        fromDomain: null,
      },
      finneyAnchor,
    });
  }

  const rawEml = normalizeEmailLineEndings(rawInput);
  const splitIdx = rawEml.indexOf("\r\n\r\n");
  if (splitIdx < 0) {
    return makeReceipt({
      verdict: "UNVERIFIED",
      reasonCode: "DKIM_MALFORMED_MIME",
      humanHeadline: "Not a valid raw email (.eml)",
      humanExplanation:
        "Missing standard email header/body separator. In Gmail, use ⋮ -> Download message (.eml) or Copy all from Show original.",
      verificationOrigin: "LIVE_DKIM_DNS",
      issuerDomain: null,
      issuerLabel: null,
      selector: null,
      algorithm: null,
      checks: {
        bodyHashMatch: false,
        signatureValid: false,
        fromAligned: false,
        requiredHeadersSigned: false,
        noBodyLengthTag: false,
        trustedIssuer: false,
      },
      claimedBodyHash: null,
      computedBodyHash: null,
      keyFingerprintSha256: null,
      extracted: {
        subject: null,
        sentDateUtc: null,
        detectedAmount: null,
        redactedExcerpt: null,
        fromDomain: null,
      },
      finneyAnchor,
    });
  }

  const headerSection = rawEml.slice(0, splitIdx);
  const bodyRaw = rawEml.slice(splitIdx + 4);
  const headers = parseHeaders(headerSection);

  const rawSubject = headers.find((h) => h.nameLower === "subject")?.value ?? null;
  const subject = rawSubject ? redactEmailPii(decodeEncodedWord(rawSubject)) : null;
  const sentDateUtc = parseMimeHeaderDate(headers.find((h) => h.nameLower === "date")?.value ?? null);
  const fromRaw = headers.find((h) => h.nameLower === "from")?.value ?? null;
  const fromDomain = extractDomainFromHeader(fromRaw);

  const decodedText = redactEmailPii(extractReadableTextFromMime(headers, bodyRaw));
  const excerpt =
    options.hideExcerpt ? null : decodedText ? decodedText.slice(0, 320) : null;
  const detectedAmount = extractPayoutAmount(subject, decodedText);

  const dkimHeaders = headers.filter((h) => h.nameLower === "dkim-signature");
  if (dkimHeaders.length === 0) {
    return makeReceipt({
      verdict: "UNVERIFIED",
      reasonCode: "DKIM_MISSING_SIGNATURE",
      humanHeadline: "No DKIM cryptographic signature found",
      humanExplanation:
        "This file does not contain a DKIM-Signature header. Make sure you uploaded the full raw .eml downloaded from your inbox.",
      verificationOrigin: "LIVE_DKIM_DNS",
      issuerDomain: null,
      issuerLabel: null,
      selector: null,
      algorithm: null,
      checks: {
        bodyHashMatch: false,
        signatureValid: false,
        fromAligned: false,
        requiredHeadersSigned: false,
        noBodyLengthTag: false,
        trustedIssuer: false,
      },
      claimedBodyHash: null,
      computedBodyHash: null,
      keyFingerprintSha256: null,
      extracted: { subject, sentDateUtc, detectedAmount, redactedExcerpt: excerpt, fromDomain },
      finneyAnchor,
    });
  }

  // Try every trusted-issuer (or active demo) DKIM-Signature header before failing;
  // fallback to the first header only if none belong to the allowlist.
  const trustedCandidates: ParsedHeader[] = [];
  for (const candidate of dkimHeaders) {
    const tags = parseDkimTags(candidate.value);
    const d = tags.d?.toLowerCase().replace(/\.$/, "");
    if (d && (resolveTrustedIssuer(d) || (demoDomain && d === demoDomain))) {
      trustedCandidates.push(candidate);
    }
  }
  const candidatesToVerify = trustedCandidates.length > 0 ? trustedCandidates : [dkimHeaders[0]];

  let firstFailureReceipt: EmailProofReceipt | null = null;
  for (const chosenDkim of candidatesToVerify) {
    const result = await verifySingleDkimSignature({
      chosenDkim,
      headers,
      bodyRaw,
      subject,
      sentDateUtc,
      detectedAmount,
      excerpt,
      fromDomain,
      demoDomain,
      options,
      finneyAnchor,
    });
    if (result.verdict === "VERIFIED") {
      return result;
    }
    if (!firstFailureReceipt) {
      firstFailureReceipt = result;
    }
  }
  return firstFailureReceipt!;
}

async function verifySingleDkimSignature(params: {
  chosenDkim: ParsedHeader;
  headers: ParsedHeader[];
  bodyRaw: string;
  subject: string | null;
  sentDateUtc: string | null;
  detectedAmount: string | null;
  excerpt: string | null;
  fromDomain: string | null;
  demoDomain: string | null;
  options: VerifyDkimOptions;
  finneyAnchor: FinneyAnchor | null;
}): Promise<EmailProofReceipt> {
  const {
    chosenDkim,
    headers,
    bodyRaw,
    subject,
    sentDateUtc,
    detectedAmount,
    excerpt,
    fromDomain,
    demoDomain,
    options,
    finneyAnchor,
  } = params;
  const chosenTags = parseDkimTags(chosenDkim.value);

  const domain = chosenTags.d?.toLowerCase().replace(/\.$/, "") ?? null;
  const selector = chosenTags.s ?? null;
  const algorithm = (chosenTags.a ?? "").toLowerCase() || null;
  const claimedBodyHash = chosenTags.bh ? chosenTags.bh.replace(/\s+/g, "") : null;
  const sigBase64 = chosenTags.b ? chosenTags.b.replace(/\s+/g, "") : null;
  const signedHeaders = (chosenTags.h ?? "")
    .split(":")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);

  const isDemo = Boolean(demoDomain && domain === demoDomain && options.demoPublicKeyBase64);
  const trustedInfo = domain ? resolveTrustedIssuer(domain) : null;
  const trustedIssuer = Boolean(trustedInfo) || isDemo;
  const verificationOrigin: EmailProofReceipt["verificationOrigin"] = isDemo
    ? "DEMO_CRYPTO_KEY"
    : "LIVE_DKIM_DNS";

  const noBodyLengthTag = chosenTags.l === undefined;
  const requiredHeadersSigned =
    signedHeaders.includes("from") &&
    signedHeaders.includes("subject") &&
    Boolean(headers.some((h) => h.nameLower === "from")) &&
    Boolean(headers.some((h) => h.nameLower === "subject"));
  const fromAligned = Boolean(domain && isDomainAligned(fromDomain, domain));
  const canonModes = parseCanonModes(chosenTags.c);

  const issuerLabel = isDemo
    ? "Interactive Demo Key (X Revenue Share Simulation)"
    : trustedInfo?.label ?? domain;

  if (!domain || !selector || !claimedBodyHash || !sigBase64 || !canonModes) {
    return makeReceipt({
      verdict: "UNVERIFIED",
      reasonCode: "DKIM_INCOMPLETE_TAGS",
      humanHeadline: "Incomplete DKIM signature header",
      humanExplanation:
        "The email's DKIM-Signature is missing required tags (d=, s=, bh=, b=, or valid c=).",
      verificationOrigin,
      issuerDomain: domain,
      issuerLabel,
      selector,
      algorithm,
      checks: {
        bodyHashMatch: false,
        signatureValid: false,
        fromAligned,
        requiredHeadersSigned,
        noBodyLengthTag,
        trustedIssuer,
      },
      claimedBodyHash,
      computedBodyHash: null,
      keyFingerprintSha256: null,
      extracted: { subject, sentDateUtc, detectedAmount, redactedExcerpt: excerpt, fromDomain },
      finneyAnchor,
    });
  }

  if (algorithm !== "rsa-sha256" && algorithm !== "ed25519-sha256") {
    return makeReceipt({
      verdict: "UNVERIFIED",
      reasonCode: "DKIM_UNSUPPORTED_ALGORITHM",
      humanHeadline: `Unsupported DKIM algorithm (${algorithm ?? "none"})`,
      humanExplanation: "Only rsa-sha256 and ed25519-sha256 DKIM signatures are accepted.",
      verificationOrigin,
      issuerDomain: domain,
      issuerLabel,
      selector,
      algorithm,
      checks: {
        bodyHashMatch: false,
        signatureValid: false,
        fromAligned,
        requiredHeadersSigned,
        noBodyLengthTag,
        trustedIssuer,
      },
      claimedBodyHash,
      computedBodyHash: null,
      keyFingerprintSha256: null,
      extracted: { subject, sentDateUtc, detectedAmount, redactedExcerpt: excerpt, fromDomain },
      finneyAnchor,
    });
  }

  if (!noBodyLengthTag) {
    return makeReceipt({
      verdict: "UNVERIFIED",
      reasonCode: "DKIM_BODY_LENGTH_TAG_REJECTED",
      humanHeadline: "Rejected partial body-length signature (l= tag)",
      humanExplanation:
        "This signature sets an l= partial body-length limit, which could allow unsigned text injection at the end of the email.",
      verificationOrigin,
      issuerDomain: domain,
      issuerLabel,
      selector,
      algorithm,
      checks: {
        bodyHashMatch: false,
        signatureValid: false,
        fromAligned,
        requiredHeadersSigned,
        noBodyLengthTag: false,
        trustedIssuer,
      },
      claimedBodyHash,
      computedBodyHash: null,
      keyFingerprintSha256: null,
      extracted: { subject, sentDateUtc, detectedAmount, redactedExcerpt: excerpt, fromDomain },
      finneyAnchor,
    });
  }

  if (!trustedIssuer) {
    return makeReceipt({
      verdict: "UNVERIFIED",
      reasonCode: "DKIM_UNTRUSTED_ISSUER",
      humanHeadline: `Signing domain "${domain}" is not on the trusted payout allowlist`,
      humanExplanation:
        "Fail-closed: only official payout and exchange domains (x.com, stripe.com, binance.com, okx.com, bybit.com, coinbase.com, kraken.com, upbit.com, paypal.com) can earn VERIFIED.",
      verificationOrigin,
      issuerDomain: domain,
      issuerLabel,
      selector,
      algorithm,
      checks: {
        bodyHashMatch: false,
        signatureValid: false,
        fromAligned,
        requiredHeadersSigned,
        noBodyLengthTag,
        trustedIssuer: false,
      },
      claimedBodyHash,
      computedBodyHash: null,
      keyFingerprintSha256: null,
      extracted: { subject, sentDateUtc, detectedAmount, redactedExcerpt: excerpt, fromDomain },
      finneyAnchor,
    });
  }

  if (!requiredHeadersSigned) {
    return makeReceipt({
      verdict: "UNVERIFIED",
      reasonCode: "DKIM_MISSING_REQUIRED_HEADERS",
      humanHeadline: "Signature does not lock both From and Subject headers",
      humanExplanation:
        "Refract requires the sender's DKIM signature to cover both From and Subject headers to prevent header substitution.",
      verificationOrigin,
      issuerDomain: domain,
      issuerLabel,
      selector,
      algorithm,
      checks: {
        bodyHashMatch: false,
        signatureValid: false,
        fromAligned,
        requiredHeadersSigned: false,
        noBodyLengthTag,
        trustedIssuer,
      },
      claimedBodyHash,
      computedBodyHash: null,
      keyFingerprintSha256: null,
      extracted: { subject, sentDateUtc, detectedAmount, redactedExcerpt: excerpt, fromDomain },
      finneyAnchor,
    });
  }

  if (!fromAligned) {
    return makeReceipt({
      verdict: "UNVERIFIED",
      reasonCode: "DKIM_FROM_ALIGNMENT_MISMATCH",
      humanHeadline: "Sender From address does not match DKIM signing domain",
      humanExplanation: `Header From (${fromDomain ?? "unknown"}) is not aligned with DKIM domain (${domain}).`,
      verificationOrigin,
      issuerDomain: domain,
      issuerLabel,
      selector,
      algorithm,
      checks: {
        bodyHashMatch: false,
        signatureValid: false,
        fromAligned: false,
        requiredHeadersSigned,
        noBodyLengthTag,
        trustedIssuer,
      },
      claimedBodyHash,
      computedBodyHash: null,
      keyFingerprintSha256: null,
      extracted: { subject, sentDateUtc, detectedAmount, redactedExcerpt: excerpt, fromDomain },
      finneyAnchor,
    });
  }

  // 1. Check SHA-256 body hash (`bh=`). Any body tamper is immediately REFUTED.
  const canonBody = canonicalizeBody(canonModes.body, bodyRaw);
  const computedBodyHash = createHash("sha256").update(canonBody, "utf8").digest("base64");
  const claimedBuf = Buffer.from(claimedBodyHash, "utf8");
  const computedBuf = Buffer.from(computedBodyHash, "utf8");
  const bodyHashMatch =
    claimedBuf.length === computedBuf.length && timingSafeEqual(claimedBuf, computedBuf);

  if (!bodyHashMatch) {
    return makeReceipt({
      verdict: "REFUTED",
      reasonCode: "DKIM_BODY_HASH_MISMATCH",
      humanHeadline: "TAMPERED EMAIL: Body text does not match DKIM SHA-256 hash",
      humanExplanation: `Even a 1-character edit inside the payout amount or body breaks the cryptographic bh= hash sealed by ${domain}.`,
      verificationOrigin,
      issuerDomain: domain,
      issuerLabel,
      selector,
      algorithm,
      checks: {
        bodyHashMatch: false,
        signatureValid: false,
        fromAligned,
        requiredHeadersSigned,
        noBodyLengthTag,
        trustedIssuer,
      },
      claimedBodyHash,
      computedBodyHash,
      keyFingerprintSha256: null,
      extracted: { subject, sentDateUtc, detectedAmount, redactedExcerpt: excerpt, fromDomain },
      finneyAnchor,
    });
  }

  // 2. Fetch public key (demo override or live DNS TXT `<selector>._domainkey.<domain>`).
  const keyType = algorithm.startsWith("ed25519") ? "ed25519" : "rsa";
  let txtRecords: string[];
  if (isDemo && options.demoPublicKeyBase64) {
    txtRecords = [`v=DKIM1; k=${keyType}; p=${options.demoPublicKeyBase64}`];
  } else {
    const resolver = options.resolveTxt ?? defaultResolveTxt;
    txtRecords = await resolver(`${selector}._domainkey.${domain}`);
  }

  const { pem, fingerprint } = buildPublicKeyPemFromDkimTxt(txtRecords, keyType);
  if (!pem) {
    return makeReceipt({
      verdict: "UNVERIFIED",
      reasonCode: "DKIM_DNS_LOOKUP_FAILED",
      humanHeadline: `Could not retrieve DKIM public key from DNS (${selector}._domainkey.${domain})`,
      humanExplanation:
        "Live DNS lookup returned no valid DKIM public key (the key may have rotated or DNS failed). Fail-closed: cannot mark VERIFIED.",
      verificationOrigin,
      issuerDomain: domain,
      issuerLabel,
      selector,
      algorithm,
      checks: {
        bodyHashMatch: true,
        signatureValid: false,
        fromAligned,
        requiredHeadersSigned,
        noBodyLengthTag,
        trustedIssuer,
      },
      claimedBodyHash,
      computedBodyHash,
      keyFingerprintSha256: null,
      extracted: { subject, sentDateUtc, detectedAmount, redactedExcerpt: excerpt, fromDomain },
      finneyAnchor,
    });
  }

  // 3. Reconstruct signing input from signed headers (bottom-up per RFC 6376 §5.4).
  const usedIndices = new Set<number>();
  const signedLines: string[] = [];
  for (const hName of signedHeaders) {
    for (let idx = headers.length - 1; idx >= 0; idx--) {
      if (usedIndices.has(idx)) continue;
      if (headers[idx].nameLower === hName) {
        usedIndices.add(idx);
        signedLines.push(canonicalizeHeaderLine(canonModes.header, headers[idx].rawLine));
        break;
      }
    }
  }

  const strippedDkimLine = stripSignatureValueFromDkimHeader(chosenDkim.rawLine);
  signedLines.push(canonicalizeHeaderLine(canonModes.header, strippedDkimLine));
  const signingData = Buffer.from(signedLines.join("\r\n"), "utf8");
  const sigBuf = Buffer.from(sigBase64, "base64");

  let signatureValid = false;
  try {
    const pubKey = createPublicKey(pem);
    signatureValid =
      keyType === "ed25519"
        ? cryptoVerify(null, signingData, pubKey, sigBuf)
        : createVerify("RSA-SHA256").update(signingData).verify(pubKey, sigBuf);
  } catch {
    signatureValid = false;
  }

  if (!signatureValid) {
    return makeReceipt({
      verdict: "REFUTED",
      reasonCode: "DKIM_SIGNATURE_INVALID",
      humanHeadline: `INVALID SIGNATURE: Claimed ${domain} email failed RSA verification`,
      humanExplanation:
        "The body hash matches itself, but headers (such as Subject, Date, or From) or the cryptographic b= signature do not verify against the domain's public key.",
      verificationOrigin,
      issuerDomain: domain,
      issuerLabel,
      selector,
      algorithm,
      checks: {
        bodyHashMatch: true,
        signatureValid: false,
        fromAligned,
        requiredHeadersSigned,
        noBodyLengthTag,
        trustedIssuer,
      },
      claimedBodyHash,
      computedBodyHash,
      keyFingerprintSha256: fingerprint,
      extracted: { subject, sentDateUtc, detectedAmount, redactedExcerpt: excerpt, fromDomain },
      finneyAnchor,
    });
  }

  return makeReceipt({
    verdict: "VERIFIED",
    reasonCode: isDemo ? "DKIM_DEMO_VERIFIED" : "DKIM_VERIFIED_TRUSTED_ISSUER",
    humanHeadline: isDemo
      ? "VERIFIED DEMO PAYOUT: Cryptographic RSA signature valid (Zero modifications)"
      : `VERIFIED BY CRYPTOGRAPHIC DKIM: Authentic email from ${domain}`,
    humanExplanation: isDemo
      ? "Signed with an interactive runtime RSA-2048 key so you can verify the intact payout and test how editing $1,240.00 -> $12,400.00 immediately breaks the DKIM hash."
      : `Every header (From, Subject, Date) and the exact body matched ${domain}'s live DNS public key (${selector}._domainkey.${domain}). Any 1-character F12 tamper would break this signature.`,
    verificationOrigin,
    issuerDomain: domain,
    issuerLabel,
    selector,
    algorithm,
    checks: {
      bodyHashMatch: true,
      signatureValid: true,
      fromAligned: true,
      requiredHeadersSigned: true,
      noBodyLengthTag: true,
      trustedIssuer: true,
    },
    claimedBodyHash,
    computedBodyHash,
    keyFingerprintSha256: fingerprint,
    extracted: { subject, sentDateUtc, detectedAmount, redactedExcerpt: excerpt, fromDomain },
    finneyAnchor,
  });
}

// Runtime-generated ephemeral RSA-2048 demo keypair (zero static private keys in git).
let cachedDemoKeypair: { privateKey: KeyObject; publicKeyBase64: string } | null = null;

function getDemoKeypair(): { privateKey: KeyObject; publicKeyBase64: string } {
  if (cachedDemoKeypair) return cachedDemoKeypair;
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const spkiDer = publicKey.export({ type: "spki", format: "der" });
  cachedDemoKeypair = {
    privateKey,
    publicKeyBase64: Buffer.from(spkiDer).toString("base64"),
  };
  return cachedDemoKeypair;
}

export function buildSignedEmlForTesting(params: {
  from: string;
  to?: string;
  subject: string;
  date?: string;
  bodyText: string;
  domain: string;
  selector: string;
  privateKey: KeyObject;
  canon?: "simple/simple" | "relaxed/relaxed";
  extraDkimTags?: string;
  contentType?: string;
}): string {
  const canonStr = params.canon ?? "relaxed/relaxed";
  const modes = parseCanonModes(canonStr)!;
  const dateHdr = params.date ?? "Fri, 28 Aug 2026 14:14:40 -0700";
  const headerLines = [
    `Date: ${dateHdr}`,
    `From: ${params.from}`,
    `To: ${params.to ?? "creator@example.com"}`,
    `Subject: ${params.subject}`,
    `MIME-Version: 1.0`,
    `Content-Type: ${params.contentType ?? "text/plain; charset=UTF-8"}`,
    `Message-ID: <refract-proof@local.invalid>`,
  ];
  const signedOrder = ["date", "from", "subject", "mime-version", "content-type", "message-id"];

  const canonBody = canonicalizeBody(modes.body, params.bodyText.endsWith("\r\n") ? params.bodyText : `${params.bodyText}\r\n`);
  const bh = createHash("sha256").update(canonBody, "utf8").digest("base64");
  const extra = params.extraDkimTags ? `${params.extraDkimTags}; ` : "";
  const dkimHeaderPrefix =
    `DKIM-Signature: v=1; a=rsa-sha256; c=${canonStr}; ` +
    `d=${params.domain}; s=${params.selector}; ${extra}` +
    `bh=${bh}; h=${signedOrder.join(":")}; b=`;

  const parsed = parseHeaders(headerLines.join("\r\n"));
  const signingParts: string[] = [];
  for (const hName of signedOrder) {
    const found = parsed.find((h) => h.nameLower === hName);
    if (found) signingParts.push(canonicalizeHeaderLine(modes.header, found.rawLine));
  }
  signingParts.push(canonicalizeHeaderLine(modes.header, dkimHeaderPrefix));

  const sig = cryptoSign("RSA-SHA256", Buffer.from(signingParts.join("\r\n"), "utf8"), params.privateKey).toString(
    "base64"
  );

  return `${dkimHeaderPrefix}${sig}\r\n${headerLines.join("\r\n")}\r\n\r\n${canonBody}`;
}

export function createDemoSignedEmail(): { rawEml: string; publicKeyBase64: string } {
  const { privateKey, publicKeyBase64 } = getDemoKeypair();
  const rawEml = buildSignedEmlForTesting({
    from: `X Creator Payouts <payouts@${DEMO_ISSUER_DOMAIN}>`,
    to: "creator@gmail.com",
    subject: "Your Creator Revenue Sharing payout of $1,240.00 is on the way",
    date: "Fri, 28 Aug 2026 14:14:40 -0700",
    domain: DEMO_ISSUER_DOMAIN,
    selector: DEMO_SELECTOR,
    privateKey,
    canon: "relaxed/relaxed",
    bodyText:
      "Creator Revenue Sharing Payout Confirmation\r\n\r\n" +
      "A payout of $1,240.00 USD has been issued to your connected account for the current creator billing cycle.\r\n" +
      "Payout ID: 9876543210\r\n\r\n" +
      "If you edit even one digit of this email before uploading, the DKIM SHA-256 hash breaks immediately.\r\n",
  });
  return { rawEml, publicKeyBase64 };
}
