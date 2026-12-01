#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
pnpm install --frozen-lockfile && pnpm run format && pnpm run typecheck && pnpm test run
