#!/usr/bin/env bash
# SPDX-License-Identifier: MPL-2.0
# Fase 10b, P1: os ambientes da medição, para quem faz `source`. Código descartável.
#
#   ns_exec <control|nosession|nosession-hidden> comando args...
#
# Todos: `env -i` com HOME, PATH, USER e LANG, `setsid -w`, stdin de /dev/null. O controle leva
# também as variáveis da sessão; o "nosession-hidden" roda dentro de `bwrap` com /run/user vazio.
# Devolve 125 (e escreve no stderr) se o ambiente pedir `bwrap` e ele não existir.

ns_exec() {
  local envname="$1"
  shift
  local session=() wrap=() v
  case "$envname" in
    control)
      for v in DBUS_SESSION_BUS_ADDRESS XDG_RUNTIME_DIR DISPLAY WAYLAND_DISPLAY XAUTHORITY XDG_SESSION_TYPE; do
        if [ -n "${!v:-}" ]; then session+=("$v=${!v}"); fi
      done
      ;;
    nosession) ;;
    nosession-hidden)
      if ! command -v bwrap >/dev/null 2>&1; then
        echo "bwrap não instalado" >&2
        return 125
      fi
      wrap=(bwrap --dev-bind / / --tmpfs /run/user)
      ;;
    *)
      echo "ambiente desconhecido: $envname" >&2
      return 2
      ;;
  esac
  ${wrap[@]+"${wrap[@]}"} setsid -w env -i HOME="$HOME" PATH="$PATH" USER="${USER:-$(id -un)}" LANG="${LANG:-C.UTF-8}" \
    ${session[@]+"${session[@]}"} "$@" </dev/null
}

# Corta o que parece token, chave, e-mail ou caminho do usuário; limita linhas e largura.
ns_scrub() {
  local home_re
  home_re="$(printf '%s' "$HOME" | sed -E 's#[][\.*^$/|(){}+?]#\\&#g')"
  sed -E \
    -e "s|${home_re}|\$HOME|g" \
    -e 's#/home/[^/ ]+#/home/<user>#g' \
    -e 's#/Users/[^/ ]+#/Users/<user>#g' \
    -e 's#/run/user/[0-9]+#/run/user/<uid>#g' \
    -e 's#(sk|pk|rk|xai|ghp|gho|github_pat|glpat)[-_][A-Za-z0-9_-]{8,}#<token>#g' \
    -e 's#eyJ[A-Za-z0-9_-]{10,}(\.[A-Za-z0-9_-]+)*#<jwt>#g' \
    -e 's#([Bb]earer|[Tt]oken|[Kk]ey|[Ss]ecret|[Pp]assword)([" :=]+)[A-Za-z0-9_./+=-]{12,}#\1\2<redigido>#g' \
    -e 's#[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}#<email>#g' \
    -e 's#[A-Za-z0-9_-]{32,}#<longo>#g' \
    -e 's#\x1b\[[0-9;?]*[a-zA-Z]##g' \
    | cut -c1-300 | head -n "${1:-6}"
}
