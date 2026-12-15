/**
 * A small live run of the real tools against blocket.se, by hand only
 * (`bun smoke.ts [vehicle ad link]`); never part of `bun test`. It makes at
 * most five requests, through the same client, queue, gap and refusal pause
 * the extension uses, so it takes one to two minutes: a Torget search (1),
 * the first hit read by its id (2: the short link and the ad page), a vehicle
 * ad by its link when one is given (1), and a search with no hits (1). Each
 * answer is printed shortened.
 */

import type { ExtensionToolContext } from "@prifly/extension-api";
import { Blocket } from "./client";
import { makeServices } from "./services";
import { blocketTools } from "./tools";

const client = new Blocket();
const services = makeServices(client, () => ({ vault: undefined, features: undefined }));
const tools = blocketTools(() => services);
const ctx = {
  session: "smoke",
  signal: new AbortController().signal,
} as unknown as ExtensionToolContext;

async function run(name: string, args: Record<string, unknown>): Promise<string> {
  const tool = tools.find((t) => t.name === name);
  if (tool === undefined) throw new Error(`no tool ${name}`);
  const started = Date.now();
  let text: string;
  try {
    text = await tool.call(args, ctx);
  } catch (caught) {
    text = `TOOL ERROR: ${caught instanceof Error ? caught.message : String(caught)}`;
  }
  const lines = text.split("\n");
  const shown =
    lines.slice(0, 24).join("\n") + (lines.length > 24 ? `\n… (${lines.length} lines)` : "");
  console.log(`\n=== ${name} ${JSON.stringify(args)} (${Date.now() - started} ms)\n${shown}`);
  return text;
}

const found = await run("blocket_search", {
  query: "skrivbord",
  location: "Uppsala",
  priceMax: 1500,
  sort: "newest",
  limit: 3,
});
const firstId = / · id (\d+)\n/.exec(found)?.[1];
if (firstId !== undefined) await run("blocket_ad", { id: firstId });
const vehicle = process.argv[2];
if (vehicle !== undefined) await run("blocket_ad", { url: vehicle });
await run("blocket_search", { query: "qxzvqxzvq" });
console.log(`\nRequests sent: ${client.sentCount()}`);
