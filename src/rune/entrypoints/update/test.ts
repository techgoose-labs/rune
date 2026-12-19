import { assert, assertEquals, assertMatch } from "#std/assert";
import { installerUrls, planUpdate } from "./mod.ts";

const COMPILED = {
  os: "darwin",
  execPath: "/Users/dev/.deno/bin/rune",
  env: {},
};

Deno.test("planUpdate — defaults: no tag, install over the running binary's dir", () => {
  const plan = planUpdate([], COMPILED);
  assertEquals(plan.error, undefined);
  assertEquals(plan.tag, undefined);
  assertEquals(plan.bindir, "/Users/dev/.deno/bin");
});

Deno.test("planUpdate — positional tag becomes RUNE_VERSION", () => {
  assertEquals(planUpdate(["v0.1.0"], COMPILED).tag, "v0.1.0");
});

Deno.test("planUpdate — explicit RUNE_INSTALL wins over the binary's dir", () => {
  const plan = planUpdate([], {
    ...COMPILED,
    env: { RUNE_INSTALL: "/opt/bin" },
  });
  assertEquals(plan.bindir, undefined);
});

Deno.test("planUpdate — dev (`deno run`) leaves the installer's default dir", () => {
  const plan = planUpdate([], { ...COMPILED, execPath: "/usr/local/bin/deno" });
  assertEquals(plan.bindir, undefined);
});

Deno.test("planUpdate — rejects unknown flags", () => {
  assertEquals(typeof planUpdate(["--dev"], COMPILED).error, "string");
});

Deno.test("planUpdate — rejects extra arguments", () => {
  assertEquals(typeof planUpdate(["v1", "v2"], COMPILED).error, "string");
});

Deno.test("planUpdate — rejects Windows", () => {
  assertEquals(
    typeof planUpdate([], { ...COMPILED, os: "windows" }).error,
    "string",
  );
});

Deno.test("installerUrls — the target release's asset first, raw main as fallback", () => {
  assertEquals(installerUrls("v0.1.0"), [
    "https://github.com/techgoose-labs/rune/releases/download/v0.1.0/install.sh",
    "https://raw.githubusercontent.com/techgoose-labs/rune/main/scripts/install.sh",
  ]);
});

Deno.test("installerUrls — no tag means the rolling `latest` release", () => {
  assertEquals(
    installerUrls()[0],
    "https://github.com/techgoose-labs/rune/releases/download/latest/install.sh",
  );
});

// REQ-043 — a released rune runs, and updates itself from the repo that
// publishes its releases. The three files below are shell, YAML and JSON, so
// nothing type-checks them against each other; these tests do.
const ROOT = new URL("../../../../", import.meta.url);
const read = (path: string) => Deno.readTextFile(new URL(path, ROOT));

/** Every `deno compile` of the rune entrypoint in a file, with shell line
 *  continuations joined. */
function compiles(text: string): string[] {
  return text.replace(/\\\r?\n/g, " ").split(/\r?\n|&&/).filter((line) =>
    /\bdeno compile\b/.test(line) && line.includes("src/bootstrap/mod.ts")
  );
}

Deno.test("REQ-043 — the installer reads the repo the updater reads: techgoose-labs/rune", async () => {
  const installer = await read("scripts/install.sh");
  assertEquals(installer.match(/^REPO="([^"]+)"/m)?.[1], "techgoose-labs/rune");
  assert(
    installerUrls()[0].startsWith("https://github.com/techgoose-labs/rune/"),
  );
  for (const file of ["scripts/install.sh", "scripts/uninstall.sh"]) {
    assertEquals((await read(file)).includes("mrg-keystone/rune"), false, file);
  }
});

Deno.test("REQ-043 — every compile of the rune binary embeds the grammar it reads at startup", async () => {
  for (
    const file of [
      "deno.json",
      ".github/workflows/release-rune.yml",
      "scripts/install.sh",
    ]
  ) {
    const found = compiles(await read(file));
    assert(found.length > 0, `${file}: no compile of src/bootstrap/mod.ts`);
    for (const command of found) {
      assertMatch(
        command,
        /--include\s+\S*lang\/grammar\/rune\.wasm/,
        `${file}: ${command.trim().slice(0, 90)}`,
      );
    }
  }
});

Deno.test("REQ-043 — the release workflow runs the binary it built before it packages it", async () => {
  const workflow = await read(".github/workflows/release-rune.yml");
  const smoke = workflow.indexOf("dist/rune --version");
  const pack = workflow.indexOf("tar -C dist");
  assert(smoke > 0, "no step runs dist/rune --version");
  assert(pack > 0 && smoke < pack, "the run comes before the package step");
});
