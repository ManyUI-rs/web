#!/bin/sh
# SPDX-License-Identifier: MIT
#
# Build the browser package (MUI-036): the .wasm prebuilt and named by the
# revisions it was built from, the ES modules, the stylesheet, the pinned
# anywidget-instruments bundle in instruments/ (MUI-056) and a manifest of
# sizes and SHA-256 sums, in dist/manyui-web-<revision>/. A host copies that
# directory and needs no Rust toolchain, no Bun, no TypeScript and no npm.
#
# The build is reproducible for a given rustc, bun and tsc: build paths are
# remapped, so the module names no directory or account of the machine that
# built it, and the page code is built twice and compared. Run it from a
# clean checkout of a commit, in nix/shell.nix; it refuses uncommitted
# changes and a bun or tsc other than the pinned ones.
set -eu

# The pinned majors and minors (nix/pins.json gives bun 1.4.5 and
# TypeScript 7.0.2); a patch release may differ.
BUN_PIN=1.4
TSC_PIN=7.0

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

for tool in bun tsc rustc node npm; do
    if ! command -v "$tool" > /dev/null; then
        echo "package.sh: $tool is not on PATH; run it in nix-shell nix/shell.nix" >&2
        exit 1
    fi
done
bun_version=$(bun --version)
tsc_version=$(tsc --version | sed "s/^Version //")
case "$bun_version" in
    "$BUN_PIN".*) ;;
    *)
        echo "package.sh: bun $bun_version, not the pinned $BUN_PIN.x; run it in nix-shell nix/shell.nix" >&2
        exit 1
        ;;
esac
case "$tsc_version" in
    "$TSC_PIN".* | *" $TSC_PIN".*) ;;
    *)
        echo "package.sh: tsc $tsc_version, not the pinned $TSC_PIN.x; run it in nix-shell nix/shell.nix" >&2
        exit 1
        ;;
esac
nixpkgs=$(sed -n 's/.*"rev": *"\([0-9a-f]*\)".*/\1/p' nix/pins.json)

cargo_home=${CARGO_HOME:-$HOME/.cargo}
export RUSTFLAGS="--remap-path-prefix=$cargo_home=/cargo --remap-path-prefix=$root=/src"
export CARGO_NET_GIT_FETCH_WITH_CLI=true
cargo build --locked --release --target wasm32-unknown-unknown

built=target/wasm32-unknown-unknown/release/manyui_web.wasm
if strings "$built" | grep -q -e "$root" -e "$cargo_home" -e "$HOME"; then
    echo "package.sh: a build path is left in the module" >&2
    exit 1
fi

# The page code, built twice: the second build must give the same bytes
# (MUI-036).
sh scripts/build-ts.sh dist/js
sh scripts/build-ts.sh dist/js-again
if ! diff -r dist/js dist/js-again > /dev/null; then
    echo "package.sh: two builds of the page code differ" >&2
    exit 1
fi
command rm -rf dist/js-again

name="manyui-web-$short_web"
out="dist/$name"
command rm -rf "$out"
mkdir -p "$out"
wasm="manyui_web-$short_web-core-$short_core.wasm"
command cp -f "$built" "$out/$wasm"
for file in engine.js engine.d.ts component.js component.d.ts app.js app.d.ts instruments.js instruments.d.ts manyui-web.css; do
    command cp -f "dist/js/$file" "$out/$file"
done
command cp -f LICENSE "$out/LICENSE"

# The pinned anywidget-instruments-industrial bundle (MUI-056), under its
# own licence, for the component's `instruments` option. Its pins are read
# from the script that builds it.
sh scripts/build-instruments.sh "$out/instruments"
# A pin is its own line, NAME=value: the lines that pass it on to node
# (NAME="$NAME" node -e ...) are not one.
pin() {
    value=$(sed -n "s/^$1=\([0-9A-Za-z.]*\)\$/\1/p" scripts/build-instruments.sh)
    case "$value" in
        "" | *"
"*)
            echo "package.sh: scripts/build-instruments.sh has no single $1 pin" >&2
            exit 1
            ;;
    esac
    printf '%s\n' "$value"
}
industrial=$(pin INDUSTRIAL_REV)
awi_core=$(pin CORE_REV)
contract=$(pin CONTRACT_VERSION)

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
    echo "| bun | \`$bun_version\` |"
    echo "| tsc | \`$tsc_version\` |"
    echo "| nixpkgs (nix/pins.json) | \`$nixpkgs\` |"
    echo "| anywidget-instruments-industrial (instruments/) | \`$industrial\` |"
    echo "| anywidget-instruments, its core | \`$awi_core\` |"
    echo "| trait contract version | \`$contract\` |"
    echo "| node, npm (instruments/) | \`$(node --version)\`, \`$(npm --version)\` |"
    echo
    echo "Module size: $raw bytes; $gz with gzip -9; $br with brotli -q 11 (budget 256 KiB compressed)."
    echo
    echo "Load it with \`init(new URL(\"./$wasm\", import.meta.url))\` from engine.js, served from your own origin."
    echo
    echo "\`instruments/\` holds the anywidget-instruments-industrial bundle for \`mount\`'s \`instruments\` option: \`index.js\`, \`index.css\` and \`contract.json\`, under the BSD 3-Clause License (\`instruments/LICENSE\`, \`instruments/LICENSE.anywidget-instruments\`, \`instruments/NOTICE\`), not part of ManyUI-rs. Serve it from your own origin and pass \`{module, css, contract, isolation: \"page\"}\`."
    echo
    echo "| File | Bytes | SHA-256 |"
    echo "|---|---|---|"
    (cd "$out" && find . -type f ! -name MANIFEST.md | sed 's|^\./||' | LC_ALL=C sort | while read -r file; do
        echo "| \`$file\` | $(size "$file") | \`$(sha256sum "$file" | cut -d' ' -f1)\` |"
    done)
} > "$out/MANIFEST.md"

echo "$out"
