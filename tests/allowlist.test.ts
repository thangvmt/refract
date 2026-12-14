import { describe, expect, it } from "vitest";
import {
  assertAllowlistedUrl,
  extractBinanceArticleCode,
  flattenBinanceCmsBody,
  isAllowlistedUrl,
} from "../src/lib/allowlist";

describe("SSRF allowlist and Binance CMS helpers", () => {
  it("accepts allowlisted HTTPS official domains", () => {
    expect(
      isAllowlistedUrl(
        "https://www.binance.com/en/support/announcement/detail/4c79639f9d264dbfaa82f6b291d2e52a"
      )
    ).toBe(true);
    expect(isAllowlistedUrl("https://www.sec.gov/newsroom/press-releases")).toBe(
      true
    );
    expect(isAllowlistedUrl("https://blog.coinbase.com/some-notice")).toBe(true);
  });

  it("blocks HTTP, private IPs, credentials, and lookalike domains", () => {
    expect(() =>
      assertAllowlistedUrl("http://www.binance.com/en/support")
    ).toThrow();
    expect(() => assertAllowlistedUrl("https://127.0.0.1/admin")).toThrow();
    expect(() =>
      assertAllowlistedUrl("https://169.254.169.254/latest/meta-data")
    ).toThrow();
    expect(() =>
      assertAllowlistedUrl("https://user:pass@www.binance.com/en/support")
    ).toThrow();
    expect(() =>
      assertAllowlistedUrl("https://www.binance.com.evil.com/announcement")
    ).toThrow();
    expect(isAllowlistedUrl("https://x.com/binance/status/123")).toBe(false);
  });

  it("extracts Binance CMS article codes and flattens rich-text JSON bodies", () => {
    expect(
      extractBinanceArticleCode(
        "https://www.binance.com/en/support/announcement/detail/4c79639f9d264dbfaa82f6b291d2e52a"
      )
    ).toBe("4c79639f9d264dbfaa82f6b291d2e52a");

    const sampleJson = JSON.stringify({
      node: "root",
      child: [
        { node: "paragraph", child: [{ node: "text", text: "Binance will remove CHR/BTC." }] },
        { node: "paragraph", child: [{ node: "text", text: "Effective 2025-12-12." }] },
      ],
    });
    expect(flattenBinanceCmsBody(sampleJson)).toBe(
      "Binance will remove CHR/BTC. Effective 2025-12-12."
    );
  });
});
