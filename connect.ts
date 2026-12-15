/**
 * `blocket_connect`: gets the reader's Blocket login (the `__flt` cookie) into
 * the vault without the session, or the disk, ever seeing it.
 *
 * Step 1 (no `sealed`): a fresh RSA-2048 key pair in memory, and a one-line
 * script for prifly's `vault_run` on the web-login entry `blocket`. The script
 * reads the saved login (`$BLOCKET_BROWSER_STATE`), and prints only the cookie
 * encrypted for the public key. Step 2 (`sealed`): decrypt in memory, check the
 * login against Blocket, and file it with `api.vault.file`, which asks the
 * reader on a card. The cookie is in no answer, error or log.
 */

import { constants, generateKeyPairSync, type KeyObject, privateDecrypt } from "node:crypto";
import type { VaultFileResult as KnownResult } from "@prifly/extension-api";
import { z } from "zod";
import { type Account, type Env, SESSION_ENTRY } from "./account";
import { type Blocket, BlocketError, SESSION_VALUE } from "./client";

/** Newer prifly also answers `failed`; the installed types predate it. */
type VaultFileResult = KnownResult | { outcome: "failed"; message: string; produced?: boolean };

export const KEY_LIFETIME_MS = 30 * 60 * 1000;
export const PREFIX = "blocket-sealed:";

export const ConnectArgs = z.object({
  sealed: z
    .string()
    .trim()
    .optional()
    .describe(
      "The line the vault_run script printed, unchanged. Leave out to start: the answer then holds the vault_run call to make.",
    ),
});

/**
 * One self-contained script for `bun -e` and `node -e`: finds the unexpired
 * `__flt` cookie of blocket.se in the Playwright storage state and prints it
 * encrypted for `publicKey` (base64 DER), or one plain line. It never prints
 * the value, nor any error text (which could quote the file).
 */
export function scriptFor(publicKey: string): string {
  return [
    'const fs=require("fs"),c=require("crypto");',
    `const P="${publicKey}";`,
    "try{",
    'const s=JSON.parse(fs.readFileSync(process.env.BLOCKET_BROWSER_STATE,"utf8"));',
    "const t=Date.now()/1000;",
    'const k=(s.cookies||[]).find(x=>x.name==="__flt"&&typeof x.value==="string"&&x.value&&typeof x.domain==="string"&&(x.domain.replace(/^\\./,"")==="blocket.se"||x.domain.endsWith(".blocket.se"))&&!(x.expires>0&&x.expires<=t));',
    'if(!k){console.log("blocket-not-signed-in: the saved login has no unexpired __flt cookie for blocket.se");process.exit(0)}',
    'const key=c.createPublicKey({key:Buffer.from(P,"base64"),format:"der",type:"spki"});',
    'if(Buffer.byteLength(k.value)>190){console.log("blocket-error: the login value is too long to seal");process.exit(0)}',
    'console.log("blocket-sealed:"+c.publicEncrypt({key,padding:c.constants.RSA_PKCS1_OAEP_PADDING,oaepHash:"sha256"},Buffer.from(k.value)).toString("base64"))',
    '}catch(e){console.log("blocket-error: could not read the saved login")}',
  ].join("");
}

type Key = { privateKey: KeyObject; madeAt: number };

export class Connector {
  /** The newest key only, used once. */
  private key: Key | null = null;

  private readonly client: Blocket;
  private readonly account: Account;
  private readonly env: Env;

  constructor(client: Blocket, account: Account, env: Env) {
    this.client = client;
    this.account = account;
    this.env = env;
  }

  /** Step 1: a new key, and what the session does with it. */
  start(): string {
    const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    this.key = { privateKey, madeAt: this.client.now() };
    const der = publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const argv = JSON.stringify(["bun", "-e", scriptFor(der)]);
    return [
      "Connect Blocket, step 1 of 2. Make this one call with prifly's vault_run (the web-login entry `blocket` must exist and be signed in: see the sign-in steps in the Blocket instructions):",
      "",
      `vault_run entry: "blocket", argv: ${argv}`,
      "",
      '`node` may replace `"bun"` as the first item if bun is not installed. The script prints one line and never the login itself.',
      `If the line starts with "${PREFIX}", call blocket_connect again with that whole line, unchanged, as \`sealed\`. It is encrypted for this one key, which lives 30 minutes in memory and works once; it is no use to anyone else. Then the reader confirms a card (keep level 1).`,
      'If it says "blocket-not-signed-in", the saved login has no Blocket login: follow the sign-in steps in the Blocket instructions first.',
    ].join("\n");
  }

