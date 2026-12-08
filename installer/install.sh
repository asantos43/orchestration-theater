#!/bin/sh
# SPDX-License-Identifier: MPL-2.0
#
# OTheater installer for macOS and Linux (Phase 10, step P5; docs/21, N248).
#
#   install:    sh install.sh [--vault <keep|keyring|encrypted-file|auto>] [--service <logon|boot|off>] [--no-service] [--no-prefetch] [--desktop <yes|no>] [--yes]
#   uninstall:  sh install.sh --uninstall [--purge-data] [--yes]
#
# It downloads the release (manifest.json, its signatures and the executable of this platform),
# checks the Ed25519 signature of the manifest BEFORE it reads it or runs anything it downloaded, then
# the SHA-256 of the executable, installs both for the current user and registers the logon service
# (`ot service install`). No sudo, nothing outside the HOME folder, no download beyond those files.
# The desktop app (Phase 13, P7; [proposta]) is one more file of the manifest, the archive
# otheater-desktop-<version>-<platform>.tar.gz, checked like the executable and taken out into
# <app>/bin/desktop (where the updater of P8 looks for it); --desktop no leaves it out. On Linux it
# also writes the applications-menu entry that binds otheater:// to it; on macOS it links the .app in
# ~/Applications. The uninstall removes all of it.
# The web interface (Phase 13, P7b; N463; [proposta]) is the same: the archive
# otheater-web-<version>-<platform>.tar.gz, checked like the executable, taken out into <app>/bin/web
# (beside the executable, where the daemon looks for it and the updater swaps it). A release with no
# web for the platform only warns; the uninstall removes it with its copies of the updater.
# The one exception is the service in the no-login mode (`--service boot`, Phase 10b P5): it is
# registered by `ot service install`, which asks the system administrator through its own elevation
# door (`service.elevate`); the installer itself never runs sudo.
# It fails closed: whatever does not check is deleted and the exit code is not zero. See
# installer/README.md.
#
# The manifest is checked by the first of these that can (N288): openssl 3 (`pkeyutl -rawin`, with
# manifest.json.sig), `ssh-keygen -Y verify` (with manifest.json.sshsig, namespace otheater-release) or
# the SHA-256 of the manifest pinned in this script by the release job. The executable that was
# downloaded is never asked to check itself. If none can, nothing is installed (exit code 3).
#
# Variables (documented in installer/README.md):
#   OT_INSTALL_BASE_URL   where the release files are (default: GitHub Releases of the repository)
#   OT_INSTALL_CHANNEL    stable (default) or beta
#   OT_INSTALL_SERVICE    auto (default), logon, boot or off: whether and how to register the service
#                         (--service <mode>; --no-service: off). auto and logon register the logon
#                         service (auto keeps the service.autostart of the configuration, logon writes
#                         service.autostart: logon). boot [proposta] is the no-login mode: it writes
#                         service.autostart: boot, seals the master password of the encrypted-file vault
#                         (`ot vault seal`, D13) and registers the service, which asks the administrator.
#   OT_INSTALL_VAULT_PASSWORD_FILE  boot only: a file whose first line is the master password of the
#                         encrypted-file vault, to seal it without asking (never an argument or a
#                         variable with the password itself). Without it the script asks on the terminal
#                         (no echo) or, with OT_INSTALL_ASK=stdin, reads one line of the input; with
#                         neither it warns, goes on, and the todo list says how to seal later.
#   OT_INSTALL_VAULT      keep (default), keyring, encrypted-file or auto: the vault of the secrets
#                         (adapters.vault, written by `ot vault use`; keep changes nothing) (--vault)
#   OT_INSTALL_PREFETCH   auto (default) or off: whether to download the ACP adapters now
#                         (`ot adapters install`) (--no-prefetch: off)
#   OT_INSTALL_DESKTOP    yes (default) or no: whether to install the desktop app (--desktop <yes|no>).
#                         A release with no app for this platform installs only `ot`, with a warning.
#   OT_INSTALL_ASK        auto (default), off or stdin: auto asks the three choices above on the
#                         terminal when there is one; off asks nothing; stdin reads the answers from
#                         the standard input (scripts and tests). A choice given by a flag or a
#                         variable is not asked; --yes asks nothing and takes the defaults.
#   OT_INSTALL_VERIFIER   auto (default), openssl, ssh-keygen or pinned: with a name, only that verifier
#   OT_INSTALL_OPENSSL    the openssl to check the signature with (default: the one in the PATH)
#   OT_INSTALL_PUBLIC_KEY_FILE  a public key (PEM for openssl, or one "ssh-ed25519 ..." line for
#                         ssh-keygen) to check the manifest with, instead of the one this script
#                         carries; only for tests and mirrors
#   OT_INSTALL_ALLOW_KEY_OVERRIDE  1: required to use OT_INSTALL_PUBLIC_KEY_FILE or OT_INSTALL_OPENSSL
#                         (without it the script stops, so an environment that leaks in cannot swap the key)
#
# Exit codes: 0 done; 1 failed (network, system not supported, the executable does not run); 2 wrong
# use; 3 the release did not check (signature, no verifier, expired, SHA-256, size or channel): nothing
# was installed;
# 4 installed, but the service step failed.
#
# The whole script is a set of functions and the last line calls `main`, so a download that is cut
# in the middle (`curl ... | sh`) runs nothing.

# BEGIN embedded public key
# The release job (P9) replaces the next two lines with the PEM text of tools/release/keys/update-public-key.pem
# (the same key the executable embeds) and its "ssh-ed25519 <base64>" line (`embed-key`). Until the owner
# makes the key (N246) they are the word PLACEHOLDER, and the openssl and ssh-keygen verifiers have no key.
EMBEDDED_PUBLIC_KEY='PLACEHOLDER'
EMBEDDED_SSH_KEY='PLACEHOLDER'
# END embedded public key

# BEGIN embedded manifest hash
# The release job replaces the next line with the SHA-256 of the manifest.json of this very release
# (`embed-key --manifest`): the "pinned" verifier accepts only a manifest with that hash. Empty: none.
EMBEDDED_MANIFEST_SHA256=''
# END embedded manifest hash

REPOSITORY='asantos43/orchestration-theater'
EXIT_FAILED=1
EXIT_USAGE=2
EXIT_UNVERIFIED=3
EXIT_SERVICE=4
MAX_MANIFEST_BYTES=262144
MAX_SIGNATURE_BYTES=4096
MAX_EXE_BYTES=1073741824
MAX_NOTICES_BYTES=4194304
MAX_DESKTOP_BYTES=1073741824
MAX_WEB_BYTES=268435456
NL='
'

STAGE=''
BIN_DIR=''
APP_DIR=''
ECHO_OFF=0
SEALPW=''

# ---------------------------------------------------------------------------------------------
# Messages, in English and Brazilian Portuguese (by LC_ALL, LC_MESSAGES or LANG).

case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in
  pt*) LANG_ID=pt ;;
  *) LANG_ID=en ;;
esac

