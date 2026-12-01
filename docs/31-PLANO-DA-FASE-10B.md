# 31. Plano da Fase 10b

Versão 2, de 2026-11-30 (a versão 1, parcial, é de 2026-11-29). Este documento divide em passos a Fase 10b da [arquitetura](framework-ideas/arquitetura.md) (§10, "Fase 10b — Daemon sem login", e §5.21, "Máquina religada sem login"). O formato segue o do [docs/28](28-PLANO-DA-FASE-11C.md).

A Fase 11c terminou: os passos P0 a P18 do docs/28 estão na main, e o fechamento é a N353 [V: `git log`, PRs #447 a #475]. Ao abrir a 10b, o dono decidiu que a **Fase 9b vem antes**, como fase própria ([docs/30](30-PLANO-DA-FASE-9B.md)), porque o aceite da 10b roda uma tarefa agendada e o gatilho do sistema operacional, e o agendador da 9b não existe no código [V: leitura do código em 2026-11-29; N285 e N312]. Só a **medição (P1)** rodou antes, porque não dependia da 9b. A 9b fechou em 2026-11-30 (PRs #477 a #495, N364 a N371), e esta versão 2 reescreve os passos P2 a P6 com o resultado do P1 e as decisões N368 a N370 e N372 a N375.

Pela autorização do dono de 2026-11-29 ("Pode seguir com as proximas fases com a dispensa de OK para merge."; N354), os PRs desta fase mesclam com a CI verde e por squash, sem o ok do dono em cada PR. O PR deste plano também.

**Fase fechada em 2026-12-01.** Os passos P1 a P6c estão na main (#476 a #518). O aceite real (`dist-no-session.yml`, run 46647318181) passou nos três sistemas, e as propostas foram aceitas pelo dono (N382 a N384) [V].

**Regra central da fase:** desligar e religar a máquina sem ninguém fazer login não muda o que o OTheater faz. O daemon sobe, destranca os segredos sem ninguém digitar nada, reconcilia, roda o que estava na janela e notifica.
- Nunca se guarda segredo em texto claro (critério da §5.21, decidido em 2026-11-14, N21).
- Rodar sem login muda o instalador, o serviço e o adaptador do cofre, não o núcleo do daemon (§5.21). O P1 confirmou isso em parte: na CI, o daemon e o `fake-agent` subiram sem login nos três sistemas, com o cofre trancado [V]. Falta a fonte da senha do cofre (P3).

## Decisões do plano (2026-11-29 a 2026-12-01)

Foram tomadas pelo dono por múltipla escolha. Estão registradas no [docs/13](13-DECISOES-EM-ABERTO.md) (N354, N355, N368 a N370, N372 a N375 e N382 a N384) e na §12 da arquitetura (itens 17 e 40).

| D | N | Decisão |
|---|---|---|
| D1 | N354 | **A v1 continua esperando a autorização do dono.** A ordem no papel não muda (N310), e o trabalho segue na 9b e na 10b. Nenhum release é feito por agente. |
| D2 | N354 | **A 9b vem antes da 10b, como fase própria** (N312 mantida), no [docs/30](30-PLANO-DA-FASE-9B.md). A medição da 10b (P1) roda já. |
| D3 | N355 | **A medição é simulada e na CI.** No Linux do dono, os três clientes, já logados por ele, rodam num ambiente sem sessão, com modelo barato, sem ler credenciais e sem mudar o sistema. Na CI, o serviço sem login roda nos três sistemas com o `fake-agent`. No Windows, o dono roda um roteiro curto. |
| D4 | N355 | **O macOS é coberto só pela CI** (runner macOS), sem roteiro manual. |
| D5 | N355 | **O que exige administrador, o `ot service install` roda pedindo a senha** (polkit, `sudo`, UAC): `loginctl enable-linger` no Linux e o LaunchDaemon em `/Library/LaunchDaemons` no macOS. É a chave `service.elevate` (`run`, padrão escolhido pelo dono; ou `print`, que só imprime o comando). Nos testes, nada roda com administrador fora da CI. |
| D6 | N355 | **"A máquina religada" é provada por uma subida simulada na CI.** Depois de matar tudo, o serviço sobe sem sessão nos três sistemas (Linux: `linger` e o gerenciador de usuário sem login; Windows: a tarefa sem sessão interativa; macOS: o LaunchDaemon). O reinício real fica num roteiro opcional (no Linux do dono ou numa VM), sem download agora (N304). |
| D7 | N355 | **A notificação entra pela porta oficial `Notifier` e por eventos `notification.*`** entregues aos plugins que declaram a capacidade. Ela é feita na 9b (docs/30), que já tem as notificações no escopo, e a 10b só a usa. |
| D8 | N368 | **O cofre sem senha (§12, item 17):** `vault.unlock: service_credential` (padrão) ou `prompt`. A senha do `encrypted-file` chega por uma credencial do serviço: `systemd-creds` no Linux, DPAPI do usuário na tarefa S4U no Windows e Keychain do sistema no macOS. |
| D9 | N369 | **`service.windows_logon: s4u`** (padrão) ou `password`. |
| D10 | N370 | **`service.linux_scope: user_linger`** (padrão) ou `system`; **`service.macos_scope: launch_daemon`** (padrão, com `UserName`) ou `launch_agent`. |
| D11 | N372 | **Gatilho do SO no macOS sem login:** o LaunchDaemon sobe no boot (`RunAtLoad`, `KeepAlive`) e o croner do próprio daemon dispara as agendas. Com `macos_scope: launch_daemon`, o `schedule.os_trigger` vira `off` e grava um `daemon.notice`. Acordar a máquina (`pmset`) continua fora do produto. |
| D12 | N373 | **Perfis de assinatura sem login:** sem restrição. A chave `service.unattended_subscriptions` tem padrão `allow`, escolhido pelo dono; a recomendação era `require_ack`. Os modos `require_ack` e `api_only` ficam disponíveis. A §4 do [spike](../spikes/no-session/README.md) traz as fontes e as datas. |
| D13 | N374 | **A credencial do serviço nasce na instalação:** o `ot service install` em modo `boot` pede uma vez a senha do `encrypted-file` (no terminal ou na página do MSI) e a sela. A senha continua sendo a do dono. A manutenção é feita pelo `ot vault seal`. |
| D14 | N375 | **Divisão:** um núcleo e um passo por sistema. O serviço (P2, depois P2a a P2c) e o cofre (P3, depois P3a a P3c) andam em paralelo por sistema. |
| D15 | N382 | **As escolhas [proposta] dos passos foram aceitas** (2026-12-01), em três lotes: as do P2 ao P3c, as do P4 e do P5 e as do P6a e do P6b. |
| D16 | N383 | **O id do serviço não vira chave** (2026-12-01): o produto usa `otheater-daemon` (§5.1), e o id de teste fica só no driver do aceite. |
| D17 | N384 | **As propostas do P6c aceitas** (2026-12-01): `project` no aviso da agenda, a desinstalação conferida no escopo da instalação, saída com código 2 sem launcher, `notifications` e `limits` no `result.json` e o launcher compilado só no job do Windows. |

## Ponto de partida

Lido no código em 2026-11-29 [V]:
- **Serviço.** Só existe o serviço "de logon" (`packages/daemon/src/service/types.ts`). As chaves são `service.restart`, `service.autostart` (`logon` ou `manual`) e `service.console`. O daemon do serviço sobe com `--non-interactive` e nunca pede senha.
  - Linux: unit do `systemd --user` com `WantedBy=default.target`, sem `loginctl enable-linger` (`systemd.ts`); o aviso `service.lingerNote` diz isso ao usuário.
  - Windows: tarefa com `LogonTrigger`, `LogonType=InteractiveToken` e `LeastPrivilege` (`windows-task.ts`), sem "executar estando o usuário conectado ou não" e sem `WakeToRun`.
  - macOS: LaunchAgent em `~/Library/LaunchAgents`, carregado em `gui/<uid>` (`launchd.ts`), sem LaunchDaemon nem `UserName`.
  - O `dist-service.yml` instala e remove o serviço de verdade nos três runners. No Ubuntu, ele já liga o `linger` só para o runner ter um bus; não testa a falta de login.
- **Cofres.** `adapters.vault`: `keyring` (padrão), `encrypted-file` ou `auto`.
  - O `vault-keyring` usa o Keychain, o Secret Service ou o Credential Manager. No Linux, `linuxStore: auto` usa o keyring do kernel, que não precisa de sessão mas some no reinício.
  - O `vault-file` só destranca pela senha digitada no terminal. Com `--non-interactive`, o serviço sempre sobe com ele trancado e registra `daemon.notice` `vault_locked`.
  - Não há nada de DPAPI, TPM, `systemd-creds` nem `LoadCredential`.
- **Reconciliação e aviso.** A reconciliação na subida existe (`recovery/reconcile.ts`), e o aviso no chat também (`recovery/notice.ts`, chave `recovery.notice`).
- **Agendador, gatilho do SO, manter acordada e notificação por plugin:** não existem. Ficam na 9b (docs/30).

## Passos

| Passo | Título | Onda | Depende de | Pode correr junto com | Estado |
|---|---|---|---|---|---|
| P0 | Plano e decisões (versão 1) | — | nada | P1 | feito (#476) |
| P0b | Plano versão 2 (este documento) | — | 9b, P1 | nada | feito (#496) |
| P1 | Medição (D3, D4): os clientes e os cofres sem sessão, no Linux do dono, na CI dos três sistemas e no roteiro do Windows | — | P0 | a 9b inteira | feito (#486; o roteiro do Windows espera o dono) |
| P2 | Núcleo do serviço sem login: chaves, tipos, a porta de elevação, os eventos e a detecção de "sem sessão" | A | P0b | P2d | feito (#497) |
| P2a | Linux: `user_linger` e `system` | B | P2 | P2b, P2c, P2d, P3 | feito (#505) |
| P2b | Windows: a tarefa de boot com `s4u` ou `password` | B | P2 | P2a, P2c, P2d, P3 | feito (#500) |
| P2c | macOS: o LaunchDaemon com `UserName` | B | P2 | P2a, P2b, P2d, P3 | feito (#508) |
| P2d | O aviso de login expirando do Claude Code vira `daemon.notice` | A | P0b | P2, P2a a P2c, P3 | feito (#498) |
| P3 | Núcleo do cofre sem senha: `vault.unlock`, a fonte da senha, `ot vault seal` e `vault.unlocked` | B | P2 | P2a a P2d | feito (#501) |
| P3a | Credencial do serviço no Linux (`systemd-creds`) | C | P2a, P3 | P3b, P3c, P4 | feito (#510) |
| P3b | Credencial do serviço no Windows (DPAPI na S4U) | C | P2b, P3 | P3a, P3c, P4 | feito (#513) |
| P3c | Credencial do serviço no macOS (Keychain do sistema) | C | P2c, P3 | P3a, P3b, P4 | feito (#514) |
| P4 | Os gatilhos do SO da 9b sem o usuário conectado (e o `off` do D11) | C | P2a a P2c | P3a a P3c | feito (#512) |
| P5 | Instalador: `install.sh`, a propriedade do MSI e o [docs/22](22-INSTALACAO.md) | D | P3a a P3c, P4 | nada | feito (#515) |
| P6 | Aceite da fase (D6): a subida simulada na CI nos três sistemas, o caso do caos (P6a) e o roteiro opcional do reinício real | E | P1 a P5 | nada | feito (P6a #516, P6b #517, P6c #518; o aceite está em [phase10b-acceptance](reference/phase10b-acceptance.md)) |

**Ondas.** A: P2 e P2d. B: P2a, P2b, P2c e P3, que partem da main depois do P2. C: P3a, P3b, P3c e P4. D: P5. E: P6. Cada passo parte da main, com arquivos próprios. Os passos de um sistema só não mexem nos arquivos dos outros: o serviço fica em `systemd.ts`, `windows-task.ts` e `launchd.ts`, e a credencial em um arquivo por sistema.

## Critério de aceite

O da arquitetura (§10): a máquina religada depois de uma queda de luz, sem ninguém fazer login, roda a tarefa agendada que estava na janela, retoma as peças pela reconciliação e notifica pelo chat e pelo plugin de notificação. Pela D6, "religada" é a subida simulada na CI, nos três sistemas.

## Chaves de configuração

Todas **[proposta]**, salvo as que as decisões já fixaram. O padrão vem primeiro.

| Chave | Modos ou valores (padrão primeiro) | Passo | Origem |
|---|---|---|---|
| `service.autostart` | `logon`, `boot`, `manual` (acrescenta `boot`) | P2 | [proposta] |
| `service.elevate` | `run`, `print` | P2 | D5 (padrão do dono) |
| `service.windows_logon` | `s4u`, `password` | P2, P2b | N369 (dono, 2026-11-30) |
| `service.linux_scope` | `user_linger`, `system` | P2, P2a | N370 (dono, 2026-11-30) |
| `service.macos_scope` | `launch_daemon` (com `UserName`), `launch_agent` | P2, P2c | N370 (dono, 2026-11-30) |
| `service.unattended_subscriptions` | `allow`, `require_ack`, `api_only` | P2 | N373 (padrão do dono, 2026-11-30) |
| `vault.unlock` | `service_credential` (`systemd-creds`, DPAPI na S4U, Keychain do sistema), `prompt` | P3, P3a a P3c | N368, §12 item 17 (dono, 2026-11-30) |
| `vault.seal_key` | `auto` (padrão), `user`, `host` **[proposta]** | P3a | qual chave o `systemd-creds` usa para selar a senha: `auto` usa a do host com `service.autostart: boot` e `service.linux_scope: system`, senão a do usuário |
| `vault.blob_acl` | `user_only` (padrão), `inherit` **[proposta]** | P3b | quem lê o arquivo do blob DPAPI no Windows: `user_only` troca o DACL inteiro do arquivo por uma única entrada, a do usuário (pelo SID) com controle total e sem herança; `inherit` mantém os da pasta de dados (a saída se a troca falhar) |
| `vault.keychain_access` | `security_tool` (padrão), `any` **[proposta]** | P3c | quem lê a senha do Keychain do sistema sem aviso: só o `/usr/bin/security` (`-T`) ou qualquer programa (`-A`) |
| `notices.client_login_expiring` | `event`, `off` | P2d | [proposta] (o padrão `event` segue a ordem de que o que só vai ao log vira evento) |

## Eventos

**[proposta]**, no catálogo do protocolo:
- `service.elevation_requested` e `service.elevation_failed`, quando o `ot service install` pede administrador e quando isso falha ou é negado;
- `daemon.notice` com o `kind` novo `no_session`, quando o daemon sobe sem sessão de usuário (para hooks e plugins). O payload do `daemon.notice` é `{kind, subject, detail}` e não tem `reason` [V: `packages/protocol/src/notice-events.ts`];
- `daemon.notice` com o `kind` `os_trigger_off`, quando o D11 ou o P4 desligam o gatilho do SO;
- `daemon.notice` com o `kind` `client_warning` que já existe (N69, P24), `subject` com o id do cliente e `detail` `login_expiring: <data>` (P2d), sem nenhum dado da conta. Na versão 2 do plano era um `kind` próprio; o P2d usou o caminho que já existe para não colidir com o P2 em `notice-events.ts` [proposta];
- `vault.unlocked`, com o mecanismo usado (`service_credential` com o nome do mecanismo, ou `prompt`), sem nenhum dado secreto;
- `daemon.notice` com o `kind` `vault_credential_missing` ou `vault_credential_failed`, quando a credencial do serviço não existe ou não abre, antes de o daemon cair no `vault_locked` que já existe.

## Detalhe dos passos

### P1. Medição (D3, D4)

**Arquivos:** `spikes/no-session/` (novo), com os scripts e o relatório no próprio spike (`README.md`); um workflow de medição na CI **[proposta]**, `.github/workflows/spike-no-session.yml`, só por `workflow_dispatch`; o resumo na N355 do docs/13.

**O que mede [N, nada medido ainda]:**
1. **Os clientes no Linux do dono, sem sessão.** O Claude Code, o Codex e o OpenCode, já logados pelo dono, recebem um prompt curto, com modelo barato e `timeout`, em dois ambientes:
   - o normal, como controle;
   - um sem sessão: `env -i` só com `HOME`, `PATH`, `USER` e `LANG`, sem `DBUS_SESSION_BUS_ADDRESS`, `XDG_RUNTIME_DIR`, `DISPLAY` e `WAYLAND_DISPLAY`, e com `setsid`, fora do terminal.
   O relatório diz, por cliente, se autenticou e respondeu, e o texto do erro quando não. Ele não diz onde cada cliente guarda o login olhando arquivos: o spike **não lê credenciais**, e o que se sabe disso vem da documentação de cada cliente, citada com a data [S].
2. **Os cofres no mesmo ambiente sem sessão:** `keyring` (Secret Service e `linuxStore: auto`) e `encrypted-file`, com um segredo de teste num perfil de teste em pasta temporária.
3. **Na CI, nos três sistemas, com o `fake-agent`:** o daemon como serviço sem login, num id de teste:
   - Ubuntu: `linger` ligado, as sessões encerradas, o gerenciador de usuário iniciado sem login; o daemon responde pelo socket?
   - Windows: uma tarefa "executar estando o usuário conectado ou não" com `S4U` (sem senha guardada), disparada por `schtasks /run`; o daemon sobe? A DPAPI do usuário funciona nesse logon?
   - macOS: um LaunchDaemon com `UserName` em `/Library/LaunchDaemons`, carregado com `sudo launchctl bootstrap system`; o daemon sobe? O Keychain do usuário abre sem sessão gráfica?
   - em cada um, os cofres disponíveis e os candidatos nativos (`systemd-creds`, DPAPI, Keychain do sistema), só com segredos de teste.
4. **No Windows do dono, um roteiro curto** (ele roda; nada é instalado por agente): uma tarefa de teste "executar estando o usuário conectado ou não" que chama cada cliente com um prompt curto e grava a saída num arquivo; depois ele apaga a tarefa.
5. **Os termos de uso:** se rodar o cliente de assinatura sem ninguém olhando, como serviço, é permitido por cada provedor. A fonte e a data são citadas; sem fonte, fica [N].

**Regras:** rodadas reais baratas, autorizadas sem ok por rodada. Antes, conferir memória e disco. Todo comando com `timeout`. O spike não lê credenciais, não faz login pelo dono, não liga `linger` nem instala serviço na máquina do dono e não usa o chaveiro real (os testes de cofre usam um perfil de teste em pasta temporária; o Secret Service é só sondado, sem gravar nada).

**Aceite:** a tabela cliente × sistema × ambiente e a tabela cofre × sistema, cada célula com [V] ou [N]; a proposta do adaptador do cofre e do `service.windows_logon`, levadas ao dono por múltipla escolha.

### P0b. Plano versão 2

Esta versão. Lê o código em 2026-11-30 [V] e escreve P2 a P6 com o resultado do P1 e as decisões D8 a D14.

**Ponto de partida, além do que a versão 1 já listava** [V, leitura do código em 2026-11-30]:
- `service.autostart` só aceita `logon` e `manual` (`config.ts`, `SERVICE_AUTOSTART_MODES`), e o bloco `service` é um `strictObject`. `ServiceSpec` (`service/types.ts`) não tem escopo nem elevação, e `ServiceStatus.note` já tem `no_session`.
- O `CommandRunner` do serviço só roda como o usuário atual. Não há `sudo`, `pkexec` nem UAC no código.
- O gatilho do SO da 9b (`scheduler/os-trigger/`) roda sempre no contexto do usuário: um timer `--user` com `WakeSystem` no Linux, uma tarefa com `InteractiveToken` e `WakeToRun` no Windows e um LaunchAgent em `gui/<uid>` no macOS. O comando é `<self> run --data-dir <dir> --non-interactive`.
- O `EncryptedFileVault.unlock(password)` aceita qualquer `Secret` (`packages/adapters/vault-file/src/vault.ts`). O que falta é a fonte: hoje a única é o `PasswordPrompt` do terminal (`daemon.ts`, `unlockVault`), e sem ele o daemon grava `daemon.notice` `vault_locked`.
- O spike deixou moldes para a CI (`spikes/no-session/ci/`): o `linger` com as sessões encerradas no Linux, a tarefa S4U com `schtasks /run` no Windows, o LaunchDaemon com `UserName` no macOS e o `service-probe.mjs`, que sobe o daemon real com `--non-interactive`.

### P2. Núcleo do serviço sem login

**Arquivos:** `packages/daemon/src/service/types.ts`, `service/elevate.ts` (novo), `service/command-runner.ts`, `commands/service.ts`, o bloco `service` de `config.ts`, `packages/protocol/src/events.ts` e `notice-events.ts`, os catálogos `locales/en` e `locales/pt-BR`, e o `daemon.ts`, só para a detecção de "sem sessão".

**O que faz:**
- **Chaves.** `service.autostart` ganha `boot`. As chaves novas são `service.elevate`, `service.windows_logon`, `service.linux_scope`, `service.macos_scope` e `service.unattended_subscriptions`, com os modos da tabela acima.
- **Tipos.** O `ServiceSpec` ganha o escopo e o logon. O `ServiceInstallNote` ganha o pedido de administrador.
- **Porta de elevação** `ServiceElevator`:
  - com `run`, roda o comando como administrador: `pkexec`, ou `sudo` com terminal, no Linux; `Start-Process -Verb RunAs` (UAC) no Windows; `sudo` com terminal, ou o pedido gráfico do `osascript`, no macOS. As formas exatas são **[proposta]**.
  - com `print`, imprime o comando e sai com o código do pedido.
  - grava `service.elevation_requested` antes e `service.elevation_failed` quando o pedido é negado ou falha.
  - um teste com um runner falso cobre os três sistemas. Nada roda com administrador fora da CI.
- **Sem sessão.** Na subida, o daemon descobre se há sessão de usuário (no Linux, `XDG_RUNTIME_DIR` e o bus; no Windows, o tipo de logon; no macOS, o domínio do launchd) e grava `daemon.notice` `no_session` **[proposta: os sinais]**.
- **`service.unattended_subscriptions`:**
  - com `allow` (padrão, D12), nada muda;
  - com `require_ack`, o install em modo `boot` pede o reconhecimento e o grava;
  - com `api_only`, o daemon sem sessão só escolhe perfis `api` e grava um `daemon.notice` quando pula um perfil de assinatura.

**Aceite:** os testes de unidade das chaves, da porta de elevação (`run` e `print`, aceito e negado) e da detecção de sessão; o `dist-service.yml` continua verde no modo `logon`.

### P2a. Linux

**Arquivos:** `service/systemd.ts` e o teste dele, `service/reference/` e o `dist-service.yml` (o job do Ubuntu).

**O que faz:**
- **`user_linger`.** O `ot service install` com `autostart: boot` roda `loginctl enable-linger <usuário>` e mantém a unit `--user` com `WantedBy=default.target`, que passa a subir no boot. O polkit costuma deixar o próprio usuário ligar o `linger` **[N, a medir no P2a]**; se negar, o comando passa pela porta de elevação.
- **`system`.** Uma unit em `/etc/systemd/system` com `User=` e `Group=`, instalada pela porta de elevação.
- **Desinstalar.** O `uninstall` desfaz o que o install fez: tira o `linger` só se foi ele que ligou, o que fica registrado no install.
- **Status.** O `status` reconhece os dois escopos.

**Aceite:** um teste real no Ubuntu da CI, com id de teste. O job encerra as sessões e mostra que o daemon sobe pelo `user@<uid>.service` sem login, usando o molde de `spikes/no-session/ci/linux.sh`.

### P2b. Windows

**Arquivos:** `service/windows-task.ts` e o teste dele, e o job do Windows no `dist-service.yml`.

**O que faz:**
- **Tarefa de boot.** Com `autostart: boot`, a tarefa usa `BootTrigger` no lugar do `LogonTrigger`.
- **`s4u`.** `LogonType=S4U`, sem senha guardada.
- **`password`.** `LogonType=Password`. A senha do Windows é pedida uma vez e entregue ao Agendador de Tarefas, nunca gravada pelo OTheater.
- **Administrador.** A tarefa de boot exige administrador **[S]**, então passa pela porta de elevação (UAC).
- **Leitura.** `taskStartsAtLogon` passa a ler também o `BootTrigger`.

**Aceite:** um teste real na CI: a tarefa S4U com id de teste, disparada por `schtasks /run` sem sessão interativa. O daemon sobe, e o DPAPI do usuário abre (molde: `spikes/no-session/ci/windows.ps1`).

### P2c. macOS

**Arquivos:** `service/launchd.ts` e o teste dele, `service/reference/` e o job do macOS no `dist-service.yml`.

**O que faz:**
- **`launch_daemon`.** Um plist em `/Library/LaunchDaemons/<id>.plist` com `UserName`, `RunAtLoad` e `KeepAlive`, carregado com `launchctl bootstrap system` pela porta de elevação.
- **`launch_agent`.** É o LaunchAgent de hoje, que sobe com o login.
- **Status.** O `status` lê o domínio `system`.

**Aceite:** um teste real no runner macOS, com id de teste: o daemon sobe como LaunchDaemon (molde: `spikes/no-session/ci/macos.sh`).

### P2d. Aviso de login expirando

**Arquivos:** o adaptador do Claude Code (o leitor do stderr do cliente), `notice-events.ts` e os catálogos.

**O que faz:** reconhece o aviso de login expirando que o Claude Code escreve no stderr (visto no P1 [V]) e grava `daemon.notice` `client_warning` com `detail` `login_expiring: <data>`. Sem nenhum dado da conta. A chave é `notices.client_login_expiring` (`event` ou `off`) **[proposta]**. Como o adaptador não lia o stderr (o transporte o descartava), a base `ClientAdapter` ganhou o método opcional `stderrWarning(line)`, que lê o stderr linha a linha num `pipeThrough` e avisa uma vez por tipo e por processo **[proposta]**. Ficam [N]: o texto real do aviso e se o `claude-agent-acp` o repassa no stderr em modo ACP.

**Aceite:** um teste de unidade com o texto do aviso numa fixture sem dado real. O formato do texto pode mudar a cada versão do cliente, então o reconhecimento é tolerante e, quando não reconhece o texto, não grava nada **[proposta]**.

### P3. Núcleo do cofre sem senha

**Arquivos:** `daemon.ts` (o `unlockVault`), `commands/vault.ts`, `packages/core/src/ports/` (porta nova `ServiceCredentialSource`), a chave `vault.unlock` em `config.ts` e os eventos.

**O que faz:**
- **Ordem de destrancar.** Com `vault.unlock: service_credential`, o daemon pede a senha do `encrypted-file` à `ServiceCredentialSource` do sistema antes do prompt do terminal:
  - se ela abre, grava `vault.unlocked` com o mecanismo;
  - se não existe ou falha, grava `vault_credential_missing` ou `vault_credential_failed` e segue para o prompt, que sem terminal leva ao `vault_locked` de hoje.
- **Com `prompt`,** nada muda.
- **`ot vault seal`** (D13):
  - pede a senha no terminal;
  - confere a senha abrindo o cofre;
  - entrega a senha à fonte do sistema para selar.
  - O `ot vault seal --remove` apaga a credencial.
- **Adaptadores.** Os três de cada sistema ficam para P3a a P3c. Este passo traz a porta e um adaptador falso para os testes.

**Aceite:** os testes da ordem (credencial que abre, que falta, que falha, e o `prompt`) e do `seal` com o adaptador falso. Nenhuma senha aparece em log, evento ou erro.

### P3a. Credencial no Linux

**Arquivos:** `packages/adapters/service-credential/src/linux.ts` (pacote novo **[proposta]**) e o teste dele.

**O que faz:**
- **Selar.** `systemd-creds encrypt` grava o blob na pasta de dados com permissão `0600`. Com `user_linger`, a cifra é `--user` **[N: a versão do systemd que aceita `--user`, a medir]**. Com `system`, é a chave do host, com a unit lendo `LoadCredentialEncrypted=`.
- **Abrir.** O daemon chama `systemd-creds decrypt`, ou lê `$CREDENTIALS_DIRECTORY`.

**Feito neste PR (P3a)** **[V: testes de unidade e `tsc`; o teste real roda na CI]**:
- Pacote `packages/adapters/service-credential` **[proposta]** (`SystemdCredsSource`, `createServiceCredentialSource(plataforma, ...)` com um `case` por sistema para o P3b e o P3c, e a porta de processos `CredentialRunner`, injetável).
- A senha vai pela entrada padrão do `systemd-creds`, nunca em argv, log, evento ou erro. A chave do host é selada por `sudo` dentro do adaptador, com a senha também na entrada padrão **[proposta]**.
- A chave `vault.seal_key` (`auto`, `user`, `host`) **[proposta]**. Nenhum evento novo: as falhas viram `daemon.notice` (`vault_credential_missing`, `vault_credential_failed`), que o P3 já definiu.
- A unit do escopo `system` ganha `LoadCredentialEncrypted=` só se o blob existir; senão o `ot service install` avisa (`service.credentialNotSealed`).
- Teste real (`src/linux.integration.test.ts`): só na CI (`CI=true`) ou com `OT_TEST_REAL_SYSTEMD_CREDS=1` **[proposta]**; sela e abre com a chave do usuário (se o systemd aceitar `--user`) e com a do host, e abre o blob do host dentro de uma unit transitória com `LoadCredentialEncrypted=`. Não cobre ainda o caminho completo (selar, encerrar as sessões, subir o serviço do daemon).

**Aceite:** um teste real no Ubuntu da CI, que sela, encerra as sessões, sobe o serviço e abre o cofre de teste sem senha.

### P3b. Credencial no Windows

**Arquivos:** `packages/adapters/service-credential/src/windows.ts` e o teste dele.

**O que faz:** o `seal` cifra a senha com o DPAPI do usuário (`ProtectedData`, `CurrentUser`) num blob na pasta de dados. O daemon, na tarefa S4U, decifra o blob. Com `password`, o mecanismo é o mesmo.

**Aceite:** um teste real na CI. O blob é gravado na sessão do runner e aberto na tarefa S4U, o que o P1 mediu [V].

**Feito neste PR (P3b)** **[V: `tsc`, eslint e prettier; os testes de unidade (PowerShell falso) e o real rodam só na CI]**:
- `DpapiSource` (`src/windows.ts`, mecanismo `dpapi`) e o `case 'win32'` da fábrica `createServiceCredentialSource`. O `composeCredentialSource` o devolve no Windows com `vault.unlock: service_credential`; o override dos testes segue com prioridade.
- **DPAPI pelo `powershell.exe`** (`ProtectedData.Protect/Unprotect`, `CurrentUser`), sem dependência nativa nova **[proposta]**: um módulo nativo pediria um binário por arquitetura para duas chamadas. O custo é um processo por chamada. O script vai por `-EncodedCommand` e a senha só pela entrada padrão, como a base64 dos bytes UTF-8 (ASCII puro, então a página de código do console não a estraga); a saída volta do mesmo modo. Nunca argv, log, evento ou erro (o texto de um erro do PowerShell passa por `[REDACTED]`).
- **Entropia fixa** (`otheater-vault-password`) na chamada do DPAPI **[proposta]**: não é segredo; só amarra o blob a este uso.
- **Blob** `vault-password.dpapi` na pasta de dados, escrito ao lado e renomeado (uma falha deixa o blob antigo). **ACL só do usuário**, pela chave `vault.blob_acl` (`user_only`, `inherit`) **[proposta]**: uma chamada do PowerShell monta um `FileSecurity` novo, chama `SetAccessRuleProtection($true,$false)`, acrescenta só a regra do SID do usuário (`FullControl`, o SID vem do próprio PowerShell) e grava com `[System.IO.File]::SetAccessControl`; o caminho e o SID vão pela entrada padrão, em base64. **[V na CI do Windows, 2026-12-01]** a primeira versão, `icacls /inheritance:r /grant:r`, deixou `NT AUTHORITY\SYSTEM`, `BUILTIN\Administrators` e o usuário como entradas **explícitas** (o DACL padrão do token; a pasta pai não passa permissão herdável), então o `/inheritance:r` não as tirava; trocar o DACL inteiro não depende de lista de SIDs nem do nome das contas. Se a troca falhar, o `seal` falha e diz para usar `inherit`; nenhum caminho silencioso.
- Nenhum evento novo: as falhas viram `daemon.notice` (`vault_credential_missing`, `vault_credential_failed`), que o P3 já definiu.
- O teste real (`src/windows.integration.test.ts`) só roda na CI (`CI=true`) ou com `OT_TEST_REAL_DPAPI=1` **[proposta]** (`0` desliga; sob o vitest do daemon, o `composeCredentialSource` só devolve o adaptador real com essa variável). Ele sela e abre na sessão do runner, confere que o arquivo não guarda a senha nem a base64 dela e mede os direitos do blob (`user_only`: uma única entrada, a do usuário, sem `(I)`; `inherit`: só medido). Depois **sela na sessão do runner e abre dentro de uma tarefa agendada `LogonType S4U`** (`Register-ScheduledTask`, disparada por `schtasks /run`, com id `otheater-test-dpapi-<hex>`, apagada no fim), que roda o `dist` do adaptador; a tarefa sela um segundo blob e a sessão o abre. Mede e escreve no resumo do job a sessão da tarefa e os direitos do blob. **[N: o resultado no runner ainda não foi visto; o Windows só roda na CI completa.]**
- **Não cobre:** o boot real (a tarefa de teste é disparada por `schtasks /run`, não por um `BootTrigger`, como no P2b), o `LogonType Password`, um usuário comum que não seja administrador do runner, e o caminho completo (selar, subir o daemon pela tarefa de boot do P2b e abrir o cofre de teste).

### P3c. Credencial no macOS

**Arquivos:** `packages/adapters/service-credential/src/macos.ts` e o teste dele.

**O que faz:** o `seal` grava a senha no Keychain do sistema (`security add-generic-password` em `/Library/Keychains/System.keychain`, pela porta de elevação), com acesso liberado só ao executável do `ot`. O daemon, no LaunchDaemon com `UserName`, a lê.

**Feito neste PR (P3c)** **[V: testes de unidade e `tsc`; o teste real roda na CI completa no runner macOS]**:
- `packages/adapters/service-credential/src/macos.ts` (`SystemKeychainSource`, mecanismo `system-keychain`) e o `case 'darwin'` em `createServiceCredentialSource`.
- **Selar sem a senha em argv** **[proposta]**: o `security add-generic-password -w <senha>` a exporia no `ps`, e o `-w` sem valor pergunta no terminal (`/dev/tty`), não na entrada padrão **[S: o manual do `security`; não medido]**. O adaptador então roda `sudo -- /usr/bin/security -i` e manda o comando `add-generic-password -U ... -w "v1:<base64>" -T /usr/bin/security /Library/Keychains/System.keychain` pela entrada padrão (o modo interativo lê os comandos dela). A senha vai em base64 entre aspas, para qualquer caractere passar pelo analisador e para o `find-generic-password -w` devolver texto, não hexadecimal. O nome do serviço do item (`com.otheater.vault-password.<16 hex do SHA-256 da pasta de dados>`) usa só `[A-Za-z0-9.-]`, e a conta é `vault-password`.
- **Elevação:** como no P3a, o `sudo` é chamado dentro do adaptador, com a senha na entrada padrão **[proposta]**. A `ElevatorPort` do daemon não leva entrada padrão e o pacote do adaptador não pode importar o daemon (seria um ciclo), então o `ot vault seal` (que já tem terminal para a senha mestra) usa o `sudo` direto. Sem terminal (`osascript`), o selo não é suportado.
- **Prova no selo:** depois de gravar, o adaptador lê o item de volta como o usuário do processo, que é o do LaunchDaemon (`UserName`). Se não consegue, o `seal` falha com a mensagem do R6, em vez de o daemon falhar no próximo boot.
- **Acesso:** `-T /usr/bin/security` (só esse programa lê sem aviso; o `-A` com `vault.keychain_access: any`). **[N]** Isso limita qual programa pergunta, não qual usuário: o que segura os outros é o usuário do daemon e o modo da pasta de dados.
- **Eventos:** nenhum novo. As falhas viram `daemon.notice` (`vault_credential_missing`, `vault_credential_failed`), do P3. A senha não vai em log, evento nem erro (o texto de erro tem o redator da senha e da forma gravada).
- **Teste real** (`src/macos.integration.test.ts`): só no macOS e só na CI (`CI=true`) ou com `OT_TEST_REAL_SYSTEM_KEYCHAIN=1` **[proposta]**; sela com `sudo`, lê como o usuário comum, substitui, apaga, e lê o item de dentro de um LaunchDaemon de teste com `UserName`, que responde com o digest. Grava a medida do R6 no log e no resumo do job. O `compose` recusa o adaptador real sob o vitest, salvo com `OT_TEST_REAL_SYSTEM_KEYCHAIN=1`.
- **R6, medida [V, 2026-12-01, runner `macos-latest` do GitHub, macOS 26.7.2, usuário `runner` uid 501, `cross` do PR #514]:**
  - o usuário comum lê o item que o `root` gravou: **sim**;
  - um LaunchDaemon com `UserName=runner` lê o item sem diálogo: **sim**.

  Então a alternativa do blob não é necessária.
- **Troca da senha:** a primeira rodada mostrou que o `add-generic-password -U` sobre um item que já existe fica esperando, sem resposta [V; a causa, um diálogo de autorização, é **[N]**]. O `seal` agora apaga e recria o item na mesma sessão `security -i` do `root`, e a troca passou [V].

**Aceite:** um teste real no runner macOS. **Risco R6:** um usuário sem root pode não conseguir ler o Keychain do sistema **[N]**. Se o P3c provar isso, o passo para e leva ao dono a alternativa **[proposta]**: um blob cifrado com uma chave do Keychain do sistema que só o `root` lê, entregue ao daemon por um auxiliar.

### P4. Gatilhos do SO sem o usuário conectado

**Arquivos:** `scheduler/os-trigger/` (`systemd-timer.ts`, `windows-task-trigger.ts`, `launchd-trigger.ts`, `index.ts`) e os testes.

**O que faz:**
- **Linux, `user_linger`.** O timer `--user` com `WakeSystem` já roda sem login, porque o gerenciador do usuário sobe no boot **[N, a medir na CI]**.
- **Linux, `system`.** Um timer de sistema por agenda pediria administrador a cada agenda. Pelo mesmo motivo do D11, o gatilho vira `off`, grava `daemon.notice` `os_trigger_off` e o croner do daemon dispara **[proposta, estende o D11 ao Linux]**.
- **Windows.** As tarefas `otheater-run-*` usam o mesmo logon do serviço (`s4u` ou `password`), com `WakeToRun`. Se criar uma tarefa S4U pedir administrador **[N]**, vale o mesmo `off` com aviso **[proposta]**.
- **macOS, `launch_daemon`.** O `off` do D11, com o aviso.

**Aceite:** os testes com runner falso para cada combinação. Na CI do Linux, um timer de teste dispara com as sessões encerradas.

### P5. Instalador

**Arquivos:** `installer/install.sh`, `installer/wix/Product.wxs` e os scripts de teste do MSI, `installer/README.md`, [docs/22](22-INSTALACAO.md) e os workflows `dist-install-sh.yml` e `dist-msi.yml`.

**O que faz:**
- **`install.sh`.** Ganha a opção `--service logon|boot|off` e a variável `OT_INSTALL_SERVICE=auto|boot|off`, que mantém o `auto` de hoje. Em `boot`, ele:
  - roda `ot service install` com `autostart: boot`;
  - pede o administrador pela porta de elevação;
  - roda `ot vault seal` (D13).
- **MSI.** A propriedade `SERVICE_MODE=logon|boot` mantém o `LOGON_SERVICE`. A página do serviço ganha a escolha e o campo da senha do cofre, para selar. Em `/qn`, o modo `boot` sem senha instala, avisa e sai com o código do serviço **[proposta]**.
- **[docs/22](22-INSTALACAO.md).** Ganha a seção do modo sem login.

**Aceite:** os workflows do instalador verdes nos dois modos, com id de teste.

**Feito neste PR (P5)** **[V: `tsc`, eslint e prettier nos arquivos tocados e a leitura dos testes; os testes de unidade, os testes reais e os workflows rodam só na CI; o MSI não foi construído nem rodado (sem WiX, dotnet nem PowerShell aqui)]**:
- **`ot`: duas lacunas, por [proposta].** `ot service install --autostart logon|boot|manual` (grava `service.autostart` e instala; o `--config-only` só grava) e `ot vault seal --password-stdin` (lê a senha mestra da entrada padrão, sem terminal). Sem elas o instalador não tinha como escolher o modo nem selar sem uma pessoa para digitar. Em `commands/service.ts`, `commands/vault.ts`, `cli.ts`, `help.ts` e os dois `locales/*/cli.json`, com testes em `service.test.ts` e `vault.test.ts`.
- **`install.sh`.** `--service auto|logon|boot|off` e `OT_INSTALL_SERVICE=boot`; `auto` mantém o de hoje. Em `boot` (`install_boot_service`): grava a chave (`--autostart boot --config-only`), sela e só então roda `ot service install`, que pede o administrador pela `service.elevate`. **A ordem é a do selo antes da instalação [proposta]**, e não a do briefing (configurar, instalar, selar): o daemon precisa estar parado para o `ot vault seal`, e a unidade de sistema do Linux só leva a credencial se ela já existe quando é instalada. A senha vem de `OT_INSTALL_VAULT_PASSWORD_FILE`, da entrada (`OT_INSTALL_ASK=stdin`) ou do terminal sem eco **[proposta]**, e vai por um pipe do shell. Sem senha: aviso, segue, código 0 e a linha do `ot vault seal` no "falta" **[proposta]**; serviço não registrado: código 4. Mensagens em pt-BR e en. Teste de unidade em `install-sh.test.ts` (com o `ot` falso).
- **MSI (`Product.wxs`).** `SERVICE_MODE=logon|boot` (outro valor para a instalação) e `VAULT_PASSWORD` com `Hidden="yes"` (o WiX 5 recusa `MsiHiddenProperties` escrito à mão); a página ganha a escolha do modo e o campo da senha. O pipe da senha exigiu uma ação de script (JScript em `installer/wix/service-boot.jscript`, por `ScriptSourceFile`, adiada, como o usuário), `OtServiceInstallBoot`; em `/qn`, `boot` sem senha instala, avisa e sai com **1603** por uma ação imediata depois do `InstallFinalize` (`OtServiceInstallBootExit`) **[proposta]**. `msi-sources.test.ts` e `test-install.ps1` foram atualizados.
- **Workflows.** `dist-install-sh.yml` (os gatilhos do push passam a incluir `commands/vault.ts`) roda o segundo teste real, com `OT_DATA_DIR` de teste, senha de teste num arquivo e o `sudo` sem senha do runner. `dist-msi.yml` não mudou: o `test-install.ps1` já cobre os dois casos, no runner de administrador.
- **Sem id de teste do serviço [N].** O `ot service install` não tem como trocar o id do serviço (é o do produto), então o teste real do `boot` roda só em runner descartável e se recusa a rodar onde já há uma instalação. O briefing pedia "id de teste"; para ter um, seria preciso uma chave nova (`service.id`?), que fica como pergunta ao dono **[proposta]**.
- **Docs.** A seção 2.3 de [docs/22](22-INSTALACAO.md), `installer/README.md` e `installer/wix/README.md`.
- **[N] Não verificado:** o `boot` real (a elevação, o selo e o serviço nos três runners), a sintaxe `Script` com `ScriptSourceFile` do WiX 5, o mascaramento das propriedades `Hidden` no log, o prompt do UAC a partir de uma ação adiada e o 1603 depois do `InstallFinalize`. A CI dos dois workflows `dist-*` é que mostra.

### P6. Aceite da fase

**Arquivos:** um workflow novo `dist-no-session.yml`, a partir do `spike-no-session.yml`, só por `workflow_dispatch` e no fechamento; um caso novo em `packages/daemon/src/chaos/`; um roteiro opcional em `spikes/no-session/`; e a tabela de aceite em `docs/reference/phase10b-acceptance.md`.

**O que faz:**
- **Subida simulada (D6), nos três runners:**
  - instala em modo `boot` com o `fake-agent` e um plugin de notificação falso;
  - sela a credencial;
  - cria uma agenda na janela;
  - mata tudo e encerra as sessões;
  - sobe o serviço pelo caminho de boot (`user@<uid>.service`, `schtasks /run` da tarefa de boot, `launchctl kickstart system/<id>`).
  - O job falha de verdade se: o cofre não abrir pela credencial (`vault.unlocked`), a tarefa não disparar, a reconciliação não retomar a peça ou a notificação não chegar.
- **Caso do caos.** O `power-loss` com o ambiente mínimo do P1 (`env -i` e `setsid`), em que a subida acha a credencial e reconcilia.
  - **P6a (#516, os 8 casos passaram na CI do caos, run 46627487284, com o `systemd-creds` real [V]):** `packages/daemon/src/chaos/power-loss-no-session.chaos.test.ts` (com `no-session-fixture.ts`). Perda de energia no nível i e subida com o ambiente do P1 (`HOME`, `PATH`, `USER` e `LANG`, `setsid`, stdin em `/dev/null`); o cofre abre pela credencial do serviço (`vault.unlocked`), a reconciliação retoma a peça (I1 a I8) e a agenda vencida roda uma vez; sem credencial ou com credencial estragada, `vault_credential_missing` ou `vault_credential_failed` e `vault_locked`, sem travar. Só Linux; `OT_CHAOS_CREDENTIAL=auto|real|fake` escolhe entre o `systemd-creds` real e a fonte falsa **[proposta]**.
- **Roteiro opcional do reinício real**, no Linux do dono ou numa VM, sem download agora (N304), e o roteiro do Windows atualizado com o modo `boot`.

**Aceite:** a tabela critério × teste × run, como a da 9b.

**Feito no P6b** (2026-12-01; a tabela está em [reference/phase10b-acceptance.md](reference/phase10b-acceptance.md)):
- **Subida simulada [V escrita, [N] rodada].** `.github/workflows/dist-no-session.yml` (só `workflow_dispatch`, quatro jobs: Linux `user_linger` e `system`, Windows e macOS) e `tools/acceptance/no-session/` (`no-session.mjs`, `seed.mjs`, `fake-notify-server.mjs`). O serviço é o do produto com um id de teste, o daemon é o `chaos-daemon.mjs` (com `--real-vault` e `--after-start`), e os quatro sinais são falhas duras. Conferidos aqui: `node --check`, tsc, eslint e prettier, e a semente e o plugin falso (`--stop-after plugin`, com o cliente MCP real) **[V]**. O resto (instalar, selar, subir e olhar, nos três sistemas) só roda num runner descartável: o workflow **não foi disparado** neste passo **[N]**.
- **Roteiro do reinício real [N].** `spikes/no-session/reinicio-real.md` e o `windows-roteiro.ps1` com `-Modo boot` e `-Modo verificar`. Do dono e opcional; nada foi executado, e o PowerShell nem foi interpretado aqui (sem `pwsh`).
- **Limites [N]:** um runner não reinicia (o job prova o caminho do serviço no boot, não o botão); no Windows e no macOS o job não encerra a sessão do runner; o DPAPI sob a S4U (R2) e o Keychain do sistema sob o LaunchDaemon (R6) só valem no runner.

## Riscos

- **R1. O cliente guarda o login no cofre da sessão** e falha sem login **[hipótese, §5.21]**. Mitigação: o P1 mede antes de qualquer código; se falhar, a 10b propõe ao dono uma saída por cliente (chave de API no cofre do OTheater, ou só os clientes que funcionam).
- **R2. O `S4U` do Windows não abre a DPAPI do usuário** **[N]**. Mitigação: o P1 mede; a alternativa é o logon com senha guardada pelo Windows, que é escolha do dono.
- **R3. O Keychain do macOS não abre sem sessão gráfica.** O P1 mediu: o Keychain do usuário não abre num LaunchDaemon [V]. Mitigação: o Keychain do sistema (D8, P3c) e o R6.
- **R4. O pedido de administrador sem terminal** (polkit ou `sudo` sem TTY) trava ou falha **[N]**. Mitigação: `service.elevate: print` como saída, e o evento `service.elevation_failed`.
- **R5. Os termos de uso dos provedores** podem não permitir o uso sem ninguém olhando **[N]**. O P1 (§4 do spike, fontes de 2026-11-29) não achou texto que permita ou proíba [S]. O dono decidiu sem restrição (D12, `service.unattended_subscriptions: allow`). Os modos `require_ack` e `api_only` ficam para quem quiser.
- **R6. Um usuário sem root pode não ler o Keychain do sistema** no LaunchDaemon com `UserName` **[N]**. Mitigação: o P3c mede (o teste real lê o item como usuário comum e de dentro de um LaunchDaemon com `UserName`; o resultado vai ao resumo do job), e a alternativa vai ao dono. **Medido no P3c [V, 2026-12-01, runner macOS 26.7.2]:** o usuário comum e o LaunchDaemon com `UserName` leem o item. O risco não se confirmou.
- **R7. O `systemd-creds --user` exige um systemd recente** **[N]**. Mitigação: o P3a mede a versão no runner e, se faltar, usa a chave do host por um auxiliar com a porta de elevação, como [proposta] ao dono. **Medido no P3a [V, 2026-12-01, `Agent CI` do runner Ubuntu do GitHub]:** o runner tem systemd 259 (`259.9-0ubuntu0.1`), então `systemd-creds encrypt --user` funciona e o P3a usa a chave do usuário sem a alternativa. O Ubuntu 24.04 traz o systemd 255 **[S: não medido aqui]**, que não aceita `--user` (ele chegou no 256 **[S]**): quem rodar assim recebe o erro que manda usar a chave do host (`vault.seal_key: host`). Medido também: o `sudo` roda sem senha no runner, e o blob da chave do host não abre fora de uma unit (`InteractiveAuthenticationRequired`), mas abre dentro de uma unit transitória com `LoadCredentialEncrypted=`.
- **R8. Criar a tarefa S4U de boot pede administrador** **[S]**, e o MSI silencioso não mostra UAC. Mitigação: o `service.elevate: print` e o código de saída do serviço (P5).
