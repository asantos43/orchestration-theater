#!/usr/bin/env bash
# SPDX-License-Identifier: MPL-2.0
# Fase 13, P1 (CI, macos-latest): mede o Electron e o Tauri com a web atual.
# Roda da raiz do repositorio, depois de `pnpm install`, `pnpm build` e `pnpm --filter @otheater/web build`.
# Teclas por osascript e captura por screencapture dependem de permissoes que o runner pode negar:
# o que falhar vira "unavailable" no JSON.
set -u
repo="$PWD"
ci="$repo/spikes/desktop-shell/ci"
out="${RUNNER_TEMP:-/tmp}/desktop-shell"
mkdir -p "$out"
log() { echo "[$(date -u +%H:%M:%S)] $*"; }

# O macOS nao traz `timeout`: gtimeout, se houver, ou um alarme do perl.
if ! command -v timeout >/dev/null 2>&1; then
  if command -v gtimeout >/dev/null 2>&1; then
    timeout() { gtimeout "$@"; }
  else
    timeout() { local secs="$1"; shift; perl -e 'alarm shift; exec @ARGV' "$secs" "$@"; }
  fi
fi

log "Chromium do Playwright (so a referencia da fidelidade)"
timeout 600 pnpm --filter @otheater/web exec playwright-core install chromium >"$out/playwright-install.log" 2>&1 || log "playwright install falhou (fidelidade fica unavailable)"

log "Electron: build"
timeout 900 node "$ci/build.mjs" shell --shell electron --repo "$repo" --out "$out/electron-build.json" --exe-out "$out/electron.exe.txt" || log "build do electron falhou"
log "Tauri: build"
timeout 1800 node "$ci/build.mjs" shell --shell tauri --repo "$repo" --out "$out/tauri-build.json" --exe-out "$out/tauri.exe.txt" || log "build do tauri falhou"

for shell_name in electron tauri; do
  if [ -s "$out/$shell_name.exe.txt" ]; then
    exe="$(cat "$out/$shell_name.exe.txt")"
    log "medicao: $shell_name"
    timeout 900 node "$ci/measure.mjs" --shell "$shell_name" --bin "$exe" --repo "$repo" --out "$out/$shell_name.json" || log "medicao do $shell_name falhou"
  else
    log "sem binario do $shell_name: medicao pulada"
  fi
done

node "$ci/summary.mjs" "$out" "${GITHUB_STEP_SUMMARY:-}"
log "fim"
