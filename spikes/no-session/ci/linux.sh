#!/usr/bin/env bash
# SPDX-License-Identifier: MPL-2.0
# Fase 10b, P1 (CI, ubuntu-latest): o daemon do repositório, com o `fake-agent`, sem login.
# Roda da raiz do repositório, depois de `pnpm install` e `pnpm build`. Só no runner descartável.
#
# 1. controle: a sonda no contexto normal do runner;
# 2. `loginctl enable-linger`, as sessões que não são a nossa encerradas, o gerenciador de usuário
#    (`user@<uid>.service`) iniciado sem login;
# 3. a sonda como unit transitória do `systemd --user` (cgroup `user@<uid>.service`, sem DISPLAY e
#    sem sessão), com o daemon respondendo pelo endereço do `api.json`;
# 4. `systemd-creds` como root (candidato nativo do cofre sem senha), só com segredo de teste.
set -u
out="${RUNNER_TEMP:-/tmp}/no-session"
mkdir -p "$out"
me="$(id -un)"
uid="$(id -u)"
repo="$PWD"
probe="$repo/spikes/no-session/ci/service-probe.mjs"
extras="bash $repo/spikes/no-session/ci/linux-extras.sh"
node_bin="$(command -v node)"

log() { echo "[$(date -u +%H:%M:%S)] $*"; }

log "1. controle (contexto normal do runner)"
timeout 150 node "$probe" --repo "$repo" --out "$out/linux-control.json" --label linux-control --extras "$extras" || log "controle falhou"

log "2. linger, sessões, gerenciador de usuário"
loginctl list-sessions --no-legend >"$out/sessions-before.txt" 2>&1 || true
sudo loginctl enable-linger "$me" || log "enable-linger falhou"
loginctl show-user "$me" -p Linger -p State >"$out/user-state-1.txt" 2>&1 || true

# Os antepassados deste processo: a sessão deles (se houver) fica, porque o job roda dentro dela.
ancestors=" "
p=$$
while [ -n "$p" ] && [ "$p" -gt 1 ]; do
  ancestors="$ancestors$p "
  p="$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ')"
done
for s in $(loginctl list-sessions --no-legend 2>/dev/null | awk '{print $1}'); do
  leader="$(loginctl show-session "$s" -p Leader --value 2>/dev/null)"
  case "$ancestors" in
    *" $leader "*) log "sessão $s é a do job: fica" ;;
    *) log "encerra a sessão $s"; sudo loginctl terminate-session "$s" || true ;;
  esac
done
loginctl list-sessions --no-legend >"$out/sessions-after.txt" 2>&1 || true

sudo systemctl start "user@$uid.service" || log "user@$uid.service não subiu"
for _ in $(seq 1 20); do
  [ -S "/run/user/$uid/bus" ] && break
  sleep 1
done
loginctl show-user "$me" -p Linger -p State >"$out/user-state-2.txt" 2>&1 || true
systemctl status "user@$uid.service" --no-pager 2>&1 | head -n 12 >"$out/user-manager.txt" || true

log "3. a sonda como unit do systemd de usuário"
export XDG_RUNTIME_DIR="/run/user/$uid"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"
# O systemd-run só precisa dessas duas variáveis para achar o gerenciador; a unit NÃO as herda
# (o ambiente dela é o do gerenciador de usuário, sem DISPLAY e sem sessão).
timeout 170 systemd-run --user --unit=otheater-ns-probe --collect --wait \
  --setenv="PATH=$PATH" \
  "$node_bin" "$probe" --repo "$repo" --out "$out/linux-nosession.json" --label linux-nosession-user-manager --extras "$extras" \
  >"$out/systemd-run.txt" 2>&1
echo "systemd-run exit=$?" >>"$out/systemd-run.txt"
systemctl --user status otheater-ns-probe --no-pager >>"$out/systemd-run.txt" 2>&1 || true
journalctl --user -u otheater-ns-probe --no-pager 2>&1 | tail -n 20 >"$out/unit-journal.txt" || true
unset XDG_RUNTIME_DIR DBUS_SESSION_BUS_ADDRESS

log "4. systemd-creds como root, só com segredo de teste"
{
  echo "version: $(systemd-creds --version 2>&1 | head -n1)"
  if printf 'test-secret' | sudo systemd-creds encrypt --with-key=host --name=ot-ns - "$out/root.cred" 2>&1; then
    echo "root encrypt (chave do host): ok"
    sudo systemd-creds decrypt --name=ot-ns "$out/root.cred" - 2>&1 | sed 's/test-secret/<segredo-de-teste-recuperado>/' || true
  else
    echo "root encrypt: falhou"
  fi
  rm -f "$out/root.cred"
} >"$out/systemd-creds-root.txt" 2>&1

sudo loginctl disable-linger "$me" || true
log "fim"
node "$repo/spikes/no-session/ci/summary.mjs" "$out" >>"${GITHUB_STEP_SUMMARY:-/dev/null}" || true
exit 0
