import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const liveVerifyEnabled =
    (process.env.LIVE_VERIFY_ENABLED ?? "true").toLowerCase() === "true";

  const hasCoreKeys = Boolean(
    process.env.CHUTES_API_KEY &&
      process.env.DESEARCH_API_KEY &&
      process.env.MACROCOSMOS_API_KEY
  );

  const budgetMode = !liveVerifyEnabled
    ? "SNAPSHOT_ONLY_KILLSWITCH"
    : hasCoreKeys
      ? "LIVE_ENABLED"
      : "SNAPSHOT_DEFAULT_NO_KEYS";

  return NextResponse.json(
    {
      status: "ok",
      service: "refract",
      live_verify_enabled: liveVerifyEnabled,
      budget_mode: budgetMode,
      timestamp: new Date().toISOString(),
    },
    {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
