import { expect, test } from "bun:test";
import {
  ACCEPTED,
  BID,
  CONV,
  DECLINED,
  EXPIRED,
  group,
  messages,
  signedIn,
  statusPage,
  system,
  TOKEN,
  TX1,
  TX2,
  text,
  WITHDRAWN_STEPS,
} from "./data";
import { harness, html, START } from "./harness";

const TX3 = "33333333-2222-4333-8444-555555555555";
const TX4 = "44444444-2222-4333-8444-555555555555";

const read = async (
  oldestFirst: unknown[],
  id: string = CONV,
  options = {},
  status: Record<string, Response> = {},
) => {
  const h = harness(signedIn({ conversation: messages(oldestFirst), status }), {
    token: TOKEN,
    ...options,
  });
  return { h, out: await h.call("blocket_conversation", { id }) };
};
const offers = (out: string) => out.slice(out.indexOf("## Offers"), out.indexOf("## Messages"));
const STATUS = (tx: string) => `https://www.blocket.se/recommerce/transactions/status/buy/${tx}`;

test("the request: newest 50, desc, after one /messages for the user id", async () => {
  const { h } = await read([]);
  expect(h.seen.map((s) => new URL(s.url).pathname + new URL(s.url).search)).toEqual([
    "/messages",
    `/messages/api/conversations/users/2000000001/conversations/${CONV}/messages?order=desc&size=50`,
  ]);
});

test("accepts a link to the conversation, and rejects what is not an id", async () => {
  const { h } = await read([], `https://www.blocket.se/messages/id/${CONV}`);
  expect(h.seen[1]?.url).toContain(`/conversations/${CONV}/messages`);
  for (const bad of [
    "short",
    "has space has space has space",
    `https://example.com/messages/id/${CONV}`,
    `https://www.blocket.se/messages/id/${CONV}/x`,
    "../".repeat(10),
  ]) {
    const e = await harness(signedIn(), { token: TOKEN })
      .call("blocket_conversation", { id: bad })
      .catch((x: Error) => x.message);
    expect(e).toContain("Not a conversation id");
  }
});

test("messages come oldest first with time, who, text and attachment names", async () => {
  const { out } = await read([
    text({
      sent: "2026-12-13T18:37:09.840268",
      body: "Hej, är den kvar?\nTack",
      outgoing: true,
      attachments: ["6472.jpg", "6473.jpg"],
    }),
    text({ sent: "2026-12-14T08:00:00", body: "Ja!", outgoing: false }),
  ]);
  const start = out.indexOf("## Messages (oldest first, 2 shown)");
  expect(start).toBeGreaterThan(-1);
  expect(out.slice(start)).toContain(
    "2026-12-13 19:37 · you: Hej, är den kvar?\n    Tack [attachments: 6472.jpg, 6473.jpg]\n2026-12-14 09:00 · other party: Ja!",
  );
  expect(out).toContain("Ad and other party: not in this answer; see blocket_messages");
  expect(out).toContain("No price offers");
  expect(out).not.toContain("older ones may exist");
});

test("no messages, and 50 messages say older ones may exist", async () => {
  expect((await read([])).out).toContain("No messages.");
  const fifty = Array.from({ length: 50 }, (_, i) =>
    text({ sent: `2026-12-13T10:${String(i).padStart(2, "0")}:00` }),
  );
  expect((await read(fifty)).out).toContain("50 messages came, so older ones may exist");
});

test("the ad and the other party come from the last list when it showed the conversation, with no extra request", async () => {
  const h = harness(
    signedIn({
      list: [group({ status: "Såld" })],
      conversation: messages([text({ sent: "2026-12-13T10:00:00", outgoing: false })]),
    }),
    { token: TOKEN },
  );
  await h.call("blocket_messages", {});
  const out = await h.call("blocket_conversation", { id: CONV });
  expect(out).toContain(
    "Ad: Phone X · ad 28000001 · https://www.blocket.se/28000001 · other party: someone (from the last list).",
  );
  expect(out).toContain("other party (someone): Hej!");
  // /messages once, the list, the conversation: no request for ad facts.
  expect(h.seen).toHaveLength(3);
});

