import { createHash } from "node:crypto";
import type {
  ClaimFields,
  CrossAudit,
  SourceProof,
  SubnetTraceEntry,
  Verdict,
} from "../schemas";

export const SN28_SAYGM_ENDPOINT = "https://api.saygm.com/v1/chat/completions";
export const SN28_DEFAULT_MODEL = "deepseek-v4.1-flash";

interface Sn28ChatResponse {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    cost?: number;
  };
}

function sha256Hex(raw: string): string {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

function estimateCostUsd(usage?: Sn28ChatResponse["usage"]): number | null {
  if (!usage) return null;
  if (typeof usage.cost === "number" && Number.isFinite(usage.cost) && usage.cost >= 0) {
    return Number(usage.cost.toFixed(6));
  }
  const prompt = usage.prompt_tokens ?? 0;
  const completion = usage.completion_tokens ?? 0;
  if (prompt === 0 && completion === 0) return null;
  const est = (prompt * 0.14 + completion * 0.28) / 1_000_000;
  return Number(est.toFixed(6));
}

function truncateAtWordBoundary(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const budget = Math.max(0, maxLen - 3);
  const sliced = text.slice(0, budget);
  const lastSpace = sliced.search(/\s+\S*$/);
  const trimmed = lastSpace > Math.floor(budget * 0.5) ? sliced.slice(0, lastSpace) : sliced;
  return `${trimmed.replace(/[,.;:\s]+$/, "")}...`;
}

function sanitizeAuditSummary(raw: string): string {
  const normalized = raw
    .replace(/\u2014/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  return truncateAtWordBoundary(normalized, 240);
}

function mapBlindAgreement(
  independentVerdict: Verdict,
  refractVerdict: Verdict
): CrossAudit["agreement"] {
  if (independentVerdict === refractVerdict) return "AGREE";
  if (
    (independentVerdict === "VERIFIED" && refractVerdict === "REFUTED") ||
    (independentVerdict === "REFUTED" && refractVerdict === "VERIFIED")
  ) {
    return "CONFLICT";
  }
  return "CAVEAT";
}

function parseBlindAuditJson(rawContent: string): {
  independentVerdict: Verdict;
  summary: string;
} | null {
  let text = rawContent.trim();
  if (text.startsWith("```")) {
    text = text.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;

  try {
    const parsed = JSON.parse(text.slice(start, end + 1)) as {
      independentVerdict?: unknown;
      verdict?: unknown;
      summary?: unknown;
    };
    const v = String(parsed.independentVerdict ?? parsed.verdict ?? "").toUpperCase();
    if (v !== "VERIFIED" && v !== "REFUTED" && v !== "UNVERIFIED") return null;
    const summary =
      typeof parsed.summary === "string" ? sanitizeAuditSummary(parsed.summary) : "";
    if (!summary) return null;
    return { independentVerdict: v, summary };
  } catch {
    return null;
  }
}

function unavailableResult(
  model: string,
  role: string,
  latencyMs = 0,
  httpStatus: number | null = null
): { crossAudit: null; trace: SubnetTraceEntry } {
  return {
    crossAudit: null,
    trace: {
      netUid: 28,
      name: "SayGM Blind Cross-Auditor",
      endpoint: SN28_SAYGM_ENDPOINT,
      status: "UNAVAILABLE",
      httpStatus,
      latencyMs,
      actualCostUsd: null,
      payloadSha256: null,
      role,
    },
  };
}

/**
 * Runs a BLIND independent cross-model audit via Bittensor SN28 SayGM.
 * Refract's deterministic verdict is NEVER passed into the prompt, preventing
 * confirmation bias. Agreement (AGREE / CAVEAT / CONFLICT) is computed locally.
 * In LIVE pipeline mode (v3.15+), any CAVEAT or CONFLICT against VERIFIED/REFUTED
 * triggers an asymmetric fail-closed veto down to UNVERIFIED (never upgrades).
 */
export async function auditClaimWithSn28(input: {
  claim: ClaimFields;
  verdict: Verdict;
  verdictReason: string;
  sourceProof: SourceProof;
  officialTextExcerpt: string;
  apiKey?: string;
  model?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}): Promise<{ crossAudit: CrossAudit | null; trace: SubnetTraceEntry }> {
  const apiKey = input.apiKey?.trim() ?? "";
  const model =
    input.model?.trim() ||
    process.env.SAYGM_MODEL?.trim() ||
    SN28_DEFAULT_MODEL;

  if (!apiKey) {
    return unavailableResult(model, "SN28 API key not configured");
  }

  const startedAt = Date.now();
  const fetchFn = input.fetchImpl ?? fetch;
  const excerpt = input.officialTextExcerpt.replace(/\s+/g, " ").trim().slice(0, 2400);

  const systemPrompt =
    "You are an independent blind fact-check auditor. " +
    "You are NOT given any prior verdict. Judge ONLY whether the official announcement excerpt confirms, contradicts, or fails to establish the claim fields. " +
    "If the announcement contains an Update/Edit/revision rescheduling the date, treat the revised effective date as authoritative over the Update header date or superseded old tables. " +
    "Return UNVERIFIED if the excerpt covers a different product/contract (e.g. Earn APR vs Spot/Perp, or USDT vs USDC perpetual) or if the claim quote negates or questions the action. " +
    "Respond strictly in JSON: {\"independentVerdict\":\"VERIFIED|REFUTED|UNVERIFIED\",\"summary\":\"<=180 chars plain English, no em-dash\"}.";

  // Strictly blind: do NOT include input.verdict or input.verdictReason
  const userPrompt = JSON.stringify({
    claim: {
      exchange: input.claim.exchange,
      asset: input.claim.asset,
      pair: input.claim.pair,
      pairs: input.claim.pairs,
      scope: input.claim.scope,
      action: input.claim.action,
      effectiveDate: input.claim.effectiveDate,
      quote: input.claim.quote.slice(0, 400),
    },
    officialTitle: input.sourceProof.title,
    officialUrl: input.sourceProof.officialUrl,
    officialExcerpt: excerpt,
  });

  try {
    const res = await fetchFn(SN28_SAYGM_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "X-GM-Routing": "cheapest",
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 260,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
      signal: AbortSignal.timeout(input.timeoutMs ?? 12_000),
    });

    const latencyMs = Math.max(0, Date.now() - startedAt);
    const rawBody = await res.text();
    if (!res.ok) {
      return unavailableResult(
        model,
        `SN28 HTTP ${res.status} (fail-open blind cross-audit)`,
        latencyMs,
        res.status
      );
    }

    const parsedBody = JSON.parse(rawBody) as Sn28ChatResponse;
    const content = parsedBody.choices?.[0]?.message?.content ?? "";
    const parsedAudit = parseBlindAuditJson(content);
    if (!parsedAudit) {
      return unavailableResult(
        model,
        "SN28 returned unparseable audit JSON (fail-open)",
        latencyMs,
        res.status
      );
    }

    const agreement = mapBlindAgreement(parsedAudit.independentVerdict, input.verdict);
    const usedModel = parsedBody.model || model;
    const actualCostUsd = estimateCostUsd(parsedBody.usage);
    const crossAudit: CrossAudit = {
      netUid: 28,
      provider: "SN28_SAYGM",
      status: "LIVE_SUBNET",
      model: usedModel,
      agreement,
      summary: truncateAtWordBoundary(
        `Blind verdict ${parsedAudit.independentVerdict}: ${parsedAudit.summary}`,
        260
      ),
      latencyMs,
      actualCostUsd,
    };

    return {
      crossAudit,
      trace: {
        netUid: 28,
        name: "SayGM Blind Cross-Auditor",
        endpoint: SN28_SAYGM_ENDPOINT,
        status: "LIVE_SUBNET",
        httpStatus: res.status,
        latencyMs,
        actualCostUsd,
        payloadSha256: sha256Hex(rawBody),
        role: `Blind cross-model audit (${usedModel}: ${parsedAudit.independentVerdict} -> ${agreement})`,
      },
    };
  } catch {
    return unavailableResult(
      model,
      "SN28 timeout or network error (fail-open blind cross-audit)",
      Math.max(0, Date.now() - startedAt),
      null
    );
  }
}
