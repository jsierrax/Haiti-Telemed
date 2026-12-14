#!/usr/bin/env bash
# Put the proof server's public parameters and Zswap/Dust keys in
# devnet/.zk-params (git-ignored), which compose.yml mounts at the image's
# MIDNIGHT_PP. The proof server can download them itself, but on some Docker
# networks it cannot reach srs.midnight.network (it then exits after three
# attempts), so fetch them on the host. Files already in ~/.cache/midnight/zk-params
# (the Compact/WASM prover's cache) are copied instead of downloaded.
# The proof server verifies every file against built-in hashes, so a copy is as
# good as a download.
set -euo pipefail
cd "$(dirname "$0")"
DST=.zk-params
SRC="${MIDNIGHT_PP_HOST:-$HOME/.cache/midnight/zk-params}"
BASE=https://srs.midnight.network
files=()
for k in $(seq 1 17); do files+=("bls_midnight_2p$k"); done   # small circuits need the small ones
for f in spend output sign; do for e in prover verifier bzkir; do files+=("zswap/10/$f.$e"); done; done
for e in prover verifier bzkir; do files+=("dust/10/spend.$e"); done
for f in "${files[@]}"; do
  [ -s "$DST/$f" ] && continue
  mkdir -p "$DST/$(dirname "$f")"
  if [ -s "$SRC/$f" ]; then cp "$SRC/$f" "$DST/$f"; echo "copied     $f"
  else curl -fsS --retry 3 -o "$DST/$f.part" "$BASE/$f" && mv "$DST/$f.part" "$DST/$f"; echo "downloaded $f"; fi
done
