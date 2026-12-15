import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import {
  assertDiscordWebhookUrl,
  buildDiscordProofEmbed,
  escapeTelegramHtml,
  formatTelegramProofMessage,
} from "../src/lib/bot-formatters";
import { runSnapshotReplay } from "../src/lib/snapshots";
import { POST as telegramPost } from "../src/app/api/telegram/webhook/route";

describe("Telegram & Discord moderator bot formatters and security", () => {
  const prevSecret = process.env.TELEGRAM_WEBHOOK_SECRET;

  afterEach(() => {
    if (prevSecret === undefined) {
      delete process.env.TELEGRAM_WEBHOOK_SECRET;
    } else {
      process.env.TELEGRAM_WEBHOOK_SECRET = prevSecret;
    }
  });

  it("escapes Telegram HTML safely and formats VERIFIED/REFUTED/UNVERIFIED receipts", () => {
    expect(escapeTelegramHtml(`<script>alert("x") & 'y'</script>`)).toBe(
      `&lt;script&gt;alert(&quot;x&quot;) &amp; 'y'&lt;/script&gt;`
    );

    const refuted = runSnapshotReplay({ snapshotId: "binance_chr_all_spot_refuted" });
    const msg = formatTelegramProofMessage(refuted, "https://refract-dusky.vercel.app");
    expect(msg).toContain("[REFUTED]");
    expect(msg).toContain("ALL_SPOT");
    expect(msg).toContain("Receipt SHA-256");
    expect(msg).toContain("www.binance.com");

    const unv = runSnapshotReplay({ snapshotId: "no_source_rumor_unverified" });
    expect(formatTelegramProofMessage(unv)).toContain("[UNVERIFIED — FAIL-CLOSED]");
  });

  it("enforces strict Discord webhook SSRF allowlist and builds valid Rich Embeds", () => {
    const validUrl =
      "https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz123456";
    expect(assertDiscordWebhookUrl(validUrl).hostname).toBe("discord.com");
    expect(
      assertDiscordWebhookUrl(
        "https://discordapp.com/api/webhooks/123456789012345678/token_abcdef12345678901234"
      ).hostname
    ).toBe("discordapp.com");

    expect(() => assertDiscordWebhookUrl("http://discord.com/api/webhooks/123456789012345678/abc12345678901234567")).toThrow();
    expect(() => assertDiscordWebhookUrl("https://127.0.0.1/api/webhooks/123456789012345678/abc12345678901234567")).toThrow();
    expect(() => assertDiscordWebhookUrl("https://evil.example/api/webhooks/123456789012345678/abc12345678901234567")).toThrow();
    expect(() => assertDiscordWebhookUrl("https://user:pass@discord.com/api/webhooks/123456789012345678/abc12345678901234567")).toThrow();
    expect(() => assertDiscordWebhookUrl("https://discord.com/api/v10/channels/123")).toThrow();

    const verified = runSnapshotReplay({ snapshotId: "binance_chr_btc_verified" });
    const embed = buildDiscordProofEmbed(verified);
    expect(embed.embeds[0].color).toBe(0x10b981);
    expect(embed.embeds[0].title).toContain("[VERIFIED]");
    expect(embed.embeds[0].footer.text).toContain(verified.receiptHash.slice(0, 20));
  });

  it("verifies Telegram webhook secret timing-safely and answers /help with $0 calls", async () => {
    delete process.env.TELEGRAM_WEBHOOK_SECRET;
    const reqUnset = new NextRequest("http://localhost/api/telegram/webhook", {
      method: "POST",
      body: JSON.stringify({ message: { chat: { id: 1 }, text: "/help" } }),
    });
    expect((await telegramPost(reqUnset)).status).toBe(503);

    process.env.TELEGRAM_WEBHOOK_SECRET = "super-secret-tg-token";
    const reqBad = new NextRequest("http://localhost/api/telegram/webhook", {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": "wrong-token" },
      body: JSON.stringify({ message: { chat: { id: 1 }, text: "/help" } }),
    });
    expect((await telegramPost(reqBad)).status).toBe(401);

    const reqHelp = new NextRequest("http://localhost/api/telegram/webhook", {
      method: "POST",
      headers: {
        "x-telegram-bot-api-secret-token": "super-secret-tg-token",
        "x-dry-run": "1",
      },
      body: JSON.stringify({ message: { chat: { id: 42 }, text: "/help" } }),
    });
    const res = await telegramPost(reqHelp);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; command: string; replyHtml: string };
    expect(body.ok).toBe(true);
    expect(body.command).toBe("help");
    expect(body.replyHtml).toContain("/verify");
  });
});
