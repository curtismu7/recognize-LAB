#!/usr/bin/env bash
# Verify the vendored new-app gate before running it; CI must not silently skip conformance.
set -euo pipefail
cd "$(dirname "$0")/.."
gate="test/kit/demo-kit-conformance.mjs"
pin="test/kit/demo-kit-conformance.sha256"
expected="f466b3993512bc40f2d9e252a6c9317344c4e66131c3da7d269144b6d4d983e8"
for file in "$gate" "$pin"; do
  if [[ ! -f "$file" ]]; then
    echo "conformance: missing $file; the main integration step must vendor the sibling gate and its pin" >&2
    exit 1
  fi
done
read -r pinned pinned_name < "$pin"
[[ "$pinned_name" == "demo-kit-conformance.mjs" ]] || { echo "conformance: unexpected filename in $pin" >&2; exit 1; }
[[ "$pinned" == "$expected" ]] || { echo "conformance: $pin does not match the selected sibling artifact" >&2; exit 1; }
actual="$(shasum -a 256 "$gate" | cut -d' ' -f1)"
[[ "$actual" == "$expected" ]] || { echo "conformance: $gate differs from its pinned sibling artifact" >&2; exit 1; }
node "$gate" . --new --tier=Demo
