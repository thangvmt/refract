import { createHash } from "node:crypto";
import {
  ClaimActionSchema,
  ClaimFieldsSchema,
  ClaimScopeSchema,
  type ClaimFields,
  type SubnetTraceEntry,
  type Verdict,
} from "../schemas";

export const CHUTES_ENDPOINT = "https://llm.chutes.ai/v1/chat/completions";
export const CHUTES_DEFAULT_VISION_MODEL =
  process.env.CHUTES_VISION_MODEL || "Qwen/Qwen4-35B-A3B-TEE";
export const CHUTES_DEFAULT_TEXT_MODEL =
  process.env.CHUTES_TEXT_MODEL || "Qwen/Qwen4-35B-A3B-TEE";

// Live pricing inspected from https://llm.chutes.ai/v1/models (USD per 1M tokens)
const MODEL_PRICING: Record<string, { promptPer1M: number; completionPer1M: number }> = {
  "Qwen/Qwen4-35B-A3B-TEE": { promptPer1M: 0.029, completionPer1M: 0.175 },
  "Qwen/Qwen3.8-27B-TEE": { promptPer1M: 0.06, completionPer1M: 1.25 },
  "Qwen/Qwen3.5-27B-TEE": { promptPer1M: 0.18, completionPer1M: 1.5 },
};

function computeUsageCostUsd(
  model: string,
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null
): number {
  if (!usage) return 0;
  const price = MODEL_PRICING[model] ?? { promptPer1M: 0.1, completionPer1M: 0.5 };
  const promptCost = ((usage.prompt_tokens ?? 0) * price.promptPer1M) / 1_000_000;
  const completionCost =
    ((usage.completion_tokens ?? 0) * price.completionPer1M) / 1_000_000;
  return Number((promptCost + completionCost).toFixed(6));
}

