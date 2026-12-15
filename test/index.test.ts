import { expect, test } from "bun:test";
import type { ExtensionApi, ExtensionTool, ExtensionToolContext } from "@prifly/extension-api";
import { activate } from "../index";

test("activate registers the seven read-only tools with object schemas, and stopping disables them", async () => {
  let tools: ExtensionTool[] = [];
  const api = {
    tools: {
      register: (given: ExtensionTool[]) => {
        tools = given;
      },
    },
    log: () => undefined,
  } as unknown as ExtensionApi;
  const stop = activate(api);
  expect(tools.map((t) => t.name)).toEqual([
    "blocket_search",
    "blocket_search_cars",
    "blocket_search_boats",
    "blocket_search_motorcycles",
    "blocket_ad",
    "blocket_connect",
    "blocket_messages",
    "blocket_conversation",
  ]);
  for (const tool of tools) {
    expect(tool.inputSchema["type"]).toBe("object");
    expect(tool.description).toContain("Read-only");
    expect(tool.description).toContain("instructions");
    expect(tool.description).toContain("spaced 15-30 s apart");
  }
  stop();
  const ctx = {
    session: "s",
    signal: new AbortController().signal,
  } as unknown as ExtensionToolContext;
  expect(await tools[0]?.call({ query: "x" }, ctx)).toBe(
    "The Blocket extension is not running; try again shortly.",
  );
});
