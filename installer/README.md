# Instaladores do OTheater

Fase 10, passo P5. Esta pasta tem o instalador de macOS e Linux. O de Windows (o setup.exe do Inno Setup, Fase 12, P23) fica em `installer/inno/`.

## install.sh (macOS e Linux)

```sh
curl -fsSL https://github.com/asantos43/orchestration-theater/releases/latest/download/install.sh | sh
```

[proposta] O endereço do `install.sh` nas Releases depende do passo P9 (nomes dos arquivos da release). Até lá, rode o script do repositório: `sh installer/install.sh`.

O que ele faz (tudo por usuário, sem `sudo`, sem escrever fora do HOME):

1. baixa só estes arquivos da release: `manifest.json`, `manifest.json.sig`, `manifest.json.sshsig` (a mesma assinatura no formato SSHSIG) e o executável da sua plataforma (`linux-x64` ou `darwin-arm64`; outras plataformas saem com erro);
2. confere a assinatura Ed25519 do manifesto ANTES de ler o conteúdo dele ou de rodar qualquer coisa baixada (ver "Modelo de confiança"), recusa um manifesto vencido (`expires`) e só então confere o tamanho e o SHA-256 do executável, que estão dentro do manifesto assinado;
3. instala o executável em `~/.local/share/otheater/bin/otheater` [proposta: a subpasta `bin/` separa o executável dos dados do daemon, que no Linux ficam na mesma pasta] e cria o link `~/.local/bin/ot`;
4. grava o cofre escolhido com `ot vault use <modo>` (a menos que seja `keep`) (N322);
5. baixa os adaptadores ACP com `ot adapters install` (a menos que `OT_INSTALL_PREFETCH=off`); uma falha só avisa (N321, N322);
6. registra o serviço de logon com `ot service install` (a menos que `OT_INSTALL_SERVICE=off`); com `--service boot`, o serviço sem login (ver "O serviço sem login");
7. instala a interface web (Fase 13, P7b) [proposta] (ver "A interface web"); se a release não tiver a web da sua plataforma, avisa e segue;
8. instala o app desktop (Fase 13, P7) [proposta], a menos que `--desktop no` (ver "O app desktop"); se a release não tiver o app da sua plataforma, avisa e só o `ot` fica;
9. diz o que falta: o `PATH`, os adaptadores ACP que não vieram e o `loginctl enable-linger` no Linux.

### As escolhas (N322)

Antes de baixar, com uma pessoa no terminal, o script pergunta três coisas, cada uma com o padrão marcado (Enter fica com ele):

- onde guardar os segredos: `keep` (o que já está configurado; numa instalação nova, o chaveiro), o chaveiro do sistema (`keyring`), um arquivo cifrado (`encrypted-file`) ou `auto` (o chaveiro, ou o arquivo quando não há chaveiro);
- se registra o serviço de logon (`[S/n]`);
- se baixa já os adaptadores ACP (`[S/n]`).

Uma escolha que precisasse de `sudo` viria marcada "(pede sudo)" na pergunta; hoje nenhuma precisa, e o título das perguntas diz isso. A pergunta é feita no `/dev/tty`, então funciona também com `curl ... | sh`. Sem terminal (stderr não é um terminal, ou não há `/dev/tty`), ou com `--yes`, nada é perguntado e valem os padrões. Uma escolha dada por opção ou variável não é perguntada. [proposta] Os nomes das opções e variáveis, o padrão `keep` e o download ligado por padrão.

Ele falha fechado: o que não confere é apagado, nada é instalado e o código de saída não é zero.

### Variáveis