fmt() {
  if [ "$LANG_ID" = pt ]; then
    case $1 in
      usage) echo 'Uso: sh install.sh [--vault <keep|keyring|encrypted-file|auto>] [--service <logon|boot|off>] [--no-service] [--no-prefetch] [--desktop <yes|no>] [--yes] | --uninstall [--purge-data] [--yes] | --help' ;;
      bad_arg) echo 'argumento desconhecido: %s' ;;
      purge_needs_uninstall) echo '--purge-data só vale com --uninstall' ;;
      no_home) echo 'HOME não está definido como uma pasta absoluta' ;;
      is_root) echo 'não rode como root: a instalação é por usuário e não usa sudo' ;;
      bad_channel) echo 'OT_INSTALL_CHANNEL=%s: use stable ou beta' ;;
      bad_service) echo 'OT_INSTALL_SERVICE=%s (ou --service): use auto, logon, boot ou off' ;;
      bad_vault) echo 'cofre %s: use keep, keyring, encrypted-file ou auto' ;;
      bad_prefetch) echo 'OT_INSTALL_PREFETCH=%s: use auto ou off' ;;
      bad_ask) echo 'OT_INSTALL_ASK=%s: use auto, off ou stdin' ;;
      vault_needs_value) echo '--vault precisa de um valor: keep, keyring, encrypted-file ou auto' ;;
      service_needs_value) echo '--service precisa de um valor: auto, logon, boot ou off' ;;
      install_only) echo '%s só vale na instalação, não com --uninstall' ;;
      ask_title) echo 'Escolhas da instalação (Enter fica com o padrão; nenhuma precisa de sudo):' ;;
      ask_vault) echo 'Onde guardar os segredos? 1) manter o que está configurado (padrão; numa instalação nova, o chaveiro)  2) chaveiro do sistema  3) arquivo cifrado  4) auto (o chaveiro, ou o arquivo quando não houver chaveiro) [1-4] ' ;;
      ask_service) echo 'Registrar o serviço de logon (o daemon sobe quando você entra)? [S/n] ' ;;
      ask_prefetch) echo 'Baixar agora os adaptadores ACP (claude-agent-acp e codex-acp, do registro npm)? [S/n] ' ;;
      ask_again) echo 'Resposta não entendida: %s' ;;
      vault_failed) echo 'AVISO: o cofre não foi gravado. Rode "%s vault use %s" depois de ver o motivo acima.' ;;
      prefetch_off) echo 'Adaptadores ACP: não baixados agora (OT_INSTALL_PREFETCH=off).' ;;
      prefetch_failed) echo 'AVISO: os adaptadores ACP não foram baixados. Rode "%s adapters install" depois de ver o motivo acima.' ;;
      bad_base) echo 'OT_INSTALL_BASE_URL=%s: use https:// (ou http:// só no loopback), sem usuário e senha' ;;
      unsupported) echo 'sistema não suportado: %s %s (a v1 tem linux-x64 e darwin-arm64)' ;;
      no_downloader) echo 'preciso de curl ou wget para baixar' ;;
      no_hasher) echo 'preciso de sha256sum ou shasum para conferir o SHA-256' ;;
      downloading) echo 'Baixando %s' ;;
      download_failed) echo 'falha ao baixar %s' ;;
      too_big) echo 'o arquivo %s é maior do que o permitido' ;;
      list_failed) echo 'não achei uma pré-versão (beta) publicada' ;;
      key_env_warn) echo 'AVISO: conferindo com a chave pública de OT_INSTALL_PUBLIC_KEY_FILE, e não com a deste script' ;;
      openssl_env_warn) echo 'AVISO: conferindo com o openssl de OT_INSTALL_OPENSSL (%s), e não com o do PATH' ;;
      override_needs_confirm) echo 'OT_INSTALL_PUBLIC_KEY_FILE e OT_INSTALL_OPENSSL trocam a chave ou o openssl da conferência: só valem com OT_INSTALL_ALLOW_KEY_OVERRIDE=1' ;;
      bad_verifier) echo 'OT_INSTALL_VERIFIER=%s: use auto, openssl, ssh-keygen ou pinned' ;;
      sig_missing) echo 'AVISO: não consegui baixar %s; o verificador %s não pode ser usado.' ;;
      sig_bad) echo 'RECUSADO: a assinatura do manifesto não confere (%s). Nada foi instalado.' ;;
      pinned_bad) echo 'RECUSADO: o manifesto não é o que este script fixou (SHA-256 diferente). Nada foi instalado.' ;;
      no_verifier) echo 'RECUSADO: nenhum verificador conseguiu conferir o manifesto (openssl 3 com Ed25519, ssh-keygen com -Y verify ou o SHA-256 fixado neste script). Instale um deles, ou use o install.sh que acompanha a release. Nada foi instalado.' ;;
      sig_ok) echo 'Assinatura do manifesto conferida (%s).' ;;
      pinned_ok) echo 'Manifesto conferido pelo SHA-256 fixado neste script.' ;;
      manifest_expired) echo 'RECUSADO: o manifesto expirou em %s. Nada foi instalado.' ;;
      manifest_no_expiry) echo 'AVISO: o manifesto não tem prazo de validade (expires); é de uma release antiga.' ;;
      wget_no_https_warn) echo 'AVISO: este wget não tem --https-only; um redirecionamento para http não seria barrado por ele.' ;;
      manifest_bad) echo 'RECUSADO: o manifesto não tem o que o instalador precisa (%s). Nada foi instalado.' ;;
      channel_mismatch) echo 'RECUSADO: o manifesto é do canal %s, e foi pedido %s. Nada foi instalado.' ;;
      hash_bad) echo 'RECUSADO: o SHA-256 ou o tamanho de %s não confere com o manifesto. Nada foi instalado.' ;;
      exe_wont_run) echo 'o executável baixado não roda neste sistema. Nada foi instalado.' ;;
      hash_ok) echo 'SHA-256 conferido: %s' ;;
      installed_exe) echo 'Instalado: %s (versão %s)' ;;
      installed_notices) echo 'Avisos de licenças de terceiros: %s' ;;
      link_ok) echo 'Atalho: %s' ;;
      link_foreign) echo 'AVISO: %s já existe e não é deste instalador; não mexi nele. Rode o ot por %s.' ;;
      service_off) echo 'Serviço: não registrado (OT_INSTALL_SERVICE=off).' ;;
      todo_adapters) echo '  - adaptadores ACP não baixados: "%s adapters install" os baixa (sem sudo).' ;;
      service_failed) echo 'AVISO: o serviço não foi registrado. Rode "%s service install" depois de ver o motivo acima.' ;;
      service_boot) echo 'Serviço sem login (boot): o "ot service install" pode pedir a senha do administrador (service.elevate).' ;;
      service_boot_config_failed) echo 'AVISO: não consegui gravar service.autostart: boot; o serviço não foi registrado. Rode "%s service install --autostart boot" depois de ver o motivo acima.' ;;
      seal_not_needed) echo 'Senha do cofre: nada a selar (o cofre é o chaveiro do sistema, sem senha mestra). Sem login o chaveiro pode não estar disponível: veja docs/22-INSTALACAO.md.' ;;
      seal_no_password) echo 'AVISO: sem a senha do cofre (OT_INSTALL_VAULT_PASSWORD_FILE, terminal ou entrada): o serviço sobe no boot, mas não abre o cofre sozinho enquanto ela não for selada.' ;;
      seal_file_bad) echo 'AVISO: não consegui ler o arquivo de OT_INSTALL_VAULT_PASSWORD_FILE (%s).' ;;
      seal_failed) echo 'AVISO: a senha do cofre não foi selada ("%s vault seal" falhou); veja o motivo acima.' ;;
      ask_vault_password) echo 'Senha mestra do cofre, para selar no sistema (sem eco; vazia: não selar agora): ' ;;
      todo_seal) echo '  - senha do cofre não selada: "%s service stop", "%s vault seal" (pede a senha) e "%s service install".' ;;
      done_title) echo 'Pronto. O que falta:' ;;
      todo_path) echo "  - %s não está no PATH. Acrescente ao perfil do seu shell: export PATH=\"%s:\$PATH\"" ;;
      todo_acp) echo '  - adaptador ACP não encontrado no PATH: %s (a v1 não os leva; veja a documentação)' ;;
      todo_client) echo '  - cliente não encontrado no PATH: %s (instale o que você usa)' ;;
      todo_none) echo '  nada.' ;;
      todo_restart) echo '  - havia uma versão instalada; um daemon que já estava no ar só passa à nova depois de "ot service stop" e "ot service start".' ;;
      data_kept) echo 'Os dados (store, telemetria, backups, configuração) ficam em %s.' ;;
      uninstall_nothing) echo 'Não há instalação em %s.' ;;
      uninstall_service_failed) echo 'AVISO: "ot uninstall" falhou; se o serviço ficou registrado, rode "ot service uninstall" à mão ou remova a definição dele.' ;;
      removed) echo 'Removido: %s' ;;
      left_behind) echo 'AVISO: em %s ficou algo que não é do OTheater (%s): não apaguei isso nem a pasta.' ;;
      uninstalled) echo 'Desinstalado. Os dados foram preservados em %s.' ;;
      purge_confirm) echo 'Apagar TODOS os dados em %s? Isso não tem volta. [s/N] ' ;;
      purge_need_yes) echo 'sem terminal para perguntar: confirme com --yes' ;;
      purge_cancelled) echo 'Cancelado: nada foi apagado.' ;;
      purge_refused) echo 'AVISO: %s não parece uma pasta de dados do OTheater (sem config.yaml, store.sqlite nem daemon-id), ou é a raiz ou o HOME: não apaguei.' ;;
      purged) echo 'Dados apagados: %s' ;;
      keyring_note) echo 'As credenciais guardadas no chaveiro do sistema não são tocadas.' ;;
      bad_desktop) echo 'OT_INSTALL_DESKTOP=%s (ou --desktop): use yes ou no' ;;
      desktop_needs_value) echo '--desktop precisa de um valor: yes ou no' ;;
      desktop_off) echo 'App desktop: não instalado (--desktop no).' ;;
      desktop_none) echo 'App desktop: esta release não tem o app para %s; só o ot foi instalado.' ;;
      desktop_unsafe) echo 'RECUSADO: o arquivo do app desktop (%s) tem uma entrada que sai da pasta dele ou de um tipo que não é aceito. Nada foi instalado.' ;;
      desktop_extract_failed) echo 'não consegui extrair o arquivo do app desktop (%s). Nada foi instalado.' ;;
      desktop_bad) echo 'o arquivo do app desktop (%s) não tem o executável do app (%s). Nada foi instalado.' ;;
      desktop_installed) echo 'App desktop instalado: %s' ;;
      desktop_entry) echo 'Entrada do menu de aplicativos (e do esquema otheater://): %s' ;;
      desktop_entry_skipped) echo 'AVISO: o caminho do app tem um caractere que a entrada do menu não aceita (aspas, $, crase, barra invertida ou %%); não criei %s.' ;;
      desktop_mime_failed) echo 'AVISO: "xdg-mime default" falhou; o esquema otheater:// não ficou ligado ao app.' ;;
      desktop_link_ok) echo 'App em ~/Applications: %s' ;;
      desktop_link_foreign) echo 'AVISO: %s já existe e não é deste instalador; não mexi nele.' ;;
      web_none) echo 'Interface web: esta release não tem a interface web para %s; o daemon vai responder ao navegador com um aviso até a próxima atualização.' ;;
      web_unsafe) echo 'RECUSADO: o arquivo da interface web (%s) tem uma entrada que sai da pasta dele ou de um tipo que não é aceito. Nada foi instalado.' ;;
      web_extract_failed) echo 'não consegui extrair o arquivo da interface web (%s). Nada foi instalado.' ;;
      web_bad) echo 'o arquivo da interface web (%s) não tem o index.html. Nada foi instalado.' ;;
      web_installed) echo 'Interface web instalada: %s' ;;
      *) echo "$1" ;;
    esac
  else
    case $1 in
      usage) echo 'Usage: sh install.sh [--vault <keep|keyring|encrypted-file|auto>] [--service <logon|boot|off>] [--no-service] [--no-prefetch] [--desktop <yes|no>] [--yes] | --uninstall [--purge-data] [--yes] | --help' ;;
      bad_arg) echo 'unknown argument: %s' ;;
      purge_needs_uninstall) echo '--purge-data only works with --uninstall' ;;
      no_home) echo 'HOME is not set to an absolute folder' ;;
      is_root) echo 'do not run as root: the install is per user and uses no sudo' ;;
      bad_channel) echo 'OT_INSTALL_CHANNEL=%s: use stable or beta' ;;
      bad_service) echo 'OT_INSTALL_SERVICE=%s (or --service): use auto, logon, boot or off' ;;
      bad_vault) echo 'vault %s: use keep, keyring, encrypted-file or auto' ;;
      bad_prefetch) echo 'OT_INSTALL_PREFETCH=%s: use auto or off' ;;
      bad_ask) echo 'OT_INSTALL_ASK=%s: use auto, off or stdin' ;;
      vault_needs_value) echo '--vault needs a value: keep, keyring, encrypted-file or auto' ;;
      service_needs_value) echo '--service needs a value: auto, logon, boot or off' ;;
      install_only) echo '%s only works for the install, not with --uninstall' ;;
      ask_title) echo 'Choices of the install (Enter keeps the default; none needs sudo):' ;;
      ask_vault) echo 'Where to keep the secrets? 1) keep what is configured (default; on a new install, the keyring)  2) the system keyring  3) an encrypted file  4) auto (the keyring, or the file when there is no keyring) [1-4] ' ;;
      ask_service) echo 'Register the logon service (the daemon starts when you log on)? [Y/n] ' ;;
      ask_prefetch) echo 'Download the ACP adapters now (claude-agent-acp and codex-acp, from the npm registry)? [Y/n] ' ;;
      ask_again) echo 'Answer not understood: %s' ;;
      vault_failed) echo 'WARNING: the vault was not written. Run "%s vault use %s" after you see why above.' ;;
      prefetch_off) echo 'ACP adapters: not downloaded now (OT_INSTALL_PREFETCH=off).' ;;
      prefetch_failed) echo 'WARNING: the ACP adapters were not downloaded. Run "%s adapters install" after you see why above.' ;;
      bad_base) echo 'OT_INSTALL_BASE_URL=%s: use https:// (or http:// on the loopback only), with no user and password' ;;
      unsupported) echo 'system not supported: %s %s (v1 has linux-x64 and darwin-arm64)' ;;
      no_downloader) echo 'curl or wget is needed to download' ;;
      no_hasher) echo 'sha256sum or shasum is needed to check the SHA-256' ;;
      downloading) echo 'Downloading %s' ;;
      download_failed) echo 'could not download %s' ;;
      too_big) echo 'the file %s is bigger than allowed' ;;
      list_failed) echo 'no published prerelease (beta) was found' ;;
      key_env_warn) echo 'WARNING: checking with the public key of OT_INSTALL_PUBLIC_KEY_FILE, not the one of this script' ;;
      openssl_env_warn) echo 'WARNING: checking with the openssl of OT_INSTALL_OPENSSL (%s), not the one in the PATH' ;;
      override_needs_confirm) echo 'OT_INSTALL_PUBLIC_KEY_FILE and OT_INSTALL_OPENSSL swap the key or the openssl of the check: they only work with OT_INSTALL_ALLOW_KEY_OVERRIDE=1' ;;
      bad_verifier) echo 'OT_INSTALL_VERIFIER=%s: use auto, openssl, ssh-keygen or pinned' ;;
      sig_missing) echo 'WARNING: could not download %s; the %s verifier cannot be used.' ;;
      sig_bad) echo 'REFUSED: the signature of the manifest does not check (%s). Nothing was installed.' ;;
      pinned_bad) echo 'REFUSED: the manifest is not the one this script pinned (different SHA-256). Nothing was installed.' ;;
      no_verifier) echo 'REFUSED: no verifier could check the manifest (openssl 3 with Ed25519, ssh-keygen with -Y verify, or the SHA-256 pinned in this script). Install one of them, or use the install.sh that comes with the release. Nothing was installed.' ;;
      sig_ok) echo 'Signature of the manifest checked (%s).' ;;
      pinned_ok) echo 'Manifest checked by the SHA-256 pinned in this script.' ;;
      manifest_expired) echo 'REFUSED: the manifest expired on %s. Nothing was installed.' ;;
      manifest_no_expiry) echo 'WARNING: the manifest has no validity limit (expires); it is from an old release.' ;;
      wget_no_https_warn) echo 'WARNING: this wget has no --https-only; a redirect to http would not be stopped by it.' ;;
      manifest_bad) echo 'REFUSED: the manifest lacks what the installer needs (%s). Nothing was installed.' ;;
      channel_mismatch) echo 'REFUSED: the manifest is of the %s channel, and %s was asked. Nothing was installed.' ;;
      hash_bad) echo 'REFUSED: the SHA-256 or the size of %s does not match the manifest. Nothing was installed.' ;;
      exe_wont_run) echo 'the downloaded executable does not run on this system. Nothing was installed.' ;;
      hash_ok) echo 'SHA-256 checked: %s' ;;
      installed_exe) echo 'Installed: %s (version %s)' ;;
      installed_notices) echo 'Third-party license notices: %s' ;;
      link_ok) echo 'Shortcut: %s' ;;
      link_foreign) echo 'WARNING: %s already exists and is not from this installer; I left it alone. Run ot as %s.' ;;
      service_off) echo 'Service: not registered (OT_INSTALL_SERVICE=off).' ;;
      todo_adapters) echo '  - ACP adapters not downloaded: "%s adapters install" downloads them (no sudo).' ;;
      service_failed) echo 'WARNING: the service was not registered. Run "%s service install" after you see why above.' ;;
      service_boot) echo 'No-login service (boot): "ot service install" may ask for the administrator (service.elevate).' ;;
      service_boot_config_failed) echo 'WARNING: could not write service.autostart: boot; the service was not registered. Run "%s service install --autostart boot" after you see why above.' ;;
      seal_not_needed) echo 'Vault password: nothing to seal (the vault is the system keyring, with no master password). With no login the keyring may be unavailable: see docs/22-INSTALACAO.md.' ;;
      seal_no_password) echo 'WARNING: no vault password (OT_INSTALL_VAULT_PASSWORD_FILE, terminal or input): the service starts at boot, but cannot open the vault by itself until it is sealed.' ;;
      seal_file_bad) echo 'WARNING: could not read the file of OT_INSTALL_VAULT_PASSWORD_FILE (%s).' ;;
      seal_failed) echo 'WARNING: the vault password was not sealed ("%s vault seal" failed); see why above.' ;;
      ask_vault_password) echo 'Master password of the vault, to seal in the system (no echo; empty: do not seal now): ' ;;
      todo_seal) echo '  - vault password not sealed: "%s service stop", "%s vault seal" (asks the password) and "%s service install".' ;;
      done_title) echo 'Done. What is left:' ;;
      todo_path) echo "  - %s is not in the PATH. Add to your shell profile: export PATH=\"%s:\$PATH\"" ;;
      todo_acp) echo '  - ACP adapter not found in the PATH: %s (v1 does not ship them; see the documentation)' ;;
      todo_client) echo '  - client not found in the PATH: %s (install the ones you use)' ;;
      todo_none) echo '  nothing.' ;;
      todo_restart) echo '  - a version was already installed; a daemon that was running only moves to the new one after "ot service stop" and "ot service start".' ;;
      data_kept) echo 'The data (store, telemetry, backups, configuration) stays in %s.' ;;
      uninstall_nothing) echo 'There is no install in %s.' ;;
      uninstall_service_failed) echo 'WARNING: "ot uninstall" failed; if the service stayed registered, run "ot service uninstall" by hand or remove its definition.' ;;
      removed) echo 'Removed: %s' ;;
      left_behind) echo 'WARNING: %s holds something that is not the OTheater'"'"'s (%s): I did not delete it, nor the folder.' ;;
      uninstalled) echo 'Uninstalled. The data was kept in %s.' ;;
      purge_confirm) echo 'Delete ALL the data in %s? This cannot be undone. [y/N] ' ;;
      purge_need_yes) echo 'no terminal to ask on: confirm with --yes' ;;
      purge_cancelled) echo 'Cancelled: nothing was deleted.' ;;
      purge_refused) echo 'WARNING: %s does not look like an OTheater data folder (no config.yaml, store.sqlite or daemon-id), or it is the root or the HOME: I did not delete it.' ;;
      purged) echo 'Data deleted: %s' ;;
      keyring_note) echo 'The credentials kept in the system keyring are not touched.' ;;
      bad_desktop) echo 'OT_INSTALL_DESKTOP=%s (or --desktop): use yes or no' ;;
      desktop_needs_value) echo '--desktop needs a value: yes or no' ;;
      desktop_off) echo 'Desktop app: not installed (--desktop no).' ;;
      desktop_none) echo 'Desktop app: this release has no app for %s; only ot was installed.' ;;
      desktop_unsafe) echo 'REFUSED: the archive of the desktop app (%s) has an entry that leaves its folder or a kind that is not accepted. Nothing was installed.' ;;
      desktop_extract_failed) echo 'could not extract the archive of the desktop app (%s). Nothing was installed.' ;;
      desktop_bad) echo 'the archive of the desktop app (%s) has no executable of the app (%s). Nothing was installed.' ;;
      desktop_installed) echo 'Desktop app installed: %s' ;;
      desktop_entry) echo 'Entry of the applications menu (and of the otheater:// scheme): %s' ;;
      desktop_entry_skipped) echo 'WARNING: the path of the app has a character the menu entry does not take (quote, $, backtick, backslash or %%); I did not create %s.' ;;
      desktop_mime_failed) echo 'WARNING: "xdg-mime default" failed; the otheater:// scheme is not bound to the app.' ;;
      desktop_link_ok) echo 'App in ~/Applications: %s' ;;
      desktop_link_foreign) echo 'WARNING: %s already exists and is not from this installer; I left it alone.' ;;
      web_none) echo 'Web interface: this release has no web interface for %s; the daemon will answer the browser with a notice until the next update.' ;;
      web_unsafe) echo 'REFUSED: the archive of the web interface (%s) has an entry that leaves its folder or a kind that is not accepted. Nothing was installed.' ;;
      web_extract_failed) echo 'could not extract the archive of the web interface (%s). Nothing was installed.' ;;
      web_bad) echo 'the archive of the web interface (%s) has no index.html. Nothing was installed.' ;;
      web_installed) echo 'Web interface installed: %s' ;;
      *) echo "$1" ;;
    esac
  fi
}