test("waiting for the seller shows when the 48 hours end, checked on the status page with the login", async () => {
  const { h, out } = await read([BID("2 500", TX1, "2026-12-13T10:00:00.5")]);
  expect(offers(out)).toContain(
    `1. offer: 2 500 kr · sent 2026-12-13 11:00 · state: waiting for the seller; the 48 hours end 2026-12-15 11:00 (from the status page) · status page: ${STATUS(TX1)}`,
  );
  expect(START).toBeLessThan(Date.UTC(2026, 11, 15, 10, 0));
  const last = h.seen.at(-1);
  expect(last?.url).toBe(STATUS(TX1));
  expect(last?.init.method).toBe("GET");
  expect(new Headers(last?.init.headers).get("cookie")).toBe(`__flt=${TOKEN}`);
  expect(h.seen).toHaveLength(3);
});

test("48 hours passed: still waiting per the status page, or no answer shown when the page cannot be read", async () => {
  const still = (await read([BID("2 500", TX1, "2026-12-08T10:00:00")])).out;
  expect(offers(still)).toContain(
    "state: still waiting for the seller, though the 48 hours ended 2026-12-10 11:00 (from the status page)",
  );
  const failed = (
    await read([BID("2 500", TX1, "2026-12-08T10:00:00")], CONV, {}, { [TX1]: html("x", 500) })
  ).out;
  expect(offers(failed)).toContain(
    "state: no answer shown, the 48 hours have passed (they ended 2026-12-10 11:00); status page not read: Blocket answered HTTP 500",
  );
});

test("a withdrawn offer, which leaves no message, shows as withdrawn from the status page", async () => {
  const { out } = await read(
    [BID("650", TX1, "2026-12-13T10:00:00")],
    CONV,
    {},
    {
      [TX1]: html(statusPage("BID_CANCELED", { steps: WITHDRAWN_STEPS })),
    },
  );
  expect(offers(out)).toContain(
    "1. offer: 650 kr · sent 2026-12-13 11:00 · state: withdrawn by you; Blocket pays the reserved money back (from the status page)",
  );
  expect(offers(out)).not.toContain("waiting");
});

test("declined and expired on the status page win over a waiting offer's messages", async () => {
  const declined = await read([BID("650")], CONV, {}, { [TX1]: html(statusPage("BID_DECLINED")) });
  expect(offers(declined.out)).toContain("state: declined by the seller (from the status page)");
  const expired = await read([BID("650")], CONV, {}, { [TX1]: html(statusPage("BID_TIMED_OUT")) });
  expect(offers(expired.out)).toContain("state: expired (from the status page)");
});

test("an accepted offer whose own message is missing gets its amount and step from the status page", async () => {
  const steps = [
    { id: "parcelPickup", title: "Frakt", text: "Varan är din!", state: "CURRENT" },
    {
      id: "parcelDelivery",
      title: "Frakt",
      text: "Adressen vi har sparat: Gatan 1",
      state: "FUTURE",
    },
  ];
  const { out } = await read(
    [ACCEPTED(TX1)],
    CONV,
    {},
    {
      [TX1]: html(statusPage("SELLER_ACCEPTED", { bid: "1 000 kr", steps })),
    },
  );
  const o = offers(out);
  expect(o).toContain(
    "1. offer: 1 000 kr (from the status page) · state: accepted; Blocket says: Frakt: Varan är din! (from the status page)",
  );
  expect(o).not.toContain("Gatan");
  expect(o).not.toContain("older");
});

test("a status page state not known is shown verbatim with the step and the messages' state", async () => {
  const steps = [{ id: "x", title: "Något nytt", text: "Ny text", state: "CURRENT" }];
  const { out } = await read(
    [BID("650")],
    CONV,
    {},
    {
      [TX1]: html(statusPage("SOMETHING_NEW", { steps })),
    },
  );
  expect(offers(out)).toContain(
    "state: the status page says SOMETHING_NEW: Något nytt — Ny text (from the messages: waiting for the seller;",
  );
});

