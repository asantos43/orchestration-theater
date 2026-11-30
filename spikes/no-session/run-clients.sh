#!/usr/bin/env bash
# SPDX-License-Identifier: MPL-2.0
# Fase 10b, P1, parte 1: os clientes (Claude Code, Codex, OpenCode) numa chamada curta, não
# interativa, em dois ambientes: com os dados da sessão de usuário (controle) e sem eles. Código
# descartável. Nunca lê credenciais: só chama o cliente, que lê o próprio login. Não faz login,
# não liga linger e não instala nada.
#
# Uso: run-clients.sh [claude|codex|opencode ...]   (sem argumentos: os três)
# Variáveis: OT_NS_MODEL_CLAUDE, OT_NS_MODEL_CODEX, OT_NS_MODEL_OPENCODE, OT_NS_TIMEOUT (120),
#            OT_NS_OUT (pasta de saída; padrão: ./out ao lado do script).
#
# Três ambientes, todos com o mesmo env mínimo (HOME, PATH, USER, LANG), stdin de /dev/null e
# dentro de setsid. O controle acrescenta as variáveis da sessão (DBUS_SESSION_BUS_ADDRESS,
# XDG_RUNTIME_DIR, DISPLAY, WAYLAND_DISPLAY, XAUTHORITY, XDG_SESSION_TYPE). O "nosession" não leva
# nenhuma. O "nosession-hidden" é o "nosession" dentro de `bwrap --dev-bind / / --tmpfs /run/user`:
# o /run/user/<uid> (o barramento da sessão, o socket do Secret Service) fica invisível, como numa
# máquina em que ninguém fez login e o gerenciador de usuário não subiu; sem `bwrap`, vira [N].
# As variáveis CLAUDE*, ANTHROPIC*, OPENAI* e afins do processo pai não passam em nenhum dos três:
# o cliente tem de usar o próprio login.
set -u

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
out="${OT_NS_OUT:-$here/out}"
limit="${OT_NS_TIMEOUT:-120}"
mkdir -p "$out"
command -v jq >/dev/null || { echo "jq é necessário" >&2; exit 2; }

prompt='Responda só: ok'
model_claude="${OT_NS_MODEL_CLAUDE:-haiku}"
model_codex="${OT_NS_MODEL_CODEX:-gpt-6-luna}"
model_opencode="${OT_NS_MODEL_OPENCODE:-openai/gpt-6-luna}"

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# Corta o que parece token, chave, e-mail ou caminho do usuário; limita linhas e largura.
scrub() {
  local home_re
  home_re="$(printf '%s' "$HOME" | sed -E 's#[][\.*^$/|(){}+?]#\\&#g')"
  sed -E \
    -e "s|${home_re}|\$HOME|g" \
    -e 's#/home/[^/ ]+#/home/<user>#g' \
    -e 's#/Users/[^/ ]+#/Users/<user>#g' \
    -e 's#(sk|pk|rk|xai|ghp|gho|github_pat|glpat)[-_][A-Za-z0-9_-]{8,}#<token>#g' \
    -e 's#eyJ[A-Za-z0-9_-]{10,}(\.[A-Za-z0-9_-]+)*#<jwt>#g' \
    -e 's#([Bb]earer|[Tt]oken|[Kk]ey|[Ss]ecret|[Pp]assword)([" :=]+)[A-Za-z0-9_./+=-]{12,}#\1\2<redigido>#g' \
    -e 's#[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}#<email>#g' \
    -e 's#[A-Za-z0-9_-]{32,}#<longo>#g' \
    -e 's#\x1b\[[0-9;?]*[a-zA-Z]##g' \
    | cut -c1-300 | head -n 8
}

# O comando do cliente vai para o array global `cmd`.
build_cmd() {
  case "$1" in
    claude) cmd=(claude -p "$prompt" --model "$model_claude" --effort low --tools "" --no-session-persistence) ;;
    codex) cmd=(codex exec --skip-git-repo-check --ephemeral -s read-only -m "$model_codex" -c model_reasoning_effort=low "$prompt") ;;
    opencode) cmd=(opencode run -m "$model_opencode" "$prompt") ;;
  esac
}

model_of() {
  case "$1" in
    claude) echo "$model_claude" ;;
    codex) echo "$model_codex" ;;
    opencode) echo "$model_opencode" ;;
  esac
}

run_one() { # $1 cliente, $2 ambiente (control | nosession)
  local client="$1" envname="$2" rc started ended version v
  cmd=()
  session=()
  wrap=()
  if ! command -v "$client" >/dev/null 2>&1; then
    jq -nc --arg c "$client" --arg e "$envname" \
      '{client:$c, env:$e, status:"not_installed", note:"[N] não instalado"}' >>"$out/clients.jsonl"
    echo "$client/$envname: não instalado [N]"
    return
  fi
  if [ "$envname" = nosession-hidden ]; then
    if ! command -v bwrap >/dev/null 2>&1; then
      jq -nc --arg c "$client" --arg e "$envname" \
        '{client:$c, env:$e, status:"no_bwrap", note:"[N] bwrap não instalado"}' >>"$out/clients.jsonl"
      echo "$client/$envname: sem bwrap [N]"
      return
    fi
    wrap=(bwrap --dev-bind / / --tmpfs /run/user)
  fi
  build_cmd "$client"
  if [ "$envname" = control ]; then
    for v in DBUS_SESSION_BUS_ADDRESS XDG_RUNTIME_DIR DISPLAY WAYLAND_DISPLAY XAUTHORITY XDG_SESSION_TYPE; do
      if [ -n "${!v:-}" ]; then session+=("$v=${!v}"); fi
    done
  fi
  version="$(timeout 20 "$client" --version 2>&1 </dev/null | head -n1 | cut -c1-80)"
  started=$(date +%s)
  # env -i: só o mínimo; setsid -w: nova sessão, sem terminal; stdin de /dev/null.
  (
    cd "$work" || exit 97
    timeout "$limit" ${wrap[@]+"${wrap[@]}"} setsid -w env -i HOME="$HOME" PATH="$PATH" USER="${USER:-$(id -un)}" LANG="${LANG:-C.UTF-8}" \
      ${session[@]+"${session[@]}"} "${cmd[@]}" </dev/null >"$work/stdout" 2>"$work/stderr"
  )
  rc=$?
  ended=$(date +%s)
  local responded=false
  if [ "$rc" -eq 0 ] && grep -iqw 'ok' "$work/stdout"; then responded=true; fi
  local outtxt errtxt
  outtxt="$(scrub <"$work/stdout")"
  errtxt="$(scrub <"$work/stderr")"
  jq -nc --arg c "$client" --arg e "$envname" --arg m "$(model_of "$client")" --arg v "$version" \
    --argjson rc "$rc" --argjson ok "$responded" --argjson secs "$((ended - started))" \
    --arg so "$outtxt" --arg se "$errtxt" \
    '{client:$c, env:$e, model:$m, version:$v, exit:$rc, responded:$ok, seconds:$secs, stdout_head:$so, stderr_head:$se}' \
    >>"$out/clients.jsonl"
  echo "$client/$envname: exit=$rc responded=$responded ($version)"
  rm -f "$work/stdout" "$work/stderr"
}

clients=("$@")
if [ "${#clients[@]}" -eq 0 ]; then clients=(claude codex opencode); fi

# Uma rodada por cliente e ambiente, uma de cada vez (memória curta da máquina).
for c in "${clients[@]}"; do
  for e in control nosession nosession-hidden; do
    run_one "$c" "$e"
  done
done
