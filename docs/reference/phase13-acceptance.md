# Aceite da Fase 13: critério × teste × PR

Levantamento do P10 (2026-12-09, horário de São Paulo; branch `docs/p10-aceite`). Cruza o critério de aceite da Fase 13 ([docs/33](../33-PLANO-DA-FASE-13.md), "Critério de aceite"; [arquitetura §10](../framework-ideas/arquitetura.md)) com o teste que cobre cada parte dele e os PRs que a entregaram. O critério junta três itens da arquitetura e três do plano; a tabela os abre um a um. O que só o dono pode conferir (o release instalado na máquina dele, o olhar visual, a conferência do P4, o GNOME sem bandeja, o Wayland e um Mac de verdade) vai para o roteiro, na última seção. O P11 (a casca Tauri no Windows) não bloqueia o aceite (N455) e não entra aqui.

**Marcas.** **[V]** conferido aqui: a leitura dos testes e dos workflows da main e o resultado das runs da tabela "Na main" (`gh run view`). **[S]** fonte secundária: nenhuma usada. **[N]** não confirmado: nenhum vitest nem e2e rodou localmente para este levantamento (ordem do dono); os resultados são os da CI.

**O que o e2e prova e o que não prova.** `packages/desktop/e2e/desktop.ts` abre o app Electron de verdade (o `_electron` do `playwright-core`) contra o daemon do harness da web (`packages/web/e2e/daemon-harness.ts`), com o `fake-agent` em todos os papéis, nos três sistemas (job `desktop-e2e`: ubuntu com xvfb, windows e macos). O app acha o daemon como acharia na máquina do dono: chama `ot web --json --surface desktop` e entra pelo código de uso único. Um hook carregado no processo principal (`e2e/main-hook.cjs`) guarda as funções dos atalhos globais, do menu da bandeja e do menu nativo e as chama, porque o Playwright não alcança o que o sistema desenha. O que **não** prova: que o sistema entrega a tecla global ao Electron (no Wayland, R4), que o ícone da bandeja aparece, o olhar das janelas e um GNOME sem bandeja de verdade (o ramo sem bandeja é simulado no hook, P9c). A instalação é provada por outros jobs (`dist-setup` e `dist-install-sh`), em máquinas limpas dos runners, com os pacotes montados na própria CI, não com um release publicado.

## Critérios

Os caminhos são relativos à raiz do repositório. `e2e` é `packages/desktop/e2e/desktop.ts`, com as seções `start`, `keys`, `palette`, `browser-keys`, `menu`, `about`, `quick`, `close`, `close-quit` e `close-no-tray`, em três execuções (`close: tray`, `close: quit` e `close: tray` sem bandeja).

