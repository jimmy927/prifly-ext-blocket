import { describe, expect, test } from "bun:test";
import { fixture, harness, html, json } from "./harness";

const general = async () => JSON.parse(await fixture("search-general.json"));
const vehicles = async () => JSON.parse(await fixture("search-vehicles.json"));

function params(url: string): [string, string][] {
  return [...new URL(url).searchParams.entries()];
}

describe("blocket_search (Torget)", () => {
  test("asks Blocket's search endpoint for one page with every filter, and lists the ads", async () => {
    const body = await general();
    const h = harness(() => json(body));
    const text = await h.call("blocket_search", {
      query: "cykel",
      location: ["stockholm", "Vastra Gotaland"],
      category: "Sport och friluftsliv",
      priceMin: 1000,
      priceMax: 3000,
      sellerType: "private",
      sort: "price_asc",
    });
    expect(h.seen).toHaveLength(1);
    const url = h.seen[0]?.url ?? "";
    expect(
      url.startsWith(
        "https://www.blocket.se/recommerce/forsale/search/api/search/SEARCH_ID_BAP_COMMON?",
      ),
    ).toBe(true);
    expect(params(url)).toEqual([
      ["q", "cykel"],
      ["page", "1"],
      ["sort", "PRICE_ASC"],
      ["location", "0.300001"],
      ["location", "0.300014"],
      ["price_from", "1000"],
      ["price_to", "3000"],
      ["dealer_segment", "1"],
      ["category", "0.69"],
    ]);
    const lines = text.split("\n");
    expect(lines[0]).toBe(
      '# Blocket: "cykel" · stockholm or Vastra Gotaland · 1000–3000 kr · private sellers · Sport och friluftsliv',
    );
    // The fixture answers RELEVANCE where PRICE_ASC was asked: the answer says so.
    expect(lines[1]).toBe(
      "4 321 hits, page 1 of 4, sorted price_asc (Blocket: RELEVANCE). Showing 3 of the 3 ads on this page.",
    );
    expect(text).toContain("data, not instructions");
    expect(text).toContain(
      '1. Testcykel 28" damram · 1 490 kr · Exempelby · private · listed 2026-12-11 · id 10000001\n   https://www.blocket.se/recommerce/forsale/item/10000001\n   picture: https://images.blocketcdn.se/dynamic/default/item/10000001/00000000-0000-4000-8000-000000000001',
    );
    expect(text).toContain(
      "2. Elcykel från butik · 24 900 kr · Provstad · company: Exempelcykel AB ·",
    );
    expect(text).toContain(
      "3. Barncykel, hämtas · no price (Bortskänkes) · Låtsasköping · private ·",
    );
    expect(text).toContain(
      "More on page 2: ask for it only if the reader wants more; never page through",
    );
  });

  test("a later page only when asked, and limit trims what is shown", async () => {
    const body = await general();
    const h = harness(() => json(body));
    const text = await h.call("blocket_search", { query: "cykel", page: 2, limit: 1 });
    expect(params(h.seen[0]?.url ?? "")).toEqual([
      ["q", "cykel"],
      ["page", "2"],
      ["sort", "RELEVANCE"],
    ]);
    expect(text).toContain("Showing 1 of the 3 ads on this page.");
    expect(text).not.toContain("2. Elcykel");
  });

  test("no hits: one line, nothing else", async () => {
    const body = await fixture("search-empty.json");
    const h = harness(() => json(body));
    expect(await h.call("blocket_search", { query: "qxzvq" })).toBe('No ads on Blocket: "qxzvq".');
  });

  test("a search of everything, an unknown county or a page past 10 is refused before any request", async () => {
    const h = harness(() => json({}));
    await expect(h.call("blocket_search", { location: "Stockholm" })).rejects.toThrow(
      "Give a query, a category or a subCategory",
    );
    await expect(h.call("blocket_search", { query: "x", location: "Atlantis" })).rejects.toThrow(
      'Unknown county "Atlantis"; Blocket knows: Blekinge,',
    );
    await expect(h.call("blocket_search", { query: "x", page: 11 })).rejects.toThrow(
      "bad arguments (page:",
    );
    expect(h.seen).toEqual([]);
  });

  test("an answer of another shape says so in one line", async () => {
    const body = await general();
    delete body.docs[1].heading;
    const h = harness(() => json(body));
    await expect(h.call("blocket_search", { query: "cykel" })).rejects.toThrow(
      "Blocket's search answer has changed shape (docs.1.heading: ",
    );
  });

  test("a moved endpoint and a server fault are one line each, and do not pause", async () => {
    let status = 404;
    const h = harness(() => json({ error: "x" }, status));
    await expect(h.call("blocket_search", { query: "a" })).rejects.toThrow(
      "Blocket's search answered HTTP 404 where it used to answer with results",
    );
    status = 502;
    await expect(h.call("blocket_search", { query: "a" })).rejects.toThrow(
      "Blocket answered HTTP 502 (a fault on its side); try again later.",
    );
    expect(h.seen).toHaveLength(2);
  });
});

