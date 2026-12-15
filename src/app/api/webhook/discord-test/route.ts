import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { assertDiscordWebhookUrl, buildDiscordProofEmbed } from "@/lib/bot-formatters";
import { hashIpAddress } from "@/lib/budget-guard";
import { NO_STORE_HEADERS, resolveBudgetStore } from "@/lib/route-guard";
import { runSnapshotReplay, type SnapshotScenario } from "@/lib/snapshots";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DiscordTestRequestSchema = z.object({
  webhookUrl: z.string().min(10).max(500),
  snapshotId: z
    .enum([
      "binance_chr_all_spot_refuted",
      "binance_chr_btc_verified",
      "exchange_multi_verified",
      "regulator_sec_verified",
      "no_source_rumor_unverified",
    ])
    .default("binance_chr_all_spot_refuted"),
});

const MAX_DISCORD_TEST_PER_IP_DAY = 10;

export async function POST(request: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON_BODY" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const parsed = DiscordTestRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_DISCORD_TEST_REQUEST",
        issues: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`),
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  let validatedUrl: URL;
  try {
    validatedUrl = assertDiscordWebhookUrl(parsed.data.webhookUrl);
  } catch (err) {
    return NextResponse.json(
      {
        error: "INVALID_DISCORD_WEBHOOK_URL",
        message: err instanceof Error ? err.message : "URL failed SSRF validation",
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const forwardedFor = request.headers.get("x-forwarded-for") ?? "";
  const clientIp = forwardedFor.split(",")[0]?.trim() || "127.0.0.1";
  const ipHash = hashIpAddress(clientIp);
  const dayKey = new Date().toISOString().slice(0, 10);
  const rlKey = `refract:discord-rl:${dayKey}:${ipHash}`;

  const store = resolveBudgetStore();
  const current = (await store.getJson<{ count: number }>(rlKey))?.count ?? 0;
  if (current >= MAX_DISCORD_TEST_PER_IP_DAY) {
    return NextResponse.json(
      {
        error: "DISCORD_TEST_DAILY_LIMIT_EXCEEDED",
        limit: MAX_DISCORD_TEST_PER_IP_DAY,
      },
      { status: 429, headers: NO_STORE_HEADERS }
    );
  }

  const receipt = runSnapshotReplay({
    snapshotId: parsed.data.snapshotId as SnapshotScenario["id"],
  });
  const appOrigin =
    process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://refract-dusky.vercel.app";
  const embedPayload = buildDiscordProofEmbed(receipt, appOrigin);

  try {
    const res = await fetch(validatedUrl.toString(), {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(embedPayload),
      signal: AbortSignal.timeout(6_000),
    });

    await store.setJson(rlKey, { count: current + 1 }, 86_400);

    if (!res.ok) {
      return NextResponse.json(
        {
          ok: false,
          error: "DISCORD_WEBHOOK_REJECTED",
          discordStatus: res.status,
          embedPreview: embedPayload,
        },
        { status: 502, headers: NO_STORE_HEADERS }
      );
    }

    return NextResponse.json(
      {
        ok: true,
        discordStatus: res.status,
        actualCostUsd: 0,
        embedPreview: embedPayload,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (err) {
    return NextResponse.json(
      {
        ok: false,
        error: err instanceof Error ? err.message : "DISCORD_WEBHOOK_POST_FAILED",
        embedPreview: embedPayload,
      },
      { status: 502, headers: NO_STORE_HEADERS }
    );
  }
}
