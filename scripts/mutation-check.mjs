import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const targetPath = path.resolve(process.cwd(), "src/lib/rule-engine.ts");
const originalSource = fs.readFileSync(targetPath, "utf8");

const MUTANTS = [
  {
    id: "M1_BYPASS_ALLOWLIST",
    description: "Bypass allowlist URL validation on non-null sources",
    target: "if (!source || !isAllowlistedUrl(source.officialUrl)) {",
    replacement: "if (!source) {",
  },
  {
    id: "M2_SKIP_SCOPE_CONTRADICTION",
    description: "Disable ALL_SPOT vs SPECIFIC_PAIR contradiction refutation",
    target: "if (scopeCheck.contradictory) {",
    replacement: "if (false && scopeCheck.contradictory) {",
  },
  {
    id: "M3_SKIP_ACTION_CONTRADICTION",
    description: "Disable action mismatch refutation",
    target: "if (actionCheck.contradictory) {",
    replacement: "if (false && actionCheck.contradictory) {",
  },
  {
    id: "M4_SKIP_DATE_CONTRADICTION",
    description: "Disable effective date mismatch refutation",
    target: "if (dateContradiction) {",
    replacement: "if (false && dateContradiction) {",
  },
  {
    id: "M5_NULL_SOURCE_VERIFIED",
    description: "Return VERIFIED instead of UNVERIFIED when source is null",
    target:
      "function buildMissingSourceOutcome(): EvaluationOutcome {\n  return {\n    verdict: \"UNVERIFIED\",",
    replacement:
      "function buildMissingSourceOutcome(): EvaluationOutcome {\n  return {\n    verdict: \"VERIFIED\",",
  },
  {
    id: "M6_ALLOW_MISSING_PAIR_ON_SPECIFIC_PAIR",
    description: "Allow SPECIFIC_PAIR claims when pair is null/empty",
    target: "  if (isMissingRequiredPair) {",
    replacement: "  if (false && isMissingRequiredPair) {",
  },
  {
    id: "M7_ALLOW_PARTIAL_MULTI_PAIR_MATCH",
    description: "Skip checking that every claimed pair exists in official pairs",
    target: "    if (missingFromOfficial.length > 0) {",
    replacement: "    if (false && missingFromOfficial.length > 0) {",
  },
  {
    id: "M8_ALLOW_ASSET_PAIR_BASE_MISMATCH",
    description: "Disable check that claimed asset equals base asset of claimed pairs",
    target:
      "  const isAssetPairBaseMismatch =\n    !isQuoteCurrencyMisclaimed &&\n    claimedAsset !== \"UNKNOWN\" &&\n    claimedPairs.length > 0 &&\n    claimedPairs.every((p) => p.split(\"/\")[0] !== claimedAsset);",
    replacement: "  const isAssetPairBaseMismatch = false;",
  },
  {
    id: "M9_FALLBACK_PUBLISHED_UTC_AS_EFFECTIVE_DATE",
    description: "Fall back to publishedUtc when source lacks effectiveDate",
    target: "  const effectiveDate = extractDateFromText(source.title, source.bodyText);",
    replacement:
      "  const effectiveDate = extractDateFromText(source.title, source.bodyText) ?? normalizeDate(source.publishedUtc);",
  },
  {
    id: "M10_SKIP_STRIP_PUBLISH_SIGNATURE_DATES",
    description: "Skip stripping inline publish/signature dates before extracting effectiveDate",
    target: "  const cleanedBody = stripNonEffectiveDatePhrases(bodyText);",
    replacement: "  const cleanedBody = bodyText;",
  },
  {
    id: "M11_ALLOW_UNKNOWN_SCOPE_VERIFIED",
    description: "Allow UNKNOWN claimed scope to pass when pair matches",
    target: '  if (claimedScope === "UNKNOWN" || officialScope === "UNKNOWN") {',
    replacement: '  if (false && (claimedScope === "UNKNOWN" || officialScope === "UNKNOWN")) {',
  },
];

// Normalize CRLF vs LF before matching targets
const normalizedOriginal = originalSource.replace(/\r\n/g, "\n");
let killed = 0;

try {
  for (const mutant of MUTANTS) {
    if (!normalizedOriginal.includes(mutant.target)) {
      throw new Error(`Mutant target not found in rule-engine.ts: ${mutant.id}`);
    }
    const mutated = normalizedOriginal.replace(mutant.target, mutant.replacement);
    fs.writeFileSync(targetPath, mutated, "utf8");

    let failedAsExpected = false;
    const vitestBin = path.resolve(process.cwd(), "node_modules/vitest/vitest.mjs");
    try {
      execFileSync(
        process.execPath,
        [vitestBin, "run", "tests/rule-engine.test.ts"],
        { stdio: "pipe", cwd: process.cwd() }
      );
    } catch {
      failedAsExpected = true;
    }

    if (failedAsExpected) {
      killed += 1;
      console.log(`[KILLED] ${mutant.id} — ${mutant.description}`);
    } else {
      console.error(`[SURVIVED] ${mutant.id} — ${mutant.description}`);
    }
  }
} finally {
  fs.writeFileSync(targetPath, originalSource, "utf8");
}

console.log(`Mutation summary: ${killed}/${MUTANTS.length} killed.`);
if (killed !== MUTANTS.length) {
  process.exit(1);
}
