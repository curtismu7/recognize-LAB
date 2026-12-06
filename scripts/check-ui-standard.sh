#!/usr/bin/env bash
# Compare the shared stylesheet with its local pin and, when available, the canonical copy.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
copy="$root/web/standalone-ui.css"
pin="$root/scripts/standalone-ui.sha256"
canonical="${STANDALONE_UI_CANONICAL:-$HOME/Development/AI-DEMO-Standalone/shared/standalone-ui.css}"
hash_file() { shasum -a 256 "$1" | cut -d' ' -f1; }
[[ -f "$copy" ]] || { echo "MISSING web/standalone-ui.css"; exit 1; }
[[ -f "$pin" ]] || { echo "MISSING scripts/standalone-ui.sha256"; exit 1; }
read -r expected pinned_name < "$pin"
[[ "$pinned_name" == "standalone-ui.css" ]] || { echo "DRIFT unexpected filename in stylesheet pin"; exit 1; }
[[ "$(hash_file "$copy")" == "$expected" ]] || { echo "DRIFT stylesheet differs from its pin"; exit 1; }
echo "OK stylesheet matches its pin"
if [[ -f "$canonical" ]]; then
  cmp -s "$copy" "$canonical" || { echo "DRIFT stylesheet differs from the canonical copy"; exit 1; }
  echo "OK stylesheet matches the canonical copy"
elif [[ "${STANDALONE_UI_NO_FETCH:-}" == "1" ]]; then
  echo "SKIP canonical stylesheet unavailable; pin checked"
else
  url="${STANDALONE_UI_CANONICAL_URL:-https://raw.githubusercontent.com/curtismu7/AI-DEMO-Standalone/main/shared/standalone-ui.css}"
  tmp="$(mktemp)"
  trap 'rm -f "$tmp"' EXIT
  if curl -fsSL --max-time 15 -o "$tmp" "$url" && grep -q ':root' "$tmp"; then
    cmp -s "$copy" "$tmp" || { echo "DRIFT stylesheet differs from the canonical download"; exit 1; }
    echo "OK stylesheet matches the canonical download"
  else
    echo "SKIP canonical download unavailable; pin checked"
  fi
fi
