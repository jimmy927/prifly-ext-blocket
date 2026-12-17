import { expect, test } from "bun:test";
import { GAP_MIN_MS, USER_AGENT } from "../client";
import { CONV, LOGIN_ID, messagesPage, problem, signedIn, TOKEN, TX1 } from "./data";
import { harness, html, json, redirect } from "./harness";

const cookieOf = (init: RequestInit | undefined) => new Headers(init?.headers).get("cookie");
const LIST = "blocket_messages";

test("the user agent names version 0.2.0 and says read-only", () => {
  expect(USER_AGENT).toBe("prifly-ext-blocket/0.2.0 (read-only; one request at a time)");
});

test("not connected: one line, the vault is read, no request goes out", async () => {
  const h = harness(signedIn(), { token: null });
  for (const [name, args] of [
    [LIST, {}],
    ["blocket_conversation", { id: CONV }],
  ] as const) {
    const text = await h.call(name, args).catch((e: Error) => e.message);
    expect(text).toContain("Blocket is not connected");
    expect(text).toContain("blocket_connect");
  }
  expect(h.seen).toEqual([]);
  expect(h.vault.reads).toBe(2);
});

test("a call reads the vault afresh each time; the user id is read once per token", async () => {
  const h = harness(signedIn(), { token: TOKEN });
  await h.call(LIST, {});
  await h.call(LIST, {});
  expect(h.vault.reads).toBe(2);
  expect(h.seen.map((s) => new URL(s.url).pathname)).toEqual([
    "/messages",
    `/messages/api/conversations/users/${LOGIN_ID}/conversationgroups`,
    `/messages/api/conversations/users/${LOGIN_ID}/conversationgroups`,
  ]);
  h.vault.token = `${TOKEN}-new`;
  await h.call(LIST, {});
  expect(h.seen.filter((s) => new URL(s.url).pathname === "/messages")).toHaveLength(2);
  h.vault.token = null;
  expect(await h.call(LIST, {}).catch((e: Error) => e.message)).toContain("not connected");
});

test("the cookie goes only to the account paths, never to a search or an ad", async () => {
  const h = harness(
    (url) =>
      new URL(url).pathname.startsWith("/messages")
        ? signedIn()(url)
        : json({ docs: [], metadata: { result_size: { match_count: 0 } } }),
    { token: TOKEN },
  );
  await h.call(LIST, {});
  await h.call("blocket_search", { query: "lampa" });
  await h.call("blocket_search_cars", { query: "volvo" });
  expect(h.seen.map((s) => cookieOf(s.init))).toEqual([
    `__flt=${TOKEN}`,
    `__flt=${TOKEN}`,
    null,
    null,
  ]);
  const headers = new Headers(h.seen[1]?.init.headers);
  expect(headers.get("authorization")).toBeNull();
  expect(h.seen[1]?.init.method).toBe("GET");
});

test("the client sends the cookie to nothing but the four allowed paths, and only a cookie-shaped value", async () => {
  const h = harness(signedIn());
  const bad = [
    `/recommerce/transactions/status/sell/${TX1}`,
    `/recommerce/transactions/status/buy/${TX1}/x`,
    "/recommerce/transactions/status/buy/not-a-uuid",
    `/recommerce/transactions/api/cancel/transaction`,
    "/messages/",
    "/messages/id/abc",
    "/recommerce/forsale/search/api/search/SEARCH_ID_BAP_COMMON",
    "/messages/api/conversations/users/abc/conversationgroups",
    `/messages/api/conversations/users/${LOGIN_ID}/seen`,
    `/messages/api/conversations/users/${LOGIN_ID}/conversations/a%2Fb/messages`,
    "/messages/../mina-sidor",
    "https://example.com/messages",
    "https://www.blocket.se.evil.example/messages",
  ];
  for (const path of bad) await expect(h.client.account(path, TOKEN)).rejects.toThrow("Refused");
  await expect(h.client.account("/messages", "bad\r\nx: y")).rejects.toThrow("not shaped like");
  await expect(h.client.account("/messages", "short")).rejects.toThrow("not shaped like");
  expect(h.seen).toEqual([]);
  for (const ok of [
    "/messages",
    `/messages/api/conversations/users/${LOGIN_ID}/conversationgroups?offset=0&limit=20`,
    `/messages/api/conversations/users/${LOGIN_ID}/conversations/${CONV}/messages?order=desc&size=50`,
    `/recommerce/transactions/status/buy/${TX1}`,
  ]) {
    await h.client.account(ok, TOKEN);
  }
  expect(h.seen).toHaveLength(4);
  // The status page is asked for as a page, not as data.
  expect(new Headers(h.seen[3]?.init.headers).get("accept")).toContain("text/html");
});

