# SPDX-FileCopyrightText: 2026 ManyUI-rs contributors
# SPDX-License-Identifier: MIT

# The web adapter's toolchain, pinned (MUI-036): rustc, cargo and lld for the
# .wasm, rustfmt and clippy for the gates, git for package.sh and cargo's
# git fetches, bun and TypeScript (tsc) for the page code, node and Chromium for
# the tests, brotli for the sizes in the package's MANIFEST.md. No flake:
# nixpkgs is fetched at the one revision of pins.json (bun 1.4.5,
# typescript 7.0.2, node 26.15.1, rustc 1.100.1).
#
#   nix-shell nix/shell.nix --run 'sh scripts/package.sh'
#   nix-shell nix/shell.nix --run 'npm test'
#
# bun and tsc are build tools only: nothing of them is in dist/ or in the
# package, which stays MIT (MUI-054).
{
  system ? builtins.currentSystem,
}:

let
  pins = builtins.fromJSON (builtins.readFile ./pins.json);
  pkgs =
    import
      (builtins.fetchTarball {
        inherit (pins.nixpkgs) url sha256;
      })
      {
        inherit system;
        config = { };
        overlays = [ ];
      };
in
pkgs.mkShell {
  packages = [
    pkgs.rustc
    pkgs.cargo
    pkgs.rustfmt
    pkgs.clippy
    pkgs.git
    pkgs.lld
    pkgs.bun
    pkgs.typescript
    pkgs.nodejs
    pkgs.chromium
    pkgs.brotli
  ];
  # The .wasm is linked with lld's wasm-ld; the browser tests find
  # Chromium here rather than in Playwright's cache (tests/harness.mjs).
  CARGO_TARGET_WASM32_UNKNOWN_UNKNOWN_LINKER = "wasm-ld";
  CHROME = "${pkgs.chromium}/bin/chromium";
}
