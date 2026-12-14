import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const rootDir = process.cwd();
const claimsPath = path.join(rootDir, "claims.json");
const manifest = JSON.parse(fs.readFileSync(claimsPath, "utf8"));

const preregFile = path.join(rootDir, manifest.preregistration.document);
assert.ok(fs.existsSync(preregFile), `Missing preregistration doc: ${manifest.preregistration.document}`);
const preregSha = createHash("sha256").update(fs.readFileSync(preregFile)).digest("hex");
assert.equal(
  preregSha,
  manifest.preregistration.expectedSha256,
  `Preregistration SHA-256 mismatch: expected ${manifest.preregistration.expectedSha256}, got ${preregSha}`
);

for (const item of manifest.claims) {
  const srcPath = path.join(rootDir, item.file);
  assert.ok(fs.existsSync(srcPath), `${item.id}: missing source file ${item.file}`);

  const totalLines = fs.readFileSync(srcPath, "utf8").split(/\r?\n/).length;
  const [start, end] = item.lineRange;
  assert.ok(
    Number.isInteger(start) && Number.isInteger(end) && start >= 1 && start <= end && end <= totalLines,
    `${item.id}: invalid lineRange [${start}, ${end}] for ${item.file} (total ${totalLines} lines)`
  );

  const verifierPath = path.join(rootDir, item.verifier);
  assert.ok(fs.existsSync(verifierPath), `${item.id}: missing verifier ${item.verifier}`);
}

console.log(
  JSON.stringify(
    {
      status: "PASS",
      preregistrationSha256: preregSha,
      verifiedClaims: manifest.claims.length,
    },
    null,
    2
  )
);
