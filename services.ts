/** What the tools run over: the one client, the login read from the vault, and the connect steps. */

import { Account, type Env } from "./account";
import type { Blocket } from "./client";
import { Connector } from "./connect";

export type Services = { client: Blocket; account: Account; connect: Connector };

export function makeServices(client: Blocket, env: Env): Services {
  const account = new Account(client, env);
  return { client, account, connect: new Connector(client, account, env) };
}
