import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { formatTelegramProofMessage } from "@/lib/bot-formatters";
import { getBudgetConfigFromEnv, hashIpAddress } from "@/lib/budget-guard";
import { runVerificationPipeline } from "@/lib/pipeline";
import { NO_STORE_HEADERS, resolveBudgetStore } from "@/lib/route-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function timingSafeSecretMatch(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  const hProvided = createHash("sha256").update(provided, "utf8").digest();
  const hExpected = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(hProvided, hExpected);
}

interface TelegramPhotoSize {
  file_id?: string;
  file_size?: number;
}

interface TelegramUpdatePayload {
  message?: {
    message_id?: number;
    chat?: { id?: number | string };
    text?: string;
    caption?: string;
    photo?: TelegramPhotoSize[];
  };
  edited_message?: {
    message_id?: number;
    chat?: { id?: number | string };
    text?: string;
    caption?: string;
    photo?: TelegramPhotoSize[];
  };
}

async function fetchTelegramPhotoBase64(
  botToken: string,
  fileId: string
): Promise<string | undefined> {
  const getFileRes = await fetch(
    `https://api.telegram.org/bot${encodeURIComponent(botToken)}/getFile?file_id=${encodeURIComponent(
      fileId
    )}`,
    { redirect: "error", signal: AbortSignal.timeout(5_000) }
  );
  if (!getFileRes.ok) return undefined;
  const fileMeta = (await getFileRes.json()) as {
    ok?: boolean;
    result?: { file_path?: string; file_size?: number };
  };
  const filePath = fileMeta?.result?.file_path;
  if (!fileMeta?.ok || !filePath || (fileMeta.result?.file_size ?? 0) > 2 * 1024 * 1024) {
    return undefined;
  }

  const fileRes = await fetch(
    `https://api.telegram.org/file/bot${encodeURIComponent(botToken)}/${filePath.replace(/^\/+/, "")}`,
    { redirect: "error", signal: AbortSignal.timeout(8_000) }
  );
  if (!fileRes.ok) return undefined;
  const arr = await fileRes.arrayBuffer();
  if (arr.byteLength === 0 || arr.byteLength > 2 * 1024 * 1024) return undefined;
  return `data:image/jpeg;base64,${Buffer.from(arr).toString("base64")}`;
}

async function sendTelegramReply(params: {
  botToken: string;
  chatId: string | number;
  replyToMessageId?: number;
  html: string;
}) {
  await fetch(`https://api.telegram.org/bot${encodeURIComponent(params.botToken)}/sendMessage`, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: params.chatId,
      text: params.html,
      parse_mode: "HTML",
      disable_web_page_preview: true,
      ...(params.replyToMessageId ? { reply_to_message_id: params.replyToMessageId } : {}),
    }),
    signal: AbortSignal.timeout(6_000),
  });
}

export async function POST(request: NextRequest) {
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if (!expectedSecret) {
    return NextResponse.json(
      { error: "TELEGRAM_WEBHOOK_SECRET_NOT_CONFIGURED" },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const providedSecret = request.headers.get("x-telegram-bot-api-secret-token");
  if (!timingSafeSecretMatch(providedSecret, expectedSecret)) {
    return NextResponse.json(
      { error: "INVALID_TELEGRAM_WEBHOOK_SECRET" },
      { status: 401, headers: NO_STORE_HEADERS }
    );
  }

  let update: TelegramUpdatePayload;
  try {
    update = (await request.json()) as TelegramUpdatePayload;
  } catch {
    return NextResponse.json(
      { error: "INVALID_JSON_BODY" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const msg = update.message ?? update.edited_message;
  if (!msg || !msg.chat?.id) {
    return NextResponse.json({ ok: true, ignored: true }, { status: 200, headers: NO_STORE_HEADERS });
  }

  const rawText = (msg.text ?? msg.caption ?? "").trim();
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() ?? "";
  const isDryRun = request.headers.get("x-dry-run") === "1" || !botToken;

  if (/^\/(start|help)(?:@\w+)?\b/i.test(rawText)) {
    const helpHtml = [
      "<b>Refract Moderator Proof Bot</b>",
      "Usage: send <code>/verify &lt;announcement claim&gt;</code> or upload a screenshot with <code>/verify</code> in caption.",
      "Refract checks allowlisted primary sources (Binance, Coinbase, OKX, Bybit, Upbit, SEC, CFTC) via Bittensor SN64 + SN22 and fails closed when uncorroborated.",
    ].join("\n");
    if (!isDryRun) {
      await sendTelegramReply({
        botToken,
        chatId: msg.chat.id,
        replyToMessageId: msg.message_id,
        html: helpHtml,
      });
    }
    return NextResponse.json(
      { ok: true, command: "help", dryRun: isDryRun, replyHtml: helpHtml },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  const verifyMatch = rawText.match(/^\/verify(?:@\w+)?(?:\s+([\s\S]+))?$/i);
  const hasPhoto = Array.isArray(msg.photo) && msg.photo.length > 0;
  if (!verifyMatch && !hasPhoto) {
    return NextResponse.json(
      { ok: true, ignored: true, reason: "Non-verify group message" },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  }

  const claimText = (verifyMatch?.[1] ?? rawText.replace(/^\/verify(?:@\w+)?\s*/i, "")).trim();
  if (!claimText && !hasPhoto) {
    return NextResponse.json(
      { ok: false, error: "EMPTY_VERIFY_INPUT" },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }

  const config = getBudgetConfigFromEnv();
  if (!config.liveVerifyEnabled) {
    return NextResponse.json(
      { ok: false, error: "LIVE_VERIFY_KILLSWITCH_ACTIVE" },
      { status: 503, headers: NO_STORE_HEADERS }
    );
  }

  const store = resolveBudgetStore();
  const dayKey = new Date().toISOString().slice(0, 10);
  const chatIpHash = hashIpAddress(`tg-chat:${String(msg.chat.id)}`);
  const reservation = await store.reserve({
    pool: "PUBLIC",
    ipHash: chatIpHash,
    dayKey,
    config,
  });

  if (!reservation.allowed) {
    return NextResponse.json(
      { ok: false, error: reservation.reason ?? "BUDGET_OR_RATE_LIMIT_EXCEEDED" },
      { status: reservation.httpStatus ?? 429, headers: NO_STORE_HEADERS }
    );
  }

  let actualCostUsd = 0;
  try {
    let imageBase64: string | undefined;
    if (hasPhoto && botToken) {
      const largest = msg.photo![msg.photo!.length - 1];
      if (largest?.file_id) {
        imageBase64 = await fetchTelegramPhotoBase64(botToken, largest.file_id);
      }
    }

    const result = await runVerificationPipeline({
      mode: "LIVE",
      ...(claimText ? { claimText: claimText.slice(0, 4000) } : {}),
      ...(imageBase64 ? { imageBase64 } : {}),
      deferSpread: true,
    });
    actualCostUsd = result.totalCostUsd;

    const appOrigin =
      process.env.NEXT_PUBLIC_APP_URL?.trim() || "https://refract-dusky.vercel.app";
    const replyHtml = formatTelegramProofMessage(result.receipt, appOrigin);

    if (!isDryRun) {
      await sendTelegramReply({
        botToken,
        chatId: msg.chat.id,
        replyToMessageId: msg.message_id,
        html: replyHtml,
      });
    }

    return NextResponse.json(
      {
        ok: true,
        dryRun: isDryRun,
        verdict: result.receipt.verdict,
        receiptHash: result.receipt.receiptHash,
        actualCostUsd,
        replyHtml,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } finally {
    await store.settle(reservation, actualCostUsd);
  }
}
