#!/usr/bin/env bash
# SPDX-License-Identifier: MPL-2.0
# Fase 10b, P1 (CI, macos-latest): o daemon do repositório, com o `fake-agent`, sem login.
# Roda da raiz do repositório, depois de `pnpm install` e `pnpm build`. Só no runner descartável.
#
# 1. controle: a sonda no contexto normal do runner;
# 2. um LaunchDaemon de TESTE (`/Library/LaunchDaemons`, com `UserName` = o usuário do runner),
#    carregado com `sudo launchctl bootstrap system`, que roda a sonda (daemon + fake-agent +
#    Keychain) fora da sessão gráfica do usuário;
# 3. o LaunchDaemon é descarregado e apagado.
set -u
# macOS não traz `timeout`: usa o do coreutils (gtimeout) ou, no fim, um alarm do perl.
if ! command -v timeout >/dev/null 2>&1; then
  if command -v gtimeout >/dev/null 2>&1; then
    timeout() { gtimeout "$@"; }
  else
    timeout() { local s="$1"; shift; perl -e 'alarm shift; exec @ARGV' "$s" "$@"; }
  fi
fi
out="${RUNNER_TEMP:-/tmp}/no-session"
mkdir -p "$out"
me="$(id -un)"
repo="$PWD"
probe="$repo/spikes/no-session/ci/service-probe.mjs"
extras="bash $repo/spikes/no-session/ci/macos-extras.sh"
node_bin="$(command -v node)"
node_dir="$(dirname "$node_bin")"
label="com.otheater.nosession.probe"
plist="/Library/LaunchDaemons/$label.plist"

log() { echo "[$(date -u +%H:%M:%S)] $*"; }

log "1. controle (contexto normal do runner)"
timeout 150 node "$probe" --repo "$repo" --out "$out/macos-control.json" --label macos-control --extras "$extras" || log "controle falhou"

log "2. LaunchDaemon de teste com UserName=$me"
cat >"$out/run-probe.sh" <<EOF
#!/bin/bash
"$node_bin" "$probe" --repo "$repo" --out "$out/macos-daemon.json" --label macos-launchdaemon --extras "$extras" >"$out/daemon-console.txt" 2>&1
echo done >"$out/daemon-done.txt"
EOF
chmod +x "$out/run-probe.sh"
rm -f "$out/daemon-done.txt"

cat >"$out/$label.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$label</string>
  <key>UserName</key><string>$me</string>
  <key>ProgramArguments</key>
  <array><string>/bin/bash</string><string>$out/run-probe.sh</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>$node_dir:/usr/bin:/bin:/usr/sbin:/sbin</string>
    <key>HOME</key><string>$HOME</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><false/>
  <key>StandardOutPath</key><string>$out/launchd-stdout.txt</string>
  <key>StandardErrorPath</key><string>$out/launchd-stderr.txt</string>
</dict>
</plist>
EOF
sudo cp "$out/$label.plist" "$plist"
sudo chown root:wheel "$plist"
sudo chmod 644 "$plist"
plutil -lint "$plist" >"$out/plist-lint.txt" 2>&1 || true

sudo launchctl bootstrap system "$plist" >"$out/launchctl-bootstrap.txt" 2>&1
echo "exit=$?" >>"$out/launchctl-bootstrap.txt"
log "bootstrap: $(tr '\n' ' ' <"$out/launchctl-bootstrap.txt")"

for _ in $(seq 1 90); do
  [ -f "$out/daemon-done.txt" ] && break
  sleep 2
done
[ -f "$out/daemon-done.txt" ] && log "o LaunchDaemon terminou" || log "o LaunchDaemon não terminou em 180 s"
sudo launchctl print "system/$label" 2>&1 | head -n 25 >"$out/launchctl-print.txt" || true

log "3. descarrega e apaga"
sudo launchctl bootout "system/$label" >>"$out/launchctl-bootstrap.txt" 2>&1 || true
sudo rm -f "$plist"
log "fim"
node "$repo/spikes/no-session/ci/summary.mjs" "$out" >>"${GITHUB_STEP_SUMMARY:-/dev/null}" || true
exit 0
