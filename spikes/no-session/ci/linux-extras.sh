#!/usr/bin/env bash
# SPDX-License-Identifier: MPL-2.0
# Fase 10b, P1 (CI, Linux): os cofres e os candidatos nativos no contexto em que roda (a unit do
# systemd de usuário sem login, ou o contexto normal do runner). Só segredos de teste, só no runner
# descartável. Escreve UM JSON no stdout (o service-probe.mjs o lê); o resto vai para /dev/null.
set -u
command -v jq >/dev/null || { echo '{"outcome":"no_jq"}'; exit 0; }

t() { timeout 15 "$@" 2>&1 | head -n 3 | tr '\n' ' ' | cut -c1-240; }
rc_of() { timeout 15 "$@" >/dev/null 2>&1; echo $?; }

creds_version="$(t systemd-creds --version)"
user_bus_rc="$(rc_of busctl --user status)"
secrets_name="$(timeout 15 busctl --user list --no-pager 2>/dev/null | grep -c 'org.freedesktop.secrets')"

# systemd-creds no escopo do usuário (v256 ou mais) e com a chave do host (precisa de root; no
# usuário sem privilégio deve falhar, e é isso que se mede).
enc_user_rc=1
dec_user_rc=1
if printf 'test-secret' | timeout 15 systemd-creds --user encrypt --with-key=host --name=ot-ns - "${TMPDIR:-/tmp}/ot-ns-cred" >/dev/null 2>&1; then
  enc_user_rc=0
  if timeout 15 systemd-creds --user decrypt --name=ot-ns "${TMPDIR:-/tmp}/ot-ns-cred" - 2>/dev/null | grep -q 'test-secret'; then dec_user_rc=0; fi
fi
rm -f "${TMPDIR:-/tmp}/ot-ns-cred"
tpm2="$(t systemd-creds has-tpm2)"

# O chaveiro do kernel (o `linuxStore: auto` do vault-keyring): grava e lê uma chave de teste.
kr_add="$(timeout 15 keyctl add user ot-ns-test test-value @u 2>/dev/null || echo FAIL)"
kr_read=FAIL
case "$kr_add" in
  FAIL) ;;
  *) if timeout 15 keyctl print "$kr_add" 2>/dev/null | grep -q 'test-value'; then kr_read=ok; fi
     timeout 15 keyctl unlink "$kr_add" @u >/dev/null 2>&1 ;;
esac

jq -nc \
  --arg cv "$creds_version" --arg tpm "$tpm2" \
  --argjson ubus "$user_bus_rc" --argjson sec "${secrets_name:-0}" \
  --argjson eu "$enc_user_rc" --argjson du "$dec_user_rc" \
  --arg kr "$kr_read" --arg whoami "$(id -un)" \
  '{outcome:"linux_extras", user:$whoami,
    userBusStatusExit:$ubus, secretServiceNameOnBus:$sec,
    systemdCreds:{version:$cv, hasTpm2:$tpm, userScopeEncryptExit:$eu, userScopeDecryptExit:$du},
    kernelKeyring:{userKeyringWriteRead:$kr}}'
