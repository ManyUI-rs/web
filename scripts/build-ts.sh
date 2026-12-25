#!/bin/sh
# SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
# SPDX-License-Identifier: MIT
#
# Build the page code (MUI-036): the TypeScript sources in ts/ to ES modules
# with Bun, their declarations with tsc, and the stylesheet copied, into
# dist/js/, or into the directory given:
#
#   sh scripts/build-ts.sh [outdir]
#
# bun and tsc come from the environment (nix/shell.nix pins them), never
# from package.json: nothing is installed into the repository. The output
# is the same bytes for the same bun and tsc: no timestamp, no source map,
# no absolute path.
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

out=${1:-dist/js}
entries="engine component app"

for tool in bun tsc; do
    if ! command -v "$tool" > /dev/null; then
        echo "build-ts.sh: $tool is not on PATH (nix-shell nix/shell.nix provides it)" >&2
        exit 1
    fi
done
echo "bun $(bun --version)"
echo "tsc $(tsc --version)"

command rm -rf "$out"
mkdir -p "$out"

# The modules, one per source, transpiled and not bundled: --no-bundle
# strips the types and keeps every import as written ("./engine.js"), so
# the three files load unbundled in the browser and component.js and
# app.js share engine.js. --root ts keeps the names flat (dist/js/app.js);
# --target browser and --format esm are the defaults, written for the
# reader; no source map, so that nothing names the build directory; no
# minifying, so that a host can read what it serves.
set --
for entry in $entries; do
    set -- "$@" "ts/$entry.ts"
done
bun build "$@" --no-bundle --root ts --outdir "$out" \
    --target browser --format esm --sourcemap=none

# The declarations, generated from the same sources (tsconfig.build.json
# sets declaration and emitDeclarationOnly; tsconfig.json is strict).
tsc -p tsconfig.build.json --outDir "$out"

# tsc drops every comment before the first declaration, so each .d.ts gets
# its licence header here (REUSE); the modules keep theirs, a /*! */
# comment, which bun keeps.
for entry in $entries; do
    file="$out/$entry.d.ts"
    {
        printf '%s\n' "// SPDX-FileCopyrightText: 2026 ManyUI-rs contributors" \
            "// SPDX-License-Identifier: MIT" ""
        cat "$file"
    } > "$file.tmp"
    command mv -f "$file.tmp" "$file"
done

# The stylesheet is a hand-written source.
command cp -f ts/manyui-web.css "$out/manyui-web.css"

# Exactly the expected files: a Bun that wrote them elsewhere, or named
# them otherwise, fails here rather than in a host's page.
expected=$(for entry in $entries; do printf '%s\n' "$entry.js" "$entry.d.ts"; done; echo manyui-web.css)
actual=$(cd "$out" && find . -type f | sed 's|^\./||')
if [ "$(printf '%s\n' "$expected" | LC_ALL=C sort)" != "$(printf '%s\n' "$actual" | LC_ALL=C sort)" ]; then
    echo "build-ts.sh: $out holds:" >&2
    printf '%s\n' "$actual" >&2
    exit 1
fi

# No build path in the output, as package.sh checks the .wasm.
for path in "$root" "${HOME:-}"; do
    [ -n "$path" ] && [ "$path" != / ] || continue
    if grep -r -l -F -e "$path" "$out" > /dev/null; then
        echo "build-ts.sh: a build path is left in $out" >&2
        exit 1
    fi
done

# Loadable under script-src 'self' 'wasm-unsafe-eval' (MUI-036): no eval.
if grep -n -E '(^|[^A-Za-z0-9_$.])eval[[:space:]]*\(|new[[:space:]]+Function[[:space:]]*\(' "$out"/*.js; then
    echo "build-ts.sh: eval or new Function in the modules" >&2
    exit 1
fi

echo "$out"