| Variável                     | Valores                  | Padrão                                | Efeito                                                                                          |
| ---------------------------- | ------------------------ | ------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `OT_INSTALL_CHANNEL`         | `stable`, `beta`         | `stable`                              | Canal. O manifesto assinado precisa ser desse canal.                                            |
| `OT_INSTALL_SERVICE`         | `auto`, `logon`, `boot`, `off` | `auto`                          | `auto` registra o serviço de logon (mantém o `service.autostart` da configuração); `logon` também grava `service.autostart: logon`; `boot` [proposta] é o serviço sem login (abaixo); `off` só instala os arquivos. `--service <modo>` ganha da variável; `--no-service` é o mesmo que `off`. |
| `OT_INSTALL_VAULT_PASSWORD_FILE` | arquivo               | nenhum                                | Só com `boot` [proposta]: a primeira linha é a senha mestra do cofre `encrypted-file`, que o instalador sela. Nunca vai em argumento. Sem ele, a senha vem da entrada (`OT_INSTALL_ASK=stdin`) ou de uma pergunta no terminal, sem eco. |
| `OT_INSTALL_VAULT`           | `keep`, `keyring`, `encrypted-file`, `auto` | `keep`             | O cofre dos segredos (`adapters.vault`, por `ot vault use`); `keep` não muda nada. `--vault <modo>` ganha da variável. |
| `OT_INSTALL_PREFETCH`        | `auto`, `off`            | `auto`                                | `auto` baixa os adaptadores ACP (`ot adapters install`, do registro npm); `off` não. `--no-prefetch` é o mesmo que `off`. |
| `OT_INSTALL_DESKTOP`         | `yes`, `no`             | `yes` [proposta]                      | `yes` instala o app desktop (o arquivo `otheater-desktop-<versão>-<plataforma>.tar.gz` da release); `no` não instala e tira o que uma instalação anterior deixou. `--desktop <yes\|no>` ganha da variável. |
| `OT_INSTALL_ASK`             | `auto`, `off`, `stdin`   | `auto`                                | `auto` pergunta as escolhas quando há terminal; `off` não pergunta; `stdin` lê as respostas da entrada padrão (scripts e testes). |
| `OT_INSTALL_BASE_URL`        | `https://...` ou loopback | Releases do repositório               | Onde estão os arquivos (espelho ou teste). `http` só em loopback; sem usuário e senha na URL.   |
| `OT_INSTALL_VERIFIER`        | `auto`, `openssl`, `ssh-keygen`, `pinned` | `auto`               | Quem confere o manifesto. `auto` tenta `openssl`, depois `ssh-keygen`, depois `pinned`; com um nome, só esse. |
| `OT_INSTALL_OPENSSL`         | caminho                  | `openssl` do PATH                     | O openssl que confere Ed25519 (precisa ser o 3 ou mais; o LibreSSL do macOS não confere). Exige `OT_INSTALL_ALLOW_KEY_OVERRIDE=1`. |
| `OT_INSTALL_PUBLIC_KEY_FILE` | arquivo PEM ou linha `ssh-ed25519 ...` | a chave embutida no script | Só para testes e espelhos; imprime um aviso. Exige `OT_INSTALL_ALLOW_KEY_OVERRIDE=1`. |
| `OT_INSTALL_ALLOW_KEY_OVERRIDE` | `1`                   | desligado                             | Sem ele, o script para (código 2) se `OT_INSTALL_PUBLIC_KEY_FILE` ou `OT_INSTALL_OPENSSL` estiver definida, para que uma variável de ambiente vazada não troque a chave. |
| `OT_DATA_DIR`                | pasta                    | a pasta de dados do daemon            | Usada pelo `--uninstall --purge-data`.                                                          |

Todas são chaves de configuração do instalador com modos e padrão documentado (regra do projeto); não há outro padrão escondido no script.

### Argumentos

- `--uninstall`: para e remove o serviço (`ot uninstall`), apaga o executável e o link `ot` (só se for dele) e o que as atualizações deixaram ao lado dele em `bin/` (N303): `update-state.json` (e o `update-state.json.<pid>.tmp` de um escritor que morreu), `update-apply.log`, `previous/<exe>` e `staging/<exe>`, `staging/manifest.json` e `staging/manifest.json.sig`, um por um, pelo nome, nunca por curinga de pasta. Depois tira com `rmdir` as pastas que ficaram vazias (`previous/`, `staging/`, `bin/` e a pasta do app); uma pasta com um arquivo que não é do OTheater fica, com o arquivo, e o script avisa na saída. Os dados (store, configuração, arquivos do usuário) ficam.
- `--uninstall --purge-data`: apaga também a pasta de dados. Pergunta antes (`[y/N]`); sem terminal, exige `--yes`. Só apaga uma pasta que tenha `config.yaml`, `store.sqlite` ou `daemon-id`, e nunca a raiz nem o HOME. O chaveiro do sistema não é tocado.
- `--vault <modo>` (ou `--vault=<modo>`), `--service <auto|logon|boot|off>`, `--no-service`, `--no-prefetch`, `--desktop <yes|no>`: as escolhas da instalação sem perguntar (N322). Não valem com `--uninstall` (código 2).
- `--yes`: na instalação, não pergunta e fica com os padrões.
- `--help`.

### A interface web (Fase 13, P7b, N463) [proposta]

