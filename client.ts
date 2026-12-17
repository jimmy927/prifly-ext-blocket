/**
 * Every request this extension makes to Blocket goes through one `Blocket`
 * client, which is where the limits the reader's permission rests on are
 * enforced, for all sessions together:
 *
 * - GET only, to https://www.blocket.se only. Searches and ads are public
 *   and cookie-free (`credentials: "omit"`, no cookie header). The reader's
 *   own messages are read with `account`, the one call that sends a cookie
 *   (`__flt`, the reader's Blocket login, given per call and never kept here),
 *   and only on the paths in `ACCOUNT_PATHS`; it uses the same queue.
 * - One request at a time: calls queue behind each other.
 * - A random `GAP_MIN_MS` to `GAP_MAX_MS` between the start of one request and
 *   the next, drawn anew after each; a call made later than that goes at once.
 *   There is no hourly or daily limit on the number of requests.
 * - A call cancelled while it queues or waits is dropped: nothing is sent and
 *   no later call is held back by it.
 * - A refusal (HTTP 403 or 429, or a bot check where data was expected)
 *   stops every request for `REFUSAL_PAUSE_MS`; nothing is retried. The one
 *   403 that is no refusal: an account call answered with "eid-verification-
 *   required" (this login must pass BankID once), which the caller reports.
 * - A plain User-Agent naming this extension, with nothing about the reader.
 * - Redirects are not followed blindly: the caller sees them and follows only
 *   to another blocket.se ad page, again through the queue.
 */

import { STATUS_PATH } from "./status";

export const ORIGIN = "https://www.blocket.se";
export const USER_AGENT = "prifly-ext-blocket/0.2.0 (read-only; one request at a time)";
export const GAP_MIN_MS = 15_000;
export const GAP_MAX_MS = 30_000;
export const TIMEOUT_MS = 15_000;
export const REFUSAL_PAUSE_MS = 60 * 60 * 1000;

/** The only paths a cookie is ever sent to: the messages page, the two message lists and a buy transaction's status page. */
export const ACCOUNT_PATHS: readonly RegExp[] = [
  /^\/messages$/,
  STATUS_PATH,
  /^\/messages\/api\/conversations\/users\/\d{1,20}\/conversationgroups$/,
  /^\/messages\/api\/conversations\/users\/\d{1,20}\/conversations\/[A-Za-z0-9_-]{1,200}\/messages$/,
];

/** What a `__flt` value may look like: nothing that could break out of a header. */
export const SESSION_VALUE = /^[A-Za-z0-9._~+/=%-]{16,512}$/;

export type Deps = {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  now: () => number;
  /** Rejects as soon as `signal` aborts, leaving no timer behind. */
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** From 0 up to but not including 1, like `Math.random`. */
  random: () => number;
};

export const realDeps: Deps = {
  fetch: (url, init) => fetch(url, init),
  now: () => Date.now(),
  sleep: (ms, signal) =>
    new Promise((done, fail) => {
      if (signal?.aborted) return fail(signal.reason);
      const stop = () => {
        clearTimeout(timer);
        fail(signal?.reason);
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", stop);
        done();
      }, ms);
      signal?.addEventListener("abort", stop, { once: true });
    }),
  random: () => Math.random(),
};

/** `promise`, or a rejection as soon as `signal` aborts. */
function unlessAborted(promise: Promise<unknown>, signal?: AbortSignal): Promise<unknown> {
  if (signal === undefined) return promise;
  return new Promise((done, fail) => {
    if (signal.aborted) return fail(signal.reason);
    const stop = () => fail(signal.reason);
    signal.addEventListener("abort", stop, { once: true });
    promise.then(done, fail).finally(() => signal.removeEventListener("abort", stop));
  });
}

export type Answer = {
  status: number;
  url: string;
  /** The Location header of a redirect, resolved against the request URL. */
  location: string | null;
  contentType: string;
  text: string;
};

export type Want = "json" | "html";

const ACCEPT: Record<Want, string> = {
  json: "application/json",
  html: "text/html,application/xhtml+xml",
};

