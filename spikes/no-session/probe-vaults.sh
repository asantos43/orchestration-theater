#!/usr/bin/env bash
# SPDX-License-Identifier: MPL-2.0
# Fase 10b, P1, parte 2: os cofres no ambiente sem sessão (Linux). Código descartável.
# Não grava nada no chaveiro real: o Secret Service só é sondado (estado do barramento, busca de um
# atributo que não existe, leitura de uma entrada que não existe) e o `encrypted-file` roda numa pasta
# temporária, com um segredo de teste. Nunca roda `secret-tool store`, nem `keyctl add`.
#
# Uso: OT_NS_REPO=<checkout construído> probe-vaults.sh
# Saída: out/vaults.jsonl (uma linha por sonda e ambiente).
set -u
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
out="${OT_NS_OUT:-$here/out}"
mkdir -p "$out"
# shellcheck source=lib-env.sh
. "$here/lib-env.sh"
command -v jq >/dev/null || { echo "jq é necessário" >&2; exit 2; }

repo="${OT_NS_REPO:-}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

emit() { # $1 sonda, $2 ambiente, $3 código de saída, $4 texto
  jq -nc --arg p "$1" --arg e "$2" --argjson rc "$3" --arg t "$4" '{probe:$p, env:$e, exit:$rc, text:$t}' >>"$out/vaults.jsonl"
  echo "$2 / $1: exit=$3"
}

# $1 ambiente, $2 sonda, resto: comando (roda no ambiente, com timeout).
probe() {
  local envname="$1" name="$2" rc text
  shift 2
  timeout 30 bash -c '. "$1"; shift; ns_exec "$@"' _ "$here/lib-env.sh" "$envname" timeout 12 "$@" >"$work/probe.out" 2>&1
  rc=$?
  text="$(ns_scrub 6 <"$work/probe.out")"
  emit "$name" "$envname" "$rc" "$text"
}

for e in control nosession nosession-hidden; do
  if [ "$e" = nosession-hidden ] && ! command -v bwrap >/dev/null 2>&1; then
    emit all "$e" 125 "[N] bwrap não instalado"
    continue
  fi
  # 1. O barramento de usuário responde?
  probe "$e" busctl-user-status busctl --user status
  # 2. O Secret Service está registrado nele? (só conta; não abre nenhuma coleção)
  probe "$e" busctl-secrets-name bash -c 'busctl --user list --no-pager 2>&1 | grep -c "org.freedesktop.secrets" || true'
  # 3. As duas sondas que podem tocar o Secret Service só rodam sem sessão (sem DISPLAY nada pode
  #    abrir pedido de senha na tela do dono).
  if [ "$e" != control ]; then
    probe "$e" secret-tool-search secret-tool search --all service otheater-no-session-probe-nonexistent
    if [ -n "$repo" ]; then
      probe "$e" keyring-native env OT_NS_REPO="$repo" node "$here/vault-probe.mjs" keyring-native
    fi
  fi
  # 4. Os chaveiros do kernel existem? (só `describe`; nada é listado nem gravado)
  probe "$e" kernel-keyring-user keyctl describe @u
  probe "$e" kernel-keyring-session keyctl describe @s
  # 5. O cofre de arquivo cifrado, em pasta temporária, com segredo de teste.
  if [ -n "$repo" ]; then
    probe "$e" encrypted-file env OT_NS_REPO="$repo" node "$here/vault-probe.mjs" encrypted-file
  fi
done

# 6. O daemon do repositório com `--non-interactive` e o cofre `encrypted-file`: sobe sem sessão e
#    com o cofre trancado (o aviso `vault_locked`)? Perfil de teste numa pasta temporária.
if [ -n "$repo" ] && [ -f "$repo/packages/daemon/dist/cli.js" ]; then
  for e in control nosession nosession-hidden; do
    if [ "$e" = nosession-hidden ] && ! command -v bwrap >/dev/null 2>&1; then continue; fi
    data="$work/$e"
    mkdir -p "$data/home"
    printf '%s\n' 'ui:' '  locale: en' 'adapters:' '  vault: encrypted-file' 'vault:' '  scrypt: { N: 16384, r: 8, p: 1 }' \
      'backup:' '  when: manual' '  content: store_only' 'clients:' '  adapters:' '    install: off' >"$data/config.yaml"
    # Um checkout construído antes da opção `--non-interactive` não a conhece; sem terminal (stdin de
    # /dev/null) o daemon também não pede a senha, e a nota diz qual caminho valeu.
    flags=(daemon --data-dir "$data")
    note="com --non-interactive"
    if grep -q -- 'non-interactive' "$repo/packages/daemon/dist/cli.js"; then
      flags+=(--non-interactive)
    else
      note="[N] dist antigo, sem --non-interactive; stdin de /dev/null"
      # O dist antigo também não conhece `clients.adapters`.
      head -n 8 "$data/config.yaml" >"$data/config.yaml.tmp" && mv "$data/config.yaml.tmp" "$data/config.yaml"
    fi
    timeout 40 bash -c '. "$1"; shift; ns_exec "$@"' _ "$here/lib-env.sh" "$e" \
      env HOME="$data/home" PATH=/usr/bin:/bin timeout 10 node "$repo/packages/daemon/dist/cli.js" "${flags[@]}" >"$work/daemon.out" 2>&1
    rc=$?
    text="$note"$'\n'"$(ns_scrub 3 <"$work/daemon.out")"
    emit daemon-encrypted-file "$e" "$rc" "$text"
  done
else
  emit daemon-encrypted-file all 0 "[N] sem checkout construído (OT_NS_REPO)"
fi