# say KEY [ARGS...]: a message to stdout. warn: to stderr. die CODE KEY [ARGS...]: warn and exit.
say() {
  say_key=$1
  shift
  # shellcheck disable=SC2059 # the format is one of ours, from fmt
  printf -- "$(fmt "$say_key")\n" "$@"
}

warn() {
  warn_key=$1
  shift
  # shellcheck disable=SC2059 # the format is one of ours, from fmt
  printf -- "$(fmt "$warn_key")\n" "$@" >&2
}

die() {
  die_code=$1
  shift
  warn "$@"
  exit "$die_code"
}

# ---------------------------------------------------------------------------------------------
# Cleanup: the staging folder is inside the install folder (same file system, so the final move
# is one rename, and nothing is written outside HOME).

cleanup() {
  # A password prompt that was cut (Ctrl-C) must not leave the terminal without echo.
  if [ "$ECHO_OFF" = 1 ]; then stty echo </dev/tty 2>/dev/null || true; fi
  if [ -n "$STAGE" ] && [ -d "$STAGE" ]; then rm -rf "$STAGE"; fi
  # Removes the folders this run created when nothing was installed (rmdir only removes empty ones).
  if [ -n "$BIN_DIR" ]; then rmdir "$BIN_DIR" 2>/dev/null || true; fi
  if [ -n "$APP_DIR" ]; then rmdir "$APP_DIR" 2>/dev/null || true; fi
}

# ---------------------------------------------------------------------------------------------
# Platform and places.

# detect_platform OS ARCH: prints the platform id of the release files, or nothing.
detect_platform() {
  case "$1:$2" in
    Linux:x86_64 | Linux:amd64) echo linux-x64 ;;
    Darwin:arm64 | Darwin:aarch64) echo darwin-arm64 ;;
    *) ;;
  esac
}

