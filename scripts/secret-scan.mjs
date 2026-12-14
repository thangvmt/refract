import assert from "node:assert/strict";
import { execSync } from "node:child_process";

const trackedFiles = execSync("git ls-files", { encoding: "utf8" })
  .split(/\r?\n/)
  .filter(Boolean);

const forbiddenFiles = trackedFiles.filter(
  (f) => f === ".env.local" || f === ".env" || f.startsWith("probe-output/")
);
assert.equal(
  forbiddenFiles.length,
  0,
  `Forbidden secret/probe files tracked: ${forbiddenFiles.join(", ")}`
);

const historyLog = execSync("git log -p --all", {
  encoding: "utf8",
  maxBuffer: 25 * 1024 * 1024,
});

const commitCount = execSync("git rev-list --count --all", {
  encoding: "utf8",
}).trim();

const PATTERNS = [
  { name: "CHUTES_KEY", regex: /cpk_[A-Za-z0-9_-]{12,}/g },
  { name: "DESEARCH_KEY", regex: /dt_[A-Za-z0-9_-]{12,}/g },
  { name: "GITHUB_TOKEN", regex: /gh[op]_[A-Za-z0-9]{20,}/g },
  { name: "OPENAI_STYLE_KEY", regex: /\bsk-[A-Za-z0-9]{20,}/g },
  { name: "PRIVATE_KEY", regex: /BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY/g },
  { name: "UPSTASH_TOKEN", regex: /UPSTASH_REDIS_REST_TOKEN=[A-Za-z0-9=_-]{20,}/g },
  { name: "JUDGE_TOKEN", regex: /JUDGE_ACCESS_TOKEN=[a-f0-9]{20,}/g },
  { name: "MACROCOSMOS_KEY", regex: /MACROCOSMOS_API_KEY=[A-Za-z0-9_-]{12,}/g },
];

const findings = [];
for (const pat of PATTERNS) {
  const matches = historyLog.match(pat.regex);
  if (matches && matches.length > 0) {
    findings.push({ pattern: pat.name, count: matches.length });
  }
}

assert.equal(
  findings.length,
  0,
  `Potential secrets detected in git history: ${JSON.stringify(findings)}`
);

console.log(
  JSON.stringify(
    {
      status: "PASS",
      trackedFiles: trackedFiles.length,
      scannedCommits: Number(commitCount),
      findings: 0,
    },
    null,
    2
  )
);
