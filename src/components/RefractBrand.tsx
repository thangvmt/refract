import type { ReactNode } from "react";
import QRCode from "qrcode";
import type { ProofReceipt } from "@/lib/schemas";

export type FieldDiffItem = ProofReceipt["fieldDiffs"][number];

export function RefractPrismMark({
  className = "h-5 w-5",
  stroke = "#F3F2EE",
}: {
  className?: string;
  stroke?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M12 3L21 19H3L12 3Z"
        stroke={stroke}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M12 3L12 19M7.5 11.2L16.5 11.2"
        stroke={stroke}
        strokeWidth="1.1"
        strokeOpacity="0.55"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function QrCodeSvg({
  value,
  size = 64,
  fgColor = "#F3F2EE",
  bgColor = "transparent",
  label = "Proof QR code",
}: {
  value: string;
  size?: number;
  fgColor?: string;
  bgColor?: string;
  label?: string;
}) {
  const safeVal = value.trim() || "https://refract-dusky.vercel.app";
  const qr = QRCode.create(safeVal, { errorCorrectionLevel: "M" });
  const modules = qr.modules;
  const count = modules.size;
  const cells: ReactNode[] = [];
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (modules.get(row, col)) {
        cells.push(
          <rect
            key={`${row}-${col}`}
            x={col}
            y={row}
            width={1}
            height={1}
            fill={fgColor}
          />
        );
      }
    }
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`-2 -2 ${count + 4} ${count + 4}`}
      role="img"
      aria-label={label}
      className="shrink-0"
    >
      <rect
        x={-2}
        y={-2}
        width={count + 4}
        height={count + 4}
        fill={bgColor}
        rx={2}
      />
      {cells}
    </svg>
  );
}

export function drawQrOnCanvas(
  ctx: CanvasRenderingContext2D,
  value: string,
  x: number,
  y: number,
  size: number,
  fgColor: string,
  bgColor: string
) {
  const qr = QRCode.create(value.trim() || "https://refract-dusky.vercel.app", {
    errorCorrectionLevel: "M",
  });
  const count = qr.modules.size;
  const quiet = 2;
  const total = count + quiet * 2;
  const cell = size / total;

  ctx.save();
  ctx.fillStyle = bgColor;
  ctx.fillRect(x, y, size, size);
  ctx.fillStyle = fgColor;
  for (let r = 0; r < count; r += 1) {
    for (let c = 0; c < count; c += 1) {
      if (qr.modules.get(r, c)) {
        ctx.fillRect(
          Math.floor(x + (c + quiet) * cell),
          Math.floor(y + (r + quiet) * cell),
          Math.ceil(cell),
          Math.ceil(cell)
        );
      }
    }
  }
  ctx.restore();
}

export function drawPrismMarkOnCanvas(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  size: number,
  strokeColor: string
) {
  ctx.save();
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = Math.max(1.5, size * 0.08);
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(x + size / 2, y + size * 0.12);
  ctx.lineTo(x + size * 0.88, y + size * 0.84);
  ctx.lineTo(x + size * 0.12, y + size * 0.84);
  ctx.closePath();
  ctx.stroke();

  ctx.globalAlpha = 0.55;
  ctx.lineWidth = Math.max(1, size * 0.05);
  ctx.beginPath();
  ctx.moveTo(x + size / 2, y + size * 0.12);
  ctx.lineTo(x + size / 2, y + size * 0.84);
  ctx.moveTo(x + size * 0.31, y + size * 0.48);
  ctx.lineTo(x + size * 0.69, y + size * 0.48);
  ctx.stroke();
  ctx.restore();
}

export function humanizeFieldLabel(field: string): string {
  switch (field) {
    case "exchange":
      return "Issuer / Exchange";
    case "asset":
      return "Asset";
    case "action":
      return "Event Type";
    case "scope":
      return "Affected Pairs";
    case "effectiveDate":
      return "Effective Date";
    case "product":
      return "Product / Market";
    case "amount":
      return "Reward / Amount";
    default:
      return field;
  }
}