# data_dir_of OS: the data folder of the daemon (docs: paths.ts), or OT_DATA_DIR.
data_dir_of() {
  if [ -n "${OT_DATA_DIR:-}" ]; then
    echo "$OT_DATA_DIR"
  elif [ "$1" = Darwin ]; then
    echo "$HOME/Library/Application Support/OTheater"
  else
    case ${XDG_DATA_HOME:-} in
      /*) echo "$XDG_DATA_HOME/otheater" ;;
      *) echo "$HOME/.local/share/otheater" ;;
    esac
  fi
}

# app_dir_of OS: ~/.local/share/otheater (the XDG data folder on Linux). The executable goes in
# its bin/ folder [proposta]: on Linux this is the data folder of the daemon too, so the two stay
# apart by a subfolder, and `--purge-data` (which deletes the data folder) takes the install with it.
app_dir_of() {
  if [ "$1" = Linux ]; then
    case ${XDG_DATA_HOME:-} in
      /*) echo "$XDG_DATA_HOME/otheater" ;;
      *) echo "$HOME/.local/share/otheater" ;;
    esac
  else
    echo "$HOME/.local/share/otheater"
  fi
}

# ---------------------------------------------------------------------------------------------
# Network.

# check_base BASE: refuses an address that is not https (or http on the loopback) or that carries
# a user and a password; prints the scheme.
check_base() {
  case $1 in
    https://*) cb_scheme=https ;;
    http://127.0.0.1 | http://127.0.0.1[:/]* | http://localhost | http://localhost[:/]* | 'http://[::1]' | 'http://[::1]'[:/]*)
      cb_scheme=http ;;
    *) return 1 ;;
  esac
  cb_authority=${1#*://}
  cb_authority=${cb_authority%%/*}
  case $cb_authority in
    *@* | '') return 1 ;;
  esac
  echo "$cb_scheme"
}

# fetch URL DEST MAXBYTES TIMEOUT: one file, https (or the http of the loopback), redirects only to
# https, no credentials, a size cap. The caller checks what it got.
fetch() {
  fetch_url=$1
  fetch_dest=$2
  fetch_max=$3
  fetch_timeout=$4
  if command -v curl >/dev/null 2>&1; then
    # -q first: no .curlrc. --proto-redir: a redirect never goes to plain http.
    curl -q --fail --silent --show-error --location --proto "=$BASE_SCHEME" --proto-redir =https \
      --max-redirs 5 --connect-timeout 20 --max-time "$fetch_timeout" --max-filesize "$fetch_max" \
      --user-agent otheater-install-sh --output "$fetch_dest" "$fetch_url"
    fetch_rc=$?
    # 63: more bytes than the manifest says (--max-filesize), which is a mismatch, not a network failure.
    if [ "$fetch_rc" = 63 ]; then return 2; fi
    [ "$fetch_rc" = 0 ] || return 1
  elif command -v wget >/dev/null 2>&1; then
    # No wgetrc (WGETRC points at an empty regular file: GNU wget 1.2x refuses /dev/null, which is not a
    # regular file; and --no-config where this wget has it), https only where
    # this wget has --https-only, at most 5 redirects, and the size cap that curl has in --max-filesize:
    # the body goes through `head -c`, which stops one byte past the cap.
    fetch_emptyrc="$fetch_dest.wgetrc"
    : >"$fetch_emptyrc" || return 1
    fetch_help=$(WGETRC=$fetch_emptyrc wget --help 2>&1) || fetch_help=''
    set -- -q --tries=1 --timeout=30 --max-redirect=5 --user-agent=otheater-install-sh
    case $fetch_help in
      *--no-config*) set -- "$@" --no-config ;;
    esac
    if [ "$BASE_SCHEME" = https ]; then
      case $fetch_help in
        *--https-only*) set -- "$@" --https-only ;;
        *) warn wget_no_https_warn ;;
      esac
    fi
    fetch_rcfile="$fetch_dest.rc"
    {
      WGETRC=$fetch_emptyrc wget "$@" -O - "$fetch_url"
      echo $? >"$fetch_rcfile"
    } | head -c "$((fetch_max + 1))" >"$fetch_dest"
    # Past the cap wget is cut by the closed pipe, so the size says it before the status does.
    fetch_size=$(file_size "$fetch_dest")
    fetch_wget_rc=$(cat "$fetch_rcfile" 2>/dev/null || echo 1)
    rm -f "$fetch_emptyrc" "$fetch_rcfile"
    [ "$fetch_size" -le "$fetch_max" ] || return 2
    [ "$fetch_wget_rc" = 0 ] || return 1
  else
    return 1
  fi
  fetch_size=$(file_size "$fetch_dest")
  [ "$fetch_size" -le "$fetch_max" ] || return 2
  return 0
}

file_size() {
  wc -c <"$1" | tr -d ' \t'
}

# download NAME URL DEST MAXBYTES TIMEOUT: fetch with the messages and the exit.
download() {
  say downloading "$1"
  fetch "$2" "$3" "$4" "$5"
  download_rc=$?
  case $download_rc in
    0) ;;
    2) die "$EXIT_UNVERIFIED" too_big "$1" ;;
    *) die "$EXIT_FAILED" download_failed "$1" ;;
  esac
}

# latest_prerelease_tag: reads the list of releases (JSON of the GitHub API) on stdin and prints the
# tag of the first one that is a prerelease and not a draft. [N] The keys of one release are read
# in the order GitHub writes them (tag_name before draft and prerelease).
latest_prerelease_tag() {
  # shellcheck disable=SC2020 # three different characters, each one to a newline, on purpose
  tr ',{}' '\n\n\n' | awk '
    /"tag_name"[ \t]*:/ { tag = $0; sub(/.*"tag_name"[ \t]*:[ \t]*"/, "", tag); sub(/".*/, "", tag); draft = ""; pre = "" }
    /"draft"[ \t]*:/ { draft = ($0 ~ /true/) ? "true" : "false" }
    /"prerelease"[ \t]*:/ { pre = ($0 ~ /true/) ? "true" : "false" }
    tag != "" && draft == "false" && pre == "true" { print tag; exit }
  '
}

# ---------------------------------------------------------------------------------------------
# Manifest (the JSON of docs/21, "Formato dos artefatos e da assinatura"). It is read only by
# patterns, because a POSIX shell has no JSON; the file is read only AFTER its signature checked (see
# verify_manifest), and every value is checked against a strict pattern before it is used.

manifest_flat() {
  tr -d '\r\n' <"$1"
}

# manifest_top KEY FILE: a top-level string of the manifest (the assets list is cut out first).
manifest_top() {
  manifest_flat "$2" | sed 's/"assets"[[:space:]]*:[[:space:]]*\[[^]]*\]//' |
    sed -n 's/.*"'"$1"'"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' | head -n 1
}

# manifest_asset_records FILE: one line per asset object.
manifest_asset_records() {
  manifest_flat "$1" | sed -n 's/.*"assets"[[:space:]]*:[[:space:]]*\[\([^]]*\)\].*/\1/p' | tr '}' '\n'
}

json_str() {
  printf '%s' "$2" | sed -n 's/.*"'"$1"'"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p'
}

json_num() {
  printf '%s' "$2" | sed -n 's/.*"'"$1"'"[[:space:]]*:[[:space:]]*\([0-9][0-9]*\).*/\1/p'
}

# find_asset FILE PLATFORM KIND NAME: prints "name size sha256" of the asset that matches the
# platform and the kind (NAME empty), or the one with that exact name (KIND and PLATFORM empty).
find_asset() {
  manifest_asset_records "$1" | while IFS= read -r fa_record; do
    [ -n "$fa_record" ] || continue
    fa_name=$(json_str name "$fa_record")
    if [ -n "$4" ]; then
      [ "$fa_name" = "$4" ] || continue
    else
      [ "$(json_str platform "$fa_record")" = "$2" ] || continue
      [ "$(json_str kind "$fa_record")" = "$3" ] || continue
    fi
    echo "$fa_name $(json_num size "$fa_record") $(json_str sha256 "$fa_record")"
    break
  done
}

# valid_asset NAME SIZE SHA MAX: the strict patterns of the manifest schema of P7.
valid_asset() {
  printf '%s' "$1" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$' || return 1
  printf '%s' "$3" | grep -Eq '^[0-9a-f]{64}$' || return 1
  printf '%s' "$2" | grep -Eq '^[1-9][0-9]{0,9}$' || return 1
  [ "$2" -le "$4" ] || return 1
}

# ---------------------------------------------------------------------------------------------
# SHA-256 and the Ed25519 signature.

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    return 1
  fi
}

# check_file FILE SIZE SHA: the size and the SHA-256 the manifest says.
check_file() {
  [ "$(file_size "$1")" = "$2" ] || return 1
  cf_hash=$(sha256_of "$1") || return 1
  [ "$cf_hash" = "$3" ]
}

# fetch_signature NAME VERIFIER: downloads BASE/NAME into the stage (once). A file that is not there
# is not an error of the install: that verifier is just not available (return 1).
fetch_signature() {
  [ -s "$STAGE/$1" ] && return 0
  say downloading "$1"
  if fetch "$BASE/$1" "$STAGE/$1" "$MAX_SIGNATURE_BYTES" 60 && [ -s "$STAGE/$1" ]; then
    return 0
  fi
  : >"$STAGE/$1"
  warn sig_missing "$1" "$2"
  return 1
}

# override_key: the text of OT_INSTALL_PUBLIC_KEY_FILE (checked in main), or nothing.
override_key() {
  [ -n "${OT_INSTALL_PUBLIC_KEY_FILE:-}" ] || return 0
  cat "$OT_INSTALL_PUBLIC_KEY_FILE" 2>/dev/null || true
}

# openssl_check: 0 checks, 1 does not check, 2 this verifier cannot be used here.
# `openssl pkeyutl -rawin` exists from OpenSSL 3.0; the LibreSSL of macOS does not have it [N].
openssl_check() {
  oc_ossl=${OT_INSTALL_OPENSSL:-openssl}
  command -v "$oc_ossl" >/dev/null 2>&1 || return 2
  "$oc_ossl" pkeyutl -help 2>&1 | grep -q 'rawin' || return 2
  # The key: the override (a PEM) or the one this script carries.
  if [ -n "${OT_INSTALL_PUBLIC_KEY_FILE:-}" ]; then
    case $(override_key) in
      '-----BEGIN PUBLIC KEY-----'*) oc_key=$OT_INSTALL_PUBLIC_KEY_FILE ;;
      *) return 2 ;;
    esac
  else
    case $EMBEDDED_PUBLIC_KEY in
      '-----BEGIN PUBLIC KEY-----'*)
        printf '%s\n' "$EMBEDDED_PUBLIC_KEY" >"$STAGE/key.pem"
        oc_key="$STAGE/key.pem"
        ;;
      *) return 2 ;;
    esac
  fi
  fetch_signature manifest.json.sig openssl || return 2
  # The signature: base64 of 64 bytes, on one line.
  oc_b64=$(tr -d ' \t\r\n' <"$STAGE/manifest.json.sig")
  printf '%s' "$oc_b64" | grep -Eq '^[A-Za-z0-9+/]{86}==$' || return 1
  printf '%s' "$oc_b64" | "$oc_ossl" base64 -d -A >"$STAGE/signature.bin" 2>/dev/null || return 1
  [ "$(file_size "$STAGE/signature.bin")" = 64 ] || return 1
  # Whatever the tool answers when it does not check, it is "does not check" (1), never "unavailable" (2).
  "$oc_ossl" pkeyutl -verify -pubin -inkey "$oc_key" -rawin -in "$MANIFEST" \
    -sigfile "$STAGE/signature.bin" >/dev/null 2>&1 || return 1
  return 0
}