test("settled offers make no status request; at most 3 open ones are read, newest first", async () => {
  const settled = await read([BID("900"), DECLINED()]);
  expect(settled.h.seen).toHaveLength(2);
  const txs = [TX1, TX2, TX3, TX4];
  const four = await read(txs.map((tx, i) => BID(`${i + 1}00`, tx, `2026-12-13T1${i}:00:00`)));
  expect(four.h.seen.slice(2).map((s) => s.url)).toEqual([STATUS(TX4), STATUS(TX3), STATUS(TX2)]);
  const o = offers(four.out).split("\n");
  expect(o[1]).toContain(
    "status page not read: only the newest 3 open offers are checked per call",
  );
  expect(o[2]).toContain("(from the status page)");
  // Each status page waits its turn: 15 s apart at the least.
  const at = four.h.seen.map((s) => s.at);
  for (let i = 1; i < at.length; i++)
    expect((at[i] ?? 0) - (at[i - 1] ?? 0)).toBeGreaterThanOrEqual(15_000);
});

test("after a status page fails no more are tried, and a refusal stops everything", async () => {
  const one = await read(
    [BID("100", TX1), BID("200", TX2, "2026-12-13T11:00:00")],
    CONV,
    {},
    {
      [TX2]: html("<html>no props</html>"),
    },
  );
  const o = offers(one.out).split("\n");
  expect(o[2]).toContain("status page not read: Blocket's status page no longer carries its state");
  expect(o[1]).toContain("status page not read: not tried after an earlier status page failed");
  expect(one.h.seen).toHaveLength(3);
  const refused = await read(
    [BID("100", TX1)],
    CONV,
    {},
    {
      [TX1]: new Response("", { status: 429 }),
    },
  );
  expect(offers(refused.out)).toContain(
    "status page not read: Blocket is rate limiting this extension",
  );
  const again = await refused.h
    .call("blocket_conversation", { id: CONV })
    .catch((e: Error) => e.message);
  expect(again).toContain("makes no request to Blocket until");
});

test("an offer missing from every message of a short conversation is not called older", async () => {
  const o = offers((await read([DECLINED(TX2)], CONV, {}, { [TX2]: html("x", 500) })).out);
  expect(o).toContain("amount not shown (this conversation has no message with the offer)");
});

test("declined, expired and accepted come from the type, and the trap says expired", async () => {
  const declined = (await read([BID("900"), DECLINED()])).out;
  expect(offers(declined)).toContain("900 kr");
  expect(offers(declined)).toContain("state: declined by the seller");
  const trap = (await read([BID("2 500"), EXPIRED()])).out;
  expect(offers(trap)).toContain("state: expired ·");
  expect(offers(trap)).not.toContain("declined");
  expect(offers(trap)).not.toContain("waiting");
  const accepted = (await read([BID("2 500"), ACCEPTED()])).out;
  expect(offers(accepted)).toContain(
    "state: accepted; Blocket says: Anna kommer att skicka paketet med PostNord senast 23 december 2026. Skickas det inte får du pengarna tillbaka automatiskt.",
  );
  // The messages section still shows each of Blocket's own words.
  expect(trap).toContain(
    "Blocket: Ditt prisförslag på den här varan har löpt ut — Säljaren nekade",
  );
});

test("the buyer's note is shown when there is one", async () => {
  const { out } = await read([BID("1 000", TX1, "2026-12-13T10:00:00", "Kan hämta idag")]);
  expect(offers(out)).toContain(`buyer's note: "Kan hämta idag"`);
  expect((await read([BID("1 000")])).out).not.toContain("buyer's note");
});

