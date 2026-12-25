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
  // Conservative estimate for deepseek-v4.1-flash routed via SN28 cheapest miner
  const est = (prompt * 0.14 + completion * 0.28) / 1_000_000;
  return Number(est.toFixed(6));
}

function sanitizeAuditSummary(raw: string): string {
  return raw
    .replace(/\u2014/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

function parseAuditJson(rawContent: string): {
  agreement: CrossAudit["agreement"];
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
      agreement?: unknown;
      summary?: unknown;
    };
    const ag = String(parsed.agreement ?? "").toUpperCase();
    const agreement: CrossAudit["agreement"] =
      ag === "AGREE" || ag === "CAVEAT" || ag === "CONFLICT" ? ag : "UNAVAILABLE";
    const summary =
      typeof parsed.summary === "string" ? sanitizeAuditSummary(parsed.summary) : "";
    if (agreement === "UNAVAILABLE" || !summary) return null;
    return { agreement, summary };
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
      name: "SayGM TEE Cross-Auditor",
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
 * Runs an independent cross-subnet adversarial audit via Bittensor SN28 SayGM
 * (Intel TDX confidential gateway) using a separate model family.
 * Strictly advisory: never alters Refract's deterministic verdict.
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
  const excerpt = input.officialTextExcerpt.replace(/\s+/g, " ").trim().slice(0, 1400);

  const systemPrompt =
    "You are an independent adversarial fact-check auditor running inside an Intel TDX enclave. " +
    "Compare the deterministic verdict against the verbatim official announcement excerpt. " +
    "Respond strictly in JSON with keys {\"agreement\":\"AGREE|CAVEAT|CONFLICT\",\"summary\":\"<=180 chars plain English, no em-dash\"}. " +
    "Use AGREE if the clause clearly supports the verdict, CAVEAT if a conditional detail or scope nuance matters, CONFLICT if you spot a clear contradiction.";

  const userPrompt = JSON.stringify({
    claim: {
      exchange: input.claim.exchange,
      asset: input.claim.asset,
      pair: input.claim.pair,
      scope: input.claim.scope,
      action: input.claim.action,
      effectiveDate: input.claim.effectiveDate,
    },
    deterministicVerdict: input.verdict,
    verdictReason: input.verdictReason.slice(0, 320),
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
        `SN28 HTTP ${res.status} (fail-open advisory audit)`,
        latencyMs,
        res.status
      );
    }

    const parsedBody = JSON.parse(rawBody) as Sn28ChatResponse;
    const content = parsedBody.choices?.[0]?.message?.content ?? "";
    const parsedAudit = parseAuditJson(content);
    if (!parsedAudit) {
      return unavailableResult(
        model,
        "SN28 returned unparseable audit JSON (fail-open)",
        latencyMs,
        res.status
      );
    }

    const usedModel = parsedBody.model || model;
    const actualCostUsd = estimateCostUsd(parsedBody.usage);
    const crossAudit: CrossAudit = {
      netUid: 28,
      provider: "SN28_SAYGM",
      status: "LIVE_SUBNET",
      model: usedModel,
      agreement: parsedAudit.agreement,
      summary: parsedAudit.summary,
      latencyMs,
      actualCostUsd,
    };

    return {
      crossAudit,
      trace: {
        netUid: 28,
        name: "SayGM TEE Cross-Auditor",
        endpoint: SN28_SAYGM_ENDPOINT,
        status: "LIVE_SUBNET",
        httpStatus: res.status,
        latencyMs,
        actualCostUsd,
        payloadSha256: sha256Hex(rawBody),
        role: `Intel TDX cross-model audit (${usedModel} -> ${parsedAudit.agreement})`,
      },
    };
  } catch {
    return unavailableResult(
      model,
      "SN28 timeout or network error (fail-open advisory audit)",
      Math.max(0, Date.now() - startedAt),
      null
    );
  }
}