# ssh_check: the SSHSIG signature (manifest.json.sshsig, namespace otheater-release) with
# `ssh-keygen -Y verify`: 0 checks, 1 does not check, 2 this verifier cannot be used here.
ssh_check() {
  command -v ssh-keygen >/dev/null 2>&1 || return 2
  # ssh-keygen before OpenSSH 8.0 has no -Y: it answers that the option is invalid.
  if ssh-keygen -Y verify </dev/null 2>&1 | grep -Eqi 'invalid option|illegal option|unknown option'; then
    return 2
  fi
  if [ -n "${OT_INSTALL_PUBLIC_KEY_FILE:-}" ]; then
    sc_line=$(override_key | head -n 1)
  else
    sc_line=$EMBEDDED_SSH_KEY
  fi
  # "ssh-ed25519 <base64>" and nothing else (a comment after it is dropped).
  sc_type=${sc_line%% *}
  sc_rest=${sc_line#* }
  sc_blob=${sc_rest%% *}
  [ "$sc_type" = ssh-ed25519 ] || return 2
  printf '%s' "$sc_blob" | grep -Eq '^[A-Za-z0-9+/]+={0,2}$' || return 2
  fetch_signature manifest.json.sshsig ssh-keygen || return 2
  printf 'otheater namespaces="otheater-release" ssh-ed25519 %s\n' "$sc_blob" >"$STAGE/allowed_signers"
  # ssh-keygen answers 255 when the signature does not check: that is "does not check" (1), not "unavailable" (2).
  ssh-keygen -Y verify -f "$STAGE/allowed_signers" -I otheater -n otheater-release \
    -s "$STAGE/manifest.json.sshsig" <"$MANIFEST" >/dev/null 2>&1 || return 1
  return 0
}

# pinned_check: the SHA-256 of the manifest is the one the release job pinned in this script (N288).
# It is valid for that one manifest. 0 checks, 1 does not, 2 nothing is pinned.
pinned_check() {
  printf '%s' "$EMBEDDED_MANIFEST_SHA256" | grep -Eq '^[0-9a-f]{64}$' || return 2
  pc_hash=$(sha256_of "$MANIFEST") || return 2
  [ "$pc_hash" = "$EMBEDDED_MANIFEST_SHA256" ] || return 1
  return 0
}

# verify_manifest: the signature of the manifest, before anything reads it. OT_INSTALL_VERIFIER
# names the verifier (auto: the first of openssl, ssh-keygen and pinned that can). A verifier that
# answers "does not check" refuses the install; one that cannot be used is skipped; if none can, the
# install is refused too.
verify_manifest() {
  for vm_name in openssl ssh-keygen pinned; do
    [ "$VERIFIER" = auto ] || [ "$VERIFIER" = "$vm_name" ] || continue
    vm_rc=2
    case $vm_name in
      openssl) openssl_check && vm_rc=0 || vm_rc=$? ;;
      ssh-keygen) ssh_check && vm_rc=0 || vm_rc=$? ;;
      pinned) pinned_check && vm_rc=0 || vm_rc=$? ;;
    esac
    case $vm_rc in
      0)
        if [ "$vm_name" = pinned ]; then say pinned_ok; else say sig_ok "$vm_name"; fi
        return 0
        ;;
      1)
        if [ "$vm_name" = pinned ]; then die "$EXIT_UNVERIFIED" pinned_bad; fi
        die "$EXIT_UNVERIFIED" sig_bad "$vm_name"
        ;;
      *) ;;
    esac
  done
  die "$EXIT_UNVERIFIED" no_verifier
}

# manifest_expired EXPIRES: succeeds when the moment (UTC, "YYYY-MM-DDTHH:MM:SS[.fff]Z") has passed.
# Compared as text: the same fixed layout, fraction dropped. It fails closed: only an explicit "no"
# from awk says the manifest is still valid.
manifest_expired() {
  me_now=$(date -u +%Y-%m-%dT%H:%M:%S)
  me_limit=$(printf '%.19s' "$1")
  me_answer=$(awk -v now="$me_now" -v limit="$me_limit" 'BEGIN { print (now >= limit) ? "yes" : "no" }' 2>/dev/null)
  [ "$me_answer" != no ]
}

# ---------------------------------------------------------------------------------------------
# Install.

# ---------------------------------------------------------------------------------------------
# The no-login service (Phase 10b, P5; docs/31, D13; [proposta] the whole flow).

# vault_mode_of: the vault of the configuration (`ot vault status --json`), or nothing.
vault_mode_of() {
  "$EXE" vault status --json 2>/dev/null | sed -n 's/.*"vault" *: *"\([^"]*\)".*/\1/p' | head -n 1
}

# read_vault_password: puts the master password of the vault in SEALPW (empty: there is none). It
# comes from the file OT_INSTALL_VAULT_PASSWORD_FILE (its first line), or from a line of the input
# (OT_INSTALL_ASK=stdin), or from the terminal without echo. It is never an argument, a variable of
# the environment or a line of a log.
read_vault_password() {
  SEALPW=''
  if [ -n "${OT_INSTALL_VAULT_PASSWORD_FILE:-}" ]; then
    if [ -f "$OT_INSTALL_VAULT_PASSWORD_FILE" ] && [ -r "$OT_INSTALL_VAULT_PASSWORD_FILE" ]; then
      IFS= read -r SEALPW <"$OT_INSTALL_VAULT_PASSWORD_FILE" || true
    else
      warn seal_file_bad "$OT_INSTALL_VAULT_PASSWORD_FILE"
    fi
    return 0
  fi
  [ "$YES" = 0 ] || return 0
  case $ASK in
    off) return 0 ;;
    stdin)
      # shellcheck disable=SC2059 # the format is one of ours, from fmt
      printf "$(fmt ask_vault_password)" >&2
      IFS= read -r SEALPW || SEALPW=''
      ;;
    auto)
      [ -t 2 ] || return 0
      (: </dev/tty) 2>/dev/null || return 0
      # shellcheck disable=SC2059 # the format is one of ours, from fmt
      printf "$(fmt ask_vault_password)" >&2
      stty -echo </dev/tty 2>/dev/null || return 0
      ECHO_OFF=1
      IFS= read -r SEALPW </dev/tty || SEALPW=''
      stty echo </dev/tty 2>/dev/null || true
      ECHO_OFF=0
      printf '\n' >&2
      ;;
  esac
}

# install_boot_service: `--service boot`. The order matters: the key goes to the configuration
# first (`--config-only`, no elevation), then the password is sealed (the daemon is not running yet,
# and on Linux with the system scope the unit only embeds the sealed credential if it exists), and
# only then `ot service install` registers the service, which asks the administrator itself.
# Sets service_rc and seal_todo.
install_boot_service() {
  say service_boot
  if ! "$EXE" service install --autostart boot --config-only; then
    service_rc=$EXIT_FAILED
    warn service_boot_config_failed "$EXE"
    return 0
  fi
  ibs_mode=$(vault_mode_of)
  if [ "$ibs_mode" = keyring ]; then
    say seal_not_needed
  else
    read_vault_password
    if [ -z "$SEALPW" ]; then
      warn seal_no_password
      seal_todo=1
    else
      # printf is a builtin of the shell: the password goes through a pipe, never in an argument.
      if ! printf '%s\n' "$SEALPW" | "$EXE" vault seal --password-stdin; then
        warn seal_failed "$EXE"
        seal_todo=1
      fi
      SEALPW=''
    fi
  fi
  "$EXE" service install || service_rc=$?
  [ "$service_rc" = 0 ] || warn service_failed "$EXE"
  return 0
}

