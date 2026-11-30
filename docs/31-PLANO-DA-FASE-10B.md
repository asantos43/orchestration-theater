# 31. Plano da Fase 10b

Versão 1, de 2026-11-29, **parcial**. Este documento divide em passos a Fase 10b da [arquitetura](framework-ideas/arquitetura.md) (§10, "Fase 10b — Daemon sem login", e §5.21, "Máquina religada sem login"). O formato segue o do [docs/28](28-PLANO-DA-FASE-11C.md).

A Fase 11c terminou: os passos P0 a P18 do docs/28 estão na main, e o fechamento é a N353 [V: `git log`, PRs #447 a #475]. Ao abrir a 10b, o dono decidiu que a **Fase 9b vem antes**, como fase própria ([docs/30](30-PLANO-DA-FASE-9B.md)), porque o aceite da 10b roda uma tarefa agendada e o gatilho do sistema operacional, e o agendador da 9b não existe no código [V: leitura do código em 2026-11-29; N285 e N312]. Só a **medição (P1)** roda já, porque não depende da 9b. O resto deste plano é reescrito, com o resultado da medição, quando a 9b fechar.

Pela autorização do dono de 2026-11-29 ("Pode seguir com as proximas fases com a dispensa de OK para merge."; N354), os PRs desta fase mesclam com a CI verde e por squash, sem o ok do dono em cada PR. O PR deste plano também.

**Regra central da fase:** desligar e religar a máquina sem ninguém fazer login não muda o que o OTheater faz. O daemon sobe, destranca os segredos sem ninguém digitar nada, reconcilia, roda o que estava na janela e notifica.
- Nunca se guarda segredo em texto claro (critério da §5.21, decidido em 2026-11-14, N21).
- Rodar sem login muda o instalador e o adaptador do cofre, não o núcleo do daemon (§5.21, **[hipótese]** a conferir no P1).

## Decisões do plano (2026-11-29)

Foram tomadas pelo dono por múltipla escolha. Estão registradas no [docs/13](13-DECISOES-EM-ABERTO.md) (N354 e N355) e na §12 da arquitetura (item 40).

| D | N | Decisão |
|---|---|---|
| D1 | N354 | **A v1 continua esperando a autorização do dono.** A ordem no papel não muda (N310), e o trabalho segue na 9b e na 10b. Nenhum release é feito por agente. |
| D2 | N354 | **A 9b vem antes da 10b, como fase própria** (N312 mantida), no [docs/30](30-PLANO-DA-FASE-9B.md). A medição da 10b (P1) roda já. |
| D3 | N355 | **A medição é simulada e na CI.** No Linux do dono, os três clientes, já logados por ele, rodam num ambiente sem sessão, com modelo barato, sem ler credenciais e sem mudar o sistema. Na CI, o serviço sem login roda nos três sistemas com o `fake-agent`. No Windows, o dono roda um roteiro curto. |
| D4 | N355 | **O macOS é coberto só pela CI** (runner macOS), sem roteiro manual. |
| D5 | N355 | **O que exige administrador, o `ot service install` roda pedindo a senha** (polkit, `sudo`, UAC): `loginctl enable-linger` no Linux e o LaunchDaemon em `/Library/LaunchDaemons` no macOS. É a chave `service.elevate` (`run`, padrão escolhido pelo dono; ou `print`, que só imprime o comando). Nos testes, nada roda com administrador fora da CI. |
| D6 | N355 | **"A máquina religada" é provada por uma subida simulada na CI.** Depois de matar tudo, o serviço sobe sem sessão nos três sistemas (Linux: `linger` e o gerenciador de usuário sem login; Windows: a tarefa sem sessão interativa; macOS: o LaunchDaemon). O reinício real fica num roteiro opcional (no Linux do dono ou numa VM), sem download agora (N304). |
| D7 | N355 | **A notificação entra pela porta oficial `Notifier` e por eventos `notification.*`** entregues aos plugins que declaram a capacidade. Ela é feita na 9b (docs/30), que já tem as notificações no escopo, e a 10b só a usa. |
| — | N21 | **Em aberto:** o adaptador de `SecretVault` que destranca sem senha (§12, item 17). É decidido pelo dono depois do P1, com o critério já decidido: o mecanismo nativo de cada sistema que não pede senha digitada, e nunca texto claro. |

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

| Passo | Título | Depende de | Pode correr junto com | Estado |
|---|---|---|---|---|
| P0 | Plano e decisões (este documento, versão 1) | nada | P1 | feito (este PR) |
| P1 | Medição (D3, D4): os clientes e os cofres sem sessão, no Linux do dono, na CI dos três sistemas e no roteiro do Windows | P0 | a 9b inteira | feito (o roteiro do Windows espera o dono) |
| P2 | Serviço sem login: `service.autostart: boot`, `service.elevate` (D5), o `linger`, a tarefa do Windows sem sessão e o LaunchDaemon com `UserName` | P1, 9b | P3 | depois da 9b |
| P3 | O cofre que destranca sem senha (§12, item 17, decidido depois do P1) | P1 | P2 | depois da 9b |
| P4 | Os gatilhos do SO da 9b rodando sem o usuário conectado | P2, 9b | P5 | depois da 9b |
| P5 | Instalador: `install.sh`, a propriedade do MSI e o [docs/22](22-INSTALACAO.md) | P2, P3 | P4 | depois da 9b |
| P6 | Aceite da fase (D6): a subida simulada na CI nos três sistemas, o caso do caos e o roteiro opcional do reinício real | P1 a P5 | nada | depois da 9b |

Os passos P2 a P6 são reescritos na versão 2 deste plano, quando a 9b fechar, com o resultado do P1.

## Critério de aceite

O da arquitetura (§10): a máquina religada depois de uma queda de luz, sem ninguém fazer login, roda a tarefa agendada que estava na janela, retoma as peças pela reconciliação e notifica pelo chat e pelo plugin de notificação. Pela D6, "religada" é a subida simulada na CI, nos três sistemas.

## Chaves de configuração

Todas **[proposta]**, salvo as que as decisões já fixaram. O padrão vem primeiro.

| Chave | Modos ou valores (padrão primeiro) | Passo | Origem |
|---|---|---|---|
| `service.autostart` | `logon`, `boot`, `manual` (acrescenta `boot`) | P2 | [proposta] |
| `service.elevate` | `run`, `print` | P2 | D5 (padrão do dono) |
| `service.windows_logon` | `s4u`, `password` | P2 | N369 (dono, 2026-11-30) |
| `service.linux_scope` | `user_linger`, `system` | P2 | N370 (dono, 2026-11-30) |
| `service.macos_scope` | `launch_daemon` (com `UserName`) | P2 | N370 (dono, 2026-11-30) |
| `vault.unlock` | `service_credential` (`systemd-creds`, DPAPI na S4U, Keychain do sistema), `prompt` | P3 | N368, §12 item 17 (dono, 2026-11-30) |

## Eventos

**[proposta]**, no catálogo do protocolo:
- `service.elevation_requested` e `service.elevation_failed`, quando o `ot service install` pede administrador e quando isso falha ou é negado;
- `daemon.notice` com `reason: no_session`, quando o daemon sobe sem sessão de usuário (para hooks e plugins);
- `vault.unlocked`, com o mecanismo usado (sem nenhum dado secreto).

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

## Riscos

- **R1. O cliente guarda o login no cofre da sessão** e falha sem login **[hipótese, §5.21]**. Mitigação: o P1 mede antes de qualquer código; se falhar, a 10b propõe ao dono uma saída por cliente (chave de API no cofre do OTheater, ou só os clientes que funcionam).
- **R2. O `S4U` do Windows não abre a DPAPI do usuário** **[N]**. Mitigação: o P1 mede; a alternativa é o logon com senha guardada pelo Windows, que é escolha do dono.
- **R3. O Keychain do macOS não abre sem sessão gráfica** **[N]**. Mitigação: o P1 mede na CI; o macOS não tem roteiro manual (D4), então o que a CI não provar fica [N].
- **R4. O pedido de administrador sem terminal** (polkit ou `sudo` sem TTY) trava ou falha **[N]**. Mitigação: `service.elevate: print` como saída, e o evento `service.elevation_failed`.
- **R5. Os termos de uso dos provedores** podem não permitir o uso sem ninguém olhando **[N]**. Mitigação: o P1 cita a fonte e a data de cada um; sem fonte, a questão vai ao dono.
