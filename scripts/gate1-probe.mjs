import { createHash } from "node:crypto";
import fs from "node:fs";
import http2 from "node:http2";
import path from "node:path";
import { Redis } from "@upstash/redis";

const TIMEOUT_MS = 15_000;
const MAX_PROBE_EST_USD = 2.0;

function loadEnvLocal() {
  const envPath = path.resolve(process.cwd(), ".env.local");
  const env = { ...process.env };
  if (!fs.existsSync(envPath)) return env;

  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (key && !env[key]) {
      env[key] = val;
    }
  }
  return env;
}

function sha256Hex(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function redactKeys(text, secrets) {
  let out = String(text ?? "");
  for (const secret of secrets) {
    if (secret && secret.length >= 6) {
      out = out.split(secret).join("[REDACTED]");
    }
  }
  return out;
}

async function timedFetch(url, options = {}) {
  const started = Date.now();
  const res = await fetch(url, {
    ...options,
    signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
  });
  const body = await res.text();
  return {
    status: res.status,
    ok: res.ok,
    latencyMs: Date.now() - started,
    body,
  };
}

function http2PostJson(origin, reqPath, headers, bodyObj, timeoutMs = TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const client = http2.connect(origin);
    const payload = Buffer.from(JSON.stringify(bodyObj), "utf8");
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        client.close();
        reject(new Error(`HTTP/2 request timed out after ${timeoutMs}ms`));
      }
    }, timeoutMs);

    client.on("error", (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        client.close();
        reject(err);
      }
    });

    const req = client.request({
      ":method": "POST",
      ":path": reqPath,
      "content-type": "application/json",
      "content-length": String(payload.byteLength),
      ...headers,
    });

    let status = 0;
    let contentType = "";
    let grpcStatus = "";
    let grpcMessage = "";
    const chunks = [];

    req.on("response", (respHeaders) => {
      status = Number(respHeaders[":status"] ?? 0);
      contentType = String(respHeaders["content-type"] ?? "");
      grpcStatus = String(respHeaders["grpc-status"] ?? "");
      grpcMessage = String(respHeaders["grpc-message"] ?? "");
    });

    req.on("trailers", (trailers) => {
      if (trailers["grpc-status"]) grpcStatus = String(trailers["grpc-status"]);
      if (trailers["grpc-message"]) grpcMessage = String(trailers["grpc-message"]);
    });

    req.on("data", (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });

    req.on("end", () => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        client.close();
        const body = Buffer.concat(chunks).toString("utf8");
        resolve({
          status,
          ok: status >= 200 && status < 300 && (!grpcStatus || grpcStatus === "0"),
          contentType,
          grpcStatus: grpcStatus || null,
          grpcMessage: grpcMessage || null,
          latencyMs: Date.now() - started,
          body,
        });
      }
    });

    req.on("error", (err) => {
      clearTimeout(timer);
      if (!settled) {
        settled = true;
        client.close();
        reject(err);
      }
    });

    req.write(payload);
    req.end();
  });
}

async function probeOfficialSources() {
  const started = Date.now();
  const checks = {};

  // 1. Binance CMS API (avoids HTML AWS WAF 202 empty body)
  const cmsUrl =
    "https://www.binance.com/bapi/composite/v1/public/cms/article/detail/query?articleCode=4c79639f9d264dbfaa82f6b291d2e52a";
  try {
    const res = await timedFetch(cmsUrl, {
      headers: {
        "User-Agent": "RefractProofEngine/1.0 (+https://refract.app)",
        Accept: "application/json",
      },
    });
    let hasChrBtc = false;
    let title = null;
    if (res.ok) {
      const parsed = JSON.parse(res.body);
      title = parsed?.data?.title ?? null;
      hasChrBtc = res.body.includes("CHR/BTC");
    }
    checks.binanceCms = {
      status: res.ok ? "OK" : "ERROR",
      httpStatus: res.status,
      latencyMs: res.latencyMs,
      title,
      hasChrBtc,
      payloadSha256: sha256Hex(res.body),
    };
  } catch (err) {
    checks.binanceCms = {
      status: "ERROR",
      latencyMs: Date.now() - started,
      error: err.message,
    };
  }

  // 2. SEC Press Releases (with compliant User-Agent)
  try {
    const res = await timedFetch("https://www.sec.gov/newsroom/press-releases", {
      headers: {
        "User-Agent": "RefractProofEngine/1.0 (contact@tatthang.io)",
        Accept: "text/html",
      },
    });
    checks.secPress = {
      status: res.ok ? "OK" : "ERROR",
      httpStatus: res.status,
      latencyMs: res.latencyMs,
      byteLength: res.body.length,
      payloadSha256: sha256Hex(res.body.slice(0, 4096)),
    };
  } catch (err) {
    checks.secPress = {
      status: "ERROR",
      error: err.message,
    };
  }

  return checks;
}