do_install() {
  UNAME_S=$(uname -s)
  UNAME_M=$(uname -m)
  PLATFORM=$(detect_platform "$UNAME_S" "$UNAME_M")
  [ -n "$PLATFORM" ] || die "$EXIT_FAILED" unsupported "$UNAME_S" "$UNAME_M"
  command -v curl >/dev/null 2>&1 || command -v wget >/dev/null 2>&1 || die "$EXIT_FAILED" no_downloader
  sha256_of /dev/null >/dev/null 2>&1 || die "$EXIT_FAILED" no_hasher

  APP_DIR=$(app_dir_of "$UNAME_S")
  BIN_DIR="$APP_DIR/bin"
  EXE="$BIN_DIR/otheater"
  LINK_DIR="$HOME/.local/bin"
  LINK="$LINK_DIR/ot"
  had_previous=0
  [ -x "$EXE" ] && had_previous=1

  # Where the release is. A base given by the variable serves the channel as it is (the manifest says
  # which channel it is, and it is checked below); the default asks GitHub.
  if [ -n "${OT_INSTALL_BASE_URL:-}" ]; then
    BASE=${OT_INSTALL_BASE_URL%/}
    BASE_SCHEME=$(check_base "$BASE") || die "$EXIT_USAGE" bad_base "$OT_INSTALL_BASE_URL"
  else
    BASE=''
    BASE_SCHEME=https
  fi

  mkdir -p "$BIN_DIR"
  chmod 700 "$APP_DIR" 2>/dev/null || true
  STAGE=$(mktemp -d "$BIN_DIR/.install.XXXXXX") || die "$EXIT_FAILED" download_failed staging
  chmod 700 "$STAGE"

  if [ -z "$BASE" ]; then
    if [ "$CHANNEL" = stable ]; then
      BASE="https://github.com/$REPOSITORY/releases/latest/download"
    else
      # The beta channel: the first prerelease of the list (one small request more than the three files).
      download 'the list of releases' "https://api.github.com/repos/$REPOSITORY/releases?per_page=30" \
        "$STAGE/releases.json" 2097152 60
      tag=$(latest_prerelease_tag <"$STAGE/releases.json")
      printf '%s' "$tag" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$' || die "$EXIT_FAILED" list_failed
      BASE="https://github.com/$REPOSITORY/releases/download/$tag"
      rm -f "$STAGE/releases.json"
    fi
  fi

  MANIFEST="$STAGE/manifest.json"
  download manifest.json "$BASE/manifest.json" "$MANIFEST" "$MAX_MANIFEST_BYTES" 60

  # 1. The signature of the manifest, before anything reads it and before anything downloaded runs
  # (N288). The signature files are downloaded by the verifier that needs them.
  verify_manifest

  # 2. What the manifest says.
  version=$(manifest_top version "$MANIFEST")
  channel=$(manifest_top channel "$MANIFEST")
  printf '%s' "$version" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+([-+][0-9A-Za-z.+-]*)?$' ||
    die "$EXIT_UNVERIFIED" manifest_bad version
  [ "$channel" = "$CHANNEL" ] || die "$EXIT_UNVERIFIED" channel_mismatch "${channel:-?}" "$CHANNEL"
  # The validity limit (N288): absent only in a manifest of an old release, which is accepted with a warning.
  expires=$(manifest_top expires "$MANIFEST")
  if [ -z "$expires" ]; then
    warn manifest_no_expiry
  else
    printf '%s' "$expires" | grep -Eq '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?Z$' ||
      die "$EXIT_UNVERIFIED" manifest_bad expires
    if manifest_expired "$expires"; then die "$EXIT_UNVERIFIED" manifest_expired "$expires"; fi
  fi
  asset=$(find_asset "$MANIFEST" "$PLATFORM" exe '')
  [ -n "$asset" ] || die "$EXIT_UNVERIFIED" manifest_bad "$PLATFORM"
  # shellcheck disable=SC2086 # three words, split on purpose
  set -- $asset
  asset_name=$1
  asset_size=$2
  asset_sha=${3:-}
  valid_asset "$asset_name" "$asset_size" "$asset_sha" "$MAX_EXE_BYTES" || die "$EXIT_UNVERIFIED" manifest_bad "$PLATFORM"

  # 3. The executable: the size and the SHA-256 of the manifest.
  download "$asset_name" "$BASE/$asset_name" "$STAGE/otheater" "$asset_size" 1800
  check_file "$STAGE/otheater" "$asset_size" "$asset_sha" || die "$EXIT_UNVERIFIED" hash_bad "$asset_name"
  chmod 755 "$STAGE/otheater"

  say hash_ok "$asset_sha"

  # 4. The notices of the licenses of this platform, when the release has them [proposta, P10]: one
  # more file of the manifest, checked like the executable.
  notices_name="THIRD_PARTY_NOTICES-$PLATFORM.md"
  have_notices=0
  notice=$(find_asset "$MANIFEST" '' '' "$notices_name")
  if [ -n "$notice" ]; then
    # shellcheck disable=SC2086
    set -- $notice
    if valid_asset "$1" "$2" "${3:-}" "$MAX_NOTICES_BYTES"; then
      download "$1" "$BASE/$1" "$STAGE/notices.md" "$2" 300
      check_file "$STAGE/notices.md" "$2" "$3" || die "$EXIT_UNVERIFIED" hash_bad "$1"
      have_notices=1
    fi
  fi

  # 4b. The desktop app [proposta, Phase 13 P7]: the archive of the manifest, checked like the
  # executable, looked into before anything is taken out of it, and taken out into the stage. A
  # release with no app for this platform is not an error: only `ot` is installed, and it says so.
  have_desktop=0
  if [ "$DESKTOP" = no ]; then
    say desktop_off
  else
    app=$(find_asset "$MANIFEST" "$PLATFORM" desktop '')
    if [ -z "$app" ]; then
      warn desktop_none "$PLATFORM"
    else
      # shellcheck disable=SC2086
      set -- $app
      valid_asset "$1" "$2" "${3:-}" "$MAX_DESKTOP_BYTES" || die "$EXIT_UNVERIFIED" manifest_bad "$PLATFORM"
      download "$1" "$BASE/$1" "$STAGE/desktop.tar.gz" "$2" 1800
      check_file "$STAGE/desktop.tar.gz" "$2" "$3" || die "$EXIT_UNVERIFIED" hash_bad "$1"
      desktop_archive_safe "$STAGE/desktop.tar.gz" || die "$EXIT_UNVERIFIED" desktop_unsafe "$1"
      mkdir "$STAGE/desktop"
      tar -xzf "$STAGE/desktop.tar.gz" -C "$STAGE/desktop" 2>/dev/null || die "$EXIT_FAILED" desktop_extract_failed "$1"
      desktop_exe=$(desktop_exe_rel "$PLATFORM")
      if [ ! -f "$STAGE/desktop/$desktop_exe" ] || [ ! -x "$STAGE/desktop/$desktop_exe" ]; then
        die "$EXIT_UNVERIFIED" desktop_bad "$1" "$desktop_exe"
      fi
      rm -f "$STAGE/desktop.tar.gz"
      have_desktop=1
    fi
  fi

  # 4c. The web interface [proposta, Phase 13 P7b; N463]: the archive of the manifest, checked and
  # looked into like the app, and taken out into the stage. The daemon serves it from the folder `web/`
  # beside the executable. A release with no web for this platform (one from before the release carried
  # it) is not an error: ot is installed and it says so.
  have_web=0
  webfound=$(find_asset "$MANIFEST" "$PLATFORM" web '')
  if [ -z "$webfound" ]; then
    warn web_none "$PLATFORM"
  else
    # shellcheck disable=SC2086
    set -- $webfound
    valid_asset "$1" "$2" "${3:-}" "$MAX_WEB_BYTES" || die "$EXIT_UNVERIFIED" manifest_bad "$PLATFORM"
    download "$1" "$BASE/$1" "$STAGE/web.tar.gz" "$2" 600
    check_file "$STAGE/web.tar.gz" "$2" "$3" || die "$EXIT_UNVERIFIED" hash_bad "$1"
    desktop_archive_safe "$STAGE/web.tar.gz" || die "$EXIT_UNVERIFIED" web_unsafe "$1"
    mkdir "$STAGE/web"
    tar -xzf "$STAGE/web.tar.gz" -C "$STAGE/web" 2>/dev/null || die "$EXIT_FAILED" web_extract_failed "$1"
    [ -f "$STAGE/web/index.html" ] || die "$EXIT_UNVERIFIED" web_bad "$1"
    rm -f "$STAGE/web.tar.gz"
    have_web=1
  fi

  # 5. It has to run here, and say its version.
  installed_version=$("$STAGE/otheater" --version 2>/dev/null | head -n 1) || installed_version=''
  [ -n "$installed_version" ] || die "$EXIT_FAILED" exe_wont_run

  # 6. Install: one rename over the old file. A daemon from a previous install is asked to stop first.
  if [ "$had_previous" = 1 ] && [ "$SERVICE" != off ]; then
    "$EXE" service stop >/dev/null 2>&1 || true
  fi
  mv -f "$STAGE/otheater" "$EXE"
  say installed_exe "$EXE" "$version"
  if [ "$have_notices" = 1 ]; then
    mv -f "$STAGE/notices.md" "$APP_DIR/THIRD_PARTY_NOTICES.md"
    say installed_notices "$APP_DIR/THIRD_PARTY_NOTICES.md"
  fi
  if [ "$have_desktop" = 1 ]; then
    # The old app goes first, then the new one is one rename (the copies of the updater stay, like
    # previous/otheater).
    desktop_remove "$BIN_DIR" replace
    mv "$STAGE/desktop" "$BIN_DIR/desktop"
    say desktop_installed "$BIN_DIR/desktop"
    desktop_integrate "$PLATFORM" "$BIN_DIR/desktop" "$EXE"
  elif [ "$DESKTOP" = no ]; then
    # --desktop no on top of an install that had the app: it leaves, with its entries.
    desktop_remove "$BIN_DIR" all
  fi
  if [ "$have_web" = 1 ]; then
    # The old web goes first, then the new one is one rename (the copies of the updater stay).
    web_remove "$BIN_DIR" replace
    mv "$STAGE/web" "$BIN_DIR/web"
    say web_installed "$BIN_DIR/web"
  fi
  rm -rf "$STAGE"
  STAGE=''

  # 7. The shortcut `ot`: only where nothing else is.
  link_note=0
  mkdir -p "$LINK_DIR"
  if [ ! -e "$LINK" ] && [ ! -L "$LINK" ]; then
    ln -s "$EXE" "$LINK"
    say link_ok "$LINK"
  elif [ -L "$LINK" ] && [ "$(readlink "$LINK")" = "$EXE" ]; then
    say link_ok "$LINK"
  else
    warn link_foreign "$LINK" "$EXE"
    link_note=1
  fi

  # 8. The vault of the secrets (N322), before the service starts the daemon that opens it.
  if [ "$VAULT" != keep ]; then
    "$EXE" vault use "$VAULT" || warn vault_failed "$EXE" "$VAULT"
  fi

  # 9. The ACP adapters (N321), before the daemon starts, so it finds them at once. A download that
  # fails is told and the install goes on: the adapters can be installed later.
  prefetch_ok=0
  if [ "$PREFETCH" = off ]; then
    say prefetch_off
  elif "$EXE" adapters install; then
    prefetch_ok=1
  else
    warn prefetch_failed "$EXE"
  fi

  # 10. The service (P3; P5 for the no-login mode).
  service_rc=0
  seal_todo=0
  case $SERVICE in
    off) say service_off ;;
    boot) install_boot_service ;;
    logon)
      "$EXE" service install --autostart logon || service_rc=$?
      [ "$service_rc" = 0 ] || warn service_failed "$EXE"
      ;;
    *)
      "$EXE" service install || service_rc=$?
      [ "$service_rc" = 0 ] || warn service_failed "$EXE"
      ;;
  esac

  # 11. What is left.
  say done_title
  todo=0
  if [ "$link_note" = 0 ]; then
    case ":$PATH:" in
      *":$LINK_DIR:"*) ;;
      *)
        say todo_path "$LINK_DIR" "$LINK_DIR"
        todo=1
        ;;
    esac
  fi
  if [ "$prefetch_ok" = 0 ]; then
    for adapter in claude-agent-acp codex-acp; do
      if ! command -v "$adapter" >/dev/null 2>&1; then
        say todo_acp "$adapter"
        todo=1
      fi
    done
    say todo_adapters "$EXE"
    todo=1
  fi
  for client in claude codex opencode; do
    if ! command -v "$client" >/dev/null 2>&1; then
      say todo_client "$client"
      todo=1
    fi
  done
  if [ "$had_previous" = 1 ] && [ "$SERVICE" != off ]; then
    say todo_restart
    todo=1
  fi
  if [ "$seal_todo" = 1 ]; then
    say todo_seal "$EXE" "$EXE" "$EXE"
    todo=1
  fi
  [ "$todo" = 1 ] || say todo_none
  say data_kept "$(data_dir_of "$UNAME_S")"
  if [ "$service_rc" != 0 ]; then return "$EXIT_SERVICE"; fi
  return 0
}

# ---------------------------------------------------------------------------------------------
# The desktop app (Phase 13, P7; [proposta]): the folder `desktop/` beside the executable, where the
# updater of P8 looks for it (apply/layout.ts), and the integration with the desktop of the user.

DESKTOP_MARK='Written by the OTheater installer'

# desktop_exe_rel PLATFORM: the executable of the app, relative to its folder (the packager's names:
# packages/desktop/scripts/package.mjs, tools/release/src/desktop.ts).
desktop_exe_rel() {
  case $1 in
    darwin-*) echo 'OTheater.app/Contents/MacOS/OTheater' ;;
    *) echo otheater ;;
  esac
}

# desktop_archive_safe FILE: succeeds when every entry of the tar.gz is a file, a folder or a relative
# link that only goes down: the same rules as the extractor of the updater
# (packages/daemon/src/updates/apply/archive.ts). The archive is already checked by its SHA-256 (the
# manifest is signed); this is the second lock, before anything is taken out of it.
desktop_archive_safe() {
  das_names=$(tar -tzf "$1" 2>/dev/null) || return 1
  [ -n "$das_names" ] || return 1
  if printf '%s\n' "$das_names" | grep -Eq '(^/|^[A-Za-z]:|\\|(^|/)\.\.(/|$))'; then return 1; fi
  das_long=$(tar -tvzf "$1" 2>/dev/null) || return 1
  # Only regular files (-), folders (d) and symbolic links (l): no hard link, device, pipe or socket.
  if printf '%s\n' "$das_long" | grep -Eq '^[^-dl]'; then return 1; fi
  das_targets=$(printf '%s\n' "$das_long" | sed -n 's/^l.* -> //p')
  if [ -n "$das_targets" ]; then
    if printf '%s\n' "$das_targets" | grep -Eq '(^$|^/|^[A-Za-z]:|\\|(^|/)\.\.(/|$))'; then return 1; fi
  fi
  return 0
}

