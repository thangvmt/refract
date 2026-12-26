import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  DEMO_ISSUER_DOMAIN,
  MAX_EML_BYTES,
  createDemoSignedEmail,
  verifyDkimEmail,
} from "@/lib/dkim-verify";
import { fetchFinneyBlockAnchor } from "@/lib/finney-anchor";
import { trySignProofPayload } from "@/lib/proof-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VerifyEmailSchema = z.object({
  mode: z.enum(["UPLOAD", "DEMO_VALID", "DEMO_TAMPERED"]),
  emlContent: z.string().max(MAX_EML_BYTES).optional(),
  fakeAmount: z.string().max(40).optional(),
  hideExcerpt: z.boolean().optional(),
});

// Simple per-IP in-memory sliding window (60 requests/hour/IP; $0 DNS+crypto ops).
const WINDOW_MS = 60 * 60 * 1000;
const MAX_REQ_PER_WINDOW = 60;
const ipHits = new Map<string, number[]>();

function getClientIp(req: NextRequest): string {
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const real = req.headers.get("x-real-ip")?.trim();
  return fwd || real || "127.0.0.1";
}

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  const prev = (ipHits.get(ip) ?? []).filter((ts) => now - ts < WINDOW_MS);
  if (prev.length >= MAX_REQ_PER_WINDOW) {
    ipHits.set(ip, prev);
    return false;
  }
  prev.push(now);
  ipHits.set(ip, prev);
  if (ipHits.size > 1000) {
    for (const [key, list] of ipHits.entries()) {
      if (list.every((ts) => now - ts >= WINDOW_MS)) ipHits.delete(key);
    }
  }
  return true;
}

export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  if (!checkRateLimit(ip)) {
    return NextResponse.json(
      { error: "Rate limit exceeded (60 DKIM verifications per hour)." },
      { status: 429 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = VerifyEmailSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid request payload.",
        issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      },
      { status: 400 }
    );
  }

  const { mode, emlContent, fakeAmount, hideExcerpt } = parsed.data;

  if (mode === "DEMO_VALID") {
    const { rawEml, publicKeyBase64 } = createDemoSignedEmail();
    const receipt = await verifyDkimEmail(rawEml, {
      demoPublicKeyBase64: publicKeyBase64,
      demoDomain: DEMO_ISSUER_DOMAIN,
    });
    return NextResponse.json({
      receipt,
      proofSignature: trySignProofPayload({ kind: "EMAIL", receipt }),
    });
  }

  if (mode === "DEMO_TAMPERED") {
    const { rawEml, publicKeyBase64 } = createDemoSignedEmail();
    const cleanFake = (fakeAmount ?? "$12,400.00").replace(/[\r\n<>]/g, "").trim() || "$12,400.00";
    const tamperedEml = rawEml.replaceAll("$1,240.00", cleanFake);
    const receipt = await verifyDkimEmail(tamperedEml, {
      demoPublicKeyBase64: publicKeyBase64,
      demoDomain: DEMO_ISSUER_DOMAIN,
    });
    return NextResponse.json({
      receipt,
      proofSignature: trySignProofPayload({ kind: "EMAIL", receipt }),
    });
  }

  // UPLOAD mode: real RFC 6376 verification + live DNS + Finney block anchor ($0).
  if (!emlContent || !emlContent.trim()) {
    return NextResponse.json(
      { error: "Please upload an .eml file or paste raw email source." },
      { status: 400 }
    );
  }

  const [finneyAnchor, preliminary] = await Promise.all([
    fetchFinneyBlockAnchor({ timeoutMs: 1800 }).catch(() => null),
    Promise.resolve(null),
  ]);
  void preliminary;

  const receipt = await verifyDkimEmail(emlContent, { finneyAnchor, hideExcerpt });
  return NextResponse.json({
    receipt,
    proofSignature: trySignProofPayload({ kind: "EMAIL", receipt }),
  });
}