test("account calls and searches share one queue and one gap", async () => {
  const h = harness(
    (url) =>
      new URL(url).pathname.startsWith("/messages")
        ? signedIn()(url)
        : json({ docs: [], metadata: { result_size: { match_count: 0 } } }),
    { token: TOKEN },
  );
  await Promise.all([
    h.call("blocket_search", { query: "a" }),
    h.call(LIST, {}),
    h.call("blocket_search", { query: "b" }),
  ]);
  expect(h.seen).toHaveLength(4);
  expect(h.maxInFlight()).toBe(1);
  expect(h.sleeps).toEqual([GAP_MIN_MS, GAP_MIN_MS, GAP_MIN_MS]);
});

test("401 on the list: the login has expired, nothing is paused, the next call goes out", async () => {
  let signedOut = true;
  const h = harness(
    (url) =>
      signedOut && url.includes("conversationgroups")
        ? new Response(null, { status: 401 })
        : signedIn()(url),
    { token: TOKEN },
  );
  const first = await h.call(LIST, {}).catch((e: Error) => e.message);
  expect(first).toContain("Blocket login has expired");
  expect(first).toContain("sign in again");
  signedOut = false;
  expect(await h.call(LIST, {})).toContain("Phone X");
  // The expired answer forgot the user id: /messages, the 401, /messages again, the list.
  expect(h.seen).toHaveLength(4);
});

test("a redirect to a login page: the login has expired, nothing is paused", async () => {
  let out = true;
  const h = harness(
    (url) => (out ? redirect("https://www.blocket.se/login?next=1") : signedIn()(url)),
    {
      token: TOKEN,
    },
  );
  expect(await h.call(LIST, {}).catch((e: Error) => e.message)).toContain("has expired");
  out = false;
  expect(await h.call(LIST, {})).toContain("Phone X");
});

test("403 asking for BankID is no refusal: a clear line, no pause", async () => {
  let eid = true;
  const h = harness(
    (url) =>
      eid && url.includes("/conversations/")
        ? problem("/errors/eid-verification-required")
        : signedIn()(url),
    { token: TOKEN },
  );
  const say = await h.call("blocket_conversation", { id: CONV }).catch((e: Error) => e.message);
  expect(say).toContain("BankID");
  expect(say).toContain("Verifiera med BankID");
  expect(say).toContain("not a refusal");
  eid = false;
  const next = await h.call("blocket_conversation", { id: CONV });
  expect(next).toContain("No messages");
  // /messages, the failed conversation, the retried conversation: all went out.
  expect(h.seen).toHaveLength(3);
});

test("any other 403 pauses every request, the BankID one included in the wording only", async () => {
  for (const response of [
    () => problem("/errors/something-else"),
    () => new Response("blocked", { status: 403, headers: { "content-type": "text/html" } }),
    () => json({ type: "/errors/eid-verification-required" }, 403),
  ]) {
    const h = harness((url) => (url.includes("/conversations/") ? response() : signedIn()(url)), {
      token: TOKEN,
    });
    const first = await h.call("blocket_conversation", { id: CONV }).catch((e: Error) => e.message);
    expect(first).toContain("HTTP 403");
    expect(first).toContain("makes no request to Blocket until");
    const seen = h.seen.length;
    expect(await h.call(LIST, {}).catch((e: Error) => e.message)).toContain(
      "no request to Blocket until",
    );
    expect(h.seen).toHaveLength(seen);
  }
});

test("HTTP 429 pauses", async () => {
  const h = harness(
    (url) =>
      url.includes("conversationgroups") ? new Response("", { status: 429 }) : signedIn()(url),
    {
      token: TOKEN,
    },
  );
  expect(await h.call(LIST, {}).catch((e: Error) => e.message)).toContain("HTTP 429");
  const seen = h.seen.length;
  await h.call(LIST, {}).catch(() => undefined);
  expect(h.seen).toHaveLength(seen);
});

test("a web page where JSON was expected is a refusal pause", async () => {
  const h = harness(
    (url) => (url.includes("conversationgroups") ? html("<html>check</html>") : signedIn()(url)),
    {
      token: TOKEN,
    },
  );
  const first = await h.call(LIST, {}).catch((e: Error) => e.message);
  expect(first).toContain("text/html");
  expect(first).toContain("bot check");
  const seen = h.seen.length;
  await h.call(LIST, {}).catch(() => undefined);
  expect(h.seen).toHaveLength(seen);
});

test("a messages page without a user id is a changed shape", async () => {
  const h = harness(() => html("<html><body>hello</body></html>"), { token: TOKEN });
  expect(await h.call(LIST, {}).catch((e: Error) => e.message)).toContain("needs an update");
});

test("the user id is also read from the page's base64 config", async () => {
  const page = messagesPage("2000000077").replace(/<topbar-data-service[^>]*>/, "");
  const h = harness((url) => (url.endsWith("/messages") ? html(page) : signedIn()(url)), {
    token: TOKEN,
  });
  await h.call(LIST, {});
  expect(h.seen[1]?.url).toContain("/users/2000000077/");
});
