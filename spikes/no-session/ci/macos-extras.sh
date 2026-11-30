#!/usr/bin/env bash
# SPDX-License-Identifier: MPL-2.0
# Fase 10b, P1 (CI, macOS): o Keychain do usuário no contexto em que roda (o LaunchDaemon com
# `UserName`, ou o contexto normal do runner). Só segredos de teste, só no runner descartável.
# Escreve UM JSON no stdout (o service-probe.mjs o lê).
set -u
# macOS não traz `timeout`: usa o do coreutils (gtimeout) ou, no fim, um alarm do perl.
if ! command -v timeout >/dev/null 2>&1; then
  if command -v gtimeout >/dev/null 2>&1; then
    timeout() { gtimeout "$@"; }
  else
    timeout() { local s="$1"; shift; perl -e 'alarm shift; exec @ARGV' "$s" "$@"; }
  fi
fi
command -v jq >/dev/null || { echo '{"outcome":"no_jq"}'; exit 0; }

# Primeira linha do que o comando disse (sem segredos: só mensagens de erro do `security`).
first() { timeout 20 "$@" 2>&1 | head -n 1 | cut -c1-200; }
rc_of() { timeout 20 "$@" >/dev/null 2>&1; echo $?; }

manager="$(first launchctl managername)"
default_kc="$(first security default-keychain)"
list_kc="$(timeout 20 security list-keychains 2>&1 | tr '\n' ' ' | cut -c1-300)"
login_kc="$HOME/Library/Keychains/login.keychain-db"
login_kc_exists=false
[ -e "$login_kc" ] && login_kc_exists=true
info_text="$(first security show-keychain-info "$login_kc")"
info_rc="$(rc_of security show-keychain-info "$login_kc")"

# Ler uma entrada que não existe: saída 44 = "não encontrada" (o Keychain abriu); outro código = não abriu.
find_rc="$(rc_of security find-generic-password -s ot-ns-nonexistent)"
find_text="$(first security find-generic-password -s ot-ns-nonexistent)"

# Gravar, ler e apagar uma entrada de teste no keychain padrão do usuário.
add_rc="$(rc_of security add-generic-password -a ot-ns -s ot-ns-test -w test-secret -U)"
add_text="$(first security add-generic-password -a ot-ns -s ot-ns-test2 -w test-secret -U)"
read_back=FAIL
if [ "$add_rc" = 0 ]; then
  if [ "$(timeout 20 security find-generic-password -a ot-ns -s ot-ns-test -w 2>/dev/null)" = test-secret ]; then read_back=ok; fi
fi
timeout 20 security delete-generic-password -a ot-ns -s ot-ns-test >/dev/null 2>&1
timeout 20 security delete-generic-password -a ot-ns -s ot-ns-test2 >/dev/null 2>&1

jq -nc \
  --arg user "$(id -un)" --arg manager "$manager" --arg dkc "$default_kc" --arg lkc "$list_kc" \
  --argjson lkce "$login_kc_exists" --arg itext "$info_text" --argjson irc "$info_rc" \
  --argjson frc "$find_rc" --arg ftext "$find_text" \
  --argjson arc "$add_rc" --arg atext "$add_text" --arg rb "$read_back" \
  '{outcome:"macos_extras", user:$user, launchctlManagerName:$manager,
    keychain:{defaultKeychain:$dkc, listKeychains:$lkc, loginKeychainFileExists:$lkce,
      showInfoExit:$irc, showInfoText:$itext,
      findNonexistentExit:$frc, findNonexistentText:$ftext,
      addEntryExit:$arc, addEntryText:$atext, writeThenRead:$rb}}'
