/** Invented Blocket account answers: no real names, ids, ads or message texts. */

import { html, json, type Route } from "./harness";

export const TOKEN = "invented0cookie0value0for0tests0only0000000000000000000000000000";
export const LOGIN_ID = "2000000001";
export const CONV = "Aa1_-Bb2_-Cc3_-Dd4_-Ee5_-Ff6_-Gg7_-Hh8_-Ii9_-Jj0_-Kk1_-Ll2_-Mm3_-Nn4_-Oo5_-";
export const TX1 = "11111111-2222-4333-8444-555555555555";
export const TX2 = "66666666-7777-4888-8999-000000000000";

export const messagesPage = (id = LOGIN_ID): string =>
  `<html><body><topbar-data-service login-id="${id}" x="y"></topbar-data-service><main id="app" data-config='${Buffer.from(JSON.stringify({ loginId: Number(id) })).toString("base64")}'></main></body></html>`;

export const problem = (type: string, status = 403): Response =>
  new Response(
    JSON.stringify({ type, status, code: 100, eidAuthUrl: "https://example.invalid/eid" }),
    {
      status,
      headers: { "content-type": "application/problem+json" },
    },
  );

export type GroupSpec = {
  title?: string | null;
  itemId?: string;
  url?: string | null;
  status?: string | null;
  total?: number;
  conversations?: Partial<{
    conversationId: string;
    partnerName: string;
    unseenCounter: number;
    lastMessageOutgoing: boolean;
    lastMessageDate: string;
    lastMessagePreview: string;
  }>[];
};

export function group(spec: GroupSpec = {}): unknown {
  const itemId = spec.itemId ?? "28000001";
  const conversations = (spec.conversations ?? [{}]).map((c) => ({
    conversationId: CONV,
    itemId,
    itemType: "ad",
    lastMessageAttachmentsCount: 0,
    lastMessageDate: "2026-12-15T18:36:02.65198",
    lastMessagePreview: "Hej, finns den kvar?",
    lastMessageOutgoing: false,
    partnerId: "1400000001",
    partnerName: "someone",
    partnerEidVerified: true,
    partnerMemberSince: 2025,
    partnerRatingScore: null,
    partnerRatingCount: null,
    unseenCounter: 0,
    ...c,
  }));
  return {
    groupBasis: {
      itemInfo: {
        itemType: "ad",
        itemId,
        segment: "PRIVATE",
        title: spec.title === undefined ? "Phone X" : spec.title,
        imageUrl: null,
        status:
          spec.status === undefined || spec.status === null
            ? null
            : { type: "WARNING", text: spec.status },
        isOwner: false,
        url: spec.url === undefined ? `https://www.blocket.se/${itemId}` : spec.url,
        vertical: "recommerce",
      },
    },
    totalUnseenCounter: 0,
    totalNumberOfConversations: spec.total ?? conversations.length,
    lastMessagePreview: "x",
    lastMessageDate: "2026-12-15T18:36:02.65198",
    conversations,
  };
}

type Msg = {
  sent: string;
  body?: string;
  outgoing?: boolean;
  attachments?: string[];
};

/** A text message; `messages()` takes them oldest first and answers newest first, as Blocket does. */
export const text = (m: Msg): unknown => ({
  id: `m-${m.sent}`,
  body: m.body ?? "Hej!",
  type: "textMessage",
  sent: m.sent,
  partnerRead: true,
  read: true,
  outgoing: m.outgoing ?? true,
  attachments: (m.attachments ?? []).map((name) => ({
    objectId: "o1",
    contentType: "image/jpeg",
    name,
  })),
  typeProperties: null,
});

export type SystemSpec = {
  sent: string;
  type: string;
  header: string;
  text?: string | null;
  subText?: string | null;
  tx?: string | null;
};

export const system = (s: SystemSpec): unknown => ({
  id: `s-${s.sent}-${s.type}`,
  body: s.text ?? s.header,
  type: "systemMessage",
  sent: s.sent,
  partnerRead: true,
  read: true,
  outgoing: false,
  attachments: [],
  typeProperties: {
    header: s.header,
    text: s.text ?? null,
    subText: s.subText ?? null,
    label: "Se status",
    link:
      s.tx === null
        ? null
        : `https://www.blocket.se/recommerce/transactions/status/buy/${s.tx ?? TX1}`,
    type: s.type,
    tracking: { view: { object: { name: "New bid - buyer" } } },
  },
});

export const messages = (oldestFirst: unknown[]): unknown => ({
  messageResponseList: [...oldestFirst].reverse(),
  expandedMessageData: null,
});

