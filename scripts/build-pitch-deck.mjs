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

const FLAGSHIP_ID = "89167df33e7d";
const FLAGSHIP_URL = `https://refract-dusky.vercel.app/proof/${FLAGSHIP_ID}`;
const FLAGSHIP_ONCHAIN_URL = `https://refract-dusky.vercel.app/api/proof/${FLAGSHIP_ID}/verify-onchain`;
const REFUTED_ID = "eca7aba5d9db";
const REFUTED_URL = `https://refract-dusky.vercel.app/proof/${REFUTED_ID}`;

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
  a { color: inherit; text-decoration: none; }
  a.ulink { text-decoration: underline; text-underline-offset: 3px; }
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
    font-size: 31px; line-height: 1.15; font-weight: 700; letter-spacing: -0.02em; color: #F3F2EE;
  }
  .lead { font-size: 18px; line-height: 1.45; color: #B4B8C2; max-width: 860px; }
  .sub { font-size: 13px; line-height: 1.45; color: #A1A5B0; }
  .card {
    background: #101216;
    border: 1px solid rgba(255,255,255,0.11);
    border-radius: 8px;
    padding: 18px 20px;
  }
  .card-emerald { border-color: rgba(46,160,111,0.42); background: rgba(46,160,111,0.06); }
  .card-sky { border-color: rgba(56,189,248,0.4); background: rgba(56,189,248,0.05); }
  .kpi-num { font-size: 31px; font-weight: 700; letter-spacing: -0.02em; color: #F3F2EE; }
  .kpi-label { font-size: 12px; color: #8E939E; margin-top: 6px; line-height: 1.35; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
  .grid-3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 18px; }
  .grid-4 { display: grid; grid-template-columns: 1fr 1fr 1fr 1fr; gap: 16px; }
  .emerald { color: #6EE7B7; }
  .red { color: #FCA5A5; }
  .sky { color: #7DD3FC; }
  .amber { color: #FCD34D; }
  .muted { color: #8E939E; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th {
    text-align: left; padding: 8px 11px;
    background: #07090D; color: #A1A5B0; font-weight: 600;
    border-bottom: 1px solid rgba(255,255,255,0.12);
    font-size: 11px; letter-spacing: 0.06em; text-transform: uppercase;
  }
  td {
    padding: 8px 11px; border-bottom: 1px solid rgba(255,255,255,0.07);
    color: #E4E6EB; vertical-align: top; line-height: 1.36;
  }
  tr:last-child td { border-bottom: none; }
  .pill {
    display: inline-block; padding: 2px 7px; border-radius: 4px;
    font-size: 10.5px; font-weight: 700; letter-spacing: 0.04em;
  }
  .pill-ok { background: rgba(46,160,111,0.15); border: 1px solid rgba(46,160,111,0.45); color: #6EE7B7; }
  .pill-sky { background: rgba(56,189,248,0.12); border: 1px solid rgba(56,189,248,0.4); color: #7DD3FC; }
  .footer {
    display: flex; align-items: center; justify-content: space-between;
    border-top: 1px solid rgba(255,255,255,0.09);
    padding-top: 12px; font-size: 11px; color: #8E939E;
  }
  .body-area { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: 16px; padding: 12px 0; }
  .hatch {
    text-decoration: line-through; text-decoration-color: #E5484D; text-decoration-thickness: 2px;
    background: repeating-linear-gradient(-45deg, rgba(229,72,77,0.18), rgba(229,72,77,0.18) 4px, transparent 4px, transparent 8px);
    padding: 0 5px; border-radius: 3px; color: #FCA5A5;
  }
  .list { display: flex; flex-direction: column; gap: 9px; font-size: 13.5px; color: #D7D9DF; line-height: 1.38; }
  .list-item { display: flex; gap: 9px; align-items: flex-start; }
  .dot { width: 7px; height: 7px; border-radius: 99px; margin-top: 5px; flex-shrink: 0; background: #2EA06F; }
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

  <div class="body-area" style="gap: 24px;">
    <div style="display:flex; flex-direction:column; gap:14px;">
      <div class="kicker-muted mono">Verifiable Primary-Source Proof Engine on Bittensor</div>
      <h1>Cryptographic Truth for<br/>Viral Crypto Screenshots.</h1>
      <p class="lead">
        Refract compares exchange-listing, delisting, and regulator screenshots against allowlisted official primary notices deterministically, verifies payout emails with pure-Node RFC 6376 DKIM, and anchors self-verifying receipts across 4 live core Bittensor subnets (plus optional SN13 social context) and Testnet onchain remarks.
      </p>
    </div>

    <div class="prism-seam"></div>

    <div class="grid-4">
      <div class="card card-emerald">
        <div class="kpi-num mono tabnum emerald">4 + 1</div>
        <div class="kpi-label">Live core subnets on every proof + optional SN13 context<br/><span class="mono">SN64 · 28 · 22 · 19 (+13)</span></div>
      </div>
      <div class="card">
        <div class="kpi-num mono tabnum">0 / 86</div>
        <div class="kpi-label">Negative-control <span class="mono">false-VERIFIED</span><br/>(A-G; 1 Study G label erratum)</div>
      </div>
      <div class="card card-emerald">
        <div class="kpi-num mono tabnum emerald">48 / 48</div>
        <div class="kpi-label">Security mutants killed (<span class="mono">v4.0.4</span>)<br/><span class="mono">125 tests · 17/17 retest</span></div>
      </div>
      <div class="card card-sky">
        <div class="kpi-num mono tabnum sky">#8,794,568</div>
        <div class="kpi-label">Testnet <span class="mono">system.remark</span> live read-back<br/><span class="mono">verified: true</span> on <span class="mono">/verify-onchain</span></div>
      </div>
    </div>
  </div>

  <div class="footer mono">
    <span><a class="ulink" href="https://refract-dusky.vercel.app/?source=snapshot">refract-dusky.vercel.app/?source=snapshot</a> · <a class="ulink" href="https://github.com/thangvmt/refract">github.com/thangvmt/refract</a></span>
    <span>Tat Thang (TG @thangtat · X @tatthang) · Slide 01 / 08</span>
  </div>
</section>

<!-- SLIDE 2: PROBLEM & COMPARISON -->
<section class="slide">
  <div class="prism-top"></div>
  <div class="header">
    <div class="brand"><span class="brand-name mono">REFRACT</span><span class="kicker-muted mono">/ Problem &amp; Positioning</span></div>
    <span class="kicker-muted mono">Deterministic Proof vs Probabilistic Chat</span>
  </div>

  <div class="body-area">
    <h2>One edited screenshot moves markets in seconds.<br/>Free-form AI replies are not verifiable proof.</h2>
    <p class="sub" style="max-width:980px;">
      Traders, moderators, and creator-payout audiences face two daily F12 attacks: inflated exchange/regulator screenshots (for example, turning <span class="mono">CHR/BTC</span> into <span class="hatch">ALL SPOT PAIRS</span>) and forged X/Stripe payout screenshots. Probabilistic chatbots have no primary-domain gate, no signed receipt, and measurable false-verification risk under quote-bait tampering.
    </p>

    <div class="card" style="padding: 6px 8px;">
      <table>
        <thead>
          <tr>
            <th style="width:22%;">Dimension</th>
            <th style="width:36%;">Blind Single-LLM Baseline (Qwen)</th>
            <th style="width:42%;">Refract Deterministic Proof Engine</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Verdict Logic</strong></td>
            <td class="red">Probabilistic prose; vulnerable to scope inflation &amp; date shifts.</td>
            <td class="emerald">Deterministic field-by-field comparator (<span class="mono">ALL_SPOT != CHR/BTC</span>).</td>
          </tr>
          <tr>
            <td><strong>Quote-Bait Safety</strong></td>
            <td class="red">Leaked <span class="mono">8.3%</span> <span class="mono">false-VERIFIED</span> in Study B &amp; Study G (1/12 each).</td>
            <td class="emerald"><span class="mono">0 / 86 (0.0%)</span> neg-control <span class="mono">false-VERIFIED</span> (A-G; Study G erratum disclosed).</td>
          </tr>
          <tr>
            <td><strong>Source Hygiene</strong></td>
            <td>Unconstrained web hits including secondary news mirrors.</td>
            <td>Strict primary-domain allowlist; SN13 social spread isolated from verdict.</td>
          </tr>
          <tr>
            <td><strong>Shareable Artifact</strong></td>
            <td>Transient response that cannot be independently audited later.</td>
            <td>HMAC-signed <span class="mono">/proof/[id]</span>, Testnet <span class="mono">system.remark</span> &amp; SN19 RPC self-check.</td>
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
    <span>Note: Benchmark comparison uses our controlled Blind Single-LLM Baseline (Qwen), not @grok.</span>
    <span>Slide 02 / 08</span>
  </div>
</section>

<!-- SLIDE 3: DUAL PROOF ENGINE PRODUCT -->
<section class="slide">
  <div class="prism-top"></div>
  <div class="header">
    <div class="brand"><span class="brand-name mono">REFRACT</span><span class="kicker-muted mono">/ Product Experience</span></div>
    <span class="kicker-muted mono">Optical Bench v4 · Self-Verifying Receipts</span>
  </div>

  <div class="body-area">
    <h2>Two cryptographic engines inside one clean workspace.</h2>
    <div class="grid-2">
      <div class="card card-emerald" style="display:flex; flex-direction:column; gap:13px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span class="mono emerald" style="font-size:12.5px; font-weight:700;">ENGINE 01 · VERIFY SCREENSHOT</span>
          <span class="pill pill-ok mono">LIVE + $0 REPLAY</span>
        </div>
        <div style="font-size:19px; font-weight:700;">Exchange &amp; Regulator Fact-Check</div>
        <div class="list">
          <div class="list-item"><span class="dot"></span><span>Upload PNG/JPEG/WebP, paste image (<span class="mono">Ctrl+V</span>), or type claim text.</span></div>
          <div class="list-item"><span class="dot"></span><span>Extracts 6 fields (<span class="mono">exchange, asset, pair, scope, action, date</span>) with v3.6 multi-date per-pair binding and asymmetric spot/perp guards.</span></div>
          <div class="list-item"><span class="dot"></span><span><strong>Inline Decision-Flip:</strong> 1-click toggle between authentic <span class="mono">CHR/BTC</span> (<span class="emerald">VERIFIED</span>) and F12 <span class="mono">ALL_SPOT</span> (<span class="red">REFUTED</span>) above the fold (<span class="mono">356px</span>).</span></div>
          <div class="list-item"><span class="dot"></span><span><strong>Self-Verifying Proof Page:</strong> visitors run live Testnet RPC + SN19 block-hash read-backs with 1 click (0 auth, 0 wallet).</span></div>
        </div>
        <div class="mono muted" style="font-size:11px; border-top:1px solid rgba(255,255,255,0.09); padding-top:9px;">
          Outputs: Signed /proof/[id] · 1200x675 QR Card · Telegram/Discord Bots
        </div>
      </div>

      <div class="card card-sky" style="display:flex; flex-direction:column; gap:13px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span class="mono sky" style="font-size:12.5px; font-weight:700;">ENGINE 02 · PROVE MY PAYOUT</span>
          <span class="pill pill-sky mono">$0 CRYPTO RSA</span>
        </div>
        <div style="font-size:19px; font-weight:700;">Zero-Retention DKIM Self-Proof</div>
        <div class="list">
          <div class="list-item"><span class="dot dot-sky"></span><span>Supports X Creator Revenue Share (<span class="mono">x.com</span>), Stripe, Binance, OKX, Bybit, Coinbase, Kraken, Upbit, and PayPal <span class="mono">.eml</span> files.</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span>Verifies <span class="mono">bh=</span> SHA-256 body hash and live DNS <span class="mono">_domainkey</span> RSA signature in memory, rejects <span class="mono">l=</span> partial-body attacks.</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span><strong>1-Char F12 Catch:</strong> changing <span class="mono">$1,240.00</span> to <span class="hatch">$12,400.00</span> breaks cryptographic signature immediately (<span class="mono">DKIM_BODY_HASH_MISMATCH</span>).</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span>Auto-redacts recipient email PII and discards raw <span class="mono">.eml</span> instantly after verification.</span></div>
        </div>
        <div class="mono muted" style="font-size:11px; border-top:1px solid rgba(255,255,255,0.09); padding-top:9px;">
          Honest claim boundary: proves signed email content, not bank settlement
        </div>
      </div>
    </div>

    <div class="card" style="display:flex; justify-content:space-between; align-items:center; padding:13px 20px;">
      <div class="mono" style="font-size:12px; color:#D7D9DF;">
        Verified Quality: <span class="emerald">0 Impeccable anti-patterns</span> (5 routes) · Mobile <span class="mono">390x844</span> clean on <span class="mono">/</span> &amp; <span class="mono">/proof/[id]</span> · MIT License
      </div>
      <span class="pill pill-ok mono">ZERO-KEY SNAPSHOT + JUDGE $8 POOL</span>
    </div>
  </div>

  <div class="footer mono">
    <span>Built for moderators, traders, creators, and exchanges needing auditable receipts</span>
    <span>Slide 03 / 08</span>
  </div>
</section>

<!-- SLIDE 4: 4+1 SUBNET ARCHITECTURE -->
<section class="slide">
  <div class="prism-top"></div>
  <div class="header">
    <div class="brand"><span class="brand-name mono">REFRACT</span><span class="kicker-muted mono">/ Bittensor Architecture</span></div>
    <span class="kicker mono">Flagship ${FLAGSHIP_ID}: 4 Core + SN13 Live</span>
  </div>

  <div class="body-area" style="gap:13px;">
    <h2>Provenance-first + dual-subnet blind verbatim quote grounding.</h2>

    <div class="card" style="padding: 4px 8px;">
      <table>
        <thead>
          <tr>
            <th style="width:18%;">Subnet</th>
            <th style="width:14%;">Layer</th>
            <th style="width:39%;">Observable Production Role</th>
            <th style="width:15%;">Proof ${FLAGSHIP_ID}</th>
            <th style="width:14%;">Cost / Call</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td class="mono"><strong>SN64</strong> Chutes</td>
            <td><span class="pill pill-ok mono">VERDICT</span></td>
            <td>Vision OCR + blind semantic adjudicator (<span class="mono">Qwen4-35B-A3B-TEE</span>). Must cite exact verbatim substring in official doc.</td>
            <td class="mono emerald">200 · LIVE</td>
            <td class="mono tabnum">~$0.0001</td>
          </tr>
          <tr>
            <td class="mono"><strong>SN28</strong> SayGM</td>
            <td><span class="pill pill-ok mono">VERDICT</span></td>
            <td>Independent <strong>blind</strong> consensus model (<span class="mono">deepseek-v4.1-flash</span>, <span class="mono">max_tokens: 1200</span>). Both SN64 &amp; SN28 must match verbatim quote.</td>
            <td class="mono emerald">200 · AGREE</td>
            <td class="mono tabnum">~$0.0001</td>
          </tr>
          <tr>
            <td class="mono"><strong>SN22</strong> Desearch</td>
            <td><span class="pill pill-ok mono">DISCOVERY</span></td>
            <td>Allowlisted primary-source discovery running parallel with direct exchange feeds. Off = <span class="mono">UNVERIFIED</span>.</td>
            <td class="mono emerald">200 · LIVE</td>
            <td class="mono tabnum">$0.005000</td>
          </tr>
          <tr>
            <td class="mono"><strong>SN19</strong> Blockmachine</td>
            <td><span class="pill pill-sky mono">ANCHOR</span></td>
            <td>Finney mainnet RPC timestamp stamp (<span class="mono">#9,855,086</span>) + live hash read-back on <span class="mono">/verify-onchain</span>.</td>
            <td class="mono emerald">200 · 74ms</td>
            <td class="mono tabnum emerald">$0.000000</td>
          </tr>
          <tr>
            <td class="mono"><strong>SN13</strong> Macrocosmos</td>
            <td><span class="pill pill-sky mono">OPTIONAL</span></td>
            <td>Decoupled X social spread context (enabled on Judge/BYOK runs; skipped on public pool, never alters verdict).</td>
            <td class="mono emerald">200 · LIVE</td>
            <td class="mono tabnum">$0.005000</td>
          </tr>
          <tr>
            <td class="mono"><strong>SN75</strong> Hippius</td>
            <td><span class="pill mono" style="border:1px solid rgba(255,255,255,0.22); color:#A1A5B0;">ADAPTER</span></td>
            <td>Optional self-hosted SigV4 S3 archive adapter (code &amp; unit tests preserved; disabled on public demo since Jan 2027).</td>
            <td class="mono muted">OFF (self-host)</td>
            <td class="mono tabnum muted">optional</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="grid-2">
      <div class="card card-emerald" style="padding:13px 18px;">
        <div class="mono emerald" style="font-size:11px; font-weight:700;">SELF-VERIFYING ONCHAIN ATTESTATION (PUBLIC, 0 AUTH)</div>
        <div style="font-size:13px; color:#F3F2EE; margin-top:4px; line-height:1.4;">
          Block <strong>#8,794,568</strong> (<span class="mono">system.remark</span>, 0 personal PII) verified live via Testnet RPC (<span class="mono">verified: true</span>) + SN19 read-back (<span class="mono">#9,855,086</span>, <span class="mono">verified: true</span>).
        </div>
      </div>
      <div class="card" style="padding:13px 18px;">
        <div class="mono sky" style="font-size:11px; font-weight:700;">0-TOKEN HASH-CHAINED CORPUS LEDGER</div>
        <div style="font-size:13px; color:#F3F2EE; margin-top:4px; line-height:1.4;">
          Continuous <span class="mono">npm run corpus:sync</span> tracks <strong>425 official notices</strong> (<span class="mono">BINANCE 160 · OKX 101 · BYBIT 163 · UPBIT 1</span>) in an append-only SHA-256 chain.
        </div>
      </div>
    </div>
  </div>

  <div class="footer mono">
    <span>Public Pool runs 4 live core subnets (SN64/28/22/19); Judge/BYOK adds SN13 · <a class="ulink" href="${FLAGSHIP_URL}">Open proof ${FLAGSHIP_ID}</a></span>
    <span>Slide 04 / 08</span>
  </div>
</section>

<!-- SLIDE 5: EMPIRICAL PROOF STUDY G -->
<section class="slide">
  <div class="prism-top"></div>
  <div class="header">
    <div class="brand"><span class="brand-name mono">REFRACT</span><span class="kicker-muted mono">/ Empirical Verification</span></div>
    <span class="kicker mono">Study G (3-Subnet v3.5): 5 / 5 BARS PASS</span>
  </div>

  <div class="body-area" style="gap:12px;">
    <h2>Zero-amendment holdout: higher accuracy &amp; tamper recall with candid trade-offs.</h2>
    <p class="sub">
      Locked <strong>3-subnet Engine v3.5 (<span class="mono">534b33f</span>)</strong> before execution (Prereg SHA-256 <span class="mono">9dbea631...</span>; <span class="mono">edef2ed/v3.6</span> added SN19/28/75 after Study G). 24 disjoint cases (<span class="mono">8 PRIMARY_48H + 4 SECONDARY_14D</span>, 8 edits, 4 rumors). Spend: <span class="mono">$0.278594</span> Refract vs <span class="mono">$0.124437</span> Baseline.
    </p>

    <div class="card" style="padding: 4px 8px;">
      <table>
        <thead>
          <tr>
            <th style="width:31%;">Preregistered Metric / Bar</th>
            <th style="width:24%;">Refract v3.5 (3 Subnets)</th>
            <th style="width:23%;">Blind Baseline (Qwen)</th>
            <th style="width:22%;">Grade / Caveat</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td><strong>Bar 1:</strong> Negative <span class="mono">false-VERIFIED</span> (<span class="mono">n=12</span>)</td>
            <td class="mono emerald tabnum"><strong>0 / 12 (0.0%, UB 24.3%)</strong></td>
            <td class="mono red tabnum">1 / 12 (8.3% quote-bait)</td>
            <td><span class="pill pill-ok mono">PASS · A-G 0/86 NEG</span></td>
          </tr>
          <tr>
            <td><strong>Bar 2:</strong> Real-event <span class="mono">false-REFUTED</span> (<span class="mono">n=12</span>)</td>
            <td class="mono tabnum"><strong>0 / 12 (0.0%)</strong></td>
            <td class="mono tabnum">0 / 12 (0.0%)</td>
            <td><span class="pill pill-ok mono">PASS (TIED)</span></td>
          </tr>
          <tr>
            <td><strong>Bar 3:</strong> Disjoint Real Accuracy (<span class="mono">&lt;=14d</span>)</td>
            <td class="mono emerald tabnum"><strong>11 / 12 (91.7%, doc 12/12)</strong></td>
            <td class="mono tabnum">8 / 12 (66.7%)</td>
            <td><span class="pill pill-ok mono">PASS (CI OVERLAP)</span></td>
          </tr>
          <tr>
            <td><strong>Bar 4:</strong> Subtle-edit <span class="mono">REFUTED</span> Recall (<span class="mono">n=8</span>)</td>
            <td class="mono emerald tabnum"><strong>8 / 8 (100%, right-doc 8/8)</strong></td>
            <td class="mono tabnum">4 / 8 (50.0%)</td>
            <td><span class="pill pill-ok mono">PASS · +50.0pp</span></td>
          </tr>
          <tr>
            <td><strong>Bar 5:</strong> Reliability &amp; Queries (<span class="mono">n=24</span>)</td>
            <td class="mono emerald tabnum"><strong>0 / 24 ERROR (10.7s p50)</strong></td>
            <td class="mono tabnum">0 / 24 empty (9.4s p50)</td>
            <td><span class="pill pill-ok mono">PASS (SLOWER)</span></td>
          </tr>
          <tr>
            <td><strong>Diagnostic:</strong> Missing-source <span class="mono">UNVERIFIED</span></td>
            <td class="mono emerald tabnum"><strong>4 / 4 (100.0%)</strong></td>
            <td class="mono red tabnum">2 / 4 (2 false REFUTED)</td>
            <td><span class="pill pill-sky mono">SN64/22 24/24</span></td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="grid-3">
      <div class="card" style="padding:12px 16px;">
        <div class="mono amber" style="font-size:10.5px; font-weight:700;">POST-AUDIT ERRATUM (REPORT SEC 6)</div>
        <div class="sub" style="font-size:11.5px; margin-top:4px;"><span class="mono">ev_v7_02_okx</span> has 2 dates (Jan 4 USDC/EUR, Jan 7 USDT); fixed in v3.6 with per-pair binding + mutant <span class="mono">M17</span>.</div>
      </div>
      <div class="card" style="padding:12px 16px;">
        <div class="mono muted" style="font-size:10.5px; font-weight:700;">BASELINE &amp; SAMPLE DISCLOSURE</div>
        <div class="sub" style="font-size:11.5px; margin-top:4px;">4/24 baseline rows unparseable (8/9 parseable real). 95% CIs overlap (64.6-98.5% vs 39.1-86.2%).</div>
      </div>
      <div class="card" style="padding:12px 16px;">
        <div class="mono emerald" style="font-size:10.5px; font-weight:700;">HARDENED v4.0.4 SECURITY GATES</div>
        <div class="sub" style="font-size:11.5px; margin-top:4px;"><strong>48/48</strong> Mutants killed · <strong>125/125</strong> Unit tests · <strong>17/17</strong> offline retest · Studies A-G frozen verbatim.</div>
      </div>
    </div>
  </div>

  <div class="footer mono">
    <span>7-study metered spend: $2.519433 (Study A $0.602744 metered; $0.750 incl. initial probes)</span>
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
    <h2>About 1.0-1.2 cents per check supports illustrative 60-80% gross-margin tiers.</h2>

    <div class="grid-4">
      <div class="card">
        <div class="kpi-num mono tabnum emerald">$0.0102</div>
        <div class="kpi-label">Measured 4+1 live proof<br/>(Proof <span class="mono">${FLAGSHIP_ID}</span>, incl. SN13)</div>
      </div>
      <div class="card">
        <div class="kpi-num mono tabnum">$0.0116</div>
        <div class="kpi-label">Measured vision PNG check<br/>(Study G 3-subnet avg / req)</div>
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
      <div class="card" style="display:flex; flex-direction:column; gap:11px;">
        <div class="mono muted" style="font-size:12px; font-weight:700;">TIER 1 · COMMUNITY</div>
        <div style="font-size:30px; font-weight:700;" class="mono tabnum">$0 <span style="font-size:14px; color:#8E939E;">/ mo</span></div>
        <div class="list" style="font-size:13px;">
          <div class="list-item"><span class="dot"></span><span>Unlimited zero-key Snapshot replays</span></div>
          <div class="list-item"><span class="dot"></span><span>Unlimited <span class="mono">$0</span> DKIM payout self-proofs</span></div>
          <div class="list-item"><span class="dot"></span><span>3 Turnstile-protected live checks/IP/day</span></div>
          <div class="list-item"><span class="dot"></span><span>BYOK keys bypass platform quotas</span></div>
        </div>
      </div>

      <div class="card card-emerald" style="display:flex; flex-direction:column; gap:11px;">
        <div style="display:flex; justify-content:space-between; align-items:center;">
          <span class="mono emerald" style="font-size:12px; font-weight:700;">TIER 2 · PRO MOD BOT</span>
          <span class="pill pill-ok mono">TARGET CORE</span>
        </div>
        <div style="font-size:30px; font-weight:700;" class="mono tabnum">$29 <span style="font-size:14px; color:#A1A5B0;">/ mo</span></div>
        <div class="list" style="font-size:13px;">
          <div class="list-item"><span class="dot"></span><span>Telegram <span class="mono">/verify</span> &amp; Discord Rich Embed bot</span></div>
          <div class="list-item"><span class="dot"></span><span>Up to 1,000 live checks / mo (~$5-$12 COGS)</span></div>
          <div class="list-item"><span class="dot"></span><span>Signed <span class="mono">/proof/[id]</span> + Testnet <span class="mono">system.remark</span></span></div>
          <div class="list-item"><span class="dot"></span><span>100% atomic Redis budget protection</span></div>
        </div>
      </div>

      <div class="card card-sky" style="display:flex; flex-direction:column; gap:11px;">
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
    <span>Illustrative pre-infra/support gross margins (e.g. 1,000 PNGs ~$11.60 COGS vs $29 tier)</span>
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
    <h2>Hypothesis under test: shareable proof cards turn readers into moderators.</h2>

    <div class="grid-2">
      <div class="card" style="display:flex; flex-direction:column; gap:13px;">
        <div class="mono emerald" style="font-size:12px; font-weight:700;">PLANNED ACQUISITION FLYWHEEL (PRE-LAUNCH)</div>
        <div class="list">
          <div class="list-item"><span class="dot"></span><span><strong>1. Viral Proof Cards on X:</strong> creators post <span class="mono">1200x675</span> DKIM payout receipts and moderators drop <span class="mono">REFUTED</span> cards with QR codes pointing to <span class="mono">/proof/[id]</span>.</span></div>
          <div class="list-item"><span class="dot"></span><span><strong>2. Telegram &amp; Discord Wedge:</strong> <span class="mono">/verify</span> webhook already ships with <span class="mono">timingSafeEqual</span> auth and SSRF-safe Rich Embeds for alpha groups.</span></div>
          <div class="list-item"><span class="dot"></span><span><strong>3. Zero-Key Conversion:</strong> clicking any shared receipt lands on a fast SSR proof page with 1-click self-verification, no wallet or signup needed.</span></div>
          <div class="list-item"><span class="dot"></span><span><strong>4. Next Milestone (Jan 2027):</strong> public founder field-test + 3-5 external moderator pilots measuring decision accuracy &amp; repeat usage.</span></div>
        </div>
      </div>

      <div class="card" style="display:flex; flex-direction:column; gap:13px;">
        <div class="mono sky" style="font-size:12px; font-weight:700;">4-LAYER DEFENSIBLE MOAT</div>
        <div class="list">
          <div class="list-item"><span class="dot dot-sky"></span><span><strong>Deterministic Fail-Closed Engine + Dual-Subnet Veto:</strong> 3 pre-REFUTED Identity Gates + <span class="mono">v4.0.4</span> wrong-source guard &amp; verbatim quote consensus (48/48 killed mutants).</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span><strong>Preregistered Benchmark Discipline:</strong> 7 studies (A-G: 176 eval/control + 15 tune cases) with SHA-256 locks and published errata.</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span><strong>4+1 Bittensor Stack:</strong> OCR &amp; blind adjudicator (SN64), blind consensus (SN28), discovery (SN22), RPC (SN19), optional spread (SN13).</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span><strong>Hash-Chained Source Ledger:</strong> growing daily 0-token archive (425 notices) preventing search lag on breaking exchange events.</span></div>
        </div>
      </div>
    </div>

    <div class="card" style="padding:13px 20px; display:flex; justify-content:space-between; align-items:center;">
      <span class="mono" style="font-size:12px; color:#D7D9DF;">Target Beachhead: Crypto Telegram/Discord moderators · X creators proving payouts · Crypto news desks</span>
      <span class="pill pill-sky mono">NO WALLET REQUIRED TO CHECK</span>
    </div>
  </div>

  <div class="footer mono">
    <span>Community moderator pilots are planned next (zero fabricated traction claims)</span>
    <span>Slide 07 / 08</span>
  </div>
</section>

<!-- SLIDE 8: ROADMAP & JUDGE VERIFICATION -->
<section class="slide">
  <div class="prism-top"></div>
  <div class="header">
    <div class="brand"><span class="brand-name mono">REFRACT</span><span class="kicker-muted mono">/ Roadmap &amp; Judge Guide</span></div>
    <span class="kicker mono">Click Any Link to Verify Live</span>
  </div>

  <div class="body-area">
    <h2>Shipped today, built for 2027 commercial scale.</h2>

    <div class="grid-3">
      <div class="card card-emerald">
        <div class="mono emerald" style="font-size:11px; font-weight:700;">SHIPPED TODAY (JAN 2027)</div>
        <div class="list" style="margin-top:10px; font-size:13px;">
          <div class="list-item"><span class="dot"></span><span>4 live core subnets + optional SN13 on <span class="mono">${FLAGSHIP_ID}</span></span></div>
          <div class="list-item"><span class="dot"></span><span>Study G 5/5 PASS + <span class="mono">v4.0.4</span> Dual-Subnet quote grounding (48/48 mutants · 125 tests)</span></div>
          <div class="list-item"><span class="dot"></span><span>Public <span class="mono">/verify-onchain</span> + Redis-locked <span class="mono">/anchor</span> retry</span></div>
          <div class="list-item"><span class="dot"></span><span>RFC 6376 DKIM payout verifier + MIT License</span></div>
          <div class="list-item"><span class="dot"></span><span>Telegram/Discord bots + 425-notice ledger</span></div>
        </div>
      </div>

      <div class="card">
        <div class="mono amber" style="font-size:11px; font-weight:700;">Q1 2027 · DISTRIBUTION</div>
        <div class="list" style="margin-top:10px; font-size:13px;">
          <div class="list-item"><span class="dot dot-amber"></span><span>3-5 external moderator pilots &amp; Stripe billing</span></div>
          <div class="list-item"><span class="dot dot-amber"></span><span>Browser extension for 1-click X screenshot badge</span></div>
          <div class="list-item"><span class="dot dot-amber"></span><span>Bittensor Mainnet attestation &amp; multi-sig anchor</span></div>
          <div class="list-item"><span class="dot dot-amber"></span><span>Coinbase, Kraken, Bithumb, CFTC direct feeds</span></div>
        </div>
      </div>

      <div class="card">
        <div class="mono sky" style="font-size:11px; font-weight:700;">Q2 2027 · ZKTLS &amp; SCALE</div>
        <div class="list" style="margin-top:10px; font-size:13px;">
          <div class="list-item"><span class="dot dot-sky"></span><span>zkTLS balance &amp; exchange PnL proofs</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span>Public proof registry &amp; domain reputation API</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span>Regional language packs (KR, CN, JP, VN notices)</span></div>
          <div class="list-item"><span class="dot dot-sky"></span><span>Enterprise webhook SLA &amp; compliance exports</span></div>
        </div>
      </div>
    </div>

    <div class="card card-emerald" style="padding:16px 22px;">
      <div class="mono emerald" style="font-size:12px; font-weight:700; margin-bottom:10px;">CLICKABLE 60-SECOND JUDGE VERIFICATION LINKS</div>
      <div class="grid-2 mono" style="font-size:11.5px; gap:10px 20px; color:#E4E6EB;">
        <div>1. Live App: <a class="ulink emerald" href="https://refract-dusky.vercel.app/?source=snapshot">refract-dusky.vercel.app/?source=snapshot</a></div>
        <div>2. GitHub (MIT): <a class="ulink emerald" href="https://github.com/thangvmt/refract">github.com/thangvmt/refract</a></div>
        <div>3. Flagship VERIFIED Proof: <a class="ulink emerald" href="${FLAGSHIP_URL}">refract-dusky.vercel.app/proof/${FLAGSHIP_ID}</a></div>
        <div>4. Refuted Tamper Proof: <a class="ulink sky" href="${REFUTED_URL}">refract-dusky.vercel.app/proof/${REFUTED_ID}</a></div>
        <div>5. Onchain RPC API: <a class="ulink sky" href="${FLAGSHIP_ONCHAIN_URL}">/api/proof/${FLAGSHIP_ID}/verify-onchain</a></div>
        <div>6. Local Gates: <span class="sky">npm run verify:retest &amp;&amp; npm run test:mutation</span></div>
      </div>
    </div>
  </div>

  <div class="footer mono">
    <span>Tat Thang · Telegram @thangtat · X @tatthang · vumanhtatthang@gmail.com</span>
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
