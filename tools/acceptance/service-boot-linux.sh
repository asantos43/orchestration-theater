#!/usr/bin/env bash
# SPDX-License-Identifier: MPL-2.0
#
# The `linux-boot` job of `.github/workflows/dist-service.yml` (Phase 10b, P2a): the service of the
# daemon at boot, with nobody logged in, on a disposable ubuntu runner. Runs from the root of the
# repository, after `pnpm install` and `pnpm build`.
#
#   tools/acceptance/service-boot-linux.sh user_linger   # `systemd --user` + `loginctl enable-linger`
#   tools/acceptance/service-boot-linux.sh system        # a unit in /etc/systemd/system with User=
#
# It uses a TEST id (otheater-test-boot-...), never the id of the product, and a "daemon" that only
# writes `api.json` into a temporary data folder and waits. The proof of each mode is that `api.json`
# appears again after the boot is simulated (the user manager restarted, the sessions of the user
# ended) with no session of ours in it. At the end it uninstalls and checks that what the install
# turned on (linger, the unit) is off again. Only on the runner: it uses `sudo` and the real systemd.
set -u
mode="${1:-user_linger}"
case "$mode" in user_linger | system) ;; *) echo "mode: user_linger or system" >&2; exit 2 ;; esac

me="$(id -un)"
uid="$(id -u)"
repo="$PWD"
driver="node $repo/tools/acceptance/service-boot-linux.mjs"
id="otheater-test-boot-${mode//_/-}-$RANDOM"
data="$(mktemp -d "${RUNNER_TEMP:-/tmp}/otheater-boot-XXXXXX")"
failed=0

log() { echo "[$(date -u +%H:%M:%S)] $*"; }
fail() { log "FAIL: $*"; failed=1; }
summary() { echo "$*" >>"${GITHUB_STEP_SUMMARY:-/dev/null}"; }

# Waits up to $2 seconds for the file $1.
wait_for() {
  for _ in $(seq 1 "$2"); do
    [ -f "$1" ] && return 0
    sleep 1
  done
  return 1
}

export XDG_RUNTIME_DIR="/run/user/$uid"
export DBUS_SESSION_BUS_ADDRESS="unix:path=$XDG_RUNTIME_DIR/bus"

cleanup() {
  log "cleanup"
  $driver uninstall "$id" "$data" "$mode" || true
  sudo loginctl disable-linger "$me" || true
  sudo rm -f "/etc/systemd/system/$id.service" || true
  rm -rf "$data"
}
trap cleanup EXIT

# Ends the sessions of the user, except the one of this job (its ancestors), as spikes/no-session/ci/linux.sh.
end_other_sessions() {
  local ancestors=" " p=$$ leader s
  while [ -n "$p" ] && [ "$p" -gt 1 ]; do
    ancestors="$ancestors$p "
    p="$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ')"
  done
  for s in $(loginctl list-sessions --no-legend 2>/dev/null | awk '{print $1}'); do
    leader="$(loginctl show-session "$s" -p Leader --value 2>/dev/null)"
    case "$ancestors" in
      *" $leader "*) log "session $s is the one of the job: it stays" ;;
      *) log "ending session $s"; sudo loginctl terminate-session "$s" || true ;;
    esac
  done
}

lingering() { loginctl show-user "$me" -p Linger --value 2>/dev/null; }

log "mode $mode, id $id"
summary "### linux-boot ($mode)"

if [ "$mode" = "user_linger" ]; then
  # Start from linger off, so that it is the install that turns it on; the user manager must be up
  # to take the unit (the same preparation as the `service` job).
  sudo loginctl disable-linger "$me" || true
  sudo systemctl start "user@$uid.service" || log "user@$uid.service did not start"
  for _ in $(seq 1 20); do [ -S "$XDG_RUNTIME_DIR/bus" ] && break; sleep 1; done

  log "1. install (autostart: boot, scope user_linger)"
  $driver install "$id" "$data" user_linger || fail "install"
  [ "$(lingering)" = "yes" ] && log "linger is on" || fail "the install did not turn linger on"
  $driver status "$id" "$data" user_linger || true

  log "2. boot: the other sessions end and the user manager restarts"
  end_other_sessions
  rm -f "$data/api.json"
  sudo systemctl restart "user@$uid.service" || fail "user@$uid.service did not restart"
  if wait_for "$data/api.json" 60; then
    log "api.json appeared: the unit came up with no login"
    summary "- api.json appeared after the user manager restarted (linger on): ok"
  else
    fail "api.json did not appear after the boot"
    systemctl --user status "$id.service" --no-pager 2>&1 | head -n 15 || true
    journalctl --user -u "$id.service" --no-pager 2>&1 | tail -n 15 || true
  fi

  log "3. uninstall: it undoes what the install did"
  $driver uninstall "$id" "$data" user_linger || fail "uninstall"
  [ "$(lingering)" = "no" ] && log "linger is off again" || fail "the uninstall did not turn linger off"
  [ -f "$HOME/.config/systemd/user/$id.service" ] && fail "the unit file is still there"
else
  log "1. install (autostart: boot, scope system)"
  $driver install "$id" "$data" system || fail "install"
  [ -f "/etc/systemd/system/$id.service" ] || fail "the unit is not in /etc/systemd/system"
  grep -q "^User=$me\$" "/etc/systemd/system/$id.service" || fail "the unit has no User=$me"
  systemctl is-enabled "$id.service" || fail "the unit is not enabled"
  wait_for "$data/api.json" 60 || fail "api.json did not appear after enable --now"
  $driver status "$id" "$data" system || true

  log "2. boot: the other sessions end and the unit restarts"
  end_other_sessions
  rm -f "$data/api.json"
  sudo systemctl restart "$id.service" || fail "the unit did not restart"
  if wait_for "$data/api.json" 60; then
    log "api.json appeared: the unit of the system came up"
    summary "- api.json appeared after the unit restarted (scope system): ok"
  else
    fail "api.json did not appear after the restart"
    systemctl status "$id.service" --no-pager 2>&1 | head -n 15 || true
  fi

  log "3. uninstall"
  $driver uninstall "$id" "$data" system || fail "uninstall"
  [ -f "/etc/systemd/system/$id.service" ] && fail "the unit file is still there"
fi

if [ "$failed" -eq 0 ]; then
  summary "- result: ok"
  log "ok"
else
  summary "- result: FAILED"
  log "failed"
fi
exit "$failed"