async function probeChutes(apiKey, goldenCases, secrets) {
  if (!apiKey) {
    return { netUid: 64, name: "Chutes", status: "SKIPPED_NO_KEY" };
  }

  try {
    const modelsRes = await timedFetch("https://llm.chutes.ai/v1/models", {
      headers: { Authorization: `Bearer ${apiKey}` },
    });

    let selectedModel = "Qwen/Qwen3-32B";
    if (modelsRes.ok) {
      const parsed = JSON.parse(modelsRes.body);
      const list = Array.isArray(parsed?.data) ? parsed.data : [];
      const visionOrQwen =
        list.find((m) => /qwen.*vl|vl/i.test(m.id ?? "")) ||
        list.find((m) => /qwen/i.test(m.id ?? "")) ||
        list[0];
      if (visionOrQwen?.id) {
        selectedModel = visionOrQwen.id;
      }
    }

    const golden = goldenCases[0];
    const extractRes = await timedFetch("https://llm.chutes.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: selectedModel,
        temperature: 0,
        max_tokens: 220,
        messages: [
          {
            role: "system",
            content:
              "Extract exchange, asset, pair, scope (SPECIFIC_PAIR|ALL_SPOT), action (PAIR_REMOVAL|DELISTING|LISTING), effectiveDate (YYYY-MM-DD) as compact JSON only.",
          },
          { role: "user", content: golden.claimText },
        ],
      }),
    });

    let usage = null;
    let snippet = "";
    if (extractRes.ok) {
      const parsed = JSON.parse(extractRes.body);
      usage = parsed?.usage ?? null;
      snippet = String(
        parsed?.choices?.[0]?.message?.content ?? ""
      ).slice(0, 220);
    } else {
      snippet = redactKeys(extractRes.body.slice(0, 220), secrets);
    }

    return {
      netUid: 64,
      name: "Chutes",
      status: extractRes.ok ? "LIVE_OK" : "ERROR",
      modelsHttpStatus: modelsRes.status,
      chatHttpStatus: extractRes.status,
      selectedModel,
      latencyMs: extractRes.latencyMs,
      usage,
      hint: !apiKey.startsWith("cpk_")
        ? "CHUTES_API_KEY does not start with cpk_ (may be account fingerprint instead of API key)"
        : undefined,
      snippet,
      payloadSha256: sha256Hex(extractRes.body),
    };
  } catch (err) {
    return {
      netUid: 64,
      name: "Chutes",
      status: "ERROR",
      error: redactKeys(err.message, secrets),
    };
  }
}

async function probeDesearch(apiKey, secrets) {
  if (!apiKey) {
    return { netUid: 22, name: "Desearch", status: "SKIPPED_NO_KEY" };
  }

  const attempts = [
    {
      label: "web_search",
      url:
        "https://api.desearch.ai/web?query=" +
        encodeURIComponent("Binance Notice of Removal of Spot Trading Pairs CHR/BTC"),
      method: "GET",
      headers: {
        Authorization: apiKey,
      },
    },
    {
      label: "ai_search",
      url: "https://api.desearch.ai/desearch/ai/search",
      method: "POST",
      headers: {
        Authorization: apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        prompt: "Binance Notice of Removal of Spot Trading Pairs CHR/BTC 2025-12-12 site:binance.com",
        tools: ["web"],
        model: "NOVA",
        streaming: false,
      }),
    },
  ];

  const results = [];
  for (const attempt of attempts) {
    try {
      const res = await timedFetch(attempt.url, {
        method: attempt.method,
        headers: attempt.headers,
        body: attempt.body,
      });
      const hasBinanceUrl = /binance\.com/i.test(res.body);
      results.push({
        route: attempt.label,
        httpStatus: res.status,
        ok: res.ok,
        latencyMs: res.latencyMs,
        hasBinanceUrl,
        snippet: redactKeys(res.body.slice(0, 220), secrets),
        payloadSha256: sha256Hex(res.body),
      });
      if (res.ok) break;
    } catch (err) {
      results.push({
        route: attempt.label,
        ok: false,
        error: redactKeys(err.message, secrets),
      });
    }
  }

  const okAttempt = results.find((r) => r.ok);
  return {
    netUid: 22,
    name: "Desearch",
    status: okAttempt ? "LIVE_OK" : "ERROR",
    attempts: results,
  };
}