# desktop_safe_path PATH: succeeds when PATH can go inside the quotes of an Exec= line.
desktop_safe_path() {
  case $1 in
    *'"'* | *'$'* | *'`'* | *\\* | *'%'* | *"$NL"*) return 1 ;;
  esac
  return 0
}

# desktop_entry_file: the applications-menu entry of the app (Linux).
desktop_entry_file() {
  case ${XDG_DATA_HOME:-} in
    /*) echo "$XDG_DATA_HOME/applications/otheater.desktop" ;;
    *) echo "$HOME/.local/share/applications/otheater.desktop" ;;
  esac
}

# desktop_integrate PLATFORM DIR EXE: DIR is the folder of the app, EXE the `ot` executable.
#
# The resolver of the app (packages/desktop/src/core/ot-resolver.ts) finds the `otheater` of this
# installer (N303) next to the folder desktop/, also after the updater of P8 replaces that folder.
# The entry of Linux still sets OT_DESKTOP_OT, the first thing the resolver reads, and on macOS a
# link Contents/Resources/bin/ot is made here; both only make the choice explicit.
desktop_integrate() {
  case $1 in
    darwin-*) desktop_integrate_darwin "$2" "$3" ;;
    *) desktop_integrate_linux "$2/$(desktop_exe_rel "$1")" "$3" ;;
  esac
}

# desktop_integrate_linux APP_EXE EXE: the .desktop file with the otheater:// scheme, and the
# default handler of the scheme when `xdg-mime` exists. Nothing here needs more than HOME.
desktop_integrate_linux() {
  dil_file=$(desktop_entry_file)
  if ! desktop_safe_path "$1" || ! desktop_safe_path "$2"; then
    warn desktop_entry_skipped "$dil_file"
    return 0
  fi
  if [ -e "$dil_file" ] || [ -L "$dil_file" ]; then
    if [ -L "$dil_file" ] || ! grep -q "$DESKTOP_MARK" "$dil_file" 2>/dev/null; then
      warn desktop_link_foreign "$dil_file"
      return 0
    fi
  fi
  mkdir -p "${dil_file%/*}"
  dil_tmp="$dil_file.tmp.$$"
  {
    printf '%s\n' "# $DESKTOP_MARK; install.sh --uninstall removes it."
    printf '%s\n' '[Desktop Entry]'
    printf '%s\n' 'Type=Application'
    printf '%s\n' 'Version=1.0'
    printf '%s\n' 'Name=OTheater'
    printf '%s\n' 'Comment=Orchestration Theater'
    printf '%s\n' "Exec=env \"OT_DESKTOP_OT=$2\" \"$1\" %u"
    printf '%s\n' 'Terminal=false'
    printf '%s\n' 'Categories=Development;'
    printf '%s\n' 'MimeType=x-scheme-handler/otheater;'
  } >"$dil_tmp"
  mv -f "$dil_tmp" "$dil_file"
  say desktop_entry "$dil_file"
  if command -v xdg-mime >/dev/null 2>&1; then
    xdg-mime default otheater.desktop x-scheme-handler/otheater >/dev/null 2>&1 || warn desktop_mime_failed
  fi
}

# desktop_integrate_darwin DIR EXE: the link of `ot` inside the .app, and the link of the .app in
# ~/Applications (the scheme is in the Info.plist the packager wrote; no code signing, N247).
desktop_integrate_darwin() {
  did_app="$1/OTheater.app"
  mkdir -p "$did_app/Contents/Resources/bin"
  ln -sf "$2" "$did_app/Contents/Resources/bin/ot"
  did_dir="$HOME/Applications"
  did_link="$did_dir/OTheater.app"
  mkdir -p "$did_dir"
  if [ ! -e "$did_link" ] && [ ! -L "$did_link" ]; then
    ln -s "$did_app" "$did_link"
    say desktop_link_ok "$did_link"
  elif [ -L "$did_link" ] && [ "$(readlink "$did_link")" = "$did_app" ]; then
    say desktop_link_ok "$did_link"
  else
    warn desktop_link_foreign "$did_link"
    return 0
  fi
  # Tells the Launch Services about the app, so the scheme is known at once [N]; a failure is no matter.
  did_lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
  if [ -x "$did_lsregister" ]; then "$did_lsregister" -f "$did_app" >/dev/null 2>&1 || true; fi
}

# desktop_remove BIN MODE: replace removes only BIN/desktop (the new app comes in its place); all
# also removes the copies of the updater (previous/desktop, staging/desktop), the menu entry and the
# link of ~/Applications, but only what this installer wrote. A link is removed, never entered.
desktop_remove() {
  dr_bin=$1
  if [ -e "$dr_bin/desktop" ] || [ -L "$dr_bin/desktop" ]; then
    rm -rf "$dr_bin/desktop"
    [ "$2" = all ] && say removed "$dr_bin/desktop"
  fi
  [ "$2" = all ] || return 0
  for dr_dir in previous staging; do
    [ -L "$dr_bin/$dr_dir" ] && continue
    if [ -e "$dr_bin/$dr_dir/desktop" ] || [ -L "$dr_bin/$dr_dir/desktop" ]; then
      rm -rf "$dr_bin/$dr_dir/desktop"
      say removed "$dr_bin/$dr_dir/desktop"
    fi
  done
  dr_file=$(desktop_entry_file)
  if [ -f "$dr_file" ] && [ ! -L "$dr_file" ] && grep -q "$DESKTOP_MARK" "$dr_file" 2>/dev/null; then
    rm -f "$dr_file"
    say removed "$dr_file"
  fi
  dr_link="$HOME/Applications/OTheater.app"
  if [ -L "$dr_link" ] && [ "$(readlink "$dr_link")" = "$dr_bin/desktop/OTheater.app" ]; then
    rm -f "$dr_link"
    say removed "$dr_link"
  fi
  return 0
}

# web_remove BIN MODE: replace removes only BIN/web (the new web comes in its place); all also removes the
# copies of the updater (previous/web, staging/web). Phase 13, P7b [proposta]. A link is removed, never entered.
web_remove() {
  wr_bin=$1
  if [ -e "$wr_bin/web" ] || [ -L "$wr_bin/web" ]; then
    rm -rf "$wr_bin/web"
    [ "$2" = all ] && say removed "$wr_bin/web"
  fi
  [ "$2" = all ] || return 0
  for wr_dir in previous staging; do
    [ -L "$wr_bin/$wr_dir" ] && continue
    if [ -e "$wr_bin/$wr_dir/web" ] || [ -L "$wr_bin/$wr_dir/web" ]; then
      rm -rf "$wr_bin/$wr_dir/web"
      say removed "$wr_bin/$wr_dir/web"
    fi
  done
  return 0
}

# ---------------------------------------------------------------------------------------------
# Uninstall.

# purge_refusal DIR: succeeds (prints nothing) when DIR may be deleted as a data folder, the same
# rules as `ot uninstall --purge-data` [proposta]: not the root, not the HOME nor a folder above it,
# and it holds one of config.yaml, store.sqlite or daemon-id.
may_purge() {
  case $1 in
    /*) ;;
    *) return 1 ;;
  esac
  case $1 in
    */.. | */../* | */. | */./*) return 1 ;;
  esac
  mp_dir=$1
  while [ "$mp_dir" != / ] && [ "${mp_dir%/}" != "$mp_dir" ]; do mp_dir=${mp_dir%/}; done
  [ -n "$mp_dir" ] && [ "$mp_dir" != / ] || return 1
  case "${HOME%/}/" in
    "$mp_dir"/*) return 1 ;;
  esac
  [ -d "$mp_dir" ] || return 1
  [ -e "$mp_dir/config.yaml" ] || [ -e "$mp_dir/store.sqlite" ] || [ -e "$mp_dir/daemon-id" ]
}

# confirm_purge QUESTION: yes with --yes; otherwise asks on the terminal (also when the script comes
# from a pipe), and with no terminal it refuses.
confirm_purge() {
  [ "$YES" = 1 ] && return 0
  if [ -t 0 ]; then
    # shellcheck disable=SC2059 # the format is one of ours, from fmt
    printf "$(fmt purge_confirm)" "$1" >&2
    read -r cp_answer || cp_answer=''
  elif (: </dev/tty) 2>/dev/null; then
    # shellcheck disable=SC2059 # the format is one of ours, from fmt
    printf "$(fmt purge_confirm)" "$1" >&2
    read -r cp_answer </dev/tty || cp_answer=''
  else
    warn purge_need_yes
    exit "$EXIT_USAGE"
  fi
  case $cp_answer in
    y | Y | yes | YES | s | S | sim | SIM) return 0 ;;
    *)
      say purge_cancelled
      exit "$EXIT_FAILED"
      ;;
  esac
}

# remove_update_leftovers BIN NAME: removes what the updates (the applier, Phase 10 P8) create beside
# the executable NAME in the folder BIN, by exact name and never by wildcard on a whole folder: the
# journal `update-state.json` (and its `update-state.json.<pid>.tmp` of a writer that was killed), the
# log `update-apply.log`, the copy of the old executable `previous/NAME` and the staged one
# `staging/NAME` with its two proofs. The names come from packages/daemon/src/updates/apply/layout.ts,
# journal.ts, trust.ts and main.ts: when the applier gets a file, it goes here, in
# installer/inno/otheater.iss ([UninstallDelete]) and in the check of tools/release/src/acceptance.ts. The
# folders of the desktop app (`desktop`, `previous/desktop`, `staging/desktop`) are `desktop_remove`'s and
# those of the web interface (`web`, `previous/web`, `staging/web`) are `web_remove`'s, which run before this. Then
# `previous` and `staging` go with `rmdir`, so a folder with anything else in it stays. A folder that
# is a link is not entered.
remove_update_leftovers() {
  rul_bin=$1
  rul_name=$2
  rul_dir=''
  for rul_rel in update-state.json update-apply.log \
    "previous/$rul_name" "staging/$rul_name" staging/manifest.json staging/manifest.json.sig; do
    case $rul_rel in
      */*)
        rul_dir=${rul_rel%/*}
        [ -L "$rul_bin/$rul_dir" ] && continue
        ;;
    esac
    if [ -f "$rul_bin/$rul_rel" ] || [ -L "$rul_bin/$rul_rel" ]; then
      rm -f "$rul_bin/$rul_rel"
      say removed "$rul_bin/$rul_rel"
    fi
  done
  for rul_tmp in "$rul_bin"/update-state.json.*.tmp; do
    [ -f "$rul_tmp" ] || continue
    rul_mid=${rul_tmp##*/update-state.json.}
    rul_mid=${rul_mid%.tmp}
    case $rul_mid in
      '' | *[!0-9]*) continue ;;
    esac
    rm -f "$rul_tmp"
    say removed "$rul_tmp"
  done
  for rul_dir in previous staging; do
    [ -L "$rul_bin/$rul_dir" ] || rmdir "$rul_bin/$rul_dir" 2>/dev/null || true
  done
}

