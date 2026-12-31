import { describe, expect, it } from "vitest";
import {
  assertAllowlistedUrl,
  extractBinanceArticleCode,
  extractNextDataAnnouncement,
  extractRegulatorPressRelease,
  extractUpbitNoticeId,
  fetchOfficialSource,
  flattenBinanceCmsBody,
  isAllowlistedUrl,
  isPrimaryAnnouncementPath,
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
    expect(
      isPrimaryAnnouncementPath("https://www.okx.com/help/okx-to-delist-abc-usdt")
    ).toBe(true);
    expect(
      isPrimaryAnnouncementPath("https://www.okx.com/markets/index/meta-usd")
    ).toBe(false);
    expect(
      isPrimaryAnnouncementPath("https://www.okx.com/help/section/announcements-latest-announcements")
    ).toBe(false);
    expect(
      isPrimaryAnnouncementPath("https://www.okx.com/en/help/section/latest")
    ).toBe(false);
    expect(
      isPrimaryAnnouncementPath("https://www.okx.com/help/category/trading-rules")
    ).toBe(false);
    expect(
      isPrimaryAnnouncementPath("https://www.okx.com/help/okx-to-list-tradfi-perpetual-futures-for-ibit-and-bito")
    ).toBe(true);
    expect(
      isPrimaryAnnouncementPath(
        "https://www.sec.gov/newsroom/press-releases/2026-100-sec-proposal-custody-crypto-assets"
      )
    ).toBe(true);
    expect(
      isPrimaryAnnouncementPath(
        "https://www.sec.gov/featured-topics/crypto-task-force/cryptosec"
      )
    ).toBe(false);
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

  it("maps Upbit notice URLs to Upbit Notice API while keeping api-manager blocked directly", async () => {
    expect(extractUpbitNoticeId("https://upbit.com/service_center/notice?id=4712")).toBe("4712");
    expect(isAllowlistedUrl("https://api-manager.upbit.com/api/v1/notices/4712")).toBe(false);

    const mockFetch: typeof fetch = async (url) => {
      expect(String(url)).toBe("https://api-manager.upbit.com/api/v1/announcements/4712");
      return new Response(
        JSON.stringify({
          data: {
            title: "[Trade] Market Support Termination (CHR/KRW)",
            body: "<p>Upbit will terminate market support for CHR/KRW on 2025-12-12.</p>",
            created_at: "2025-12-10T03:00:00Z",
          },
        }),
        { status: 200 }
      );
    };

    const res = await fetchOfficialSource("https://upbit.com/service_center/notice?id=4712", {
      fetchImpl: mockFetch,
    });
    expect(res.fetchedVia).toBe("UPBIT_NOTICE_API");
    expect(res.publishedUtc).toBe("2025-12-10T03:00:00.000Z");
    expect(res.bodyText).toContain("CHR/KRW");
  });

  it("extracts OKX/Bybit NEXT_DATA announcements and SEC/CFTC press releases cleanly", async () => {
    const okxHtml = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: {
        pageProps: {
          article: {
            title: "OKX to delist ABC/USDT spot trading pair",
            content:
              "<p>OKX will delist the ABC/USDT spot trading pair at 2025-12-15 08:00 UTC due to listing review.</p>",
            publishTime: "2025-12-11T08:00:00Z",
          },
        },
      },
    })}</script></body></html>`;

    expect(extractNextDataAnnouncement(okxHtml)?.publishedUtc).toBe("2025-12-11T08:00:00.000Z");
    const okxRes = await fetchOfficialSource("https://www.okx.com/help/okx-to-delist-abc-usdt", {
      fetchImpl: async () => new Response(okxHtml, { status: 200 }),
    });
    expect(okxRes.fetchedVia).toBe("NEXT_DATA_JSON");
    expect(okxRes.bodyText).toContain("ABC/USDT");

    const secHtml = `<html><head><title>SEC.gov | Charges</title></head><body><nav>Menu</nav><main><h1>SEC Charges XYZ Platform</h1><time datetime="2025-12-12T15:00:00Z">Dec 12, 2025</time><p>The SEC filed litigation against XYZ Platform for unregistered offerings.</p></main></body></html>`;
    const parsedSec = extractRegulatorPressRelease(secHtml);
    expect(parsedSec.title).toBe("SEC Charges XYZ Platform");
    expect(parsedSec.publishedUtc).toBe("2025-12-12T15:00:00.000Z");
    expect(parsedSec.bodyText).not.toContain("Menu");
  });

  it("prioritizes Bybit articleDetail.content_html over pageEntry.description and canonicalizes /en-US/", async () => {
    const bybitHtml = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: {
        pageProps: {
          pageEntry: {
            description: "Stay on top of the latest listings, launches and what is trending.",
          },
          articleDetail: {
            title: "Delisting of PUFFERUSDT Perpetual Contract",
            content_html:
              "<p>Bybit will be delisting the PUFFERUSDT Perpetual Contract at Dec 11, 2026, 9:00AM UTC.</p>",
          },
        },
      },
    })}</script></body></html>`;

    const fetched = await fetchOfficialSource(
      "https://announcements.bybit.com/en-US/article/delisting-of-pufferusdt-perpetual-contract--art2f147b834baa/",
      {
        fetchImpl: async (url) => {
          expect(String(url)).toContain("/en/article/");
          return new Response(bybitHtml, { status: 200 });
        },
      }
    );
    expect(fetched.fetchedVia).toBe("NEXT_DATA_JSON");
    expect(fetched.bodyText).toContain("PUFFERUSDT Perpetual Contract");
    expect(fetched.bodyText).not.toContain("Stay on top");
  });

  it("falls back from OKX /help/ to same-host /en-us/help/ on redirect error while blocking external redirects", async () => {
    const okxHtml = `<html><body><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({
      props: {
        pageProps: {
          article: {
            title: "OKX to delist perpetual futures for INITUSDT",
            content:
              "<p>Update (December 28, 2026): The delisting of INITUSDT perpetual futures will be brought forward to December 30, 2026, 08:00 UTC.</p>",
          },
        },
      },
    })}</script></body></html>`;

    const seen: string[] = [];
    const okxFallback = await fetchOfficialSource(
      "https://www.okx.com/help/okx-to-delist-perpetual-futures-for-initusdt",
      {
        fetchImpl: async (url) => {
          const s = String(url);
          seen.push(s);
          if (s === "https://www.okx.com/help/okx-to-delist-perpetual-futures-for-initusdt") {
            throw new TypeError("redirect mode is set to error");
          }
          expect(s).toBe("https://www.okx.com/en-us/help/okx-to-delist-perpetual-futures-for-initusdt");
          return new Response(okxHtml, { status: 200 });
        },
      }
    );
    expect(seen).toEqual([
      "https://www.okx.com/help/okx-to-delist-perpetual-futures-for-initusdt",
      "https://www.okx.com/en-us/help/okx-to-delist-perpetual-futures-for-initusdt",
    ]);
    expect(okxFallback.bodyText).toContain("brought forward to December 30, 2026");

    // Non-OKX redirect error must still fail closed
    await expect(
      fetchOfficialSource("https://www.sec.gov/newsroom/press-releases/2026-100-test", {
        fetchImpl: async () => {
          throw new TypeError("redirect mode is set to error");
        },
      })
    ).rejects.toThrow(/redirect/i);
  });
});