test("two offers in one conversation: each with its own outcome; an unanswered one before a later one is not guessed", async () => {
  const both = (
    await read([
      BID("1 000", TX1),
      DECLINED(TX1),
      BID("1 500", TX2, "2026-12-13T12:00:00"),
      ACCEPTED(TX2, "2026-12-13T13:00:00"),
    ])
  ).out;
  const o = offers(both).split("\n");
  expect(o[1]).toContain("1. offer: 1 000 kr");
  expect(o[1]).toContain("declined");
  expect(o[2]).toContain("2. offer: 1 500 kr");
  expect(o[2]).toContain("accepted");
  expect(o[2]).toContain(STATUS(TX2));
  // The status page settles an earlier unanswered offer...
  const unanswered = offers(
    (
      await read(
        [BID("1 000", TX1), BID("1 500", TX2, "2026-12-13T12:00:00")],
        CONV,
        {},
        {
          [TX1]: html(statusPage("BID_CANCELED", { steps: WITHDRAWN_STEPS })),
        },
      )
    ).out,
  ).split("\n");
  expect(unanswered[1]).toContain("withdrawn by you");
  expect(unanswered[2]).toContain("waiting for the seller; the 48 hours end");
  // ...and without it, nothing is guessed.
  const unread = offers(
    (
      await read(
        [BID("1 000", TX1), BID("1 500", TX2, "2026-12-13T12:00:00")],
        CONV,
        {},
        {
          [TX2]: html("x", 500),
        },
      )
    ).out,
  ).split("\n");
  expect(unread[1]).toContain(
    "no outcome shown, and a later offer followed it: what happened to this one is not known",
  );
});

test("an unknown later type of the same transaction is shown verbatim next to the last known state", async () => {
  const shipped = system({
    sent: "2026-12-14T09:00:00",
    type: "TJT_SHIPPED_BUYER",
    header: "Paketet är skickat",
    text: "Spårningsnummer 123",
  });
  const o = offers((await read([BID("2 500"), ACCEPTED(), shipped])).out);
  expect(o).toContain(
    "state: Blocket says: Paketet är skickat — Spårningsnummer 123 (last known state: accepted;",
  );
  const w = offers(
    (
      await read(
        [BID("2 500", TX1, "2026-12-13T10:00:00"), shipped],
        CONV,
        {},
        {
          [TX1]: html("x", 500),
        },
      )
    ).out,
  );
  expect(w).toContain(
    "Blocket says: Paketet är skickat — Spårningsnummer 123 (last known state: waiting for the seller;",
  );
  // A status page that is read replaces the message's words with its own state.
  const checked = offers((await read([BID("2 500"), shipped])).out);
  expect(checked).not.toContain("Paketet är skickat");
  expect(checked).toContain("(from the status page)");
  // A later known outcome replaces it.
  expect(offers((await read([BID("2 500"), shipped, DECLINED()])).out)).not.toContain(
    "Blocket says",
  );
});

test("a system message of an unknown type with another transaction is not an offer", async () => {
  const other = system({
    sent: "2026-12-14T09:00:00",
    type: "TJT_SHIPPED_BUYER",
    header: "Paketet är skickat",
    tx: TX2,
  });
  const out = (await read([BID("2 500"), other])).out;
  expect(offers(out).trim().split("\n")).toHaveLength(2);
  expect(out).toContain("Blocket: Paketet är skickat");
});

test("a seller-side message is shown verbatim; a new bid there is an offer received", async () => {
  const bid = system({
    sent: "2026-12-13T10:00:00",
    type: "TJT_NEW_BID_SELLER",
    header: "Du har fått ett prisförslag på 700 kr",
    text: "Svara inom 48 timmar.",
  });
  const o = offers((await read([bid])).out);
  expect(o).toContain("offer received: 700 kr");
  expect(o).toContain("state: Blocket says: Du har fått ett prisförslag på 700 kr");
  expect(o).not.toContain("waiting");
  const later = system({
    sent: "2026-12-13T11:00:00",
    type: "TJT_SELLER_ACCEPTED_SELLER",
    header: "Du godkände",
    text: "Skicka paketet",
  });
  expect(offers((await read([bid, later])).out)).toContain(
    "state: Blocket says: Du godkände — Skicka paketet",
  );
});