export function humanizeEnumValue(value: string | null): string {
  if (!value) return "Unspecified";
  switch (value) {
    case "LOANS_COLLATERAL":
      return "Loans / Collateral";
    case "SPOT":
      return "Spot Trading";
    case "PERP_FUTURES":
      return "Perpetual / Futures";
    case "MARGIN":
      return "Margin Trading";
    case "EARN_STAKING":
      return "Earn / Campaign";
    case "ALL_SPOT":
      return "All Spot pairs";
    case "ALL_FUTURES":
      return "Perpetual / Futures";
    case "FULL_ASSET":
      return "Full asset";
    case "SPECIFIC_PAIR":
      return "Specific pair(s) only";
    case "PLATFORM_WIDE":
      return "Platform-wide rule";
    case "PAIR_REMOVAL":
      return "Spot pair removal";
    case "DELISTING":
      return "Delisting";
    case "LISTING":
      return "New trading listing";
    case "TRADING_HALT":
      return "Trading suspension";
    case "REGULATORY_ACTION":
      return "Regulatory filing";
    default:
      if (value.startsWith("SPECIFIC_PAIR (")) {
        const inner = value.slice("SPECIFIC_PAIR (".length, -1);
        return `Selected pairs only (${inner})`;
      }
      return value;
  }
}

export function buildVerifiedFieldsHeadline(receipt: ProofReceipt): string {
  const { exchange, asset, pair, pairs, scope, action, effectiveDate } = receipt.claim;
  const ex = exchange.toUpperCase();
  const pairLabel =
    pairs && pairs.length > 0
      ? pairs.join(", ")
      : pair
        ? pair
        : asset && asset !== "UNKNOWN"
          ? asset
          : "Unspecified";
  const datePart = effectiveDate ? ` · effective ${effectiveDate}` : "";
  const officialScope = receipt.officialClaim?.scope ?? scope;
  const sourceTitle = receipt.sourceProof?.title ?? "";
  const sourceText = `${sourceTitle} ${receipt.officialClaim?.quote ?? ""}`;

  const isPerp =
    officialScope === "ALL_FUTURES" ||
    /\bperpetual\b|\bfutures\b|\bx-perp\b/i.test(sourceTitle);
  const isMargin =
    !isPerp &&
    /\bmargin\b/i.test(sourceTitle) &&
    !/\bspot\b/i.test(sourceTitle);
  const isSpot =
    !isPerp &&
    !isMargin &&
    (officialScope === "ALL_SPOT" ||
      action === "PAIR_REMOVAL" ||
      /\bspot\b/i.test(sourceText));

  if (isPerp) {
    const noun =
      action === "DELISTING"
        ? "perpetual contract delisting"
        : action === "LISTING"
          ? "perpetual futures listing"
          : action === "TRADING_HALT"
            ? "perpetual trading halt"
            : `perpetual ${action.replace(/_/g, " ").toLowerCase()}`;
    return `${ex} · ${pairLabel} ${noun}${datePart}`;
  }
  if (isMargin) {
    const noun =
      action === "DELISTING"
        ? "margin delisting"
        : action === "LISTING"
          ? "margin listing"
          : `margin ${action.replace(/_/g, " ").toLowerCase()}`;
    return `${ex} · ${pairLabel} ${noun}${datePart}`;
  }
  if (action === "PAIR_REMOVAL") {
    return `${ex} · Spot pair removal: ${pairLabel}${datePart}`;
  }
  if (action === "DELISTING" && scope === "SPECIFIC_PAIR" && isSpot) {
    return `${ex} · Delisting: ${pairLabel} (spot pair)${datePart}`;
  }
  if (action === "DELISTING" && officialScope === "ALL_SPOT") {
    return `${ex} · Spot delisting: ${pairLabel} (all spot pairs)${datePart}`;
  }
  if (action === "DELISTING" && officialScope === "FULL_ASSET" && scope !== "SPECIFIC_PAIR") {
    return `${ex} · Delisting: ${pairLabel} (full asset)${datePart}`;
  }
  if (action === "LISTING") {
    return `${ex} · ${isSpot ? "Spot listing" : "Listing"}: ${pairLabel}${datePart}`;
  }
  if (action === "REGULATORY_ACTION") {
    return `${ex} · Regulatory notice: ${pairLabel}${datePart}`;
  }
  if (action === "UNKNOWN" && sourceTitle.trim()) {
    return `${ex} · ${sourceTitle.trim()}`;
  }
  return `${ex} · ${humanizeEnumValue(action)}: ${pairLabel}${datePart}`;
}

export interface ClaimTamperSpan {
  before: string;
  tampered: string | null;
  after: string;
}

