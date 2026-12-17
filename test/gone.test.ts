import { expect, test } from "bun:test";
import { CONV, signedIn, TOKEN } from "./data";
import { harness } from "./harness";

test("a 404 on one conversation says it is gone, not that the API changed", async () => {
  const h = harness(
    (url) =>
      new URL(url).pathname.includes("/conversations/")
        ? new Response("not found", { status: 404 })
        : signedIn()(url),
    { token: TOKEN },
  );
  const e = await h.call("blocket_conversation", { id: CONV }).catch((x: Error) => x.message);
  expect(e).toBe(
    "The conversation is gone (a withdrawn offer removes it, or the id is wrong). Check blocket_messages for the current list.",
  );
});

test("a 404 on the conversation list, and other statuses, keep the API-changed message", async () => {
  for (const [tool, args, fail] of [
    ["blocket_messages", {}, "/conversationgroups"],
    ["blocket_conversation", { id: CONV }, "/conversations/"],
  ] as const) {
    const status = tool === "blocket_messages" ? 404 : 418;
    const h = harness(
      (url) =>
        new URL(url).pathname.includes(fail) ? new Response("x", { status }) : signedIn()(url),
      { token: TOKEN },
    );
    const e = await h.call(tool, args).catch((x: Error) => x.message);
    expect(e).toContain(`answered HTTP ${status} where they used to answer with data`);
    expect(e).toContain("its API has changed");
  }
});
