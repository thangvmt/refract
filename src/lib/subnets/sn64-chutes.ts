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

  let finalAsset = assetRaw;
  if (
    (!finalAsset || finalAsset.trim().toUpperCase() === "UNKNOWN") &&
    pairRaw &&
    /^[A-Za-z0-9]{2,12}\/[A-Za-z0-9]{2,12}$/.test(pairRaw.trim())
  ) {
    finalAsset = pairRaw.trim().split("/")[0].toUpperCase();
  }

  return ClaimFieldsSchema.parse({
    exchange:
      typeof parsed.exchange === "string" && parsed.exchange.trim()
        ? parsed.exchange.trim()
        : "UNKNOWN",
    asset: finalAsset,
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

interface ChutesCompletionResult {
  rawBody: string;
  httpStatus: number;
  content: string;
  finishReason: string;
  costUsd: number;
}

async function postChutesChatCompletion(params: {
  apiKey: string;
  model: string;
  messages: Array<{
    role: "system" | "user";
    content:
      | string
      | Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }>;
  }>;
  maxTokens: number;
  useJsonObject: boolean;
  timeoutMs: number;
  fetchImpl: typeof fetch;
}): Promise<ChutesCompletionResult> {
  const sendRequest = async (withJsonObject: boolean) => {
    const payload: Record<string, unknown> = {
      model: params.model,
      temperature: 0,
      max_tokens: params.maxTokens,
      messages: params.messages,
    };
    if (withJsonObject) {
      payload.response_format = { type: "json_object" };
    }
    const res = await params.fetchImpl(CHUTES_ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(params.timeoutMs),
    });
    const rawBody = await res.text();
    return { res, rawBody };
  };

  let { res, rawBody } = await sendRequest(params.useJsonObject);
  if (!res.ok && params.useJsonObject && (res.status === 400 || res.status === 422)) {
    ({ res, rawBody } = await sendRequest(false));
  }

  if (!res.ok) {
    const err = new Error(`SN64 Chutes HTTP ${res.status}: ${rawBody.slice(0, 180)}`) as Error & {
      httpStatus?: number;
    };
    err.httpStatus = res.status;
    throw err;
  }

  const parsedResp = JSON.parse(rawBody) as {
    choices?: Array<{
      message?: { content?: string; reasoning_content?: string };
      finish_reason?: string;
    }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const msg = parsedResp.choices?.[0]?.message;
  const content = String(msg?.content ?? "").trim()
    ? String(msg?.content ?? "")
    : String(msg?.reasoning_content ?? "");
  const finishReason = parsedResp.choices?.[0]?.finish_reason ?? "unknown";
  if (!content.trim()) {
    throw new Error(`SN64 returned empty content (finish_reason=${finishReason})`);
  }

  return {
    rawBody,
    httpStatus: res.status,
    content,
    finishReason,
    costUsd: computeUsageCostUsd(params.model, parsedResp.usage),
  };
}

function isRetryableSn64Error(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const status = (err as Error & { httpStatus?: number }).httpStatus;
  if (typeof status === "number") {
    return status === 429 || status >= 500;
  }
  return (
    err.name === "TimeoutError" ||
    err.name === "AbortError" ||
    /timeout|aborted|network|fetch failed|econnreset/i.test(err.message)
  );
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
  const fallbackQuote = params.claimText?.trim() || "Extracted from screenshot";

  const runPrimaryOcr = (timeoutMs: number) =>
    postChutesChatCompletion({
      apiKey,
      model,
      messages: [
        {
          role: "system",
          content:
            "Extract structured claim JSON from crypto announcement image/text. Output ONLY one compact JSON object immediately, zero explanation, zero <think>. Copy uppercase ticker symbols character-for-character from the headline and body (e.g. PNUT, SOXX, ADX); verify spelling before outputting. Keys: exchange (BINANCE|COINBASE|OKX|BYBIT|UPBIT|SEC|CFTC|UNKNOWN), asset (exact base token/ticker claimed to be listed, delisted, or affected by the headline/body; NEVER silently replace a claimed quote currency with a pair's base token; use CRYPTO for SEC/CFTC crypto regulatory notices), pair (e.g. CHR/BTC or null for ALL_SPOT/ALL_FUTURES/PLATFORM_WIDE), pairs (array of slash pairs if shown), scope (SPECIFIC_PAIR|ALL_SPOT|ALL_FUTURES|FULL_ASSET|PLATFORM_WIDE|UNKNOWN; use SPECIFIC_PAIR whenever explicit slash pairs like CHR/BTC or CELO/TRY are named; use ALL_SPOT ONLY if input explicitly states delisting/removing all spot trading pairs; use FULL_ASSET for token-level listing/delisting without slash pairs; use ALL_FUTURES for perpetual/futures contracts without slash pairs; use PLATFORM_WIDE for SEC/CFTC notices), action (LISTING|DELISTING|PAIR_REMOVAL|TRADING_HALT|REGULATORY_ACTION|UNKNOWN), effectiveDate (YYYY-MM-DD from header Date badge, title, or listing/delisting line, ignoring deposit/withdrawal dates, else null), quote (headline plus decisive sentence). /no_think",
        },
        {
          role: "user",
          content: params.imageDataUrl
            ? userParts
            : (userParts[0] as { type: "text"; text: string }).text,
        },
      ],
      maxTokens: 1800,
      useJsonObject: false,
      timeoutMs,
      fetchImpl: fetchFn,
    });

  let first: ChutesCompletionResult;
  let retried = false;
  try {
    first = await runPrimaryOcr(38_000);
  } catch (err) {
    if (!isRetryableSn64Error(err)) throw err;
    retried = true;
    first = await runPrimaryOcr(22_000);
  }

  let claim: ClaimFields;
  let totalCostUsd = first.costUsd;
  let lastRawBody = first.rawBody;
  let lastHttpStatus = first.httpStatus;
  let repaired = false;

  try {
    claim = parseChutesClaimJson(first.content, fallbackQuote);
  } catch {
    const repair = await postChutesChatCompletion({
      apiKey,
      model: CHUTES_DEFAULT_TEXT_MODEL,
      messages: [
        {
          role: "system",
          content:
            "Convert the provided claim extraction text into ONE valid compact JSON object starting with { and ending with }. Keys: exchange, asset, pair, pairs, scope, action, effectiveDate, quote. Do NOT invent missing facts; use null or UNKNOWN when absent. Output ONLY valid JSON starting with { and ending with }, zero prose, no <think> tags. /no_think",
        },
        {
          role: "user",
          content: `Prior extraction output:\n${first.content.slice(0, 3000)}`,
        },
      ],
      maxTokens: 600,
      useJsonObject: false,
      timeoutMs: 8_000,
      fetchImpl: fetchFn,
    });
    totalCostUsd = Number((first.costUsd + repair.costUsd).toFixed(6));
    lastRawBody = repair.rawBody;
    lastHttpStatus = repair.httpStatus;
    repaired = true;
    try {
      claim = parseChutesClaimJson(repair.content, fallbackQuote);
    } catch {
      claim = ClaimFieldsSchema.parse({
        exchange: "UNKNOWN",
        asset: "UNKNOWN",
        pair: null,
        pairs: [],
        scope: "UNKNOWN",
        action: "UNKNOWN",
        effectiveDate: null,
        quote: fallbackQuote,
      });
    }
  }

  const latencyMs = Date.now() - started;

  return {
    claim,
    trace: {
      netUid: 64,
      name: "Chutes",
      endpoint: CHUTES_ENDPOINT,
      status: "LIVE_SUBNET",
      httpStatus: lastHttpStatus,
      latencyMs,
      actualCostUsd: totalCostUsd,
      payloadSha256: sha256(lastRawBody),
      role: repaired
        ? `OCR & structured claim extraction (${model}, json-repaired${retried ? ", retried" : ""})`
        : `OCR & structured claim extraction (${model}${retried ? ", retried" : ""})`,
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
              "Write 1-2 concise plain-text sentences strictly in English grounded in the provided verdict, reason, and decisive clause [SRC-1]. No markdown, no bullet points, no <think> tags. Never alter the verdict. End with a period.",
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