O arquivo `otheater-web-<versão>-<plataforma>.tar.gz` está no manifesto assinado (`kind: web`) e é conferido como o do app: SHA-256 e tamanho do manifesto, e a checagem das entradas antes de extrair (código 3 se alguma sair da pasta ou não for arquivo, pasta ou link relativo). A pasta vai para `~/.local/share/otheater/bin/web/`, ao lado do executável, onde o daemon a procura (`GET /`) e onde o atualizador (N73) a troca, e leva o `index.html`, os assets e o `THIRD_PARTY_NOTICES-web.md`. Não há chave para recusá-la: ela é parte do produto. Uma release sem web para a plataforma (anterior a este passo) só avisa, e o daemon responde ao navegador com um aviso até a próxima atualização. O `--uninstall` tira a pasta e as cópias do atualizador (`previous/web`, `staging/web`). [N] Só a CI (`dist-install-sh.yml`, com `OT_TEST_WEB_ARCHIVE`) instala o arquivo de verdade; nada disso rodou nesta máquina.

### O app desktop (Fase 13, P7) [proposta]

O arquivo do app está no manifesto assinado (`kind: desktop`) e é conferido como o executável: SHA-256 e tamanho do manifesto, e só então uma segunda checagem das entradas (só arquivos, pastas e links relativos que descem; qualquer outra coisa recusa a instalação com código 3, antes de extrair). A pasta vai para `~/.local/share/otheater/bin/desktop/`, o lugar onde o atualizador (P8) a procura, e é trocada de uma vez só numa atualização.

- **Linux:** além da pasta, cria `~/.local/share/applications/otheater.desktop` (o menu de aplicativos e o esquema `otheater://`, ligado com `xdg-mime default`; se o `xdg-mime` falhar, só avisa) e a `Exec` leva `env OT_DESKTOP_OT=<caminho do ot>`, porque o app procura o `ot` ao lado de si (`here/../ot`) e aqui o `ot` está em `bin/otheater`, uma pasta acima de `desktop/` com outro nome. [N] Uma alternativa sem essa variável seria um candidato a mais no `ot-resolver` do app (código do P5, fora deste passo) ou um lançador.
- **macOS:** o `OTheater.app` fica dentro da pasta `desktop/`, e `~/Applications/OTheater.app` é um link para ele, só se não existir ou se já for deste instalador (um `OTheater.app` de outra origem não é tocado; o script avisa). Dentro do `.app`, `Contents/Resources/bin/ot` é um link para o `ot` instalado, onde o app o procura. [N] O atualizador do P8 troca a pasta `desktop/` inteira e esse link se perde numa atualização; o app cai então no `PATH` (`~/.local/bin/ot`). [N] Não testado num macOS real: o comportamento do Launch Services (`lsregister`) com um `.app` por link e o registro do `otheater://` ainda precisam do dono.
- `--desktop no`, ou `--uninstall`, tira a pasta, a entrada `.desktop` e o link do macOS (só os que são deste instalador). O `xdg-mime default` não é desfeito (o `xdg-mime` não tem comando para isso; a entrada some e o sistema deixa de achá-la).
- O app não é assinado nem notarizado (Fase 10, N247): no macOS o Gatekeeper pode pedir uma confirmação na primeira abertura.

### O serviço sem login (Fase 10b, P5) [proposta]

`sh install.sh --service boot --vault encrypted-file` (ou `OT_INSTALL_SERVICE=boot`) faz o daemon subir quando o computador liga, sem ninguém conectado. A ordem:

1. `ot service install --autostart boot --config-only`: grava `service.autostart: boot` e para aí (sem elevar). Se falhar, o serviço não é registrado (código 4).
2. `ot vault seal --password-stdin`: sela a senha mestra do cofre `encrypted-file` pelo sistema (D13; `systemd-creds` no Linux, o Keychain do sistema no macOS). A senha vem de `OT_INSTALL_VAULT_PASSWORD_FILE`, da entrada padrão (`OT_INSTALL_ASK=stdin`) ou de uma pergunta no terminal, sem eco, e vai por um pipe: nunca em argumento nem em log. Com o cofre `keyring` não há o que selar.
3. `ot service install`: registra o serviço. É aqui que o administrador é pedido, pela porta de elevação do `ot` (`service.elevate`); o instalador não roda `sudo` por conta própria.

A ordem difere da do briefing (configurar, instalar, selar) porque o daemon precisa estar parado para o selo e porque, no Linux com o escopo de sistema, a unidade só leva a credencial se ela já existe.

Sem a senha (nenhuma das três fontes), o instalador **avisa e segue** com o código 0, e acrescenta ao "falta" no fim a linha do `ot vault seal`: o serviço sobe no boot, mas o cofre fica trancado até o selo. Se o serviço não foi registrado, o código é 4. As mensagens saem em português e em inglês, como as demais.

### Códigos de saída