# warn_left_behind DIR: names what is still in DIR (a folder the OTheater made) after the cleanup.
warn_left_behind() {
  wlb_list=''
  for wlb_item in "$1"/* "$1"/.[!.]* "$1"/..?*; do
    [ -e "$wlb_item" ] || [ -L "$wlb_item" ] || continue
    wlb_list="${wlb_list:+$wlb_list, }${wlb_item##*/}"
  done
  [ -n "$wlb_list" ] && warn left_behind "$1" "$wlb_list"
  return 0
}

do_uninstall() {
  UNAME_S=$(uname -s)
  APP_DIR=$(app_dir_of "$UNAME_S")
  BIN_DIR="$APP_DIR/bin"
  EXE="$BIN_DIR/otheater"
  LINK="$HOME/.local/bin/ot"
  DATA_DIR=$(data_dir_of "$UNAME_S")
  service_rc=0

  if [ "$PURGE" = 1 ]; then confirm_purge "$DATA_DIR"; fi

  found=0
  if [ -x "$EXE" ] || [ -e "$APP_DIR/THIRD_PARTY_NOTICES.md" ] || [ -L "$LINK" ] ||
    [ -e "$BIN_DIR/desktop" ] || [ -L "$BIN_DIR/desktop" ] ||
    [ -e "$BIN_DIR/web" ] || [ -L "$BIN_DIR/web" ]; then
    found=1
  fi
  [ "$found" = 1 ] || say uninstall_nothing "$APP_DIR"

  # The service first: `ot uninstall` stops the daemon and removes the definition, and keeps the data.
  if [ -x "$EXE" ] && [ "$SERVICE" != off ]; then
    "$EXE" uninstall || service_rc=$?
    [ "$service_rc" = 0 ] || warn uninstall_service_failed
  fi

  if [ -L "$LINK" ] && [ "$(readlink "$LINK")" = "$EXE" ]; then
    rm -f "$LINK"
    say removed "$LINK"
  fi
  if [ -e "$EXE" ] || [ -L "$EXE" ]; then
    rm -f "$EXE"
    say removed "$EXE"
  fi
  if [ -e "$APP_DIR/THIRD_PARTY_NOTICES.md" ]; then
    rm -f "$APP_DIR/THIRD_PARTY_NOTICES.md"
    say removed "$APP_DIR/THIRD_PARTY_NOTICES.md"
  fi
  rm -rf "$BIN_DIR"/.install.* 2>/dev/null || true
  # The desktop app (Phase 13, P7), its copies of the updater and its entries, before the rmdir of
  # previous/ and staging/ below.
  desktop_remove "$BIN_DIR" all
  # The web interface (Phase 13, P7b) and its copies of the updater, for the same reason.
  web_remove "$BIN_DIR" all
  # What the updates left beside the executable goes too (N303); the data (store, config, the files
  # of the user) is never in this list. A folder with a stranger's file in it stays, and says so.
  remove_update_leftovers "$BIN_DIR" "${EXE##*/}"
  if [ -d "$BIN_DIR" ] && ! rmdir "$BIN_DIR" 2>/dev/null; then warn_left_behind "$BIN_DIR"; fi
  rmdir "$APP_DIR" 2>/dev/null || true

  if [ "$PURGE" = 1 ]; then
    if may_purge "$DATA_DIR"; then
      rm -rf "$DATA_DIR"
      say purged "$DATA_DIR"
    else
      warn purge_refused "$DATA_DIR"
    fi
    say keyring_note
  else
    say uninstalled "$DATA_DIR"
  fi
  if [ "$service_rc" != 0 ]; then return "$EXIT_SERVICE"; fi
  return 0
}

# ---------------------------------------------------------------------------------------------
# The choices of the install (N322): asked on the terminal, unless a flag or a variable gave them.

# ask_line QUESTION: prints the question (stderr) and reads one line into ASK_ANSWER, from the
# terminal (also when the script comes from a pipe) or, with OT_INSTALL_ASK=stdin, from the input.
ask_line() {
  # shellcheck disable=SC2059 # the format is one of ours, from fmt
  printf "$(fmt "$1")" >&2
  if [ "$ASK" = stdin ]; then
    read -r ASK_ANSWER || ASK_ANSWER=''
  else
    read -r ASK_ANSWER </dev/tty || ASK_ANSWER=''
  fi
}

# ask_yes_no QUESTION: 0 for yes (also an empty answer), 1 for no; asks again on anything else.
ask_yes_no() {
  while :; do
    ask_line "$1"
    case $ASK_ANSWER in
      '' | y | Y | yes | YES | s | S | sim | SIM) return 0 ;;
      n | N | no | NO | nao | NAO | não | NÃO) return 1 ;;
      *) warn ask_again "$ASK_ANSWER" ;;
    esac
  done
}

ask_choices() {
  case $ASK in
    off) return 0 ;;
    stdin) ;;
    auto)
      # Only with a person in front: stderr is a terminal and the terminal can be read.
      [ -t 2 ] || return 0
      (: </dev/tty) 2>/dev/null || return 0
      ;;
  esac
  [ "$YES" = 0 ] || return 0
  [ -z "$VAULT" ] || [ -z "$SERVICE" ] || [ -z "$PREFETCH" ] || return 0
  say ask_title
  if [ -z "$VAULT" ]; then
    while [ -z "$VAULT" ]; do
      ask_line ask_vault
      case $ASK_ANSWER in
        '' | 1) VAULT=keep ;;
        2) VAULT=keyring ;;
        3) VAULT=encrypted-file ;;
        4) VAULT=auto ;;
        *) warn ask_again "$ASK_ANSWER" ;;
      esac
    done
  fi
  if [ -z "$SERVICE" ]; then
    if ask_yes_no ask_service; then SERVICE=auto; else SERVICE=off; fi
  fi
  if [ -z "$PREFETCH" ]; then
    if ask_yes_no ask_prefetch; then PREFETCH=auto; else PREFETCH=off; fi
  fi
}

# ---------------------------------------------------------------------------------------------

main() {
  UNINSTALL=0
  PURGE=0
  YES=0
  INSTALL_FLAG=''
  VAULT=${OT_INSTALL_VAULT:-}
  SERVICE=${OT_INSTALL_SERVICE:-}
  PREFETCH=${OT_INSTALL_PREFETCH:-}
  DESKTOP=${OT_INSTALL_DESKTOP:-}
  while [ "$#" -gt 0 ]; do
    case $1 in
      --uninstall) UNINSTALL=1 ;;
      --purge-data) PURGE=1 ;;
      --yes | -y) YES=1 ;;
      --vault=*)
        VAULT=${1#--vault=}
        INSTALL_FLAG=--vault
        ;;
      --vault)
        [ "$#" -gt 1 ] || die "$EXIT_USAGE" vault_needs_value
        shift
        VAULT=$1
        INSTALL_FLAG=--vault
        ;;
      --service=*)
        SERVICE=${1#--service=}
        INSTALL_FLAG=--service
        ;;
      --service)
        [ "$#" -gt 1 ] || die "$EXIT_USAGE" service_needs_value
        shift
        SERVICE=$1
        INSTALL_FLAG=--service
        ;;
      --no-service)
        SERVICE=off
        INSTALL_FLAG=--no-service
        ;;
      --no-prefetch)
        PREFETCH=off
        INSTALL_FLAG=--no-prefetch
        ;;
      --desktop=*)
        DESKTOP=${1#--desktop=}
        INSTALL_FLAG=--desktop
        ;;
      --desktop)
        [ "$#" -gt 1 ] || die "$EXIT_USAGE" desktop_needs_value
        shift
        DESKTOP=$1
        INSTALL_FLAG=--desktop
        ;;
      --help | -h)
        say usage
        return 0
        ;;
      *) die "$EXIT_USAGE" bad_arg "$1" ;;
    esac
    shift
  done
  if [ "$PURGE" = 1 ] && [ "$UNINSTALL" = 0 ]; then die "$EXIT_USAGE" purge_needs_uninstall; fi
  if [ "$UNINSTALL" = 1 ] && [ -n "$INSTALL_FLAG" ]; then die "$EXIT_USAGE" install_only "$INSTALL_FLAG"; fi

  CHANNEL=${OT_INSTALL_CHANNEL:-stable}
  case $CHANNEL in
    stable | beta) ;;
    *) die "$EXIT_USAGE" bad_channel "$CHANNEL" ;;
  esac
  case $SERVICE in
    '' | auto | logon | boot | off) ;;
    *) die "$EXIT_USAGE" bad_service "$SERVICE" ;;
  esac
  case $VAULT in
    '' | keep | keyring | encrypted-file | auto) ;;
    *) die "$EXIT_USAGE" bad_vault "$VAULT" ;;
  esac
  case $PREFETCH in
    '' | auto | off) ;;
    *) die "$EXIT_USAGE" bad_prefetch "$PREFETCH" ;;
  esac
  case $DESKTOP in
    '' | yes | no) ;;
    *) die "$EXIT_USAGE" bad_desktop "$DESKTOP" ;;
  esac
  ASK=${OT_INSTALL_ASK:-auto}
  case $ASK in
    auto | off | stdin) ;;
    *) die "$EXIT_USAGE" bad_ask "$ASK" ;;
  esac
  VERIFIER=${OT_INSTALL_VERIFIER:-auto}
  case $VERIFIER in
    auto | openssl | ssh-keygen | pinned) ;;
    *) die "$EXIT_USAGE" bad_verifier "$VERIFIER" ;;
  esac
  # A key or an openssl from the environment replaces what the check trusts: it needs the second
  # variable, so a stray one does not do it silently, and it always warns.
  if [ "$UNINSTALL" = 0 ] && { [ -n "${OT_INSTALL_PUBLIC_KEY_FILE:-}" ] || [ -n "${OT_INSTALL_OPENSSL:-}" ]; }; then
    [ "${OT_INSTALL_ALLOW_KEY_OVERRIDE:-}" = 1 ] || die "$EXIT_USAGE" override_needs_confirm
    if [ -n "${OT_INSTALL_PUBLIC_KEY_FILE:-}" ]; then warn key_env_warn; fi
    if [ -n "${OT_INSTALL_OPENSSL:-}" ]; then warn openssl_env_warn "$OT_INSTALL_OPENSSL"; fi
  fi
  case ${HOME:-} in
    /?*) ;;
    *) die "$EXIT_USAGE" no_home ;;
  esac
  [ "$(id -u)" != 0 ] || die "$EXIT_USAGE" is_root

  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  umask 022

  if [ "$UNINSTALL" = 1 ]; then
    SERVICE=${SERVICE:-auto}
    do_uninstall
  else
    ask_choices
    VAULT=${VAULT:-keep}
    SERVICE=${SERVICE:-auto}
    PREFETCH=${PREFETCH:-auto}
    DESKTOP=${DESKTOP:-yes}
    do_install
  fi
}

# OT_INSTALL_LIB=1 only defines the functions (the tests load the script this way).
if [ "${OT_INSTALL_LIB:-}" != 1 ]; then
  main "$@"
fi
