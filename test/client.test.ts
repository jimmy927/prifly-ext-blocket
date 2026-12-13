import { expect, spyOn, test } from "bun:test";
import { GAP_MAX_MS, GAP_MIN_MS, realDeps, USER_AGENT } from "../client";
import { fixture, harness, json } from "./harness";

const body = async () => JSON.parse(await fixture("search-empty.json"));

/** Let every pending promise step run. */
const settle = () => new Promise((done) => setTimeout(done, 0));

/** How a promise ended, readable without waiting for it. */
function watch(promise: Promise<unknown>) {
  const end: { error?: string; done?: boolean } = {};
  promise.then(
    () => {
      end.done = true;
    },
    (caught: Error) => {
      end.error = caught.message;
    },
  );
  return end;
}

const CANCELLED = "Cancelled before a request was sent.";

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

test("one request at a time, a gap apart, even when sessions ask at once", async () => {
  const b = await body();
  const h = harness(() => json(b));
  await Promise.all([
    h.call("blocket_search", { query: "a" }),
    h.call("blocket_search", { query: "b" }),
    h.call("blocket_search", { query: "c" }),
  ]);
  expect(h.seen).toHaveLength(3);
  expect(h.maxInFlight()).toBe(1);
  expect(h.sleeps).toEqual([GAP_MIN_MS, GAP_MIN_MS]);
});

test("the gap is 15 to 30 s, from the random source's lowest to its highest", async () => {
  expect([GAP_MIN_MS, GAP_MAX_MS]).toEqual([15_000, 30_000]);
  const b = await body();
  for (const [random, gap] of [
    [0, GAP_MIN_MS],
    [0.999_999_999, GAP_MAX_MS],
  ] as const) {
    const h = harness(() => json(b), { random: () => random });
    await h.call("blocket_search", { query: "a" });
    await h.call("blocket_search", { query: "b" });
    expect(h.sleeps).toEqual([gap]);
  }
});

test("over many requests every gap is within bounds, they differ, and none is refused", async () => {
  const b = await body();
  let n = 0;
  // A fixed spread over [0, 1).
  const h = harness(() => json(b), { random: () => ((n++ * 37) % 101) / 101 });
  for (let i = 0; i < 200; i += 1) await h.call("blocket_search", { query: `q${i}` });
  // Well past the 60 an hour once allowed: 200 requests in under 100 minutes.
  expect(h.seen).toHaveLength(200);
  expect(h.client.sentCount()).toBe(200);
  const gaps = h.seen.slice(1).map((s, i) => s.at - (h.seen[i]?.at ?? 0));
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(GAP_MIN_MS);
  expect(Math.max(...gaps)).toBeLessThanOrEqual(GAP_MAX_MS);
  expect(new Set(gaps).size).toBeGreaterThan(50);
});

test("an idle call goes at once; one made partway into the gap waits the rest", async () => {
  const b = await body();
  const h = harness(() => json(b), { random: () => 0.5 });
  await h.call("blocket_search", { query: "first" });
  expect(h.sleeps).toEqual([]);
  h.advance(GAP_MAX_MS);
  await h.call("blocket_search", { query: "much later" });
  expect(h.sleeps).toEqual([]);
  h.advance(10_000);
  await h.call("blocket_search", { query: "soon after" });
  expect(h.sleeps).toEqual([12_500]);
});

test("a call cancelled while it sleeps rejects at once, sends nothing and takes no slot", async () => {
  const b = await body();
  const h = harness(() => json(b), { holdSleeps: true });
  await h.call("blocket_search", { query: "a" });
  const cancel = new AbortController();
  const gone = watch(h.call("blocket_search", { query: "gone" }, cancel.signal));
  const next = watch(h.call("blocket_search", { query: "next" }));
  await settle();
  expect(h.held).toHaveLength(1);
  cancel.abort();
  await settle();
  expect(gone.error).toBe(CANCELLED);
  expect(h.held[0]?.aborted).toBe(true);
  // The next call now sleeps only what was left of the one gap: nothing was added to it.
  expect(h.held).toHaveLength(2);
  expect(h.held[1]?.ms).toBe(GAP_MIN_MS);
  h.held[1]?.wake();
  await settle();
  expect(next.done).toBe(true);
  expect(h.seen.map((s) => new URL(s.url).searchParams.get("q"))).toEqual(["a", "next"]);
  expect(h.client.sentCount()).toBe(2);
});

