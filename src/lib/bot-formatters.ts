import { isIP } from "node:net";
import type { ProofReceipt, Verdict } from "./schemas";

export function escapeTelegramHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function verdictEmojiTag(verdict: Verdict): string {
  switch (verdict) {
    case "VERIFIED":
      return "[VERIFIED]";
    case "REFUTED":
      return "[REFUTED]";
    case "DISPUTED":
      return "[DISPUTED]";
    case "UNVERIFIED":
      return "[UNVERIFIED — FAIL-CLOSED]";
  }
}

function discordEmbedColor(verdict: Verdict): number {
  switch (verdict) {
    case "VERIFIED":
      return 0x10b981;
    case "REFUTED":
      return 0xf43f5e;
    case "DISPUTED":
      return 0xf59e0b;
    case "UNVERIFIED":
      return 0x64748b;
  }
}

export function formatTelegramProofMessage(
  receipt: ProofReceipt,
  appBaseUrl = "https://refract-dusky.vercel.app"
): string {
  const statusWeight = (s: string) => (s === "MISMATCH" ? 0 : s === "MISSING" ? 1 : 2);
  const topDiffs = [...receipt.fieldDiffs]
    .sort((a, b) => statusWeight(a.status) - statusWeight(b.status))
    .slice(0, 5)
    .map(
      (d) =>
        `• <b>${escapeTelegramHtml(d.field)}</b>: <code>${escapeTelegramHtml(
          d.claimedValue ?? "null"
        )}</code> → <code>${escapeTelegramHtml(d.officialValue ?? "null")}</code> [<b>${escapeTelegramHtml(
          d.status
        )}</b>]`
    )
    .join("\n");

  const lines: string[] = [
    `<b>REFRACT PROOF ENGINE · ${escapeTelegramHtml(verdictEmojiTag(receipt.verdict))}</b>`,
    `Target: <code>${escapeTelegramHtml(receipt.claim.exchange)} · ${escapeTelegramHtml(
      receipt.claim.asset
    )} · ${escapeTelegramHtml(receipt.claim.action)} · ${escapeTelegramHtml(
      receipt.claim.scope
    )}</code>`,
    "",
    escapeTelegramHtml(receipt.verdictReason),
  ];

  if (topDiffs) {
    lines.push("", "<b>Deterministic Diff:</b>", topDiffs);
  }

  if (receipt.sourceProof) {
    lines.push(
      "",
      `<b>Official Source (${escapeTelegramHtml(receipt.sourceProof.domain)}):</b>`,
      `<a href="${escapeTelegramHtml(receipt.sourceProof.officialUrl)}">${escapeTelegramHtml(
        receipt.sourceProof.title
      )}</a>`
    );
  } else {
    lines.push("", "<b>Official Source:</b> None retrieved on allowlist (fail-closed).");
  }

  const telemetryParts = [`Receipt SHA-256: <code>${escapeTelegramHtml(receipt.receiptHash.slice(0, 16))}...</code>`];
  if (receipt.finneyAnchor) {
    telemetryParts.push(`Finney #${receipt.finneyAnchor.blockNumber}`);
  }
  lines.push("", telemetryParts.join(" · "), `<a href="${escapeTelegramHtml(appBaseUrl)}">Open Refract Terminal</a>`);

  return lines.join("\n");
}

const DISCORD_WEBHOOK_PATH_RE = /^\/api\/webhooks\/\d{15,22}\/[A-Za-z0-9_-]{20,128}$/;

/**
 * Validates that rawUrl is strictly an HTTPS Discord webhook endpoint with no SSRF vectors.
 */
export function assertDiscordWebhookUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid Discord webhook URL syntax");
  }

  if (parsed.protocol !== "https:") {
    throw new Error(`Discord webhook must use HTTPS (received ${parsed.protocol})`);
  }
  if (parsed.username || parsed.password) {
    throw new Error("Discord webhook URL must not contain embedded credentials");
  }
  if (parsed.port && parsed.port !== "443") {
    throw new Error(`Discord webhook must use default HTTPS port (received ${parsed.port})`);
  }

  const host = parsed.hostname.toLowerCase();
  if (isIP(host.replace(/^\[|\]$/g, "")) !== 0) {
    throw new Error("Discord webhook hostname cannot be an IP literal");
  }
  if (host !== "discord.com" && host !== "discordapp.com") {
    throw new Error(`Discord webhook hostname must be discord.com or discordapp.com (received ${host})`);
  }
  if (!DISCORD_WEBHOOK_PATH_RE.test(parsed.pathname)) {
    throw new Error("URL path does not match /api/webhooks/<id>/<token>");
  }

  return parsed;
}

export function buildDiscordProofEmbed(
  receipt: ProofReceipt,
  appBaseUrl = "https://refract-dusky.vercel.app"
) {
  const statusWeight = (s: string) => (s === "MISMATCH" ? 0 : s === "MISSING" ? 1 : 2);
  const diffLines = [...receipt.fieldDiffs]
    .sort((a, b) => statusWeight(a.status) - statusWeight(b.status))
    .slice(0, 6)
    .map(
      (d) =>
        `[${d.status}] ${d.field}: ${d.claimedValue ?? "null"} -> ${d.officialValue ?? "null"}`
    )
    .join("\n");

  const fields = [
    {
      name: "Claim Target",
      value: `${receipt.claim.exchange} · ${receipt.claim.asset} · ${receipt.claim.action} · ${receipt.claim.scope}`,
      inline: false,
    },
    {
      name: "Field Diff",
      value: diffLines ? `\`\`\`\n${diffLines}\n\`\`\`` : "No diffs recorded",
      inline: false,
    },
    {
      name: "Official Source",
      value: receipt.sourceProof
        ? `[${receipt.sourceProof.domain} (${receipt.sourceProof.fetchedVia})](${receipt.sourceProof.officialUrl})`
        : "None found (fail-closed)",
      inline: true,
    },
    {
      name: "Mode & Finney Anchor",
      value: receipt.finneyAnchor
        ? `${receipt.mode} · Finney #${receipt.finneyAnchor.blockNumber}`
        : receipt.mode,
      inline: true,
    },
  ];

  return {
    username: "Refract Proof Engine",
    embeds: [
      {
        title: `${verdictEmojiTag(receipt.verdict)} · ${receipt.claim.exchange} ${receipt.claim.asset}`,
        description: receipt.verdictReason.slice(0, 1000),
        url: receipt.sourceProof?.officialUrl ?? appBaseUrl,
        color: discordEmbedColor(receipt.verdict),
        fields,
        footer: {
          text: `Receipt SHA-256 ${receipt.receiptHash.slice(0, 20)}... · Bittensor SN64+SN22+SN13`,
        },
        timestamp: receipt.generatedAtUtc,
      },
    ],
  };
}
