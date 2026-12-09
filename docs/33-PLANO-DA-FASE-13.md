# 33. Plano da Fase 13

Versão 3, de 2026-12-07 (a v2 trouxe o resultado do P1 e a decisão da casca, N455; a v3, a janela "Sobre o OTheater" do app, N456). Este documento divide em passos a Fase 13 da [arquitetura](framework-ideas/arquitetura.md) (§10, "Fase 13 — App desktop"), com as seções 5.13 (desktop e o mapa de teclas do Claude Desktop, N39) e 5.21 (atualização automática, N73). O formato segue o do [docs/32](32-PLANO-DA-FASE-12.md).

A Fase 12 fechou no nível automático em 2026-12-05 (N441), e as escolhas [proposta] dela foram levadas ao dono até 2026-12-06 (N449, N450) [V: `git log`]. O roteiro do dono da Fase 12 ([docs/reference/phase12-acceptance.md](reference/phase12-acceptance.md)) não bloqueia esta fase.

Pela autorização do dono de 2026-11-29 ("Pode seguir com as proximas fases com a dispensa de OK para merge."; N354), os PRs desta fase mesclam com a CI verde, por squash, sem o ok do dono em cada PR. O PR deste plano também. A exceção era a escolha do framework (D1): o P5 em diante esperava o dono decidir a Q6/N7 com o resultado da medição do P1. Ele decidiu em 2026-12-07 (N455).

**Regra central da fase:** o app é uma **casca fina** em volta da web da Fase 12. A janela carrega a web que o daemon serve (D2). O que o app acrescenta é só o que o navegador não dá: menu nativo, atalhos que o navegador reserva, bandeja, chat rápido global, link profundo `otheater://` e instalação junto do daemon. Nenhuma tela é desenhada de novo; a fidelidade continua conferida na web.

## Decisões do plano (2026-12-06)

Foram tomadas pelo dono por múltipla escolha. Três são iguais à recomendação. Na primeira, o dono escolheu medir antes de decidir, em vez da recomendação (Electron). Estão registradas no [docs/13](13-DECISOES-EM-ABERTO.md) (N451 a N454) e na §12 da arquitetura (item 42).

| D | N | Decisão |
|---|---|---|
| D1 | N451 | **Electron × Tauri por medição.** O P1 faz um spike dos dois com a web atual e mede tamanho, memória, fidelidade, teclas e custo na CI. O dono decide a Q6/N7 com o resultado. **Resultado (N455, 2026-12-07, igual à recomendação):** um contrato neutro de casca no P5, a casca Electron nos três sistemas e a casca Tauri no Windows num passo seguinte (P11), depois de medir as teclas numa sessão interativa. |
| D2 | N452 | **A janela carrega a web do daemon.** Cliente fino: a janela abre a web que o daemon já serve (D4 da Fase 12, N388), com o código de uso único de `POST /v1/web/codes` trocado por cookie, como o `ot web`. A versão da web é sempre a do daemon, sem CORS nem outra autenticação. |
| D3 | N453 | **O app vai nos instaladores atuais.** Ele entra no mesmo pacote do daemon (o `setup.exe` do Inno Setup, N412, e o `install.sh`), no mesmo release, e é atualizado pelo atualizador da N73, com a assinatura Ed25519 e a volta automática. O empacotador do framework só gera a pasta do app; o instalador e o atualizador próprios dele não entram. |
| D4 | N454 | **Fechar a janela deixa o app na bandeja.** A chave `app.desktop.close` tem os modos `tray` (padrão: o app continua na bandeja, e o chat rápido global segue funcionando) e `quit` (o app sai). O daemon não para em nenhum dos dois. |

## Ponto de partida

Lido no código em 2026-12-06 [V]:
- **Web.** `packages/web` (Vite e React DOM) segue o mockup, com a fidelidade em `fail` na CI (`web-fidelity`, N440). O daemon serve o build (`web.serve: daemon`); `packages/daemon/src/api/web/dist.ts` procura o `index.html` em `web.dist_dir`, no `dist` de `packages/web` e na pasta `web` ao lado do binário (a que o release leva).
- **`ot web`** (`packages/daemon/src/commands-web.ts`): lê a descoberta da API, pede `POST /v1/web/codes` com o token e abre `http://127.0.0.1:<porta>/?code=<código>`. `web.open`: `auto`, `print` ou `off`; `web.session.code_ttl` dá a validade do código. Não há saída em JSON.
- **Registro de ações** (`packages/client/src/ui/`): `UI_SURFACES` é `tui`, `web` e `desktop`. O preset `claude` existe para a web (`webKeymap('claude')`, com a variante `mac` por `claudeMacCombo`). Nenhuma entrada tem teclas próprias da superfície `desktop`, e não há gerador de menu nativo.
- **Instaladores.** `installer/inno/otheater.iss` (893 linhas) instala `ot.exe`, `ot-job-launcher.exe`, `ot-service-host.exe`, a licença e os avisos; `installer/install.sh` (1262 linhas) instala no Linux e no macOS. Nenhum dos dois leva a web nem um app.
- **Release.** `tools/release/release.config.json`: alvos `linux-x64`, `win32-x64` e `darwin-arm64`; assinatura de código `off` no Windows e no macOS (N247). Os workflows `dist-*.yml` testam a instalação em cada sistema.
- **Atualizador** (`packages/daemon/src/updates/`): manifesto, verificação do SHA-256 e da Ed25519, área de preparo, troca (`apply/swap.ts`), checagem de saúde e volta (`apply/recover.ts`). Hoje troca só os binários do daemon.
- **Rust.** O projeto já tem `native/job-launcher` e `native/windows-service-host`; na máquina do dono, cargo e rustc 1.98.0 [V].
- **Linux da máquina do dono:** Fedora com `webkit2gtk4.1-devel` 2.54.3 instalado e GPU AMD [V].
- **Não existem:** `packages/desktop`, o link `otheater://`, o chat rápido global, uma rota para um cliente gravar evento no log, nem a conferência do preset `claude` como ferramenta.