export const BID = (amount: string, tx = TX1, sent = "2026-12-13T10:00:00.5", note?: string) =>
  system({
    sent,
    type: "TJT_NEW_BID_BUYER",
    header: `Du skickade ett prisförslag på ${amount} kr`,
    text:
      note ??
      "Pengarna har reserverats. Om säljaren inte godkänner erbjudandet inom 48 timmar blir pengarna tillgängliga på ditt konto igen.",
    subText:
      note === undefined
        ? null
        : "Pengarna har reserverats. Om säljaren inte godkänner erbjudandet inom 48 timmar blir pengarna tillgängliga på ditt konto igen.",
    tx,
  });

export const DECLINED = (tx = TX1, sent = "2026-12-13T11:00:00") =>
  system({
    sent,
    type: "TJT_SELLER_DECLINED_TRANSACTION_BUYER",
    header: "Säljaren har tackat nej till prisförslaget",
    text: "De reserverade pengarna är tillgängliga på ditt konto igen.",
    tx,
  });

/** The trap seen live: the TYPE and header say expired, the text says declined. */
export const EXPIRED = (tx = TX1, sent = "2026-12-13T11:00:00") =>
  system({
    sent,
    type: "TJT_TIMER_CANCELLED_TRANSACTION_BUYER",
    header: "Ditt prisförslag på den här varan har löpt ut",
    text: "Säljaren nekade ditt prissförslag, så pengarna kommer att återbetalas till dig.",
    tx,
  });

export const ACCEPTED = (tx = TX1, sent = "2026-12-13T11:00:00") =>
  system({
    sent,
    type: "TJT_BID_ACCEPTED_BUYER",
    header: "Hurra, varan är din! 🎉",
    text: "Anna kommer att skicka paketet med PostNord senast 23 december 2026.",
    subText: "Skickas det inte får du pengarna tillbaka automatiskt.",
    tx,
  });

export type StatusSpec = {
  bid?: string | null;
  steps?: { id: string; title: string; text: string; state: string }[];
};

/** A buy status page built the way Blocket builds it: its data in a base64 `data-props` attribute. */
export function statusPage(transactionState: string, spec: StatusSpec = {}): string {
  const props = {
    canUseHotjar: false,
    uiData: {
      context: { adId: 28000001, transactionId: TX1, transactionState },
      sections: {
        head: { title: "Status för köpet", text: "Phone X", bidString: spec.bid ?? "650 kr" },
        statusTimeline: {
          title: "Status",
          steps: spec.steps ?? [
            {
              id: "madeBid",
              title: "Prisförslaget skickat",
              text: "Nu behöver du bara vänta.<br><br>Om säljaren tackar nej återbetalas pengarna.",
              state: "CURRENT",
            },
          ],
        },
      },
    },
    lang: "sv",
  };
  const b64 = Buffer.from(JSON.stringify(props)).toString("base64");
  return `<html><body><broadcast-podlet data-props="e30="></broadcast-podlet><tjt-transaction-overview-layout data-props="${b64}"></tjt-transaction-overview-layout></body></html>`;
}

export const WITHDRAWN_STEPS = [
  {
    id: "madeBid",
    title: "Prisförslaget skickat",
    text: "Nu behöver du bara vänta.",
    state: "WITHDRAWN",
  },
  {
    id: "bidCanceled",
    title: "Du drog tillbaka prisförslaget",
    text: "Pengarna betalas tillbaka till ditt konto.",
    state: "CANCELED",
  },
];

type Pages = {
  list?: unknown;
  conversation?: unknown;
  loginPage?: Response;
  /** Status pages by transaction id; a transaction not listed answers as still waiting (BID_MADE). */
  status?: Record<string, Response | (() => Response)>;
};

function statusAnswer(pages: Pages, tx: string): Response {
  const page = pages.status?.[tx];
  if (page === undefined) return html(statusPage("BID_MADE"));
  return typeof page === "function" ? page() : page;
}

/** A signed-in Blocket: the messages page, the two JSON answers and buy status pages. */
export function signedIn(pages: Pages = {}): Route {
  return (url) => {
    const path = new URL(url).pathname;
    if (path === "/messages") return pages.loginPage ?? html(messagesPage());
    const tx = /^\/recommerce\/transactions\/status\/buy\/([0-9a-f-]{36})$/.exec(path)?.[1];
    if (tx !== undefined) return statusAnswer(pages, tx);
    if (path.endsWith("/conversationgroups")) return json(pages.list ?? [group()]);
    if (path.endsWith("/messages") && path.includes("/conversations/")) {
      return json(pages.conversation ?? messages([]));
    }
    return new Response("not found", { status: 404 });
  };
}
