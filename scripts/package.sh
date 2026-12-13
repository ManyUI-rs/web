#!/bin/sh
# SPDX-License-Identifier: MIT
#
# Build the browser package (MUI-036): the .wasm prebuilt and named by the
# revisions it was built from, the ES modules, the stylesheet and a manifest
# of SHA-256 sums, in dist/manyui-web-<revision>/. A host copies that
# directory and needs no Rust toolchain.
#
# The build is reproducible for a given rustc: build paths are remapped, so
# the module names no directory or account of the machine that built it.
# Run it from a clean checkout of a commit; it refuses uncommitted changes.
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
    echo "package.sh: uncommitted changes; commit first" >&2
    exit 1
fi

web=$(git rev-parse HEAD)
core=$(sed -n 's/^manyui-core = .*rev = "\([0-9a-f]*\)".*/\1/p' Cargo.toml)
if [ -z "$core" ]; then
    echo "package.sh: manyui-core is not pinned by revision" >&2
    exit 1
fi
short_web=$(printf %.12s "$web")
short_core=$(printf %.12s "$core")

cargo_home=${CARGO_HOME:-$HOME/.cargo}
export RUSTFLAGS="--remap-path-prefix=$cargo_home=/cargo --remap-path-prefix=$root=/src"
export CARGO_NET_GIT_FETCH_WITH_CLI=true
cargo build --locked --release --target wasm32-unknown-unknown

built=target/wasm32-unknown-unknown/release/manyui_web.wasm
if strings "$built" | grep -q -e "$root" -e "$cargo_home" -e "$HOME"; then
    echo "package.sh: a build path is left in the module" >&2
    exit 1
fi

name="manyui-web-$short_web"
out="dist/$name"
command rm -rf "$out"
mkdir -p "$out"
wasm="manyui_web-$short_web-core-$short_core.wasm"
command cp -f "$built" "$out/$wasm"
for file in engine.js engine.d.ts component.js component.d.ts app.js app.d.ts manyui-web.css; do
    command cp -f "js/$file" "$out/$file"
done
command cp -f LICENSE "$out/LICENSE"

size() { wc -c < "$1" | tr -d ' '; }
raw=$(size "$out/$wasm")
gz=$(gzip -9n < "$out/$wasm" | wc -c | tr -d ' ')
if command -v brotli > /dev/null; then
    br=$(brotli -c -q 11 "$out/$wasm" | wc -c | tr -d ' ')
else
    br=unknown
fi

{
    echo "# $name"
    echo
    echo "ManyUI-rs web adapter, built by scripts/package.sh (MUI-036). MIT; see LICENSE."
    echo
    echo "| Source | Revision |"
    echo "|---|---|"
    echo "| ManyUI-rs/web | \`$web\` |"
    echo "| manyui-core, manyui-json | \`$core\` |"
    echo "| rustc | \`$(rustc --version)\` |"
    echo
    echo "Module size: $raw bytes; $gz with gzip -9; $br with brotli -q 11 (budget 256 KiB compressed)."
    echo
    echo "Load it with \`init(new URL(\"./$wasm\", import.meta.url))\` from engine.js, served from your own origin."
    echo
    echo "| File | SHA-256 |"
    echo "|---|---|"
    (cd "$out" && for file in $(ls | sort); do
        [ "$file" = MANIFEST.md ] && continue
        echo "| \`$file\` | \`$(sha256sum "$file" | cut -d' ' -f1)\` |"
    done)
} > "$out/MANIFEST.md"

echo "$out"
