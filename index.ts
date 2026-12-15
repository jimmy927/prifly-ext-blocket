/**
 * The Blocket extension: what prifly imports. A toolbox for prompts:
 * `activate` registers the read-only `blocket_*` tools over one `Blocket`
 * client, so every session's requests share one queue, one gap between
 * requests and one refusal pause. The reader's login lives in the vault
 * (`blocket-session`), read on each call. No launcher, board, chip, panel,
 * poll or settings. The session instructions are `prompt.md` (the manifest's
 * `prompt`). Types come from `@prifly/extension-api` with `import type`, so
 * nothing of it is loaded at run time.
 */

import type { ExtensionApi } from "@prifly/extension-api";
import { Blocket } from "./client";
import { makeServices, type Services } from "./services";
import { blocketTools } from "./tools";

export function activate(given: ExtensionApi): () => void {
  let services: Services | null = makeServices(new Blocket(), () => ({
    vault: given.vault,
    features: given.features,
  }));
  given.tools?.register(blocketTools(() => services));
  given.log("activated", {});
  return () => {
    services = null;
  };
}