| Código | Significado                                                                             |
| ------ | --------------------------------------------------------------------------------------- |
| 0      | Pronto.                                                                                 |
| 1      | Falhou: rede, sistema sem suporte, o executável não roda.                               |
| 2      | Uso errado (argumento, variável ou HOME inválidos; `--purge-data` sem confirmação).     |
| 3      | A release não conferiu (assinatura, nenhum verificador disponível, manifesto vencido, SHA-256, tamanho ou canal). Nada foi instalado. |
| 4      | Instalado, mas o passo do serviço falhou (o executável e o link ficam). Vale também para o `boot` quando `ot service install` não conseguiu registrar o serviço (por exemplo, sem `sudo`). |

### Modelo de confiança

- A chave pública Ed25519 vai dentro do script (o job de release do P9 troca as linhas `EMBEDDED_PUBLIC_KEY` e `EMBEDDED_SSH_KEY`; até lá são `PLACEHOLDER`). O manifesto é assinado pela chave privada do dono, que só existe como segredo da CI.
- O script nunca pede ao executável que acabou de baixar que confira a si mesmo (decisão N288, 2026-11-23; o modo `verify-release` do executável deixou de ser usado por ele). O manifesto é conferido, antes de o conteúdo ser lido, pelo primeiro destes que puder:
  1. `openssl` 3 ou mais (`pkeyutl -rawin`) com `manifest.json.sig` e a chave embutida;
  2. `ssh-keygen -Y verify` com `manifest.json.sshsig` (SSHSIG, namespace `otheater-release`) e a chave `ssh-ed25519` embutida; o macOS traz o `ssh-keygen` do OpenSSH, então ele cobre o caso do LibreSSL;
  3. o SHA-256 do manifesto fixado dentro do próprio script pelo job de release (`EMBEDDED_MANIFEST_SHA256`): vale só para o manifesto daquela release, e o script que a release publica já o traz.
  Se nenhum puder, nada é instalado (código 3). `OT_INSTALL_VERIFIER` escolhe um só. Alternativa para o macOS sem `ssh-keygen` recente: `brew install openssl@3` e `OT_INSTALL_OPENSSL=$(brew --prefix openssl@3)/bin/openssl OT_INSTALL_ALLOW_KEY_OVERRIDE=1`.
- O manifesto pode ter `expires` (campo opcional, gerado por `assemble` com a validade `manifestValidityDays` de `tools/release/release.config.json`, 365 dias [proposta]). O script recusa um manifesto vencido (código 3); um manifesto sem `expires` é aceito. O daemon aplica a mesma regra pela chave `updates.manifest_expiry` (`enforce`, `require` ou `off`).
- [N] Não confirmado: a presença do `openssl@3` do Homebrew nas imagens de macOS da CI. O teste usa-o só se existir; os outros verificadores rodam sempre.
- O canal `beta` no endereço padrão faz uma requisição a mais, à lista de releases, para achar a pré-versão mais recente.
- [N] O executável não tem assinatura de código da Apple nem da Microsoft (decisão de partida da Fase 10). No macOS o Gatekeeper pode reclamar de um binário baixado pelo navegador; o `curl | sh` não marca o arquivo como baixado, então em geral não reclama. Se reclamar: `xattr -d com.apple.quarantine ~/.local/share/otheater/bin/otheater`.

### Testes

- `packages/daemon/src/updates/install-sh.test.ts`: roda o script de verdade com HOME temporário, um servidor de releases em loopback e arquivos assinados por uma chave feita no teste. O `ot` é um falso que só registra as chamadas, então nenhum serviço é tocado. Cobre instalar, recusar assinatura ruim (e SHA, tamanho, canal), desinstalar e `--purge-data`.
- `packages/daemon/src/updates/install-sh-real.test.ts` e `.github/workflows/dist-install-sh.yml`: o mesmo com o executável único real e o serviço real, só na CI (`OT_TEST_REAL_SERVICE=1`, `CI=true`) em ubuntu e macOS. Um segundo teste cobre o app desktop real (`OT_TEST_DESKTOP_ARCHIVE`: o arquivo que a CI acabou de montar com o Electron; sem a variável o teste é pulado): instala, confere o executável e a entrada `.desktop` (Linux) ou o link em `~/Applications` (macOS), tira com `--desktop no` e com `--uninstall`. Um terceiro cobre o `--service boot`: pasta de dados de teste (`OT_DATA_DIR`), uma senha de teste num arquivo e o `sudo` sem senha do runner. O id do serviço é o do produto (`ot service install` não tem como trocá-lo), então esse teste exige um runner descartável e se recusa a rodar onde já há uma instalação. [N] Ainda não rodou na CI.