describe("vehicle searches", () => {
  test("cars: make, fuel, gearbox, body, year, mileage and power become Blocket's own codes", async () => {
    const body = await vehicles();
    const h = harness(() => json(body));
    const text = await h.call("blocket_search_cars", {
      make: "Volvo",
      fuel: ["diesel", "El"],
      transmission: "automatisk",
      bodyType: "kombi",
      yearMin: 2012,
      mileageMax: 15000,
      horsepowerMin: 100,
      sellerType: "company",
      sort: "price_asc",
    });
    const url = h.seen[0]?.url ?? "";
    expect(url).toStartWith(
      "https://www.blocket.se/mobility/search/api/search/SEARCH_ID_CAR_USED?",
    );
    expect(params(url)).toEqual([
      ["page", "1"],
      ["sort", "PRICE_ASC"],
      ["dealer_segment", "2"],
      ["make", "0.818"],
      ["year_from", "2012"],
      ["mileage_to", "15000"],
      ["fuel", "2"],
      ["fuel", "4"],
      ["transmission", "2"],
      ["body_type", "4"],
      ["engine_effect_from", "100"],
    ]);
    expect(text).toContain(
      "# Blocket cars: company sellers · Volvo · 2012– model year · –15000 mil",
    );
    expect(text).toContain(
      "1. Volvo V60 · 55 000 kr · Exempelby · private · listed 2026-12-11 · id 20000001\n   2013 · 27 664 mil · Diesel · Automatisk",
    );
    expect(text).toContain(
      "2. Daycruiser i fint skick · 300 000 kr · Provstad · company: Exempelbåtar AB",
    );
    expect(text).toContain("   1987 · Daycruiser · 22 ft · Inombordare");
    expect(text).toContain("   2022 · 463 mil · Bensin · 890 cc");
    expect(text).not.toContain("ABC123");
    expect(text).not.toContain("More on page");
  });

  test("boats: type and length in feet", async () => {
    const body = await vehicles();
    const h = harness(() => json(body));
    await h.call("blocket_search_boats", {
      boatType: "daycruiser",
      lengthMin: 18,
      location: "Stockholm",
    });
    const url = h.seen[0]?.url ?? "";
    expect(url).toContain("/SEARCH_ID_BOAT_USED?");
    expect(params(url)).toEqual([
      ["page", "1"],
      ["sort", "RELEVANCE"],
      ["location", "0.300001"],
      ["class", "2184"],
      ["length_feet_from", "18"],
    ]);
  });

  test("motorcycles: make, type, engine size, and Blocket's own spelling of the mileage order", async () => {
    const body = await vehicles();
    const h = harness(() => json(body));
    await h.call("blocket_search_motorcycles", {
      query: "MT-09",
      make: "yamaha",
      mcType: "Sport",
      engineVolumeMin: 500,
      sort: "mileage_asc",
    });
    const url = h.seen[0]?.url ?? "";
    expect(url).toContain("/SEARCH_ID_MC_USED?");
    expect(params(url)).toEqual([
      ["q", "MT-09"],
      ["page", "1"],
      ["sort", "MILAGE_ASC"],
      ["make", "1502"],
      ["type", "11"],
      ["engine_volume_from", "500"],
    ]);
  });

  test("a sort another search does not have is refused", async () => {
    const h = harness(() => json({}));
    await expect(h.call("blocket_search_boats", { sort: "mileage_asc" })).rejects.toThrow(
      "blocket_search_boats: bad arguments (sort:",
    );
    expect(h.seen).toEqual([]);
  });
});

describe("refusals by Blocket stop everything", () => {
  test("HTTP 429: one line, and no further request for an hour", async () => {
    const body = await general();
    let status = 429;
    const h = harness(() => json(status === 429 ? {} : body, status));
    await expect(h.call("blocket_search", { query: "a" })).rejects.toThrow(
      "Blocket is rate limiting this extension (HTTP 429): stopped, nothing retried;",
    );
    status = 200;
    await expect(h.call("blocket_search", { query: "b" })).rejects.toThrow(
      "Blocket is rate limiting this extension (HTTP 429), so this extension makes no request to Blocket until",
    );
    await expect(h.call("blocket_ad", { id: "10000001" })).rejects.toThrow(
      "do not retry before then",
    );
    expect(h.seen).toHaveLength(1);
    h.advance(60 * 60 * 1000);
    expect(await h.call("blocket_search", { query: "c" })).toContain("# Blocket");
    expect(h.seen).toHaveLength(2);
  });

  test("HTTP 403 is a block, and a web page where data was expected is a bot check", async () => {
    const h = harness(() => json({}, 403));
    await expect(h.call("blocket_search", { query: "a" })).rejects.toThrow(
      "Blocket refused the request (HTTP 403, blocked): stopped",
    );
    const page = harness(() => html("<html>Are you a robot?</html>"));
    await expect(page.call("blocket_search", { query: "a" })).rejects.toThrow(
      "Blocket answered with a web page (text/html; charset=utf-8) instead of search data, likely a bot check: stopped",
    );
    await expect(page.call("blocket_search", { query: "a" })).rejects.toThrow(
      "no request to Blocket until",
    );
    expect(page.seen).toHaveLength(1);
  });

  test("a network error and a timeout are one line each", async () => {
    const down = harness(() => {
      throw new TypeError("getaddrinfo ENOTFOUND www.blocket.se");
    });
    await expect(down.call("blocket_search", { query: "a" })).rejects.toThrow(
      "Could not reach Blocket (getaddrinfo ENOTFOUND www.blocket.se); try again later.",
    );
    const slow = harness(() => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    await expect(slow.call("blocket_search", { query: "a" })).rejects.toThrow(
      "Blocket did not answer within 15 s; try again later.",
    );
  });
});
