import { describe, expect, it } from "vitest";
import {
  hasStrongTitleQuoteOverlap,
  queryDirectOfficialFeeds,
  scoreFeedCandidate,
} from "../src/lib/official-feeds";
import type { ClaimFields } from "../src/lib/schemas";

describe("Direct Official Feeds adapter (zero indexing-lag source lookup)", () => {
  it("queries and ranks Binance CMS & Bybit announcements directly with allowlist enforcement", async () => {
    const fakeFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("binance.com") && url.includes("catalogId=48")) {
        return new Response(
          JSON.stringify({
            data: {
              catalogs: [
                {
                  articles: [
                    {
                      code: "promo1234567890abcdef1234567890ab",
                      title: "Binance Simple Earn PNUT Promotion",
                      releaseDate: Date.parse("2026-12-16T01:00:00Z"),
                    },
                  ],
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("binance.com") && url.includes("catalogId=161")) {
        return new Response(
          JSON.stringify({
            data: {
              catalogs: [
                {
                  articles: [
                    {
                      code: "22be6a6edc4a482987fb477e2d33b6da",
                      title: "Binance Will Delist PNUT on 2026-12-16",
                      releaseDate: Date.parse("2026-12-15T17:13:00Z"),
                    },
                  ],
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("api.bybit.com") && url.includes("type=delistings")) {
        return new Response(
          JSON.stringify({
            result: {
              list: [
                {
                  title: "Risk Limit Adjustment for LYNUSDT",
                  url: "https://announcements.bybit.com/en-US/article/risk-limit-lynusdt--art83f2aa1db186/",
                  dateTimestamp: Date.parse("2026-10-14T10:00:00Z"),
                },
                {
                  title: "Delisting of LYNUSDT Perpetual Contract",
                  url: "https://announcements.bybit.com/en-US/article/delisting-of-lynusdt-perpetual-contract--art04ce647aac67/",
                  dateTimestamp: Date.parse("2026-12-16T13:29:51Z"),
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ result: { list: [] } }), { status: 200 });
    };

    const binanceClaim: ClaimFields = {
      exchange: "BINANCE",
      asset: "PNUT",
      pair: null,
      scope: "ALL_SPOT",
      action: "DELISTING",
      effectiveDate: "2026-12-16",
      quote: "Binance will delist PNUT on 2026-12-16.",
    };
    const binanceRes = await queryDirectOfficialFeeds({
      claim: binanceClaim,
      fetchImpl: fakeFetch,
    });
    expect(binanceRes.urls[0]).toBe(
      "https://www.binance.com/en/support/announcement/detail/22be6a6edc4a482987fb477e2d33b6da"
    );
    expect(binanceRes.trace.actualCostUsd).toBe(0);

    const bybitClaim: ClaimFields = {
      exchange: "BYBIT",
      asset: "LYN",
      pair: "LYN/USDT",
      scope: "ALL_FUTURES",
      action: "DELISTING",
      effectiveDate: "2026-12-17",
      quote: "Bybit will be delisting LYNUSDT Perpetual Contract on Dec 17, 2026.",
    };
    const bybitRes = await queryDirectOfficialFeeds({
      claim: bybitClaim,
      fetchImpl: fakeFetch,
    });
    expect(bybitRes.urls[0]).toBe(
      "https://announcements.bybit.com/en/article/delisting-of-lynusdt-perpetual-contract--art04ce647aac67/"
    );

    const okxFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("okx.com") && url.includes("announcements-new-listings")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                details: [
                  {
                    title: "OKX to list Exchange OS perpetual futures for META, MAGS",
                    url: "https://www.okx.com/help/okx-to-list-exchange-os-perpetual-futures-for-meta-mags",
                    pTime: String(Date.parse("2026-12-16T08:00:00Z")),
                  },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    };
    const okxRes = await queryDirectOfficialFeeds({
      claim: {
        exchange: "OKX",
        asset: "META, MAGS",
        pair: "META/USD",
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-12-17",
        quote: "OKX to list META, MAGS perpetual futures on Dec 17, 2026.",
      },
      fetchImpl: okxFetch,
    });
    expect(okxRes.urls).toContain(
      "https://www.okx.com/help/okx-to-list-exchange-os-perpetual-futures-for-meta-mags"
    );

    const genericOkxFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("okx.com") && url.includes("announcements-delistings")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                details: [
                  {
                    title: "OKX to delist several margin trading pairs",
                    url: "https://www.okx.com/help/okx-to-delist-several-margin-trading-pairs-20261216",
                    pTime: String(Date.parse("2026-12-16T08:00:00Z")),
                  },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    };
    const genericOkxRes = await queryDirectOfficialFeeds({
      claim: {
        exchange: "OKX",
        asset: "CORE",
        pair: "CORE/USDT",
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-18",
        quote: "OKX to delist several margin trading pairs including CORE/USDT.",
      },
      fetchImpl: genericOkxFetch,
    });
    expect(genericOkxRes.urls).toContain(
      "https://www.okx.com/help/okx-to-delist-several-margin-trading-pairs-20261216"
    );
  });

  it("parses SEC RSS and degrades cleanly on network failure", async () => {
    const secFetch: typeof fetch = async () =>
      new Response(
        `<rss><channel><item><title>SEC Approves Crypto Custody Rule</title><link>https://www.sec.gov/newsroom/press-releases/2026-133-sec-crypto</link><pubDate>Tue, 15 Dec 2026 13:00:00 -0500</pubDate></item></channel></rss>`,
        { status: 200 }
      );

    const secRes = await queryDirectOfficialFeeds({
      claim: {
        exchange: "SEC",
        asset: "CRYPTO",
        pair: null,
        scope: "PLATFORM_WIDE",
        action: "REGULATORY_ACTION",
        effectiveDate: "2026-12-15",
        quote: "SEC approves crypto custody rule.",
      },
      fetchImpl: secFetch,
    });
    expect(secRes.urls).toContain(
      "https://www.sec.gov/newsroom/press-releases/2026-133-sec-crypto"
    );

    const soxxFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("okx.com") && url.includes("announcements-new-listings")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                details: [
                  {
                    title: "OKX to list SOXXUSD Equity X-Perps",
                    url: "https://www.okx.com/help/okx-to-list-soxxusd-equity-x-perps",
                    pTime: String(Date.parse("2026-12-09T08:00:00Z")),
                  },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    };
    const fuzzySoxx = await queryDirectOfficialFeeds({
      claim: {
        exchange: "OKX",
        asset: "SOXXX",
        pair: null,
        scope: "ALL_FUTURES",
        action: "LISTING",
        effectiveDate: "2026-12-09",
        quote: "OKX to list SOXXX Equity X-Perps.",
      },
      fetchImpl: soxxFetch,
    });
    expect(fuzzySoxx.urls).toContain(
      "https://www.okx.com/help/okx-to-list-soxxusd-equity-x-perps"
    );

    const fakeTokenMiss = await queryDirectOfficialFeeds({
      claim: {
        exchange: "OKX",
        asset: "ORVEX",
        pair: null,
        scope: "ALL_FUTURES",
        action: "LISTING",
        effectiveDate: "2026-12-09",
        quote: "OKX to list ORVEX.",
      },
      fetchImpl: soxxFetch,
    });
    expect(fakeTokenMiss.urls).toEqual([]);

    const failingFetch: typeof fetch = async () => {
      throw new Error("Network unreachable");
    };
    const errRes = await queryDirectOfficialFeeds({
      claim: {
        exchange: "BINANCE",
        asset: "BTC",
        pair: null,
        scope: "ALL_SPOT",
        action: "DELISTING",
        effectiveDate: "2026-12-16",
        quote: "Binance will delist BTC.",
      },
      fetchImpl: failingFetch,
    });
    expect(errRes.urls).toEqual([]);

    // Bybit expands to pages 3-4 when page 1-2 has no match, and matches camelCase OKX tickers (xKO)
    const bybitPagesHit: number[] = [];
    const deepBybitFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("api.bybit.com") && url.includes("type=new_crypto")) {
        const pageMatch = url.match(/page=(\d+)/);
        const pageNum = pageMatch ? Number(pageMatch[1]) : 1;
        bybitPagesHit.push(pageNum);
        if (pageNum === 4) {
          return new Response(
            JSON.stringify({
              result: {
                list: [
                  {
                    title: "New Listing: BILIUSDT Perpetual Contract",
                    url: "https://announcements.bybit.com/en-US/article/new-listing-biliusdt-perpetual-contract--art99112233/",
                    dateTimestamp: Date.parse("2026-11-28T08:00:00Z"),
                  },
                ],
              },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ result: { list: [] } }), { status: 200 });
      }
      if (url.includes("okx.com") && url.includes("announcements-new-listings")) {
        return new Response(
          JSON.stringify({
            data: [
              {
                details: [
                  {
                    title: "OKX to list xKO/USDC spot trading pair",
                    url: "https://www.okx.com/help/okx-to-list-xko-usdc-spot-pair",
                    pTime: String(Date.parse("2026-12-09T08:00:00Z")),
                  },
                ],
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ result: { list: [] }, data: [] }), { status: 200 });
    };

    const bybitPage4 = await queryDirectOfficialFeeds({
      claim: {
        exchange: "BYBIT",
        asset: "BILI",
        pair: "BILI/USDT",
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-11-28",
        quote: "Bybit will list BILIUSDT on 2026-11-28.",
      },
      fetchImpl: deepBybitFetch,
    });
    expect(bybitPagesHit).toEqual([1, 2, 3, 4]);
    expect(bybitPage4.urls).toContain(
      "https://announcements.bybit.com/en/article/new-listing-biliusdt-perpetual-contract--art99112233/"
    );

    const okxCamel = await queryDirectOfficialFeeds({
      claim: {
        exchange: "OKX",
        asset: "XKO",
        pair: "XKO/USDC",
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-12-09",
        quote: "OKX will list xKO/USDC on 2026-12-09.",
      },
      fetchImpl: deepBybitFetch,
    });
    expect(okxCamel.urls).toContain("https://www.okx.com/help/okx-to-list-xko-usdc-spot-pair");

    // Binance CMS uses pageSize=20 (never pageSize=30) and OKX expands to pages 3-4 when pages 1-2 miss
    const seenBinanceUrls: string[] = [];
    const seenOkxPages: number[] = [];
    const pagedFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("binance.com")) {
        seenBinanceUrls.push(url);
        expect(url).toContain("pageSize=20");
        expect(url).not.toContain("pageSize=30");
        if (url.includes("catalogId=161") && url.includes("pageNo=2")) {
          return new Response(
            JSON.stringify({
              data: {
                catalogs: [
                  {
                    articles: [
                      {
                        code: "abc1234567890abcdef1234567890abc",
                        title: "Binance Will Delist ZETA on 2026-12-01",
                        releaseDate: Date.parse("2026-11-29T08:00:00Z"),
                      },
                    ],
                  },
                ],
              },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ data: { catalogs: [{ articles: [] }] } }), { status: 200 });
      }
      if (url.includes("okx.com") && url.includes("announcements-new-listings")) {
        const pageNum = Number(url.match(/page=(\d+)/)?.[1] ?? "1");
        seenOkxPages.push(pageNum);
        if (pageNum === 4) {
          return new Response(
            JSON.stringify({
              data: [
                {
                  details: [
                    {
                      title: "OKX to list XPLTR/USDC spot trading pair",
                      url: "https://www.okx.com/help/okx-to-list-xpltr-usdc-spot-pair",
                      pTime: String(Date.parse("2026-11-27T08:00:00Z")),
                    },
                  ],
                },
              ],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ data: [{ details: [] }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    };

    const binancePage2 = await queryDirectOfficialFeeds({
      claim: {
        exchange: "BINANCE",
        asset: "ZETA",
        pair: null,
        scope: "ALL_SPOT",
        action: "DELISTING",
        effectiveDate: "2026-12-01",
        quote: "Binance will delist ZETA on 2026-12-01.",
      },
      fetchImpl: pagedFetch,
    });
    expect(seenBinanceUrls.length).toBeGreaterThanOrEqual(2);
    expect(binancePage2.urls).toContain(
      "https://www.binance.com/en/support/announcement/detail/abc1234567890abcdef1234567890abc"
    );

    const okxPage4 = await queryDirectOfficialFeeds({
      claim: {
        exchange: "OKX",
        asset: "XPLTR",
        pair: "XPLTR/USDC",
        scope: "SPECIFIC_PAIR",
        action: "LISTING",
        effectiveDate: "2026-11-27",
        quote: "OKX to list xPLTR/USDC spot trading pair",
      },
      fetchImpl: pagedFetch,
    });
    expect(seenOkxPages).toEqual([1, 2, 3, 4]);
    expect(okxPage4.urls).toContain("https://www.okx.com/help/okx-to-list-xpltr-usdc-spot-pair");

    // v3.15: Bybit maintenance_updates generic USDC perpetual basket matching
    const bybitBasketFetch: typeof fetch = async (input) => {
      const url = typeof input === "string" ? input : input.toString();
      if (url.includes("api.bybit.com") && url.includes("type=maintenance_updates")) {
        return new Response(
          JSON.stringify({
            result: {
              list: [
                {
                  title: "Delisting of 2 USDC Perpetual Contracts",
                  url: "https://announcements.bybit.com/en-US/article/delisting-of-2-usdc-perpetual-contracts--arta6fa23259a70/",
                  dateTimestamp: Date.parse("2026-12-28T11:24:00Z"),
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("api.bybit.com") && url.includes("type=delistings")) {
        return new Response(
          JSON.stringify({
            result: {
              list: [
                {
                  title: "Delisting of RESOLVUSDT Perpetual Contract",
                  url: "https://announcements.bybit.com/en-US/article/delisting-of-resolvusdt-perpetual-contract--art2320195a7f5b/",
                  dateTimestamp: Date.parse("2026-12-12T00:00:00Z"),
                },
              ],
            },
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ result: { list: [] } }), { status: 200 });
    };
    const bybitUsdcBasket = await queryDirectOfficialFeeds({
      claim: {
        exchange: "BYBIT",
        asset: "RESOLV",
        pair: "RESOLV/PERP",
        scope: "SPECIFIC_PAIR",
        action: "DELISTING",
        effectiveDate: "2026-12-30",
        quote: "Bybit will delist RESOLVPERP USDC perpetual contract on December 30, 2026.",
      },
      fetchImpl: bybitBasketFetch,
    });
    expect(bybitUsdcBasket.urls[0]).toBe(
      "https://announcements.bybit.com/en/article/delisting-of-2-usdc-perpetual-contracts--arta6fa23259a70/"
    );
  });

  it("matches 1-letter ticker headlines via hasStrongTitleQuoteOverlap without relaxing unrelated filtering (v4.0.1)", () => {
    const title = "Hold U in Any Binance Accounts to Earn Up to 2.0x the Base APR";
    expect(hasStrongTitleQuoteOverlap(title, title)).toBe(true);
    expect(
      hasStrongTitleQuoteOverlap(
        "Binance Loans Will Delist Collateral Assets: REQ and TUSD",
        "Binance Alpha Trading Competition: Trade Capricorn (APR)"
      )
    ).toBe(false);
    const holdUScore = scoreFeedCandidate(
      {
        url: "https://www.binance.com/en/support/announcement/detail/c79d1adac88846b9b9c01f90d6288127",
        title,
        publishedUtc: "2026-12-25T00:00:00Z",
        sourceLabel: "Binance CMS catalog 93",
      },
      {
        exchange: "BINANCE",
        asset: "U",
        pair: null,
        scope: "PLATFORM_WIDE",
        action: "UNKNOWN",
        effectiveDate: null,
        quote: title,
      }
    );
    expect(holdUScore).toBeGreaterThanOrEqual(18);
    const unrelatedScore = scoreFeedCandidate(
      {
        url: "https://www.binance.com/en/support/announcement/detail/other",
        title: "Notice of Removal of Spot Trading Pairs - 2026-12-18",
        publishedUtc: "2026-12-18T00:00:00Z",
        sourceLabel: "Binance CMS catalog 161",
      },
      {
        exchange: "BINANCE",
        asset: "U",
        pair: null,
        scope: "PLATFORM_WIDE",
        action: "UNKNOWN",
        effectiveDate: null,
        quote: title,
      }
    );
    expect(unrelatedScore).toBe(0);
  });
});