  /** Decrypt `sealed` with the key from `start`; the key is gone afterwards, whatever happens. */
  private open(sealed: string): string {
    const key = this.key;
    this.key = null;
    const again = "call blocket_connect again without arguments to get a fresh key and script.";
    if (key === null) throw new BlocketError(`There is no key waiting: ${again}`);
    if (this.client.now() - key.madeAt > KEY_LIFETIME_MS) {
      throw new BlocketError(`The key has expired (it lives 30 minutes): ${again}`);
    }
    const line = sealed.trim();
    if (!line.startsWith(PREFIX)) {
      throw new BlocketError(
        line.startsWith("blocket-not-signed-in")
          ? "The saved login has no Blocket login: follow the sign-in steps in the Blocket instructions, then connect again from the start."
          : line.startsWith("blocket-error: the login value is too long")
            ? "Blocket's login cookie is longer than this extension can seal: the extension needs an update; nothing was stored."
            : line.startsWith("blocket-error")
              ? `The script could not read the saved login (${line.slice(0, 120)}): sign in again with sign-in step 2 in the Blocket instructions, then ${again}`
              : `That is not the line the script prints (it starts with "${PREFIX}"): ${again}`,
      );
    }
    let value: string;
    try {
      value = privateDecrypt(
        {
          key: key.privateKey,
          padding: constants.RSA_PKCS1_OAEP_PADDING,
          oaepHash: "sha256",
        },
        Buffer.from(line.slice(PREFIX.length), "base64"),
      ).toString("utf8");
    } catch {
      throw new BlocketError(`That line was not sealed with the current key: ${again}`);
    }
    if (!SESSION_VALUE.test(value)) {
      throw new BlocketError("That is not a Blocket login cookie; nothing was stored.");
    }
    return value;
  }

  /** Step 2: check the login, then ask the reader to keep it. */
  async finish(sealed: string, signal: AbortSignal): Promise<string> {
    const vault = this.env().vault;
    const features = this.env().features;
    if (vault?.file === undefined || (features !== undefined && !features.includes("vault-file"))) {
      throw new BlocketError(
        "This prifly cannot file a login in the vault for an extension: prifly must be updated before Blocket can be connected.",
      );
    }
    const token = this.open(sealed);
    const hide = (text: string) => text.split(token).join("[hidden]");
    let loginId: string;
    try {
      loginId = await this.account.verify(token, signal);
    } catch (caught) {
      if (caught instanceof BlocketError) {
        throw new BlocketError(
          `${hide(caught.message)} The key is used up: to try again call blocket_connect without arguments.`,
        );
      }
      throw caught;
    }
    let result: VaultFileResult;
    try {
      result = (await vault.file(SESSION_ENTRY, {
        token,
        host: "www.blocket.se",
        label: "Blocket login session",
        why: "Lets the Blocket extension read your Blocket conversations (read-only; it never writes or sends).",
      })) as VaultFileResult;
    } catch (caught) {
      const why = caught instanceof Error ? caught.message : String(caught);
      throw new BlocketError(`Filing failed: ${hide(why)}; nothing was stored.`);
    }
    switch (result.outcome) {
      case "accepted":
        return result.level === 1
          ? `Blocket is connected (Blocket user ${loginId}); the login lasts about a year. Read-only: blocket_messages lists the conversations. To disconnect, delete the vault entry ${SESSION_ENTRY}.`
          : `The login was filed as ${SESSION_ENTRY} at level ${result.level}, but an extension reads only level 1: the reader must set it to level 1 in Settings → Vault, or the Blocket tools will say they are not connected.`;
      case "declined":
        return "The reader declined on the card: nothing was stored, and Blocket is not connected.";
      case "timed out":
        return "The card timed out with no answer: nothing was stored. Call blocket_connect again to start over.";
      case "failed":
        return result.produced === true
          ? `Filing failed: ${hide(result.message)}; something may have been stored: check the vault entry ${SESSION_ENTRY}, and connect again if it is missing.`
          : `Filing failed: ${hide(result.message)}; nothing was stored.`;
      case "refused":
        return `prifly refused to file the login: ${hide(result.message)}. Nothing was stored.`;
      default:
        throw new BlocketError(
          "prifly answered the card in a way this extension does not know; nothing was stored.",
        );
    }
  }
}
