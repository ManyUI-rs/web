#!/bin/sh
# SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
# SPDX-License-Identifier: MIT
#
# Build the pinned anywidget-instruments-industrial bundle that the
# component's `instruments` option loads (MUI-056): its ES module, its
# stylesheet and its contract.json, with the library's BSD-3-Clause licence
# and a notice, into dist/instruments/, or into the directory given:
#
#   sh scripts/build-instruments.sh [outdir]
#
# Run it in nix/shell.nix, which pins node and npm (and git). It needs the
# network: it fetches the library at its pinned commit from GitHub, and its
# locked dependencies, the core library at its pinned commit among them,
# from GitHub and the npm registry. It runs the library's own reproducible
# build (npm ci, npm run build, npm run check:reproducible) in a temporary
# directory, never in this repository, and runs no install script.
#
# The bundle is not part of ManyUI-rs and keeps its own licence. A host
# serves it beside manyui-web, from the same package: scripts/package.sh
# builds it into the package's instruments/ and lists its files, with
# their sizes and SHA-256, in MANIFEST.md.
set -eu

# The pins (MUI-056, stage 2): the industrial library, the core commit its
# package.json and package-lock.json pin, and the contract version that
# manyui-core pins (INSTRUMENT_CONTRACT_VERSION; src/tests.rs checks this
# line against it).
INDUSTRIAL_REPO=https://github.com/AnywidgetInstruments/anywidget-instruments-industrial.git
INDUSTRIAL_REV=aea871f9e9fb7b33a368b49752ca15300edb28fc
CORE_REV=516d3967f186a5bbc03f54454e44656a8288a5be
CONTRACT_VERSION=0.1.0.dev0

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"
out=${1:-dist/instruments}
case "$out" in
    /*) ;;
    *) out="$root/$out" ;;
esac

for tool in git node npm sha256sum; do
    if ! command -v "$tool" > /dev/null; then
        echo "build-instruments.sh: $tool is not on PATH (nix-shell nix/shell.nix provides it)" >&2
        exit 1
    fi
done
node_version=$(node --version)
npm_version=$(npm --version)
echo "node $node_version"
echo "npm $npm_version"

work=$(mktemp -d "${TMPDIR:-/tmp}/manyui-instruments.XXXXXX")
trap 'command rm -rf "$work"' EXIT
trap 'exit 1' INT TERM
src="$work/industrial"

# Git, for the fetch below and for npm's fetch of the core: over HTTPS,
# never asking for credentials. The lock names the core by an SSH URL
# (git+ssh://git@github.com/…); the repository is public, so it is fetched
# over HTTPS instead, and a machine needs no GitHub key.
export GIT_TERMINAL_PROMPT=0
export GIT_CONFIG_COUNT=2
export GIT_CONFIG_KEY_0=url.https://github.com/.insteadOf
export GIT_CONFIG_VALUE_0=ssh://git@github.com/
export GIT_CONFIG_KEY_1=url.https://github.com/.insteadOf
export GIT_CONFIG_VALUE_1=git@github.com:

# The library at its pinned commit, by full hash: no branch or tag is
# trusted.
git init -q "$src"
git -C "$src" fetch -q --depth 1 "$INDUSTRIAL_REPO" "$INDUSTRIAL_REV"
git -C "$src" -c advice.detachedHead=false checkout -q FETCH_HEAD
if [ "$(git -C "$src" rev-parse HEAD)" != "$INDUSTRIAL_REV" ]; then
    echo "build-instruments.sh: fetched $(git -C "$src" rev-parse HEAD), not $INDUSTRIAL_REV" >&2
    exit 1
fi

cd "$src"

# The core commit, as the library pins it in package.json and as its lock
# resolves it.
CORE_REV="$CORE_REV" node -e '
const { readFileSync } = require("node:fs");
const core = process.env.CORE_REV;
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
const pinned = (pkg.devDependencies || {})["anywidget-instruments"] || "";
const entry = (lock.packages || {})["node_modules/anywidget-instruments"] || {};
const resolved = entry.resolved || "";
if (!pinned.endsWith("#" + core) || !resolved.endsWith("#" + core)) {
  console.error("build-instruments.sh: the core is pinned at " + pinned + " and locked at " + resolved + ", not " + core);
  process.exit(1);
}
'

# The locked dependencies only (npm ci refuses a lock that disagrees with
# package.json), with a cache of this build's own, and no install script:
# esbuild's JavaScript API finds its binary in its platform package
# (@esbuild/linux-x64 and the like), which the lock lists.
npm ci --ignore-scripts --no-audit --no-fund --cache "$work/npm-cache"
esbuild_version=$(node -p 'require("./node_modules/esbuild/package.json").version')
echo "esbuild $esbuild_version"

# The library's build: the contract generated from its JSON Schemas, then
# the bundle and the stylesheet by esbuild; then its own check that a
# rebuild gives the same bytes.
npm run build
npm run check:reproducible

static=src/anywidget_instruments_industrial/static
for file in index.js index.css contract.json; do
    if [ ! -s "$static/$file" ]; then
        echo "build-instruments.sh: the build gave no $static/$file" >&2
        exit 1
    fi
done

# The contract the component will check: format 1, the version manyui-core
# pins, and every stage-1 kind among its concrete widgets.
CONTRACT_VERSION="$CONTRACT_VERSION" node -e '
const { readFileSync } = require("node:fs");
const contract = JSON.parse(readFileSync(process.argv[1], "utf8"));
const kinds = new Set(Object.values(contract.widgets || {}).filter((w) => w.abstract === false).map((w) => w.kind));
const stage1 = ["gauge", "meter", "dial", "tank", "thermometer", "bargraph", "fillslide", "led", "stacklight",
  "sevensegment", "analogindicator", "kpitile"];
const missing = stage1.filter((kind) => !kinds.has(kind));
if (contract.format !== 1 || contract.version !== process.env.CONTRACT_VERSION || missing.length) {
  console.error("build-instruments.sh: contract.json has format " + contract.format + ", version " + contract.version +
    (missing.length ? ", and lacks " + missing.join(", ") : ""));
  process.exit(1);
}
' "$static/contract.json"

# Loadable under the component's policy (script-src 'self'
# 'wasm-unsafe-eval'; style-src 'self'): no eval in the module, as
# build-ts.sh checks the page code, and no stylesheet the browser would
# fetch on its own.
if grep -n -E '(^|[^A-Za-z0-9_$.])eval[[:space:]]*\(|new[[:space:]]+Function[[:space:]]*\(' "$static/index.js"; then
    echo "build-instruments.sh: eval or new Function in the module" >&2
    exit 1
fi
if grep -n -E '@import|url\(' "$static/index.css"; then
    echo "build-instruments.sh: the stylesheet imports or fetches a file" >&2
    exit 1
fi
# No path of this machine in the files served.
for file in index.js index.css contract.json; do
    for path in "$work" "${HOME:-}"; do
        [ -n "$path" ] && [ "$path" != / ] || continue
        if grep -q -F -e "$path" "$static/$file"; then
            echo "build-instruments.sh: a build path is left in $file" >&2
            exit 1
        fi
    done
done

core_license=node_modules/anywidget-instruments/LICENSE
for file in LICENSE "$core_license"; do
    if ! grep -q 'BSD 3-Clause License' "$file"; then
        echo "build-instruments.sh: $file is not the BSD 3-Clause License" >&2
        exit 1
    fi
done
# The copyright line, as the library writes it (REUSE sidecars below).
copyright=$(grep -m 1 '^Copyright' LICENSE | sed 's/^Copyright (c) //; s/^Copyright //')
if [ -z "$copyright" ]; then
    echo "build-instruments.sh: no copyright line in the library's LICENSE" >&2
    exit 1
fi

command rm -rf "$out"
mkdir -p "$out"
for file in index.js index.css contract.json; do
    command cp -f "$static/$file" "$out/$file"
    # REUSE: the library's own licence, beside each file.
    printf 'SPDX-FileCopyrightText: %s\nSPDX-License-Identifier: BSD-3-Clause\n' "$copyright" > "$out/$file.license"
done
command cp -f LICENSE "$out/LICENSE"
command cp -f "$core_license" "$out/LICENSE.anywidget-instruments"

{
    echo "anywidget-instruments-industrial, built for manyui-web (MUI-056)"
    echo
    echo "index.js, index.css and contract.json are the front end and the trait"
    echo "contract of anywidget-instruments-industrial, which bundles the core"
    echo "library anywidget-instruments. They are not part of ManyUI-rs, and are"
    echo "not under its MIT licence: both libraries are under the BSD 3-Clause"
    echo "License, in LICENSE (anywidget-instruments-industrial) and"
    echo "LICENSE.anywidget-instruments (anywidget-instruments)."
    echo
    echo "Sources:"
    echo "  anywidget-instruments-industrial $INDUSTRIAL_REV"
    echo "    $INDUSTRIAL_REPO"
    echo "  anywidget-instruments $CORE_REV"
    echo "    https://github.com/AnywidgetInstruments/anywidget-instruments.git"
    echo "  trait contract version $CONTRACT_VERSION"
    echo
    echo "Built by ManyUI-rs/web scripts/build-instruments.sh with the library's own"
    echo "build (npm ci, npm run build, npm run check:reproducible): node"
    echo "$node_version, npm $npm_version, esbuild $esbuild_version (the library's lock)."
    echo "index.js names a source map, index.js.map, which is not shipped."
    echo
    echo "Safety: the widgets are a visualization for monitoring, teaching and"
    echo "prototyping. They are not a protection layer. See"
    echo "https://anywidgetinstruments.github.io/anywidget-instruments-industrial/safety/"
} > "$out/NOTICE"

echo
(cd "$out" && for file in index.js index.css contract.json; do
    printf '%s  %s bytes  %s\n' "$(sha256sum "$file" | cut -d' ' -f1)" "$(wc -c < "$file" | tr -d ' ')" "$file"
done)
echo "$out"
