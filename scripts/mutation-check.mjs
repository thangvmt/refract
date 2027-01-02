import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const ruleEnginePath = path.resolve(process.cwd(), "src/lib/rule-engine.ts");
const pipelinePath = path.resolve(process.cwd(), "src/lib/pipeline.ts");
const proofStorePath = path.resolve(process.cwd(), "src/lib/proof-store.ts");

const MUTANTS = [
  {
    id: "M1_BYPASS_ALLOWLIST",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Bypass allowlist URL validation on non-null sources",
    target: "if (!source || !isAllowlistedUrl(source.officialUrl)) {",
    replacement: "if (!source) {",
  },
  {
    id: "M2_SKIP_SCOPE_CONTRADICTION",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable ALL_SPOT vs SPECIFIC_PAIR contradiction refutation",
    target: "if (scopeCheck.contradictory) {",
    replacement: "if (false && scopeCheck.contradictory) {",
  },
  {
    id: "M3_SKIP_ACTION_CONTRADICTION",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable action mismatch refutation",
    target: "if (actionCheck.contradictory) {",
    replacement: "if (false && actionCheck.contradictory) {",
  },
  {
    id: "M4_SKIP_DATE_CONTRADICTION",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable effective date mismatch refutation",
    target: "if (dateContradiction) {",
    replacement: "if (false && dateContradiction) {",
  },
  {
    id: "M5_NULL_SOURCE_VERIFIED",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Return VERIFIED instead of UNVERIFIED when source is null",
    target:
      "function buildMissingSourceOutcome(): EvaluationOutcome {\n  return {\n    verdict: \"UNVERIFIED\",",
    replacement:
      "function buildMissingSourceOutcome(): EvaluationOutcome {\n  return {\n    verdict: \"VERIFIED\",",
  },
  {
    id: "M6_ALLOW_MISSING_PAIR_ON_SPECIFIC_PAIR",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Allow SPECIFIC_PAIR claims when pair is null/empty",
    target: "  if (isMissingRequiredPair) {",
    replacement: "  if (false && isMissingRequiredPair) {",
  },
  {
    id: "M7_ALLOW_PARTIAL_MULTI_PAIR_MATCH",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Skip checking that every claimed pair exists in official pairs",
    target: "    if (missingFromOfficial.length > 0) {",
    replacement: "    if (false && missingFromOfficial.length > 0) {",
  },
  {
    id: "M8_ALLOW_ASSET_PAIR_BASE_MISMATCH",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable check that claimed asset equals base asset of claimed pairs",
    target:
      "  const isAssetPairBaseMismatch =\n    !isQuoteCurrencyMisclaimed &&\n    claimedAsset !== \"UNKNOWN\" &&\n    claimedPairs.length > 0 &&\n    claimedPairs.every((p) => p.split(\"/\")[0] !== claimedAsset);",
    replacement: "  const isAssetPairBaseMismatch = false;",
  },
  {
    id: "M9_FALLBACK_PUBLISHED_UTC_AS_EFFECTIVE_DATE",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Fall back to publishedUtc when source lacks effectiveDate",
    target: "  const effectiveDate = extractDateFromText(source.title, source.bodyText);",
    replacement:
      "  const effectiveDate = extractDateFromText(source.title, source.bodyText) ?? normalizeDate(source.publishedUtc);",
  },
  {
    id: "M10_SKIP_STRIP_PUBLISH_SIGNATURE_DATES",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Skip stripping inline publish/signature dates before extracting effectiveDate",
    target: "  const cleanedBody = stripNonEffectiveDatePhrases(bodyText);",
    replacement: "  const cleanedBody = bodyText;",
  },
  {
    id: "M11_ALLOW_UNKNOWN_SCOPE_VERIFIED",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Allow UNKNOWN claimed scope to pass when pair matches",
    target: '  if (claimedScope === "UNKNOWN" || officialScope === "UNKNOWN") {',
    replacement: '  if (false && (claimedScope === "UNKNOWN" || officialScope === "UNKNOWN")) {',
  },
  {
    id: "M12_ACCEPT_UNSIGNED_PROOF",
    file: proofStorePath,
    testFile: "tests/proof-store.test.ts",
    description: "Accept unsigned or forged proofs in /api/proof store",
    target: "  if (!verifyProofSignature(payload, proofSignature)) {",
    replacement: "  if (false && !verifyProofSignature(payload, proofSignature)) {",
  },
  {
    id: "M13_BREAK_ASSET_MATCHER_IN_PIPELINE",
    file: pipelinePath,
    testFile: "tests/pipeline-and-budget.test.ts",
    description: "Revert pipeline candidate asset matcher to case-sensitive word-boundary regex",
    target:
      "          ? textMatchesAnyClaimAsset(\n              `${rec.title} ${rec.bodyText}`,\n              effectiveAssetTokens,\n              claimedPairList\n            )",
    replacement:
      '          ? new RegExp(`\\\\b(?:${effectiveAssetTokens.join("|")})\\\\b`).test(`${rec.title} ${rec.bodyText}`)',
  },
  {
    id: "M14_RELAX_ONE_CHAR_OCR_TO_VERIFIED",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Relax 1-char OCR ticker mismatch guard from UNVERIFIED to VERIFIED",
    target:
      '      return {\n        verdict: "UNVERIFIED",\n        verdictReason: `Fail-closed (OCR ambiguity, re-check ticker):',
    replacement:
      '      return {\n        verdict: "VERIFIED",\n        verdictReason: `Fail-closed (OCR ambiguity, re-check ticker):',
  },
  {
    id: "M15_ALLOW_CROSS_PRODUCT_REFUTED",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable Gate A preventing REFUTED when spot claim matches perp notice",
    target: "  if (hasCrossProductMismatch) {",
    replacement: "  if (false && hasCrossProductMismatch) {",
  },
  {
    id: "M16_ALLOW_WRONG_DOC_QUOTE_BAIT_REFUTED",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable Gate B requiring quote-bait base asset to exist in retrieved notice",
    target: "    if (!baseCoveredInNotice) {",
    replacement: "    if (false && !baseCoveredInNotice) {",
  },
  {
    id: "M17_SKIP_MULTI_DATE_PAIR_BINDING",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable P0-1 per-pair effectiveDate binding on multi-date announcements",
    target: "  const isMultiDateNotice = multiDateMap.distinctDates.length >= 2;",
    replacement: "  const isMultiDateNotice = false && multiDateMap.distinctDates.length >= 2;",
  },
  {
    id: "M18_ALLOW_ASYMMETRIC_PERP_SPOT_VERIFIED",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable P0-2 asymmetric Perpetual/Futures vs unspecified/spot guard",
    target: "  if (hasAsymmetricPerpMismatch) {",
    replacement: "  if (false && hasAsymmetricPerpMismatch) {",
  },
  {
    id: "M19_ALLOW_MARGIN_AS_SPOT_VERIFIED",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable P0-A Margin vs Spot/Full-Asset mismatch guard",
    target: "  if (hasMarginMismatch) {",
    replacement: "  if (false && hasMarginMismatch) {",
  },
  {
    id: "M20_SKIP_DATE_FIRST_MULTI_DATE",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable P0-B Date-Before-Pair branch in multi-date extractor",
    target: "    if (dateBeforeColonCount >= 1) {",
    replacement: "    if (false && dateBeforeColonCount >= 1) {",
  },
  {
    id: "M21_ALLOW_COMPOUND_CLAUSE_VERIFIED",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable P0-C compound withdrawal-closure and dual-market guard",
    target: "  if (hasCompoundClauseHazard) {",
    replacement: "  if (false && hasCompoundClauseHazard) {",
  },
  {
    id: "M22_ALLOW_UNKNOWN_ACTION_REFUTED",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.7.1 out-of-scope UNKNOWN-action guard preventing false REFUTED",
    target: '  if (normalizedClaim.action === "UNKNOWN" || officialClaim.action === "UNKNOWN") {',
    replacement: '  if (false && (normalizedClaim.action === "UNKNOWN" || officialClaim.action === "UNKNOWN")) {',
  },
  {
    id: "M23_MATCH_FINANCIAL_APR_AS_TOKEN",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.7.1 stripping of financial APR/APY phrases in textMatchesAssetToken",
    target: '    token === "APR" || token === "APY"',
    replacement: '    false && (token === "APR" || token === "APY")',
  },
  {
    id: "M24_ALLOW_WITHDRAWAL_BYPASS_VERIFIED",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.8/v3.10 withdrawal/deposit compound clause check",
    target:
      "  const assertsWithdrawalClosure =\n    isTradingClaim &&\n    withdrawalSentences.some((s) => !isUnconditionalBenignWithdrawalSentence(s));",
    replacement:
      "  const assertsWithdrawalClosure = false;",
  },
  {
    id: "M25_ALLOW_SCAM_EXTRA_CLAUSE_VERIFIED",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.8/v3.11 intra-sentence unverified extra-clause guard (burn, airdrop, wallet-connect, fraud, admin, 0x)",
    target: "      let flaggedRisk = hasIntraSentenceUnverifiedClause(\n        s,\n        officialScope,\n        claim.scope\n      );",
    replacement: "      let flaggedRisk = false;",
  },
  {
    id: "M26_BYBIT_PAIR_REMOVAL_AS_FULL_ASSET",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.8 Bybit pair-only delisting guard preventing FULL_ASSET inflation",
    target: "    hasPairOnlyDisclaimer ||\n    hasExplicitPairOnlyTitle",
    replacement: "    false",
  },
  {
    id: "M27_ALLOW_BINANCE_ALL_SPOT_SUBSET_REFUTED",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.9 SPECIFIC_PAIR subset match against Binance ALL_SPOT delistings",
    target:
      '    claimedScope === "SPECIFIC_PAIR" &&\n    officialScope === "ALL_SPOT" &&',
    replacement:
      '    false && claimedScope === "SPECIFIC_PAIR" &&\n    officialScope === "ALL_SPOT" &&',
  },
  {
    id: "M28_ALLOW_EARN_STAKING_AS_SPOT_VERIFIED",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.9 Earn/Staking/Dual-Investment product isolation guard",
    target: "  if (hasEarnStakingMismatch) {",
    replacement: "  if (false && hasEarnStakingMismatch) {",
  },
  {
    id: "M29_ALLOW_UNTRUSTED_DOMAIN_PHISHING_VERIFIED",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.9/v3.10 untrusted external domain phishing guard in quote",
    target: "  if (hasUntrustedExternalDomain(sentence)) return true;",
    replacement: "  if (false && hasUntrustedExternalDomain(sentence)) return true;",
  },
  {
    id: "M30_ALLOW_CROSS_EVENT_OPPOSITE_REFUTED",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.9 cross-event opposite-action guard preventing false REFUTED",
    target:
      "  if (isOppositeActionDirection && (dateContradiction || missingFromOfficial.length > 0)) {",
    replacement:
      "  if (false && isOppositeActionDirection && (dateContradiction || missingFromOfficial.length > 0)) {",
  },
  {
    id: "M31_DISABLE_OKX_PERP_ALL_FUTURES_MATCH",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.10 ALL_FUTURES match for multi-perp OKX notices",
    target:
      '    claimedScope === "ALL_FUTURES" &&\n    officialScope === "SPECIFIC_PAIR" &&\n    officialMarketClass === "PERP_FUTURES" &&',
    replacement:
      '    false && claimedScope === "ALL_FUTURES" &&\n    officialScope === "SPECIFIC_PAIR" &&\n    officialMarketClass === "PERP_FUTURES" &&',
  },
  {
    id: "M32_DISABLE_SOURCE_GROUNDED_NONBLOCKING_EXTRA_TEXT",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.11 non-blocking unverifiedExtraText branch (would break '100x leverage' surfacing test)",
    target:
      "        if (sourceContext) {\n          // Source-grounded mode (v3.11): non-risk extra prose does not break VERIFIED; surface explicitly as unverifiedExtraText\n          nonBlockingExtraText.push(s);\n        } else {",
    replacement:
      "        if (false && sourceContext) {\n          nonBlockingExtraText.push(s);\n        } else {",
  },
  {
    id: "M33_ALLOW_FABRICATED_XYZ_QUOTE_ON_ALL_SPOT",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.10 KNOWN_SPOT_QUOTE_CURRENCIES guard blocking fabricated /XYZ pairs",
    target:
      '      !claimedPairs.every((p) => KNOWN_SPOT_QUOTE_CURRENCIES.has(p.split("/")[1] ?? ""))',
    replacement:
      "      false",
  },
  {
    id: "M34_DISABLE_SOURCE_GROUNDED_VERBATIM_MATCH",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.11 source-grounded verbatim sentence matcher (would break flagship PNUT & 18/18 exchange excerpts)",
    target:
      "  if (norm.length >= 6 && normalizedSource.includes(norm)) {",
    replacement:
      "  if (false && norm.length >= 6 && normalizedSource.includes(norm)) {",
  },
  {
    id: "M35_DISABLE_OKX_PERPETUAL_FUTURES_DELIST_SCOPE",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.11 perpetual futures scope detection for OKX PNUTUSDT/RVNUSDT delistings",
    target:
      "    (/perpetual contract|perpetual futures|all futures|all perpetual|x-perp/i.test(title) ||\n      (/perpetual contract|perpetual futures|x-perp/i.test(combined) &&",
    replacement:
      "    (/perpetual contract|all futures|all perpetual|x-perp/i.test(title) ||\n      (/perpetual contract|x-perp/i.test(combined) &&",
  },
  {
    id: "M36_DISABLE_WORD_DURATION_WITHDRAWAL_BLOCK",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.11 anchored unconditional withdrawal sentence check (would leak 'one additional business day' / 'forty-eight hours')",
    target:
      "  return /^(?:(?:deposits?\\s+and\\s+)?withdrawals?\\s+(?:will\\s+)?remain\\s+open(?:\\s+(?:as\\s+normal|normally))?|(?:this\\s+|the\\s+)?(?:delisting|removal|notice)?\\s*(?:does|will)\\s+not\\s+affect\\s+(?:deposits?|withdrawals?|deposits?\\s+and\\s+withdrawals?)(?:\\s+or\\s+(?:deposits?|withdrawals?))?|(?:deposits?\\s+and\\s+)?withdrawals?\\s+(?:are|will\\s+be)\\s+(?:unaffected|not\\s+affected))$/i.test(",
    replacement:
      "  return /remain\\s+open|does\\s+not\\s+affect/i.test(",
  },
  {
    id: "M37_DISABLE_POSTPONE_SCHEDULE_GUARD",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.12 POSTPONED_NO_DATE guard preventing postponed OKX ONEUSDT notices from verifying original dates",
    target: '  if (scheduleStatus.status === "POSTPONED_NO_DATE") {',
    replacement: '  if (false && scheduleStatus.status === "POSTPONED_NO_DATE") {',
  },
  {
    id: "M38_DISABLE_VIETNAMESE_DIACRITIC_STRIP",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.12 Vietnamese diacritic normalization used for legitimate VN notices and accented VN scam parity",
    target:
      'function stripVietnameseDiacritics(text: string): string {\n  return text\n    .replace(/[\\u2018\\u2019\\u02BC\\u2032]/g, "\'")\n    .normalize("NFD")\n    .replace(/[\\u0300-\\u036f]/g, "")\n    .replace(/đ/g, "d")\n    .replace(/Đ/g, "D");\n}',
    replacement:
      "function stripVietnameseDiacritics(text: string): string {\n  return text;\n}",
  },
  {
    id: "M39_DISABLE_TRAILING_CLAUSE_EXTRA_CAPTURE",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.12 trailing ungrounded comma-clause capture into unverifiedExtraText",
    target:
      "          if (\n            sourceContext &&\n            !isBenignOperationalSentence(clause) &&\n            !isCoreClaimSentence(clause, claim)\n          ) {\n            trailingNonBlocking.push(rawClause.trim());\n          }",
    replacement:
      "          if (false) {\n            trailingNonBlocking.push(rawClause.trim());\n          }",
  },
  {
    id: "M40_DISABLE_CROSS_ARTICLE_SUPERSEDING",
    file: pipelinePath,
    testFile: "tests/pipeline-and-budget.test.ts",
    description: "Disable v3.13/v3.14 P0-1 cross-article superseding notice guard (GLMR/PORTO/PREDICT)",
    target:
      "    if (\n      sourceRecord !== null &&\n      (evaluation.verdict === \"VERIFIED\" || hasDateOrPairRefutation)\n    ) {",
    replacement:
      "    if (false && sourceRecord !== null) {",
  },
  {
    id: "M41_DISABLE_QUOTE_NEGATION_DEBUNK_GUARD",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.13 P0-2 negated/debunked/postponed/speculative quote guard",
    target:
      "  if (quoteContradictionReason) {",
    replacement:
      "  if (false && quoteContradictionReason) {",
  },
  {
    id: "M42_ALLOW_OKX_SINGLE_PAIR_AS_FULL_ASSET",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.13 P1 SPECIFIC_PAIR override for OKX single-pair spot delistings (AEON/USD)",
    target:
      '  if (\n    pairs.length > 0 &&\n    action === "DELISTING" &&\n    /\\b(?:spot\\s+)?trading\\s+pair\\b/i.test(title) &&',
    replacement:
      '  if (\n    false &&\n    pairs.length > 0 &&\n    action === "DELISTING" &&\n    /\\b(?:spot\\s+)?trading\\s+pair\\b/i.test(title) &&',
  },
  {
    id: "M43_DISABLE_TWOWAY_SUPERSEDING_ON_REFUTED",
    file: pipelinePath,
    testFile: "tests/pipeline-and-budget.test.ts",
    description: "Disable v3.14 two-way superseding check when old URL initially returns date/pair REFUTED (May 504/508/703)",
    target: '      (evaluation.verdict === "VERIFIED" || hasDateOrPairRefutation)',
    replacement: '      (evaluation.verdict === "VERIFIED" || false)',
  },
  {
    id: "M44_DISABLE_SCHEDULE_AMBIGUOUS_SAFETY_NET",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.15 two-date schedule-change structural safety net (SCHEDULE_AMBIGUOUS)",
    target: '  if (scheduleStatus.status === "SCHEDULE_AMBIGUOUS") {',
    replacement: '  if (false && scheduleStatus.status === "SCHEDULE_AMBIGUOUS") {',
  },
  {
    id: "M45_DISABLE_PERP_SETTLEMENT_ISOLATION",
    file: ruleEnginePath,
    testFile: "tests/rule-engine.test.ts",
    description: "Disable v3.15 USDT vs USDC perpetual contract settlement isolation (May 909)",
    target: '  if (claimMarketClass === "PERP_FUTURES" && officialMarketClass === "PERP_FUTURES") {',
    replacement: '  if (false && claimMarketClass === "PERP_FUTURES" && officialMarketClass === "PERP_FUTURES") {',
  },
  {
    id: "M46_DISABLE_HINT_FEED_UNAVAILABLE_FAIL_CLOSED",
    file: pipelinePath,
    testFile: "tests/pipeline-and-budget.test.ts",
    description: "Disable v3.15 P1-C fail-closed UNVERIFIED when direct feed is UNAVAILABLE on officialUrlHint",
    target: '          if (!supersedingFeedChecked && sn22HitTitles.size === 0) {\n            evaluation = {\n              ...evaluation,\n              verdict: "UNVERIFIED",',
    replacement: '          if (false && !supersedingFeedChecked && sn22HitTitles.size === 0) {\n            evaluation = {\n              ...evaluation,\n              verdict: "UNVERIFIED",',
  },
  {
    id: "M47_DISABLE_SN28_FAIL_CLOSED_VETO",
    file: pipelinePath,
    testFile: "tests/pipeline-and-budget.test.ts",
    description: "Disable v3.15 asymmetric SN28 blind cross-model veto (CONFLICT/CAVEAT -> UNVERIFIED)",
    target: '    (crossAudit.agreement === "CONFLICT" || crossAudit.agreement === "CAVEAT")',
    replacement: '    false && (crossAudit.agreement === "CONFLICT" || crossAudit.agreement === "CAVEAT")',
  },
  {
    id: "M48_DISABLE_WRONG_SOURCE_DUAL_SUBNET_REFUTE_GUARD",
    file: pipelinePath,
    testFile: "tests/pipeline-and-budget.test.ts",
    description: "Allow Dual-Subnet REFUTED consensus to override Fail-closed wrong source document (May TKT-01240 P1-A)",
    target: '    evaluation.sourceProof &&\n    !isWrongSourceDocument &&\n    sn64V === "REFUTED" &&',
    replacement: '    evaluation.sourceProof &&\n    sn64V === "REFUTED" &&',
  },
];

