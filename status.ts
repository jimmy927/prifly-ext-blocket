/**
 * A buy transaction's status page (`/recommerce/transactions/status/buy/<id>`),
 * read for the one thing the conversation's messages cannot show: an offer the
 * buyer withdrew leaves no message at all (seen live on 2026-12-17), so only
 * this page says so. The page carries its state in a base64 `data-props`
 * attribute: `uiData.context.transactionState`, plus the bid and the steps.
 */

import { z } from "zod";
import { htmlToText } from "./html";
import { shapeChanged } from "./results";

/** The path of a buy transaction's status page; null for anything else. */
export function statusPathOf(link: string | null): string | null {
  if (link === null) return null;
  try {
    const url = new URL(link);
    if (url.origin !== "https://www.blocket.se") return null;
    return STATUS_PATH.test(url.pathname) ? url.pathname : null;
  } catch {
    return null;
  }
}

export const STATUS_PATH =
  /^\/recommerce\/transactions\/status\/buy\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const Text = z.string().nullish();

const Step = z.object({ id: Text, title: Text, text: Text, state: Text });

const Props = z.object({
  uiData: z.object({
    context: z.object({ transactionState: z.string().min(1) }),
    sections: z
      .object({
        head: z.object({ bidString: Text }).nullish().catch(null),
        statusTimeline: z
          .object({ steps: z.array(Step) })
          .nullish()
          .catch(null),
      })
      .nullish(),
  }),
});

export type Status = {
  /** Blocket's own name for the state, such as BID_CANCELED. */
  state: string;
  /** "650 kr", as the page shows it; null when not shown. */
  bid: string | null;
  /** The step the page marks current, else the last one, as plain text. */
  step: { title: string | null; text: string | null } | null;
};

const plain = (text: string | null | undefined): string | null => {
  const t = text ? htmlToText(text).replace(/\s+/g, " ").trim() : "";
  return t === "" ? null : t;
};

/** The status of a status page's HTML; throws when the page no longer carries it. */
export function statusOf(html: string): Status {
  const attributes = /\bdata-props=["']([A-Za-z0-9+/=_-]+)["']/g;
  let lastError: z.ZodError | null = null;
  for (let m = attributes.exec(html); m !== null; m = attributes.exec(html)) {
    let decoded: unknown;
    try {
      decoded = JSON.parse(Buffer.from(m[1] ?? "", "base64").toString("utf8"));
    } catch {
      continue;
    }
    const parsed = Props.safeParse(decoded);
    if (!parsed.success) {
      lastError = parsed.error;
      continue;
    }
    const { context, sections } = parsed.data.uiData;
    const steps = sections?.statusTimeline?.steps ?? [];
    const step = steps.find((s) => s.state === "CURRENT") ?? steps.at(-1) ?? null;
    return {
      state: context.transactionState,
      bid: plain(sections?.head?.bidString),
      step: step === null ? null : { title: plain(step.title), text: plain(step.text) },
    };
  }
  throw new Error(
    lastError === null
      ? "Blocket's status page no longer carries its state (no data-props); this extension needs an update."
      : shapeChanged("status page", lastError),
  );
}