async function probeMacrocosmos(apiKey, secrets) {
  if (!apiKey) {
    return { netUid: 13, name: "Data Universe OnDemand", status: "SKIPPED_NO_KEY" };
  }

  try {
    const res = await http2PostJson(
      "https://constellation.api.cloud.macrocosmos.ai",
      "/sn13.v1.Sn13Service/OnDemandData",
      {
        authorization: `Bearer ${apiKey}`,
        "connect-protocol-version": "1",
      },
      {
        source: "X",
        keywords: ["Binance", "CHR"],
        keyword_mode: "any",
        limit: 5,
      },
      TIMEOUT_MS
    );

    let count = null;
    if (res.ok && res.body) {
      try {
        const parsed = JSON.parse(res.body);
        const data = Array.isArray(parsed?.data) ? parsed.data : [];
        count = data.length;
      } catch {
        count = null;
      }
    }

    return {
      netUid: 13,
      name: "Data Universe OnDemand",
      status: res.ok ? "LIVE_OK" : "ERROR",
      httpStatus: res.status,
      contentType: res.contentType || null,
      grpcStatus: res.grpcStatus,
      grpcMessage: res.grpcMessage ? redactKeys(res.grpcMessage, secrets) : null,
      latencyMs: res.latencyMs,
      sampleSizeN: count,
      snippet: redactKeys(res.body.slice(0, 300), secrets),
      payloadSha256: sha256Hex(res.body),
    };
  } catch (err) {
    return {
      netUid: 13,
      name: "Data Universe OnDemand",
      status: "ERROR",
      error: redactKeys(err.message, secrets),
    };
  }
}

async function probeOptionalSubnet(netUid, name, apiKey, url, payload, secrets) {
  if (!apiKey) {
    return { netUid, name, status: "SKIPPED_NO_KEY" };
  }
  try {
    const res = await timedFetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    return {
      netUid,
      name,
      status: res.ok ? "LIVE_OK" : "ERROR",
      httpStatus: res.status,
      latencyMs: res.latencyMs,
      snippet: redactKeys(res.body.slice(0, 220), secrets),
      payloadSha256: sha256Hex(res.body),
    };
  } catch (err) {
    return {
      netUid,
      name,
      status: "ERROR",
      error: redactKeys(err.message, secrets),
    };
  }
}

async function probeUpstashRedis(url, token, secrets) {
  if (!url || !token) {
    return { name: "Upstash Redis", status: "SKIPPED_NO_KEY" };
  }

  const started = Date.now();
  const testKey = `refract:gate1:lua_probe:${Date.now()}`;
  const luaScript = [
    "local spent = tonumber(redis.call('GET', KEYS[1]) or '0')",
    "local cap = tonumber(ARGV[1])",
    "local reserve = tonumber(ARGV[2])",
    "if spent + reserve > cap then return {0, tostring(spent)} end",
    "local nextVal = redis.call('INCRBYFLOAT', KEYS[1], ARGV[2])",
    "redis.call('EXPIRE', KEYS[1], 60)",
    "return {1, tostring(nextVal)}",
  ].join("\n");

  try {
    const redis = new Redis({ url, token });
    const evalResult = await redis.eval(luaScript, [testKey], ["25", "0.05"]);
    await redis.del(testKey);
    const ok = Array.isArray(evalResult) && Number(evalResult[0]) === 1;

    return {
      name: "Upstash Redis",
      status: ok ? "LIVE_OK" : "ERROR",
      latencyMs: Date.now() - started,
      evalResult,
    };
  } catch (err) {
    return {
      name: "Upstash Redis",
      status: "ERROR",
      latencyMs: Date.now() - started,
      error: redactKeys(err.message, secrets),
    };
  }
}