export function splitClaimForTamper(receipt: ProofReceipt): ClaimTamperSpan {
  const quote = receipt.claim.quote.trim();
  if (receipt.verdict !== "REFUTED") {
    return { before: quote, tampered: null, after: "" };
  }

  const actionMismatch = receipt.fieldDiffs.some(
    (d) => d.field === "action" && d.status === "MISMATCH"
  );
  const scopeMismatch = receipt.fieldDiffs.some(
    (d) => d.field === "scope" && d.status === "MISMATCH"
  );
  const dateMismatch = receipt.fieldDiffs.some(
    (d) => d.field === "effectiveDate" && d.status === "MISMATCH"
  );
  const pairMismatch = receipt.fieldDiffs.find(
    (d) => d.field === "pair" && d.status === "MISMATCH"
  );
  const mismatch = receipt.fieldDiffs.find((d) => d.status === "MISMATCH");
  const candidates: string[] = [];

  if (scopeMismatch && receipt.claim.scope === "ALL_SPOT") {
    if (actionMismatch) {
      candidates.push("DELISTING ALL_SPOT");
    }
    candidates.push(
      "ALL_SPOT",
      "ALL Spot",
      "all Spot trading pairs",
      "all spot pairs"
    );
  }
  if (dateMismatch && receipt.claim.effectiveDate) {
    candidates.push(receipt.claim.effectiveDate);
  }
  if (pairMismatch?.claimedValue) {
    candidates.push(pairMismatch.claimedValue);
  }
  if (mismatch?.claimedValue) {
    candidates.push(mismatch.claimedValue);
  }

  const lowerQuote = quote.toLowerCase();
  for (const token of candidates) {
    const idx = lowerQuote.indexOf(token.toLowerCase());
    if (idx >= 0) {
      return {
        before: quote.slice(0, idx),
        tampered: quote.slice(idx, idx + token.length),
        after: quote.slice(idx + token.length),
      };
    }
  }

  return { before: quote, tampered: null, after: "" };
}

export function formatSummaryForCard(summary: string, maxChars: number): string {
  if (summary.length <= maxChars) return summary;
  const pairListMatch = summary.match(/^Selected pairs only \((.+)\)$/);
  if (pairListMatch) {
    const pairs = pairListMatch[1]
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    if (pairs.length > 1) {
      const kept: string[] = [];
      for (let i = 0; i < pairs.length; i += 1) {
        const remaining = pairs.length - (i + 1);
        const suffix = remaining > 0 ? ` +${remaining} more)` : ")";
        const candidate = `Selected pairs only (${[...kept, pairs[i]].join(", ")}${suffix}`;
        if (candidate.length <= maxChars || kept.length === 0) {
          kept.push(pairs[i]);
        } else {
          break;
        }
      }
      const left = pairs.length - kept.length;
      return left > 0
        ? `Selected pairs only (${kept.join(", ")} +${left} more)`
        : `Selected pairs only (${kept.join(", ")})`;
    }
  }
  const cut = summary.slice(0, Math.max(0, maxChars - 3));
  const lastSpace = Math.max(cut.lastIndexOf(","), cut.lastIndexOf(" "));
  if (lastSpace > maxChars * 0.5) {
    return `${cut.slice(0, lastSpace).replace(/[,;\s]+$/, "")}...`;
  }
  return `${cut}...`;
}

export function extractPrimarySummaryDiff(diffs: FieldDiffItem[]): {
  claimedSummary: string;
  officialSummary: string;
} {
  const priorityMismatch =
    diffs.find((d) => d.field === "amount" && d.status === "MISMATCH") ??
    diffs.find((d) => d.field === "product" && d.status === "MISMATCH") ??
    diffs.find((d) => d.field === "scope" && d.status === "MISMATCH");
  const mismatch = priorityMismatch ?? diffs.find((d) => d.status === "MISMATCH");
  if (mismatch) {
    return {
      claimedSummary: humanizeEnumValue(mismatch.claimedValue),
      officialSummary: humanizeEnumValue(mismatch.officialValue),
    };
  }
  const scopeDiff = diffs.find((d) => d.field === "scope");
  if (scopeDiff) {
    return {
      claimedSummary: humanizeEnumValue(scopeDiff.claimedValue),
      officialSummary: humanizeEnumValue(scopeDiff.officialValue),
    };
  }
  const assetDiff = diffs.find((d) => d.field === "asset");
  return {
    claimedSummary: humanizeEnumValue(assetDiff?.claimedValue ?? null),
    officialSummary: humanizeEnumValue(assetDiff?.officialValue ?? null),
  };
}
