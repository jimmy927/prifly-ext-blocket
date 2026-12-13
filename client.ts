/**
 * Every request this extension makes to Blocket goes through one `Blocket`
 * client, which is where the limits the reader's permission rests on are
 * enforced, for all sessions together:
 *
 * - GET only, to https://www.blocket.se only; no login, no cookies, no tokens
 *   (`credentials: "omit"`, no cookie header ever set or kept).
 * - One request at a time: calls queue behind each other.
 * - A pause of at least `GAP_MS` between the start of one request and the next.
 * - At most `HOURLY_CAP` requests in any rolling hour; past it the tool
 *   answers without asking Blocket.
 * - A refusal (HTTP 403 or 429, or a bot check where data was expected)
 *   stops every request for `REFUSAL_PAUSE_MS`; nothing is retried.
 * - A plain User-Agent naming this extension, with nothing about the reader.
 * - Redirects are not followed blindly: the caller sees them and follows only
 *   to another blocket.se ad page, again through the queue.
 */

export const ORIGIN = "https://www.blocket.se";
export const USER_AGENT =
  "prifly-ext-blocket/0.1.0 (read-only search and ad reading; one request at a time)";
export const GAP_MS = 3_000;
export const HOURLY_CAP = 60;
export const TIMEOUT_MS = 15_000;
export const REFUSAL_PAUSE_MS = 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export type Deps = {
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
};

export const realDeps: Deps = {
  fetch: (url, init) => fetch(url, init),
  now: () => Date.now(),
  sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
};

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

export class Blocket {
  private queue: Promise<unknown> = Promise.resolve();
  private sent: number[] = [];
  private pausedUntil = 0;
  private pauseWhy = "";
  private readonly deps: Deps;

  constructor(deps: Deps = realDeps) {
    this.deps = deps;
  }

  /** How many requests went out in the last hour (for tests and the smoke run). */
  sentLastHour(): number {
    const now = this.deps.now();
    return this.sent.filter((at) => now - at < HOUR_MS).length;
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
    const run = this.queue.then(() => this.send(url.href, ACCEPT[want], signal));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async waitTurn(): Promise<void> {
    let now = this.deps.now();
    if (now < this.pausedUntil) {
      throw new BlocketError(
        `${this.pauseWhy}, so this extension makes no request to Blocket until ${clock(this.pausedUntil)}; do not retry before then.`,
      );
    }
    this.sent = this.sent.filter((at) => now - at < HOUR_MS);
    const oldest = this.sent[0];
    if (this.sent.length >= HOURLY_CAP && oldest !== undefined) {
      throw new BlocketError(
        `This extension's cap of ${HOURLY_CAP} requests to Blocket per hour is used up; the next is possible at ${clock(oldest + HOUR_MS)}. Do not retry before then.`,
      );
    }
    const last = this.sent[this.sent.length - 1];
    if (last !== undefined && now - last < GAP_MS) {
      await this.deps.sleep(GAP_MS - (now - last));
      now = this.deps.now();
    }
    this.sent.push(now);
  }

  /** The fetch itself, its failures as one line each. */
  private async fetchOnce(url: string, accept: string, signal?: AbortSignal): Promise<Response> {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    try {
      return await this.deps.fetch(url, {
        method: "GET",
        headers: {
          "user-agent": USER_AGENT,
          accept,
          "accept-language": "sv-SE,sv;q=0.9,en;q=0.5",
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

  private async send(url: string, accept: string, signal?: AbortSignal): Promise<Answer> {
    await this.waitTurn();
    const res = await this.fetchOnce(url, accept, signal);
    if (res.status === 429) throw this.refuse("Blocket is rate limiting this extension (HTTP 429)");
    if (res.status === 403) throw this.refuse("Blocket refused the request (HTTP 403, blocked)");
    const where = res.headers.get("location");
    let text = "";
    try {
      text = await res.text();
    } catch (caught) {
      const why = caught instanceof Error ? caught.message : String(caught);
      throw new BlocketError(`Blocket's answer broke off (${why}); try again later.`);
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
