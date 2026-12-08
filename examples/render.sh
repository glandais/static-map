#!/usr/bin/env bash
# Renders every examples/*.json next to it, with a running service: examples/render.sh [base URL]
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
url="${1:-http://localhost:8080}"
for request in *.json; do
  ext=png
  grep -q '"format":"webp"' "$request" && ext=webp
  curl -fsS "$url/v1/render" -H 'content-type: application/json' -d "@$request" -o "${request%.json}.$ext"
  echo "${request%.json}.$ext"
done
