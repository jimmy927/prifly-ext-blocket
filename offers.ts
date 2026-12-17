/**
 * Price offers, read from a conversation's system messages. An offer and its
 * outcome share the transaction id in their status link; the state comes from
 * Blocket's message TYPE, never from its wording (an expired offer has been
 * seen with text saying the seller declined). Nothing is guessed: a type this
 * file does not know is shown as Blocket's own words next to the last state
 * that is known.
 *
 * The messages cannot show everything: an offer the buyer withdrew leaves no
 * message at all, and an accepted offer has been seen with only the accepting
 * message. So an offer the messages leave open is checked on its status page
 * (`applyStatus`), and what that page says wins over the messages.
 */

import { thousands } from "./results";
import type { Status } from "./status";
import { stockholm } from "./time";

export const BID_HOURS = 48;
const HOUR_MS = 3_600_000;

export type SystemMessage = {
  at: number | null;
  type: string | null;
  header: string | null;
  text: string | null;
  subText: string | null;
  link: string | null;
};

type Known = "waiting" | "accepted" | "declined" | "expired" | "withdrawn";

export type Offer = {
  transaction: string;
  link: string | null;
  sentAt: number | null;
  /** Null when the offer itself is not among the messages. */
  header: string | null;
  note: string | null;
  seller: boolean;
  state: Known | null;
  /** Blocket's text of the accepting message, which carries the shipping state. */
  accepted: string | null;
  /** The newest message of this transaction when its type is not known. */
  unknown: SystemMessage | null;
  /** What the status page said, when it was read; its state then wins. */
  status: Status | null;
  /** Why the status page was not read, for an offer the messages leave open. */
  unchecked: string | null;
};

const OUTCOMES: Record<string, Known> = {
  TJT_SELLER_DECLINED_TRANSACTION_BUYER: "declined",
  TJT_TIMER_CANCELLED_TRANSACTION_BUYER: "expired",
  TJT_BID_ACCEPTED_BUYER: "accepted",
};

/** A status page's `transactionState`, as seen live on 2026-12-17. */
const STATUS_STATES: Record<string, Known> = {
  BID_MADE: "waiting",
  BID_CANCELED: "withdrawn",
  BID_DECLINED: "declined",
  BID_TIMED_OUT: "expired",
  SELLER_ACCEPTED: "accepted",
};

/** A buyer's offer whose state the messages do not settle: still waiting, or its own message missing. */
export function isOpen(offer: Offer): boolean {
  return (
    !offer.seller && offer.link !== null && (offer.state === "waiting" || offer.header === null)
  );
}

/** Set an offer's state from its status page; a state this file does not know is kept verbatim. */
export function applyStatus(offer: Offer, status: Status): void {
  offer.status = status;
  offer.unchecked = null;
  const known = STATUS_STATES[status.state];
  if (known === undefined) return;
  offer.state = known;
  offer.unknown = null;
  if (known === "accepted") {
    const said = [status.step?.title, status.step?.text].filter(Boolean).join(": ");
    offer.accepted = said || offer.accepted;
  } else {
    offer.accepted = null;
  }
}