function parseOnlyFilter(argv) {
  const onlyArg = argv.find((a) => a.startsWith("--only="));
  if (!onlyArg) return null;
  const set = new Set(
    onlyArg
      .slice("--only=".length)
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
  return set.size > 0 ? set : null;
}

async function main() {
  const onlySet = parseOnlyFilter(process.argv.slice(2));
  const shouldRun = (name) => !onlySet || onlySet.has(name);

  const env = loadEnvLocal();
  const secrets = [
    env.CHUTES_API_KEY,
    env.DESEARCH_API_KEY,
    env.MACROCOSMOS_API_KEY,
    env.VERATHOS_API_KEY,
    env.SAYGM_API_KEY,
    env.UPSTASH_REDIS_REST_TOKEN,
    env.JUDGE_ACCESS_TOKEN,
  ].filter(Boolean);

  const goldenPath = path.resolve(process.cwd(), "fixtures/gate1/golden-cases.json");
  const golden = JSON.parse(fs.readFileSync(goldenPath, "utf8"));

  const outDir = path.resolve(process.cwd(), "probe-output");
  const outPath = path.join(outDir, "gate1-report.json");
  const previous = fs.existsSync(outPath)
    ? JSON.parse(fs.readFileSync(outPath, "utf8"))
    : null;

  const findPrevSubnet = (netUid, fallbackName) =>
    previous?.subnets?.find((s) => s.netUid === netUid) ?? {
      netUid,
      name: fallbackName,
      status: "SKIPPED_FILTER",
    };

  console.log(
    `=== Refract Gate 1 Probe (Cap: $${MAX_PROBE_EST_USD.toFixed(2)}${
      onlySet ? `, only=${Array.from(onlySet).join(",")}` : ""
    }) ===`
  );

  const officialSources = shouldRun("official")
    ? await probeOfficialSources()
    : (previous?.officialSources ?? { status: "SKIPPED_FILTER" });

  const chutes = shouldRun("sn64")
    ? await probeChutes(env.CHUTES_API_KEY, golden.cases, secrets)
    : findPrevSubnet(64, "Chutes");

  const desearch = shouldRun("sn22")
    ? await probeDesearch(env.DESEARCH_API_KEY, secrets)
    : findPrevSubnet(22, "Desearch");

  const macrocosmos = shouldRun("sn13")
    ? await probeMacrocosmos(env.MACROCOSMOS_API_KEY, secrets)
    : findPrevSubnet(13, "Data Universe OnDemand");

  const verathos = shouldRun("sn96")
    ? await probeOptionalSubnet(
        96,
        "Verathos Decide",
        env.VERATHOS_API_KEY,
        "https://api.verathos.ai/v1/systemone",
        { model: "kev-4b", messages: [{ role: "user", content: "Return OK" }], max_tokens: 16 },
        secrets
      )
    : findPrevSubnet(96, "Verathos Decide");

  const saygm = shouldRun("sn28")
    ? await probeOptionalSubnet(
        28,
        "SayGM",
        env.SAYGM_API_KEY,
        "https://api.saygm.com/v1/chat/completions",
        {
          model: "gpt-4o-mini",
          messages: [{ role: "user", content: "Return ONLY the word OK." }],
          max_tokens: 8,
        },
        secrets
      )
    : findPrevSubnet(28, "SayGM");

  const upstash = shouldRun("redis")
    ? await probeUpstashRedis(
        env.UPSTASH_REDIS_REST_URL,
        env.UPSTASH_REDIS_REST_TOKEN,
        secrets
      )
    : (previous?.upstash ?? { name: "Upstash Redis", status: "SKIPPED_FILTER" });

  const report = {
    generatedAtUtc: new Date().toISOString(),
    onlyFilter: onlySet ? Array.from(onlySet) : null,
    maxProbeBudgetUsd: MAX_PROBE_EST_USD,
    officialSources,
    subnets: [chutes, desearch, macrocosmos, verathos, saygm],
    upstash,
  };

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(report, null, 2), "utf8");

  console.log("Official Sources:", JSON.stringify(officialSources));
  for (const s of report.subnets) {
    console.log(`SN${s.netUid} (${s.name}): ${s.status}`);
  }
  console.log(`Redis (${upstash.name}): ${upstash.status}`);
  console.log(`Sanitized report written to ${outPath}`);
}

main().catch((err) => {
  console.error("Gate 1 probe failed:", err.message);
  process.exit(1);
});
