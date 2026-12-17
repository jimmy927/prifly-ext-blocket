/**
 * The reader's Blocket login, as the extension uses it: read afresh from the
 * vault entry `blocket-session` on every call (never kept here), sent as the
 * `__flt` cookie only by `Blocket.account`, only to the messages paths. The
 * user id Blocket's calls need is read once from `/messages` and kept in
 * memory next to the token it was read with.
 */

import type { ExtensionVaultApi } from "@prifly/extension-api";
import { type Answer, type Blocket, BlocketError } from "./client";

export const SESSION_ENTRY = "blocket-session";

/** What prifly gives the extension at the time of a call. */
export type Env = () => {
  vault: ExtensionVaultApi | undefined;
  features: readonly string[] | undefined;
};

export const NOT_CONNECTED = `Blocket is not connected: the vault has no readable entry "${SESSION_ENTRY}" (it must be at level 1). Follow the sign-in steps in the Blocket instructions, then run blocket_connect.`;
export const EXPIRED =
  "The Blocket login has expired or is not signed in: sign in again (sign-in step 2 in the Blocket instructions), then run blocket_connect again. Nothing was retried.";
export const EID_NEEDED =
  'This Blocket login has not passed the BankID check yet, which reading a conversation needs once (the list of conversations works without it): sign in again with sign-in step 2 in the Blocket instructions, press "Verifiera med BankID" in a conversation, then run blocket_connect again. This is not a refusal; nothing is paused.';

/** What the last list showed about a conversation's ad and other party. */
export type Known = {
  title: string | null;
  link: string | null;
  adId: string | null;
  partner: string | null;
};

/** The user id from the `/messages` page: its `login-id` attribute, or the page's base64 config. */
export function loginIdOf(html: string): string | null {
  const direct = /<topbar-data-service\b[^>]*\blogin-id="(\d{1,20})"/.exec(html)?.[1];
  if (direct !== undefined) return direct;
  const config = /<main\b[^>]*\bdata-config='([A-Za-z0-9+/=_-]+)'/.exec(html)?.[1];
  if (config === undefined) return null;
  try {
    const id = (JSON.parse(Buffer.from(config, "base64").toString("utf8")) as { loginId?: unknown })
      .loginId;
    return typeof id === "number" || typeof id === "string"
      ? (/^\d{1,20}$/.exec(String(id))?.[0] ?? null)
      : null;
  } catch {
    return null;
  }
}

export class Account {
  /** Conversations seen in the last lists, by id. */
  readonly known = new Map<string, Known>();
  private ids: { token: string; loginId: string } | null = null;
  private readonly client: Blocket;
  private readonly env: Env;

  constructor(client: Blocket, env: Env) {
    this.client = client;
    this.env = env;
  }

  /** The login's token, read from the vault just now. */
  async token(): Promise<string> {
    const vault = this.env().vault;
    if (vault === undefined) {
      throw new BlocketError(
        "This prifly gives extensions no vault: prifly must be updated before Blocket can be connected.",
      );
    }
    let token: string | null;
    try {
      token = await vault.read(SESSION_ENTRY);
    } catch (caught) {
      const why = caught instanceof Error ? caught.message : String(caught);
      throw new BlocketError(`Could not read the vault (${why}); try again.`);
    }
    if (token === null) throw new BlocketError(NOT_CONNECTED);
    return token;
  }

  /** Check an `/messages` or JSON answer to an account call; throws a one-line answer for each failure. */
  private check(answer: Answer, want: "json" | "html", gone?: string): void {
    if (answer.status === 401 || (answer.status >= 300 && answer.status < 400)) {
      this.ids = null;
      throw new BlocketError(EXPIRED);
    }
    if (answer.status === 403) throw new BlocketError(EID_NEEDED);
    if (answer.status >= 500) {
      throw new BlocketError(
        `Blocket answered HTTP ${answer.status} (a fault on its side); try again later.`,
      );
    }
    if (answer.status === 404 && gone !== undefined) throw new BlocketError(gone);
    if (answer.status !== 200) {
      throw new BlocketError(
        `Blocket's messages answered HTTP ${answer.status} where they used to answer with data: its API has changed and this extension needs an update.`,
      );
    }
    if (!answer.contentType.includes(want)) {
      throw this.client.refuse(
        `Blocket answered with ${answer.contentType || "no content type"} instead of ${want === "json" ? "message data" : "the messages page"}, likely a bot check`,
      );
    }
  }

  /** Like `loginId`, but always asks Blocket: a login is checked before it is filed. */
  async verify(token: string, signal?: AbortSignal): Promise<string> {
    this.ids = null;
    return await this.loginId(token, signal);
  }

  /** The user id of `token`'s login, from cache or from one `/messages` request. */
  async loginId(token: string, signal?: AbortSignal): Promise<string> {
    if (this.ids !== null && this.ids.token === token) return this.ids.loginId;
    const answer = await this.client.account("/messages", token, signal);
    this.check(answer, "html");
    const loginId = loginIdOf(answer.text);
    if (loginId === null) {
      throw new BlocketError(
        "Blocket's messages page no longer shows a user id: its page has changed and this extension needs an update.",
      );
    }
    this.ids = { token, loginId };
    return loginId;
  }

  /** GET one of the login's HTML pages (a buy transaction's status page) and return its text. */
  async page(path: string, signal?: AbortSignal): Promise<string> {
    const token = await this.token();
    const answer = await this.client.account(path, token, signal);
    this.check(answer, "html");
    return answer.text;
  }

  /**
   * GET one JSON path for the connected login; `pathOf` gets the user id.
   * `gone` is the message for a 404 when that means the thing asked for no longer exists.
   */
  async json(
    pathOf: (loginId: string) => string,
    signal?: AbortSignal,
    gone?: string,
  ): Promise<unknown> {
    const token = await this.token();
    const loginId = await this.loginId(token, signal);
    const answer = await this.client.account(pathOf(loginId), token, signal);
    this.check(answer, "json", gone);
    try {
      return JSON.parse(answer.text);
    } catch {
      throw new BlocketError(
        "Blocket's messages answer is not valid JSON: its shape has changed and this extension needs an update.",
      );
    }
  }
}
