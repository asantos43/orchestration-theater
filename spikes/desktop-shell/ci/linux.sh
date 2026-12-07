#!/usr/bin/env bash
# SPDX-License-Identifier: MPL-2.0
# Fase 13, P1 (CI, ubuntu-latest): mede o Electron e o Tauri com a web atual, sob xvfb.
# Roda da raiz do repositorio, depois de `pnpm install`, `pnpm build` e `pnpm --filter @otheater/web build`.
# So no runner descartavel: baixa pacotes apt, binarios do Electron e crates do Tauri.
set -u
repo="$PWD"
ci="$repo/spikes/desktop-shell/ci"
out="${RUNNER_TEMP:-/tmp}/desktop-shell"
mkdir -p "$out"
log() { echo "[$(date -u +%H:%M:%S)] $*"; }

log "apt update"
sudo apt-get update -qq >/dev/null 2>&1 || log "apt update falhou"

# Pacotes que existem nesta versao do Ubuntu (a 24.04 renomeou varios com o sufixo t64).
existing() { for p in "$@"; do apt-cache show --no-all-versions "$p" >/dev/null 2>&1 && echo "$p"; done; }

log "1. ferramentas de medicao (xvfb, xdotool, imagemagick, openbox)"
node "$ci/build.mjs" apt --name tooling --out "$out/apt-tooling.json" -- $(existing xvfb xdotool imagemagick openbox dbus-x11 x11-utils) || log "apt tooling falhou"

log "2. Chromium do Playwright (so a referencia da fidelidade)"
timeout 600 pnpm --filter @otheater/web exec playwright-core install --with-deps chromium >"$out/playwright-install.log" 2>&1 || log "playwright install falhou (fidelidade fica unavailable)"

log "3. Electron: pacotes do runtime (GTK, NSS, ALSA...)"
node "$ci/build.mjs" apt --name electron-runtime --out "$out/apt-electron.json" -- $(existing libnss3 libgtk-3-0 libgtk-3-0t64 libgbm1 libasound2 libasound2t64 libxss1 libatk-bridge2.0-0 libatk-bridge2.0-0t64 libcups2 libcups2t64 libxkbcommon0 libxdamage1 libxrandr2 libxcomposite1 libatspi2.0-0 libatspi2.0-0t64 libdrm2 libx11-xcb1 libxtst6) || log "apt electron falhou"

log "4. Electron: build"
timeout 900 node "$ci/build.mjs" shell --shell electron --repo "$repo" --out "$out/electron-build.json" --exe-out "$out/electron.exe.txt" || log "build do electron falhou"

log "5. Tauri: pacotes de build e de runtime (WebKitGTK)"
node "$ci/build.mjs" apt --name tauri --out "$out/apt-tauri.json" -- $(existing build-essential pkg-config libwebkit2gtk-4.1-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev file) || log "apt tauri falhou"

log "6. Tauri: build"
timeout 1500 node "$ci/build.mjs" shell --shell tauri --repo "$repo" --out "$out/tauri-build.json" --exe-out "$out/tauri.exe.txt" || log "build do tauri falhou"

for shell_name in electron tauri; do
  if [ -s "$out/$shell_name.exe.txt" ]; then
    exe="$(cat "$out/$shell_name.exe.txt")"
    log "7. medicao: $shell_name"
    if command -v dbus-run-session >/dev/null 2>&1; then
      timeout 900 xvfb-run -a -s "-screen 0 1280x1024x24" dbus-run-session -- bash "$ci/linux-run.sh" "$shell_name" "$exe" "$repo" "$out/$shell_name.json" || log "medicao do $shell_name falhou"
    else
      timeout 900 xvfb-run -a -s "-screen 0 1280x1024x24" bash "$ci/linux-run.sh" "$shell_name" "$exe" "$repo" "$out/$shell_name.json" || log "medicao do $shell_name falhou"
    fi
  else
    log "sem binario do $shell_name: medicao pulada"
  fi
done

node "$ci/summary.mjs" "$out" "${GITHUB_STEP_SUMMARY:-}"
log "fim"