**Versões e fontes, conferidas em 2026-12-06:**
- [V] no npm: `electron` 45.6.1, `electron-builder` 26.18.0 (MIT) e `@tauri-apps/cli` 2.13.0.
- [S] Electron 45 traz o Chromium 156 e o Node 24, e o projeto mantém as três últimas versões maiores (releases.electronjs.org; endoflife.date/electron).
- [S] O Tauri 2 usa o WebKitGTK no Linux, o WKWebView no macOS e o WebView2 no Windows (v2.tauri.app). O runtime com Chromium (CEF) ainda é alfa, na linha do Tauri 3.
- [S] O WebKitGTK tem problemas conhecidos de gráficos no Linux, sobretudo com NVIDIA e DMABUF (v2.tauri.app/develop/debug/linux-graphics).
- [S] O updater do Tauri exige chave própria do `tauri signer` e um endpoint JSON próprio (v2.tauri.app/plugin/updater). Pela D3, ele não entra.

## Passos

| Passo | Título | Onda | Depende de | Pode correr junto com | Estado |
|---|---|---|---|---|---|
| P0 | Plano e decisões (este documento) | — | nada | nada | feito |
| P1 | Medição Electron × Tauri em `spikes/desktop-shell/` (D1), com o relatório ao dono | 1 | P0 | P2, P3, P4 | feito (decidido na N455) |
| P2 | O que o app pede ao daemon, sem framework: `ot web --json`, a rota de evento do cliente e a detecção da superfície `desktop` na web | 1 | P0 | P1, P3, P4 | feito (#645) |
| P3 | Teclas da superfície `desktop` no registro e o modelo do menu nativo gerado dele | 1 | P0 | P1, P2, P4 | feito (#644; os overrides, P3b #649) |
| P4 | Conferência do preset `claude` contra o Claude Desktop instalado (Linux), com a lista de diferenças ao dono | 1 | P0 | P1, P2, P3 | feito (#646) |
| P5 | `packages/desktop`: o contrato neutro de casca e a casca Electron nos três sistemas (N455), com a janela da web do daemon, instância única, bandeja (D4), menu nativo e o caminho sem serviço | 2 | P1 (decisão do dono), P2, P3 | P8 | feito (#652) |
| P6 | Chat rápido global e link profundo `otheater://` | 2 | P5 | P7, P8 | P6a (mockup, #655), P6b (link, #656) e P6c (o chat rápido: web #659, app #660, o evento `desktop.quick_chat.rejected` #662 a confirmação de recebimento #663 e o descarte de `clientId` repetidos #665) feitos |
| P7 | O app nos instaladores e no release (D3): Inno Setup, `install.sh`, `release.config.json` e os avisos de licença | 3 | P5 | P6, P8 | feito (#657); a web, no P7b (#671) |
| P7b | A web no release (issue #668, N463): o build da web com `OT_WEB_VERSION`, `OT_WEB_COMMIT` e `OT_WEB_BUILD_TIME` e a pasta `web` ao lado do daemon no SEA, no `install.sh`, no setup e no atualizador | 3 | P7 | P9 | feito (#671, N464) |
| P8 | O app no atualizador da N73: a pasta do app na troca, na volta e no reinício | 3 | P2, P1 (decisão) | P5 a P7 | feito (#653) |
| P8b | A ligação do app ao atualizador: o daemon monta a rota `desktop` da config, o app grava o `desktop-presence.json` e atende o pedido de sair; os avisos do app viram eventos | 3 | P5, P8 | P6, P7 | feito |
| P9 | e2e do app na CI nos três sistemas e os jobs de instalação | 4 | P5 a P8 | nada | feito (#673, #674, N465); o ramo sem bandeja, no P9c (#676) |
| P9c | O e2e simula a falta de bandeja no hook de teste e confere que fechar a janela sai do app (N465) | 4 | P9 | P10 | feito (#676) |
| P10 | Aceite da fase e o roteiro do dono | 4 | P1 a P9 | nada | feito (#678, N466; o roteiro, [phase13-acceptance](reference/phase13-acceptance.md)) |
| P11 | A casca Tauri no Windows atrás do mesmo contrato (N455), depois de medir as teclas numa sessão interativa | 5 | P5, P7, P9 | nada | a fazer |
| P12 | Janela "Sobre o OTheater" (N456): a tela `/about` da web com a cortina abrindo, primeiro no mockup, e o acesso pelo menu, pela bandeja, pela paleta e pela Ajuda, mais o splash | 2 | P3; a parte do app, P5 | P5, P6 | P12a feito (#651); a parte do app feita (#667, N463) |

**Ondas.**
- **1:** P1 a P4, em paralelo, porque nenhum depende do framework. O P1 termina com a pergunta ao dono.
- **2:** P5 e P6, só depois da decisão da Q6/N7. O P12 começa junto: a tela no mockup não depende de nada, e a parte do app (menu, bandeja e splash) espera o P5.
- **3:** P7 e P8. O P8 pode começar logo depois da decisão, porque mexe só no atualizador.
- **4:** P9 e P10.
- **5:** P11, que não bloqueia o aceite da fase. A troca da casca do Windows só vale depois de o P11 passar no e2e e no instalador **[proposta]**.

## Critério de aceite

O da arquitetura (§10):
- instalar e desinstalar numa máquina limpa, nos três sistemas, pelos instaladores atuais (D3);
- fechar a janela sem interromper a peça: com `app.desktop.close: tray` e com `quit`, a peça em curso continua no daemon;
- todas as ações da tabela da N39 funcionam pelo atalho e pela paleta, no Linux, no Windows e no macOS.

Também:
- a janela abre a web do daemon sem pedir token ao Produtor (D2), e a web, dentro do app, usa as teclas da superfície `desktop` (Ctrl+N, Ctrl+W, Ctrl+T e Ctrl+Tab, que o navegador reserva);
- o chat rápido global abre com o app só na bandeja;
- uma atualização troca o daemon e o app juntos, e uma falha na checagem de saúde volta os dois (D3).

O macOS é conferido na CI (runner `macos`), mas as teclas num Mac de verdade e o olhar visual ficam no roteiro do dono (P10).

## Chaves de configuração

Todas **[proposta]**, salvo as que as decisões ou a arquitetura já fixaram. O padrão vem primeiro.

| Chave | Modos ou valores (padrão primeiro) | Passo | Origem |
|---|---|---|---|
| `app.desktop.close` | `tray`, `quit` | P5 | D4 (N454) |
| `app.desktop.start` | `manual` (abre só quando o Produtor abre), `login` (abre no logon, na bandeja) | P5 | [proposta] |
| `app.desktop.instance` | `single` (um segundo app foca a janela que já existe), `multi` | P5 | [proposta] |
| `app.desktop.no_service` | `assistant` (abre o assistente do daemon, 5.7, que instala o serviço), `message` (só explica e mostra o comando) | P5 | §10 (o assistente) e os modos [proposta] |
| `app.desktop.zoom` | `remember` (guarda o zoom no layout `desktop`), `reset` | P5 | [proposta] |
| `app.desktop.gpu` | `auto`, `off` (desliga a aceleração, para o Linux com problema de gráficos) | P5 | [proposta]; no Electron, a troca de `app.disableHardwareAcceleration()` (R2) |
| `app.quick_chat.shortcut` | `Ctrl+Alt+K` (o do Claude Desktop, N39), outra combinação (campo livre validado), `off` | P6 | §5.13; o campo livre, N459 |
| `app.quick_chat.target` | `new_chat` (chat genérico novo), `last_scenario`, `ask` | P6 | N459 (o seletor da janela muda só a mensagem atual) |
| `app.deep_link` | `on` (registra `otheater://` na instalação), `off` (recusa o link com o motivo `disabled`; copiar link dá o endereço http) | P6 e P7 | §5.13 (copiar link); os modos, N459 |
| `app.desktop.about.splash` | `first_run` (a arte do Sobre na primeira abertura do app), `off`, `always` | P12 | N456 (dono), como o `tui.about.splash` |
| `web.about.curtain` | `auto` (a cortina abre ao mostrar a tela; com `prefers-reduced-motion`, já aparece aberta), `once` (anima só na primeira vez da sessão), `off` (sempre aberta) | P12 | a animação é do dono (N456); os modos, N463 (dono) |
| `app.desktop.about.splash_min` | duração, padrão `2500ms` (2,5 s; de `0` a `10s`): o tempo mínimo do splash na tela; com `0`, ele fecha assim que a janela principal carrega | P12 | N463 (dono); de reinício |
| `app.desktop.update_restart` | `idle` (o app reinicia junto da troca, quando a caixa de texto está vazia), `ask`, `next_start` | P8 | [proposta]; segue `updates.apply_when` (N73) |
| `app.desktop.update_quit_timeout` | duração, padrão `60s` (de `5s` a `30m`): quanto o atualizador espera o app sair depois do pedido | P8b | N458 (dono); vale a quente |
| `app.desktop.update_ask_timeout` | duração, padrão `5m` (de `10s` a `1h`): quanto o app espera a resposta de "Reiniciar agora?" no modo `ask`; sem resposta, vale "não" | P8b | N458 (dono); vale a quente |
| `app.desktop.update_poll` | duração, padrão `500ms` (de `100ms` a `10s`): o intervalo com que o atualizador confere se o app saiu | P8b | N458 (dono); vale a quente |
| `api.chat.client_id_dedupe` | `on` (o daemon descarta a mensagem cujo `clientId` já aceitou no cenário e só a confirma de novo), `off` | P6 | N462 (dono); de reinício |
| `api.chat.client_id_window` | duração, padrão `10m`: quanto tempo o daemon lembra um `clientId` depois da aceitação | P6 | N462 (dono); de reinício |
| `api.chat.client_id_max` | inteiro, padrão `1000`: os `clientId` lembrados ao mesmo tempo, somando todos os cenários; o mais velho sai primeiro | P6 | N462 (dono); de reinício |
| `app.keymap.preset` | `claude` (padrão no app), `agents`, `classic` | P3 | §5.13 (N39, N398) |

A casca de cada alvo é uma **chave de build**, não de usuário: `desktop.shell` em cada alvo do `tools/release/release.config.json`, com os modos `electron` (padrão nos três alvos) e `tauri` **[proposta]** (N455). O P5 a cria; o P11 só muda o alvo `win32-x64` para `tauri` quando o Tauri passar.

As opções do instalador não são chaves: `/COMPONENTS` do Inno Setup e `--desktop yes|no` do `install.sh` [proposta], com o app incluído por padrão.

## Eventos

Todos **[proposta]**. Pela regra do dono, todo aviso do app também vira evento. O app grava pelo daemon (P2), e o daemon recusa nomes fora do prefixo `desktop.`.

| Evento | Quando | Passo |
|---|---|---|
| `desktop.started` / `desktop.quit` | o app abre ou sai (com a versão, o sistema e o framework) | P5 |
| `desktop.closed_to_tray` | a janela fechou e o app ficou na bandeja | P5 |
| `desktop.no_service` | o app não achou o daemon e abriu o assistente ou a mensagem | P5 |
| `desktop.shortcut_unavailable` | o sistema recusou um atalho global ou um acelerador (outro app usa a combinação) | P5 e P6 |
| `desktop.quick_chat.sent` | o chat rápido mandou uma mensagem: `{mode, target, scenarioId?}`, sem o texto (N459, N460) | P6 |
| `desktop.quick_chat.rejected` | o app recusou uma mensagem da página do chat rápido: `{reason: sender \| payload, channel}`, sem o conteúdo, no máximo um por minuto por par (N460) | P6 |
| `chat.message_deduplicated` | o daemon descartou uma mensagem repetida do chat: `{clientId}`, `scenarioId` no envelope, sem o texto, no máximo um por (cenário, `clientId`); é do daemon, não do app (N462) | P6 |
| `desktop.about.rejected` | o app recusou uma mensagem da página do Sobre: `{reason: sender \| payload, channel}`, sem o conteúdo, no máximo um por minuto por motivo e canal (N463) | P12 |
| `desktop.about.load_failed` | a página do Sobre não carregou na janela: `{kind: window \| splash}` (N463) | P12 |
| `desktop.about.state_failed` | o app não leu ou não gravou o arquivo de estado que guarda que o splash já foi mostrado: `{reason: read \| write}`; com `first_run`, o splash volta na abertura seguinte (N463) | P12 |
| `update_web_not_placed` / `update_web_rollback_failed` | o atualizador não trocou a web (o daemon novo fica) ou não a devolveu na volta; avisos do daemon que também são eventos (N464) | P7b |
| `desktop.deep_link.opened` / `.rejected` | um link `otheater://` foi aberto ou recusado | P6 |
| `desktop.gpu_fallback` | o app desligou a aceleração depois de uma falha do motor | P5 |
| `daemon.update.*` | já existem; ganham o campo `components` (`daemon`, `desktop`) | P8 |
| `desktop.tray_unavailable` | o sistema não tem bandeja: fechar a janela sai do app | P8b |
| `desktop.navigation_blocked` | a janela recusou um endereço que não é da web, com o `kind` (`file`, `data`, `javascript`, `otheater`, `other`), nunca o endereço | P8b |
| `desktop.config_unreadable` | o app não conseguiu ler a configuração do daemon e usou os padrões | P8b |
| `desktop.event_stream_failed` | o fluxo de eventos do daemon caiu (`unreachable`, `rejected`, `invalid`), uma vez por queda | P8b |
| `desktop.presence_unavailable` | o app não pôde deixar o `desktop-presence.json` (`no_data_dir`, `write_failed`) | P8b |

## Detalhe dos passos

### P1. Medição Electron × Tauri (D1)

Spike descartável em `spikes/desktop-shell/`, com duas cascas mínimas, `electron/` e `tauri/`, que fazem a mesma coisa:
- abrem a web do daemon com o código de uso único, com o daemon rodando com o fake-agent;
- registram o atalho global Ctrl+Alt+K e os aceleradores de Ctrl+N, Ctrl+W, Ctrl+T e Ctrl+Tab;
- mostram o ícone na bandeja e ficam nela ao fechar.

O que se mede, nos três sistemas (Linux na máquina do dono e nos runners; Windows e macOS só nos runners):
1. **Tamanho:** o instalador e a pasta do app, sem e com compressão.
2. **Memória:** RSS da casca, ociosa e com a peça do fake-agent a 60 s de eventos na tela.
3. **Fidelidade:** a captura das telas da Fase 12 dentro da casca, comparada com o mockup pelo mesmo comparador do `web-fidelity`, com o mesmo limite. No Tauri, isso mostra a diferença do WebKitGTK e do WKWebView para o Chromium.
4. **Teclas:** quais das combinações da N39 chegam à página e quais o motor ou o sistema seguram; o atalho global com a janela escondida.
5. **Custo na CI:** tempo de build, pacotes do sistema que o job precisa (o WebKitGTK no Linux, no Tauri) e cache.
6. **Riscos de licença:** o pacote de avisos que cada um exige (o Chromium traz muitos), conferido por `tools/verify/policy.json`.

O resultado vai num relatório em `spikes/desktop-shell/RESULTADO.md`, com as marcas [V] e [S], e numa pergunta ao dono por múltipla escolha, com a recomendação que sair dos números. Depois da resposta, a Q6/N7 fica decidida no docs/13 e na §12 (item 7), e as linhas da §5.13, da §6.0 e do layout dos pacotes passam a nomear só o escolhido.

Nada do spike vai para o produto. Rodar o `cargo` e o `npm` do spike baixa dependências: os downloads entram só pela CI ou com o ok do dono, como os da Fase 10.

**Resultado (2026-12-07)** [V: runs 47732585017 e 47735738396 do workflow `spike-desktop-shell`, PR #647; o relatório completo é o `spikes/desktop-shell/RESULTADO.md`]:

| Medida | Electron | Tauri |
|---|---|---|
| Pasta do app (Linux, Windows, macOS) | 274, 358 e 257 MiB | 12, 9,3 e 10,7 MiB |
| Build na CI | de 2 a 11 s | de 145 a 317 s |
| Memória (PSS no Linux) | 387 MiB | 549 MiB |
| Fidelidade (limite 0,002) | passa do limite; mais perto da referência nas 9 telas | passa do limite |
| Teclas | iguais no Linux e no macOS | variam por sistema |
| Atalho global, bandeja, fechar para a bandeja | ok nos três sistemas | ok nos três sistemas |
| Pacotes do sistema no Linux | nenhum | 170 pacotes (252 MiB) |
| Avisos de licença | 5,3 MiB | de 2,0 a 2,3 MiB |

As teclas no Windows ficaram [N] nas duas cascas: o runner não tem sessão interativa. Por isso a casca do Windows fica no Electron até o P11 medir as teclas do Tauri numa sessão interativa. Com o resultado, o dono decidiu a Q6/N7 (N455).

### P2. O que o app pede ao daemon

Sem framework, para servir aos dois:
- **`ot web --json`** imprime `{ url, expiresAt, dataDir }` com o código de uso único, sem abrir nada. A casca chama o `ot` que está ao lado dela e não lê o token. Isso funciona igual numa casca em Node ou em Rust.
- **Rota de evento do cliente:** `POST /v1/client-events`, com o token ou o cookie, que grava um evento com o prefixo `desktop.` e um esquema por nome, conferido pelo zod do `packages/protocol`. Um nome fora da lista é recusado com 400.
- **Superfície na web:** a web passa a usar a superfície `desktop` quando a casca diz que está dentro dela (um parâmetro `surface=desktop` na URL do código, guardado na sessão). Assim, a paleta, a ajuda e a tela de atalhos mostram as teclas do desktop.
- **Layout:** `LAYOUT_INTERFACES` ganha `desktop`, para o zoom e o tamanho da janela.

### P3. Teclas da superfície `desktop` e o menu

- O preset `claude` ganha as teclas da superfície `desktop`: as da web, mais as que o navegador reserva (Ctrl+N, Ctrl+W, Ctrl+T, Ctrl+Tab e Ctrl+Shift+Tab), na forma da tabela da N39. A variante `mac` segue a regra `claudeMacCombo`.
- Uma função pura `desktopMenu(registry, preset, platform)` gera o modelo do menu nativo (grupos, rótulos em pt-BR e en e aceleradores no formato do framework escolhido, por um adaptador pequeno). O menu, a paleta, a ajuda e a tela de atalhos saem do mesmo registro.
- A checagem de conflito do registro passa a valer também para a superfície `desktop`.

### P4. Conferência do preset `claude`

Uma ferramenta em `tools/claude-keymap-check/` lê, na máquina do dono, os aceleradores do Claude Desktop instalado, como na N39, e compara com o preset `claude`. A saída é só uma lista de diferenças (ação, combinação esperada e encontrada) para o dono decidir.
- Nada do Claude Desktop é copiado para o repositório: nem código, nem texto, nem ícone. A ferramenta não roda na CI.
- O Linux fica [V]. As teclas do macOS continuam [N] até a conferência num Mac, que vai no roteiro do dono (P10).
- A divergência conhecida da tecla do menu de modelo (Ctrl+Shift+. no registro e Cmd+Shift+I na tela de atalhos do Claude) entra na lista.

### P5. `packages/desktop`

Depois da decisão da Q6/N7 (N455):
- **Contrato neutro de casca:** uma interface que o resto do app usa sem saber a casca: janela, bandeja, menu, atalho global, instância única, link profundo, abrir fora e o pedido de sair. O contrato fica em TypeScript em `packages/desktop`; a casca Electron o implementa no processo principal, e a Tauri (P11) o implementará pelos comandos do Rust **[proposta]** quanto aos nomes e à forma.
- **Casca Electron** nos três sistemas, escolhida pela chave de build `desktop.shell` (padrão `electron`). O menu usa o `toElectronAccelerator` do P3.
- **Janela:** chama `ot web --json` e carrega a URL. Sem daemon, segue `app.desktop.no_service`: abre o assistente de configuração do daemon (5.7) e, com o serviço no ar, carrega a web.
- **Instância única, bandeja e fechar** (D4, `app.desktop.close`). Sair pela bandeja ou por Ctrl+Q fecha só o app; o daemon continua.
- **Menu nativo** gerado pelo `desktopMenu` (P3), com as teclas ativas do preset e dos `overrides`.
- **Navegação travada:** a janela só abre a origem do daemon; um link externo vai ao navegador do sistema (`xdg-open` no Linux).
- **Ícones e nome:** os do OTheater. Nada do Claude é copiado (N39).

### P6. Chat rápido global e `otheater://`

- **Chat rápido:** uma janela pequena, aberta pelo `app.quick_chat.shortcut` mesmo com o app só na bandeja. Ela é uma tela da web (a rota nova `/quick`), para não haver um segundo desenho. Antes de implementar, a tela entra no mockup e passa pela revisão do dono, como no P1 da Fase 12 (D1 do docs/32).
- **`otheater://`:** o link do cenário (copiar link, N39) abre o app no cenário. O registro do esquema é feito pelo instalador (P7). Um link com outro destino que não um cenário conhecido é recusado, com evento.
- **Decisões (N459, 2026-12-07):** o dono aceitou as 18 recomendações do P6 e do P7. O P6 saiu em três partes: o P6a pôs a tela `#demo=quick` no mockup (#655), o P6b fez o link `otheater://scenario/<id>` com a chave `app.deep_link` (#656), e o P6c implementa o chat rápido no app (a rota `/quick`, a janela, o atalho global e as duas chaves `app.quick_chat.*`), conforme o mockup e a N459.
- **P6c feito (#659 e #660; decisões na N460, 2026-12-07):** a web ganhou a rota `#/quick` e o app, a segunda janela (sem moldura, sempre no alto, 640 × 200..360), o atalho `app.quick_chat.shortcut`, o item "Chat rápido" da bandeja e a ponte `window.otheaterDesktop.quickChat` (`sent`, `close`, `draft`, `setHeight`) num preload isolado, que confere o remetente e valida com zod. No #659, "entregue" era: a conexão abriu, a mensagem saiu e não voltou erro em 700 ms (N460). Desde o #663 (N461), o daemon confirma a mensagem que traz `clientId` com o quadro `message_accepted`, e o chat rápido manda a chave de idempotência como `clientId` e espera a confirmação por até 8 s. Desde o #665 (N462), o daemon descarta as repetições pelo `clientId`, no cenário inteiro, e só as confirma de novo (`api.chat.client_id_dedupe`, `client_id_window` e `client_id_max`; evento `chat.message_deduplicated`). O evento `desktop.quick_chat.rejected` saiu no #662. O "último cenário" fica no `localStorage` da web; sem ele, a mensagem abre um chat novo. Os valores do P6c (8 s para conectar e para a confirmação, 640 × 200..360, 20 avisos, o nome "Chat rápido HH:MM") ficam fixos, sem chave (N460). **[N]** não foi visto num Electron real nem no Wayland.

### P7. O app nos instaladores e no release

- **Release:** o `tools/release` passa a montar, em cada alvo, a pasta do app gerada pelo empacotador do framework (sem o instalador dele), junto com a pasta `web` do daemon.
- **Windows:** o `otheater.iss` ganha o componente "App desktop" (marcado por padrão), o atalho no menu Iniciar e o registro de `otheater://` na raiz HKA (HKCU na instalação por usuário, HKLM para todos; N459). A desinstalação remove tudo.
- **Linux e macOS:** o `install.sh` ganha `--desktop yes|no` (padrão `yes`, N459; também `OT_INSTALL_DESKTOP`) e instala o `.desktop` com o esquema (Linux) ou o `.app` em `~/Applications` (macOS), sem assinatura de código (N247).
- **Avisos de licença:** os avisos do framework (e os do Chromium, se for o Electron) entram em `THIRD_PARTY_NOTICES`, conferidos pela política.

### P7b. A web no release

- **Feito (#671, fechou o issue #668; decisões na N464, 2026-12-08):** os workflows `dist-sea`, `dist-install-sh` e `dist-setup` buildam a web com `OT_WEB_VERSION`, `OT_WEB_COMMIT` e `OT_WEB_BUILD_TIME`, e o release gera `otheater-web-<versão>-<plataforma>.tar.gz` (com os `.map` e o `THIRD_PARTY_NOTICES-web.md`, até 256 MiB), listado no manifesto como asset `web` e exigido pelo `assemble`. A pasta `web` fica ao lado do daemon no SEA (conferida pelo `smoke --web`), em `bin/web` no `install.sh` e em `{app}\web` no setup. No atualizador, a web é trocada junto, mas não bloqueia: o daemon novo fica, com os avisos `update_web_not_placed` e `update_web_rollback_failed`, que também são eventos.
- **Falta [N]:** os caminhos em macOS e Windows reais e o ensaio do `release.yml`, que não roda em PR.

### P8. O app no atualizador

- O manifesto da N73 passa a listar o app como mais um componente, com SHA-256 próprio, sob a mesma assinatura Ed25519.
- A troca e a volta (`apply/swap.ts` e `apply/recover.ts`) tratam a pasta do app junto com a do daemon: ou trocam os dois, ou nenhum.
- Com o app aberto, a troca segue `app.desktop.update_restart`. No Windows, o app aberto trava os próprios arquivos; o atualizador pede ao app que saia antes (pela API) e o abre de novo depois.

### P8b. A ligação do app ao atualizador

O P5 e o P8 saíram separados; o P8b os liga, como decidido pelo dono na N458:
- **Daemon:** a rota `desktop` do atualizador sai da configuração em vigor na hora da troca (`desktopRouteFromConfig`), com os modos de `app.desktop.update_restart` e as três durações acima, todas a quente.
- **Presença:** depois de carregar a página, o app grava o `desktop-presence.json` (`{v, pid, version, exe, startedAt}`, com `startedAt` em milissegundos) na pasta de dados do daemon, que ele lê do `dataDir` de `ot web --json`. O arquivo é escrito inteiro (arquivo temporário e `rename`) e só é apagado, na saída, se o pid dentro dele for o do próprio app.
- **Pedido de sair:** o app assina `desktop.update.quit_requested` pelo fluxo de eventos. Em `idle` sai na hora (o gancho `isIdle` espera o chat rápido do P6); em `ask` mostra "Reiniciar agora para atualizar para X?" e, sem resposta no tempo, vale "não". Ao sair grava `desktop.quit` com `reason: update`. Um pedido mais velho que o `timeoutMs` é descartado (repetição depois de reconexão).
- **Avisos viram eventos:** os cinco eventos novos da tabela acima. Ficam sem evento, porque não há para quem mandá-lo ou ele seria circular: `ot` ausente e falha do `ot init` (não há daemon), falta do cookie de sessão (não há como chamar a API), fila de eventos cheia ou envio que falha (o evento usaria o mesmo canal), zoom não salvo e leitura do catálogo de textos (ruído local).

### P9. e2e e instalação na CI

- **e2e:** com o Electron, o `_electron` do Playwright; com o Tauri, o `tauri-driver` (WebDriver) [S]. Ele abre o app com o fake-agent e confere as ações da N39 pelo atalho e pela paleta, fechar a janela com a peça rodando e o chat rápido.
- **Instalação:** os jobs `dist-setup`, `dist-install-sh` e `dist-acceptance` instalam e desinstalam o app numa máquina limpa nos três sistemas.
- O job do app roda só quando `packages/desktop`, `packages/web`, `packages/client/src/ui` ou os instaladores mudam, para não pesar a fila.

- **Feito (#673 e #674; decisões na N465, 2026-12-08):**
  - **e2e** (`packages/desktop/e2e/desktop.ts`, job `desktop-e2e` em ubuntu com xvfb, windows e macos): o `_electron` do `playwright-core` abre o app contra o daemon do harness da web com o fake-agent e confere a abertura, as ações da N39 pela tecla, pela paleta e pelo menu nativo, a janela Sobre, o chat rápido (atalho global, mensagem e recibo) e o fechar da janela (`close: tray` e `close: quit`). Um hook carregado com `-r` (`main-hook.cjs`) aciona os atalhos globais e o menu nativo, que o Playwright não alcança.
  - **Instalação:** o `dist-setup` (Windows) confere o executável real do app, o atalho, o `otheater://` em HKCU ou HKLM, a atualização por cima, `/COMPONENTS=` e a desinstalação; o `dist-install-sh` (Linux e macOS) confere `OT_INSTALL_DESKTOP=no`, o padrão com o `.desktop` e o `xdg-mime` (Linux) ou o link e o `Info.plist` (macOS), `--desktop no` e `yes` e a desinstalação. O `dist-acceptance` fica sem o app (N465).
  - **Ramo sem bandeja (P9c, #676):** com `OT_E2E_NO_TRAY=1`, o hook faz o `setToolTip` do `Tray` lançar; uma terceira execução confere `desktop.tray_unavailable`, a falta do menu de bandeja e que fechar a janela sai do app (`desktop.quit`, `reason: user`). Passou nos três sistemas [V]. A seção `close` com bandeja passou a exigir o ramo da bandeja.
  - **Falta:** o ramo sem bandeja num sistema de verdade (GNOME sem extensão de bandeja) fica no roteiro do dono (P10). [N] Tauri não tem e2e (P11).

### P10. Aceite da fase

O aceite automático é o P9 verde. O roteiro do dono, em `docs/reference/phase13-acceptance.md`, fica com o que exige o dono: instalar pelo release na máquina dele, o olhar visual, a conferência do P4 e as teclas num Mac de verdade. O roteiro diz o que já foi coberto pela CI.

- **Feito (2026-12-09; decisões na N466):** o levantamento critério × teste × PR e o roteiro estão em [docs/reference/phase13-acceptance.md](reference/phase13-acceptance.md). Ao cruzar o critério com o e2e, três partes não estavam cobertas, e o #678 as pôs no `desktop-e2e`: a peça do `fake-agent` continua no daemon depois de fechar a janela (com bandeja, sem bandeja e com `quit`); as teclas que o navegador reserva (Ctrl+N, Ctrl+W, Ctrl+T, Ctrl+Tab e Ctrl+Shift+Tab) dentro do app, com Ctrl+W sem fechar a janela; e o chat rápido aberto com a janela principal na bandeja.
- **Falta [N]:** o roteiro do dono (o release instalado, o olhar visual, o GNOME sem bandeja, o atalho global no Wayland, a conferência do P4 e um Mac de verdade).

### P12. Janela "Sobre o OTheater"

Segue a ideia da janela Sobre da TUI (N404), decidida pelo dono em 2026-12-07 (N456):
- **Tela da web**, a rota nova `/about`, como o chat rápido do P6: no app, ela abre numa janela pequena própria; na web, como uma sobreposição. Não há um segundo desenho.
- **A cortina abrindo:** a arte da cortina de palco da TUI (cortina vermelha, o letreiro OTHEATER com o gradiente do dourado ao lilás e o piso do palco) vira HTML e CSS, e a cortina se abre ao mostrar a tela, revelando o letreiro e o conteúdo. A animação respeita `prefers-reduced-motion` e a chave `web.about.curtain`. O desenho é próprio, como na N404.
- **Conteúdo,** o mesmo da TUI: a versão e o build do app, o daemon (versão e estado), a licença, os créditos e os links. Os créditos mostram as dependências diretas da web e da casca; "todas as dependências" abre o `THIRD_PARTY_NOTICES` **[proposta]**. A origem da versão e do estado do daemon (a rota `/v1/status` de hoje ou uma rota nova) fica **[N]** até o P12 conferir.
- **Acesso,** pelas quatro formas (dono): o item "Sobre o OTheater" no menu Ajuda (no macOS, no menu do app, como o sistema pede), a paleta, o menu da bandeja e o link no rodapé da Ajuda. No registro, a ação `help.about` ganha as superfícies `web` e `desktop` e o grupo `help` do menu; o papel nativo `about` entra em `UI_MENU_ROLES` **[proposta]**.
- **Splash:** com `app.desktop.about.splash: first_run` (padrão, dono), a tela abre sozinha na primeira abertura do app, com a cortina, e fecha com Esc, com um clique ou quando a web termina de carregar **[proposta]** quanto ao jeito de fechar.
- **Ordem:** primeiro a tela entra no mockup (`app.html`) e passa pela revisão do dono, como no P1 da Fase 12 (D1 do docs/32); só depois a web e o app a implementam. A fidelidade da tela entra no `web-fidelity`, com a cortina já aberta.
- **Feito (P12a, #651; o app, #667; decisões na N463, 2026-12-08):** a web ganhou as rotas `#/about` (sobreposição na web, janela própria no app) e `#/about/splash`; a versão e o estado do daemon vêm de `GET /v1/status`, e o modo da cortina, de `GET /v1/config`. O app abre uma janela única (a segunda chamada só dá foco), pelo menu Ajuda (no macOS, o menu do app), pela bandeja, pela paleta e pelo rodapé da Ajuda. O splash fica no mínimo `app.desktop.about.splash_min` na tela e fecha com Esc, com um clique ou quando a janela principal termina de carregar. O build da web lê `OT_WEB_VERSION`, `OT_WEB_COMMIT` e `OT_WEB_BUILD_TIME`, e o release gera a web desde o P7b (#671, N464). [N] a janela real do Electron e o menu do macOS não foram vistos.

### P11. A casca Tauri no Windows

Depois do aceite, sem bloqueá-lo (N455):
- **Medir as teclas** do Tauri no Windows numa sessão interativa (no Windows do dono ou num runner com sessão de usuário), as mesmas combinações da N39 do P1. Se o WebView2 segurar alguma tecla que o Electron entrega, o resultado volta ao dono antes da troca.
- **Casca Tauri** atrás do mesmo contrato do P5, com o `toTauriAccelerator` do P3 e o plugin oficial `global-shortcut` [S].
- **Release e instalador:** o alvo `win32-x64` passa a `desktop.shell: tauri`; o Inno Setup instala a pasta do Tauri; o atualizador da N73 troca a pasta como no P8; os avisos de licença do Tauri entram na política.
- **e2e e instalação:** os mesmos do P9 no Windows, com o `tauri-driver` [S].

## Fora desta fase

- A assinatura de código do Windows e do macOS (N247) e o notarizar do macOS.
- O instalador e o atualizador próprios do framework (D3).
- Linux ARM e macOS Intel, que não são alvos do release (`release.config.json`).

## Riscos

- **R1. A medição pode não separar os dois com clareza** **[N]**. Mitigação: o relatório do P1 traz os números lado a lado e a recomendação, e a decisão é do dono.
- **R2. O WebKitGTK no Linux** tem problemas de gráficos e pode divergir da fidelidade conferida no Chromium **[S: v2.tauri.app]**. Mitigação: o P1 mede no Linux do dono (AMD) e nos runners; a chave `app.desktop.gpu` cobre o caso de falha.
- **R3. O tamanho do Electron** (o Chromium dentro do app) pesa no release e no download do atualizador **[S]**. Mitigação: o P1 mede; o app é um componente opcional no instalador (P7).
- **R4. O atalho global pode estar ocupado** por outro app, ou ser recusado pelo Wayland **[N]**. Mitigação: o evento `desktop.shortcut_unavailable`, o aviso na tela e a chave `app.quick_chat.shortcut`.
- **R5. Sem assinatura de código**, o SmartScreen e o Gatekeeper avisam na instalação (N247) **[S]**. Mitigação: o roteiro do dono documenta o aviso; a assinatura fica fora da fase.
- **R6. O macOS só pela CI.** As teclas num Mac de verdade ficam [N] até o roteiro do dono.
