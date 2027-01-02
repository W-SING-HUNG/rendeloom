#!/bin/sh
set -eu
cd -- "$(dirname -- "$0")"
if ! command -v node >/dev/null 2>&1; then
  printf '%s\n' 'Install Node.js 24 from https://nodejs.org/en/download and reopen this launcher.' >&2
  exit 1
fi
exec node tools/workspace.mjs start "$@"