test("a call cancelled in the queue rejects at once; the one behind it still waits its turn", async () => {
  const b = await body();
  const h = harness(() => json(b), { holdSleeps: true });
  await h.call("blocket_search", { query: "a" });
  const first = watch(h.call("blocket_search", { query: "first" }));
  const cancel = new AbortController();
  const gone = watch(h.call("blocket_search", { query: "gone" }, cancel.signal));
  const last = watch(h.call("blocket_search", { query: "last" }));
  await settle();
  cancel.abort();
  await settle();
  // Rejected while the call ahead is still asleep.
  expect(gone.error).toBe(CANCELLED);
  expect(first).toEqual({});
  expect(last).toEqual({});
  expect(h.held).toHaveLength(1);
  expect(h.seen).toHaveLength(1);
  h.held[0]?.wake();
  await settle();
  expect(first.done).toBe(true);
  h.held[1]?.wake();
  await settle();
  expect(last.done).toBe(true);
  expect(h.seen.map((s) => new URL(s.url).searchParams.get("q"))).toEqual(["a", "first", "last"]);
});

test("a call already cancelled when it is made sends nothing", async () => {
  const b = await body();
  const h = harness(() => json(b));
  await expect(h.call("blocket_search", { query: "a" }, AbortSignal.abort())).rejects.toThrow(
    CANCELLED,
  );
  await h.call("blocket_search", { query: "b" });
  expect(h.seen).toHaveLength(1);
  expect(h.sleeps).toEqual([]);
});

test("a refusal that begins while a call sleeps stops it from sending", async () => {
  const b = await body();
  const h = harness(() => json(b), { holdSleeps: true });
  await h.call("blocket_search", { query: "a" });
  const waiting = watch(h.call("blocket_search", { query: "b" }));
  await settle();
  h.client.refuse("Blocket said no");
  h.held[0]?.wake();
  await settle();
  expect(waiting.error).toStartWith(
    "Blocket said no, so this extension makes no request to Blocket until",
  );
  expect(h.seen).toHaveLength(1);
});

test("the queue keeps no answer and no error once the calls are over", async () => {
  const b = await body();
  const h = harness(() => json(b));
  await h.call("blocket_search", { query: "a" });
  await expect(h.call("blocket_search", { query: "b" }, AbortSignal.abort())).rejects.toThrow(
    CANCELLED,
  );
  await h.call("blocket_search", { query: "c" });
  expect(await (h.client as unknown as { queue: Promise<unknown> }).queue).toBeUndefined();
});

test("the real sleep is cut short by its signal and clears its timer", async () => {
  const set = spyOn(globalThis, "setTimeout");
  const cleared = spyOn(globalThis, "clearTimeout");
  try {
    const cancel = new AbortController();
    const end = watch(realDeps.sleep(GAP_MAX_MS, cancel.signal));
    const timer = set.mock.results[0]?.value;
    expect(timer).toBeDefined();
    cancel.abort();
    await settle();
    expect(end.error).toBeDefined();
    expect(cleared).toHaveBeenCalledWith(timer);
  } finally {
    set.mockRestore();
    cleared.mockRestore();
  }
});

test("only www.blocket.se is ever asked", async () => {
  const h = harness(() => json({}));
  await expect(h.client.get("https://example.com/x", "html")).rejects.toThrow(
    "Refused: https://example.com is not https://www.blocket.se.",
  );
  expect(h.seen).toEqual([]);
});
