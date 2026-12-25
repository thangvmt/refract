import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const CHROMIUM_CANDIDATE_PATHS = [
  process.env.PLAYWRIGHT_CHROMIUM?.trim(),
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

function findBrowserExecutable() {
  for (const p of CHROMIUM_CANDIDATE_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

async function waitForServer(baseUrl) {
  for (let i = 0; i < 40; i++) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Server at ${baseUrl} did not respond to /api/health`);
}

function killServerTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/pid", String(pid), "/t", "/f"], {
        stdio: "ignore",
        windowsHide: true,
      });
    } else {
      try {
        process.kill(-pid, "SIGTERM");
      } catch {
        process.kill(pid, "SIGTERM");
      }
    }
  } catch {}
}

async function main() {
  const externalBase = process.env.E2E_BASE_URL?.trim()?.replace(/\/$/, "");
  const baseUrl = externalBase || "http://127.0.0.1:3098";
  let serverProc = null;

  if (!externalBase) {
    serverProc = spawn("npx next start -H 127.0.0.1 -p 3098", {
      cwd: process.cwd(),
      shell: true,
      detached: process.platform !== "win32",
      env: {
        ...process.env,
        PROOF_SIGNING_SECRET:
          process.env.PROOF_SIGNING_SECRET || "e2e-local-proof-signing-secret-32b",
      },
      stdio: "ignore",
      windowsHide: true,
    });
    await waitForServer(baseUrl);
  }

  const executablePath = findBrowserExecutable();
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
  });

  const shotsDir = path.join(process.cwd(), "probe-output", "v3-shots");
  fs.mkdirSync(shotsDir, { recursive: true });

  try {
    // 1. DESKTOP 1440x900
    const desktopCtx = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await desktopCtx.newPage();
    const desktopErrors = [];
    page.on("console", (msg) => {
      if (
        msg.type() === "error" &&
        !msg.text().includes("font-size:0;color:transparent")
      ) {
        desktopErrors.push(`console.error: ${msg.text()}`);
      }
    });
    page.on("pageerror", (err) => {
      desktopErrors.push(`pageerror: ${err.message}`);
    });

    await page.goto(`${baseUrl}/?source=snapshot`, { waitUntil: "domcontentloaded" });
    await page.getByText("REFUTED BY PRIMARY SOURCE").waitFor({ timeout: 25_000 });
    const initialBody = await page.locator("body").innerText();
    assert.ok(initialBody.includes("REFUTED"), "Initial paint missing REFUTED");
    assert.ok(initialBody.includes("All Spot pairs"), "Initial paint missing humanized All Spot pairs diff");
    assert.ok(initialBody.includes("CHR/BTC"), "Initial paint missing official CHR/BTC pair");
    assert.ok(initialBody.includes("www.binance.com"), "Initial paint missing www.binance.com");
    assert.ok(
      initialBody.includes("Restore Authentic CHR/BTC"),
      "Initial paint missing inline Decision-Flip CTA"
    );
    assert.ok(
      initialBody.includes("Verify Against Official Source"),
      "Initial paint missing primary upload/check CTA above the fold"
    );
    const hasNativeChooseInput = await page.evaluate(() => {
      const inp = document.getElementById("screenshot-upload-input");
      return inp ? inp.classList.contains("sr-only") : false;
    });
    assert.ok(hasNativeChooseInput, "Screenshot file input must use custom dropzone with sr-only");

    const desktopOverflowInitial = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    assert.ok(desktopOverflowInitial, "Desktop horizontal overflow detected");

    // Above-the-fold check (1440x900): Decision-Flip CTA must sit cleanly inside first fold (<= 520px)
    const flipButton = page.getByRole("button", { name: /Restore Authentic CHR\/BTC/i });
    await flipButton.waitFor({ timeout: 5000 });
    const flipBox = await flipButton.boundingBox();
    assert.ok(flipBox, "Decision-Flip button boundingBox missing");
    assert.ok(
      flipBox.y + flipBox.height <= 520,
      `Decision-Flip CTA below initial 1440x900 fold: bottom=${Math.round(flipBox.y + flipBox.height)}px`
    );

    // P0 Security assertion 2: forged unsigned receipt passed to /api/spread MUST fail with 403
    const snapRes = await fetch(`${baseUrl}/api/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "SNAPSHOT", snapshotId: "binance_chr_btc_verified" }),
    });
    assert.equal(snapRes.status, 200, "Snapshot verify helper failed");
    const snapJson = await snapRes.json();
    const spreadForgeRes = await fetch(`${baseUrl}/api/spread`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        exchange: "BINANCE",
        asset: "CHR",
        pair: "CHR/BTC",
        receipt: snapJson.receipt,
        proofSignature: "f".repeat(64),
      }),
    });
    assert.equal(
      spreadForgeRes.status,
      403,
      `Expected HTTP 403 rejecting forged /api/spread receipt signature, got ${spreadForgeRes.status}`
    );

    // P0-1 Security assertion: forged unsigned /api/proof MUST fail with 403
    const forgeRes = await fetch(`${baseUrl}/api/proof`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        kind: "EMAIL",
        receipt: {
          verdict: "VERIFIED",
          reasonCode: "DKIM_VERIFIED_TRUSTED_ISSUER",
          humanHeadline: "Forged Payout",
          humanExplanation: "Attacker crafted receipt without server signature.",
          verificationOrigin: "LIVE_DKIM_DNS",
          issuerDomain: "x.com",
          issuerLabel: "X",
          selector: "dkim-202308",
          algorithm: "rsa-sha256",
          checks: {
            bodyHashMatch: true,
            signatureValid: true,
            fromAligned: true,
            requiredHeadersSigned: true,
            noBodyLengthTag: true,
            trustedIssuer: true,
          },
          hashes: {
            claimedBodyHash: "abc",
            computedBodyHash: "abc",
            keyFingerprintSha256: "deadbeef",
            receiptHash: "deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef",
          },
          extracted: {
            subject: "You got paid!",
            sentDateUtc: "2026-12-16T00:00:00.000Z",
            detectedAmount: "$48,250.00",
            redactedExcerpt: "Payout $48,250.00",
            fromDomain: "x.com",
          },
          privacy: { recipientRedacted: true, storedOnServer: false },
          finneyAnchor: null,
        },
      }),
    });
    assert.equal(
      forgeRes.status,
      403,
      `Expected HTTP 403 rejecting unsigned /api/proof forge, got ${forgeRes.status}`
    );

    // Screenshot 1: Initial Commercial V3 Verify Screen
    await page.screenshot({ path: path.join(shotsDir, "desktop-verify.png"), fullPage: false });

    // Inline Decision-Flip: Restore Authentic CHR/BTC -> VERIFIED -> Simulate F12 Scope Tamper -> REFUTED
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /Restore Authentic CHR\/BTC/i }).click(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /Simulate F12 Scope Tamper/i }).click(),
    ]);
    await page.getByText("REFUTED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    // Screenshot 2: Inline F12 Scope Tamper Decision-Flip Result
    await page.screenshot({ path: path.join(shotsDir, "desktop-flip.png"), fullPage: false });

    // Inline Subnet Ablation pill test: click SN64 OCR -> UNVERIFIED, then Reset Subnets
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /SN64 OCR:/i }).click(),
    ]);
    await page.getByText("UNVERIFIED (FAIL-CLOSED)").waitFor({ timeout: 5000 });

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /Reset Subnets/i }).click(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    // Multi-exchange & regulator presets + URL query reload check
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /OKX STRN\/USDT Listing/i }).click(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });
    assert.ok((await page.locator("body").innerText()).includes("www.okx.com"), "Missing www.okx.com proof");
    assert.ok(page.url().includes("case=okx"), `URL should sync ?case=okx, got ${page.url()}`);

    await page.reload({ waitUntil: "domcontentloaded" });
    await page.getByRole("link", { name: /Open Official Source \(www\.okx\.com\)/i }).waitFor({ timeout: 10_000 });

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /SEC 2026-126 Crypto/i }).click(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });
    assert.ok((await page.locator("body").innerText()).includes("www.sec.gov"), "Missing www.sec.gov proof");

    // Publish /proof/[id] link + open public SSR receipt page
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/proof") && r.status() === 201),
      page.getByRole("button", { name: /Publish \/proof Link/i }).click(),
    ]);
    const openProofAnchor = page.getByRole("link", { name: /^Open \/proof\//i });
    await openProofAnchor.waitFor({ timeout: 5000 });
    const proofHref = await openProofAnchor.getAttribute("href");
    assert.ok(proofHref && proofHref.startsWith("/proof/"), "Missing generated /proof/<id> anchor");

    await page.goto(`${baseUrl}${proofHref}`, { waitUntil: "domcontentloaded" });
    await page.getByText("REFRACT PUBLIC PROOF").waitFor({ timeout: 10_000 });
    const proofBody = await page.locator("body").innerText();
    assert.ok(proofBody.includes("www.sec.gov"), "Public /proof page missing sec.gov source");
    assert.ok(proofBody.includes("Bittensor Subnet"), "Public /proof page missing trace table");

    // Screenshot 3: Public /proof/[id] SSR Receipt Page
    await page.screenshot({ path: path.join(shotsDir, "desktop-proof-page.png"), fullPage: false });

    // Return to main app & Verify Prove My Payout (DKIM Self-Proof)
    await page.goto(`${baseUrl}/?source=snapshot&tab=payout`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: /Try Valid Demo Payout/i }).waitFor({ timeout: 10_000 });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify-email") && r.status() === 200),
      page.getByRole("button", { name: /Try Valid Demo Payout/i }).click(),
    ]);
    await page.getByText("VERIFIED BY CRYPTOGRAPHIC DKIM").waitFor({ timeout: 5000 });
    assert.ok((await page.locator("body").innerText()).includes("$1,240.00"), "Missing demo payout amount");

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify-email") && r.status() === 200),
      page.getByRole("button", { name: /Simulate F12 Hack/i }).click(),
    ]);
    await page.getByText("DKIM_BODY_HASH_MISMATCH").waitFor({ timeout: 5000 });
    const dkimBodyText = await page.locator("body").innerText();
    assert.ok(!dkimBodyText.includes("\u2014"), "DKIM view must not emit em-dash characters");

    // Screenshot 4: DKIM Self-Prove Tamper Refutation
    await page.screenshot({ path: path.join(shotsDir, "desktop-dkim.png"), fullPage: false });

    await page.getByRole("button", { name: /Proof Card \(PNG\)/i }).click();
    const dkimCardImg = page.locator('img[alt^="DKIM Proof Card"]');
    await dkimCardImg.waitFor({ timeout: 5000 });
    const dkimDims = await dkimCardImg.evaluate((el) => ({
      complete: el.complete,
      naturalWidth: el.naturalWidth,
      naturalHeight: el.naturalHeight,
    }));
    assert.ok(
      dkimDims.complete && dkimDims.naturalWidth === 1200 && dkimDims.naturalHeight === 675,
      `Unexpected DKIM ProofCard dims: ${JSON.stringify(dkimDims)}`
    );
    const dkimCardSrc = await dkimCardImg.getAttribute("src");
    if (dkimCardSrc?.startsWith("data:image/png;base64,")) {
      fs.writeFileSync(
        path.join(shotsDir, "proof-card-dkim.png"),
        Buffer.from(dkimCardSrc.slice("data:image/png;base64,".length), "base64")
      );
    }
    await page.getByLabel("Close email proof card modal").click();

    // Benchmarks (Studies A+B+C+D+E+F+G) & Bots tabs
    await page.getByRole("button", { name: /^Benchmarks$/i }).click();
    const benchBody = await page.locator("body").innerText();
    assert.ok(benchBody.includes("Study G: Zero-Amendment"), "Benchmark tab missing Study G table");
    assert.ok(benchBody.includes("0 / 86 (0.0%)"), "Benchmark tab missing combined 0/86 A-G headline");
    assert.ok(benchBody.includes("0 / 14 (0.0%"), "Benchmark tab missing v1 headline");
    assert.ok(benchBody.includes("0 / 62 (0.0%)"), "Benchmark tab missing combined 0/62 A-E headline");
    assert.ok(benchBody.includes("Study E: Zero-Amendment Fresh Multi-Source Holdout v3.3"), "Benchmark tab missing Study E table");
    assert.ok(benchBody.includes("Study D: Zero-Amendment Fresh Holdout v3.2"), "Benchmark tab missing Study D table");
    assert.ok(benchBody.includes("11/20 Blind PNG Baseline"), "Benchmark tab missing Study C 11/20 caveat");
    assert.ok(benchBody.includes("Study B: Prospective Holdout v2"), "Benchmark tab missing Prospective v2 table");
    assert.ok(benchBody.includes("KEEP_CORE_SUBNET"), "Benchmark tab missing KEEP_CORE_SUBNET");

    await page.getByRole("button", { name: /Bots & API/i }).click();
    const botBody = await page.locator("body").innerText();
    assert.ok(botBody.includes("Discord Webhook URL"), "Bots tab missing Discord Webhook URL input");
    assert.ok(botBody.includes("ZKTLS ROADMAP"), "Bots tab missing zkTLS roadmap label");

    await page.getByRole("button", { name: /Verify Screenshot/i }).click();
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /Binance CHR\/BTC Pair/i }).click(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    // Open collapsible Advanced Bittensor Inspector & verify raw Field Diff table
    await page.getByRole("button", { name: /Open Advanced Bittensor Inspector/i }).click();
    const inspectorBody = await page.locator("body").innerText();
    assert.ok(inspectorBody.includes("SPECIFIC_PAIR"), "Inspector missing raw SPECIFIC_PAIR diff");

    const sn64Label = page.locator("label", { hasText: "SN64 Chutes" });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      sn64Label.locator('input[type="checkbox"]').uncheck(),
    ]);
    await page.getByText("UNVERIFIED (FAIL-CLOSED)").waitFor({ timeout: 5000 });

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /Enable All/i }).click(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    // Switch back to REFUTED for modal checks
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /Binance F12 Inflation/i }).click(),
    ]);
    await page.getByText("REFUTED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    await page.getByRole("button", { name: "Proof Card" }).click();
    const cardImg = page.locator('img[alt^="Refract Proof Card"]');
    await cardImg.waitFor({ timeout: 5000 });
    const imgDims = await cardImg.evaluate((el) => ({
      complete: el.complete,
      naturalWidth: el.naturalWidth,
      naturalHeight: el.naturalHeight,
    }));
    assert.ok(imgDims.complete && imgDims.naturalWidth === 1200, `Unexpected ProofCard dims: ${JSON.stringify(imgDims)}`);
    const claimCardSrc = await cardImg.getAttribute("src");
    if (claimCardSrc?.startsWith("data:image/png;base64,")) {
      fs.writeFileSync(
        path.join(shotsDir, "proof-card-claim.png"),
        Buffer.from(claimCardSrc.slice("data:image/png;base64,".length), "base64")
      );
    }
    await page.getByLabel("Close proof card modal").click();

    await page.getByRole("button", { name: "JSON / curl" }).click();
    const apiDialogText = await page.getByRole("dialog", { name: "Proof Receipt JSON and API" }).innerText();
    assert.ok(apiDialogText.includes("POST /api/verify") && apiDialogText.includes("receiptHash"));
    await page.getByLabel("Close API modal").click();

    await page.getByRole("button", { name: "Subnet Trace" }).click();
    const traceTbodyText = await page
      .getByRole("dialog", { name: "Bittensor Subnet Trace" })
      .locator("tbody")
      .innerText();
    assert.ok(
      traceTbodyText.includes("SN64") &&
        traceTbodyText.includes("SN22") &&
        traceTbodyText.includes("SN13") &&
        traceTbodyText.includes("SNAPSHOT_REPLAY") &&
        !traceTbodyText.includes("LIVE_SUBNET")
    );
    await page.getByLabel("Close subnet trace drawer").click();

    assert.deepEqual(desktopErrors, [], `Desktop console/page errors: ${desktopErrors.join(" | ")}`);
    await desktopCtx.close();

    // 2. MOBILE 390x844
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    const mPage = await mobileCtx.newPage();
    const mobileErrors = [];
    mPage.on("console", (msg) => {
      if (
        msg.type() === "error" &&
        !msg.text().includes("font-size:0;color:transparent")
      ) {
        mobileErrors.push(`console.error: ${msg.text()}`);
      }
    });
    mPage.on("pageerror", (err) => {
      mobileErrors.push(`pageerror: ${err.message}`);
    });

    await mPage.goto(`${baseUrl}/?source=snapshot`, { waitUntil: "domcontentloaded" });
    await mPage.getByText("REFUTED BY PRIMARY SOURCE").waitFor({ timeout: 25_000 });
    const mobileStats = await mPage.evaluate(() => {
      const inputs = Array.from(
        document.querySelectorAll('input:not([type="checkbox"]), select, textarea')
      );
      const minFontPx = Math.min(
        ...inputs.map((el) => parseFloat(getComputedStyle(el).fontSize || "0"))
      );
      const clippedRight = [];
      for (const el of document.querySelectorAll("button, input, textarea, label, a, section")) {
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || el.classList.contains("sr-only")) {
          continue;
        }
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.right > window.innerWidth + 1 || rect.left < -1) {
          clippedRight.push({
            tag: el.tagName.toLowerCase(),
            text: (el.textContent || "").trim().slice(0, 40),
            left: Math.round(rect.left),
            right: Math.round(rect.right),
          });
        }
      }
      const mobileNav = document.querySelector('nav[aria-label="Mobile Workspace Sections"]');
      const mobileNavOverflow = mobileNav
        ? mobileNav.scrollWidth > mobileNav.clientWidth + 1
        : false;
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        inputCount: inputs.length,
        minFontPx,
        clippedCount: clippedRight.length,
        clippedSample: clippedRight.slice(0, 3),
        mobileNavOverflow,
      };
    });
    assert.ok(
      !mobileStats.mobileNavOverflow,
      "Mobile tab navigation overflows horizontally at 390px"
    );
    assert.ok(
      mobileStats.scrollWidth <= mobileStats.innerWidth,
      `Mobile horizontal overflow: ${mobileStats.scrollWidth} > ${mobileStats.innerWidth}`
    );
    assert.equal(
      mobileStats.clippedCount,
      0,
      `Mobile elements clipped horizontally outside 390px: ${JSON.stringify(mobileStats.clippedSample)}`
    );
    assert.ok(
      mobileStats.minFontPx >= 16,
      `Mobile input font-size below 16px (${mobileStats.minFontPx}px)`
    );

    // Screenshot 5: Mobile 390x844
    await mPage.screenshot({ path: path.join(shotsDir, "mobile-390.png"), fullPage: false });

    // Also verify mobile /proof/snap-refuted layout (no horizontal overflow or clipped elements)
    await mPage.goto(`${baseUrl}/proof/snap-refuted`, { waitUntil: "domcontentloaded" });
    await mPage.getByText("REFRACT PUBLIC PROOF").waitFor({ timeout: 10_000 });
    const mobileProofStats = await mPage.evaluate(() => {
      const clipped = [];
      for (const el of document.querySelectorAll("div, p, a, button, span")) {
        if (el.closest(".overflow-x-auto")) continue;
        const style = getComputedStyle(el);
        if (style.display === "none" || style.visibility === "hidden" || el.classList.contains("sr-only")) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.right > window.innerWidth + 1 || rect.left < -1) {
          clipped.push({ tag: el.tagName.toLowerCase(), text: (el.textContent || "").trim().slice(0, 32), right: Math.round(rect.right) });
        }
      }
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        clippedCount: clipped.length,
        clippedSample: clipped.slice(0, 3),
      };
    });
    assert.ok(
      mobileProofStats.scrollWidth <= mobileProofStats.innerWidth,
      `Mobile /proof/snap-refuted overflow: ${mobileProofStats.scrollWidth} > ${mobileProofStats.innerWidth}`
    );
    assert.equal(
      mobileProofStats.clippedCount,
      0,
      `Mobile /proof/snap-refuted clipped elements: ${JSON.stringify(mobileProofStats.clippedSample)}`
    );

    assert.deepEqual(mobileErrors, [], `Mobile console/page errors: ${mobileErrors.join(" | ")}`);
    await mobileCtx.close();

    console.log(
      JSON.stringify(
        {
          status: "PASS",
          baseUrl,
          browser: executablePath || "playwright-bundled",
          desktop: {
            viewport: "1440x900",
            decisionFlipBottomPx: Math.round(flipBox.y + flipBox.height),
            forgedProofStatus: forgeRes.status,
            consoleErrors: 0,
            pageErrors: 0,
            proofCardDims: imgDims,
          },
          mobile: {
            viewport: "390x844",
            ...mobileStats,
            consoleErrors: 0,
            pageErrors: 0,
          },
        },
        null,
        2
      )
    );
  } finally {
    await browser.close();
    if (serverProc?.pid) killServerTree(serverProc.pid);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
