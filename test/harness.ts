/**
 * The tools over a `Blocket` client whose fetch, clock and sleep are fakes:
 * every request is recorded with its options, the clock only moves when the
 * client sleeps (or a test moves it), and no request leaves the machine.
 */

import type { ExtensionToolContext } from "@prifly/extension-api";
import { Blocket } from "../client";
import { blocketTools } from "../tools";

export type Seen = { url: string; init: RequestInit };
export type Route = (url: string) => Response | Promise<Response>;

export const START = Date.UTC(2026, 11, 13, 12, 0, 0);

export function harness(route: Route) {
  let clock = START;
  const seen: Seen[] = [];
  const sleeps: number[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const client = new Blocket({
    fetch: async (url, init) => {
      seen.push({ url, init });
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
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
  });
  const tools = blocketTools(() => client);
  const call = (name: string, args: Record<string, unknown>): Promise<string> => {
    const tool = tools.find((t) => t.name === name);
    if (tool === undefined) throw new Error(`No tool ${name}`);
    const ctx = { session: "fake-session", signal: new AbortController().signal };
    return tool.call(args, ctx as unknown as ExtensionToolContext);
  };
  return {
    call,
    seen,
    sleeps,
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