/** A one-line answer for the session: thrown, and returned by prifly as the tool's error. */
export class BlocketError extends Error {}

function clock(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/** A 403 saying the login must pass a BankID check once: no refusal, the reader can fix it. */
function isEidProblem(contentType: string, text: string): boolean {
  if (!contentType.includes("problem+json")) return false;
  try {
    const body = JSON.parse(text) as { type?: unknown };
    return typeof body.type === "string" && body.type.includes("eid-verification-required");
  } catch {
    return false;
  }
}

export class Blocket {
  private queue: Promise<unknown> = Promise.resolve();
  private sent = 0;
  /** The earliest time the next request may start. */
  private nextAt = 0;
  private pausedUntil = 0;
  private pauseWhy = "";
  private readonly deps: Deps;

  constructor(deps: Deps = realDeps) {
    this.deps = deps;
  }

  /** How many requests have gone out (for tests and the smoke run). */
  sentCount(): number {
    return this.sent;
  }

  /** Stop every request for `REFUSAL_PAUSE_MS`, and say so. */
  refuse(why: string): BlocketError {
    this.pausedUntil = this.deps.now() + REFUSAL_PAUSE_MS;
    this.pauseWhy = why;
    return new BlocketError(
      `${why}: stopped, nothing retried; this extension makes no request to Blocket until ${clock(this.pausedUntil)}.`,
    );
  }

  /**
   * GET `path` (on www.blocket.se), queued behind every other request. `want`
   * is the Accept header: an ad page asked for with JSON preferred does not
   * come back as the page (seen live on 2026-12-13).
   */
  get(path: string, want: Want, signal?: AbortSignal): Promise<Answer> {
    const url = new URL(path, ORIGIN);
    if (url.origin !== ORIGIN) {
      return Promise.reject(new BlocketError(`Refused: ${url.origin} is not ${ORIGIN}.`));
    }
    return this.enqueue(url.href, ACCEPT[want], undefined, signal);
  }

  /**
   * GET one of the reader's own pages with their `__flt` login, queued like
   * every other request. Only `ACCOUNT_PATHS` are allowed, and `token` must
   * look like a cookie value; anything else is refused before it is queued.
   */
  account(path: string, token: string, signal?: AbortSignal): Promise<Answer> {
    const url = new URL(path, ORIGIN);
    if (url.origin !== ORIGIN) {
      return Promise.reject(new BlocketError(`Refused: ${url.origin} is not ${ORIGIN}.`));
    }
    if (!ACCOUNT_PATHS.some((allowed) => allowed.test(url.pathname))) {
      return Promise.reject(
        new BlocketError(`Refused: ${url.pathname} is not a path the Blocket login is sent to.`),
      );
    }
    if (!SESSION_VALUE.test(token)) {
      return Promise.reject(
        new BlocketError(
          "The stored Blocket login is not shaped like a Blocket cookie; connect again with blocket_connect.",
        ),
      );
    }
    const want: Want = url.pathname.startsWith("/messages/api/") ? "json" : "html";
    return this.enqueue(url.href, ACCEPT[want], `__flt=${token}`, signal);
  }

  /** The current time on this client's clock. */
  now(): number {
    return this.deps.now();
  }

  private enqueue(
    url: string,
    accept: string,
    cookie: string | undefined,
    signal?: AbortSignal,
  ): Promise<Answer> {
    const ahead = this.queue;
    const run = this.send(ahead, url, accept, cookie, signal);
    // A call cancelled in the queue ends before those ahead of it: the next still waits for them.
    // Holding no value, or every answer ever given would stay reachable through the chain.
    this.queue = Promise.allSettled([ahead, run]).then(() => undefined);
    return run;
  }

  private checkPause(): void {
    if (this.deps.now() < this.pausedUntil) {
      throw new BlocketError(
        `${this.pauseWhy}, so this extension makes no request to Blocket until ${clock(this.pausedUntil)}; do not retry before then.`,
      );
    }
  }

  /** Wait for the calls ahead and then for the gap, and take the slot. */
  private async waitTurn(ahead: Promise<unknown>, signal?: AbortSignal): Promise<void> {
    try {
      await unlessAborted(ahead, signal);
      this.checkPause();
      const wait = this.nextAt - this.deps.now();
      if (wait > 0) await this.deps.sleep(wait, signal);
      signal?.throwIfAborted();
    } catch (caught) {
      if (signal?.aborted) throw new BlocketError("Cancelled before a request was sent.");
      throw caught;
    }
    // A refusal may have come while this call slept.
    this.checkPause();
    const gap = GAP_MIN_MS + Math.floor(this.deps.random() * (GAP_MAX_MS - GAP_MIN_MS + 1));
    this.nextAt = this.deps.now() + gap;
    this.sent += 1;
  }

  /** The fetch itself, its failures as one line each. */
  private async fetchOnce(
    url: string,
    accept: string,
    cookie: string | undefined,
    signal?: AbortSignal,
  ): Promise<Response> {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    try {
      return await this.deps.fetch(url, {
        method: "GET",
        headers: {
          "user-agent": USER_AGENT,
          accept,
          "accept-language": "sv-SE,sv;q=0.9,en;q=0.5",
          ...(cookie === undefined ? {} : { cookie }),
        },
        redirect: "manual",
        credentials: "omit",
        signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
      });
    } catch (caught) {
      if (timeout.aborted || (caught instanceof Error && caught.name === "TimeoutError")) {
        throw new BlocketError(
          `Blocket did not answer within ${TIMEOUT_MS / 1000} s; try again later.`,
        );
      }
      if (signal?.aborted) throw new BlocketError("Cancelled before Blocket answered.");
      const why = caught instanceof Error ? caught.message : String(caught);
      throw new BlocketError(`Could not reach Blocket (${why}); try again later.`);
    }
  }

  private async send(
    ahead: Promise<unknown>,
    url: string,
    accept: string,
    cookie: string | undefined,
    signal?: AbortSignal,
  ): Promise<Answer> {
    await this.waitTurn(ahead, signal);
    const res = await this.fetchOnce(url, accept, cookie, signal);
    if (res.status === 429) throw this.refuse("Blocket is rate limiting this extension (HTTP 429)");
    if (res.status === 403 && cookie === undefined) {
      throw this.refuse("Blocket refused the request (HTTP 403, blocked)");
    }
    const where = res.headers.get("location");
    let text = "";
    try {
      text = await res.text();
    } catch (caught) {
      const why = caught instanceof Error ? caught.message : String(caught);
      throw new BlocketError(`Blocket's answer broke off (${why}); try again later.`);
    }
    if (res.status === 403 && !isEidProblem(res.headers.get("content-type") ?? "", text)) {
      throw this.refuse("Blocket refused the request (HTTP 403, blocked)");
    }
    return {
      status: res.status,
      url,
      location: where === null ? null : new URL(where, url).href,
      contentType: res.headers.get("content-type") ?? "",
      text,
    };
  }
}

/**
 * A JSON answer from one of Blocket's search endpoints. Anything but JSON
 * with HTTP 200 is a refusal (a web page where data was expected is a bot
 * check), a server error, or a moved endpoint.
 */
export async function getJson(
  client: Blocket,
  path: string,
  signal?: AbortSignal,
): Promise<unknown> {
  const answer = await client.get(path, "json", signal);
  if (answer.status >= 500) {
    throw new BlocketError(
      `Blocket answered HTTP ${answer.status} (a fault on its side); try again later.`,
    );
  }
  if (answer.status !== 200) {
    throw new BlocketError(
      `Blocket's search answered HTTP ${answer.status} where it used to answer with results: its API has changed and this extension needs an update.`,
    );
  }
  if (!answer.contentType.includes("json")) {
    throw client.refuse(
      `Blocket answered with a web page (${answer.contentType || "no content type"}) instead of search data, likely a bot check`,
    );
  }
  try {
    return JSON.parse(answer.text);
  } catch {
    throw new BlocketError(
      "Blocket's search answer is not valid JSON: its shape has changed and this extension needs an update.",
    );
  }
}
