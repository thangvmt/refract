import fs from "node:fs";
import path from "node:path";
import { chromium } from "playwright-core";

const CHROMIUM_PATHS = [
  process.env.PLAYWRIGHT_CHROMIUM?.trim(),
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
].filter(Boolean);

function findBrowserExecutable() {
  for (const p of CHROMIUM_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

const SLIDE_W = 1280;
const SLIDE_H = 720;

const HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Refract Pitch Deck - 2026 Bittensor Global Hackathon</title>
<style>
  @page { size: 1280px 720px; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: 1280px;
    background: #090A0D;
    color: #F3F2EE;
    font-family: "Inter", "Segoe UI", -apple-system, BlinkMacSystemFont, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .slide {
    position: relative;
    width: 1280px;
    height: 720px;
    overflow: hidden;
    page-break-after: always;
    break-after: page;
    background:
      linear-gradient(to right, rgba(255,255,255,0.03) 1px, transparent 1px),
      linear-gradient(to bottom, rgba(255,255,255,0.03) 1px, transparent 1px),
      #090A0D;
    background-size: 40px 40px;
    padding: 44px 56px 40px;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .slide:last-child { page-break-after: auto; break-after: auto; }
  .prism-top {
    position: absolute; top: 0; left: 0; right: 0; height: 3px;
    background: linear-gradient(90deg, #2EA06F 0%, #38BDF8 34%, #F3F2EE 50%, #F59E0B 66%, #E5484D 100%);
  }
  .prism-seam {
    height: 1px;
    background: linear-gradient(90deg, rgba(46,160,111,0.7), rgba(56,189,248,0.6), rgba(243,242,238,0.55), rgba(229,72,77,0.7));
    width: 100%;
  }
  .mono { font-family: "JetBrains Mono", "Cascadia Mono", ui-monospace, SFMono-Regular, Menlo, monospace; }
  .tabnum { font-variant-numeric: tabular-nums; }
  .header {
    display: flex; align-items: center; justify-content: space-between;
    border-bottom: 1px solid rgba(255,255,255,0.09);
    padding-bottom: 14px;
  }
  .brand { display: flex; align-items: center; gap: 10px; }
  .brand-name { font-size: 13px; font-weight: 700; letter-spacing: 0.16em; color: #F3F2EE; }
  .kicker {
    font-size: 11px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase;
    color: #6EE7B7; border: 1px solid rgba(46,160,111,0.45); background: rgba(46,160,111,0.1);
    padding: 4px 10px; border-radius: 4px;
  }
  .kicker-muted {
    font-size: 11px; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase;
    color: #A1A5B0;
  }
  h1 {
    font-size: 54px; line-height: 1.06; font-weight: 700; letter-spacing: -0.03em; color: #F3F2EE;
  }
  h2 {
    font-size: 32px; line-height: 1.15; font-weight: 700; letter-spacing: -0.02em; color: #F3F2EE;
  }
  .lead { font-size: 18px; line-height: 1.45; color: #B4B8C2; max-width: 820px; }
  .sub { font-size: 14px; line-height: 1.45; color: #A1A5B0; }
  .card {
    background: #101216;
    border: 1px solid rgba(255,255,255,0.11);
    border-radius: 8px;
    padding: 20px 22px;
  }
  .card-emerald { border-color: rgba(46,160,111,0.42); background: rgba(46,160,111,0.06); }
  .card-red { border-color: rgba(229,72,77,0.42); background: rgba(229,72,77,0.06); }
  .card-sky { border-color: rgba(56,189,248,0.4); background: rgba(56,189,248,0.05); }
  .kpi-num { font-size: 32px; font-weight: 700; letter-spacing: -0.02em; color: #F3F2EE; }
  .kpi-label { font-size: 12px; color: #8E939E; margin-top: 6px; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
  .grid-3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 18px; }
  .grid-4 { display: grid; grid-template-columns: 1fr 1fr 1fr 1fr; gap: 16px; }
  .emerald { color: #6EE7B7; }
  .red { color: #FCA5A5; }
  .sky { color: #7DD3FC; }
  .amber { color: #FCD34D; }
  .muted { color: #8E939E; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th {
    text-align: left; padding: 9px 12px;
    background: #07090D; color: #A1A5B0; font-weight: 600;
    border-bottom: 1px solid rgba(255,255,255,0.12);
    font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase;
  }
  td {
    padding: 9px 12px; border-bottom: 1px solid rgba(255,255,255,0.07);
    color: #E4E6EB; vertical-align: top; line-height: 1.38;
  }
  tr:last-child td { border-bottom: none; }
  .pill {
    display: inline-block; padding: 2px 7px; border-radius: 4px;
    font-size: 11px; font-weight: 700; letter-spacing: 0.04em;
  }
  .pill-ok { background: rgba(46,160,111,0.15); border: 1px solid rgba(46,160,111,0.45); color: #6EE7B7; }
  .pill-bad { background: rgba(229,72,77,0.14); border: 1px solid rgba(229,72,77,0.45); color: #FCA5A5; }
  .pill-sky { background: rgba(56,189,248,0.12); border: 1px solid rgba(56,189,248,0.4); color: #7DD3FC; }
  .footer {
    display: flex; align-items: center; justify-content: space-between;
    border-top: 1px solid rgba(255,255,255,0.09);
    padding-top: 12px; font-size: 11px; color: #8E939E;
  }
  .body-area { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: 18px; padding: 14px 0; }
  .hatch {
    text-decoration: line-through; text-decoration-color: #E5484D; text-decoration-thickness: 2px;
    background: repeating-linear-gradient(-45deg, rgba(229,72,77,0.18), rgba(229,72,77,0.18) 4px, transparent 4px, transparent 8px);
    padding: 0 5px; border-radius: 3px; color: #FCA5A5;
  }
  .list { display: flex; flex-direction: column; gap: 10px; font-size: 14px; color: #D7D9DF; line-height: 1.4; }
  .list-item { display: flex; gap: 10px; align-items: flex-start; }
  .dot { width: 7px; height: 7px; border-radius: 99px; margin-top: 6px; flex-shrink: 0; background: #2EA06F; }
  .dot-red { background: #E5484D; }
  .dot-sky { background: #38BDF8; }
  .dot-amber { background: #F59E0B; }
</style>
</head>
<body>

<!-- SLIDE 1: COVER -->
<section class="slide">
  <div class="prism-top"></div>
  <div class="header">
    <div class="brand">
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
        <path d="M12 3L21 19H3L12 3Z" stroke="#F3F2EE" stroke-width="1.8" stroke-linejoin="round"/>
        <path d="M12 3L12 19" stroke="#2EA06F" stroke-width="1.4" stroke-opacity="0.9"/>
      </svg>
      <span class="brand-name mono">REFRACT</span>
    </div>
    <span class="kicker mono">2026 Bittensor Global Hackathon · Track 3</span>
  </div>

  <div class="body-area" style="gap: 26px;">
    <div style="display:flex; flex-direction:column; gap:14px;">
      <div class="kicker-muted mono">Verifiable Primary-Source Proof Engine on Bittensor</div>
      <h1>Cryptographic Truth for<br/>Viral Crypto Screenshots.</h1>
      <p class="lead">
        Refract compares exchange-listing, delisting, and regulator screenshots against allowlisted official primary notices deterministically, verifies payout emails with pure-Node RFC 6376 DKIM, and anchors tamper-evident receipts across 6 Bittensor subnets and Testnet onchain remarks.
      </p>
    </div>

    <div class="prism-seam"></div>

    <div class="grid-4">
      <div class="card card-emerald">
        <div class="kpi-num mono tabnum emerald">6 / 6</div>
        <div class="kpi-label">Live-verified Bittensor subnets<br/><span class="mono">SN64 · 22 · 13 · 19 · 28 · 75</span></div>
      </div>
      <div class="card">
        <div class="kpi-num mono tabnum">0 / 86</div>
        <div class="kpi-label">Cumulative <span class="mono">false-VERIFIED</span><br/>Studies A-G (Wilson UB 4.3%)</div>
      </div>
      <div class="card card-emerald">
        <div class="kpi-num mono tabnum emerald">5 / 5</div>
        <div class="kpi-label">Study G preregistered bars PASS<br/><span class="mono">11/12 real · 8/8 right-doc REFUTED</span></div>
      </div>
      <div class="card card-sky">
        <div class="kpi-num mono tabnum sky">#8,736,142</div>
        <div class="kpi-label">Verified Bittensor Testnet<br/><span class="mono">system.remark</span> read-back OK</div>
      </div>
    </div>
  </div>

  <div class="footer mono">
    <span>refract-dusky.vercel.app/?source=snapshot · github.com/thangvmt/refract</span>
    <span>Tat Thang (@thangtat) · Slide 01 / 08</span>
  </div>
</section>

<!-- SLIDE 2: PROBLEM & WHY @GROK FAILS -->
<section class="slide">
  <div class="prism-top"></div>
  <div class="header">
    <div class="brand"><span class="brand-name mono">REFRACT</span><span class="kicker-muted mono">/ Problem &amp; Positioning</span></div>
    <span class="kicker-muted mono">Why Probabilistic AI Fails Under F12</span>
  </div>

  <div class="body-area">
    <h2>One edited screenshot moves markets in seconds.<br/>Replying <span class="mono red">@grok</span> is not proof.</h2>
    <p class="sub" style="max-width:960px;">
      Traders, moderators, and creator-payout audiences face two daily F12 attacks: inflated exchange/regulator screenshots (for example, turning <span class="mono">CHR/BTC</span> into <span class="hatch">ALL SPOT PAIRS</span>) and forged X/Stripe payout screenshots. General chatbots produce fluent prose with no primary-domain gate, no signed receipt, and measurable false-verification risk.
    </p>

    <div class="card" style="padding: 6px 8px;">
      <table>
        <thead>
          <tr>
            <th style="width:22%;">Dimension</th>
            <th style="width:36%;">Generic AI Reply (@grok / Single-LLM)</th>
            <th style="width:42%;">Refract Deterministic Proof Engine</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Verdict Logic</strong></td>
            <td class="red">Probabilistic prose; fooled by cropped dates or scope inflation.</td>
            <td class="emerald">Deterministic field-by-field comparator (<span class="mono">ALL_SPOT != CHR/BTC</span>).</td>
          </tr>
          <tr>
            <td><strong>Quote-Bait Safety</strong></td>
            <td class="red">Leaked <span class="mono">8.3%</span> <span class="mono">false-VERIFIED</span> in Study B &amp; Study G (1/12 each).</td>
            <td class="emerald"><span class="mono">0 / 86 (0.0%)</span> <span class="mono">false-VERIFIED</span> across 7 studies (A-G).</td>
          </tr>
          <tr>
            <td><strong>Source Hygiene</strong></td>
            <td>Mixes X echo-chamber posts with secondary news mirrors.</td>
            <td>Strict primary-domain allowlist; SN13 social spread isolated from verdict.</td>
          </tr>
          <tr>
            <td><strong>Shareable Artifact</strong></td>
            <td>Transient social reply that vanishes under edits or threads.</td>
            <td>HMAC-signed <span class="mono">/proof/[id]</span>, <span class="mono">1200x675</span> QR Card, SN75 S3 &amp; onchain remark.</td>
          </tr>
          <tr>
            <td><strong>Payout Self-Proof</strong></td>
            <td>Cannot verify private email headers or cryptographic origin.</td>
            <td>Pure-Node RFC 6376 DKIM RSA vs live <span class="mono">_domainkey</span> DNS ($0, PII redacted).</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>

  <div class="footer mono">
    <span>Verified data: Studies A-G (fixtures/benchmark/benchmark-v*-results.json)</span>
    <span>Slide 02 / 08</span>
  </div>
</section>

<!-- SLIDE 3: DUAL PROOF ENGINE PRODUCT -->
<section class="slide">
  <div class="prism-top"></div>
  <div class="header">
    <div class="brand"><span class="brand-name mono">REFRACT</span><span class="kicker-muted mono">/ Product Experience</span></div>
    <span class="kicker-muted mono">Optical Bench v4 · Zero-Friction Demo</span>
  </div>

  <div class="body-area">
    <h2>Two cryptographic engines inside one clean workspace.</h2>
    <div class="grid-2">
      <div class="card card-emerald" style="display:flex; flex-direction:column; gap:14px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span class="mono emerald" style="font-size:13px; font-weight:700;">ENGINE 01 · VERIFY SCREENSHOT</span>
          <span class="pill pill-ok mono">LIVE + $0 REPLAY</span>
        </div>
        <div style="font-size:20px; font-weight:700;">Exchange &amp; Regulator Fact-Check</div>
        <div class="list">
          <div class="list-item"><span class="dot"></span><span>Upload PNG/JPEG/WebP, paste image (<span class="mono">Ctrl+V</span>), or type claim text.</span></div>
          <div class="list-item"><span class="dot"></span><span>Extracts 6 structured fields (<span class="mono">exchange, asset, pair, scope, action, date</span>) and diffs against Binance, OKX, Bybit, Upbit, or SEC official notices.</span></div>
          <div class="list-item"><span class="dot"></span><span><strong>Inline Decision-Flip:</strong> 1-click switch between authentic <span class="mono">CHR/BTC</span> (<span class="emerald">VERIFIED</span>) and F12-inflated <span class="mono">ALL_SPOT</span> (<span class="red">REFUTED</span>) above the fold at <span class="mono">1440x900</span>.</span></div>
          <div class="list-item"><span class="dot"></span><span><strong>Toggle Ablation:</strong> disabling <span class="mono">SN64</span> or <span class="mono">SN22</span> drops verdict immediately to fail-closed <span class="mono">UNVERIFIED</span>.</span></div>
        </div>
        <div class="mono muted" style="font-size:11px; border-top:1px solid rgba(255,255,255,0.09); padding-top:10px;">
          Outputs: Signed /proof/[id] · 1200x675 QR Card · Telegram/Discord Bots
        </div>
      </div>

      <div class="card card-sky" style="display:flex; flex-direction:column; gap:14px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span class="mono sky" style="font-size:13px; font-weight:700;">ENGINE 02 · PROVE MY PAYOUT</span>
          <span class="pill pill-sky mono">$0 CRYPTO RSA</span>
        </div>
        <div style="font-size:20px; font-weight:700;">Zero-Retention DKIM Self-Proof</div>
        <div class="list">
          <div class="list-item"><span class="dot dot-sky"></span><span>Supports X Creator Revenue Share (<span class="mono">x.com</span>), Stripe, Binance, OKX, Bybit, Coinbase, Kraken, Upbit, and PayPal <span class="mono">.eml</span> files.</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span>Verifies <span class="mono">bh=</span> SHA-256 body hash and live DNS <span class="mono">_domainkey</span> RSA signature in memory, rejects <span class="mono">l=</span> partial-body attacks.</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span><strong>1-Char F12 Catch:</strong> changing <span class="mono">$1,240.00</span> to <span class="hatch">$12,400.00</span> breaks cryptographic signature immediately (<span class="mono">DKIM_BODY_HASH_MISMATCH</span>).</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span>Auto-redacts recipient email PII and discards raw <span class="mono">.eml</span> instantly after verification.</span></div>
        </div>
        <div class="mono muted" style="font-size:11px; border-top:1px solid rgba(255,255,255,0.09); padding-top:10px;">
          Honest claim boundary: proves authentic signed email content, not bank settlement
        </div>
      </div>
    </div>

    <div class="card" style="display:flex; justify-content:space-between; align-items:center; padding:14px 20px;">
      <div class="mono" style="font-size:12px; color:#D7D9DF;">
        Quality Gates: <span class="emerald">0 Impeccable anti-patterns</span> across 5 routes · Mobile <span class="mono">390x844</span> clean (<span class="mono">clippedCount: 0</span>) · <span class="mono">0</span> em-dashes
      </div>
      <span class="pill pill-ok mono">ZERO-KEY SNAPSHOT + JUDGE $8 POOL</span>
    </div>
  </div>

  <div class="footer mono">
    <span>Built for moderators, traders, creators, and exchanges needing verifiable receipts</span>
    <span>Slide 03 / 08</span>
  </div>
</section>

<!-- SLIDE 4: 6-SUBNET ARCHITECTURE -->
<section class="slide">
  <div class="prism-top"></div>
  <div class="header">
    <div class="brand"><span class="brand-name mono">REFRACT</span><span class="kicker-muted mono">/ Bittensor Architecture</span></div>
    <span class="kicker mono">6 Distinct Live Subnets (+10 Bonus Path)</span>
  </div>

  <div class="body-area" style="gap:14px;">
    <h2>Every subnet performs a distinct, observable job. Zero health-pings.</h2>

    <div class="card" style="padding: 4px 8px;">
      <table>
        <thead>
          <tr>
            <th style="width:18%;">Subnet</th>
            <th style="width:16%;">Layer</th>
            <th style="width:36%;">Observable Production Role</th>
            <th style="width:15%;">Verified Live</th>
            <th style="width:15%;">Cost / Call</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="mono"><strong>SN64</strong> Chutes</td>
            <td><span class="pill pill-ok mono">VERDICT</span></td>
            <td>Vision OCR + structured extraction &amp; citation-bound summary (<span class="mono">Qwen4-35B-A3B-TEE</span>). Off = <span class="mono">UNVERIFIED</span>.</td>
            <td class="mono emerald">200 · 2.2s</td>
            <td class="mono tabnum">$0.000045</td>
          </tr>
          <tr>
            <td class="mono"><strong>SN22</strong> Desearch</td>
            <td><span class="pill pill-ok mono">VERDICT</span></td>
            <td>Allowlisted primary-source web discovery parallel with direct exchange feeds. Off = <span class="mono">UNVERIFIED</span>.</td>
            <td class="mono emerald">200 · 4.7s</td>
            <td class="mono tabnum">$0.005000</td>
          </tr>
          <tr>
            <td class="mono"><strong>SN13</strong> Macrocosmos</td>
            <td><span class="pill pill-sky mono">CONTEXT</span></td>
            <td>Decoupled X social spread timeline (<span class="mono">sampleSizeN</span> + earliest posts). 22/24 live in Study G; never alters verdict.</td>
            <td class="mono sky">22/24 Study G</td>
            <td class="mono tabnum">~$0.005</td>
          </tr>
          <tr>
            <td class="mono"><strong>SN19</strong> Blockmachine</td>
            <td><span class="pill pill-sky mono">ANCHOR</span></td>
            <td>Decentralized Finney mainnet RPC (<span class="mono">chain_getHeader</span>) timestamp stamp (<span class="mono">#9,797,787</span>). Automatic fallback.</td>
            <td class="mono emerald">200 · 1.7s</td>
            <td class="mono tabnum emerald">$0.000000</td>
          </tr>
          <tr>
            <td class="mono"><strong>SN28</strong> SayGM</td>
            <td><span class="pill pill-sky mono">AUDIT</span></td>
            <td>Intel TDX TEE adversarial cross-model audit (<span class="mono">deepseek-v4.1-flash</span>): <span class="mono">AGREE / CAVEAT / CONFLICT</span>.</td>
            <td class="mono emerald">200 · 3.7s</td>
            <td class="mono tabnum">$0.000052</td>
          </tr>
          <tr>
            <td class="mono"><strong>SN75</strong> Hippius</td>
            <td><span class="pill pill-ok mono">VAULT</span></td>
            <td>Pure-Node AWS SigV4 S3/IPFS permanent proof archive (exact SHA-256 content-signed <span class="mono">PUT</span>, zero PII).</td>
            <td class="mono emerald">200 · 1.3s</td>
            <td class="mono tabnum">~$0.000001</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="grid-2">
      <div class="card card-emerald" style="padding:14px 18px;">
        <div class="mono emerald" style="font-size:11px; font-weight:700;">ONCHAIN BITTENSOR TESTNET ATTESTATION</div>
        <div style="font-size:14px; color:#F3F2EE; margin-top:4px;">
          <span class="mono">system.remark</span> payload <span class="mono">REFRACT:v1:CLAIM:VERIFIED:...</span> (0 PII) included at block <strong>#8,736,142</strong>, independently read back <strong><span class="emerald">verified: true</span></strong>. Fee: <span class="mono">61,527 RAO</span> (~16,250 txs per 1 test TAO).
        </div>
      </div>
      <div class="card" style="padding:14px 18px;">
        <div class="mono sky" style="font-size:11px; font-weight:700;">0-TOKEN HASH-CHAINED CORPUS LEDGER</div>
        <div style="font-size:14px; color:#F3F2EE; margin-top:4px;">
          Continuous <span class="mono">npm run corpus:sync</span> tracks <strong>424+ official notices</strong> (<span class="mono">BINANCE 160 · OKX 101 · BYBIT 162 · UPBIT 1</span>) in an append-only SHA-256 hash chain for fresh disjoint evaluations.
        </div>
      </div>
    </div>
  </div>

  <div class="footer mono">
    <span>Retiring SN34 BitMind (retires 2027-01-01) &amp; 410-Gone SN4 Targon explicitly excluded</span>
    <span>Slide 04 / 08</span>
  </div>
</section>

<!-- SLIDE 5: EMPIRICAL PROOF STUDY G -->
<section class="slide">
  <div class="prism-top"></div>
  <div class="header">
    <div class="brand"><span class="brand-name mono">REFRACT</span><span class="kicker-muted mono">/ Empirical Verification</span></div>
    <span class="kicker mono">Study G Zero-Amendment: 5 / 5 BARS PASS</span>
  </div>

  <div class="body-area" style="gap:14px;">
    <h2>Zero-amendment holdout proof: Refract v3.5 outperforms equal-input Baseline on every axis.</h2>
    <p class="sub">
      Engine <span class="mono">534b33f</span> locked before execution (Prereg SHA-256 <span class="mono">9dbea631...</span>). 24 strictly disjoint cases (12 real: 8 <span class="mono">PRIMARY_48H</span> + 4 <span class="mono">SECONDARY_14D</span>, 0 backfill; 8 subtle-edit tampers; 4 fabricated rumors). Total run spend: <span class="mono">$0.403031</span> (cap <span class="mono">$1.20</span>).
    </p>

    <div class="card" style="padding: 4px 8px;">
      <table>
        <thead>
          <tr>
            <th style="width:32%;">Preregistered Metric / Bar</th>
            <th style="width:24%;">Refract Engine v3.5</th>
            <th style="width:22%;">Blind PNG Baseline</th>
            <th style="width:22%;">Grade</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Bar 1:</strong> Negative <span class="mono">false-VERIFIED</span> (<span class="mono">n=12</span>)</td>
            <td class="mono emerald tabnum"><strong>0 / 12 (0.0%, UB 24.3%)</strong></td>
            <td class="mono red tabnum">1 / 12 (8.3% quote-bait)</td>
            <td><span class="pill pill-ok mono">PASS · A-G 0/86</span></td>
          </tr>
          <tr>
            <td><strong>Bar 2:</strong> Real-event <span class="mono">false-REFUTED</span> (<span class="mono">n=12</span>)</td>
            <td class="mono emerald tabnum"><strong>0 / 12 (0.0%)</strong></td>
            <td class="mono tabnum">0 / 12 (0.0%)</td>
            <td><span class="pill pill-ok mono">PASS</span></td>
          </tr>
          <tr>
            <td><strong>Bar 3:</strong> Disjoint Real Accuracy (<span class="mono">&lt;=14d</span>)</td>
            <td class="mono emerald tabnum"><strong>11 / 12 (91.7%, doc 12/12)</strong></td>
            <td class="mono tabnum">8 / 12 (66.7%)</td>
            <td><span class="pill pill-ok mono">PASS · +25.0pp</span></td>
          </tr>
          <tr>
            <td><strong>Bar 4:</strong> Subtle-edit <span class="mono">REFUTED</span> Recall (<span class="mono">n=8</span>)</td>
            <td class="mono emerald tabnum"><strong>8 / 8 (100%, right-doc 8/8)</strong></td>
            <td class="mono tabnum">4 / 8 (50.0%)</td>
            <td><span class="pill pill-ok mono">PASS · +50.0pp</span></td>
          </tr>
          <tr>
            <td><strong>Bar 5:</strong> Reliability &amp; Query Health (<span class="mono">n=24</span>)</td>
            <td class="mono emerald tabnum"><strong>0 / 24 ERROR (3 retries)</strong></td>
            <td class="mono tabnum">0 / 24 empty queries</td>
            <td><span class="pill pill-ok mono">PASS</span></td>
          </tr>
          <tr>
            <td><strong>Diagnostic:</strong> Missing-source <span class="mono">UNVERIFIED</span> (<span class="mono">n=4</span>)</td>
            <td class="mono emerald tabnum"><strong>4 / 4 (100.0%)</strong></td>
            <td class="mono red tabnum">2 / 4 (2 false REFUTED)</td>
            <td><span class="pill pill-sky mono">SN64/22 24/24</span></td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="grid-3">
      <div class="card" style="padding:14px 18px;">
        <div class="mono muted" style="font-size:11px;">PER-EXCHANGE REAL ACCURACY</div>
        <div class="mono" style="font-size:14px; margin-top:6px;">BINANCE <span class="emerald">2/2</span> · BYBIT <span class="emerald">8/8</span> · OKX <span class="amber">1/2</span></div>
        <div class="sub" style="font-size:12px; margin-top:4px;">Right-doc URL match 12/12 (single miss failed closed UNVERIFIED).</div>
      </div>
      <div class="card" style="padding:14px 18px;">
        <div class="mono muted" style="font-size:11px;">HARDENED SECURITY &amp; TESTS</div>
        <div class="mono" style="font-size:14px; margin-top:6px;"><span class="emerald">16/16</span> Mutants · <span class="emerald">89/89</span> Unit Tests</div>
        <div class="sub" style="font-size:12px; margin-top:4px;">25 locked claims.json · 0 secret findings · 17/17 offline retest.</div>
      </div>
      <div class="card" style="padding:14px 18px;">
        <div class="mono muted" style="font-size:11px;">CANDID TRANSPARENCY</div>
        <div class="mono" style="font-size:14px; margin-top:6px;">Studies A-F Frozen Verbatim</div>
        <div class="sub" style="font-size:12px; margin-top:4px;">Earlier NOT MET bars (C-F) stay published in app &amp; repo.</div>
      </div>
    </div>
  </div>

  <div class="footer mono">
    <span>7-study cumulative spend: $2.519433 USD · Study G report: docs/BENCHMARK_REPORT_v7_STUDY_G.md</span>
    <span>Slide 05 / 08</span>
  </div>
</section>

<!-- SLIDE 6: UNIT ECONOMICS & PRICING -->
<section class="slide">
  <div class="prism-top"></div>
  <div class="header">
    <div class="brand"><span class="brand-name mono">REFRACT</span><span class="kicker-muted mono">/ Business Model</span></div>
    <span class="kicker-muted mono">Measured Unit Economics</span>
  </div>

  <div class="body-area">
    <h2>Sub-cent marginal cost enables 60-80% gross margin SaaS &amp; API tiers.</h2>

    <div class="grid-4">
      <div class="card">
        <div class="kpi-num mono tabnum emerald">$0.0051</div>
        <div class="kpi-label">Measured 6-subnet text proof<br/>(<span class="mono">CHR/BTC</span> live probe)</div>
      </div>
      <div class="card">
        <div class="kpi-num mono tabnum">$0.0116</div>
        <div class="kpi-label">Measured vision PNG check<br/>(Study G average / req)</div>
      </div>
      <div class="card">
        <div class="kpi-num mono tabnum sky">$0.0000</div>
        <div class="kpi-label">DKIM payout proof + SN19<br/>block anchor + Snapshot replay</div>
      </div>
      <div class="card">
        <div class="kpi-num mono tabnum">61,527</div>
        <div class="kpi-label">RAO per onchain remark<br/>(~16,250 proofs / 1 test TAO)</div>
      </div>
    </div>

    <div class="grid-3">
      <div class="card" style="display:flex; flex-direction:column; gap:12px;">
        <div class="mono muted" style="font-size:12px; font-weight:700;">TIER 1 · COMMUNITY</div>
        <div style="font-size:30px; font-weight:700;" class="mono tabnum">$0 <span style="font-size:14px; color:#8E939E;">/ mo</span></div>
        <div class="list" style="font-size:13px;">
          <div class="list-item"><span class="dot"></span><span>Unlimited zero-key Snapshot replays</span></div>
          <div class="list-item"><span class="dot"></span><span>Unlimited <span class="mono">$0</span> DKIM payout self-proofs</span></div>
          <div class="list-item"><span class="dot"></span><span>3 Turnstile-protected live checks/IP/day</span></div>
          <div class="list-item"><span class="dot"></span><span>BYOK keys bypass platform quotas</span></div>
        </div>
      </div>

      <div class="card card-emerald" style="display:flex; flex-direction:column; gap:12px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span class="mono emerald" style="font-size:12px; font-weight:700;">TIER 2 · PRO MOD BOT</span>
          <span class="pill pill-ok mono">TARGET CORE</span>
        </div>
        <div style="font-size:30px; font-weight:700;" class="mono tabnum">$29 <span style="font-size:14px; color:#A1A5B0;">/ mo</span></div>
        <div class="list" style="font-size:13px;">
          <div class="list-item"><span class="dot"></span><span>Telegram <span class="mono">/verify</span> &amp; Discord Rich Embed bot</span></div>
          <div class="list-item"><span class="dot"></span><span>Up to 1,000 live checks / mo (~$5-$11 COGS)</span></div>
          <div class="list-item"><span class="dot"></span><span>Signed <span class="mono">/proof/[id]</span> + SN75 S3 archive</span></div>
          <div class="list-item"><span class="dot"></span><span>100% atomic Redis budget protection</span></div>
        </div>
      </div>

      <div class="card card-sky" style="display:flex; flex-direction:column; gap:12px;">
        <div class="mono sky" style="font-size:12px; font-weight:700;">TIER 3 · ENTERPRISE API</div>
        <div style="font-size:30px; font-weight:700;" class="mono tabnum">$299 <span style="font-size:14px; color:#A1A5B0;">/ mo</span></div>
        <div class="list" style="font-size:13px;">
          <div class="list-item"><span class="dot dot-sky"></span><span>For media desks, OTC teams &amp; exchanges</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span>Custom primary-source domain allowlists</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span>SLA webhook alerts + onchain attestation</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span>Dedicated audit export &amp; usage metering</span></div>
        </div>
      </div>
    </div>
  </div>

  <div class="footer mono">
    <span>Cost guard live in production: Upstash Redis Lua $25 cap, $8 Judge Reserve, instant kill-switch</span>
    <span>Slide 06 / 08</span>
  </div>
</section>

<!-- SLIDE 7: GTM & MOAT -->
<section class="slide">
  <div class="prism-top"></div>
  <div class="header">
    <div class="brand"><span class="brand-name mono">REFRACT</span><span class="kicker-muted mono">/ Go-To-Market &amp; Moat</span></div>
    <span class="kicker-muted mono">Distribution Built Into Every Proof</span>
  </div>

  <div class="body-area">
    <h2>Every proof card shared on X acquires the next moderator and creator.</h2>

    <div class="grid-2">
      <div class="card" style="display:flex; flex-direction:column; gap:14px;">
        <div class="mono emerald" style="font-size:12px; font-weight:700;">ACQUISITION FLYWHEEL (ZERO AD SPEND)</div>
        <div class="list">
          <div class="list-item"><span class="dot"></span><span><strong>1. Viral Proof Cards on X:</strong> creators post <span class="mono">1200x675</span> DKIM payout receipts and moderators drop <span class="mono">REFUTED</span> cards with QR codes pointing to <span class="mono">/proof/[id]</span>.</span></div>
          <div class="list-item"><span class="dot"></span><span><strong>2. Telegram &amp; Discord Wedge:</strong> <span class="mono">/verify</span> webhook already ships with <span class="mono">timingSafeEqual</span> auth and SSRF-safe Rich Embeds for alpha &amp; exchange groups.</span></div>
          <div class="list-item"><span class="dot"></span><span><strong>3. Zero-Key Conversion:</strong> clicking any shared receipt lands on a fast SSR proof page with 1-click self-check, no wallet or signup needed.</span></div>
          <div class="list-item"><span class="dot"></span><span><strong>4. Public Field-Tests:</strong> founder-led real-world X threads proving authentic payout emails and catching live exchange rumors.</span></div>
        </div>
      </div>

      <div class="card" style="display:flex; flex-direction:column; gap:14px;">
        <div class="mono sky" style="font-size:12px; font-weight:700;">4-LAYER DEFENSIBLE MOAT</div>
        <div class="list">
          <div class="list-item"><span class="dot dot-sky"></span><span><strong>Deterministic Fail-Closed Engine:</strong> 3 pre-REFUTED Evidence Identity Gates (market-class, quote-bait, date cutoff) hardened by 16/16 killed mutants.</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span><strong>Preregistered Benchmark Discipline:</strong> 7 studies (A-G) across 191 total cases with SHA-256 locks and published failure logs.</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span><strong>6-Subnet Bittensor Stack:</strong> independent OCR (SN64), discovery (SN22), spread (SN13), RPC (SN19), TEE audit (SN28), permanent vault (SN75).</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span><strong>Hash-Chained Source Ledger:</strong> growing daily 0-token archive (424+ notices) preventing search lag on breaking exchange events.</span></div>
        </div>
      </div>
    </div>

    <div class="card" style="padding:14px 20px; display:flex; justify-content:space-between; align-items:center;">
      <span class="mono" style="font-size:12px; color:#D7D9DF;">Target Beachhead: Crypto Telegram/Discord moderators · X creators proving payouts · Crypto news desks</span>
      <span class="pill pill-sky mono">NO WALLET REQUIRED TO CHECK</span>
    </div>
  </div>

  <div class="footer mono">
    <span>Built for Track 3: Build with Bittensor Subnets</span>
    <span>Slide 07 / 08</span>
  </div>
</section>

<!-- SLIDE 8: ROADMAP & JUDGE VERIFICATION -->
<section class="slide">
  <div class="prism-top"></div>
  <div class="header">
    <div class="brand"><span class="brand-name mono">REFRACT</span><span class="kicker-muted mono">/ Roadmap &amp; Judge Guide</span></div>
    <span class="kicker mono">Ready to Verify in 60 Seconds</span>
  </div>

  <div class="body-area">
    <h2>Shipped today, built for 2027 commercial scale.</h2>

    <div class="grid-3">
      <div class="card card-emerald">
        <div class="mono emerald" style="font-size:11px; font-weight:700;">SHIPPED TODAY (DEC 2026)</div>
        <div class="list" style="margin-top:10px; font-size:13px;">
          <div class="list-item"><span class="dot"></span><span>6 live-verified Bittensor subnets + Toggle Ablation</span></div>
          <div class="list-item"><span class="dot"></span><span>Study G 5/5 BARS PASS (0/86 A-G false-VERIFIED)</span></div>
          <div class="list-item"><span class="dot"></span><span>Pure-Node RFC 6376 DKIM payout verifier</span></div>
          <div class="list-item"><span class="dot"></span><span>Bittensor Testnet <span class="mono">system.remark</span> + SN75 S3 vault</span></div>
          <div class="list-item"><span class="dot"></span><span>Telegram/Discord bots + 424+ corpus ledger</span></div>
        </div>
      </div>

      <div class="card">
        <div class="mono amber" style="font-size:11px; font-weight:700;">Q1 2027 · DISTRIBUTION</div>
        <div class="list" style="margin-top:10px; font-size:13px;">
          <div class="list-item"><span class="dot dot-amber"></span><span>Self-serve Stripe billing for Pro Mod Bots</span></div>
          <div class="list-item"><span class="dot dot-amber"></span><span>Browser extension for 1-click X screenshot badge</span></div>
          <div class="list-item"><span class="dot dot-amber"></span><span>Bittensor Mainnet attestation &amp; multi-sig anchor</span></div>
          <div class="list-item"><span class="dot dot-amber"></span><span>Coinbase, Kraken, Bithumb, CFTC direct feeds</span></div>
        </div>
      </div>

      <div class="card">
        <div class="mono sky" style="font-size:11px; font-weight:700;">Q2 2027 · ZKTLS &amp; SCALE</div>
        <div class="list" style="margin-top:10px; font-size:13px;">
          <div class="list-item"><span class="dot dot-sky"></span><span>zkTLS balance &amp; exchange PnL proofs (no email needed)</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span>Public proof registry &amp; domain reputation API</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span>Regional language packs (KR, CN, JP, VN notices)</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span>Enterprise webhook SLA &amp; compliance exports</span></div>
        </div>
      </div>
    </div>

    <div class="card card-emerald" style="padding:18px 22px;">
      <div class="mono emerald" style="font-size:12px; font-weight:700; margin-bottom:10px;">60-SECOND JUDGE VERIFICATION CHECKLIST</div>
      <div class="grid-2 mono" style="font-size:12px; gap:10px 24px; color:#E4E6EB;">
        <div>1. Live App ($0 Replay): <span class="emerald">refract-dusky.vercel.app/?source=snapshot</span></div>
        <div>2. Public Repo: <span class="emerald">github.com/thangvmt/refract</span></div>
        <div>3. Offline Retest: <span class="sky">npm run verify:retest</span> (17/17, 0 calls)</div>
        <div>4. Security Gate: <span class="sky">npm run test:mutation</span> (16/16 killed)</div>
        <div>5. Onchain TX: <span class="emerald">taostats.io/extrinsic/0x693d...3807?network=test</span></div>
        <div>6. Claims Audit: <span class="sky">npm run verify:claims</span> (25 locked claims)</div>
      </div>
    </div>
  </div>

  <div class="footer mono">
    <span>Tat Thang · Telegram @thangtat · vumanhtatthang@gmail.com · Track 3: Build with Bittensor Subnets</span>
    <span>Slide 08 / 08</span>
  </div>
</section>

</body>
</html>
`;

async function main() {
  const outPdf = path.join(process.cwd(), "docs", "REFRACT_PITCH_DECK.pdf");
  const shotsDir = path.join(process.cwd(), "probe-output", "pitch-slides");
  fs.mkdirSync(path.dirname(outPdf), { recursive: true });
  fs.mkdirSync(shotsDir, { recursive: true });

  const executablePath = findBrowserExecutable();
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
  });

  try {
    const context = await browser.newContext({
      viewport: { width: SLIDE_W, height: SLIDE_H },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await page.setContent(HTML, { waitUntil: "load" });
    await page.waitForTimeout(300);

    // Save preview PNGs for visual inspection
    const slides = page.locator("section.slide");
    const count = await slides.count();
    for (let i = 0; i < count; i++) {
      const idx = String(i + 1).padStart(2, "0");
      await slides.nth(i).screenshot({
        path: path.join(shotsDir, `slide-${idx}.png`),
      });
    }

    await page.pdf({
      path: outPdf,
      width: `${SLIDE_W}px`,
      height: `${SLIDE_H}px`,
      printBackground: true,
      margin: { top: "0", right: "0", bottom: "0", left: "0" },
      preferCSSPageSize: true,
    });

    const stat = fs.statSync(outPdf);
    console.log(
      JSON.stringify(
        {
          status: "PASS",
          pdfPath: outPdf,
          bytes: stat.size,
          slides: count,
          shotsDir,
        },
        null,
        2
      )
    );
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
