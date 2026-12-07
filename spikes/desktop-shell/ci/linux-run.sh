#!/usr/bin/env bash
# SPDX-License-Identifier: MPL-2.0
# Fase 13, P1: roda DENTRO do xvfb-run (e do dbus-run-session): sobe um gerenciador de janelas e o driver.
# Uso: linux-run.sh <shell> <exe> <repo> <json> [medidas extras do measure.mjs...]
set -u
here="$(cd "$(dirname "$0")" && pwd)"
shell_name="$1"; exe="$2"; repo="$3"; json="$4"; shift 4
if command -v openbox >/dev/null 2>&1; then
  openbox >/dev/null 2>&1 &
  wm=$!
  sleep 1
fi
extra=()
# The runner has no SUID chrome-sandbox: Electron aborts without --no-sandbox (a CI limit, noted in the JSON).
[ "$shell_name" = electron ] && extra=(--arg --no-sandbox)
node "$here/measure.mjs" --shell "$shell_name" --bin "$exe" --repo "$repo" --out "$json" "${extra[@]}" "$@"
code=$?
[ -n "${wm:-}" ] && kill "$wm" 2>/dev/null
exit "$code"
