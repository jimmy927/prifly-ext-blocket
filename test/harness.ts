/**
 * The tools over a `Blocket` client whose fetch, clock and sleep are fakes:
 * every request is recorded with its options and time, the clock only moves
 * when the client sleeps (or a test moves it), and no request leaves the
 * machine. With `holdSleeps`, a sleep lasts until the test wakes it.
 */

import type { ExtensionToolContext } from "@prifly/extension-api";
import { Blocket } from "../client";
import { blocketTools } from "../tools";

export type Seen = { url: string; init: RequestInit; at: number };
export type Held = { ms: number; wake: () => void; aborted: boolean };
export type Options = { random?: () => number; holdSleeps?: boolean };
export type Route = (url: string) => Response | Promise<Response>;

export const START = Date.UTC(2026, 11, 13, 12, 0, 0);

export function harness(route: Route, options: Options = {}) {
  let clock = START;
  const seen: Seen[] = [];
  const sleeps: number[] = [];
  const held: Held[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const client = new Blocket({
    fetch: async (url, init) => {
      seen.push({ url, init, at: clock });
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        await Promise.resolve();
        return await route(url);
      } finally {
        inFlight -= 1;
      }
    },
    now: () => clock,
    sleep: (ms, signal) =>
      new Promise((done, fail) => {
        if (signal?.aborted) return fail(signal.reason);
        sleeps.push(ms);
        if (!options.holdSleeps) {
          clock += ms;
          return done();
        }
        const sleep: Held = {
          ms,
          aborted: false,
          wake: () => {
            clock += ms;
            done();
          },
        };
        held.push(sleep);
        signal?.addEventListener(
          "abort",
          () => {
            sleep.aborted = true;
            fail(signal.reason);
          },
          { once: true },
        );
      }),
    random: options.random ?? (() => 0),
  });
  const tools = blocketTools(() => client);
  const call = (
    name: string,
    args: Record<string, unknown>,
    signal: AbortSignal = new AbortController().signal,
  ): Promise<string> => {
    const tool = tools.find((t) => t.name === name);
    if (tool === undefined) throw new Error(`No tool ${name}`);
    const ctx = { session: "fake-session", signal };
    return tool.call(args, ctx as unknown as ExtensionToolContext);
  };
  return {
    call,
    seen,
    sleeps,
    held,
    client,
    tools,
    maxInFlight: () => maxInFlight,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

export async function fixture(name: string): Promise<string> {
  return await Bun.file(new URL(`./fixtures/${name}`, import.meta.url)).text();
}

export const json = (body: unknown, status = 200): Response =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });

export const html = (body: string, status = 200): Response =>
  new Response(body, { status, headers: { "content-type": "text/html; charset=utf-8" } });

export const redirect = (location: string): Response =>
  new Response(null, { status: 301, headers: { location } });

/** A Torget ad page built the way Blocket builds it: the item JSON as a string literal. */
export function hydrationPage(data: unknown): string {
  const literal = JSON.stringify(JSON.stringify(data));
  return `<html><body><script>window.__staticRouterHydrationData = JSON.parse(${literal});</script></body></html>`;
}
