#!/bin/sh
set -eu
cd "$(dirname "$0")"
[ -d node_modules/marked ] || npm ci --omit=dev --no-audit --no-fund
exec node server/main.js
