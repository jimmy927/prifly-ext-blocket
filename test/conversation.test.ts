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
  system,
  TOKEN,
  TX1,
  TX2,
  text,
} from "./data";
import { harness, START } from "./harness";

const read = async (oldestFirst: unknown[], id: string = CONV, options = {}) => {
  const h = harness(signedIn({ conversation: messages(oldestFirst) }), {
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

test("waiting for the seller shows when the 48 hours end", async () => {
  const { out } = await read([BID("2 500", TX1, "2026-12-13T10:00:00.5")]);
  expect(offers(out)).toContain(
    `1. offer: 2 500 kr · sent 2026-12-13 11:00 · state: waiting for the seller; the 48 hours end 2026-12-15 11:00 · status page: ${STATUS(TX1)}`,
  );
  expect(START).toBeLessThan(Date.UTC(2026, 11, 15, 10, 0));
});

test("48 hours passed with no outcome: no answer shown", async () => {
  const { out } = await read([BID("2 500", TX1, "2026-12-08T10:00:00")]);
  expect(offers(out)).toContain("state: no answer shown, the 48 hours have passed");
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
  const unanswered = offers(
    (await read([BID("1 000", TX1), BID("1 500", TX2, "2026-12-13T12:00:00")])).out,
  ).split("\n");
  expect(unanswered[1]).toContain(
    "no outcome shown, and a later offer followed it: what happened to this one is not known",
  );
  expect(unanswered[2]).toContain("waiting for the seller");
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
  const w = offers((await read([BID("2 500", TX1, "2026-12-13T10:00:00"), shipped])).out);
  expect(w).toContain(
    "Blocket says: Paketet är skickat — Spårningsnummer 123 (last known state: waiting for the seller;",
  );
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
  const o = offers((await read([DECLINED(TX2)])).out);
  expect(o).toContain("amount not shown (the offer is older than these messages)");
  expect(o).toContain("declined");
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
