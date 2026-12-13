/**
 * The Blocket extension: what prifly imports. A toolbox for prompts:
 * `activate` registers the read-only `blocket_*` tools over one `Blocket`
 * client, so every session's requests share one queue, one gap between
 * requests and one refusal pause. No launcher, board, chip, panel, poll or
 * settings. The session instructions are `prompt.md` (the manifest's
 * `prompt`). Types come from `@prifly/extension-api` with `import type`, so
 * nothing of it is loaded at run time.
 */

import type { ExtensionApi } from "@prifly/extension-api";
import { Blocket } from "./client";
import { blocketTools } from "./tools";

export function activate(given: ExtensionApi): () => void {
  let client: Blocket | null = new Blocket();
  given.tools?.register(blocketTools(() => client));
  given.log("activated", {});
  return () => {
    client = null;
  };
}
