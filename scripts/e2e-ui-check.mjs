import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const EDGE_PATHS = [
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
];

function findBrowserExecutable() {
  for (const p of EDGE_PATHS) {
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

function killTreeWin(pid) {
  if (!pid) return;
  try {
    spawn("taskkill", ["/pid", String(pid), "/t", "/f"], {
      stdio: "ignore",
      windowsHide: true,
    });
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

  try {
    fs.mkdirSync(path.join(process.cwd(), "probe-output"), { recursive: true });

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
    assert.ok(initialBody.includes("ALL_SPOT"), "Initial paint missing ALL_SPOT");
    assert.ok(initialBody.includes("SPECIFIC_PAIR"), "Initial paint missing SPECIFIC_PAIR");
    assert.ok(initialBody.includes("www.binance.com"), "Initial paint missing www.binance.com");
    assert.ok(
      initialBody.includes("Check Against Official Source"),
      "Initial paint missing primary upload/check CTA above the fold"
    );

    const desktopOverflowInitial = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    assert.ok(desktopOverflowInitial, "Desktop horizontal overflow detected");

    // Click Binance CHR/BTC Pair -> VERIFIED
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /Binance CHR\/BTC Pair/i }).click(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    // Multi-exchange & regulator presets: OKX + SEC -> VERIFIED
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /OKX STRN\/USDT Listing/i }).click(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });
    assert.ok((await page.locator("body").innerText()).includes("www.okx.com"), "Missing www.okx.com proof");

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /SEC 2026-126 Crypto/i }).click(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });
    assert.ok((await page.locator("body").innerText()).includes("www.sec.gov"), "Missing www.sec.gov proof");

    // Verify Prove My Payout (DKIM Self-Proof) tab end-to-end
    await page.getByRole("button", { name: /Prove My Payout/i }).click();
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
    await page.getByLabel("Close email proof card modal").click();

    // Verify Benchmark & Bots tabs before returning to Check Screenshot + Inspector
    await page.getByRole("button", { name: /Benchmark \(40\+20\)/i }).click();
    const benchBody = await page.locator("body").innerText();
    assert.ok(benchBody.includes("0 / 14 (0.0%)"), "Benchmark tab missing 0 / 14 headline");
    assert.ok(benchBody.includes("KEEP_CORE_SUBNET"), "Benchmark tab missing KEEP_CORE_SUBNET");

    await page.getByRole("button", { name: /Bots & API/i }).click();
    const botBody = await page.locator("body").innerText();
    assert.ok(botBody.includes("Discord Webhook URL"), "Bots tab missing Discord Webhook URL input");
    assert.ok(botBody.includes("ZKTLS ROADMAP"), "Bots tab missing zkTLS roadmap label");

    await page.getByRole("button", { name: /Check Screenshot/i }).click();
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /Binance CHR\/BTC Pair/i }).click(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    // Open collapsible Judge/Dev Technical Inspector
    await page.getByRole("button", { name: /Open Bittensor Inspector/i }).click();

    // Toggle Ablation: uncheck SN64 -> UNVERIFIED
    const sn64Label = page.locator("label", { hasText: "SN64 Chutes" });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      sn64Label.locator('input[type="checkbox"]').uncheck(),
    ]);
    await page.getByText("UNVERIFIED (FAIL-CLOSED)").waitFor({ timeout: 5000 });

    // Enable All -> VERIFIED
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /Enable All/i }).click(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    // Toggle Ablation: uncheck SN13 -> VERIFIED stays, Spread UNAVAILABLE
    const sn13Label = page.locator("label", { hasText: "SN13 Data Universe" });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      sn13Label.locator('input[type="checkbox"]').uncheck(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });
    const spreadSectionText = await page
      .locator("section", { hasText: "3. Social Spread Context" })
      .last()
      .innerText();
    assert.ok(
      spreadSectionText.includes("UNAVAILABLE"),
      "SN13 toggle-off should show UNAVAILABLE in Spread block"
    );

    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /Enable All/i }).click(),
    ]);

    // Zero-Call OCR Editor on REFUTED case
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /Binance F12 Inflation/i }).click(),
    ]);
    await page.getByText("REFUTED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    const ocrSection = page.locator("section", { hasText: "Zero-Call OCR Field Editor" }).last();
    const selects = ocrSection.locator("select");
    await selects.nth(0).selectOption("PAIR_REMOVAL");
    await selects.nth(1).selectOption("SPECIFIC_PAIR");
    await ocrSection.getByPlaceholder("e.g. CHR/BTC").fill("CHR/BTC");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      ocrSection.getByRole("button", { name: /Re-evaluate Rule Engine \(\$0\)/i }).click(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    // Switch back to REFUTED, then verify HAEDAL/FDUSD, HAEDAL/USDC, missing date, and post-edit SN64 ablation
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /Binance CHR\/BTC Pair/i }).click(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    const assetInput = ocrSection.locator("input").nth(1);
    const pairInput = ocrSection.getByPlaceholder("e.g. CHR/BTC");
    const dateInput = ocrSection.getByPlaceholder("2025-12-12");

    await assetInput.fill("HAEDAL");
    await pairInput.fill("HAEDAL/FDUSD");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      ocrSection.getByRole("button", { name: /Re-evaluate Rule Engine \(\$0\)/i }).click(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    await pairInput.fill("HAEDAL/USDC");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      ocrSection.getByRole("button", { name: /Re-evaluate Rule Engine \(\$0\)/i }).click(),
    ]);
    await page.getByText("REFUTED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    // Toggling off SN64 even after manual OCR edits must fail closed to UNVERIFIED
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      sn64Label.locator('input[type="checkbox"]').uncheck(),
    ]);
    await page.getByText("UNVERIFIED (FAIL-CLOSED)").waitFor({ timeout: 5000 });
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /Enable All/i }).click(),
    ]);

    // Clearing Effective Date must fail closed to UNVERIFIED (never VERIFIED)
    await dateInput.fill("");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      ocrSection.getByRole("button", { name: /Re-evaluate Rule Engine \(\$0\)/i }).click(),
    ]);
    await page.getByText("UNVERIFIED (FAIL-CLOSED)").waitFor({ timeout: 5000 });

    // Round 1b P0 regression checks via Zero-Call OCR Editor
    await dateInput.fill("2025-12-12");

    // 1. Asset mismatch vs claimed pair (CHR + ENJ/BTC -> UNVERIFIED)
    await assetInput.fill("CHR");
    await pairInput.fill("ENJ/BTC");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      ocrSection.getByRole("button", { name: /Re-evaluate Rule Engine \(\$0\)/i }).click(),
    ]);
    await page.getByText("UNVERIFIED (FAIL-CLOSED)").waitFor({ timeout: 5000 });

    // 2. Quote currency misclaimed (BTC + CHR/BTC -> REFUTED)
    await assetInput.fill("BTC");
    await pairInput.fill("CHR/BTC");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      ocrSection.getByRole("button", { name: /Re-evaluate Rule Engine \(\$0\)/i }).click(),
    ]);
    await page.getByText("REFUTED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    // 3. SPECIFIC_PAIR missing pair (null -> UNVERIFIED)
    await assetInput.fill("CHR");
    await pairInput.fill("");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      ocrSection.getByRole("button", { name: /Re-evaluate Rule Engine \(\$0\)/i }).click(),
    ]);
    await page.getByText("UNVERIFIED (FAIL-CLOSED)").waitFor({ timeout: 5000 });

    // 4. Multi-pair partial forgery (CHR/BTC, ETH/BTC -> REFUTED & diff shows ETH/BTC)
    await pairInput.fill("CHR/BTC, ETH/BTC");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      ocrSection.getByRole("button", { name: /Re-evaluate Rule Engine \(\$0\)/i }).click(),
    ]);
    await page.getByText("REFUTED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });
    const diffTablePartial = await page.locator("table").first().innerText();
    assert.ok(diffTablePartial.includes("ETH/BTC"), "Diff table missing forged ETH/BTC pair row");

    // 5. Authentic multi-pair subset (LISTA/BNB, PROVE/BNB -> VERIFIED & both rows shown)
    await assetInput.fill("LISTA");
    await pairInput.fill("LISTA/BNB, PROVE/BNB");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      ocrSection.getByRole("button", { name: /Re-evaluate Rule Engine \(\$0\)/i }).click(),
    ]);
    await page.getByText("VERIFIED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });
    const diffTableValid = await page.locator("table").first().innerText();
    assert.ok(
      diffTableValid.includes("LISTA/BNB") && diffTableValid.includes("PROVE/BNB"),
      "Diff table must render both LISTA/BNB and PROVE/BNB pair rows"
    );

    // 6. Multi-pair second pair forged (LISTA/BNB, PROVE/USDC -> REFUTED & diff shows PROVE/USDC)
    await pairInput.fill("LISTA/BNB, PROVE/USDC");
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      ocrSection.getByRole("button", { name: /Re-evaluate Rule Engine \(\$0\)/i }).click(),
    ]);
    await page.getByText("REFUTED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });
    const diffTableMultiFake = await page.locator("table").first().innerText();
    assert.ok(
      diffTableMultiFake.includes("PROVE/USDC"),
      "Diff table missing forged PROVE/USDC pair row"
    );

    // Switch back to REFUTED for crisp screenshot & modal checks
    await Promise.all([
      page.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      page.getByRole("button", { name: /Binance F12 Inflation/i }).click(),
    ]);
    await page.getByText("REFUTED BY PRIMARY SOURCE").waitFor({ timeout: 5000 });

    // Proof Card modal check
    await page.getByRole("button", { name: "Proof Card" }).click();
    const cardImg = page.locator('img[alt^="Refract Proof Card"]');
    await cardImg.waitFor({ timeout: 5000 });
    const imgDims = await cardImg.evaluate((el) => ({
      complete: el.complete,
      naturalWidth: el.naturalWidth,
      naturalHeight: el.naturalHeight,
    }));
    assert.ok(imgDims.complete && imgDims.naturalWidth === 1200, `Unexpected ProofCard dims: ${JSON.stringify(imgDims)}`);
    await page.getByLabel("Close proof card modal").click();

    // JSON / curl modal check
    await page.getByRole("button", { name: "JSON / curl" }).click();
    const apiDialogText = await page.getByRole("dialog", { name: "Proof Receipt JSON and API" }).innerText();
    assert.ok(apiDialogText.includes("POST /api/verify") && apiDialogText.includes("receiptHash"));
    await page.getByLabel("Close API modal").click();

    // Subnet Trace drawer check
    await page.getByRole("button", { name: "Subnet Trace" }).click();
    const traceTbodyText = await page
      .getByRole("dialog", { name: "Bittensor Subnet Trace" })
      .locator("tbody")
      .innerText();
    assert.ok(
      traceTbodyText.includes("SN64") &&
        traceTbodyText.includes("SN22") &&
        traceTbodyText.includes("SN13")
    );
    assert.ok(
      traceTbodyText.includes("SNAPSHOT_REPLAY") &&
        traceTbodyText.includes("LOCAL_RULE")
    );
    assert.ok(
      !traceTbodyText.includes("LIVE_SUBNET"),
      "Snapshot trace rows must never label LIVE_SUBNET"
    );
    await page.getByLabel("Close subnet trace drawer").click();

    await page.screenshot({
      path: path.join(process.cwd(), "probe-output", "e2e-desktop-1440x900.png"),
      fullPage: false,
    });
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
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        inputCount: inputs.length,
        minFontPx,
      };
    });
    assert.ok(
      mobileStats.scrollWidth <= mobileStats.innerWidth,
      `Mobile horizontal overflow: ${mobileStats.scrollWidth} > ${mobileStats.innerWidth}`
    );
    assert.ok(
      mobileStats.minFontPx >= 16,
      `Mobile input font-size below 16px (${mobileStats.minFontPx}px)`
    );

    await Promise.all([
      mPage.waitForResponse((r) => r.url().includes("/api/verify") && r.status() === 200),
      mPage.getByRole("button", { name: /Missing Source Rumor/i }).click(),
    ]);
    await mPage.getByText("UNVERIFIED (FAIL-CLOSED)").waitFor({ timeout: 5000 });
    const mobileOverflowAfter = await mPage.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    );
    assert.ok(mobileOverflowAfter, "Mobile horizontal overflow after switching to UNVERIFIED");

    await mPage.screenshot({
      path: path.join(process.cwd(), "probe-output", "e2e-mobile-390x844.png"),
      fullPage: false,
    });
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
    if (serverProc?.pid) killTreeWin(serverProc.pid);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