/** The transaction id of a `.../transactions/status/<buy|sell>/<id>` link. */
export function transactionOf(link: string | null): string | null {
  if (link === null) return null;
  return /\/transactions\/status\/[a-z]+\/([A-Za-z0-9-]{8,})(?:[/?#]|$)/.exec(link)?.[1] ?? null;
}

/** "Du skickade ett prisförslag på 2 500 kr" → "2 500 kr"; spaces of any kind; null when unreadable. */
export function amountOf(header: string | null): string | null {
  if (header === null) return null;
  const m = /(?<![\d.,])(\d[\d\s]*(?:[,.]\d{1,2})?)\s*kr(?![A-Za-zåäöÅÄÖ])/i.exec(header);
  if (m === null || m[1] === undefined) return null;
  const n = Number(m[1].replace(/\s/g, "").replace(",", "."));
  if (!Number.isFinite(n)) return null;
  const [whole = "0", decimals] = m[1].replace(/\s/g, "").replace(",", ".").split(".");
  return `${thousands(Number(whole))}${decimals === undefined ? "" : `,${decimals}`} kr`;
}

const isNewBid = (type: string | null) => type?.startsWith("TJT_NEW_BID") === true;

function startOffer(m: SystemMessage, transaction: string): Offer {
  const seller = m.type?.endsWith("_SELLER") === true;
  const note = m.subText?.trim() ? (m.text?.trim() ?? null) : null;
  return {
    transaction,
    link: m.link,
    sentAt: m.at,
    header: m.header,
    note: note === "" ? null : note,
    seller,
    state: seller ? null : "waiting",
    accepted: null,
    unknown: seller ? m : null,
    status: null,
    unchecked: null,
  };
}

/** An outcome message: sets the offer's state, starting a bare offer when the offer itself is not shown. */
function applyOutcome(
  offers: Map<string, Offer>,
  m: SystemMessage,
  transaction: string,
  outcome: Known,
): void {
  const offer = offers.get(transaction) ?? {
    ...startOffer(m, transaction),
    sentAt: null,
    header: null,
    note: null,
  };
  offer.state = outcome;
  offer.unknown = null;
  offer.accepted =
    outcome === "accepted" ? [m.text, m.subText].filter(Boolean).join(" ") || null : null;
  offers.set(transaction, offer);
}

/** The offers of a conversation, from its system messages oldest first. */
export function readOffers(messages: SystemMessage[]): Offer[] {
  const offers = new Map<string, Offer>();
  for (const m of messages) {
    const transaction = transactionOf(m.link);
    if (transaction === null || m.type === null) continue;
    const have = offers.get(transaction);
    const outcome = OUTCOMES[m.type];
    if (have === undefined && isNewBid(m.type)) offers.set(transaction, startOffer(m, transaction));
    else if (outcome !== undefined) applyOutcome(offers, m, transaction, outcome);
    else if (have !== undefined) have.unknown = m;
  }
  return [...offers.values()];
}

function stateText(offer: Offer, later: boolean, now: number): string {
  if (offer.state === "accepted") {
    return `accepted${offer.accepted === null ? "" : `; Blocket says: ${offer.accepted}`}`;
  }
  if (offer.state === "declined") return "declined by the seller";
  if (offer.state === "expired") return "expired";
  if (offer.state === "withdrawn") return "withdrawn by you; Blocket pays the reserved money back";
  if (offer.state === "waiting") return waitingText(offer, later, now);
  return "state not known";
}

/** A waiting offer: when its 48 hours end, or that its fate is not known. */
function waitingText(offer: Offer, later: boolean, now: number): string {
  const checked = offer.status !== null && STATUS_STATES[offer.status.state] === "waiting";
  if (later && !checked) {
    return "no outcome shown, and a later offer followed it: what happened to this one is not known";
  }
  if (offer.sentAt === null) return "waiting for the seller (no time known)";
  const ends = offer.sentAt + BID_HOURS * HOUR_MS;
  if (now < ends) return `waiting for the seller; the ${BID_HOURS} hours end ${stockholm(ends)}`;
  return checked
    ? `still waiting for the seller, though the ${BID_HOURS} hours ended ${stockholm(ends)}`
    : `no answer shown, the ${BID_HOURS} hours have passed (they ended ${stockholm(ends)})`;
}

function offerState(offer: Offer, later: boolean, now: number): string {
  const u0 = offer.unknown;
  if (offer.seller && offer.state === null && u0 !== null) {
    const said = isNewBid(u0.type) ? u0.header : [u0.header, u0.text].filter(Boolean).join(" — ");
    return `Blocket says: ${said || "(no text)"}`;
  }
  const known = stateText(offer, later, now);
  const s = offer.status;
  if (s !== null) {
    if (STATUS_STATES[s.state] !== undefined) return `${known} (from the status page)`;
    const step = [s.step?.title, s.step?.text].filter(Boolean).join(" — ");
    return `the status page says ${s.state}${step ? `: ${step}` : ""} (from the messages: ${known})`;
  }
  const u = offer.unknown;
  const unchecked = offer.unchecked === null ? "" : `; status page not read: ${offer.unchecked}`;
  if (u === null) return `${known}${unchecked}`;
  const said = [u.header, u.text].filter(Boolean).join(" — ");
  return `Blocket says: ${said || `(a message of type ${u.type ?? "unknown"} without text)`} (last known state: ${known})${unchecked}`;
}

/** The amount, from the offer's own message or else from its status page. */
function amountText(offer: Offer, complete: boolean): string {
  if (offer.header !== null) {
    return amountOf(offer.header) ?? `amount not readable, Blocket's header: "${offer.header}"`;
  }
  const bid = offer.status?.bid ?? null;
  if (bid !== null) return `${amountOf(bid) ?? bid} (from the status page)`;
  return complete
    ? "amount not shown (this conversation has no message with the offer)"
    : "amount not shown (the offer is older than these messages)";
}

/**
 * The Offers section; "No price offers." when there are none. `complete` says
 * every message of the conversation came, so a missing offer message is not older.
 */
export function formatOffers(offers: Offer[], now: number, complete = false): string {
  if (offers.length === 0) return "## Offers\nNo price offers in these messages.";
  const lines = ["## Offers"];
  offers.forEach((offer, i) => {
    const what = amountText(offer, complete);
    const kind = offer.seller ? "offer received" : "offer";
    const parts = [
      `${i + 1}. ${kind}: ${what}`,
      offer.sentAt === null ? null : `sent ${stockholm(offer.sentAt)}`,
      offer.note === null ? null : `buyer's note: "${offer.note}"`,
      `state: ${offerState(offer, offers.slice(i + 1).length > 0, now)}`,
      offer.link === null ? null : `status page: ${offer.link}`,
    ];
    lines.push(parts.filter((p): p is string => p !== null).join(" · "));
  });
  return lines.join("\n");
}