function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function stripReasoningAndFences(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

export function parseChutesClaimJson(rawContent: string, fallbackQuote: string): ClaimFields {
  const cleaned = stripReasoningAndFences(rawContent);
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  const slice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  const parsed = JSON.parse(slice) as Record<string, unknown>;

  const assetRaw =
    typeof parsed.asset === "string"
      ? parsed.asset
      : Array.isArray(parsed.assets) && typeof parsed.assets[0] === "string"
        ? parsed.assets[0]
        : "UNKNOWN";

  const pairsList = Array.isArray(parsed.pairs)
    ? parsed.pairs.filter((x): x is string => typeof x === "string")
    : undefined;
  const pairRaw =
    typeof parsed.pair === "string"
      ? parsed.pair
      : pairsList?.[0] ?? null;

  const actionParsed = ClaimActionSchema.safeParse(
    typeof parsed.action === "string" ? parsed.action.toUpperCase() : "UNKNOWN"
  );
  const scopeParsed = ClaimScopeSchema.safeParse(
    typeof parsed.scope === "string" ? parsed.scope.toUpperCase() : "UNKNOWN"
  );

  const dateRaw =
    typeof parsed.effectiveDate === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(parsed.effectiveDate.trim())
      ? parsed.effectiveDate.trim()
      : null;

  return ClaimFieldsSchema.parse({
    exchange:
      typeof parsed.exchange === "string" && parsed.exchange.trim()
        ? parsed.exchange.trim()
        : "UNKNOWN",
    asset: assetRaw,
    pair: pairRaw,
    pairs: pairsList,
    scope: scopeParsed.success ? scopeParsed.data : "UNKNOWN",
    action: actionParsed.success ? actionParsed.data : "UNKNOWN",
    effectiveDate: dateRaw,
    quote:
      typeof parsed.quote === "string" && parsed.quote.trim()
        ? parsed.quote.trim()
        : fallbackQuote,
  });
}

export async function extractClaimWithSn64(params: {
  imageDataUrl?: string;
  claimText?: string;
  apiKey?: string;
  allowServerEnvKey?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{
  claim: ClaimFields;
  trace: SubnetTraceEntry;
}> {
  const apiKey =
    params.apiKey?.trim() ||
    (params.allowServerEnvKey === false ? undefined : process.env.CHUTES_API_KEY?.trim());
  const model = params.imageDataUrl
    ? CHUTES_DEFAULT_VISION_MODEL
    : CHUTES_DEFAULT_TEXT_MODEL;
  const started = Date.now();

  if (!apiKey) {
    throw new Error("SN64 Chutes API key missing");
  }

  const userParts: Array<
    | { type: "text"; text: string }
    | { type: "image_url"; image_url: { url: string } }
  > = [];

  if (params.imageDataUrl) {
    userParts.push({
      type: "image_url",
      image_url: { url: params.imageDataUrl },
    });
  }
  userParts.push({
    type: "text",
    text: params.claimText?.trim()
      ? `Extract structured claim from this crypto announcement screenshot/text:\n${params.claimText.trim()}`
      : "Extract structured claim from this crypto announcement screenshot.",
  });

  const fetchFn = params.fetchImpl ?? fetch;
  const res = await fetchFn(CHUTES_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      temperature: 0,
      max_tokens: 1200,
      messages: [
        {
          role: "system",
          content:
            "You extract structured claims from crypto announcements. Return ONLY compact JSON with keys: exchange (e.g. BINANCE, COINBASE, OKX, BYBIT, SEC), asset (primary ticker like CHR), pair (e.g. CHR/BTC or null if all-spot/broad), pairs (optional array), scope (SPECIFIC_PAIR|ALL_SPOT|ALL_FUTURES|FULL_ASSET|PLATFORM_WIDE|UNKNOWN), action (LISTING|DELISTING|PAIR_REMOVAL|TRADING_HALT|REGULATORY_ACTION|UNKNOWN), effectiveDate (YYYY-MM-DD or null), quote (exact decisive sentence from input). If multiple pairs are listed, set asset to the first base ticker and pairs to all extracted pairs. Output valid compact JSON immediately with minimal thinking.",
        },
        {
          role: "user",
          content: params.imageDataUrl
            ? userParts
            : (userParts[0] as { type: "text"; text: string }).text,
        },
      ],
    }),
    signal: AbortSignal.timeout(16_000),
  });

  const rawBody = await res.text();
  const latencyMs = Date.now() - started;

  if (!res.ok) {
    throw new Error(`SN64 Chutes HTTP ${res.status}: ${rawBody.slice(0, 180)}`);
  }

  const parsedResp = JSON.parse(rawBody) as {
    choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const content = String(parsedResp.choices?.[0]?.message?.content ?? "");
  if (!content.trim()) {
    const finish = parsedResp.choices?.[0]?.finish_reason ?? "unknown";
    throw new Error(`SN64 returned empty content (finish_reason=${finish})`);
  }
  const claim = parseChutesClaimJson(
    content,
    params.claimText?.trim() || "Extracted from screenshot"
  );
  const actualCostUsd = computeUsageCostUsd(model, parsedResp.usage);

  return {
    claim,
    trace: {
      netUid: 64,
      name: "Chutes",
      endpoint: CHUTES_ENDPOINT,
      status: "LIVE_SUBNET",
      httpStatus: res.status,
      latencyMs,
      actualCostUsd,
      payloadSha256: sha256(rawBody),
      role: `OCR & structured claim extraction (${model})`,
    },
  };
}

export async function summarizeWithSn64(params: {
  verdict: Verdict;
  verdictReason: string;
  decisiveClause: string | null;
  officialUrl: string | null;
  apiKey?: string;
  allowServerEnvKey?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<{ summary: string; costUsd: number; latencyMs: number }> {
  const apiKey =
    params.apiKey?.trim() ||
    (params.allowServerEnvKey === false ? undefined : process.env.CHUTES_API_KEY?.trim());
  if (!apiKey) {
    return { summary: params.verdictReason, costUsd: 0, latencyMs: 0 };
  }

  const started = Date.now();
  const fetchFn = params.fetchImpl ?? fetch;
  try {
    const res = await fetchFn(CHUTES_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: CHUTES_DEFAULT_TEXT_MODEL,
        temperature: 0,
        max_tokens: 450,
        messages: [
          {
            role: "system",
            content:
              "Write 1-2 concise plain-text sentences grounded strictly in the provided verdict, reason, and decisive clause [SRC-1]. No markdown, no bullet points, no <think> tags. Never alter the verdict. End with a period.",
          },
          {
            role: "user",
            content: JSON.stringify({
              verdict: params.verdict,
              reason: params.verdictReason,
              src1_clause: params.decisiveClause,
              src1_url: params.officialUrl,
            }),
          },
        ],
      }),
      signal: AbortSignal.timeout(8_000),
    });

    const rawBody = await res.text();
    if (!res.ok) {
      return {
        summary: params.verdictReason,
        costUsd: 0,
        latencyMs: Date.now() - started,
      };
    }
    const parsed = JSON.parse(rawBody) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = stripReasoningAndFences(
      String(parsed.choices?.[0]?.message?.content ?? "")
    )
      .replace(/\*{1,2}/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const isComplete = text.length >= 20 && /[.!?]$/.test(text);
    return {
      summary: isComplete ? text : params.verdictReason,
      costUsd: computeUsageCostUsd(CHUTES_DEFAULT_TEXT_MODEL, parsed.usage),
      latencyMs: Date.now() - started,
    };
  } catch {
    return {
      summary: params.verdictReason,
      costUsd: 0,
      latencyMs: Date.now() - started,
    };
  }
}
