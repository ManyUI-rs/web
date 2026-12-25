// SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
// SPDX-License-Identifier: MIT

// Type checking of the page code is part of the tests (MUI-036): a type
// error in ts/ fails them. tsc comes from the environment (nix/shell.nix).
// Without tsc on PATH this test fails, since the check is a must; set
// MANYUI_SKIP_TYPECHECK=1 to skip it knowingly, for instance on a machine
// that only runs the browser tests against a package built elsewhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

function tsc(args) {
  return spawnSync("tsc", args, { cwd: root, encoding: "utf8" });
}

function skipped(t) {
  if (process.env.MANYUI_SKIP_TYPECHECK === "1") {
    t.skip("MANYUI_SKIP_TYPECHECK=1");
    return true;
  }
  return false;
}

function found(result) {
  assert.ok(
    result.error?.code !== "ENOENT",
    "tsc is not on PATH: run the tests in nix-shell nix/shell.nix, or set MANYUI_SKIP_TYPECHECK=1 to skip type checking",
  );
  assert.ifError(result.error);
}

test("the page code type-checks under strict settings", (t) => {
  if (skipped(t)) return;
  const result = tsc(["-p", "tsconfig.json", "--noEmit"]);
  found(result);
  assert.equal(result.status, 0, `tsc failed:\n${result.stdout}${result.stderr}`);
});

test("a type error fails the check, with the same settings", async (t) => {
  if (skipped(t)) return;
  // In dist/, which the repository ignores, and removed afterwards.
  const dir = join(root, "dist", "typecheck-probe");
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(
      join(dir, "tsconfig.json"),
      JSON.stringify({ extends: "../../tsconfig.json", compilerOptions: { rootDir: "." }, include: ["probe.ts"] }),
    );
    await writeFile(join(dir, "probe.ts"), 'export const count: number = "three";\n');
    const result = tsc(["-p", join(dir, "tsconfig.json"), "--noEmit"]);
    found(result);
    assert.notEqual(result.status, 0, "tsc accepted a type error");
    assert.match(`${result.stdout}${result.stderr}`, /TS2322/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
