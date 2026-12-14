# Development shell for NixOS: the tools the demo needs, without changing the system configuration.
#
#   nix-shell            then run the npm commands from the README
#
# Docker still comes from the system configuration: see "Run the demo on NixOS" in README.md. The
# Compact CLI is installed with its own installer, whose binaries are static and run on NixOS as
# they are.
{ pkgs ? import <nixpkgs> { } }:

let
  # The browsers for the production page's browser tests (npm run test:browser) must match the
  # Playwright that ui/package.json pins (@playwright/test 1.59.1): Playwright looks for its own
  # browser builds by number, and the channel's may be another version. So they come from a
  # nixpkgs revision whose playwright-driver is 1.59.1, while everything else follows the channel.
  # When ui/package.json moves to another Playwright, move this revision with it.
  playwrightPkgs = import (fetchTarball {
    url = "https://github.com/NixOS/nixpkgs/archive/7cc8a6b08a51d3fd23b9c4fd2493e7e888e88507.tar.gz";
    sha256 = "0i62ss2y3bv5jc9dwydvrnc3dl5x0hpg2q4i5plj6h7d5x9wlard";
  }) { };
in
pkgs.mkShell {
  packages = [
    pkgs.nodejs_22 # Node.js 22, as Midnight.js requires
    pkgs.git
    pkgs.curl # for the Compact installer
    pkgs.cacert # CA certificates, so npm can reach its registry even in `nix-shell --pure`
  ];

  # Playwright's own browser downloads don't run on NixOS; these are built for it (see above).
  PLAYWRIGHT_BROWSERS_PATH = playwrightPkgs.playwright-driver.browsers;
  PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "true";

  shellHook = ''
    # The Compact installer puts `compact` in ~/.local/bin.
    export PATH="$HOME/.local/bin:$PATH"

    # Biome (the linter) picks its glibc binary, which needs /lib64/ld-linux-x86-64.so.2: NixOS
    # only has it with programs.nix-ld. Its static musl binary runs everywhere, so use that one
    # when npm has installed it (after `npm install`).
    biome_static="$PWD/node_modules/@biomejs/cli-linux-x64-musl/biome"
    if [ -x "$biome_static" ]; then
      export BIOME_BINARY="$biome_static"
    else
      echo "After 'npm install', leave this shell and enter it again, so the linter can run on NixOS."
    fi
  '';
}