| Critério | Teste (arquivo e seção ou `it`) | PRs que o entregaram |
|---|---|---|
| 1. Instalar e desinstalar numa máquina limpa, nos três sistemas, pelos instaladores atuais (D3) | **Windows:** job `dist-setup` (`installer/inno/test-install.ps1`): o executável real do app, o atalho do menu Iniciar, o `otheater://` em HKCU ou HKLM, a instalação por cima, `/COMPONENTS=` sem o app e a desinstalação. **Linux e macOS:** job `dist-install-sh` (`packages/daemon/src/updates/install-sh-real.test.ts`, em linux-x64 e darwin-arm64): `OT_INSTALL_DESKTOP=no`, o padrão com o `.desktop` e o `xdg-mime` (Linux) ou o link em `~/Applications` e o `Info.plist` (macOS), `--desktop no` e `yes`, a pasta `web` em `bin/web` e a desinstalação | P7 (#657), P7b (#671), P9 (#673) |
| 2. Fechar a janela sem interromper a peça, com `app.desktop.close: tray` e com `quit` | `e2e`, seções **`close`**, **`close-quit`** e **`close-no-tray`**: uma peça do `fake-agent` começa antes de fechar; com `tray`, a janela some, vem `desktop.closed_to_tray` e o app continua; com `quit` (e sem bandeja), vem `desktop.quit` e o app sai. Nos três casos a peça não é cancelada e avança no daemon depois de a janela fechar | P5 (#652), P8b (#654), P9 (#674), P9c (#676), P10 (#678) |
| 3. As ações da N39 pelo atalho e pela paleta, no Linux, no Windows e no macOS | `e2e`, seções **`keys`** (Ctrl+B, Ctrl+. e Ctrl+, na página da janela; Cmd no macOS), **`palette`** (Ctrl+K abre, a busca acha `layout.toggleSidebar` e o Enter a roda) e **`menu`** (o item do menu nativo manda a tecla à página). O resto do registro da N39 é coberto um a um pelo e2e de atalhos da web (`packages/web/e2e/shortcuts.ts`, no job `web-fidelity`), e as teclas da superfície `desktop` nos três presets e nas duas plataformas, por `packages/client/src/ui/desktop.test.ts` | P3 (#644), P3b (#649), P5 (#652), P9 (#674) |
| 4. A janela abre a web do daemon sem pedir token (D2), com as teclas da superfície `desktop` (Ctrl+N, Ctrl+W, Ctrl+T e Ctrl+Tab) | `e2e`, seção **`start`**: `desktop.started` com `framework: electron`, a página entra pelo código de `ot web --json --surface desktop` e mostra o projeto na barra lateral, sem token na tela. Seção **`browser-keys`**: no Electron real, Ctrl+T abre o menu de nova aba, Ctrl+W fecha uma aba sem fechar a janela, Ctrl+N abre o diálogo de projeto novo, Ctrl+Tab e Ctrl+Shift+Tab trocam o cenário ativo (no macOS, Cmd, menos nas duas com Tab). A superfície e as teclas: `packages/web/src/surface.test.ts` e `packages/client/src/ui/desktop.test.ts` (`gives the claude preset the keys of the web plus the ones a browser keeps`) | P2 (#645), P3 (#644), P5 (#652), P9 (#674), P10 (#678) |
| 5. O chat rápido global abre com o app só na bandeja | `e2e`, seção **`quick`**: o atalho global (`Ctrl+Alt+K`) abre a janela, a mensagem sai com Enter e só conta depois do `message_accepted` do daemon (`desktop.quick_chat.sent`, sem o texto); o item da bandeja a abre de novo e o Esc a fecha. Seção **`close`**: com a janela principal já na bandeja, o atalho abre o chat rápido e a principal continua escondida | P6a (#655), P6c (#659, #660, #662, #663, #665), P9 (#674), P10 (#678) |
| 6. Uma atualização troca o daemon e o app juntos, e uma falha de saúde volta os dois (D3) | `packages/daemon/src/updates/apply/applier.test.ts`: `swaps the daemon and the app together, and keeps the old app at previous/desktop/`, a abertura do app de novo depois da troca, `takes both back when the new daemon does not start` e `takes both back when the health never turns good`; a rota `desktop` da config, em `desktop-route.test.ts`; a web junto, sem bloquear (`update_web_not_placed`), pelo P7b. Rodam no job `linux-tests` | P8 (#653), P8b (#654), P7b (#671) |
| 7. O macOS conferido na CI | `desktop-e2e (macos-latest)` (as três execuções do `e2e`) e `dist-install-sh` em darwin-arm64. As teclas num Mac de verdade e o olhar visual ficam no roteiro | P9 (#673, #674) |

O que a fase entregou além do critério, e que o automático também cobre: a janela Sobre pelo menu e pela bandeja (seção `about`, P12, #651, #667 e #669), o link `otheater://scenario/<id>` (testes do P6b, #656) e a conferência do preset `claude` contra o Claude Desktop (ferramenta do P4, #646, que só roda na máquina do dono).

## Na main

O `desktop-e2e` roda em todo PR que mexe em `packages/desktop`, `packages/web`, `packages/client/src/ui` ou nos instaladores, e em todo push na main. O `Agent CI` não o roda.

| Workflow | Arquivo | O que prova | run |
|---|---|---|---|
| CI, job `desktop-e2e` | `.github/workflows/ci.yml` | os critérios 2 a 5 e 7, nos três sistemas | run 48205000408 da main (f923158e, #676): macos, ubuntu e windows passaram [V]. Com as seções novas do P10: run 48267691876 do #678 (f6aba1a0), as dez seções passaram nos três sistemas, e run 48270254298 da main (565a862a, #678) passou [V] |
| CI, jobs `linux-tests` 1 a 4 | `.github/workflows/ci.yml` | o critério 6 (`applier.test.ts`, `desktop-route.test.ts`), o `desktop.test.ts` e o `surface.test.ts` | run 48205000408 da main (f923158e, #676): passou [V] |
| Dist setup | `.github/workflows/dist-setup.yml` | o critério 1 no Windows | run 48205000439 da main (f923158e): passou [V] |
| Dist install.sh | `.github/workflows/dist-install-sh.yml` | o critério 1 no Linux e no macOS | run 48205000299 da main (f923158e): linux-x64 e darwin-arm64 passaram [V] |
| Dist acceptance e Dist SEA | `.github/workflows/dist-acceptance.yml`, `dist-sea.yml` | o daemon e a web no pacote (o app fica fora do `dist-acceptance`, N465) | runs 48199936551 e 48199936574 da main (cf33c5b0, #674): passaram [V] |

## O que fica para o roteiro

O roteiro mínimo do dono. O que a CI não prova, e por quê **[N]**:

- **Instalar pelo release, na máquina dele.** A CI instala pacotes montados na própria run; nenhum release foi publicado, e publicar é só do dono. Até lá, o app roda pelo código-fonte (passo a passo abaixo).
- **O olhar visual:** a janela principal, o splash com a cortina, a janela Sobre, o chat rápido e o ícone da bandeja. A fidelidade da web é conferida por pixels no `web-fidelity`; a casca em volta, não.
- **O GNOME sem bandeja.** O Fedora padrão não mostra ícones de bandeja sem extensão. O ramo sem bandeja é simulado no e2e (P9c); num GNOME de verdade, fechar a janela deve sair do app, com o evento `desktop.tray_unavailable`.
- **O atalho global no Wayland (R4).** No runner, a tecla é acionada pelo hook; se o Wayland recusar o `Ctrl+Alt+K`, deve vir o evento `desktop.shortcut_unavailable` e o aviso no terminal do app. Se o sistema aceitar o registro e mesmo assim não entregar a tecla, nada avisa: é o caso a observar.
- **A conferência do P4** com a ferramenta `tools/claude-keymap-check` contra o Claude Desktop instalado, e a lista de diferenças para o dono decidir.
- **As teclas num Mac de verdade e o menu do app no macOS** (R6), se houver um Mac.
- **O aviso do SmartScreen e do Gatekeeper** (R5, N247), só na instalação pelo release.

O que o automático já cobriu, e que o dono **não** precisa repetir: a instalação e a desinstalação nos três sistemas (critério 1); fechar a janela com a peça seguindo, com bandeja, sem bandeja e com `quit` (critério 2); as ações da N39 pela tecla, pela paleta e pelo menu nativo (critério 3); a entrada sem token e as teclas Ctrl+N, Ctrl+W, Ctrl+T e Ctrl+Tab dentro do app (critério 4); o chat rápido com a mensagem confirmada, inclusive com o app só na bandeja (critério 5); a troca e a volta do daemon e do app juntos (critério 6); a janela Sobre pelo menu e pela bandeja.

### Passo a passo do roteiro

Escrito em 2026-12-09, para começar de uma pasta de dados vazia, no Fedora do dono. A rodada em si é do dono **[N]**. Cada bug achado vira um issue com o rótulo `bug`.

**1. Preparar** (primeiro terminal, na raiz do repositório). O `fetch-electron` baixa o Electron uma vez, conferido pelo SHASUMS256 do pacote:

```bash
git pull --ff-only && pnpm install --offline --frozen-lockfile && pnpm build && pnpm --filter @otheater/web build && pnpm --filter @otheater/desktop fetch-electron
alias ot="node $PWD/packages/daemon/dist/cli.js" && export OT_DATA_DIR=~/ot-roteiro-f13 && mkdir -p "$OT_DATA_DIR"
ot daemon
```

**2. Abrir o app** (segundo terminal, na raiz, com o mesmo `OT_DATA_DIR`):

```bash
export OT_DATA_DIR=~/ot-roteiro-f13 && pnpm --filter @otheater/desktop dev
```

O app abre a web do daemon sem pedir código nem token. `Ctrl+C` no terminal fecha o app; o daemon continua.

**3. O que testar:**

- **A. A primeira abertura.** O splash com a cortina aparece por pelo menos 2,5 s (`app.desktop.about.splash_min`) e some quando a janela carrega; na segunda abertura, não aparece (`first_run`).
- **B. As teclas dentro do app.** Ctrl+T abre o menu de nova aba, Ctrl+W fecha uma aba (a janela não fecha), Ctrl+N abre o diálogo de projeto novo, Ctrl+Tab e Ctrl+Shift+Tab trocam de cenário, Ctrl+K abre a paleta, Ctrl+B esconde a barra lateral. Achado do P10 **[V]** no e2e: o diálogo de projeto novo não pega o foco ao abrir, e o Esc só o fecha depois de um clique dentro dele (o e2e usa o botão ×).
- **C. Fechar a janela.** Com uma peça rodando, fechar a janela:
  1. se o GNOME dele tiver bandeja (extensão AppIndicator), o ícone aparece e o app fica nela; o item da bandeja traz a janela de volta;
  2. se não tiver, o app sai; o terminal do app mostra, já na abertura, o aviso `the system has no tray: closing the window quits the app`, que também vai ao daemon como o evento `desktop.tray_unavailable`;
  3. nos dois casos, a peça continua no daemon (a web, aberta de novo, mostra que ela andou).
- **D. O chat rápido.** Com a janela principal fechada (na bandeja, se houver), `Ctrl+Alt+K` abre o chat rápido; uma mensagem curta vai a um chat novo, e a janela some. No Wayland, se o atalho não abrir, o terminal do app deve mostrar o aviso `the system refused the global shortcut of ...` (evento `desktop.shortcut_unavailable`, R4); se o atalho não abrir e o aviso não vier, é um bug; `app.quick_chat.shortcut` troca a combinação.
- **E. O link `otheater://`.** Copiar o link de um cenário pela web e abrir com `xdg-open "otheater://scenario/<id>"`: o app foca o cenário. Pelo código-fonte o esquema não está registrado (quem o registra é o instalador); este item vale depois da instalação pelo release.
- **F. A janela Sobre.** Pelo menu Ajuda, pela paleta e pela bandeja: a cortina abre, a versão do app e a do daemon aparecem, Esc fecha.
- **G. A conferência do P4.** Com o Claude Desktop instalado:

  ```bash
  pnpm --filter @otheater/tools-claude-keymap-check check
  ```

  A saída é a lista de diferenças entre o preset `claude` e o Claude Desktop instalado (padrão `/usr/lib/claude-desktop`; outra pasta por argumento ou por `OT_CLAUDE_DESKTOP_DIR`). Cada diferença é uma decisão do dono.
- **H. O olhar visual.** Temas claro e escuro, janela larga e estreita, o zoom (Ctrl+= e Ctrl+-) guardado entre aberturas (`app.desktop.zoom: remember`).
- **I. Depois de um release publicado pelo dono:** instalar pelo `install.sh` (Linux) e pelo `setup.exe` (Windows, com o aviso do SmartScreen, R5), abrir o app pelo menu do sistema, repetir o E e desinstalar. Num Mac, se houver: as teclas do B com Cmd e o menu do app.

## Escolhas deste passo

Decididas pelo dono em 2026-12-09, por múltipla escolha, iguais à recomendação (N466 do [docs/13](../13-DECISOES-EM-ABERTO.md)):

- **As duas lacunas do e2e foram fechadas no P10, não deixadas para o roteiro** (#678): a peça seguindo depois de fechar a janela (critério 2) e as teclas reservadas pelo navegador e o chat rápido com a janela na bandeja (critérios 4 e 5). O roteiro fica só com o que exige o dono.
- **O roteiro roda o app pelo código-fonte** (`pnpm --filter @otheater/desktop dev`) enquanto não há release, porque publicar é do dono; a instalação pelo release fica como o item I, para depois.
- **O critério 1 conta como coberto pelos jobs de instalação da CI**, que usam pacotes montados na run, numa máquina limpa do runner. O release em si (o `release.yml`) não tem ensaio em PR [N].
