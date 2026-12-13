import { expect, test } from "bun:test";
import { GAP_MS, HOURLY_CAP, USER_AGENT } from "../client";
import { fixture, harness, json } from "./harness";

const body = async () => JSON.parse(await fixture("search-empty.json"));

test("every request is a plain GET: honest User-Agent, no cookies, no credentials, no auto-redirect", async () => {
  const b = await body();
  const h = harness(() => json(b));
  await h.call("blocket_search", { query: "lampa" });
  const init = h.seen[0]?.init;
  expect(init?.method).toBe("GET");
  expect(init?.credentials).toBe("omit");
  expect(init?.redirect).toBe("manual");
  const headers = new Headers(init?.headers);
  expect(headers.get("user-agent")).toBe(USER_AGENT);
  expect(headers.get("cookie")).toBeNull();
  expect(headers.get("authorization")).toBeNull();
  expect(headers.get("accept")).toBe("application/json");
  // Nothing about the reader: no e-mail, no name, no repository owner.
  expect(USER_AGENT).not.toMatch(/@|jimmy|github|mailto/i);
  expect(USER_AGENT).toStartWith("prifly-ext-blocket/");
});

test("one request at a time, at least GAP_MS apart, even when sessions ask at once", async () => {
  const b = await body();
  const h = harness(() => json(b));
  await Promise.all([
    h.call("blocket_search", { query: "a" }),
    h.call("blocket_search", { query: "b" }),
    h.call("blocket_search", { query: "c" }),
  ]);
  expect(h.seen).toHaveLength(3);
  expect(h.maxInFlight()).toBe(1);
  expect(h.sleeps).toEqual([GAP_MS, GAP_MS]);
});

test(`at most ${HOURLY_CAP} requests an hour; the next is answered without asking Blocket`, async () => {
  const b = await body();
  const h = harness(() => json(b));
  for (let i = 0; i < HOURLY_CAP; i += 1) await h.call("blocket_search", { query: `q${i}` });
  expect(h.seen).toHaveLength(HOURLY_CAP);
  await expect(h.call("blocket_search", { query: "one more" })).rejects.toThrow(
    `This extension's cap of ${HOURLY_CAP} requests to Blocket per hour is used up; the next is possible at`,
  );
  expect(h.seen).toHaveLength(HOURLY_CAP);
  h.advance(60 * 60 * 1000);
  await h.call("blocket_search", { query: "later" });
  expect(h.seen).toHaveLength(HOURLY_CAP + 1);
});

test("only www.blocket.se is ever asked", async () => {
  const h = harness(() => json({}));
  await expect(h.client.get("https://example.com/x", "html")).rejects.toThrow(
    "Refused: https://example.com is not https://www.blocket.se.",
  );
  expect(h.seen).toEqual([]);
});
