import { expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { VaultFileResult } from "@prifly/extension-api";
import { KEY_LIFETIME_MS, PREFIX } from "../connect";
import { LOGIN_ID, signedIn, TOKEN } from "./data";
import { harness, type Options, redirect } from "./harness";

type Cookie = { name: string; value: string; domain: string; path: string; expires: number };
const cookie = (over: Partial<Cookie> = {}): Cookie => ({
  name: "__flt",
  value: TOKEN,
  domain: ".blocket.se",
  path: "/",
  expires: Date.now() / 1000 + 86_400,
  ...over,
});

/** Runs the script from blocket_connect's answer with bun, on an invented saved login. */
async function runScript(answer: string, cookies: Cookie[]): Promise<string> {
  const argv = JSON.parse(/argv: (\[.*\])$/m.exec(answer)?.[1] ?? "[]") as string[];
  expect(argv.slice(0, 2)).toEqual(["bun", "-e"]);
  const dir = await mkdtemp(join(tmpdir(), "blocket-state-"));
  try {
    const state = join(dir, "state.json");
    await writeFile(state, JSON.stringify({ cookies, origins: [] }));
    const child = Bun.spawn([process.execPath, "-e", argv[2] ?? ""], {
      env: { ...process.env, BLOCKET_BROWSER_STATE: state },
      stdout: "pipe",
      stderr: "pipe",
      windowsHide: true,
    });
    const [out, err] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    await child.exited;
    expect(err).toBe("");
    return out.trim();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const connect = (h: ReturnType<typeof harness>, sealed?: string) =>
  h.call("blocket_connect", sealed === undefined ? {} : { sealed }).catch((e: Error) => e.message);

test("the sealing round trip: the script prints only ciphertext, the vault gets the cookie after a check", async () => {
  const h = harness(signedIn(), { token: null });
  const start = await connect(h);
  expect(start).toContain("vault_run");
  expect(start).toContain('"blocket"');
  expect(start).toContain("`node` may replace");
  expect(start).not.toContain(TOKEN);
  const printed = await runScript(start, [cookie()]);
  expect(printed).toStartWith(PREFIX);
  expect(printed).not.toContain(TOKEN);
  expect(printed.split("\n")).toHaveLength(1);
  const done = await connect(h, printed);
  expect(done).toContain("Blocket is connected");
  expect(done).toContain(LOGIN_ID);
  expect(done).toContain("delete the vault entry blocket-session");
  expect(done).not.toContain(TOKEN);
  expect(h.vault.filed).toHaveLength(1);
  expect(h.vault.filed[0]?.name).toBe("blocket-session");
  expect(h.vault.filed[0]?.request).toMatchObject({
    token: TOKEN,
    host: "www.blocket.se",
    label: "Blocket login session",
  });
  expect(h.vault.filed[0]?.request.why.length).toBeGreaterThan(10);
  // The login was checked through the normal queue, with the cookie, on /messages only.
  expect(
    h.seen.map((s) => [new URL(s.url).pathname, new Headers(s.init.headers).get("cookie")]),
  ).toEqual([["/messages", `__flt=${TOKEN}`]]);
});

test("the script picks the unexpired __flt of blocket.se and ignores other cookies", async () => {
  const h = harness(signedIn());
  const start = await connect(h);
  const printed = await runScript(start, [
    cookie({ value: "wrongdomaincookie0000000000", domain: "example.com" }),
    cookie({ value: "expiredcookie000000000000000", expires: 1_000 }),
    cookie({ name: "other", value: "othercookie000000000000000" }),
    cookie({ domain: "www.blocket.se", expires: -1 }),
  ]);
  await connect(h, printed);
  expect(h.vault.filed[0]?.request.token).toBe(TOKEN);
});

test("no unexpired cookie: one plain line, and passing it on points at signing in", async () => {
  const h = harness(signedIn());
  const start = await connect(h);
  for (const cookies of [[], [cookie({ expires: 1_000 })], [cookie({ domain: "example.com" })]]) {
    const line = await runScript(start, cookies);
    expect(line).toStartWith("blocket-not-signed-in");
    expect(line).not.toContain(TOKEN);
  }
  const said = await connect(
    h,
    "blocket-not-signed-in: the saved login has no unexpired __flt cookie",
  );
  expect(said).toContain("sign-in steps");
  expect(h.vault.filed).toEqual([]);
});

test("a key works once; a second use, a wrong key and an expired key say to start again", async () => {
  const h = harness(signedIn());
  const first = await runScript(await connect(h), [cookie()]);
  await connect(h, first);
  expect(await connect(h, first)).toContain(
    "There is no key waiting: call blocket_connect again without arguments",
  );
  // A line sealed for an older key, after a newer one was made.
  const older = await runScript(await connect(h), [cookie()]);
  await connect(h);
  expect(await connect(h, older)).toContain("not sealed with the current key");
  // Expired after 30 minutes.
  const fresh = await runScript(await connect(h), [cookie()]);
  h.advance(KEY_LIFETIME_MS + 1);
  expect(await connect(h, fresh)).toContain("expired");
  expect(await connect(h, fresh)).toContain("again without arguments");
  // Nothing at all.
  expect(await connect(harness(signedIn()), `${PREFIX}AAAA`)).toContain("no key waiting");
  expect(await connect(h, "gibberish")).toContain("no key waiting");
  expect(h.vault.filed).toHaveLength(1);
});

test("not the line the script prints, and not a cookie", async () => {
  const h = harness(signedIn());
  await connect(h);
  expect(await connect(h, "hello")).toContain(`starts with "${PREFIX}"`);
  await connect(h);
  expect(await connect(h, `${PREFIX}%%%`)).toContain("not sealed with the current key");
  expect(h.vault.filed).toEqual([]);
});

test("a login that is not signed in is not filed", async () => {
  const h = harness(() => redirect("https://www.blocket.se/login"));
  const printed = await runScript(await connect(h), [cookie()]);
  const said = await connect(h, printed);
  expect(said).toContain("has expired or is not signed in");
  expect(said).not.toContain(TOKEN);
  expect(h.vault.filed).toEqual([]);
});

async function outcome(file: VaultFileResult | Error) {
  const h = harness(signedIn(), {
    file: async () => {
      if (file instanceof Error) throw file;
      return file;
    },
  });
  const printed = await runScript(await connect(h), [cookie()]);
  return await connect(h, printed);
}

test("every vault.file outcome has its own answer, and none shows the cookie", async () => {
  expect(await outcome({ outcome: "accepted", level: 1 })).toContain("Blocket is connected");
  const level2 = await outcome({ outcome: "accepted", level: 2 });
  expect(level2).toContain("level 2");
  expect(level2).toContain("level 1");
  expect(level2).not.toContain("is connected");
  expect(await outcome({ outcome: "accepted", level: 4 })).toContain("level 4");
  expect(await outcome({ outcome: "declined" })).toContain("declined");
  expect(await outcome({ outcome: "timed out" })).toContain("timed out");
  const refused = await outcome({ outcome: "refused", message: `no card for ${TOKEN}` });
  expect(refused).toContain("refused");
  expect(refused).not.toContain(TOKEN);
  const reported = await outcome({
    outcome: "failed",
    message: `disk said ${TOKEN}`,
    produced: false,
  } as unknown as VaultFileResult);
  expect(reported).toContain("Filing failed: disk said [hidden]; nothing was stored.");
  expect(reported).not.toContain(TOKEN);
  const failed = await outcome(new Error(`boom ${TOKEN}`));
  expect(failed).toContain("failed");
  expect(failed).not.toContain(TOKEN);
  // Eight real script runs, each a process of its own: on a busy machine (a land gate during a CPU stall) 5 s is too short.
}, 30_000);

test("an older prifly without vault.file: say it must be updated, and keep the key", async () => {
  for (const options of [{ noFile: true }, { features: ["vault-ssh"] as const }]) {
    const h = harness(signedIn(), options);
    const start = await connect(h);
    const printed = await runScript(start, [cookie()]);
    expect(await connect(h, printed)).toContain("prifly must be updated");
    expect(await connect(h, printed)).toContain("prifly must be updated");
    expect(h.vault.filed).toEqual([]);
    expect(h.seen).toEqual([]);
  }
});

test("no tool answer holds the cookie", async () => {
  const h = harness(signedIn(), { token: TOKEN });
  const answers = [
    await h.call("blocket_messages", {}),
    await h.call("blocket_conversation", { id: "x".repeat(20) }).catch((e: Error) => e.message),
    await connect(h),
  ];
  for (const a of answers) expect(a).not.toContain(TOKEN);
});

test("a script line that says blocket-error gets its own answer", async () => {
  const h = harness(signedIn());
  await connect(h);
  expect(await connect(h, "blocket-error: could not read the saved login")).toContain(
    "could not read the saved login",
  );
});

test("re-connecting with the cookie already in use still checks it with Blocket, and an expired one is not filed", async () => {
  let out = false;
  const h = harness((url) => (out ? redirect("https://www.blocket.se/login") : signedIn()(url)), {
    token: TOKEN,
  });
  await h.call("blocket_messages", {});
  const before = h.seen.length;
  out = true;
  const printed = await runScript(await connect(h), [cookie()]);
  expect(await connect(h, printed)).toContain("has expired");
  expect(h.seen).toHaveLength(before + 1);
  expect(h.vault.filed).toEqual([]);
});

test("the key survives an older prifly: the same line connects once vault.file is there", async () => {
  const options: Options = { features: ["vault-ssh"] };
  const h = harness(signedIn(), options);
  const printed = await runScript(await connect(h), [cookie()]);
  expect(await connect(h, printed)).toContain("prifly must be updated");
  expect(h.vault.filed).toEqual([]);
  options.features = ["vault-file"];
  expect(await connect(h, printed)).toContain("is connected");
  expect(h.vault.filed).toHaveLength(1);
});

test("the script says the extension needs an update for a cookie too long to seal", async () => {
  const h = harness(signedIn());
  await connect(h);
  expect(await connect(h, "blocket-error: the login value is too long to seal")).toContain(
    "needs an update",
  );
});

test("a failed filing that produced something says it may have been stored", async () => {
  const said = await outcome({
    outcome: "failed",
    message: "x",
    produced: true,
  } as unknown as VaultFileResult);
  expect(said).toContain("may have been stored");
  expect(said).not.toContain("nothing was stored");
});
