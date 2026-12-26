// SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
// SPDX-License-Identifier: MIT

// The generated declarations are the public API (MUI-036): each
// dist/js/*.d.ts must equal its golden copy in tests/golden-dts/, so that
// any change to the API, or to how tsc writes it, is seen in review. Run
// after `sh scripts/build-ts.sh`. After a deliberate change, rewrite the
// golden copies with MANYUI_UPDATE_GOLDEN=1 and review their diff.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";

const names = ["engine", "component", "app", "instruments"];
const built = (name) => new URL(`../dist/js/${name}.d.ts`, import.meta.url);
const golden = (name) => new URL(`./golden-dts/${name}.d.ts`, import.meta.url);

for (const name of names) {
  test(`${name}.d.ts is the golden copy`, async () => {
    const actual = await readFile(built(name), "utf8").catch(() => null);
    assert.ok(actual !== null, `dist/js/${name}.d.ts is missing: run sh scripts/build-ts.sh first`);
    if (process.env.MANYUI_UPDATE_GOLDEN === "1") {
      await writeFile(golden(name), actual);
      return;
    }
    const expected = await readFile(golden(name), "utf8");
    assert.equal(actual, expected, `dist/js/${name}.d.ts differs from tests/golden-dts/${name}.d.ts`);
  });
}