const originals = new Map();
for (const filePath of new Set(MUTANTS.map((m) => m.file))) {
  originals.set(filePath, fs.readFileSync(filePath, "utf8"));
}

let killed = 0;
try {
  for (const mutant of MUTANTS) {
    const orig = originals.get(mutant.file);
    const normalizedOriginal = orig.replace(/\r\n/g, "\n");
    if (!normalizedOriginal.includes(mutant.target)) {
      throw new Error(`Mutant target not found in ${path.basename(mutant.file)}: ${mutant.id}`);
    }
    const mutated = normalizedOriginal.replace(mutant.target, mutant.replacement);
    fs.writeFileSync(mutant.file, mutated, "utf8");

    let failedAsExpected = false;
    const vitestBin = path.resolve(process.cwd(), "node_modules/vitest/vitest.mjs");
    try {
      execFileSync(
        process.execPath,
        [vitestBin, "run", mutant.testFile],
        { stdio: "pipe", cwd: process.cwd() }
      );
    } catch {
      failedAsExpected = true;
    }

    fs.writeFileSync(mutant.file, orig, "utf8");

    if (failedAsExpected) {
      killed += 1;
      console.log(`[KILLED] ${mutant.id} - ${mutant.description}`);
    } else {
      console.error(`[SURVIVED] ${mutant.id} - ${mutant.description}`);
    }
  }
} finally {
  for (const [filePath, orig] of originals.entries()) {
    fs.writeFileSync(filePath, orig, "utf8");
  }
}

console.log(`Mutation summary: ${killed}/${MUTANTS.length} killed.`);
if (killed !== MUTANTS.length) {
  process.exit(1);
}