test("an outcome without a link is not attached; it stays among the messages", async () => {
  const lone = system({
    sent: "2026-12-13T11:00:00",
    type: "TJT_SELLER_DECLINED_TRANSACTION_BUYER",
    header: "Säljaren har tackat nej till prisförslaget",
    tx: null,
  });
  const out = (await read([BID("2 500", TX1, "2026-12-13T10:00:00"), lone])).out;
  expect(offers(out)).toContain("waiting for the seller");
  expect(offers(out)).not.toContain("declined");
  expect(out).toContain("Blocket: Säljaren har tackat nej till prisförslaget");
});

test("an outcome whose offer is older than the messages shown still gets a line", async () => {
  const fifty = [
    ...Array.from({ length: 49 }, (_, i) =>
      text({ sent: `2026-12-13T10:${String(i).padStart(2, "0")}:00` }),
    ),
    DECLINED(TX2, "2026-12-13T11:00:00"),
  ];
  const o = offers((await read(fifty, CONV, {}, { [TX2]: html("x", 500) })).out);
  expect(o).toContain("amount not shown (the offer is older than these messages)");
  expect(o).toContain("declined");
  const read2 = offers(
    (
      await read(
        [DECLINED(TX2)],
        CONV,
        {},
        { [TX2]: html(statusPage("BID_DECLINED", { bid: "900 kr" })) },
      )
    ).out,
  );
  expect(read2).toContain(
    "1. offer: 900 kr (from the status page) · state: declined by the seller (from the status page)",
  );
});

test("an amount that cannot be read shows the header", async () => {
  const odd = system({
    sent: "2026-12-13T10:00:00",
    type: "TJT_NEW_BID_BUYER",
    header: "Du skickade ett prisförslag",
    text: "x",
  });
  expect(offers((await read([odd])).out)).toContain(
    `amount not readable, Blocket's header: "Du skickade ett prisförslag"`,
  );
});

test("amounts with each kind of space are read in a conversation", async () => {
  for (const sep of [" ", "\u00a0", "\u202f"]) {
    expect(offers((await read([BID(`12${sep}500`)])).out)).toContain("12 500 kr");
  }
});

test("a changed conversation shape is said once", async () => {
  const h = harness(signedIn({ conversation: { messageResponseList: "no" } }), { token: TOKEN });
  expect(
    await h.call("blocket_conversation", { id: CONV }).catch((e: Error) => e.message),
  ).toContain("conversation answer has changed shape");
});

test("odd typeProperties and nulls do not break a conversation", async () => {
  const odd = {
    id: "1",
    body: null,
    type: "systemMessage",
    sent: "2026-12-13T10:00:00",
    outgoing: null,
    attachments: null,
    typeProperties: ["x"],
    extra: true,
  };
  const { out } = await read([
    odd,
    { ...odd, type: "textMessage", typeProperties: null, body: "hi" },
  ]);
  expect(out).toContain("## Messages (oldest first, 2 shown)");
});

test("conversation and list tools say read-only, never instructions, and no polling", () => {
  const h = harness(signedIn());
  for (const name of ["blocket_messages", "blocket_conversation", "blocket_connect"]) {
    const d = h.tools.find((t) => t.name === name)?.description ?? "";
    expect(d).toContain("cannot send, bid, accept, decline or report");
  }
  expect(h.tools.find((t) => t.name === "blocket_messages")?.description).toContain(
    "can be wrong about WHY an offer ended",
  );
});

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
        new URL(url).pathname.includes(fail)
          ? new Response("x", { status })
          : signedIn()(url),
      { token: TOKEN },
    );
    const e = await h.call(tool, args).catch((x: Error) => x.message);
    expect(e).toContain(`answered HTTP ${status} where they used to answer with data`);
    expect(e).toContain("its API has changed");
  }
});
