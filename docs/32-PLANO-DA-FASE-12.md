# 32. Plano da Fase 12

Versão 1, de 2026-12-01. Este documento divide em passos a Fase 12 da [arquitetura](framework-ideas/arquitetura.md) (§10, "Fase 12 — Interface web"), com as seções 5.12 (acesso remoto e autodescoberta), 5.13 (mapa de teclas e capacidades do Claude Desktop) e 5.19 (navegador compartilhado e extensão). O formato segue o do [docs/31](31-PLANO-DA-FASE-10B.md).

A Fase 10b fechou em 2026-12-01 (#476 a #520, N382 a N384) [V: `git log`]. A Fase 12 começa depois dela (§12, item 12).

Pela autorização do dono de 2026-11-29 ("Pode seguir com as proximas fases com a dispensa de OK para merge."; N354), os PRs desta fase mesclam com a CI verde, por squash, sem o ok do dono em cada PR. O PR deste plano também. A exceção é o P1: a web só implementa um painel novo depois de o dono olhar o mockup estendido (D1).

**Regra central da fase:** a web segue **à risca** o mockup [`mockup/app.html`](framework-ideas/mockup/app.html) (ordem do dono, 2026-12-01: "Importante seguir a risca o mockup da interface").
- O mockup é a referência visual. Toda tela da web tem a sua no mockup antes de ser implementada; o que faltar entra primeiro no mockup (D1).
- A fidelidade é conferida pela máquina, não só pelo olhar: a CI compara capturas do mockup e da web com os mesmos dados e reprova o PR que passar do limite (D2).
- O CSS e os tokens do mockup viram o CSS da web. Nenhuma biblioteca traz visual próprio (D3).

## Decisões do plano (2026-12-01)

Foram tomadas pelo dono por múltipla escolha, todas iguais à recomendação. Estão registradas no [docs/13](13-DECISOES-EM-ABERTO.md) (N385 a N391) e na §12 da arquitetura (item 41). No mesmo dia vieram a revisão do P1 (N392), o editor em grafo (N393) e a revisão da tela dele (N399), as abas Bundles e Sessão direta (N394), as lacunas da auditoria (N395), o `api.remote: proxy` com a revisão de segurança (N396), a sandbox do SO fora da fase (N397) e os alinhamentos com a arquitetura (N398).

| D | N | Decisão |
|---|---|---|
| D1 | N385 | **O mockup é estendido antes**, no próprio `app.html` e no mesmo estilo, com as telas que faltam: Mudanças, Arquivos, **Terminal (o shell)**, **Navegador** (a tela da sessão, o controle e o modo indicar), Agenda, Ordens, tela dividida e chat lateral, Daemons e pareamento, a aprovação de permissão, a tela de atalhos e as telas que a TUI já tem e o mockup não (Workflows, Bundles, Sessão direta). O shell e o navegador foram pedidos pelo dono por nome (2026-12-01). O dono olha uma vez, e só então os painéis novos são implementados. |
| D2 | N386 | **A fidelidade é comparada automaticamente na CI.** O Playwright tira capturas do mockup e da web com os mesmos dados, em claro e escuro, em três larguras (desktop, tablet e 760 px). Uma diferença acima do limite reprova o PR. |
| D3 | N387 | **Componentes próprios com o CSS do mockup.** Os tokens e as classes do `app.html` viram o CSS da web. Só entram bibliotecas sem visual próprio: Radix primitives, @xyflow/react estilizado pelo mockup, CodeMirror 6 e xterm.js com o tema do mockup. O shadcn/ui e o assistant-ui saem da lista da arquitetura. |
| D4 | N388 | **O daemon serve a web e autentica com um código único.** O daemon serve o build da web na própria porta (mesma origem, sem CORS). `ot web` abre o navegador com um código de uso único, que vira um cookie HttpOnly de sessão. A chave é `web.serve: daemon \| off`. |
| D5 | N389 | **Os visualizadores ficam no OTheater, desacoplados.** São copiados do Folder Browser para `packages/file-viewers` (MPL-2.0, com nota de origem), com uma interface `FileSource` no lugar do `window.fb`. O Folder Browser adota o pacote depois, quando o dono quiser, sem mudança nele agora. |
| D6 | N390 | **Os itens (1) e (4) da N206 entram na Fase 12:** a aprovação assíncrona de permissão (uma porta no core; a sessão pausa e o Produtor aprova ou recusa na web e na TUI) e a sandbox no `readonly` (a sessão direta em `readonly` roda sob a sandbox do launcher). |
| D7 | N391 | **As ondas começam pela base e pela fidelidade.** A onda 1 tem o mockup estendido, o esqueleto da web com o CSS do mockup, a comparação na CI, servir e autenticar, a lógica da TUI movida para o client e a medição do Tailscale. Depois vêm os painéis, o navegador e a extensão, o remoto e a peça no `WorkflowRuntime`. |

## Ponto de partida

Lido no código em 2026-12-01 [V]:
- **Mockup.** O `docs/framework-ideas/mockup/app.html` é autocontido: um arquivo de 809 linhas, com o CSS e um `<script>`.
  - Os tokens ficam em `:root` (`--bg`, `--panel`, `--panel-2`, `--line`, `--text`, `--muted`, `--accent`, `--ok`, `--warn`, `--err`, `--info`, as fontes e `--side-w`/`--chat-w`), com o tema escuro por `prefers-color-scheme` e por `data-theme`, e o celular abaixo de 760 px.
  - As telas: a lateral (cenários com filtros, assinaturas com as barras de cota, Plugins, Configurações, Daemon e Tema); o chat em altura total, com o cabeçalho da peça, os cartões e a caixa de texto; e o painel de abas (Visão geral, Trajetórias, Consumo, Plugins, Configurações).
  - O comportamento: lateral retrátil (Ctrl+B), chat redimensionável com a largura guardada, abas que abrem e fecham (botão do meio), cartões recolhíveis, expandir e recolher tudo, filtros, `.seg`, `.switch`, as decisões e o botão de tema.
  - Também há `mobile.html` e `tui.html`. O spike `spikes/tui-mockup-ink` tem um `scripts/compare.tsx`, a comparação feita para a TUI.
- **`packages/client`.**
  - Já roda no navegador: `.` exporta o código do navegador e `./node`, o do Node; o depcruise proíbe `node:` fora de `src/node/`.
  - `ApiClient` (Bearer), `EventStream` (SSE por fetch, com `Last-Event-ID`) e `ChatSocket` (ticket de uso único em `POST /v1/chat-tickets`).
  - Stores zustand (`DaemonStores`) e `LayoutStore` com `GET/PUT /v1/layout/:interface`; `LAYOUT_INTERFACES` já tem `web`.
  - O registro de ações (`src/ui/`) tem a superfície `web`, mas nenhuma ação a usa. Os presets são `agents` e `classic`; o preset `claude` não existe.
  - `DaemonDirectory` existe, com o campo `fingerprint` reservado para esta fase.
- **Daemon.**
  - Hono com `@hono/node-server` e `ws`, em 127.0.0.1 (`api.port: auto`).
  - A guarda confere o Host, o Origin (`api.cors.origins`, vazio) e o Bearer do `api-token`. Não há cookie nem arquivos estáticos.
  - `api.remote` recusa tudo fora de `off`. Não há TLS, pareamento nem descoberta.
  - Já existem: a rota do diff da demanda, os anexos, `/v1/folders/inspect`, os painéis e as ações dos plugins, o shell `!` (`app.terminal: sandbox | host | off`) e o evento `terminal.output`.
  - Não existem: `TerminalSession`, `Dictation`, `show_file`, `app.files.edit` nem a rota dos arquivos do worktree.
- **Protocolo.** zod, `defineRoute` e `API_ROUTES`. Não há OpenAPI, só o catálogo `docs/reference/api-routes.json` (`pnpm api:catalog`).
- **Navegador.**
  - `packages/adapters/browser-playwright`: Chromium headless por CDP, com a porta `BrowserSession` (perfis `shared` e `per_scenario`).
  - Faltam o screencast, o controle pelo Produtor, o modo indicar, a anotação `web_element`, a anotação `code_snippet` e a extensão.
- **Peça.**
  - A `play` roda no `PlayRunner`.
  - A ponte `PlayStageHost` (`workflows/steps/play/runners.ts`) não está registrada no `compose.ts`, e o host real falta (N338).
- **TUI.**
  - A lógica pura que pode ir para o client é a dos modelos de Agenda, Bundles, Setup, Plugins, Configurações, Trajetórias, Workflows e Consumo.
  - Também podem ir o modelo e a sessão do chat, as diretivas, o estado da caixa de texto, a paleta e os wrappers `*/api.ts`.
- **Build.**
  - Não há Vite direto, react-dom, @playwright/test nem Tailwind.
  - O vitest tem um projeto só, em Node, com aliases.
  - As licenças GPL, AGPL e LGPL são proibidas (`tools/verify/policy.json`).
  - Os jobs da CI: `linux`, `linux-tests` (4 shards), `changes`, `docs`, `atif`, `cross`, `tui-terminal` e `windows-launcher`.
- **Folder Browser** (`../folder-browser`, só leitura):
  - Electron, React 19, Vite e Tailwind 4, sob MPL-2.0.
  - Os visualizadores ficam em `src/views` e a lógica em `core/`.
  - Os visualizadores são de código, edição, diff, PDF, documento, Markdown, tabela, hex, imagem, mídia, fonte e zip.
  - O código depende do `window.fb` (85 usos) e do estado do app.

## Passos

| Passo | Título | Onda | Depende de | Pode correr junto com | Estado |
|---|---|---|---|---|---|
| P0 | Plano e decisões (este documento) | — | nada | nada | em curso |
| P1 | Mockup estendido (D1), com o Terminal e o Navegador, e a revisão do dono | 1 | P0 | P2 a P6 | feito (branch fase12/p1-mockup-estendido) |
| P1b | Tela do editor de workflows em grafo no mockup (N393), e a revisão do dono | 1 | P1 | P2 a P6 | feito (branch `fase12/p1b-editor-workflows`); tela aprovada pelo dono (N399) |
| P1c | Telas sem desenho no mockup (N395): ditado, anexos, enfileirar, bifurcar, menus de modelo e esforço, `terminal_snippet`, chat lateral e o assistente; e a revisão do dono | 1 | P1 | P2 a P6, P1b | feito (#541); telas aprovadas pelo dono em 2026-12-02 (N410) |
| P2 | Esqueleto de `packages/web`: Vite, React DOM, o CSS do mockup e o shell (lateral, chat, abas, cartões, tema, 760 px) | 1 | P0 | P1, P4, P5, P6 | feito (branch fase12/p2-esqueleto-web) |
| P3 | Comparação de fidelidade na CI (D2): Playwright, o job `web-fidelity` e os limites em config | 1 | P2 | P4, P5, P6 | feito (branch fase12/p3-fidelidade) |
| P4 | O daemon serve a web e autentica com código único (D4) | 1 | P0 | P1, P2, P5, P6 | feito (branch `fase12/p4-servir-autenticar`) |
| P5 | A lógica pura da TUI movida para o `packages/client` | 1 | P0 | P1, P2, P4, P6 | feito (branch `fase12/p5-modelos-no-client`) |
| P6 | Medição do Tailscale (LocalAPI e `whois`), em `spikes/` | 1 | P0 | P1 a P5 | feito (branch `fase12/p6-tailscale-spike`) |
| P2b | Ligação da web ao daemon: `ApiClient` no modo cookie, troca do código do `ot web`, `useApiClient` e a lateral com os cenários reais (N410) | 2 | P2, P4 | P13a, P18a | feito (#552) |
| P7 | Chat, com a tela dividida e o chat lateral, bifurcar, voltar ou editar a última mensagem, o `!` e os avisos (N395) | 2 | P1c, P2, P3, P5 | P8, P9 | feito (#555) |
| P8 | Visão geral (pipeline, DAG, eventos, atores, cota), Trajetórias e Consumo | 2 | P2, P3, P5 | P7, P9 | feito (#558) |
| P9 | Lateral, Configurações, Plugins (painéis declarativos), Agenda, Ordens, Bundles e Sessão direta (N394) | 2 | P1, P2, P3, P5 | P7, P8 | feito (#559) |
| P10 | Mapa de teclas da web: o preset `claude`, a paleta, a ajuda e a tela de atalhos | 2 | P7 | P8, P9 | feito (branch `fase12/p10-mapa-de-teclas`) |
| P10b | Teclas das ações novas da web (paleta, renomear, arquivar, reabrir, link) nos presets `agents` e `classic`, sem colisão, com a tabela levada ao dono (N416) | 3 | P10 | P11, P13c | feito (#581) |
| P9b | Assistente de configuração, novo projeto com seletor de pasta e login oficial na web (N395) | 2 | P1c, P2, P3, P5 | P7 a P10 | feito (#598) |
| P11 | Painel Mudanças (diff com navegação e comentários que viram `code_snippet`) | 3 | P1, P7 | P12a, P13, P14, P15 | feito (#576) |
| P12a | `packages/file-viewers` (D5) | 3 | P1 | P11, P12b, P13 a P15 | feito (#539) |
| P12b | Rotas dos arquivos do worktree, `app.files.edit` e a ferramenta `show_file` | 3 | P0 | P11, P12a, P13 a P15 | feito (#530) |
| P12c | Painel Arquivos | 3 | P12a, P12b | P13 a P15 | feito (#557) |
| P13 | Painel Terminal: porta `TerminalSession`, WebSocket e xterm.js | 3 | P1, P2 | P11, P12a a P12c, P14, P15 | P13a (daemon, adaptador `pipe`, N411) feito (#553); P13b (painel web com xterm.js) feito (#573); o `!` interativo da TUI é o P13c (N414) |
| P13c | O `!` interativo da TUI sobre a porta `TerminalSession` (N414) | 3 | P13b | P11, P14, P15 | feito (#596) |
| P14 | Ditado: porta `Dictation`, com medição do motor | 3 | P1c, P7 | P11 a P13, P15 | feito (branch `fase12/p14-ditado`, N434) |
| P15 | Aprovação assíncrona de permissão e sandbox no `readonly` (D6) | 3 | P1, P7 | P11 a P14 | P15 parte 1 (porta, eventos, API, chaves e sandbox no `readonly`) feito (#599); a parte 2 (cartões da TUI e da web, N435) feita (branch `fase12/p15-parte2-cartoes`) |
| P15b | Aba Workflows inteira (lista, YAML, ativar) com o editor em grafo, sincronizado com o YAML (N393 e N398) | 3 | P1b, P2, P3, P5 | P11 a P15 | feito (#571) |
| P16 | Navegador na tela: screencast do CDP, controle, modo indicar, `web_element` | 4 | P1, P7 | P17 | P16 parte 1 (screencast do CDP, controle do Produtor e aba Navegador na web, N431) feito (#601); a parte 2 (modo indicar, `web_element` e aprovação de escrita pela fila de permissão do P15, N436) feita (branch `fase12/p16-parte2-indicar`); o `browser.profile: import` vira um passo próprio depois (dono, 2026-12-05) |
| P17 | Extensão Manifest V3 (o Opera primeiro) | 4 | P16 | nada | a fazer |
| P18 | `api.remote: vpn` e `proxy` (N396), TLS com impressão digital fixada, pareamento por código de 6 dígitos, tokens por aparelho e a aba Daemons | 5 | P4 | P19, P20 | P18a (daemon, client e CLI; escolhas de segurança aceitas na N411) feito (#554); P18b (aba Daemons) feito (#595) |
| P19 | Autodescoberta na tailnet (`discovery.mode: tailnet`, N381) | 5 | P6, P18 | P20 | feito (#600) |
| P20 | A peça no `WorkflowRuntime` (N338) | 6 | P0 | as ondas 2 a 5 | feito (#542) |
| P21 | Aceite da fase, com a revisão de segurança da API remota (N396) | 6 | P1 a P20, com o P1b, o P1c, o P9b e o P15b | nada | a fazer |
| P22a | Fidelidade da TUI ao mockup (N402): comparação célula a célula, o job `tui-fidelity` e as correções das diferenças | 1 | P5 | P1 a P4, P6 | feito (branch `fase12/p22a-fidelidade-tui`) |
| P22b | Telas novas da Fase 12 no `tui.html`, com a revisão do dono (N402, N403 e N404) | 1 | P1 | P2 a P6, P22a | feito (#544) |
| P22c | Janela "Sobre", splash e chaves `ui.about.*` na TUI (N404) | 1 | P22b | P22d, P22e | feito (branch `fase12/p22c-sobre-teclas`) |
| P22d | Variantes N403 na TUI: três colunas, Atores do turno, fila de atenção, cartão de permissão, diff e tabela de cotas (N403, N408) | 1 | P22b | P22c, P22e | feito (#548) |
| P22e | Paleta com seções, tema ao vivo com borda do foco e rótulos de teclas do mockup (N403, N35) | 1 | P22b | P22c, P22d | feito (branch `fase12/p22e-paleta-tema-teclas`) |
| P23 | Instalador do Windows com o Inno Setup 7.x no lugar do `.msi` (N412, N413): o assistente com o escopo (só para mim ou para todos), a pasta, a licença MPL só mostrada, o cofre, o serviço, a senha mestra opcional (`ot vault init`), os adaptadores e os atalhos; os parâmetros da linha de comando (`/CURRENTUSER`, `/ALLUSERS`, `/VAULT=` e os outros, a senha por `OT_VAULT_PASSWORD`); o download fixado com SHA-256 na CI; o teste de instalação e remoção no runner; o `release.yml` e a documentação | 2 | nada | todos os outros | feito (#560) |
| P23b | O atualizador pede o UAC quando o OTheater está instalado para todos os usuários (N413) | 2 | P23 | todos os outros, menos o P23c | feito (#597) |
| P23c | Serviço do Windows de verdade (SCM) com a conta do usuário (`OTheater-<usuário>`, a senha guardada no LSA; a troca de senha gera evento e aviso), com um host em Rust no `native/` (`windows-service` ou `windows-sys`); o stop do SCM chama `POST /v1/daemon/stop`. No modo para todos, o SCM substitui a tarefa de boot; no modo só para mim, fica só a tarefa de logon (N413) | 2 | P23 | todos os outros, menos o P23b | feito (branch `fase12/p23c-servico-scm`, N433) |

**Ondas.**
- **1:** P1 a P6, mais o P1b (N393), o P1c (N395), o P22a e o P22b (N402).
- **2:** P7 a P10 e o P9b; o P7 e o P9b só depois do ok do dono no P1c. O P23 (N412) também entra na onda 2 e não depende de outro passo; o P23b e o P23c (N413) vêm depois do merge do P23.
- **3:** P11 a P15, só depois do ok do dono no P1 (o P14 também depende do ok no P1c), e o P15b, que já tem o ok do dono no P1b (N399).
- **4:** P16 e P17.
- **5:** P18 e P19.
- **6:** P20 e P21. O P20 não depende da web e pode correr junto com qualquer onda; fica na 6 para não disputar a vez com a base.

Cada passo parte da main, com arquivos próprios. Os painéis ficam em pastas próprias de `packages/web/src/panels/`, para que dois passos da mesma onda não mexam nos mesmos arquivos. O registro das abas é a única peça comum: cada painel se registra num arquivo próprio, e o P2 deixa o ponto de registro pronto **[proposta]**.

## Critério de aceite

O da arquitetura (§10), feito só pela interface web:
- o mesmo da Fase 7;
- o Produtor indica dois elementos numa página, e o Ator corrige os dois a partir das indicações;
- o Produtor comenta uma linha no painel de Mudanças e roda um comando no Terminal sob a sandbox, só com o teclado;
- o Produtor abre no painel Arquivos um texto, uma imagem e um PDF do worktree, edita e grava o texto com a demanda parada, vê a edição recusada com um Ator ativo, e um Ator mostra um arquivo pelo `show_file`;
- com a extensão pareada no Opera, o Ator abre uma página logada do Produtor, preenche um formulário de teste sem aprovação e para na hora pelo botão da extensão.

Pela D2, todo painel também passa na comparação de fidelidade com o mockup.

## Chaves de configuração

Todas **[proposta]**, salvo as que as decisões ou a arquitetura já fixaram. O padrão vem primeiro.

| Chave | Modos ou valores (padrão primeiro) | Passo | Origem |
|---|---|---|---|
| `web.serve` | `daemon`, `off` | P4 | D4 (N388) |
| `web.open` | `auto` (abre o navegador), `print` (só imprime o endereço com o código) | P4 | [proposta] |
| `web.session.ttl` | duração do cookie de sessão; padrão `12h` | P4 | [proposta] |
| `web.session.code_ttl` | validade do código de uso único; padrão `60s` | P4 | [proposta] |
| `web.fidelity.mode` | `fail` (reprova o PR), `report` (só o artefato), `off`; `report` até o merge do P15b, depois `fail` | P3 | D2 (N386), N401 e N415 |
| `web.fidelity.threshold` | fração de pixels diferentes por captura; padrão `0.002` | P3 | [proposta] |
| `web.fidelity.widths` | `[1440, 1024, 760]` | P3 | D2 com as larguras [proposta] |
| `tui.fidelity.mode` | `fail` (reprova o PR), `report` (só o artefato), `off` | P22a | N402; os modos [proposta] |
| `tui.fidelity.threshold` | fração de células diferentes por métrica e por tela (estrutura, paleta, fundo, cor e peso); padrão `0.03` | P22a | [proposta] |
| `tui.fidelity.textMinimum` | fração mínima de células com o mesmo caractere por tela; padrão `0.5` | P22a | [proposta] |
| `tui.fidelity.baselines` | limite próprio de uma métrica de uma tela (`tela.métrica`), acima do `threshold`, para uma diferença medida cuja causa está fora do passo; padrão `traj.background` `0.26` e `config.background` `0.37` | P22a | [proposta] |
| `tui.fidelity.screens` | ids das telas a comparar; vazio: todas as que têm fixture | P22a | [proposta] |
| `tui.fidelity.reportRows` | linhas de diferença de texto por tela no relatório; padrão `12` | P22a | [proposta] |
| `ui.about.splash` | `first_run`, `off`, `always`; a marca de já visto fica em `<data>/tui/about-seen.json` | P22c | N404; padrão aceito pelo dono em 2026-12-01 (N408) |
| `ui.about.art` | `auto`, `full`, `compact` | P22c | N404; padrão aceito pelo dono (N408) |
| `ui.about.color` | `auto` (padrão, escolha do dono), `truecolor`, `ansi16`, `mono` | P22c | N404; modos aceitos pelo dono em 2026-12-01 |
| `ui.about.splashSeconds` | inteiro de 1 a 30; padrão `3` | P22c | padrão aceito pelo dono (N408) |
| `ui.tuiLayout.columns` | `three` (padrão, escolha do dono; em terminal estreito cai para duas), `two` | P22d | N403, N408 |
| `ui.tuiLayout.contextColumn` | `auto` (fila de atenção quando há item, mudanças quando não há), `changes`, `attention` | P22d | padrão aceito pelo dono (N408) |
| `ui.tuiLayout.diffView` | `unified`, `side_by_side` | P22d | padrão aceito pelo dono (N408) |
| `ui.tuiLayout.contextWidth` | inteiro de 24 a 80; padrão `40` | P22d | padrão aceito pelo dono (N408) |
| `ui.tuiLayout.quotaForecast` | `linear` (padrão, escolha do dono), `recent` (ritmo da última hora), `off` | P22d | N408 |
| `ui.usage.sections` | ganha `quotas` (a tabela de cotas do mockup, ligada por padrão) | P22d | §5.12, N228 e N408 |
| `ui.keymap.preset` | `classic` (padrão, teclas do mockup), `agents` | P22e | N35, N409 |
| `ui.keymap.labels` | `caret` (padrão, `^B`), `plain` (`Ctrl+B`) | P22e | N409 |
| `ui.focusBorder` | `thick` (padrão, `┏━┓` e título em chip), `round` | P22e | N403, N409 |
| `ui.theme` | `otheater` (padrão), `otheater-light`, `auto` (pelo `COLORFGBG`), `terminal` | P22e | N257, N409 |
| `ui.themePreview` | `live` (padrão), `off` | P22e | N409 |
| `ui.paletteLayout` | `sections` (padrão: TELAS, COMANDOS, CENÁRIOS e AGENTES), `flat` | P22e | N403, N409 |
| `app.keymap.preset` | `claude` (novo), `agents`, `classic` | P10 | §5.13 (N39); o padrão da web é [proposta] |
| `app.keymap.overrides` | ação → combinação, vazio por padrão, com a checagem de conflito da TUI | P10 | §5.13 (N39) |
| `app.keymap.digits` | `on` (padrão: as teclas das posições 1 a 9 do cenário), `off` (sem elas, em todos os presets; um `override` continua valendo) | P10b | §5.13 (N416); [proposta] |
| `app.files.edit` | `idle_only`, `always`, `off` | P12b | §10 (N376); os outros modos são [proposta] |
| `actors.show_file` | `auto`, `ask`, `off` | P12b | §10 (N376); os outros modos são [proposta] |
| `app.terminal` | `sandbox`, `host`, `off` (já existe) | P13 | §5.13 |
| `actors.terminal_tools` | `off`, `read`, `ask` (padrão: ler é livre, rodar pede aprovação), `auto` | P13 | §10 (N395) |
| `web.terminal.input` | `auto` (tecla a tecla com PTY; linha editada na página sem PTY), `line`, `raw` | P13b | N414 (registrada no daemon e lida de `GET /v1/config`) |
| `app.dictation.engine` | escolhido pela medição do P14 | P14 | §5.13 |
| `web.workflows.editor` | `sync` (o grafo e o YAML editam o mesmo workflow, nas duas vias), `graph` (só o grafo; o YAML só para ler), `yaml` (só o YAML; o grafo só para ler) | P15b | N393 (os modos foram decididos pelo dono) |
| `web.dictation.partial` e `web.dictation.on_stop` | `show` (mostra o texto parcial ao ditar), `hide`; e `insert` (ao parar, a transcrição entra na caixa), `send`, `discard` | P14 | [proposta] (o motor de ditado é a medição do P14) |
| `web.queue.on_stop` | `hold` (parar a resposta deixa a fila em pausa), `flush` (a fila segue), `clear` | P7 | [proposta] |
| `web.fork.after` | `open` (abre o cenário bifurcado), `stay` (continua neste) | P7 | [proposta] |
| `web.side_chat.dock` e `web.side_chat.context` | `auto` (acopla ao lado quando a largura deixa), `tab`, `off`; e `active_tab` (a conversa leva o contexto da aba ativa), `none` | P9b | [proposta] |
| `web.setup.git_init` | `ask` (pergunta ao escolher uma pasta sem git), `always`, `never` | P9b | [proposta] |
| `scenarios.director_switch.in_turn` | `wait` (a troca do Diretor durante o turno vale no fim dele), `interrupt` | P7 | [proposta] (a troca em si é a N242) |
| `mcp.progress.mode` e `mcp.progress.interval` | `auto` (`notifications/progress` quando a chamada traz `progressToken`, `notifications/message` quando não traz), `progress` (só a primeira), `off`; intervalo padrão `15s`. Mantém viva uma ferramenta longa como o `consult`: no protocolo 2026-07-28 a resposta passa a SSE no primeiro sinal [V] | issue #563 | [proposta] |
| `clients.claude-code.mcp_timeouts` | `mode`: `set` (passa `tool`, padrão `30m`, como `MCP_TOOL_TIMEOUT`, e `idle`, padrão `10m`, como `CLAUDE_CODE_MCP_TOOL_IDLE_TIMEOUT`, abaixo de uma variável que o operador já passe), `keep` (os prazos do cliente) | issue #563 | [proposta]; variáveis [S] |
| `scenarios.consultant_web` | `native` (o Consultor do chat recebe a categoria nativa `web`, WebSearch e WebFetch, além da política do papel), `policy` (só a política de `roles.consultant`), `off` (sem web) | issue #563, N418 | [proposta]; nomes das ferramentas [S] |
| `scenarios.chat_trajectory` | `full` (os turnos do Diretor no chat vão à trajetória do cenário: texto, pensamentos, ferramentas e plano), `tools` (só as chamadas de ferramenta), `off` (nada) | issue #568, N419 | padrão `full` do dono; o que cada modo guarda é [proposta] |
| `ui.chat.directorFooter` | `on` (a linha Diretor, modelo, esforço e Executor sob a caixa), `off` | P7 | [proposta] (o rodapé é da N242) |
| `ui.chat.working` | `spinner` (a linha viva acima da caixa, com o quadro que gira e os segundos do turno), `text` (sem girar), `off` | issue #564 | [proposta] |
| `ui.chat.markdown` | `director` (as respostas do Diretor saem com o markdown desenhado: negrito, itálico, código, listas, tarefas, citações, tabelas e links; na TUI com os estilos do terminal, na web pelo `renderMarkdown` seguro), `all` (também as mensagens do Produtor), `off` (texto cru) | issue #566 | [proposta] |
| `ui.chat.tools` | `collapsed` (cada ferramenta do turno do Diretor numa linha, com a marca do estado; o pensamento resumido; do plano, só o passo em curso), `expanded` (também os arquivos de cada ferramenta, o pensamento inteiro e o plano todo), `hidden` (sem as ferramentas; o texto, o pensamento e o plano ficam) | issue #570, N420 | [proposta] |
| `ui.chat.turnFooter` | `full` (duração, hora, tokens e custo do turno, cada um só quando existe), `time` (duração e hora), `off` | issue #570, N420 | [proposta] |
| `ui.chat.options` | `list` (a lista numerada no fim da última resposta do Diretor vira opções; a escolha envia "N. rótulo"), `text` (a lista fica só no texto) | issue #570, N421 | [proposta] |
| `ui.chat.colors` | `auto` (as cores do `ui.theme`, com o fundo da mensagem do Produtor e do bloco de comando), `mono` (sem cor nem fundo; negrito, itálico e sublinhado), `high-contrast` (sem texto esmaecido, fundos mais fortes) | issue #570, N422 | [proposta] |
| `ui.chat.links` | `click` (o clique no link abre o endereço no navegador do sistema), `osc8` (o link vira hyperlink do terminal), `off` (só texto); só na TUI | issue #570, N422 | [proposta] |
| `ui.chat.diff` | `color` (as linhas do diff das ferramentas de edição, com `ui.chat.tools: expanded`: acrescentadas em verde, removidas em vermelho, cabeças `@@` na cor de destaque), `plain` (sem cor), `off` (sem o diff) | issue #570, N423 | [proposta] |
| `ui.chat.highlight` | `on` (os blocos de código da resposta e as linhas do diff, com `ui.chat.diff: color`, ganham as cores da linguagem pelas gramáticas Lezer), `off` (sem realce) | issue #570, N424 | [proposta] |
| `events.tool_diff` e `events.tool_diff_max_lines` | `truncated` (o diff das ferramentas de edição vai no `session.update`, mascarado e cortado em `tool_diff_max_lines` linhas, padrão 200), `full` (mascarado, sem corte), `off` (sem o diff) | issue #570, N423 | [proposta] |
| `permissions.async` | `on` (pausa e pergunta), `off` (só a política síncrona de hoje; padrão `off`) | P15 | D6 (N390) com os modos [proposta] |
| `permissions.deadline` | duração (padrão `10m`) ou `off` (sem prazo): quanto tempo a pergunta espera antes de `permission.expired` | P15 | D6 (N390) [proposta] |
| `direct_session.readonly_sandbox` (o plano dizia `direct.readonly_sandbox`; a seção real do daemon é `direct_session`) | `sandbox` (padrão: a sessão `readonly` roda sob a sandbox do launcher, com o worktree só para leitura), `check_writes` (sem sandbox; confere o `git diff` depois de cada turno e avisa), `off` | P15 | D6 com os modos [proposta] |
| `browser.screencast.quality` e `browser.screencast.max_fps` | padrão `70` e `15` | P16 | [proposta] (o desempenho é [a confirmar], §5.19) |
| `browser.profile` | `extension` (padrão), `import`, `shared`, `per_scenario` (o `import` entra nesta fase) | P16, P17 | §5.19 (N395) |
| `browser.tabs` | `group` (padrão), `any` | P17 | §5.19 (N395) |
| `browser.fallback` | `shared` (padrão), `wait`, `fail` (o `wait` passa a esperar a extensão de verdade) | P17 | §5.19 (N395) |
| `browser.write_approval` | `never` (padrão), `per_domain`, `always`; os dois últimos usam a porta assíncrona do P15 **[proposta]** | P15, P16 | §5.19 (N40) |
| `api.remote` | `off`, `vpn`, `proxy` (passa a aceitar `vpn` e `proxy`) | P18 | §5.12 (N168 e N396) |
| `api.vpn_interface` | `auto` (padrão) ou o nome da interface | P18 | §5.12 (N395) |
| `discovery.mode` | `off`, `tailnet` | P19 | §5.12 (N381); o padrão é [proposta] na arquitetura |
| `discovery.owner` | `same_user` (padrão), `any` | P19 | §5.12 (N381 e N395) |
| `discovery.tags` | lista, vazia por padrão | P19 | §5.12 (N381 e N395) |
| `discovery.interval` | padrão `60s` | P19 | §5.12 (N381 e N395) |
| `clients.claude-code.statusline_shell` | `auto` (aspas do Windows no Windows e do `sh` nos outros), `posix`, `windows` (aspas duplas e barras normais, que o `cmd.exe` e o Git Bash leem igual) | issue #565 | [proposta] |

## Eventos

**[proposta]**, no catálogo do protocolo:
- `web.session.opened`, `web.session.closed` e `web.session.rejected` (código vencido, já usado ou de outra origem), sem o código nem o cookie;
- `web.fidelity` não é evento: o resultado da comparação é artefato da CI;
- `terminal.session.opened`, `terminal.session.closed` e `terminal.session.denied` (o `terminal.output` já existe);
- `files.opened`, `files.saved` e `files.edit_refused` (com o motivo, por exemplo `actor_active`), e `files.shown` quando a ferramenta `show_file` abre um arquivo (N395);
- `terminal.tool.requested`, `terminal.tool.approved` e `terminal.tool.denied`, para as ferramentas `terminal_*` do Ator, sem o texto redigido dos segredos (N395);
- `dictation.started`, `dictation.stopped` e `dictation.failed` (N395);
- `scenario.forked`, `chat.message.edited` e `chat.side.promoted` (o chat lateral virou mensagem ou ordem) (N395);
- `permission.requested`, `permission.granted`, `permission.denied` e `permission.expired` (D6);
- `browser.screencast.started`, `browser.screencast.stopped`, `browser.control.taken`, `browser.control.released` e `browser.annotation.added` (`web_element`);
- `extension.paired`, `extension.unpaired` e `extension.stop_pressed`;
- `pairing.started`, `pairing.completed` e `pairing.failed`;
- nenhum evento novo para o editor de workflows: salvar e ativar já emitem `workflow.library.changed`; o aviso de conversão com perda (P15b) aparece no editor e vai junto no pedido de salvar **[proposta]**;
- `discovery.found` e `discovery.lost` (já citados na §5.12), e `daemon.notice` com o `kind` `discovery_unavailable` quando o Tailscale local não responde.

## Detalhe dos passos

### P1. Mockup estendido (D1)

**Arquivos:** `docs/framework-ideas/mockup/app.html`. O `mobile.html` só muda se uma tela nova não couber nos 760 px **[proposta]**.

**O que faz:**
- Acrescenta as telas que faltam no mesmo arquivo, com os mesmos tokens, as mesmas classes e o mesmo script (abas, cartões, filtros):
  - **Terminal (o shell):** aba com o terminal do cenário, o seletor `sandbox`/`host`, a linha de estado (cwd, sandbox ligada), várias sessões em abas internas e o botão de parar.
  - **Navegador:** a tela da sessão transmitida, a barra de endereço, o botão "assumir o controle" e "devolver", o modo **indicar** com o destaque do elemento e a lista das indicações `web_element` que vão para o chat, e o estado da extensão pareada (Opera).
  - **Mudanças:** a lista de arquivos e o diff com o comentário numa linha.
  - **Arquivos:** a árvore do worktree, o visualizador (texto, imagem, PDF) e o editor com o aviso de "Ator ativo".
  - **Agenda e Ordens.**
  - **Tela dividida e chat lateral.**
  - **Daemons e pareamento:** a lista dos daemons achados na tailnet, a impressão digital e o código de pareamento.
  - **Aprovação de permissão:** o cartão no chat, com aprovar, recusar e "sempre neste domínio".
  - **Tela de atalhos e a paleta.**
  - **Workflows, Bundles e Sessão direta.**
- Os dados de exemplo ficam num bloco único do script (`MOCK`), que o P3 reaproveita para alimentar a web com os mesmos dados **[proposta]**.
- **Revisão do dono:** o PR do P1 mescla com a CI verde, como os outros. A onda 3 só começa depois do ok do dono no mockup, por múltipla escolha.

**Feito no P1** (2026-12-01, branch `fase12/p1-mockup-estendido`; só o `app.html` mudou, o `mobile.html` ficou como está):
- As 11 abas novas do painel direito, com os mesmos tokens, classes e script: Terminal, Navegador, Mudanças, Arquivos, Agenda, Ordens, Workflows, Bundles, Sessão direta, Daemons e Atalhos. A lateral ganhou a seção "Ferramentas" e o trilho recolhido ganhou os botões do Terminal, do Navegador, de Mudanças e de Arquivos; o menu "+" agrupa as abas (Acompanhar, Trabalhar, Orquestrar, Sistema) [V].
- No chat: os cartões de permissão (aprovar, recusar e "sempre neste domínio"; o pill de pendentes conta decisões e permissões), as linhas `web_element` e `code_snippet`, a paleta (Ctrl+K, botão no cabeçalho) e a tela de atalhos (Ctrl+/) [V].
- Layout: o botão do cabeçalho alterna normal, tela dividida (segundo chat de outro cenário ao lado) e chat à direita. Abaixo de 760 px a divisão e o chat à direita viram uma coluna só e o botão some [V].
- Os dados ficam num único `const MOCK` no script, para o P3 reaproveitar [V]. Textos em pt-BR [V]. Um token novo, `--scrim`, nos três blocos de tema (claro, escuro por `prefers-color-scheme` e `[data-theme]`) [V].
- Verificação headless (Chromium, playwright-core; o script e as capturas ficam fora do git): sem erro de console, as 11 abas abrem em claro e escuro a 1280 e a 700 px, sem rolagem horizontal da página, e os fluxos clicados funcionam (digitar no shell, indicar no navegador e mandar ao chat, comentar no diff, editor bloqueado e liberado, permissão, layouts, paleta) [V]. O pixel a pixel com a web fica para o P3.
- [proposta] do P1, para o dono aceitar ou trocar na revisão: o Terminal mostra o estado `sandbox`/`host` e o texto do que isso muda; a indicação do Navegador é por clique no elemento da página de exemplo; o editor de Arquivos só edita com o Ator ocioso (`app.files.edit: idle_only`); só o preset `claude` do mapa de teclas está desenhado (os outros mostram um aviso); a tela dividida mostra outro cenário no segundo chat, sem os cartões de decisão; o pareamento mostra um código de seis dígitos com contagem de expiração; a ordem das abas nos grupos do menu "+".
- Não testado [N]: toque de verdade em celular (só a emulação de 700 px), Safari e Firefox, leitor de tela, e a conferência visual do dono (ela vale como a revisão do D1).
- **Revisão do dono (N392, 2026-12-01):** o mockup foi aprovado e todas as [proposta] acima foram aceitas; a onda 3 está liberada.

### P1c. Telas sem desenho no mockup (N395)

- Põe no `app.html`, no mesmo estilo e com os mesmos tokens, as telas que a auditoria de 2026-12-01 achou sem desenho: o ditado, os anexos na caixa de texto, a fila de mensagens (enfileirar), bifurcar, os menus de modelo e de esforço, a indicação `terminal_snippet` (seleção no Terminal), o chat lateral e o assistente de configuração com o novo projeto.
- Também a bandeja das indicações genéricas (`I<n>`), com `web_element`, `code_snippet` e `terminal_snippet`, e o seletor do Diretor (N242).
- O dono revisa as telas antes do P7, do P9b e do P14.

**Feito no P1c** (2026-12-01, branch `fase12/p1c-telas-sem-desenho`; só o `app.html` mudou, o `mobile.html` ficou como está):
- Mesmos tokens, classes e componentes (`seg(...)`, `card(...)`, abas, `.note`, `.badge`, os chips); nenhum token novo e nenhuma biblioteca. Os dados de exemplo entram no `MOCK.caixa`, para o P3 reaproveitar. Cada estado abre direto por `app.html#demo=<nome>`: `ditado`, `ditado-erro`, `anexos`, `fila`, `bifurcar`, `modelo`, `esforco`, `diretor`, `lateral`, `bandeja`, `assistente`, `assistente-login`, `novo-projeto` [V].
- **Ditado** (Ctrl+D): o botão do microfone na caixa liga a faixa "Gravando" com contador e o texto parcial; "Parar e inserir" põe a transcrição na caixa e "Cancelar" descarta; há o estado de erro (sem permissão de microfone). Texto simulado, sem microfone real [V na tela; fonte do comportamento: arquitetura §5.13, "Anexar arquivo; ditado"; o motor é do P14].
- **Anexos** (Ctrl+U): menu com os arquivos do projeto e "Enviar do computador…"; os arquivos e as imagens viram chips com tamanho e botão de remover; colar imagem (Ctrl+V) adiciona um chip de imagem [V; fonte: arquitetura §5.13].
- **Fila de mensagens** (Ctrl+Enter, ou Enter com o Diretor respondendo): a caixa troca "Enviar" por "Enfileirar" e "Parar"; a fila aparece acima da caixa, com ver, editar, subir, descer, arrastar, apagar e limpar; parar a resposta (Esc) deixa a fila em pausa, com "Retomar a fila"; "Simular fim da resposta" envia o primeiro item [V; fonte: arquitetura §5.13, "Enfileirar enquanto o Diretor trabalha; Parar a resposta"].
- **Bifurcar, voltar e editar** (Ctrl+Alt+O, Esc Esc): "Bifurcar daqui" sob cada mensagem do usuário abre o diálogo (nome, o que vai junto, "depois de bifurcar"); o cenário novo entra na barra lateral e o chat mostra o aviso com "Voltar ao original". Antes de o Diretor agir, "Editar" muda a mensagem no lugar e "Voltar a esta mensagem" devolve o texto à caixa; depois disso vira "Corrigir", que entra como mensagem nova, porque o log de eventos não se reescreve [V; fonte: arquitetura §5.13, "Última mensagem" e "voltar ou editar a última mensagem"].
- **Menus de modelo e de esforço** (Ctrl+Shift+. e Ctrl+Shift+E): a linha "Diretor" sob a caixa abre cada lista; a troca vale para o cenário (override) e fica marcada com "voltar ao padrão do papel". Com o Diretor respondendo, a troca fica agendada para o fim do turno [V; fonte: arquitetura §5.13, atalhos, e N242 em docs/13].
- **Seletor do Diretor** (Alt+M, N242): lista os Executores do papel com a validade do login e a cota usada, os que estão sem cota ficam apagados, e o modelo e o esforço que o cliente anuncia; "Usar este Diretor" aplica, "Voltar ao padrão" desfaz [V; fonte: arquitetura §5.13, "Troca do Diretor" (N242)].
- **Chat lateral**: aba nova "Chat lateral" (grupo Trabalhar do menu "+"), ou "Acoplar ao lado" para ficar ao lado de outra aba; a conversa é à parte e leva o contexto da aba ativa, e "Levar ao chat principal" é o único caminho para o chat do cenário. Abaixo de 760 px não acopla, vira só aba [V na tela; fonte: arquitetura §5.13, "chat lateral"].
- **Bandeja das indicações** `I<n>` (arquitetura §5.20): acima da caixa, com `web_element` (do Navegador), `code_snippet` (do diff em Mudanças) e `terminal_snippet`; cada chip abre a origem, tem o "×" e vai junto com a próxima mensagem, que o chat mostra com as referências. No Terminal, o botão "Indicar seleção" habilita ao selecionar um trecho da tela e cria a indicação [V; fonte: arquitetura §5.20].
- **Assistente de configuração** (primeira execução; rotas `/v1/setup` e `/v1/profiles/:cliente/:nome/login*`, arquitetura §5.7): cinco passos (detectar, contas, projeto, preset, confirmar). O login oficial mostra só a URL e o código ("Abrir (simulado)", campo do código, "Confirmar código", "Cancelar") e o estado da conta; o projeto novo tem o seletor de pasta (subir, entrar, "Nova pasta aqui", "Usar a pasta atual") e a escolha de iniciar o git; a confirmação resume tudo e avisa que nada vai para o `config.yaml` antes dela. Abre pelo "+" de Cenários e pela paleta [V na tela; fonte: arquitetura §5.7 e §5.13; a TUI já usa as mesmas seis rotas, PR #227].
- A paleta (Ctrl+K) e a lista de Atalhos ganharam os comandos e as teclas novas [V].
- Verificação headless (Chromium do playwright-core que já estava instalado; o script e as capturas ficam fora do git): sem erro de console nos 13 estados e na tela base, em claro e escuro, a 1280 e a 700 px, sem rolagem horizontal; interações clicadas e conferidas: ditar, parar, cancelar e Ctrl+D; anexar do projeto, colar uma imagem (evento de colar simulado) e remover; enviar, enfileirar (Enter e Ctrl+Enter), editar, subir, descer e apagar item da fila, parar e retomar; bifurcar e voltar ao original, editar e corrigir a mensagem; menus de modelo e de esforço (também pelo teclado), troca do Diretor e troca agendada durante o turno; bandeja pelo Navegador, pelas Mudanças e pela seleção no Terminal; chat lateral acoplado, solto, enviando e fechando, e a 700 px; o assistente de ponta a ponta (login por código, seletor de pasta, nova pasta, git, preset, confirmar); a paleta e o Esc nos diálogos [V].
- [proposta] do P1c, para o dono aceitar ou trocar na revisão: o ditado ligado por botão na caixa e por Ctrl+D, com a faixa "Gravando" e o texto parcial (`web.dictation.partial: show`, `web.dictation.on_stop: insert`); os anexos como chips com remover por "×"; a fila acima da caixa, com ordem editável e a fila em pausa ao parar (`web.queue.on_stop: hold`); "Simular fim da resposta" só existe no mockup; o diálogo de bifurcar com "abrir o cenário novo" como padrão (`web.fork.after: open`) e a lista "o que vai junto", em que só o chat até a mensagem e as ordens do cenário são copiados e a peça em andamento não (o resto continua como decisão do dono, marcada "a definir" na tela); o chat lateral como aba e acoplável, com o contexto da aba ativa (`web.side_chat.dock: auto`, `web.side_chat.context: active_tab`); a bandeja `I<n>` acima da caixa e o botão "Indicar seleção" no Terminal; a linha do Diretor (`ui.chat.directorFooter: on`) e a troca agendada para o fim do turno (`scenarios.director_switch.in_turn: wait`); no assistente, a proposta de iniciar o git ao escolher uma pasta sem repositório (`web.setup.git_init: ask`) e o "Abrir (simulado)" no lugar do navegador. As chaves novas estão na tabela acima.
- Fica como está, só marcado: ao bifurcar com "abrir o cenário novo", o mockup apenas oculta as mensagens depois do ponto de corte, em vez de recortar o chat; o P7 faz o corte de verdade.
- Não testado [N]: microfone, colar imagem e soltar arquivo de verdade (só eventos simulados), arrastar para reordenar a fila (existe no código, não foi arrastado), toque em celular (só a emulação de 700 px), Safari e Firefox, leitor de tela, e a conferência visual do dono.
- **Falta a revisão do dono** (por múltipla escolha, como no P1 e no P1b): o P7, o P9b e o P14 só começam depois dela.

### P1b. Tela do editor de workflows em grafo no mockup (N393)

**Arquivos:** `docs/framework-ideas/mockup/app.html` (a aba Workflows que o P1 criou).

**O que faz:**
- Acrescenta à aba Workflows o editor em grafo, no estilo do DAG da Visão geral, ao lado do editor de YAML que já está lá.
- Os nós são os passos do workflow e as arestas, as dependências. Há uma paleta de tipos de passo para arrastar, um painel com as propriedades do nó escolhido e os erros do validador marcados no nó.
- O seletor dos três modos de `web.workflows.editor` (`sync`, `graph` e `yaml`) e a simulação com o agente falso, que pinta o estado de cada nó.
- Os dados de exemplo entram no `MOCK`.
- **Revisão do dono:** o P15b só começa depois do ok do dono nesta tela, por múltipla escolha, como no P1.

**Feito no P1b** (2026-12-01, branch `fase12/p1b-editor-workflows`; só o `app.html` mudou, o `mobile.html` ficou como está):
- A aba Workflows ganhou o editor em grafo ao lado do YAML, em SVG inline com os mesmos tokens e traços do "Grafo de demandas" (nenhuma biblioteca, nenhum token novo). Os tipos de passo da paleta são os reais (docs/24 e docs/27): plan, clarify, review, script, execute_dag, integrate, critique, decide, deliver, call_tool, wait_event, branch, approval, notify, fetch_issue, fetch_pr, fetch_ci_log, comment, label, agent, run_play e push_play [V].
- Interações: arrastar um tipo da paleta até o grafo cria o nó (pointer events; o clique na paleta é a alternativa para toque e teclado); ligar arrastando da alça de saída até outro nó (ou clicar na alça e depois no destino), com rolagem automática da caixa perto da borda; selecionar nó ou aresta, apagar pelo botão (a tecla Delete existe, mas não foi testada [N]); o painel de propriedades edita id, tipo, papel e os campos principais do nó e a condição `when` da aresta [V].
- Os modos de `web.workflows.editor` (`sync`, padrão, `graph` e `yaml`) usam o `seg(...)` com a chave em `.mono`. No `sync`, editar o grafo reescreve o YAML e editar o YAML redesenha o grafo; no `graph` o YAML fica só para leitura; no `yaml` a paleta, as alças e o painel travam e o grafo fica só para leitura (ainda dá para selecionar e simular) [V].
- O validador lê o subconjunto real do formato (chaves obrigatórias, tipo de passo, `role` e `prompt` do `agent`, nó de origem e destino das arestas, nó inalcançável, nó sem saída, laço sem `limits` e escrita pública sem `approval` antes). Os erros e os avisos vão para a lista e para o nó (borda e selo), como o validador já listava [V].
- "Simular (agente falso)": percorre o caminho principal pintando cada nó de pendente, rodando, ok ou falha (escolha "tudo certo" ou "falha no meio"), com os selos dos badges e a aresta percorrida em verde. Não gasta cota, é só desenho [V].
- Conversão com perda: o YAML é a fonte e o grafo reescreve só `nodes` e `edges`; o resto do arquivo e os itens que você não mexeu ficam como estão, comentários inclusive. O aviso aparece antes de gravar quando há comentários dentro de `nodes` ou `edges`, lista os que saíram quando algum se perde (item apagado, comentário no meio de um nó) e oferece "Desfazer a conversão"; "Gravar" também diz no chat quantos comentários ficaram de fora [V].
- O layout em camadas é calculado no script (nunca vai para o YAML); arestas de retorno e as que pulam camadas correm por faixas abaixo do grafo, para não se sobrepor. O SVG tem tamanho fixo e rola dentro do cartão; abaixo de 780 px do painel o grafo e o YAML viram uma coluna [V].
- Os dados de exemplo entram no `MOCK.workflows` (biblioteca, papéis, grupos e catálogo de tipos, e os YAMLs dos exemplos), para o P3 reaproveitar. O exemplo inicial é o `pr-review` de docs/27, no formato real (com um comentário a mais, para mostrar o aviso de perda); `ci-fix` e `revisao-rapida` também estão lá [V]. Um parser e um serializador mínimos do subconjunto usado (mapa `nodes`, linhas `a -> b when cond`) vivem no script; o P15b troca o parser pelo do `packages/client` [N: a troca ainda não existe].
- Verificação headless (Chromium, playwright-core; o script e as capturas ficam fora do git): sem erro de console; a aba abre em claro e escuro a 1280 e a 700 px, sem rolagem horizontal da página nem do painel; arrastar um tipo cria o nó e o YAML muda; ligar por arrasto cria a aresta no YAML; editar `when` e renomear o nó reescrevem o YAML; editar o YAML redesenha o grafo e o YAML quebrado trava o grafo com o aviso; `graph` e `yaml` travam o lado certo; o validador marca o nó de uma escrita pública sem aprovação; a simulação pinta rodando, ok e falha; o aviso de perda aparece, lista o comentário e o "Desfazer" restaura o YAML [V].
- [proposta] do P1b, para o dono aceitar ou trocar na revisão: o YAML como fonte, com a reescrita só de `nodes` e `edges` (em vez de gerar o arquivo inteiro a partir do grafo); o grafo mostra só as etapas do formato real, com `done` e `cancelled` como nós terminais implícitos; a posição dos nós sempre automática, sem arrastar nó para reposicionar; o marcador amarelo nas arestas com `when`; a simulação percorre só o caminho principal (a primeira aresta de cada nó), sem ramificar; as duas escolhas da simulação ("tudo certo" e "falha no meio"); o aviso de perda, em vez de bloquear, deixa gravar e oferece desfazer; o validador do mockup é um subconjunto, o de verdade é o do motor (docs/24 seção 5); só `a -> b when cond` em `edges` e `nodes` como mapa, o resto dá erro de leitura claro.
- Não testado [N]: toque de verdade em celular (só a emulação de 700 px e os pointer events do mouse), Safari e Firefox, leitor de tela, a tecla Delete no grafo, o arrastar por teclado, workflows grandes (dezenas de nós) e a conferência visual do dono.
- **Revisão do dono (N399, 2026-12-01):** a tela está aprovada e as [proposta] acima valem para o P15b. Antes da revisão, o grafo passou a ficar acima do YAML quando o painel tem menos de 1100 px (era 780 px), porque ao lado do YAML ele ficava com 414 px para um desenho de 952 px.

### P2. Esqueleto de `packages/web`

**Arquivos:** `packages/web/` (novo), mais a entrada no alias do vitest, nas references do tsconfig, no eslint (`globals.browser` e a regra de texto literal em JSX) e no depcruise.

**O que faz:**
- Vite com React DOM. O CSS do mockup entra copiado literalmente (`src/styles/mockup.css`), com os tokens.
- O shell com a lateral retrátil, o chat redimensionável (largura guardada no `LayoutStore` da interface `web`), o painel de abas, os cartões recolhíveis, o tema (claro, escuro e o do sistema) e o corte de 760 px.
- O i18n com o namespace `web`, em `en` e `pt-BR`.
- Os componentes repetem a estrutura do DOM do mockup (as mesmas classes e a mesma hierarquia), para a comparação do P3 bater.
- As dependências novas, todas com licença permitida: `vite`, `@vitejs/plugin-react`, `react-dom` e Radix primitives. Cada uma é conferida pela `tools/verify/policy.json`.

**Feito no P2** (branch `fase12/p2-esqueleto-web`; [V] verificado localmente, [N] não confirmado):
- [V] `packages/web` (privado): Vite 8, React 19 DOM e `@vitejs/plugin-react`, todos MIT; `pnpm verify:docs` passa, com o `THIRD_PARTY_NOTICES.md` regenerado. `pnpm --filter @otheater/web build` gera `dist/` (fora do git), e `tsc -b`, o eslint, o prettier e `pnpm deps` passam. Radix não foi preciso.
- [V] O CSS do mockup está copiado sem mudança em `src/styles/mockup.css` (fora do prettier). Sem Tailwind e sem biblioteca de componentes. Os componentes repetem as classes, os ids e a hierarquia do `app.html`: lateral, chat, resizer, abas, menu "abrir aba", cartões e o seletor de tema.
- [V] A largura do chat, a lateral recolhida, as abas abertas e os cartões recolhidos vão para o `LayoutStore` da interface `web`, com `LocalLayoutPersistence` sobre o `localStorage` até o P4 ligar o daemon.
- [V] i18n: namespace `web` em `locales/en/web.json` e `locales/pt-BR/web.json`, com a regra `otheater/no-literal-jsx-text` também em `packages/web`. O texto de exemplo (cenários, pipeline, DAG, consumo e assim por diante) também está no catálogo, em `sample.*`.
- [V] `src/registry.ts` (`TabRegistry`) e `src/tabs.tsx` são o ponto de registro das abas. Cada pane do P2 é um corpo de exemplo reduzido; P7 a P9 registram os reais.
- [V] Testes novos (`App.test.tsx`, `units.test.ts` e `catalog.test.ts`, em happy-dom), que rodam na CI.
- [N] Os testes não rodaram na máquina (ordem do dono: agentes de código não rodam vitest); o resultado vale o da Agent CI. A semelhança visual com o mockup não foi medida: é o P3. O corte de 760 px é só o CSS copiado, sem um teste de tela estreita.
- [proposta] O que o P2 escolheu e o dono pode mudar: o tema padrão `system` e o botão que alterna sistema, claro e escuro; o estado do painel de trabalho (aberto ou fechado), a aba ativa e o tema ficam no `localStorage` (prefixo `otheater.web.`), porque não estão no schema do layout; só as abas abertas entram no DOM; as ids das abas (`overview`, `trajectories`, `usage`, `settings`, `plugins`) são minhas, não as do mockup; a largura do chat é recalculada contra a janela a cada mudança de tamanho; `navigator.userAgent` decide Ctrl ou Cmd. Cada valor padrão do shell (480, 340, 320, 6, as três abas iniciais) está em `src/defaults.ts` e vira chave `web.*` com o P4, que é dono delas.
- Não feito, de propósito: os eventos de protocolo para os avisos do `LayoutStore` (hoje só vão ao `console`), por depender do cliente de API do P4 e do P5.

### P2b. Ligação da web ao daemon

[proposta] do orquestrador: passo novo, entre o P2 e o P3, porque os painéis (P8, P9, P12c, P13b, P15b) precisam de um cliente de API pronto e de uma forma de testar sem o daemon.

**Arquivos:** `packages/client/src/client.ts` e `event-stream.ts` (modo cookie), `packages/web/src/` (`session.ts`, `api-context.tsx`, `data-mode.ts`, `scenario-items.ts`, `components/SessionError.tsx`, `components/Sidebar.tsx`, `main.tsx`, `test-support.tsx`), `packages/web/fidelity/run.ts` e `locales/*/web.json`. Sem mudança no daemon.

**O que faz:**
- O `ApiClient` aceita ficar sem `token` (modo cookie): não manda `Authorization` e pede `credentials: 'same-origin'`, para o navegador mandar o cookie `ot_session`. O `EventStream` (SSE) e o `ChatSocket` (por ticket) funcionam assim; o modo com token não muda.
- Ao carregar, se o endereço tem `?code=`, a página chama `POST /v1/web/session`, **sempre** tira o código do endereço com `history.replaceState` (também quando falha) e, se o daemon recusa, mostra uma tela curta pedindo para rodar `ot web` de novo.
- Um contexto React (`ApiContext`) entrega aos painéis o `ApiClient`, o hub `DaemonStores` do cliente (os mesmos stores da TUI) e o estado da conexão.
- O modo de dados diz de onde vêm os dados: `api` (servido pelo daemon) ou `sample` (os exemplos do mockup, sem daemon).
- Primeiro uso real: a lista de cenários da lateral vem de `GET /v1/scenarios` e dos eventos `scenario.*`, `play.*` e `decision.*`, pelo modelo `scenarioRows` do cliente (a mesma ordem e as mesmas marcas da TUI).

**Contrato para os próximos passos** (`packages/web/src/api-context.tsx`):
- `useApiClient(): ApiClient | undefined`: o cliente em modo cookie; `undefined` no modo `sample`.
- `useApiConnection(): ConnectionState | undefined`: `connecting`, `open`, `retrying` ou `closed`, ao vivo; `undefined` no modo `sample`. Um hub que falhou ao iniciar lê como `closed`.
- `useDaemonStores(): DaemonStores | undefined` e `useStoreState(store)`: leem `stores.scenarios`, `plays`, `decisions`, `quotas`, `orders`, `events`, `trajectories` e os outros, já mantidos pelo fluxo de eventos.
- Ajudante de teste (`packages/web/src/test-support.tsx`): `FakeDaemon` (um `fetch` falso que responde o que o hub lê, `POST /v1/web/session` e `GET /v1/events`, com `scenarios`, `plays`, `decisions`, `push(evento)` e `requests`), `createTestSession(fake.fetch)` e `mountApp({ session })`; sem `session`, o app monta em modo `sample`. Mais `settle(condição, o que)` para esperar a página e `fakeScenario`, `fakePlay` e `fakeDecision`.

**Feito no P2b** (branch `fase12/p2b-web-api`; [V] verificado localmente, [N] não confirmado):
- [V] `tsc -b`, eslint e prettier passam nos arquivos tocados, e `pnpm verify:docs` passa.
- [V] Modo cookie do cliente: `cookie-mode.test.ts` cobre a chamada REST, o fluxo SSE e o ticket do chat sem `Authorization` e com `same-origin`, e o modo com token igual ao de antes.
- [V] Troca do código: `startSession` (`session.ts`) cria o cliente, troca o código, tira `?code=` do endereço em um `finally` e confere a sessão com `GET /v1/status`. Um 401 ou 403 na troca (ou na conferência) vira `code_rejected`; sem código e sem cookie, `no_session`. Outro erro (daemon fora do ar) não é falha de sessão: o indicador de conexão mostra e o hub tenta de novo.
- [V] O texto da tela sem sessão está no catálogo `web` (`session.*`, em `en` e `pt-BR`).
- [V] Modo de dados: `?data=sample` ou `?data=api` na URL, depois `VITE_OT_DATA` na compilação, depois `sample` no `vite dev` e `api` no pacote compilado (o que o daemon serve). A comparação de fidelidade abre `?data=sample`, então as imagens são as mesmas.
- [V] Lateral em modo `api`: cenários ativos com a marca do modelo do cliente (`running`, `decision`, `done`, `idle`) no ponto e na linha de estado; a barra recolhida usa as mesmas linhas; o endereço e o ponto do rodapé seguem a conexão (`ok`, `wait`, `err`). Um cenário novo chega pelo evento `scenario.created`. No modo `sample` o DOM é o mesmo de antes.
- [N] Os testes novos (`data-mode.test.ts`, `session.test.ts`, `session-error.test.tsx`, `api-mode.test.tsx` e `cookie-mode.test.ts`) não rodaram na máquina (ordem do dono: agentes de código não rodam vitest); o resultado vale o da Agent CI, que passou (run 46814703126, commit `6afcad0c`) [V]. Não testado: o app compilado servido por um daemon de verdade (cookie `HttpOnly` de ponta a ponta, que é o P4) e a comparação de fidelidade com `?data=sample` (roda no `web-fidelity` da CI).
- [proposta] O que o P2b escolheu e o dono pode mudar: sem chave nova do daemon (o modo de dados é escolha do pacote e do endereço, não da pessoa); o `DaemonStores` da web pede `demands: 'none'` e `activity: 'none'` até os painéis que as usam; os filtros "Projetos", "Tarefas" e "Chats" da lateral só filtram no modo `api` (no mockup, só marcam o chip); com o daemon, nenhum cenário vem selecionado; a marca `idle` não tem ponto colorido e a `err` do mockup não existe com os stores (eles não trazem falha de cenário); a tela de erro é um texto curto, sem botão; o endereço do rodapé é o `host` da página.
- Não feito, de propósito: painéis (P8, P9, P12c, P13b, P15b), chat (P7) e Daemons/remoto (P18); o layout continua no `localStorage`; nenhum evento de protocolo novo, porque nada passou a ir só ao log.

### P3. Comparação de fidelidade (D2)

**Arquivos:** `packages/web/fidelity/` e um job novo `web-fidelity` no `ci.yml`, só quando `packages/web/` ou o mockup mudam.

**O que faz:**
- O Playwright abre o mockup e a web com os mesmos dados (o bloco `MOCK` do P1 vira o fixture da web, por um cliente falso), em claro e escuro e nas larguras de `web.fidelity.widths`.
- Compara as capturas por tela (pixelmatch ou o `toHaveScreenshot` do Playwright) e, acima de `web.fidelity.threshold`, reprova (`web.fidelity.mode: fail`).
- As capturas e a imagem da diferença saem como artefato do PR.
- O navegador é o Chromium do `playwright-core` que o projeto já usa, sem baixar outro na máquina do dono. Na CI, o `npx playwright install chromium` entra só no job novo.

**Feito no P3** (2026-12-01, branch `fase12/p3-fidelidade`; [V] verificado localmente, [N] não confirmado):
- [V] `packages/web/fidelity/`: `fidelity.config.ts` (limites, telas e pendentes), `compare.ts` (pixelmatch sobre PNG), `serve.ts` (servidor estático em localhost) e `run.ts`. Roda com `pnpm --filter @otheater/web fidelity`, depois do `build`. Usa o Chromium do `playwright-core` 1.64.1 (a revisão 1248 já estava no cache da máquina; nada foi baixado). Um contexto novo por captura, `prefers-color-scheme` para o claro e o escuro (as duas páginas o seguem sem tema guardado), `pt-BR`, fuso de São Paulo, animações desligadas. Saída em `packages/web/fidelity-out/` (fora do git): `<tema>-<largura>-<tela>.{mockup,web,diff}.png`, `report.json` e `report.md`.
- [V] Dependências novas de desenvolvimento, versões fixas e com mais de 2 semanas: `playwright-core` 1.64.1 (a mesma do adaptador de navegador), `pixelmatch` 7.2.0 (ISC, 2026-04-29), `pngjs` 7.0.0 (MIT) e `@types/pngjs` 6.0.5 (MIT). Sem `@playwright/test`. `pnpm verify:docs` passa; `tsc -b`, eslint e prettier passam nos arquivos tocados.
- [V] O job `web-fidelity` do `ci.yml` roda só em PR que mexe em `packages/web/`, `locales/` ou no `app.html` (saída `web` do job `changes`) e no `workflow_dispatch`, só em Linux, com `playwright-core install --with-deps chromium` só nele e o diretório de saída como artefato (`web-fidelity`), também quando a comparação reprova. Os outros jobs não mudaram.
- [V] Telas comparadas: o shell inicial, Trajetórias, Consumo, Configurações e Plugins (a Visão geral é o próprio shell). As 14 que a web ainda não tem estão em `PENDING_SCREENS` (Terminal, Navegador, Mudanças, Arquivos, Agenda, Ordens, Workflows, Bundles, Sessão direta, Daemons, Atalhos, o cartão de permissão, a paleta e a tela dividida), cada uma com o passo que a liga, e não reprovam.
- **Medido [V], 30 capturas (limite 0,2%):** só 4 passam (a 760 px: shell 0,145% e 0,126% e Plugins 0,052% e 0,031%, claro e escuro). A 1440 px a diferença vai de 2,69% a 4,35% e a 1024 px de 3,37% a 4,72%; a 760 px, nas outras telas, de 1,37% a 2,99%. A imagem da diferença mostra a causa [V, olhada em duas capturas]: o chat e a lateral do mockup (P1) trazem o que o P2 não tem (cartões de permissão e de decisão, linhas de eventos, botões do cabeçalho, a seção "Ferramentas" e "Atalhos") e os dados de exemplo do painel de Consumo e de Trajetórias do P2 diferem dos do `MOCK`. O limite não foi afrouxado.
- **Decidido pelo dono (N401, 2026-12-01):** (1) as chaves `web.fidelity.*` (`mode`, `threshold`, `widths`, `pixelTolerance` 0,1, `height` 900 e `outDir`) ficam em `fidelity.config.ts`, com as variáveis `OT_WEB_FIDELITY_*` só para uso local, sem variável do repositório no GitHub; (2) o modo é `report` até o P7 e o P9 trazerem o chat e a lateral, e um desses passos volta o padrão para `fail` num commit; (3) a comparação é do viewport (altura de 900 px), não da página inteira.
- [proposta] Ainda do P3: `locales/` também dispara o job, porque o catálogo da web mora lá.
- [N] O fixture: a web do P2 ainda não lê dados de um cliente (os exemplos vêm do catálogo `sample.*`), e o `MOCK` está dentro de uma função do `app.html`, que não foi mexido; por isso as duas páginas ainda não recebem os mesmos dados por um cliente falso. O P7 e o P8 ligam isso quando as telas passarem a ler o cliente. Também [N]: o job `web-fidelity` na CI de verdade (só rodou localmente), e a estabilidade das capturas entre máquinas (fontes do runner podem diferir das locais).

### P4. Servir e autenticar (D4)

**Arquivos:** `packages/daemon/src/api/web/` (novo), o comando `ot web` na CLI, as chaves `web.*` e os eventos `web.session.*`.

**O que faz:**
- O daemon serve o build de `packages/web` na própria porta, com cabeçalhos de segurança (CSP restrita à mesma origem, `X-Content-Type-Options`, `frame-ancestors 'none'`).
- `ot web` pede ao daemon um código de uso único (`POST /v1/web/codes`, com o Bearer) e abre `http://127.0.0.1:<porta>/?code=...`. A página troca o código por um cookie `HttpOnly`, `SameSite=Strict`, e tira o código do endereço.
- A guarda aceita o cookie além do Bearer, só na mesma origem, e confere o `Origin` nas rotas que mudam estado.
- Testes: código vencido, código usado duas vezes, Origin de fora e cookie sem o daemon.

**Feito no P4** (2026-12-01, branch `fase12/p4-servir-autenticar`; os testes rodam na CI, não rodaram localmente [N]):
- **Arquivos.** `packages/daemon/src/api/web/` (`index.ts` com o `WebGateway`, `sessions.ts`, `static.ts`, `headers.ts`, `dist.ts`, `start.ts`, `open-browser.ts`), `commands-web.ts` (o `ot web`), o guarda em `api/server.ts`, o bloco `web` em `config.ts` e `locales/*/cli.json`. No protocolo: `api/web.ts` (as rotas `POST /v1/web/codes`, `POST /v1/web/session` e `DELETE /v1/web/session`; o catálogo `docs/reference/api-routes.json` foi regerado), `web-events.ts` e o `kind` `web_dist_missing` do `daemon.notice`.
- **Chaves.** `web.serve` (`daemon` | `off`), `web.open` (`auto` | `print` | `off`), `web.dist_dir`, `web.session.ttl` (`12h`), `web.session.code_ttl` (`60s`) e `web.session.max` (8). `web` entra em `bundles.presets.deny`.
- **Servir.** Os arquivos saem da mesma porta, só `GET` e `HEAD` fora de `/v1` e `/metrics`, com CSP de mesma origem (sem `unsafe-inline` em script), `nosniff` e `Referrer-Policy: no-referrer`. Caminho sem extensão cai no `index.html`; `..`, `%2e%2e`, nomes ocultos e links simbólicos para fora do build dão 404. Sem build, `/` responde uma página "a web não foi construída" (503) e o daemon emite `daemon.notice` `web_dist_missing`. Os arquivos só passam pela checagem do `Host`.
- **Autenticar.** O código vale uma vez e vence em `web.session.code_ttl`; a troca (`POST /v1/web/session`, sem Bearer) devolve o cookie `ot_session` (`HttpOnly; SameSite=Strict; Path=/`). A guarda aceita o cookie quando não há cabeçalho `Authorization` (um Bearer errado nunca cai no cookie); com o cookie, o `Origin` tem de ser o do próprio daemon, e é obrigatório nas rotas que mudam estado. O WebSocket continua com o bilhete de `POST /v1/chat-tickets`, que o cookie também pode pedir. A troca do token (`ot api rotate-token`) encerra as sessões web. Código e cookie ficam só como SHA-256 na memória e nunca vão a evento ou log.
- **Eventos.** `web.session.opened`, `web.session.closed` (`logout`, `expired`, `rotated`, `replaced`) e `web.session.rejected` (`code_expired`, `code_reused`, `code_unknown`, `bad_origin`, com limite de taxa e `suppressed`, como o `api.client_rejected`). Os nomes são os da seção "Eventos" deste plano (ajuste de 2026-12-01; a primeira versão do P4 usava `created` e `ended`).
- **Conexões presas à sessão** (ajuste de segurança de 2026-12-01). Cada sessão web tem um `AbortSignal` que aborta, com o motivo (`logout`, `expired`, `rotated`, `replaced`), em todo caminho que a encerra. A guarda entrega esse sinal ao handler (`sessionSignal`, só em requisição com cookie). O fluxo SSE de `GET /v1/events` fecha quando o sinal aborta. O bilhete de `POST /v1/chat-tickets` pedido com o cookie guarda o sinal: só vale enquanto a sessão existe (senão 401) e o WebSocket aberto com ele fecha com o código 1008 e o motivo `session_ended` no `api.chat_closed`. Conexão aberta com o Bearer não depende de sessão nenhuma. A expiração é pontual: um temporizador (sem `ref`, um só, armado para a sessão que vence primeiro; sem sessão, sem temporizador) acorda a varredura, e `web.session.closed` com `expired` sai na hora, sem esperar alguém olhar.
- **`ot web`.** Pede o código com o Bearer e abre `http://127.0.0.1:<porta>/?code=...` (`xdg-open`, `open` ou o `rundll32` do Windows); com `print` só imprime o endereço, com `off` recusa, e com `auto` imprime o endereço só se o navegador não abriu.
- **[proposta]** `web.session.max`; `web.open: off`; o `auto` imprimir o endereço só na falha; `style-src 'unsafe-inline'`; o cookie sem `Secure` (HTTP em loopback); a página 503; o `DELETE` só com Bearer encerrar todas as sessões; `web` em `bundles.presets.deny`; os motivos `code_unknown` e `replaced`; os limites de 64 códigos pendentes e 10 min de memória do código usado; a ordem de busca do build (`web.dist_dir`, depois `packages/web/dist` a partir do módulo, depois `web/` e `web/dist/` ao lado do executável); o nome `ot_session`; os cabeçalhos extras COOP, CORP e `X-Frame-Options`; os campos dos eventos; o motivo `session_ended` (código 1008) no fechamento do chat; o campo `sessionSignal` do handler; o temporizador de expiração sem `ref`.
- **Divergências a decidir.** A arquitetura e a N388 dizem `web.serve: daemon | off` (seguido), o enunciado do passo dizia `on | off`.
- **Limites.** Nenhum navegador real foi aberto, e o build de `packages/web` ainda não existe (o P2), então os testes servem uma pasta temporária com um `index.html`.

### P5. A lógica da TUI no client

**Arquivos:** `packages/client/src/models/` (novo) e os imports da TUI.

**O que faz:** move a lógica pura (os modelos de Agenda, Bundles, Setup, Plugins, Configurações, Trajetórias, Workflows e Consumo; o modelo e a sessão do chat; as diretivas; o estado da caixa de texto; a paleta; os wrappers de API) para o client, sem `node:` (`crypto.randomUUID` no lugar de `node:crypto`). A TUI passa a importar do client, e os testes dela continuam passando sem mudança de comportamento.

**Feito no P5** (2026-12-01):
- **O que mudou [V: `tsc -b` do client e da TUI, src e test, eslint e prettier nos arquivos tocados e `deps` sem violação nova].** 38 módulos e 26 testes foram para `packages/client/src/models/` (`git mv`, mesma árvore de pastas): `settings`, `input/{settings,attachments,editor,layout}`, `layout/{text,scenario-rows}`, `agenda`, `bundles`, `chat/{model,session,shell,new-project,suggest}`, `setup/*` (conta, API, esforço, executores, primeira execução, modelo, papel), `tabs/direct`, `tabs/directives`, `tabs/plugins`, `tabs/settings`, `tabs/trajectories/model`, `tabs/usage/panels-model` e `tabs/workflows/api`. O `models/index.ts` os reexporta e o `index.ts` do client reexporta o `models/index.ts`. A TUI importa de `@otheater/client` com o mesmo comportamento.
- **`node:crypto`:** `tabs/direct/api`, `tabs/settings/api` e `tabs/plugins/api` passaram de `randomUUID` do `node:crypto` para `globalThis.crypto.randomUUID()`; nenhum módulo de `models/` importa `node:` **[V: busca em `models/`]**.
- **Escolhas [proposta]:**
  - o subcaminho `@otheater/client/models` entrou em `exports`, mas a TUI importa pela raiz `@otheater/client`, porque o alias do `vitest.config.ts` (que não se mexe aqui) só tem a raiz e `/node`;
  - nomes que colidiam no `export *` ganharam prefixo da área (a TUI os importa com `as` para o nome antigo);
  - o i18n: os modelos recebem o `UiTranslate` que o client já tem, não o `TFunction`; a TUI usa `uiTranslateOf(t)` (em `layout/use-ui-translate.ts`) nos pontos de chamada, sem mudar o catálogo;
  - o `settings.ts` foi inteiro, e o `ChatQueueMode` do `chat/session.ts` vem dele;
  - quatro testes ficaram na TUI porque usam os `test-support` dela: `chat/session`, `setup/first-run`, `setup/model` e `tabs/trajectories/model`.
- **Ficou na TUI, com o motivo:** `input/state.ts`, `paste.ts` (`node:path`, `node:url`), `history.ts` (`node:fs`), `clipboard-image.ts`, `external-editor.ts`, `ports.ts`, `keys.ts` e `keys/*` (Ink e bytes do terminal), `layout/palette.ts` e `theme.ts` (cores do Ink), `chat/{card,lines,director-picker}.ts` e `setup/lines.ts` (desenho com o tema), e `tabs/workflows/model.ts` (depende de `@otheater/workflows`, vetado no client pela regra `client-only-protocol-and-zod`). O modelo da paleta de comandos já estava em `client/ui`.
- **Guarda no client [proposta]:** `models/no-bundle-plugin-code.test.ts` lê os modelos e os wrappers de Bundles e Plugins que se mudaram e falha com `child_process`, `eval`, `new Function`, `import(`, `require(`, `process.env` ou `node:`; ele cobre o que os guardas da TUI (`no-bundle-code`, `no-plugin-code`) deixaram de ler.
- **Não testado [N]:** o vitest não rodou aqui (só a CI); o `pnpm run deps` local acusa só `not-to-unresolvable` para `@otheater/sdk`, que não está compilado no worktree.

### P6. Medição do Tailscale

**Arquivos:** `spikes/tailscale-discovery/`.

**O que faz:** mede, com o Tailscale instalado na máquina do dono, a LocalAPI (`status`, `whois`) por socket, sem login e sem mudar a tailnet. Mede também como saber o usuário dono de cada nó e se a LocalAPI responde sem `sudo`. O relatório não traz nenhum dado pessoal: nomes de nós, e-mails e IPs da tailnet não entram no repositório.

**Feito no P6** (2026-12-01; relatório em `spikes/tailscale-discovery/README.md`; a premissa da N381 se mantém, então a docs/13 não mudou):
- [V] No Linux, o socket é `/var/run/tailscale/tailscaled.sock`, dono `root`, modo `0666`; o usuário comum (sem `sudo`) leu `status` e `whois` com HTTP 200, sem login. Mediana de 0,6 ms no `status` e de 0,2 a 0,3 ms no `whois`.
- [V] `Peer` do `status` é um **mapa** (não um array). Cada nó traz `HostName`, `TailscaleIPs`, `UserID` e `Online`; o mapa `User` dá o `LoginName` (dado pessoal, não logar). `Tags` fica ausente em nó sem tag. `UserID` do peer igual ao do `Self` já dá o "mesmo usuário" sem chamar o `whois`. [proposta] O P19 usa isso.
- [V] `whois` de endereço fora da tailnet devolve 404 sem JSON; a LocalAPI falsa do P19 deve imitar isso.
- [S] Caminhos de macOS (`/var/run/tailscaled.socket`) e Windows (pipe nomeado protegido), pelo código do Tailscale lido em 2026-12-01. [N] macOS com o app da loja, o pipe no Windows, nó com tag, peer online e nó compartilhado de outra tailnet não foram testados.

### P7 a P10. Os painéis do mockup atual

- **P7, Chat:**
  - o cabeçalho da peça (pausar e parar), as mensagens, as linhas de autor, revisor e roteiro, e os cartões de decisão;
  - a caixa de texto com anexos, `/` e `@`;
  - enfileirar, parar a resposta, editar ou voltar a última mensagem e bifurcar; bifurcar e voltar precisam de rotas novas no daemon, e o que se copia em cada tipo de cenário fica **[a definir]** com o dono;
  - a tela dividida e o chat lateral: uma conversa paralela com o Diretor, que pode virar mensagem ou ordem; precisa de rota no daemon;
  - o `!` no chat da web, as indicações genéricas (`I<n>`, a bandeja) e a seleção em Arquivos com Ctrl+Shift+L;
  - o aviso de segurança (N334), o aviso de atualização (`/v1/updates`) e o seletor do Diretor (N242);
  - os menus de modelo e de esforço.
  - **Feito no P7** (2026-12-02, branch `fase12/p7-chat`; [V] verificado localmente, [N] não confirmado):
    - [V] `tsc -b`, eslint e prettier passam nos arquivos tocados. [N] Os testes novos (`chat.test.tsx`, `shared.test.ts`, `indications.test.ts`) não rodaram na máquina (agentes de código não rodam vitest); vale a Agent CI.
    - [V] Com sessão (modo `api`), `components/Chat.tsx` mostra o chat de verdade (`components/chat/*`); sem sessão (modo `sample`), o corpo de exemplo, com o mesmo DOM de antes. Um `ChatSession` por cenário, mantido enquanto a página vive, sobre o `ChatSocket` em modo cookie (ticket por `POST /v1/chat-tickets`); ao voltar a um cenário, a conversa retoma do cursor (`resumeFrom`). O cenário vem da lateral (`Sidebar.onSelect`, que o `App.tsx` guarda).
    - [V] Núcleo: cabeçalho da peça com pausar/retomar e parar (as rotas de `plays`; parar pede dois cliques, [proposta]), pílulas de etapa, Diretor, esperas, `!` em curso e decisões pendentes; mensagens, linhas de autor, revisor e roteiro (`.sys` com `.tag`), blocos do `!`; cartões de decisão respondidos pelo socket (`answer`); caixa com `/` (sugestões de `GET /v1/commands`), `@` (arquivo por caminho, anexo `copy`), colagem longa vira marcador (`ui.input.paste`), enviar, parar a resposta (`/stop`), enfileirar (`ui.chat.queue`, faixa `#queue` só de leitura) e a confirmação de comando; linha do Diretor com os menus de modelo e de esforço e o seletor do Diretor (N242), tudo por `/director`, `/model` e `/effort` na rota dos comandos, a mesma da TUI.
    - [V] Indicações genéricas: `createIndicationRegistry` (`client/models/input/indications.ts`, `IndicationsContext` na web) com `add`, `remove`, `clear`, `list`, `subscribe`; ids `I<n>`, bandeja `#tray` com `.tchip.t-web|t-code|t-term`; o clique no id insere `[I<n>]` na caixa. Viajam como anexos de texto `I<n>-<kind>.txt` pela rota de anexos, todas com a próxima mensagem; um `/comando` e uma linha `!` não levam a bandeja. Os painéis dos próximos passos (`terminal_snippet`, `code_snippet`, `web_element`) só chamam `add`; o campo `tab` fica como ponto de extensão (abrir a aba de origem) e hoje não tem efeito.
    - [V] Avisos: segurança (N334, `GET /v1/status` `.security`, atualizado em `daemon.notice`, `ui.security.banner`) e atualização (`GET /v1/updates`, atualizado em `daemon.update`). Os dois, o seletor e os textos viraram modelos puros em `client/models/chat/{notices,director,card,entry-text}.ts`, e a TUI (`chat/card.ts`, `director-picker.ts`, `lines.ts`, `use-*-status.ts`) passou a reusá-los, com re-exportações; a TUI não mudou de comportamento ([N] confirmado só pela Agent CI).
    - [V] Chaves: nenhuma chave de configuração nova (`ui.chat.*`, `ui.input.*` e `ui.security.banner` são lidas de `GET /v1/config`). Eventos: nenhum novo, porque nada passou a ir só ao log. Textos: bloco `chat` em `locales/{en,pt-BR}/web.json` (os da TUI, mais `chat.dwrap.*`, `chat.tray.*`, `chat.queue.*`, `chat.card.*` e outros só da web).
    - [proposta] O que o P7 escolheu e o dono pode mudar: parar a peça com dois cliques; tom `warn` nas linhas de espera, recusa e falha; indicações como anexos `I<n>-<kind>.txt`; anexo de arquivo sempre no modo `copy`; a bandeja vai inteira com a próxima mensagem; `chat.dwrap.pending` ("troca na fila") só na web.
    - Não feito, de propósito, e **[a definir] com o dono** (nenhuma decisão tomada): editar ou voltar a última mensagem, bifurcar, tela dividida e chat lateral (precisam de rotas novas no daemon, e o que se copia em cada tipo de cenário está em aberto); anexos binários e imagens colados no navegador (precisam de uma rota de envio de conteúdo); `/new project` abrindo cenário a partir do chat; histórico da entrada (seta para cima); reordenar, limpar e editar a fila (a sessão não tem API para isso; a faixa é só de leitura); o clique no chip da bandeja abrir a aba de origem.
    - [N] Não testado: o chat contra um daemon de verdade (o teste usa um `WebSocket` e um `fetch` falsos; o de ponta a ponta entra no P13), a aparência (nenhuma captura de tela; a comparação de fidelidade só cobre `?data=sample`), e o `!` com saída longa em tela estreita.
- **P8:**
  - a Visão geral: Pipeline, Demandas (o DAG com @xyflow/react, no estilo do mockup), Eventos, Atores ativos e Cota por assinatura;
  - Trajetórias, com viewer próprio no estilo do mockup;
  - Consumo.

**Feito no P8** (2026-12-02, branch `fase12/p8-visao-trajetorias-consumo`; os testes só rodam na CI leve, não foram rodados na máquina):
- **O que entrou** [V: `tsc -b`, eslint e prettier limpos nos arquivos tocados]. No modo `api` os três painéis leem os stores do cliente (como a TUI); no modo `sample` o DOM e o visual continuam os do mockup.
  - **Visão geral** (`panes/overview/`): Pipeline, Demandas (o DAG com `@xyflow/react`), Eventos ao vivo, Atores ativos e Cota por assinatura. `WEB_STORES_OPTIONS` liga `demands` e `activity` (modo `open`). O DAG é calculado em `graph.ts` (colunas pela dependência mais tardia, sem biblioteca de layout) e desenhado em `DemandGraph.tsx` com nós de largura e altura fixas.
  - **Trajetórias** (`panes/trajectories/`): viewer próprio sobre `/v1/plays/:id/trajectory` (pelo store) e `/v1/plays/:id/demands/:demandId/diff`; a tentativa escolhida mostra os passos (`steps.ts`) e o diff; a exportação ATIF vem de `/v1/plays/:id/atif` e baixa como JSON (`export.ts`).
  - **Consumo** (`panes/usage/`): `/v1/usage` (agrupado por `by`) e `/v1/budget`, atualizados por um contador de pedidos e um temporizador.
  - **Cenário selecionado** (`selected-scenario.tsx`): a lateral e os três painéis compartilham a seleção; no modo `api` ela começa vazia.
  - **`@xyflow/react` 12.12.1** (MIT; a nota está no `THIRD_PARTY_NOTICES.md`). Versão fixada, sem `^`; o P15b usa a mesma. Sob o happy-dom precisa de stubs de `ResizeObserver` e `DOMMatrixReadOnly` (nos testes).
  - **Cliente e TUI:** `currentPlay` passou de `packages/tui` para `packages/client/src/views/overview.ts` (a TUI reexporta), com testes.
- **Chaves de configuração:** nenhuma nova no daemon. A web não tem fonte de configuração `ui`, então usa os padrões do cliente: `DEFAULT_QUOTA` (mostra o que resta), `DEFAULT_TRAJECTORIES` e `DEFAULT_USAGE_SETTINGS` (agrupar por perfil, atualizar a cada 30 s). **[proposta]** que a web passe a ler esses valores da configuração do daemon quando ela chegar a `/v1/config`.
- **Eventos de protocolo:** nenhum novo; nada passou a ir só ao log (a falha de uma leitura aparece no painel como estado "falhou").
- **[proposta] (perguntas ao dono):**
  - `currentPlay` no cliente e a seleção de cenário compartilhada, vazia no início do modo `api`;
  - `loadFinishedPlays(1)` na Visão geral, para mostrar a última peça concluída;
  - tabela de Atores sem barra de progresso e com a pasta de trabalho "—" (o store não a traz);
  - legenda extra "falhou" no DAG e o tom `n-fail`;
  - cartão de cotas também no `sample` da Visão geral (a Visão geral não entra no `web-fidelity`);
  - mapa dos estados de cota para as marcas (`ok`, `warn`, `err`, `info`) e a regra do `formatReset` (mesmo dia só mostra a hora; senão, o dia da semana);
  - Trajetórias sem `listPlayAttempts`: o subtítulo da tentativa é o estado e o número de turnos, e as transições vão num último passo;
  - Consumo no `api`: os cartões mantêm os ids do mockup (`usage.by-role` etc.), mas mostram totais, grupos, orçamento e sinais de cota; a marca dos sinais é "alta" (frescos) ou "desatualizada".
- **Testado:** [V] só tipos e estilo. [N] todos os testes vitest (`graph`, `steps`, `export`, `format`, `overview` do cliente e `panes-api` com o `FakeDaemon` e o `mountApp()`), que rodam só na CI; [N] o desenho do DAG num navegador real e a exportação ATIF de verdade (só o `downloadJson` tem teste); [N] o job `web-fidelity` na CI com o `sample` novo.
- **P9:**
  - a lateral, com os cenários e os filtros, as assinaturas, Daemon e Tema;
  - Configurações;
  - Plugins, com o desenho gráfico dos painéis declarativos;
  - Agenda, Ordens, Bundles e Sessão direta (N394);
  - arrastar para reordenar os papéis.

**Feito no P9** (branch `fase12/p9-lateral-config-plugins`; [V] verificado localmente, [N] não confirmado):
- [V] `tsc -b`, eslint e prettier passam nos arquivos tocados. Nada rodou num navegador.
- Lateral (`Sidebar.tsx`, `sidebar-subs.ts`): em modo `api`, as assinaturas vêm de `GET /v1/profiles` e da cota real do store `quotas` (barra de 5 h, barra fina de 7 d, o texto "% do teto" nas contas de API e locais), e mexem com o evento de cota. Daemon e Tema seguem a conexão e o `ThemeMode`. O contador de Plugins vem de `GET /v1/plugins`. Em modo `sample` o DOM é o do mockup.
- Configurações (`panes/settings/*`, `SettingsPane.tsx`): as páginas Assinaturas, Executores, Papéis e Limites sobre as rotas de configuração que já existem. O rascunho e a validação ficam em `packages/client/src/models/tabs/settings/draft.ts` (com `draft.test.ts`), o mesmo modelo da TUI. Salvar é tudo ou nada: se um campo não passa, nada é enviado. Papéis: arrastar para reordenar (HTML5 drag and drop) e a cota que o papel usaria agora.
- Plugins (`panes/plugins/*`, `PluginsPane.tsx`): lista dos plugins, detalhe lido por cartão e o desenho gráfico dos painéis declarativos, sobre `pluginsApiOf`.
- Agenda, Ordens, Bundles e Sessão direta (N394), com `AgendaPane.tsx`, `OrdersPane.tsx`, `BundlesPane.tsx` e `DirectPane.tsx` (e as pastas `panes/agenda`, `orders`, `bundles` e `direct`): cada uma tem a tabela do mockup compartilhada pelos dois modos e um `live.tsx` que usa os modelos do cliente (`agendaApiOf`, as ordens do store `orders`, `bundlesApiOf`, `directApiOf`). Recarregam nos eventos `schedule.`, `directive.`, `bundle.` e `direct.`. Pausar, rodar agora, remover, desligar e fechar a sessão pedem confirmação, como na TUI.
- Abas novas: `agenda`, `orders`, `bundles` e `direct` em `defaults.ts` (`TAB_IDS`) e `tabs.tsx`, antes de `settings`. As quatro telas saíram de `PENDING_SCREENS` e entraram em `SCREENS` na comparação de fidelidade.
- Comum: `panes/shared` (`use-load.ts`, `use-events.ts`, `pane-state.tsx`), `tui-translate.ts` (o namespace `tui` carregado na web, para reaproveitar os textos dos modelos) e `styles/work.css`.
- Chaves de configuração novas: nenhuma. Eventos de protocolo novos: nenhum, porque nada passou a ir só ao log (os erros de comando aparecem na tela e no `CommandError`).
- Catálogo: blocos de primeiro nível `agenda`, `orders`, `bundles`, `direct`, `work`, `settings`, `plugins` e `sidebar` em `locales/en/web.json` e `locales/pt-BR/web.json`.
- [N] Os testes (`work-panes.test.tsx`, `draft.test.ts`, e os de `api-mode`/`App`) não rodaram na máquina (ordem do dono); o resultado vale o da Agent CI (ver o relatório do passo). Não testado: o desenho dos painéis de plugin com um daemon de verdade, o arrastar dos papéis com o mouse, o login e o saldo reais, e a comparação de fidelidade das quatro telas novas (roda no `web-fidelity`).
- [proposta] O que o P9 escolheu e o dono pode mudar:
  - o namespace `tui` na web e o bloco `work`;
  - Drenar, Remover e Reentrar pedem confirmação;
  - a web não tem cenário selecionado, então Sessão direta, Ordens e Bundles têm seletor próprio de cenário ou projeto;
  - novas abas e a ordem no menu (Agenda, Ordens, Bundles e Sessão direta antes de Configurações);
  - Agenda sem a coluna "Janela" e sem "+ Nova tarefa" em modo `api` (a rota só pausa, retoma e roda; criar e apagar ficam no terminal, e a tela diz isso);
  - Ordens só cria instrução e regra, e a suspensão sai do botão de uma ordem global;
  - Bundles: a coluna Escopo diz `global` (não há liga por projeto), com um botão Detalhes e uma caixa de confirmação ao instalar;
  - Sessão direta: seletor de cenário, uma quarta opção de espaço ("o configurado", `direct_session.workspace`), um cartão de conversa e a confirmação ao fechar;
  - as regras de validação dos limites e o Salvar tudo ou nada;
  - executores só de leitura em modo `api`, com os nomes brutos das chaves de limite como rótulo;
  - sem botão de instalar plugin em modo `api` (a instalação é por Bundles);
  - os controles de teto, "ao exceder" e troca de chave não aparecem em modo `api` (sem rota), e a lista de modelos depois do login (N324 B2) não foi portada;
  - o `web.fidelity.mode` continua `report` e volta para `fail` no merge do P15b (N415, dono, 2026-12-02), e o `+` de cenário da lateral continua inerte (é do P7).

- **P9b:** o assistente de configuração, o novo projeto com o seletor de pasta e o login oficial pela web, sobre as rotas que já existem (`/v1/setup/*` e `/v1/profiles/:c/:n/login*`), no desenho do P1c.

  **Feito no P9b** (2026-12-04, branch `fase12/p9b-assistente`; os testes só rodam na CI leve, não foram rodados na máquina [N]; o build e o `pnpm deps` passaram [V]):
  - o assistente (`#wiz-ovl`) segue o `first_run` do daemon em cinco páginas (Detectar, Contas, Projeto, Preset, Confirmar) e abre sozinho quando `GET /v1/setup` diz que a primeira execução é necessária; a paleta tem a entrada "Assistente de configuração" (`setup:wizard`);
  - o novo projeto (`#project-ovl`) abre pelo `+` da lateral e por `scenarios.new` (Ctrl+Shift+O no preset `claude`), com o campo de pasta, as sugestões tiradas dos cenários que já existem e `POST /v1/folders/inspect`; o daemon cria a pasta, então "Nova pasta aqui" só acrescenta um nome;
  - o login oficial da página Contas usa `/v1/profiles/:c/:n/login*` nos três modos (terminal, código de dispositivo e navegador) e termina pelos eventos `profile.login.completed` e `profile.login.failed`;
  - os dois modos de dados funcionam: em `sample` há uma API em memória e um botão "Simular"; em `api` tudo passa pelo `ApiClient`;
  - chaves novas: `web.setup.git_init` (`ask|always|never`), `web.setup.first_run` (`auto|manual`), `web.side_chat.dock` (`auto|tab|off`) e `web.side_chat.context` (`active_tab|none`); as duas do chat lateral só estão registradas, sem tela [proposta];
  - [proposta] `git_init`: com git não se manda `init`; sem git, `empty_commit` para pasta com arquivos e `empty_repo` para pasta vazia ou inexistente; em `never` nada é mandado e, se o daemon responder `needs_init`, a tela explica; em `always` o interruptor some;
  - [proposta] a página Preset leva o interruptor de segurança "warn" (desligado por padrão) e responde `executors` vazio; só `key` ou `logged_in` contam como conta pronta; fechar o assistente mantém a rodada;
  - [N] a resolução de `~` pelo `inspect`, a abertura automática com o daemon fora do ar (falha em silêncio) e o login com clientes reais não foram testados.
- **P10:** as ações do mapa de teclas que ainda não têm rota (buscar, reabrir, voltar e avançar, renomear, fixar, marcar como lido, arquivar e o link do cenário, com rota por URL na web); o preset `claude` na superfície `web`, a paleta, a ajuda, a tela de atalhos e um e2e do Playwright para cada atalho.

**Feito no P10** (2026-12-02, branch `fase12/p10-mapa-de-teclas`; [V] verificado localmente, [N] não confirmado):
- [V] `tsc -b` (protocolo, client, daemon e web), eslint e prettier passam nos arquivos tocados; `pnpm deps` passa. [N] Os testes (vitest, o e2e do Playwright e a CI) não rodaram na máquina (ordem do dono); o resultado vale o da Agent CI e do job `web-fidelity`.
- Client (`packages/client/src/ui`): `keyEventToCombo` (`key-event.ts`, com `key-event.test.ts`) traduz um evento de tecla do navegador na combinação do mapa, lendo `event.code` nas letras, nos números e nos símbolos quando há modificador; o preset `claude` e as ações novas entram em `default-registry.ts` e `catalog-keys.ts`; `keymap.ts` avisa quando uma tecla é reservada pelo navegador; `web-keymap.test.ts` confere o mapa da superfície `web`. Os textos das ações estão em `locales/{en,pt-BR}/tui.json`. A TUI não mudou: as áreas do terminal (`chat`, `sidebar`, `panel`, abas) continuam só da superfície `tui`, e o que o P10 acrescenta diz `surfaces` por conta própria.
- Teclas do preset `claude` na web ([V] cobertas por `web-keymap.test.ts`): paleta `Ctrl+K`, busca `Ctrl+Shift+K`, ajuda `Ctrl+/` e `F1`, lateral `Ctrl+B`, painel `Ctrl+.` e fechar o painel `Ctrl+\`, foco `F6` e `Shift+F6`, cenário seguinte e anterior `Ctrl+Shift+]` e `Ctrl+Shift+[`, ir ao cenário `Ctrl+1` a `Ctrl+9`, reabrir `Ctrl+Shift+T`, voltar e avançar `Alt+Left` e `Alt+Right`, renomear `Ctrl+Alt+R`, arquivar `Ctrl+Shift+Backspace` e `Ctrl+Alt+A`, link do cenário `Ctrl+Alt+L`, Visão geral `Ctrl+Alt+N`, Arquivos `Ctrl+Shift+F` e Configurações `Ctrl+,`.
- Protocolo e daemon: a rota nova `PATCH /v1/scenarios/:scenarioId` (`updateScenario`, corpo `{name?, state?}`, resposta `{scenario}`, com `Idempotency-Key`), em `scenario-commands.ts` com testes em `command-routes.test.ts`; `docs/reference/api-routes.json` foi regenerado. O evento `scenario.archived` só sai na passagem de ativo para arquivado, então a web pede um `resync` depois de renomear e de reabrir. Chaves de configuração: `app.keymap.preset` (`claude`, `agents`, `classic`) e `app.keymap.overrides`, em `config.ts` com testes em `config.test.ts` e o esquema em `ui-config.ts`. A seção `app` vale no reinício, então o preset gravado pela aba Atalhos chega à TUI no próximo início.
- Web (`packages/web/src/keymap/*`): `KeymapProvider` (resolve o mapa, trata as teclas e expõe `useKeymapUi`), `Palette` (`#ovl`, do mockup) com o botão `PaletteButton` no cabeçalho do chat, `RenameDialog`, e a lógica pura em `keymap-config.ts`, `scenario-route.ts`, `scenario-nav.ts`, `handled-actions.ts` e `key-parts.ts`. A aba `shortcuts` (`panes/ShortcutsPane.tsx`, `styles/palette.css`) segue a tela `atalhos` do mockup e troca o preset na hora. O endereço do cenário é o hash `#/s/<id>`, escrito a cada troca e lido na abertura. O atalho antigo de `App.tsx` (um `keydown` solto) saiu. Na lateral entrou o botão Atalhos. Textos em `locales/{en,pt-BR}/web.json` (`palette`, `rename`, `keys`, `shortcuts`, `tabs.shortcuts`, `sidebar.shortcuts`).
- Testes [V: vitest local, 2026-12-02, 513 testes da web, da UI do client e das rotas e config do daemon]: `key-event.test.ts`, `web-keymap.test.ts`, `keymap-logic.test.ts`, `keymap.test.tsx` (modo `sample` e modo `api` sobre o `FakeDaemon`, que ganhou `PATCH` de cenário e `PUT /v1/config`), `App.test.tsx` e `config.test.ts`. A rodada achou um defeito: o `hashchange` que o happy-dom dispara pelo endereço que a própria página escreveu desfazia a escolha seguinte (reabrir voltava ao cenário anterior). O `KeymapProvider` agora ignora o endereço que ele mesmo escreveu, e um teste cobre o endereço digitado à mão.
- E2e do Playwright (`packages/web/e2e/shortcuts.ts`, script `pnpm --filter @otheater/web e2e`, passo novo no job `web-fidelity`): uma página nova para cada atalho, em 1440x900, com `?data=sample`. Em modo `sample` não há cliente, então arquivar, renomear e reabrir só confirmam que a tecla é tratada (abre o diálogo, mostra o aviso) e não mexem no daemon; o efeito no daemon está em `keymap.test.tsx`. [N] Não rodou.
- Fidelidade: a tela `shortcuts` (`atalhos`) saiu de `PENDING_SCREENS` e entrou em `SCREENS`. A tela `command-palette` continua pendente: ela é uma sobreposição e a comparação dela não foi desenhada.
- Decidido pelo dono (N416, 2026-12-02): o padrão da web é `claude` (a TUI mantém o dela); o endereço é o hash `#/s/<id>`, que não chega ao servidor, e o servidor estático do P4 não muda; o token `--scrim` está em `styles/mockup.css`, nos três blocos de tema, como no mockup; as teclas das ações novas nos presets `agents` e `classic` ficam para o P10b.
- [proposta] O que o P10 escolheu e o dono pode mudar:
  - a paleta é plana, com a palavra do grupo em cada linha ("Abrir", do mockup, nas telas), e as linhas `scenarios.go1` a `go9` ficam fora dela, porque os cenários já são listados;
  - a busca (`Ctrl+Shift+K`) procura só em nomes de cenário;
  - voltar e avançar (`Alt+Left` e `Alt+Right`) não valem dentro de uma caixa de texto;
  - o preset escolhido na aba Atalhos vale na hora e vai ao daemon por `PUT /v1/config`;
  - onde o navegador reserva a tecla, a web usa a variante do mapa, e a aba Atalhos diz isso numa frase;
  - em modo `sample`, arquivar, renomear e reabrir não fazem nada no daemon;
  - o `Chat` recebe o cenário pelo contexto e o botão da paleta fica desligado fora do provedor;
  - renomear e reabrir pedem `resync` porque não existem os eventos `scenario.renamed` e `scenario.reopened`.
- Ficou de fora:
  - fixar e marcar como lido: a semântica não está definida (pergunta abaixo);
  - `scenarios.new`, que espera o P9b (novo projeto);
  - `tabs.open.directives` e `tabs.open.workflows`;
  - `Alt+Up` e `Alt+Down` e as teclas do chat;
  - as teclas da tela dividida, de Mudanças, do Navegador e do Terminal (são dos passos próprios);
  - zoom, localizar e recarregar, que ficam com o navegador;
  - a seção de agentes da paleta;
  - `tabs.add` e `tabs.close`, que não têm tecla na web;
  - as teclas dos presets `agents` e `classic` para as ações novas: até o P10b (N416), nelas as ações só aparecem na paleta.
- Perguntas ao dono:
  - o que "fixar" e "marcar como lido" fazem num cenário (rota, campo e onde aparece)? Se vão existir, ficam para um passo com o desenho;
  - [N] `Ctrl+Shift+T`, `Ctrl+Shift+K` e `Alt+Left` chegam à página em todos os navegadores? Só um navegador de verdade confirma (o e2e usa o Chromium do Playwright, que não reserva essas teclas).

**Como ficou (P10b)** (2026-12-03; [V] com os testes locais de `client`, `web`, `protocol` e a config do daemon; tabela decidida pelo dono por múltipla escolha, igual à recomendação, N416):

- `classic` recebe, para as ações só da web, as mesmas teclas do `claude`, que não colidem com as dele (Ctrl+B, Ctrl+J, F6, Ctrl+K, F1, Ctrl+/, Ctrl+,).
- `agents` recebe a família Alt: fechar painel `Alt+Shift+J`, arquivos `Alt+Shift+F`, novo cenário `Alt+N`, próximo e anterior `Alt+]` e `Alt+[`, ir ao 1 a 9 `Alt+1` a `Alt+9`, reabrir `Alt+Shift+T`, renomear `Alt+R`, arquivar `Alt+Shift+A`, copiar link `Alt+L`, busca `Alt+Shift+K`, voltar e avançar `Alt+Left` e `Alt+Right`, visão geral `Alt+O`. Fica longe de `Alt+D`, `Alt+E` e `Alt+F`, que um navegador pode usar nos menus [N].
- Chave nova `app.keymap.digits: on | off` (padrão `on`) [proposta]: `off` tira as teclas das posições 1 a 9 em todos os presets; um `override` de uma delas continua valendo. [N] Se `Alt+1` a `Alt+9` (Linux) e `Ctrl+1` a `Ctrl+9` chegam à página depende do navegador; só um navegador de verdade confirma.
- Código: `default-registry.ts` (`webKeys` com `agents` e `classic`), `ui-config.ts` (`APP_KEYMAP_DIGITS_MODES`), `keymap-config.ts` da web (`withDigits`); testes em `web-keymap.test.ts`, `keymap-logic.test.ts` e `config.test.ts`. A aba Atalhos lê o registro e não mudou.

### P11 a P15. Os painéis novos (depois do ok do dono no P1)

- **P11, Mudanças:** o diff da demanda e o da integração (a rota da demanda já existia; a da integração não, e entrou no P11), com navegação entre arquivos e trechos, e o comentário numa linha, que vira `code_snippet` no chat.
- **Feito no P11** (2026-12-02, branch `fase12/p11-mudancas`; os testes só rodam na CI, não foram rodados na máquina):
  - **Rota nova `GET /v1/plays/:playId/integration/diff`** (`getIntegrationDiff`, erros `not_found` e `unavailable`; protocolo em `protocol/src/api/trajectories.ts`, serviço em `daemon/src/trajectory/service.ts`, manipulador em `daemon/src/api/routes/trajectories.ts`; `docs/reference/api-routes.json` regenerado).
    - Responde `{ playId, available, unavailable, diff, truncated }`, com `unavailable` em `no_vcs`, `no_repo` ou `no_branch`; é o `git diff <branch da jogada>...<branch de integração>` do primeiro repositório do cenário, cortado em `4 × tools.output_max_bytes`.
    - **[proposta]** O corte vale quatro vezes o limite da saída das ferramentas (o diff de uma jogada inteira é maior que o de uma tentativa). **[proposta]** A degradação vai na resposta (`available: false` e o motivo), como a rota do diff da demanda faz; por isso não há evento novo.
  - **Lógica pura no client (P22d).** `packages/client/src/models/diff.ts` recebe o que era da TUI (`parseUnifiedDiff`, `diffStat`, `statLabel`, `changedFiles`, `pairDiffLines`) e acrescenta `parseDiffFiles` (arquivos e trechos), `hunkStops` e `stepHunk` (navegação), `commentLabel` e `commentIndication` (o comentário vira a indicação). `packages/tui/src/variants/diff.ts` só reexporta, com os nomes antigos como apelidos, e a TUI se comporta como antes.
  - **Painel (`packages/web/src/panes/ChangesPane.tsx`, `panes/changes/`).** Aba nova `changes`, fechada ao abrir (entra pelo "+"). `DiffViewer` é o componente comum: lista de arquivos à esquerda, trecho à direita, modo unificado ou lado a lado, navegação entre trechos (botões e as teclas `n` e `p`), faixa de linhas com Shift+clique, e a caixa de comentário do mockup. Enviar chama `useIndicationRegistry().add` do P7: uma indicação `code_snippet` com o rótulo `arquivo:Lnúmero` (ou `Lde-Lpara`), o resumo do comentário e o trecho do diff.
    - `sample`: a tela "3. Mudanças" do mockup (três arquivos em `sample.ts`), e `changes` saiu de `PENDING_SCREENS` para `SCREENS` na comparação do `web-fidelity`.
    - `api`: a jogada mais recente do cenário escolhido; a origem é a integração ou uma demanda (select), com "Atualizar", e avisos para sem cenário, sem jogada, diff indisponível, vazio e cortado.
  - **Chaves.** Nenhuma chave `app.*` nova: a vista inicial (unificado ou lado a lado) lê `ui.tuiLayout.diffView`. **[proposta]** Reaproveitar a chave da TUI; uma chave própria da web fica como pergunta ao dono (abaixo). Textos novos em `locales/{en,pt-BR}/web.json` (`tabs.changes` e o bloco `changes`).
  - **Deixado de fora.**
    - O clique no chip da bandeja para abrir a aba Mudanças no trecho: o P7 só carrega o campo `tab`, e a navegação por ele não existe ainda.
    - Chave própria da web para a vista inicial do diff **[a definir, ao dono]**.
    - Comentário em diff de binário ou de arquivo sem trecho (o painel mostra a nota).
    - O diff por tentativa (hoje a demanda usa a última tentativa, como a rota já fazia).
  - **Verificado [V]:** `tsc -b` limpo (protocolo, daemon, client, tui e web, com os testes), eslint e prettier nos arquivos tocados, `pnpm deps` sem violação. **Escrito, só a CI roda [N]:** `packages/client/src/models/diff.test.ts`, `packages/daemon/src/trajectory/service.test.ts`, as asserções novas em `trajectory-e2e.test.ts`, `packages/web/src/panes/changes/changes.test.tsx`, os testes da TUI do diff e do catálogo, e a tela `changes` do `web-fidelity`. **Não verificado [N]:** a fidelidade em pixels da tela `changes` contra o mockup; o diff de integração contra um repositório git real fora dos testes do serviço.
- **P12a:**
  - Cria o `packages/file-viewers`, copiado do Folder Browser, com a nota de origem e a MPL-2.0 por arquivo.
  - A interface `FileSource` (ler, listar, gravar e saber o tipo) fica no lugar do `window.fb`.
  - O estilo usa os tokens do mockup.
  - Uma dependência com licença proibida fica de fora e vai ao dono. Os visualizadores de Office e de mídia ficam fora da Fase 12 e voltam depois, com a conferência de licença (R6; N407, dono, 2026-12-01).
  - Os arquivos de fora do worktree abrem num quadro isolado, sem rede, com a CSP do P4.
- **Feito no P12a** (2026-12-01, branch `fase12/p12a-file-viewers`; os testes só rodam na CI leve, não foram rodados na máquina):
  - **O que entrou** [V: `tsc -b`, eslint e prettier limpos no pacote]:
    - `packages/file-viewers`, pacote privado do workspace, copiado do Folder Browser (MPL-2.0, commit `6e239f43492ea5c8ab3e2a161f3e8407e056fb18`). Cada arquivo copiado leva `Copied-From:` e `SPDX-License-Identifier: MPL-2.0`; a entrada está em `tools/verify/copied-code.json`, o `NOTICE.md` do pacote conta a origem e o `THIRD_PARTY_NOTICES.md` foi refeito com `pnpm notices`.
    - Conjunto inicial: texto e código (CodeMirror 6, só leitura), imagem, PDF (pdf.js) e Markdown (formatado ou fonte). `FileSource` (`stat`, `read`, `list`, `write`) no lugar do `window.fb`; o pacote não conhece o daemon nem a web (regra `file-viewers-never-daemon-or-web` no depcruise).
    - Arquivo de fora do worktree abre num quadro isolado (`SandboxFrame`): `iframe` com `sandbox=""` (sem script, formulário, navegação nem popup), `srcdoc` estático (sem script e sem `href`), `referrerPolicy="no-referrer"` e CSP `default-src 'none'` (só `img-src blob: data:` e o estilo do próprio quadro). Imagem chega ao quadro como `data:`. PDF de fora **não** é desenhado (o pdf.js precisa de worker): o arquivo nem é lido, e a tela oferece só "Salvar como".
    - Estilos com os tokens do mockup (`--bg`, `--panel`, `--text`...); textos em `locales/en/fileviewers.json` e `locales/pt-BR/fileviewers.json` (o `catalogs` passa).
  - **Licenças (R6)** [V: `node tools/verify/dist/cli.js licenses` dá OK, 0 indecisas, 0 proibidas]:
    - Entraram: pdf.js (`pdfjs-dist`, Apache-2.0), `marked` (MIT, sem dependências), CodeMirror 6 e lezer (MIT), React (MIT); em desenvolvimento, `happy-dom` e Testing Library (MIT).
    - **Troca [proposta]:** o Folder Browser usa o `markdown-it`, mas o `argparse` 3.0.4 que ele puxa é **PSF-2.0**, fora da lista da política no nível B (a N223 aceitou a PSF-2.0 só no nível D). Em vez de decidir a política, o pacote usa o `marked` 18.2.1 (MIT, de 2026-11-16, com mais de duas semanas). Efeito [V: rodado em Node]: o texto bruto em HTML continua virando texto; link `javascript:`, `file:` e `data:` perde o `<a>`; imagem vira a descrição; o `marked` transforma URL solta em link (o `markdown-it` do Folder Browser não, `linkify: false`), e o clique segue indo ao hospedeiro.
    - Ficaram de fora, por escopo e por dúvida (decisão do dono): visualizadores de Office (`odr-core`, cujo WASM embute o `uchardet`, MPL-1.1 OU GPL-2.0-or-later OU LGPL-2.1-or-later [S: licença declarada no pacote]; `jszip`, MIT OU GPL-3.0-or-later [S]) e de mídia; e, sem dúvida de licença conhecida mas fora do conjunto inicial, `js-beautify`, SCSS/Sass/Less, editor, hex, fonte, tabela, zip e diff **[N: licenças não conferidas pelo verificador]**.
  - **Chaves de configuração que o daemon ainda não tem** (os padrões foram aceitos pelo dono em 2026-12-01, N407; o `config.ts` do daemon não foi tocado; os nomes e os modos estão em `FILE_VIEWER_KEYS`, e `settingsFromConfig()` lê os valores):
    - `app.files.external`: `frame` (padrão), `block`, `inline`;
    - `app.files.limits`: `standard` (padrão), `strict`, `generous`;
    - `app.files.pdf_passwords`: `session` (padrão), `never`;
    - `app.files.markdown`: `formatted` (padrão), `source`;
    - `app.files.wrap`: `off` (padrão), `on`;
    - `app.files.zoom`: `auto` (padrão), `fit-width`, `actual`.
  - **Eventos de protocolo que faltam** (**[proposta]**; hoje o pacote só chama `onNotice`, que o hospedeiro liga ao protocolo): `external-framed`, `external-blocked`, `external-pdf-blocked`, `too-large`, `unsupported`, `read-failed` (com `path`, `origin` e `detail`), e um evento por valor inválido de configuração (`settingsFromConfig().invalid`).
  - **Não testado** [N]: nenhum teste foi rodado na máquina (regra da CI leve); CodeMirror, pdf.js (só com mock), `IntersectionObserver` e `getComputedStyle` de variáveis CSS no happy-dom só se confirmam na CI; nada foi aberto num navegador real (o quadro isolado, a CSP e o pdf.js com worker de verdade ficam para o P12c).
- **P12b:**
  - `GET /v1/scenarios/:id/files` e `GET` e `PUT` do conteúdo, presos ao worktree.
  - `app.files.edit: idle_only` recusa a gravação com um Ator ativo.
  - A ferramenta `show_file` dos agentes abre o arquivo no painel; na TUI, mostra um aviso e abre com `xdg-open`.

**Feito no P12b** (2026-12-01, branch `fase12/p12b-arquivos-worktree`):
- **Rotas [V: `tsc -b` limpo; o vitest não rodou aqui, só a CI].** Entraram no protocolo (`packages/protocol/src/api/files.ts`) e no catálogo `docs/reference/api-routes.json` (gerado a partir do build, sem o vitest):
  - `GET /v1/scenarios/:scenarioId/files?path=&after=&limit=`: lista uma pasta, com as pastas primeiro, cursor por nome e `kind`, `size`, `mime`, `binary` e `modifiedAt` por item;
  - `GET /v1/scenarios/:scenarioId/files/content?path=`: o conteúdo, com `kind` (`text`, `image` ou `binary`), `encoding` (`utf8` ou `base64`), `truncated`, `version`, `editable` e `readOnlyReason`;
  - `PUT /v1/scenarios/:scenarioId/files/content`: grava um arquivo de texto (comando, com a idempotência dos outros).
- **Qual worktree [proposta].** `playId` e `demandId` (opcionais, na query e no corpo) escolhem a demanda; sem eles vale a tentativa mais recente que ainda trabalha, ou a mais recente de todas. O worktree vem do registro de tentativas, então nenhuma rota recebe nem devolve caminho absoluto. Sem tentativa: 404 `not_found` com `details.reason: "no_worktree"`.
- **Confinamento [V na leitura do código e nos testes escritos, sem rodar].** Caminho relativo ao worktree. `..`, `%2e%2e`, caminho absoluto e symlink que sai do worktree dão 403 `forbidden` com `details.reason: "outside_worktree"`; arquivo ausente, pasta no lugar de arquivo e nome escondido dão 404.
- **Chaves de configuração (todas em `config.ts`, com validação e teste).**
  - `app.files.edit`: `idle_only` (padrão do plano), `always`, `off`. `idle_only` recusa a gravação com uma tentativa ativa na mesma peça e demanda (409 `conflict`, `details.reason: "actor_active"`); `off` recusa tudo (403).
  - `app.files.max_size` [proposta: `8MB`]: texto acima do limite vem cortado (`truncated`) e só leitura; binário acima dele dá 413 `payload_too_large`; a gravação acima dele também dá 413.
  - `app.files.hidden` [proposta: `[".git"]`]: nomes que nunca são listados, lidos nem gravados, em qualquer nível.
  - `actors.show_file`: `auto` (padrão do plano), `ask`, `off`.
- **Tipos [proposta].** O MIME sai de um mapa curto por extensão; o que o nome não diz é decidido por um byte NUL nos primeiros 8 KiB (`binary`). SVG é texto com o tipo `image/svg+xml`. Os bytes mandam sobre o nome: um `.txt` que não é UTF-8 vira binário.
- **Gravação [proposta].** A `version` é o hash dos bytes lidos; com `expectedVersion`, um arquivo mudado no disco dá 409 `changed_on_disk`, e `overwrite: true` grava mesmo assim. Só grava texto UTF-8 que cabe no limite; binário ou cortado dá 409 `not_text`.
- **Eventos (em `packages/protocol/src/files-events.ts`; nenhum traz o conteúdo do arquivo, nem os logs).** `files.opened`, `files.saved`, `files.shown` (com `outcome`: `shown`, `denied` ou `disabled`) e `files.edit_refused` (com `reason`: `actor_active`, `off`, `not_text`, `too_large`, `changed_on_disk`, `outside_worktree`, `hidden` ou `not_a_file`). Toda recusa de gravação gera o evento.
- **`show_file` [proposta nas formas].** Ferramenta do Ator (`path`, `line` opcional). `auto` emite `files.shown` na hora; `ask` pergunta ao Produtor (cartão Allow/Deny das ferramentas do navegador), e um "não" é resposta (`shown: false`), não erro; `off` esconde a ferramenta, e uma chamada que ainda chegue é recusada com `outcome: "disabled"`. O caminho passa pelo mesmo confinamento; um que sai do worktree, escondido ou ausente volta como erro da ferramenta (`path_escapes`, `hidden`, `not_found`).
- **TUI [proposta].** `packages/tui/src/open-file.ts` e `layout/use-shown-files.ts`: no `files.shown` com `outcome: shown`, a linha de aviso diz qual arquivo o Ator mostrou, e o terminal abre uma **cópia** (pasta temporária privada) com `xdg-open` (macOS `open`; Windows `rundll32`, o mesmo comando do link de login), por uma porta que o teste substitui. Por SSH não abre (só o aviso), e texto cortado não abre. Os textos estão em `locales/*/tui.json` (`layout.showFile.*`).
- **Painel web:** não existe ainda (P12c); no web, a ferramenta só emite o evento.
- **Testado [V: escrito, rodado só pela CI]:** `config.test.ts`, `files-events.test.ts`, `api/routes/files.test.ts` (servidor real em porta efêmera, worktree temporário, symlinks, limite, binário, `idle_only`, `always`, `off`, conflito de versão e eventos sem conteúdo), `files/show-file.test.ts`, `files/mime.test.ts` e `tui/src/open-file.test.ts`. Só o fake-agent; nenhuma conta real.
- **Não testado [N]:** o vitest local (regra do passo); a abertura real por `xdg-open`, `open` e `rundll32` (a porta é falsa); o `show_file` por uma sessão MCP de verdade com um Executor real; a TUI desenhando o aviso na tela (o gancho está ligado no `shell.tsx`, sem teste de tela); Windows e macOS; symlink no Windows (o `lstat` e o `realpath` dele não foram vistos aqui).
- **Fora do escopo:** não há chave `ui` para ligar ou desligar a abertura da cópia no terminal (hoje ela acontece sempre que não há SSH); [proposta] uma chave `ui.showFile.open` com `open` e `notice` fica para o dono decidir, pois mexe no bloco `ui` do daemon e do client.
- **Arquivos compartilhados com o P4, só no mínimo:** `packages/daemon/src/config.ts` (blocos `app.files` e `actors`, longe do bloco `web`), `packages/protocol/src/index.ts`, `api/index.ts`, `api/registry.ts` (uma linha cada) e `packages/daemon/src/api/routes/{deps,index}.ts`. O `server.ts`, `api/web/` e os arquivos `web*` do protocolo não foram tocados.
- **P12c:** o painel Arquivos, com a árvore, os visualizadores e o editor.

**Feito no P12c** (2026-12-02, branch `fase12/p12c-painel-arquivos`):
- **Client.** `ApiClient.listFiles`, `getFileContent` e `putFileContent` sobre as três rotas do P12b, com teste (`client.test.ts`).
- **Painel Arquivos (`packages/web/src/panes/FilesPane.tsx`, `packages/web/src/files/`).** Aba nova `files` (fechada ao abrir; entra pelo "+"). Dois modos de dados:
  - `sample` (`?data=sample`): a tela de Arquivos do mockup, com árvore, código, imagem, PDF e editor de exemplo; os textos de exemplo ficam como dado em `sample.ts`, e a comparação do `web-fidelity` passa a incluir `files` (saiu de `PENDING_SCREENS` para `SCREENS`);
  - `api`: árvore paginada (cursor `nextCursor`, "Mostrar mais"), pastas que abrem e fecham sem nova leitura, `FileViewer` do `@otheater/file-viewers` sobre uma `FileSource` da web (`WorktreeFileSource`, sobre o `ApiClient`), e o cenário vem da barra lateral (`active-scenario.ts`).
- **Editor.** Grava com `expectedVersion`. `actor_active` trava a área e mostra o aviso no estilo do mockup (`.note.warn` com o selo `app.files.edit: idle_only`); `changed_on_disk` oferece Recarregar e Sobrescrever (`overwrite: true`); `app.files.edit: off` desliga a área. A decisão de editar vem da rota (`editable`, `readOnlyReason`), não de uma cópia do estado no cliente.
- **`show_file`.** Um `files.shown` com `outcome: shown` abre a aba Arquivos e o arquivo, mesmo com a aba fechada (`files/shown-watcher.tsx` e `files/open-request.ts`); `denied` e `disabled` são ignorados.
- **Ctrl+Shift+L.** A seleção do editor vira uma indicação por um ponto de ligação simples (`files/indications.ts`: `registerIndicationSink`). O chat ao vivo do P7 registra o ponto (`useFileIndicationSink`, em `components/chat/chat-context.tsx`, 2026-12-02) e cada seleção entra na bandeja como `code_snippet`, com o caminho no nome e a aba `files`. **[proposta]** Sem o chat ao vivo (modo `sample`, ou antes de abrir a sessão), o painel avisa "O chat ainda não recebe trechos de arquivos".
- **Chaves `app.files.*` do P12a no daemon.** `external`, `limits`, `pdf_passwords`, `markdown`, `wrap` e `zoom`, com os modos de `FILE_VIEWER_KEYS` (constantes `FILES_*_MODES` em `protocol/src/files-events.ts`, validação e teste em `config.ts` e `config.test.ts`). O painel lê `GET /v1/config` e converte com `settingsFromConfig()`.
- **CSP (`daemon/src/api/web/headers.ts`, com teste).** **[proposta]** `img-src 'self' data: blob:` (o quadro isolado e as imagens do visualizador usam URL de objeto) e `worker-src 'self'` (o worker do pdf.js sai do mesmo domínio, pelo empacotamento do Vite).
- **Limites conhecidos [N].** (1) `'wasm-unsafe-eval'` **não** foi acrescentado: o decodificador JPEG 2000 e outros WASM do pdf.js ficam desligados. (2) `assetsBase` do pdf.js (CMaps e fontes padrão) não é servido: PDF com fonte fora do arquivo ou CMap externo pode sair com fonte trocada. (3) O `line` do `files.shown` não é aplicado, porque o `FileViewer` não tem propriedade de linha. (4) Recarregar a árvore fecha todas as pastas. (5) A Ctrl+Shift+L leva só o texto selecionado, sem as linhas.
- **Eventos do P12a que ficam de fora.** Os avisos do visualizador (`external-framed`, `external-blocked`, `external-pdf-blocked`, `too-large`, `unsupported`, `read-failed` e os de valor inválido) **não entraram no protocolo**: não há rota do cliente para o daemon emitir evento. O painel mostra o aviso na tela, e o `onNotice` fica como o ponto de ligação quando houver essa rota.
- **Arquivos compartilhados.** `.dependency-cruiser.js` (a regra do web aceita `@otheater/file-viewers` e `pdfjs-dist`), `packages/web/package.json` e `pnpm-lock.yaml` (`@otheater/file-viewers` e `pdfjs-dist` 6.4.299), `vite.config.ts`, `tsconfig.json`, `locales/{en,pt-BR}/web.json` (blocos `tabs.files`, `files` e `sample.files`) e o `test-support.tsx` (rotas de arquivos e de configuração no `FakeDaemon`).
- **Verificado [V]:** `tsc -b` limpo, eslint e prettier nos arquivos tocados, `pnpm deps` sem violação. **Escrito, só a CI roda [N]:** `files/units.test.tsx`, `files/pane.test.tsx`, os testes do client, do daemon e da CSP, e o `web-fidelity` da tela `files`. **Não testado [N]:** o quadro isolado e o worker do pdf.js num navegador real; a CSP contra o PDF e a imagem reais.
- **P13, Terminal:**
  - A porta `TerminalSession` no daemon: abrir, escrever, redimensionar e fechar, por WebSocket com ticket de uso único, como o `ChatSocket`.
  - Roda sob a sandbox (`app.terminal: sandbox`).
  - xterm.js com o tema do mockup.
  - As ferramentas do Ator `terminal_list`, `terminal_read` e `terminal_run`, com `actors.terminal_tools` (padrão `ask`) e os segredos redigidos na saída.
  - O `!` interativo da TUI com PTY (N187), sobre a mesma porta.
  - A seleção no Terminal vira a indicação `terminal_snippet`.
  - O `node-pty` vai à conferência de licença e de build nos três sistemas antes de entrar; a alternativa é o launcher do projeto.

**Feito no P13a** (2026-12-02, branch `fase12/p13a-terminal-daemon`; a primeira metade do P13, sem o painel web e sem o `!` da TUI):
- **Porta e adaptador [proposta nas formas; V: `tsc -b` limpo, o vitest só rodou na CI].** `TerminalSessionPort` em `packages/core/src/ports/terminal-session.ts` (versão `0.1.0`): `open`, `write`, `resize`, `close`, `closeAll`, `get`, `list`, `read`, `subscribe` e `capabilities` (`pty`, `resize`). O adaptador `pipe` (`packages/daemon/src/terminal/pipe-adapter.ts`) é um processo filho com stdio por pipes, **sem PTY**: o que se digita não tem eco, `resize` é aceito e não faz nada (`applied: false`), e programas que exigem TTY ficam limitados. A saída (stdout e stderr, na ordem de chegada) vai a um buffer circular de `terminal.session.buffer_size` bytes, com `offset` por trecho; ao cortar o começo, o adaptador avisa uma vez (`buffer_cut`). Caracteres UTF-8 partidos entre dois pedaços não são cortados. Um adaptador com PTY entra depois pela mesma porta (`terminal.session.adapter`, hoje só `pipe`).
- **Sandbox [V na leitura do código].** `app.terminal` (já existia): `sandbox` (padrão) passa o comando pelo `confineCommand` da composição; `host` roda sem confinamento (é a escolha do dono); `off` recusa. Sem sandbox no modo `sandbox`, a sessão **não abre** (`no_sandbox`) e nunca cai para o host. O shell interativo sai de `terminal.session.shell` (lista de argv) ou, vazio, de `/bin/sh` (Linux e macOS) e `cmd.exe /d /q` (Windows); o comando de um `terminal_run` roda por `/bin/sh -c` ou `cmd.exe /d /s /c`. Tudo no worktree do cenário.
- **Rotas [V: no catálogo `docs/reference/api-routes.json`, gerado a partir do build, sem o vitest].** `POST /v1/terminal-tickets` (ticket de uso único, 30 s, a mesma regra do chat: o token vai no cabeçalho, e o ticket nunca vai a log ou evento) e `GET /v1/scenarios/:id/terminal?ticket=` (WebSocket). Quadros do cliente: `list`, `open`, `attach`, `detach`, `input`, `resize`, `close`. Quadros do daemon: `sessions` (o primeiro de todo socket), `opened`, `attached`, `output` (com `offset`), `resized`, `exit`, `error`. As sessões vivem no adaptador, **não no socket**: fechar o socket não encerra o shell, e um socket novo faz `attach` e recebe o buffer desde o primeiro byte retido. A rotação do token fecha os sockets com o código 1008 (as sessões seguem).
- **Cliente [V: `tsc -b`].** `TerminalSocket` em `packages/client/src/terminal-socket.ts`: pede o ticket, abre o socket, reconecta e refaz o `attach` de cada terminal anexado (o buffer volta inteiro, então o cliente descarta o que já tem pelo `offset`). `ticketFailure` saiu do `chat-socket.ts` para `ticket-failure.ts`, para os dois sockets usarem o mesmo.
- **Ferramentas do Ator [proposta nas formas].** `terminal_list`, `terminal_read` e `terminal_run` (`packages/daemon/src/terminal/tools.ts`; esquemas em `packages/core/src/registries/tools.ts`). `terminal_run` tem `effect: local_write`, abre uma sessão `origin: actor` no worktree da demanda, espera `terminal.session.run_wait` pelo fim e devolve a saída (no máximo `output_max`) ou o `terminalId` se ainda roda; passado `run_timeout`, a sessão é encerrada. **Os segredos são redigidos** (`maskSecrets`) em toda saída devolvida. `actors.terminal_tools`: `off` (esconde as três e recusa uma chamada que ainda chegue), `read` (só `list` e `read`), `ask` (padrão: ler é livre, rodar pergunta ao Produtor, com o cartão Allow/Deny) e `auto`. As falhas voltam como erro da ferramenta, não como exceção: `terminal_tools_off`, `no_demand`, `no_worktree`, `terminal_off`, `terminal_unavailable`, `too_many_terminals`, `not_found` e `cancelled`.
- **Chaves de configuração (todas em `config.ts`, com validação e teste).** `terminal.session.adapter` (`pipe`), `max_sessions` [proposta: 4 por cenário], `buffer_size` [proposta: 256 KiB], `keep_exited` [proposta: 8], `shell` (argv, vazio = o do sistema), `run_wait` [proposta: 30 s], `run_timeout` [proposta: 10 min, `off` para nenhum], `output_max` [proposta: 32 KiB]; `actors.terminal_tools`.
- **Eventos (em `packages/protocol/src/terminal-session-events.ts`; nenhum traz o conteúdo do terminal, nem os logs).** `terminal.opened`, `terminal.closed` (com `reason`), `terminal.denied` (com `reason`: `app_terminal_off`, `no_launcher`, `no_sandbox`, `too_many`, `tools_off`, `producer_denied`, `no_demand`, `no_worktree`, `not_found`, `exited`, `bad_input`), `terminal.degraded` (`resize_ignored`, `buffer_cut`, `slow_client`), `terminal.tool_used` (com `outcome`: `done`, `denied`, `disabled`, `cancelled`, `failed`) e `terminal.socket_closed`. Toda recusa e toda degradação gera o evento.
- **`node-pty` [S: `npm view`, somente leitura, 2026-12-02; nada foi instalado].** Versão 1.1.0 (publicada em 2026-12-01), licença MIT, repositório `microsoft/node-pty`, `node-addon-api` como única dependência, 64 MB desempacotado. O `install` roda `node scripts/prebuild.js || node-gyp rebuild`: quando não há binário pré-compilado para o sistema, compila com `node-gyp`, o que exige Python e um compilador C++ (no Windows, as ferramentas do Visual Studio). Isso é a R3 do plano, e **não foi conferido nos três sistemas [N]**. O P13a não depende dele: o PTY entra por um segundo adaptador.
- **Perguntas ao dono — decididas em 2026-12-02 (N411), todas como a proposta:**
  - PTY: (a) o `node-pty`, como dependência nativa com o risco de build; (b) um *launcher* do projeto, com sandbox, que abre o pseudoterminal por um helper próprio; (c) ficar só com o `pipe`, sem eco e sem programas de tela cheia. [proposta: (c) agora, (a) como adaptador opcional depois da conferência nos três sistemas.]
  - `app.terminal` com `sandbox` sem sandbox disponível: hoje recusa. [proposta: manter; o dono troca por `host` se quiser.]
  - Os padrões das chaves acima (4 sessões, 256 KiB, 8 encerradas guardadas, 30 s, 10 min, 32 KiB).
- **Testado [V: escrito, rodado só pela CI]:** `terminal/pipe-adapter.test.ts` (processo real com `process.execPath`), `terminal/service.test.ts`, `terminal/tools.test.ts`, `terminal/socket.e2e.test.ts` (daemon real em porta efêmera: ticket, reanexar, buffer, erros, rotação do token, `app.terminal: off`), `api/terminal.test.ts` (protocolo), `client/src/terminal-socket.test.ts` (`fake-websocket`), mais as contagens de eventos e de ferramentas e `config.test.ts`. Nenhuma conta real e nenhuma rede.
- **Não testado [N]:** o vitest local (regra do passo); a sandbox real (o teste usa um confinador que devolve o comando como está); Windows e macOS; um PTY (não existe); o painel (P13b); uma sessão MCP de verdade chamando `terminal_run` com um Executor real.
- **Arquivos compartilhados, só no mínimo:** `config.ts` (o bloco `terminal` e a chave `actors.terminal_tools`), `shell-config.ts`, `daemon.ts` (a ligação e `DaemonHandle.terminalService`) e as linhas de exportação dos índices do protocolo e do core. O `client.ts`, `api.remote` e `packages/web` não foram tocados.
- **P13b:** o painel Terminal (xterm.js com o tema do mockup), o `!` interativo da TUI sobre a mesma porta e a seleção que vira `terminal_snippet`.

**Feito no P13b** (2026-12-02, branch `fase12/p13b-terminal-web`; o painel web, sem o `!` da TUI):
- **Aba Terminal [V: `tsc -b`, eslint, prettier e vitest da web].** `packages/web/src/panes/TerminalPane.tsx`, registrada em `tabs.tsx` e em `TAB_IDS` logo depois de Consumo (a ordem do `TABS` do mockup). No modo de dados `sample`, é a tela "1. Terminal" do mockup (`terminal/SampleTerminal.tsx` e `sample-terminal.ts`: duas sessões de exemplo, linha de comando, histórico, "Parar processo" e "Indicar seleção"). No modo `api`, `terminal/ApiTerminal.tsx` abre o `TerminalSocket` (`ApiClient.terminal(scenarioId)`) do cenário ativo e desenha a sessão com xterm.js.
- **xterm.js [S: `npm view`, 2026-12-02].** `@xterm/xterm` 6.0.0 e `@xterm/addon-fit` 0.11.0, MIT, carregados por `import()` quando a aba abre (`terminal/xterm-view.ts`). As cores saem dos tokens da página (`--panel-2`, `--text`...) e mudam com o tema claro ou escuro. O `.dependency-cruiser.js` passou a aceitar `@xterm/xterm` e `@xterm/addon-fit` na regra da web, e o `THIRD_PARTY_NOTICES.md` foi regerado.
- **Comportamento [V: `terminal/terminal.test.tsx`, com socket e tela falsos].** Ao conectar, anexa a primeira sessão em execução; as abas de sessão vêm do quadro `sessions` (shells do Produtor numerados, sessões do Ator pelo rótulo). "+ nova sessão" abre no tamanho da tela (80x24 antes de a tela ter tamanho); "Fechar sessão" fecha a que roda e desanexa a encerrada; "Parar processo" manda Ctrl+C com PTY e fecha sem PTY; "Limpar" limpa só a tela. A saída repetida depois de reconectar é descartada pelo `offset`, contado em bytes (`freshOutput`). O redimensionamento só vai ao daemon para sessão com PTY, porque o `pipe` responde `applied: false`.
- **Entrada.** `web.terminal.input` (N414, dono, 2026-12-02; registrada no esquema do daemon e servida em `GET /v1/config`): `auto` manda tecla a tecla quando a sessão tem PTY e, sem PTY (o `pipe` não tem eco), edita a linha na página (`LineEditor`: eco, Backspace, Ctrl+U, Ctrl+C, colar várias linhas) e manda a linha no Enter. Uma entrada longa é cortada em pedaços de `TERMINAL_INPUT_MAX` sem partir um par substituto.
- **Indicação `terminal_snippet`.** A seleção vira uma indicação no `IndicationRegistry` do P7, com o rótulo do mockup ("shell 1 · 3 linhas") e a primeira linha cortada em 60 caracteres. Como no `chatSys` do mockup (N414), toda indicação que entra na bandeja, de qualquer painel, também escreve no chat uma linha de sistema local (`use-indication-notes.ts`): o tipo como etiqueta, o rótulo, o detalhe entre aspas e "trecho anexado" ("captura anexada" para `web_element`) [V: `chat.test.tsx`]. O número de linhas respeita `terminal.snippet.max_lines` e `terminal.snippet.keep` do daemon.
- **`app.terminal: off`.** O painel não abre o socket e mostra o aviso; sem cenário ativo, pede um cenário.
- **Fidelidade.** A tela `terminal` saiu de `PENDING_SCREENS` e entrou em `SCREENS` (`web-fidelity`, só na CI [N]).
- **Arquivos compartilhados.** `tabs.tsx`, `defaults.ts` (`TAB_IDS`), `main.tsx` (os dois CSS), `fidelity/fidelity.config.ts`, `.dependency-cruiser.js`, `packages/web/package.json`, `pnpm-lock.yaml`, `THIRD_PARTY_NOTICES.md`, `locales/{en,pt-BR}/web.json` (`tabs.terminal`, `terminal.*`, `sample.terminal.*`) e `packages/client/src/client.ts` (`terminal()`).
- **Não feito [N].** (1) O `!` interativo da TUI sobre a mesma porta: é o P13c (N414). (2) A troca `sandbox`/`host` no painel fica só para ler, porque `app.terminal` é do daemon. **Não testado [N]:** o xterm.js num navegador real (o teste usa uma tela falsa, porque o DOM do teste não tem canvas), um PTY (não existe) e a sessão real contra o daemon.
- **Decidido pelo dono (N414, 2026-12-02).** A chave `web.terminal.input` com os modos `auto` (padrão), `line` e `raw`; a linha de sistema no chat ao indicar, como no mockup; o `!` da TUI como P13c.

**Feito no P13c** (2026-12-04, branch `fase12/p13c-bang-interativo`; o `!` da TUI em shell interativo, sobre a mesma porta `TerminalSession`):
- **Como funciona [V na leitura do código do Ink 8; o vitest só roda na CI].** O `!` abre o `TerminalSocket` do cenário (`ApiClient.terminal`) **antes** de largar a tela: o aviso de recusa ou de falha sai como nota local do chat, sem piscar. Com a sessão pronta, `useSuspendTerminal()` (a suspensão do Ink 8, que também suspende os relatórios de mouse) entrega o stdin e o stdout ao `BangShell` (`packages/tui/src/terminal-shell/`), que escreve o cabeçalho (o do `drawBang()` do mockup), a saída da sessão e manda as teclas. Ao sair, o Ink volta e a caixa do chat funciona como antes. Sai por `^]`, por `exit` ou por `^D` no shell.
- **`app.terminal` e sandbox/host.** Quem decide é o daemon: com `off` ele responde um quadro `error` (e emite `terminal.denied`), e a TUI mostra "O shell do ! foi recusado" com a mensagem dele. O cabeçalho diz onde roda (`sandbox` ou `host`), lido do `TerminalInfo.place`.
- **Código compartilhado com a web.** `packages/client/src/models/terminal/session.ts` (`inputModeFor`, `inputChunks`, `freshOutput`, `LineEditor`) saiu do `packages/web/src/terminal/model.ts`, que agora o reexporta. Entrada: com PTY a tecla vai direto; sem PTY (o `pipe` não tem eco) a linha é editada na TUI (`web.terminal.input` vale para a web; na TUI, `ui.chat.bangInput`).
- **Chaves novas (todas [proposta]; `ui.chat.*` em `packages/protocol/src/ui-config.ts`, no `settings.ts` do client e no `config.test.ts` do daemon).**
  1. `ui.chat.bang`: `auto` (padrão), `interactive`, `line`. `auto`: um `!` sozinho abre o shell e `!cmd` continua em uma linha (o comportamento que já existia). `interactive`: todo `!` abre o shell, e `!cmd` digita `cmd` como a primeira linha. `line`: tudo como antes (um `!` sozinho é recusado como vazio). Alternativas: `interactive` ou `line` como padrão; ficou `auto` por ser a mais conservadora.
  2. `ui.chat.bangSession`: `close` (padrão) ou `keep`. `close` encerra o shell ao sair; `keep` só desanexa, e o próximo `!` reanexa à sessão do Produtor mais nova que ainda roda.
  3. `ui.chat.bangInput`: `auto` (padrão), `line`, `raw`. `auto` usa tecla a tecla com PTY e edição de linha local sem PTY.
  4. A tecla de saída `^]` (como o telnet), mais `exit` e `^D`. Não é chave [N]: fica fixa até o dono pedir.
  5. O tamanho da sessão é o do terminal, e o redimensionamento é repassado ao daemon (só tem efeito com PTY).
  6. Um shell por vez na TUI (`bangBusy`).
  7. Quedas durante o shell: a TUI avisa dentro do shell ("reconectando", "reconectado", "não enviado") e, se não volta, termina com a nota "shell perdido". Os avisos do lado do cliente **não** viram evento do protocolo (não há rota do cliente para o daemon emitir evento); os do daemon (`terminal.denied`, `terminal.opened`, `terminal.closed`) já existem.
- **Locales.** `layout.chat.bang.*` e `layout.chat.entry.local.bang*` em `locales/{en,pt-BR}/tui.json`.
- **Testado [escrito, rodado só pela CI].** `terminal-shell/shell.test.ts` (abrir, recusa, daemon fora, `keep` e `close`, saída com `offset`, `\n` sem PTY, modos de entrada, primeira linha, saída, erro, perda, reconexão e resize), `chat/bang-shell.test.tsx` (a TUI inteira com o `ink-testing-library`, socket e tela falsos), `client/src/models/terminal/session.test.ts`, e os testes de `chat/shell.test.ts` e `settings.test.ts`. Verificado [V]: `pnpm build` (com os projetos de teste) e `pnpm deps` limpos, eslint e prettier nos arquivos tocados.
- **Não feito ou não testado [N].** (1) A suspensão com um TTY de verdade (o `ink-testing-library` não é interativo, então a saída da tela alternativa e do modo raw não são exercidas). (2) Se o modo raw do libuv mantém o `ONLCR`: por isso, em sessão sem PTY, um `\n` solto vira `\r\n` na tela. (3) `open()` não tem tempo-limite próprio: a detecção de falha depende de o socket ir a `retrying` ou `closed`. (4) A aba Terminal dentro da TUI (a tela `terminal` do mockup) não entrou; só o `!`. (5) O mockup não foi mudado: a tela `bang` já cobre o cabeçalho.
- **P14, Ditado:**
  - A porta `Dictation`.
  - O motor é escolhido por medição: a Web Speech API do navegador ou um motor local.
  - O resultado da medição vai ao dono antes de virar padrão.

**Feito no P14** (2026-12-04, branch `fase12/p14-ditado`; os testes só rodam na CI leve, não foram rodados na máquina):
- **O que entrou [V: `tsc -b`, eslint e prettier nos arquivos tocados].**
  - A porta `Dictation` no core (`packages/core/src/ports/dictation.ts`), com o motor falso em `core/src/testing/fake-dictation.ts`. A CI usa só o falso: nada de whisper, rede ou microfone.
  - Dois adaptadores. `local`: o daemon roda o whisper.cpp como processo filho (`packages/daemon/src/dictation/whisper-cpp.ts`; o binário e o modelo ggml vêm das chaves, o OTheater não empacota nem baixa nenhum). `browser`: a Web Speech API, só no `packages/web` (`speech-recognizer.ts`).
  - Quatro rotas (`startDictation`, `sendDictationAudio`, `transcribeDictation`, `finishDictation`, em `packages/protocol/src/api/dictation.ts`). O áudio vai ao daemon em blocos PCM s16 de 16 kHz mono em base64, de no máximo 256 KiB (o corpo da API tem 1 MiB). O catálogo `docs/reference/api-routes.json` foi regenerado.
  - No cliente, o `DictationController` (`packages/client/src/dictation/`), com as visões `idle`, `starting`, `recording`, `finishing` e `failed`, e a ação `chat.dictate` do mapa de teclas (Alt+Shift+D nos três presets **[proposta]**: o Ctrl+D do mockup é a tecla de favoritos do navegador e está na lista `BROWSER_RESERVED`; no desktop, `ui.keymap.overrides` pode ligar o Ctrl+D).
  - Na web: a faixa "Gravando" do mockup ligada ao motor real (`DictationBar`, contador, texto parcial, aviso e estado de erro), o botão do microfone na caixa, o Alt+Shift+D pelo mapa de teclas existente (o `KeymapProvider` dispara o evento `otheater:dictate` e o hook do compositor responde) e o CSS do mockup.
- **Escolha do motor (dono, 2026-12-04).** `app.dictation.engine`: `auto` (padrão), `local`, `browser`, `off`. No `auto`, o local vem primeiro: com o whisper.cpp configurado e presente, usa-se ele; senão cai-se no navegador com o aviso visível de que o áudio sai da máquina (o Chrome envia o áudio da Web Speech API a um serviço do Google [S: MDN, 2026-12-04]) e o evento `dictation.fallback`. Sem motor nenhum, o botão mostra o estado de erro do mockup. O padrão só fica definitivo depois que o dono vir a medição abaixo.
- **Chaves novas.** `app.dictation.engine`; `app.dictation.fallback` (`warn` padrão, `deny`) **[proposta]**; `app.dictation.language` (`auto` padrão, ou uma tag BCP 47) **[proposta]**; `app.dictation.max_duration` (`2m`) **[proposta]**; `app.dictation.local.binary` e `app.dictation.local.model` (sem padrão: o dono dá os caminhos); `app.dictation.local.threads` (`4`), `app.dictation.local.timeout` (`60s`) e `app.dictation.local.partial_interval` (`2s` ou `off`) **[proposta]**. Na web: `web.dictation.partial` (`show` padrão, `hide`) e `web.dictation.on_stop` (`insert` padrão, `send`, `discard`) **[proposta]**, as do quadro de chaves deste plano. As chaves da web são lidas ao montar a caixa: uma mudança vale na próxima vez que a caixa é montada.
- **Eventos novos (4, de 289 para 293 no registro).** `dictation.started`, `dictation.stopped`, `dictation.failed` (os três da N395) e `dictation.fallback` **[proposta]**. Nenhum carrega áudio nem texto, só contagens, o motor e a razão (12 razões de falha e 5 de indisponibilidade do motor local, todas com texto em `locales/{en,pt-BR}/web.json`). O aviso do `auto` que antes só iria ao log também gera o evento.
- **Decisões minhas, todas [proposta].** (1) `ScriptProcessorNode` em vez de `AudioWorklet`: a CSP é `script-src 'self'` e `worker-src 'self'`, sem worklet por `blob:`; a API é antiga, mas funciona em todos os navegadores. (2) O reamostrador para 16 kHz é um filtro de caixa (média), simples e sem dependência. (3) O texto parcial do motor local vem de uma transcrição parcial pedida a cada `local.partial_interval`. (4) Um ditado por vez, com o cancelamento ao trocar de cenário ou desmontar a caixa.
- **Medição do motor local [V, com ressalva]** (`spikes/dictation/`, README com o ambiente, os hashes e como repetir; o download foi autorizado pelo dono em 2026-12-04; só o script e o README vão ao git). whisper.cpp v1.9.5 (MIT [V]), CPU, 4 threads, 4 frases com voz sintética do `espeak-ng`:

  | modelo | idioma | tempo / duração do áudio | RSS de pico | WER |
  | --- | --- | --- | --- | --- |
  | tiny | en | 0,08 a 0,13 | 177 MB | 0,09 a 0,17 |
  | tiny | pt | 0,10 a 0,14 | 177 MB | 0,20 a 0,48 |
  | base | en | 0,15 a 0,25 | 285 MB | 0 a 0,22 |
  | base | pt | 0,22 a 0,29 | 285 MB | 0,20 a 0,38 |

  A voz robótica tende a piorar o WER [N para voz humana]. Web Speech (Chrome): **[N]**, não medido; o roteiro do que o dono testa à mão (qualidade, latência, aviso, evento, permissão negada, navegadores sem a API) está no README do spike.
- **Testado [escrito, rodado só pela CI].** Protocolo (rotas, eventos, `ui-config`, catálogo), daemon (WAV, whisper.cpp com um binário falso, serviço, rotas e a configuração) e o `DictationController`; na web, o reamostrador, o gravador de PCM e a Web Speech com navegador falso, a faixa, as chaves e o hook com a rota falsa. Nenhum teste usa microfone, rede ou whisper de verdade.
- **Não testado [N].** O whisper.cpp pela rota do daemon de ponta a ponta; o microfone e a Web Speech num navegador real; Firefox e Safari; o `auto` em máquina sem whisper no navegador; a conferência visual do dono; o pico de memória do daemon com a transcrição em curso.
- **P15:**
  - Uma porta assíncrona de permissão no core: a sessão pausa, o cartão aparece na web e na TUI, e a resposta (ou o prazo) a retoma. Os modos `per_domain` e `always` do `browser.write_approval` usam a mesma porta **[proposta]**.
  - A sandbox do launcher na sessão direta em `readonly`.

**Feito no P15** (2026-12-04, branch `fase12/p15-permissao-assincrona`; parte 1: a porta, os eventos, a API, as chaves e a sandbox no `readonly`. Os testes vitest só rodam na Agent CI, não foram rodados na máquina; [V] verificado localmente = `tsc -b` dos projetos de teste, eslint e prettier nos arquivos tocados):

- **Porta [V: tsc].** `packages/core/src/ports/async-permission.ts` (`AsyncPermission {ask, pending, answer}`, `PermissionAsk`, `PendingPermission`, `SettledPermission`, `PermissionNotPending`) e a implementação `AsyncPermissionBroker` (`async-permission-broker.ts`), que guarda as perguntas na memória e conta o prazo com `Clock.sleep` (por isso o `FakeClock` dos testes o faz passar). O veredito é `granted`, `denied`, `expired` ou `cancelled`; um `AbortSignal` fecha como `cancelled` o que ainda espera (sessão ou tentativa que acabou).
- **Camada 2.** `SessionPermissions.ask?` e `onPermission` de `AgentSession` podem devolver uma `Promise`, e os três transportes (`fake-session-transport`, `acp-transport`, `acp-test-transport` do OpenCode) a aguardam: a requisição `session/request_permission` do ACP já bloqueia, então a sessão pausa de graça. `canAskProducer` (em `permission-rules.ts`) só deixa perguntar no que a política rejeitaria sem regra (`no_rule` ou `on_ask_reject`), nunca nas proibições do N99, nem em chamada MCP, e só se o cliente oferece `allow_once` (a liberação nunca é `allow_always`). Os motivos novos `producer_approved`, `producer_denied` e `producer_expired` entram no `permission.answered`.
- **Eventos [V: tsc; esquemas em `permission-async-events.test.ts`].** `permission.requested`, `.granted`, `.denied` (`by`: `producer` ou `session_ended`) e `.expired`, com a correlação (`playId`, `demandId`, `attemptId`). O título da chamada fica de fora dos eventos (pode ter segredo) e só vai na lista da API. Nenhum deles inicia tentativa (`span-projection`).
- **API [V: `pnpm api:catalog`].** `GET /v1/scenarios/:scenarioId/permissions` (`listPermissions`: `enabled` e as perguntas pendentes) e `POST /v1/permissions/:requestId/answer` (`answerPermission`, corpo `{answer: 'allow'|'reject'}`, resposta `{verdict, waitedMs}`; 404 se a pergunta não espera mais). O `packages/client` ganhou `listPermissions` e `answerPermission`. As perguntas vivem na memória do daemon: um reinício as encerra.
- **Chaves [proposta].** `permissions.async` (padrão `off`, para uma rodada sem ninguém olhando não parar numa pergunta que ninguém vê) e `permissions.deadline` (padrão `10m`, `off` = sem prazo). Com `permissions.async: off` nada muda: a política síncrona de hoje rejeita na hora.
- **Onde pergunta.** Tentativas (`attempt-runner`: um `AbortController` por tentativa, fechado no `finally`, e também em parar, sair do perfil e interromper) e sessões diretas com worktree. A sessão direta em `readonly` nunca pergunta: escrever é recusado, como antes.
- **Sandbox no `readonly` [V: tsc; testes só na CI].** `direct_session.readonly_sandbox` (padrão `sandbox`): a sessão `readonly` abre sob o launcher com `readOnlyWorktree: true`, que vai de `PoolRequest` por `launchSpec` e `launchWrapper` até o `filesystemRules` da `sandbox-srt` (o worktree sai do `allowWrite` e entra no `denyWrite`; o `commandIdFor` inclui a marca, para não reaproveitar o processo). `check_writes` não usa a sandbox: confere o `git diff` da pasta ao abrir, depois de cada turno e ao fechar, e avisa uma vez por mudança com `scenario.notice` de tipo novo `direct_readonly_written`. `off` é a sessão `readonly` de antes. Nenhum teste roda a sandbox real: os testes usam o launcher falso e o `RecordingSandbox`.
- **`browser.write_approval` [N].** Não foi ligado: o navegador é o P16. A porta já serve (`PermissionAsk` aceita `host`), então o P16 só precisa chamar `AsyncPermission.ask` para os modos `per_domain` e `always`.
- **Parte 2 [N].** O cartão de permissão na TUI e na web: ver o bloco "Feito no P15, parte 2", abaixo.
- **Testes (só na CI).** `async-permission-broker.test.ts`, `client-adapter-base.test.ts`, `permission-rules.test.ts`, `permissions/service.test.ts`, `permission-async-events.test.ts`, os de `sandbox-srt/policy.test.ts`, `sandbox-wiring.test.ts`, `pool.test.ts`, `config.test.ts` e sete casos novos no `direct.e2e.test.ts` com o fake-agent (liberar, recusar, prazo com o `FakeClock`, fechar a sessão, `async: off`, `readonly` sem pergunta, `check_writes`).

**Feito no P15, parte 2** (2026-12-05, branch `fase12/p15-parte2-cartoes`; os cartões da permissão assíncrona na TUI e na web. Os testes vitest só rodam na Agent CI, não foram rodados na máquina [N]; [V] verificado localmente = `tsc -b`, eslint e prettier nos arquivos tocados):

- **Client [V: tsc; testes só na CI].**
  - O store `permissions` (`stores/permissions.ts`) segue os eventos `permission.requested/granted/denied/expired`. Como o evento não traz o título (pode ter segredo), o item entra com `title: ''` e o cenário é marcado como velho, para a leitura de `listPermissions` trazer o título.
  - `loadPermissions(scenarioId)` está no `DaemonStores`.
  - O modelo `models/permissions` é o mesmo da TUI e da web: `permissionCards`, `scenarioPermissionCards`, `deadlineText`, `deadlineShare`, `answerPermissionCard` (o `not_found` do `answerPermission` conta como resolvido: outro cliente respondeu ou o prazo passou). A pergunta some no prazo pelo relógio do cliente, sem esperar o `permission.expired`.
- **TUI [V: tsc; testes só na CI].**
  - O modelo do P22d (`variants/permission.ts`) ganhou `permissionRequestOf` e `permissionRequestLines` (moldura, título, caminhos, host, prazo e teclas), ligados ao `use-chat-panel` e à coluna de atenção (`variants/context-column.tsx`).
  - Teclas: `a` ou `1` aprova uma vez; `r` ou `2` nega; `decision.aside` (Esc) põe o cartão de lado e `decision.open` (Ctrl+O) o reabre. São letras literais mais as duas ações que o cartão de decisão já usa, então não há colisão com o mapa de teclas. Enquanto aparece, o cartão de permissão tem a vez sobre o cartão de decisão.
  - Sem evento novo: os quatro `permission.*` do P15 bastam, e as contagens dos registros ficam como estão. Textos em `locales/{en,pt-BR}/tui.json` (`variants.permission.*`, `variants.attention.perm*`, `layout.chat.permission.hint`).
- **Web [V: tsc; testes só na CI].**
  - `PermissionCard.tsx` (`.decision.perm` do mockup) e `use-permission-cards.ts`, ligados ao `ChatLive` (antes das decisões) e ao pill de pendências do `ChatHeader`. Nos dois modos: `api` (dados do daemon) e `sample` (os dois cartões `pm1` e `pm2` do mockup, que ao responder viram "respondida" e baixam o contador, como o `updPend` do mockup).
  - Textos em `locales/{en,pt-BR}/web.json` (`chat.permission.*`, `sample.chat.permissions.*`); a chave `sample.chat.pills.pending` saiu, porque o pill agora é calculado. As regras `.decision.perm .meta` e `.decision.perm code` do mockup entraram em `styles/chat.css`.
  - A checagem de fidelidade não mudou: a tela `chat-permission-card` segue em `PENDING_SCREENS` [N: o relatório dela só sai na CI].
- **[proposta].**
  - Só há "Aprovar uma vez" e "Negar", porque a API só tem `allow` e `reject`; as opções "sempre neste domínio" e "para a sessão" do mockup ficam de fora.
  - O cartão da TUI não tem mouse. O "Enter responde" da barra de atalhos do contexto `decision` não vale para o cartão de permissão.
  - O contador do pill soma as decisões e as permissões.
  - A web conta o prazo de 1 em 1 segundo só enquanto há pergunta.
- **Não testado [N].** Nenhuma rodada com o daemon real e um Executor de verdade (só o fake-daemon e o fake-agent); o visual da web e da TUI não foi olhado; `permissions.async` continua `off` por padrão, então nada aparece sem o dono ligar a chave.
- **Testes (só na CI).** `stores/permissions.test.ts` e `models/permissions/model.test.ts` (client), `chat/permission-card.test.tsx` e quatro casos novos em `variants/permission.test.ts` (TUI, com `ink-testing-library` e o `fakeOnline`), `chat-permission.test.tsx` (web, com happy-dom: lista, aprovar, negar, falha, evento, prazo e o modo `sample`).

### P15b. Aba Workflows com o editor em grafo (N393)

- A aba Workflows inteira (N398), como no mockup do P1 e do P1b: a lista das versões com a ativa, o editor de YAML (CodeMirror 6) com o validador e o editor em grafo (@xyflow/react, estilizado pelo mockup).
- Usa só a API que já existe (N297): validar, simular com o agente falso, salvar e ativar. O modelo de Workflows vem do `packages/client` (P5).
- No modo `sync`, editar o grafo reescreve o YAML e editar o YAML redesenha o grafo. O validador roda nos dois lados.
- A conversão do grafo para o YAML mantém os comentários e a ordem das chaves do YAML **[proposta]**. Quando isso não for possível, o editor avisa antes de salvar.
- A posição dos nós é calculada por um layout automático e não é gravada no YAML **[proposta]**. A biblioteca de layout passa pela conferência de licença.
- Testes: a ida e volta entre o grafo e o YAML com os workflows prontos (docs/27), e um e2e do Playwright que monta um workflow pelo grafo, simula e salva.

**Feito no P15b** (2026-12-02, branch `fase12/p15b-workflows-grafo`):
- **O que mudou [V: `tsc -b`, eslint e prettier nos arquivos tocados; o vitest não rodou aqui, só a CI leve].**
  - **A aba Workflows** (`packages/web/src/panes/workflows/`) nos modos de dados `api` e `sample`, com o mesmo DOM do mockup: a biblioteca (versão ativa marcada, corridas abertas, origem, pacote), o editor de YAML (CodeMirror 6) com o validador (cada mensagem leva à linha), a simulação com o agente falso, salvar e salvar e ativar. A aba fala com um `WorkflowsBackend` (`backend.ts`): um sobre o daemon e outro sobre os dados de exemplo do `sample.ts`, em que salvar só avisa que é exemplo.
  - **O grafo** (`@xyflow/react` 12.12.1, estilizado em `styles/workflows.css`), com a paleta de passos, as propriedades do nó (passo, papel, parâmetros pelo esquema do passo, arestas) e o resultado da simulação pintado nos nós.
  - **O modelo vive no `packages/client`** (`models/tabs/workflows/graph.ts`, `model.ts`, `api.ts`), com testes: ler o YAML como grafo, editar o grafo, o layout, a conversão e o que a aba pede ao daemon. A web só desenha.
- **A chave `web.workflows.editor`** (`sync`, padrão; `graph`; `yaml`), em `protocol/src/ui-config.ts` e `daemon/src/config.ts`, com validação e teste. A aba lê o valor por `GET /v1/config` (`workflowsEditorModeOf`) e grava por `PUT /v1/config`; muda a quente. **Não há evento novo:** salvar e ativar já geram `workflow.library.changed`, e a aba usa esse evento para avisar que a biblioteca mudou em outro lugar (as gravações da própria aba são ignoradas).
- **Do grafo para o YAML [proposta].** A conversão edita o `Document` do pacote `yaml` no lugar, então comentários e ordem das chaves ficam. Quando algo não cabe (por exemplo, um comentário preso a uma aresta que mudou), o editor mostra o aviso na aba **antes de salvar** e oferece "desfazer a conversão". O aviso **não bloqueia** o salvar, e a mensagem do resultado do salvar repete que comentários foram perdidos. Nada disso vai pelo protocolo: o aviso é calculado no cliente e o pedido de salvar leva só o YAML.
- **Posição dos nós [proposta].** Layout automático em camadas, calculado a cada desenho e **nunca gravado no YAML**. Sem biblioteca de layout nova: o cálculo é próprio (`graph.ts`), então nada novo na conferência de licença além do `@xyflow/react` e do CodeMirror (`THIRD_PARTY_NOTICES.md`).
- **Passos novos no grafo [proposta].** `notify` ganhou um parâmetro padrão (`message`), porque o validador o exige. Os textos de exemplo do `sample.ts` foram corrigidos para passarem no validador (`revisao-rapida` ganhou a aresta para `done`; o esqueleto de um workflow sem texto usa `fetch_issue`).
- **Conversões que mudam o texto sem mudar o sentido [proposta].** Uma sequência em fluxo (`[a, b]`) reescrita pelo `yaml` pode trocar o espaçamento interno; é cosmético e a ida e volta compara o grafo, não os bytes.
- **Textos:** `locales/{en,pt-BR}/web.json` (chaves `workflows.*` e `web.workflows.*`).
- **Testes [V: escritos, rodados só pela CI leve].**
  - `graph.test.ts`: a ida e volta do grafo para o YAML com **todos** os workflows prontos (docs/27), a edição no lugar, o layout e o aviso de perda;
  - `model.test.ts` e `api.test.ts` (o cliente);
  - `ui-config.test.ts` e `config.test.ts` (a chave);
  - `WorkflowsPane.test.tsx`: o modo `api` com o `FakeDaemon` (biblioteca, editar o grafo e o YAML, validador, simular, salvar, ativar, conflito, recusa do daemon, aviso de comentários, desfazer, mudança em outro lugar, modo do editor) e o modo `sample` com `mountApp()`. Só o `fake-agent`; nenhuma conta real.
- **Não testado [N]:**
  - o vitest local (regra do passo);
  - o `@xyflow/react` e o CodeMirror num navegador de verdade: nos testes rodam no happy-dom, com stubs de `ResizeObserver`, `DOMMatrixReadOnly` e dos retângulos do `Range` (`dom-stubs.test-support.ts`), então arrastar, ligar nós com o mouse e o desenho exato (SVG, zoom) não foram vistos;
  - a comparação visual com o mockup (fidelidade) com o navegador;
  - **o e2e do Playwright (montar um workflow pelo grafo, simular e salvar) ficou de fora**, para o P21.
- **Desvio [proposta].** A chave `web.workflows.editor` é lida pelo `GET /v1/config`, não pelo `settings.ts` da web; o `fidelity.config.ts` não mudou.
- **A main foi trazida (2026-12-02, merge sem rebase; P7, P8, P9 e P12c).** [V: `tsc -b` limpo, `pnpm deps`, `pnpm verify`, eslint e prettier nos arquivos tocados; o vitest não rodou aqui.]
  - Ordem das abas em `TAB_IDS` e em `tabs.tsx`: `overview`, `trajectories`, `usage`, `agenda`, `orders`, `workflows`, `bundles`, `direct`, `files`, `settings`, `plugins`. Fica entre as Ordens e os Bundles, como na lateral do mockup (`Ferramentas`: Agenda, Ordens, Workflows, Bundles, Sessão direta) **[proposta]**.
  - `vite.config.ts`: os alias do P12c (`@otheater/file-viewers`) e do P15b (`@otheater/core`, `@otheater/workflows`) ficam juntos. `@xyflow/react` ficou só em 12.12.1 (a do P8), e o `pnpm-lock.yaml` se reconciliou sem mudar.
  - **Regras do depcruise [proposta]:** o P15b rodava com 11 erros na CI leve (`static`), porque o `packages/client` passou a importar `@otheater/workflows` (lógica pura) e `yaml`, e a web passou a importar o CodeMirror 6 e o `@lezer/highlight`. As duas regras (`client-only-protocol-and-zod` e `web-only-client-protocol-and-ui-libs`) foram ampliadas só com esses pacotes.
  - **Testes corrigidos pela leitura dos logs da CI leve (rodar de novo):** a fixture de `GET /v1/roles` usava `origin: 'framework'` (o contrato é `builtin`, `bundle`, `user` ou `workflow_package`); os testes de contagem de nós contavam também o nó terminal (`.wnode.n-end`); o teste da simulação do modo `sample` ligava um nó solto (erro `unreachable` do validador) e agora liga o nó antes de simular; `graph.test.ts` esperava perder o comentário acima do primeiro nó, mas o `yaml` o guarda no mapa `nodes` e ele fica (o teste agora usa um comentário de outro nó), e esperava que `params` sumisse do texto inteiro, quando outros nós o têm. O teste do catálogo (chaves com plural) já foi corrigido na main.
  - O `fidelity.config.ts` continua sem mudar: `workflows` segue em `PENDING_SCREENS` até a comparação visual ser feita com o navegador.

- **P16:**
  - O screencast do CDP pela API (WebSocket).
  - O controle pelo Produtor: mouse e teclado repassados.
  - O modo **indicar**: sobreposição, escolha do elemento e a indicação `web_element` anexada à mensagem, no registro genérico das indicações do P7.
  - O `browser.profile: import` (importar os logins de um navegador do Produtor para o perfil do cenário).
  - Mede o desempenho em telas grandes (§5.19, [a confirmar]).
  - **Feito no P16, parte 1** (2026-12-04, branch `fase12/p16-navegador-na-tela`; o screencast, o controle do Produtor, os eventos, o cliente e a aba Navegador na web; o modo indicar e o `profile: import` ficam para a parte 2):
    - Porta: `BrowserSession` não mudou. A tela é uma interface opcional à parte, `BrowserScreen` (`startScreencast`, `dispatchInput`), que o adaptador do Playwright (CDP `Page.startScreencast`, com o ack só depois de `onFrame` voltar) e o `FakeBrowserSession` implementam. [proposta] Opcional, para um adaptador sem tela (a extensão do P17, por exemplo) não ter de fingir uma.
    - API: `POST /v1/browser-tickets` e `WS /v1/scenarios/:id/browser?ticket=` (o desenho do terminal: ticket de uso único, batimento, caixa de entrada serializada, `1013` para cliente lento, `1008` para token girado). As recusas `screen_off` e `too_many` voltam como erro HTTP, antes do upgrade. Quadros do cliente: `watch`, `unwatch`, `take`, `release`, `mouse`, `key`, `text`, `navigate`; do daemon: `state`, `started`, `stopped`, `frame`, `page`, `control`, `error`. [proposta] Os quadros vão em JSON com o JPEG em base64 (sem quadro binário), pela simplicidade; o custo é cerca de um terço a mais de bytes que um quadro binário.
    - Controle: o Ator segura a página até o Produtor mandar `take`; sem página, o `take` é negado (`no_page`). O último `take` é o controlador; fechar o socket devolve a página (`socket_closed`); `browser.control.idle_release_ms` de silêncio também. Enquanto o Produtor segura, as ações de escrita do Ator (`open`, `click`, `fill`, `press_key`) são recusadas com `ToolRefusal('producer_in_control')` ou esperam até `wait_ms` (`browser.control.agent_while_producer: refuse | wait`); leituras e capturas passam. O portão fica em `BrowserTools.#run`: o `approval.ts` e o `#write` não foram tocados.
    - `navigate` do Produtor: só `http` e `https`; `domains` vira `any` para ele; `blocked_domains`, `local_urls` e `file_urls` continuam valendo; o `network.allow` do Ator não vale. Recusa é `PermissionDenied`.
    - Chaves [proposta], todas com modos: `browser.screen.mode` (`off`, `view`, `control`; padrão `control`), `quality` (60), `every_nth_frame` (2), `max_width` (1280), `max_height` (720), `max_viewers` (4), `busy_bytes`, `slow_bytes` e `page_poll_ms` (só global); `browser.control.idle_release_ms` (só global), `agent_while_producer` e `wait_ms` (podem ser trocados por cenário ou projeto). [proposta] Divergem de propósito da linha `browser.screencast.quality` e `max_fps` da tabela de chaves acima: o CDP regula por `everyNthFrame`, não por quadros por segundo; a linha deve ser lida como estas chaves.
    - Eventos: `browser.screen.started`, `browser.screen.stopped`, `browser.screen.denied`, `browser.screen.degraded`, `browser.screen.socket_closed` e `browser.control.changed` (motivos `taken`, `released`, `idle`, `socket_closed`, `scenario_ended`, `daemon_stop`).
    - Cliente: `BrowserSocket` (reconexão pela base `ReconnectingConnection`) e `ApiClient.browser(scenarioId)`. Depois de uma queda ele manda `watch` de novo, mas NÃO o `take`: o daemon devolveu a página ao Ator e quem decide pegar de novo é o Produtor. [proposta] Um quadro enviado com o socket fechado dá `BrowserNotOpenError` e não é enfileirado (um clique atrasado é pior do que um clique perdido).
    - Web: a aba Navegador (`packages/web/src/browser/`, `panes/BrowserPane.tsx`, `styles/browser.css`). No modo `sample` é a tela "2. Navegador" do mockup; no modo `api` mostra o último quadro numa `<img>`, a barra de endereço (editável só com o controle; Enter manda `navigate`, com `https://` quando falta o esquema), os botões Assumir e Devolver e o selo de quem segura. Mouse (movimento limitado a um a cada 40 ms), roda, teclas e colar viram quadros só com o controle do Produtor; a aba escondida manda `unwatch`. A tela entra em `SCREENS` da fidelidade (saiu de `PENDING_SCREENS`); o mockup mostra também as indicações e a extensão, que ficam para a parte 2 e o P17.
    - Testes [V: escritos; tsc, eslint, prettier, `pnpm build` e `pnpm deps` passam; os testes rodam na CI leve]: `control.test.ts`, `screen.test.ts` do serviço, os eventos em `events.test.ts`, `screen.e2e.test.ts` com o daemon de verdade e a sessão falsa, `browser-socket.test.ts` do cliente, `model.test.ts` e `browser.test.tsx` da web.
    - Não feito ou não testado [N]: o modo indicar (`web_element` no registro do P7) e o `profile: import` (parte 2); o `import` exige ler cookies cifrados de um perfil real e o chaveiro do sistema, o que a regra de segurança do repositório não permite nos testes: fica como [proposta] sem implementação; o screencast com um Chromium de verdade; a medição em telas grandes (R4) [N]; o nome da tecla `' '` no Playwright; `preventDefault` da roda; a ligação de `browser.write_approval` (`per_domain` e `always`), que é do P15.
  - **Feito no P16, parte 2** (2026-12-05, branch `fase12/p16-parte2-indicar`; o modo indicar, o evento `browser.annotation.added` e a ligação de `browser.write_approval` à fila de permissão do P15; o `profile: import` NÃO foi feito):
    - Porta: outra metade opcional, `BrowserInspect` (`elementAt(scope, point, options)`, com o guarda `isBrowserInspect`), ao lado de `BrowserScreen`. O `FakeBrowserSession` a implementa com `setElements` (caixas postas à mão; devolve a menor que contém o ponto) e `inspected`. O adaptador do Playwright a implementa em `inspect.ts`: `page.evaluate` de uma função só de leitura (`elementFromPoint`, entra em iframe do mesmo domínio, nunca clica, foca nem rola). O seletor é o mais estável que acha SÓ aquele elemento: `role=<papel>[name="..."]`, depois `[data-testid]`, depois um caminho CSS (`#id` ou `tag:nth-of-type`). O valor de um campo nunca sai: os `value` saem de uma cópia antes de ler o texto e o HTML, e um campo de senha, código de uso único ou cartão (`autocomplete`) volta `sensitive` e sem texto nem HTML. Prazo de 3 s (`INSPECT_TIMEOUT_MS`) [proposta].
    - API: quadro do cliente `inspect {ref, x, y, pick}` e resposta `element {ref, pick, element | null, page}`. `pick: false` é o passar do mouse (realce); `pick: true` é a escolha. Não precisa do controle da página (é leitura e continua enquanto o Ator age) e o clique nunca vai à página. O daemon corta de novo cada campo e valida o formato (`checkedElement`), porque a página é dado não confiável [N: contra um mundo principal hostil de verdade].
    - Evento `browser.annotation.added` (só na escolha de um elemento, nunca no passar do mouse): `scenarioId`, `kind` (`web_element`), `host` (o nome do host, sem porta), `selectorKind`, `tag`, `role?`, `textChars`, `sensitive` e `ref`. Sem seletor, nome, texto, HTML, URL nem valor (o esquema é estrito e um teste confere cada campo). Também ganharam evento: a recusa `indicate_off` (motivo novo de `browser.screen.denied`, dito uma vez por socket) e o campo opcional `channel: 'permission'` de `browser.approval`. Contagem do registro: 316 tipos do daemon (318 com os dois do play), depois do merge da main.
    - Web: o botão "Indicar elemento" da barra liga o modo (desligado até haver quadro). Ligado, o mouse manda `inspect` com `pick: false` (um a cada 120 ms, `INSPECT_GAP_MS` [proposta]) e a caixa do elemento é desenhada sobre a imagem (`highlightBox`, acompanha qualquer tamanho); o clique manda `inspect` com `pick: true` e não chega à página. A resposta vira uma linha do cartão "Indicações" (`IndicationsCard`, do mockup `docs/framework-ideas/mockup/app.html`; o caminho `docs/mockups/app.html` do roteiro não existe) com comentário, "Enviar ao chat" e "Remover". "Enviar ao chat" faz `registry.add({kind: 'web_element', tab: 'browser', ...})` no registro genérico do P7 (`I<n>`, vai com a mensagem). O texto vai marcado como "da página, não confiável"; a URL sai sem consulta nem fragmento (podem levar token). Textos novos em `locales/en` e `locales/pt-BR`.
    - Aprovação de escrita: `BrowserTools.#write` continua passando pelo portão do controle do Produtor e só depois por `WriteApprovals`. `per_domain` e `always` agora perguntam também pela fila de permissão assíncrona do P15 (`AsyncPermissionService.askBrowser`: o cartão, a notificação e os eventos `permission.*`; `sessionId` `browser:<callId>`, origem `attempt` ou `direct`, `kind: 'browser'`, título só na lista e fora dos eventos). Veredito `granted` libera, `denied` recusa (`approval_denied`), `expired` é `approval_expired` (recusa) e `cancelled` é `approval_cancelled` (falha). O `approval.ts` e o `settings.ts` foram reaproveitados: a memória de `per_domain` e a pergunta compartilhada entre chamadas simultâneas valem nos dois canais.
    - Chaves [proposta], todas com modos e só globais (um `BrowserOverrideSchema` as recusa): `browser.approval_channel` (`auto`, `permission`, `prompt`; padrão `auto`: a fila de permissão com `permissions.async: on`, senão o aviso do chat; `permission` sem a fila dá `approval_unavailable`); `browser.indicate.mode` (`on`, `off`), `max_text_chars` (300, até 2000), `max_html_chars` (1200, até 8000) e `hover_min_ms` (80; `0` sem limite).
    - `browser.profile: import`: NÃO implementado. Continua recusado com `profile_unavailable` (em todo `fallback`), porque importar logins é ler cookies cifrados de um perfil real e o chaveiro do sistema, o que a regra de segurança do repositório não permite nem testar. O dono decidiu em 2026-12-05 (N436) que ele vira um passo próprio depois, com o código testado só com perfis falsos e o teste no perfil real manual, do dono.
    - Decisões [proposta] desta parte: o passar do mouse é limitado (120 ms na web, `hover_min_ms` no daemon) e um passar que chega com o anterior ainda em curso é descartado, mas a escolha nunca; o modo desliga sozinho depois de uma escolha; um elemento já indicado na mesma página não entra duas vezes; a miniatura do cartão é um glifo estilizado e não um recorte da página; `per_domain` guarda o domínio só na sessão; o cartão não recolhe (o layout store não existe no teste do navegador).
    - Testes [V: escritos; tsc, eslint e prettier nos arquivos tocados passam; `docs/reference/api-routes.json` regerado; os testes rodam na CI leve]: `screen.test.ts` e `screen.e2e.test.ts` (escolha sem clique, vazamento de senha, `indicate_off`, `unsupported`, `no_page`, limites, `checkedElement`), `approval.test.ts` e `handlers.test.ts` (fila de permissão: concedida, negada, `per_domain`, `always`, expirada, cancelada, pergunta compartilhada, `permission` sem fila, `auto`), `settings.test.ts`, `service.test.ts` (`askBrowser`), `browser-screen-events.test.ts`, `browser-events.test.ts`, `browser-socket.test.ts`, `fake-browser-session.test.ts`, `inspect.test.ts` do adaptador (formato da resposta, prazo, rejeição tardia), `model.test.ts` e `browser.test.tsx` da web.
    - Não feito ou não testado [N]: a resolução do elemento num Chromium de verdade (o teste de `session.test.ts` roda só onde há Chromium, `HAS_CHROMIUM`, e foi escrito sem rodar aqui); uma página hostil que sobrescreve `elementFromPoint` no mundo principal; a fidelidade visual do realce e do cartão ao mockup (a tela segue em `SCREENS` da fidelidade, sem comparação nova); a fila de permissão de ponta a ponta com um Produtor real respondendo; o `profile: import`.
- **P17:**
  - A extensão MV3: pareamento por WebSocket, com o código mostrado também na TUI, controle pela `chrome.debugger`, grupo de abas por cenário (`browser.tabs: group | any`), o botão de parar e o espelho da aba no painel.
  - O modo indicar também no Opera, pela extensão.
  - O `browser.fallback: wait` passa a esperar a extensão de verdade.
  - O teste automático roda no Chromium da CI, com a extensão carregada.
  - O Opera real fica no roteiro do dono.

### P18 e P19. Remoto e autodescoberta

- **P18:**
  - `api.remote: vpn` com TLS de certificado próprio e impressão digital fixada no client (`DaemonDirectory.fingerprint`).
  - `api.remote: proxy` (N396), atrás de um proxy reverso, com as mesmas regras de autenticação; e `api.vpn_interface`.
  - `ot pair` com código de 6 dígitos e tokens por aparelho, revogáveis (N398). O QR e a tela Aparelhos no celular ficam na Fase 14.
  - A aba Daemons na web: a lista, o pareamento e a troca de daemon.
  - Segue a N168.
  - **Feito no P18a** (2026-12-02, branch `fase12/p18a-remoto`; o daemon, o client e a CLI; a aba Daemons na web fica para o P18b):
    - `api.remote: vpn`: o daemon também escuta, só com TLS, no endereço da interface (`api.vpn_interface`, `auto` por padrão; `api.vpn.port`, `api.vpn.hosts`). O certificado é autoassinado (ECDSA P-256, DER montado à mão), fica no diretório de dados (chave a 0600) e só é refeito se vencer ou estiver danificado. A impressão digital SHA-256 sai em `ot api fingerprint` e em `ot pair`. O loopback continua em http, sem TLS [V: código e testes escritos; tsc, eslint e prettier passam; os testes rodam na CI leve].
    - `api.remote: proxy` (N396): o daemon fica no loopback e `api.proxy.public_url` diz o endereço público. A requisição vem do proxy quando traz um cabeçalho `X-Forwarded-*`, `Forwarded` ou `X-Real-IP`, ou o Host público. [proposta] O Host tem de ser o público (`X-Forwarded-Host`, uma só vez; senão o `Host`) e `api.proxy.forwarded_proto: require` (padrão) exige `X-Forwarded-Proto: https`; o `X-Forwarded-For` não é confiado. Limite: um proxy que reescreve o `Host` e não manda nenhum `X-Forwarded-*` parece local [S: a arquitetura não diz nada sobre isso].
    - Client: `pinnedFetch(fingerprint)` em `packages/client/src/node/`, passado ao `ApiClient` pela opção `fetch` que já existia (o `client.ts` não mudou). O `DaemonDirectory` usa o pino de `DaemonEntry.fingerprint` por `fetchFor`. [proposta] Só a impressão digital vale (sem cadeia, datas nem nome) e um endereço `http` é recusado. O pino não cobre o `wss` do chat.
    - `ot pair` (N398): código de 6 dígitos, uso único, vida `api.pair.ttl` (2m), `api.pair.max_attempts` (5) e `api.pair.max_devices` (16), comparação em tempo constante. A troca (`POST /v1/pair/redeem`, sem token: o código é a credencial) dá o token do aparelho, guardado só como SHA-256 em `api-devices.json` (0600). `ot pair list` e `ot pair revoke <id>`, e as rotas `/v1/pair/codes`, `/v1/devices` e `/v1/devices/:id` (o `docs/reference/api-routes.json` foi refeito). O código e o token não vão a log nem a evento.
    - Eventos: `api.remote.started`, `api.remote.degraded`, `api.tls.generated`, `api.pair.issued`, `api.pair.completed`, `api.pair.rejected` (limitado pela janela de `api.rejection_events.every`) e `api.device.revoked`; as recusas do guard usam `api.client_rejected` (motivos `token`, `host`, `origin` e `transport`). Sem interface, porta ocupada ou falha no certificado, o daemon cai para o loopback e diz por quê.
    - Aceito pelo dono em 2026-12-02 (N411), como estava proposto: o token do dono é recusado nos canais remotos (`api.remote_owner_token: refuse`, padrão; `accept` libera); o token de aparelho só vale nos canais remotos e fica fora das rotas do dono (pareamento, aparelhos, `rotateApiToken` e as da web); um `api.vpn_interface: auto` ambíguo (duas VPNs) não adivinha: degrada com `no_interface`; porta fixa 7443 por padrão; validade do certificado 3650d; um atacante que chega ao endereço pode queimar um código aberto (5 erros); girar o token do dono não revoga os aparelhos; um aparelho ainda alcança `/metrics` e `/v1/schedules/fire`; o cookie da web e os arquivos estáticos ficam desligados nos canais remotos; um arquivo de aparelhos inválido vira lista vazia (ninguém entra por ele).
    - Não testado [N]: VPN real (Tailscale ou WireGuard), proxy real, e Windows e macOS (o TLS e as permissões 0600 só rodam no Linux da CI leve).
  - **Feito no P18b** (2026-12-04, branch `fase12/p18b-aba-daemons`; a aba Daemons na web, nos modos `sample` e `api`):
    - Aba `daemons` (`packages/web/src/panes/daemons/`), registrada antes de `shortcuts`, como no menu do mockup ("Sistema"). O modo `sample` repete a tela do mockup (três daemons que conectam, desconectam e pareiam depois de conferir a impressão digital; o código `482 913` com o tempo; três aparelhos) e `daemons` saiu de `PENDING_SCREENS` para `SCREENS` em `fidelity.config.ts`, para entrar na comparação visual [V: código escrito; build, `pnpm deps`, eslint e prettier passam; a comparação visual e os testes rodam na CI].
    - Modo `api`: a lista dos aparelhos (`GET /v1/devices`, com "último acesso" em palavras), a revogação com confirmação na própria linha (`DELETE /v1/devices/:id`), o código de 6 dígitos (`POST /v1/pair/codes`) com a contagem regressiva, o endereço e a impressão digital (em pares com dois pontos, como no mockup) abaixo dele. A lista relê em `api.pair.completed` e `api.device.revoked`.
    - O código fica só na memória da página: não vai a `localStorage`, ao layout, a log nem a evento. Ele sai da tela quando expira ou quando chega um `api.pair.completed` depois dele (e a página diz qual dos dois). A linha do daemon na barra lateral abre a aba.
    - Sem backend novo: o `api.remote` vem de `GET /v1/config`; um `not_found` do código vira "o acesso remoto não está em execução"; `api.remote: off` desliga o botão; o último `api.remote.degraded` do fluxo vira um aviso com o motivo.
    - [proposta] Sem **troca de daemon no navegador**: a sessão da web é um cookie da origem do próprio daemon, o daemon recusa outra origem e os canais remotos não servem a página (N411), então trocar exigiria o token do outro daemon dentro do navegador. A aba mostra só o daemon que serve a página. A lista dos outros vem da descoberta (P19) e a troca fica com os clientes que guardam token (TUI e `ot`). No modo `sample` os botões do mockup (conectar, desconectar, parear) ficam, mas só mexem na tela de exemplo.
    - [proposta] A impressão digital do daemon só aparece depois de gerar um código: nenhuma rota a devolve fora dessa resposta, e o P18b não cria rota nova. Antes disso a tabela diz "gere um código para ver". No modo `proxy` ela diz que o certificado é o do proxy.
    - [proposta] A contagem regressiva usa o relógio do navegador, iniciado quando a resposta chegou, porque o daemon manda a duração (`expiresInMs`) e não uma data.
    - Não testado [N]: nenhum daemon real (só o daemon falso dos testes), nenhum navegador real nem a comparação visual com o mockup fora da CI; a atualização da lista quando outro aparelho pareia só foi vista pelo evento falso.
- **P19:**
  - `GET /v1/discovery` e o adaptador da LocalAPI do Tailscale, com o resultado do P6.
  - Por padrão mostra só os daemons do mesmo usuário (`whois`, `discovery.owner: same_user`), com `discovery.tags` e `discovery.interval`.
  - Os eventos `discovery.*`.
  - O teste usa dois daemons e uma LocalAPI falsa, sem rede externa.
  - **Feito no P19** (2026-12-04, branch `fase12/p19-descoberta-tailnet`; o daemon, o protocolo, o `ot discover` e a aba Daemons na web):
    - Adaptador da LocalAPI (`packages/daemon/src/discovery/localapi.ts`): HTTP sobre um socket Unix com `node:http` (`socketPath`), `Host: local-tailscaled.sock` e sem `Origin`, o que a LocalAPI exige. Lê `GET /localapi/v0/status` e, só quando falta o usuário de um par, `GET /localapi/v0/whois?addr=ip:porta`. `Peer` é um mapa e pode vir nulo ou ausente; um nó sem etiqueta não tem `Tags`; o `whois` de um endereço fora da tailnet dá 404 com corpo que não é JSON, e vira "sem resposta". Corpo limitado a 8 MiB. O `LoginName` é lido pelo esquema e jogado fora: só o `UserID` numérico fica, e nenhum log nem evento o leva [V: código e testes escritos; tsc, eslint e prettier passam; os testes rodam na CI leve].
    - "Mesmo usuário" é o `UserID` do par igual ao do `Self` no próprio `status`, sem `whois`; o `whois` só entra de reserva quando o `status` não traz o usuário. O socket por sistema fica na chave `discovery.socket`: Linux `/var/run/tailscale/tailscaled.sock` [V: medido no P6, em 2026-12-01], macOS `/var/run/tailscaled.socket` [S: o código do Tailscale, lido em 2026-12-01 no P6; o app da loja não foi testado] e Windows um pipe nomeado [S: o mesmo código; não testado].
    - Como achar o daemon (a pergunta que a arquitetura deixa ao P19): cada nó candidato é sondado em `<ip da tailnet>:<porta>` por HTTPS (`GET /v1/discovery/beacon`). A resposta é `{daemonId, version, fingerprint}`, e a sonda **compara a impressão digital do corpo com a do certificado que o handshake TLS apresentou**: se divergem, o nó é recusado (`discovery.rejected`, `fingerprint_mismatch`). Nada que o nó diz sobre si vale sem essa conferência, e a impressão digital mostrada é a que a sonda viu no TLS, a mesma que o pareamento vai fixar.
    - Rotas: `GET /v1/discovery` (a lista; com o token do dono, só dele: um aparelho pareado recebe 403) e `GET /v1/discovery/beacon` (a sonda; sem token, só no canal da VPN, e só quando o `discovery.beacon` deixa). O beacon não revela nada além do id, da versão e da impressão digital, que o TLS já mostra a quem conecta. O catálogo `docs/reference/api-routes.json` foi refeito.
    - Chaves novas (todas com `discovery.mode: off` como padrão, que é [proposta]): `discovery.mode` (`off`, `tailnet`), `discovery.owner` (`same_user` padrão, `any`), `discovery.tags` (lista de `tag:nome`, vazia), `discovery.interval` (`60s`, mínimo `5s`), `discovery.socket` (`auto` ou um caminho), `discovery.port` (`auto` ou 1 a 65535), `discovery.beacon` (`auto`, `on`, `off`), `discovery.timeout` (`3s`) e `discovery.concurrency` (8, de 1 a 64). Só são lidas na partida do daemon.
    - Eventos (cada situação que só iria ao log também gera um evento): `discovery.found` (id, nome do nó, endereço, porta, versão e a base do filtro), `discovery.lost` (`offline`, `removed`, `unreachable` ou `unavailable`), `discovery.rejected` (`fingerprint_mismatch` ou `bad_beacon`, uma vez por nó e motivo até haver uma resposta boa), `discovery.unavailable` (uma vez por episódio, com o motivo `no_socket`, `refused`, `timeout`, `bad_response` ou `not_running`) e `discovery.available` (a LocalAPI voltou, com o número de nós). Nenhum leva usuário, `LoginName` nem token.
    - Mostra: `ot discover` (uma linha por daemon, com a impressão digital em pares com dois pontos, ou o motivo de estar desligada ou indisponível) e, na aba Daemons da web (modo `api`), um cartão "Daemons achados na tailnet" que relê em qualquer `discovery.*`, mais um aviso quando está indisponível. O modo `sample` não mudou.
    - Testes: o adaptador contra uma LocalAPI falsa num socket Unix temporário (que imita o 404 sem JSON do `whois` e recusa `Host` e `Origin` errados); o serviço com um `LocalApiReader` e uma sonda falsos; e o ponta a ponta com dois daemons de verdade (dois `RemoteRig` na VPN de loopback), a LocalAPI falsa e a sonda real por TLS. Nenhum Tailscale real, nenhuma rede externa.
    - [proposta] 1. Padrão `discovery.mode: off` (a arquitetura marca o padrão como proposta). 2. A sonda é uma segunda rota, `GET /v1/discovery/beacon`, em vez de a própria `GET /v1/discovery` sem token: a arquitetura chama a segunda de "a sonda", mas a lista com o token do dono e uma sonda sem token têm donos e respostas diferentes. 3. `discovery.beacon: auto` (padrão) só responde quando o `discovery.mode` é `tailnet`; `on` responde sempre (um daemon que quer ser achado sem procurar) e `off` nunca. 4. A impressão digital vem do handshake, e o corpo só a confirma. 5. A porta é `discovery.port`, senão a `api.vpn.port` numérica, senão 7443; o endereço é o primeiro da tailnet do nó (IPv4 antes de IPv6). 6. `discovery.tags` não vazia escolhe os nós com alguma dessas etiquetas, sem olhar o dono (base `tag`); vazia, vale o `discovery.owner`: `same_user` pega só nós sem etiqueta do mesmo usuário, `any` pega todo nó online. 7. Um par sem `UserID` no `status` é perguntado ao `whois` (`ip:1`); se falhar, fica de fora. 8. `discovery.interval` mínimo de 5s, e `timeout`, `concurrency` e `socket` viram chaves. 9. Os cinco eventos acima, e a lista some quando a LocalAPI fica indisponível (`discovery.lost` com `unavailable`), em vez de ficar velha. 10. As chaves só valem na partida; mudar exige reiniciar o daemon. 11. A lista é rota só do dono (`OWNER_ONLY_ROUTES`). 12. `ot discover` como comando sem ação, e o cartão da web só mostra (parear pelo achado fica para a TUI e o `ot`, como no P18b). 13. A arquitetura cita um `daemon.notice` com o `kind` `discovery_unavailable`; usei o evento próprio `discovery.unavailable`, que o `daemon.notice` não precisa repetir.
    - Fora do P19 [proposta]: pareamento a partir do achado (um passo "parear este daemon" na TUI e no `ot`) e a lista na `DaemonDirectory` do client.
    - Não testado [N]: Tailscale real (o caminho do socket no macOS, o named pipe do Windows, um nó com etiqueta, um par online de verdade, um nó compartilhado de outro usuário e o `whois` verdadeiro); o daemon inteiro de `daemon.ts` com a descoberta ligada (o ponta a ponta usa o `RemoteRig`, que sobe o `ApiServer` com o canal remoto, e liga o serviço e as rotas reais por fora); a aba da web contra um daemon real.

### P20. A peça no `WorkflowRuntime` (N338)

Registra a ponte `PlayStageHost` no `compose.ts` com o host real. A `play` passa a rodar no motor genérico e a migrar de verdade entre versões; os testes do `PlayRunner` continuam valendo até a troca.

**Feito no P20** (2026-12-01):
- **O que mudou [V: `tsc -b`, eslint e prettier nos arquivos tocados; o vitest não rodou aqui, só a CI leve].**
  - **A chave `workflows.play.engine`** [proposta: nome e modos]: `play_runner` (padrão, o comportamento de antes) ou `workflow_runtime`. Fica em `daemon/src/config.ts` e `daemon/src/workflows/config.ts`.
  - **O host real** (`workflows/steps/play/conductor.ts`) é registrado no `compose.ts`: com `workflow_runtime`, `createPlayStepRunners(conductorHost)` entra nos executores do motor. O `PlayStageHost.runStage` ganhou `scenarioId`, `node`, `ordinal` e `resumed`.
  - **O evento `workflow.play.conductor_lost`** (`not_started`, `diverged` ou `failed`) no protocolo, além da linha no log, para cada aviso ou desvio do condutor.
  - **`PlayRunner.onCreated`:** o `daemon.ts` entrega cada peça nova ao `PlayConductors`, que só age com `workflow_runtime`.
- **Como funciona [proposta]:** o `PlayRunner` continua o único que escreve a peça real e roda os efeitos. Com `workflow_runtime`, cada peça nova ganha um **condutor**: uma corrida do motor genérico do workflow `play-conductor` (a `play` ativa com o `id` trocado), de id `conductor-<playId>`. Cada passo do condutor espera a peça real sair do estado do nó e responde com a saída tipada que as arestas leem (`outputOfTransition`, derivada do `play.transitioned`). O motor escolhe o próximo nó pelas arestas da definição, e o host confere, no nó seguinte, que a peça real foi para o mesmo lugar; se não foi, o condutor para com `workflow.play.conductor_lost` (`diverged`) e a peça não é tocada. Uma peça cancelada cancela o condutor.
- **A migração entre versões é de verdade [V na CI leve: `conductor-migration.test.ts`; a confirmar na CI]:** a `onActivated` da biblioteca, ao ativar uma versão da `play`, também chama o `runtime.onActivated('play-conductor', versão)`, e o `source.resolve` do `compose.ts` traduz o `play-conductor` para a `play` da biblioteca. Com `running_on_change: migrate_at_safe_point` o condutor passa de 2.0.0 para 2.1.0 (fixture) entre dois nós e segue na versão nova. Migra o **condutor**, não a máquina real.
- **Testes:** unitários em `conductor.test.ts` (a tabela de saídas, o host com o `PlayRunner` real, o gestor), `config.test.ts`, `runner.test.ts` (`onCreated`) e nos testes do protocolo; a migração em `conductor-migration.test.ts` (`composeWorkflows`, `PlayRunner` e `installBuiltinPlay` reais); o e2e com o `fake-agent` em `orchestration/play-conductor-e2e.test.ts` (aprovada, volta por `execution_failure` e o padrão sem condutor). Os testes do `PlayRunner` não mudaram. O e2e anda o relógio congelado 1 ms a cada 20 ms reais, só para o condutor ler o log.
- **Limites da primeira versão [proposta]:**
  - a peça real **não** roda no motor: a máquina de `pipeline/` ainda decide cada transição, e a decisão de trocar isso é do dono;
  - uma transição que fica no mesmo estado (`from === to`) não é visita de nó, então um limite de aresta em laço (`script_validations`) conta menos visitas que o contador real;
  - os limites das arestas são os da definição, não os `limits` da configuração da peça; uma peça com outros limites pode divergir ao chegar neles (por exemplo, o desfecho `exhausted`, que vai a AWAITING_PRODUCER por um caminho que o condutor mapeia pela saída mais próxima);
  - a mudança de `workflows.play.engine` vale no próximo início do daemon (os executores se registram na montagem); a quente, o motor recusa a corrida e sai o `not_started`; peças criadas antes da troca não têm condutor;
  - depois de um reinício o host lê o log desde o começo para refazer as transições (o log não tem índice por peça);
  - as linhas `play-conductor` aparecem como corridas abertas nas listagens do cenário.
- **Não testado [N]:** o vitest e o e2e só rodam na CI; a peça de verdade com agentes reais não foi usada (só o `fake-agent`).

### P21. Aceite da fase

- **Automático:** o Playwright de ponta a ponta com o daemon real em processo e o `fake-agent`, cobrindo cada item do critério de aceite que não exige o Opera real nem login. Inclui a fidelidade de todas as telas.
- **Roteiro manual mínimo (dono):** a extensão no Opera real com uma página logada dele e o olhar visual final. O roteiro diz o que o automático já cobriu.
- A tabela critério × teste × run, como a da 10b.
- Uma revisão de segurança da API remota (N396): autenticação, TLS, tokens por aparelho e o que fica exposto em cada modo (`vpn` e `proxy`), com o resultado ao dono.

### P22a. Fidelidade da TUI ao mockup (N402)

**Arquivos:** `packages/tui/fidelity/` (a comparação), `vitest.tui-fidelity.config.ts`, `packages/tui/tsconfig.fidelity.json`, o script `test:tui-fidelity`, o job `tui-fidelity` do `ci.yml` e as correções em `packages/tui/src/layout/`. Fora do passo: `tui.html` e `tui-render.cjs` (P22b), `packages/tui/src/files/`, `open-file.ts` e `layout/use-shown-files.ts`.

**O que faz:**
- Desenha as quatro telas do `tui.html` (`main`, `traj`, `config` e `focus`) na TUI, com `ink-testing-library` em 140x42, o tema `otheater`, a densidade `comfortable` (as margens do mockup), truecolor, e os dados do mockup num daemon falso.
- Lê o `tui.html` em uma grade de células (caractere, cor, fundo e negrito, pelas classes CSS) e o quadro ANSI da TUI na mesma grade, e compara célula a célula.
- Seis métricas por tela: **estrutura** (as bordas dos quadros e as réguas de lado a lado; a alça `┃` conta como borda, `─` e `━` como régua, e um título pode ocupar a linha de cima ou de baixo), **paleta** (visual da TUI que nenhuma célula do mockup tem), **fundo**, **cor** e **peso** (mesmo caractere, mesma cor e mesmo negrito) e **texto** (informativa, com um piso). As cinco primeiras são julgadas por `tui.fidelity.threshold`; o texto, por `tui.fidelity.textMinimum`.
- Grava em `packages/tui/fidelity/out/` o `report.md`, o `report.json` e um `<tela>.diff.txt` legível (as linhas com diferença, com uma marca `^` por coluna, e as diferenças de cor, fundo e peso por classe, com a primeira posição). Na CI o conteúdo sobe como artefato `tui-fidelity`, passando ou não.
- O job `tui-fidelity` roda só no Linux e só quando `packages/tui/`, `packages/client/`, o `tui.html`, o `vitest.tui-fidelity.config.ts` ou os `locales/*/tui.json` mudam (saída `tui_fidelity` do job `changes`), e também no `workflow_dispatch`. Não toca nos outros jobs. As variáveis do repositório `OT_TUI_FIDELITY_MODE` (`fail`, `report`, `off`) e `OT_TUI_FIDELITY_THRESHOLD` ajustam o job.
- Fica fora do `pnpm test`: `pnpm test:tui-fidelity` roda a comparação (cerca de 2 s) e `OT_TUI_FIDELITY_MODE=report` só gera o relatório.

**Feito no P22a** (branch `fase12/p22a-fidelidade-tui`; [V] verificado localmente, [S] fonte secundária, [N] não confirmado):
- [V] Medição antes e depois das correções, por tela (estrutura, paleta, fundo, cor e peso, em % das células; texto igual, em %). O "antes" é a main com a mesma régua:

| Tela | Estrutura | Paleta | Fundo | Cor | Peso | Texto igual |
|---|---|---|---|---|---|---|
| `main` | 4,60 → 0 | 3,05 → 0,17 | 17,39 → 2,17 | 23,11 → 1,28 | 2,06 → 0,51 | 55,90 → 57,09 |
| `traj` | 0 → 0 | 1,16 → 0,29 | 25,36 → 25,36 | 18,31 → 0,58 | 0,29 → 0,29 | 64,44 → 64,44 |
| `config` | 4,60 → 0 | 3,74 → 0,21 | 46,62 → 36,09 | 19,68 → 0,81 | 2,19 → 0,54 | 59,35 → 60,54 |
| `focus` | 0 → 0 | 1,24 → 0,31 | 2,08 → 2,08 | 41,09 → 0,76 | 0,45 → 0,45 | 76,50 → 76,50 |

- [V] O que foi corrigido na TUI, sem mudar comportamento nem teclas: as bordas e as réguas passam para a cor de borda do tema; o sublinhado da aba ativa tem a cor da aba; o texto à direita da barra de abas (`+` e `⟩` em destaque, o resto em dica); o título do quadro com a chave `« key` em chip e o rodapé do quadro com rótulo; a alça `┃` do quadro na cor de destaque (a do mockup); o segmento de decisões do cabeçalho em amarelo e negrito; os cabeçalhos de seção da lateral, o cenário selecionado realçado como no mockup e o marcador de ocioso em cor apagada.
- [V] Uma linha nova na lateral: **Plugins** (`◫ Plugins` com a tecla), ao lado de Configurações, como no mockup. Abre a aba Plugins pela ação que já existia (`tabs.open.plugins`); a chave de tradução `layout.sidebar.plugins` entra em `en` e `pt-BR`. É a única mudança visível além de cor e alinhamento.
- [V] Depois das correções, a estrutura é 0 nas quatro telas, a paleta fica abaixo de 0,35%, e cor e peso abaixo de 1,3% e 0,6%. O fundo de `main` (2,17%) e de `focus` (2,08%) vem do rótulo da aba (o mockup corta o rótulo com `…`, a TUI não) e do realce da linha do cenário.
- [V] O limite funciona: com `OT_TUI_FIDELITY_THRESHOLD=0.001` o teste reprova; com `OT_TUI_FIDELITY_MODE=off` não faz nada.
- [N] A suíte de testes existente não rodou nesta máquina (ordem do dono: agentes de código não rodam vitest). Isso inclui os testes de mouse e da lateral que podem procurar a linha de Configurações, e o `theme.screens.test.tsx`. O resultado vale o da CI.
- [N] As cores num terminal de verdade (Alacritty, o terminal do Claude desktop) e os cortes em larguras reais não foram olhados: a comparação mede o quadro ANSI em truecolor, não a tela de um terminal.

**O que não foi corrigido, por precisar de decisão do dono [proposta]** (a lista inteira está em `out/<tela>.diff.txt`):
- **Rótulos de teclas** (N35): `Alt+S` e `Ctrl+Shift+←/→` na TUI, `^B` e `^←/^→` no mockup. O dono decidiu em 2026-12-01 que a TUI segue o mockup (N408) e, na N409, que o preset padrão é `classic` com rótulos `caret`; o P22e fez a troca, e dentro da caixa de texto `Ctrl+B` e `Ctrl+←/→` continuam editando o texto (N35).
- **Rótulo das abas**: o mockup corta com `…` para caber (`Visão … ✕`), a TUI mostra o rótulo inteiro e rola a barra (a aba `Configurações` empurra a `Visão geral` para fora). Cortar o rótulo é mudança de comportamento.
- **Conteúdo das abas**: a aba Trajetórias do mockup é uma lista de tentativas com a selecionada realçada e o detalhe ao lado, e a de Configurações tem a sub-aba `Papéis` realçada; a TUI mostra a trajetória de uma peça e outra organização. Isso responde por quase todo o fundo de `traj` e `config`, e por isso o `tui.fidelity.baselines` guarda os limites `0,26` e `0,37` (medido 25,36% e 36,09%, margem de meio ponto) em vez de afrouxar o `threshold` geral. Cada entrada sai quando a causa for resolvida.
- **Chat**: o histórico, o cartão de decisão e o título (`Peça #14 · Login OAuth ...`) do mockup dependem de dados que o daemon falso não tem, e o título do chat na TUI é o nome do cenário.
- **Cabeçalho**: o ponto de "ao vivo" é verde na TUI e branco no mockup; o texto da jogada e a chave `F1` diferem.
- **Seções da lateral e do painel**: `ASSINATURAS` e `TERMINADAS` ordenadas de outro jeito, `Eventos` e `Cota` com outro conteúdo, o `+` no cabeçalho de `ASSINATURAS`, e a alça de redimensionar a lateral (N277), que o mockup só mostra na borda do chat.
- O `threshold` padrão `0,03` e o `textMinimum` `0,5` são **[proposta]**: vêm do pior valor medido depois das correções (2,17% de fundo e 57% de texto igual), não de um alvo.

**Roteiro manual do dono (só o que o automático não cobre):**
1. As cores do tema `otheater` num terminal de verdade, em Alacritty e no terminal do Claude desktop (os fundos `#232a44` e `#2b3140`, e se o azul do cabeçalho se distingue).
2. Os cortes e as quebras em larguras reais (por exemplo 100, 120 e 160 colunas), que a comparação só faz em 140x42.
3. As diferenças de conteúdo da lista acima: qual lado vale (mockup ou TUI).

O automático já cobriu: a estrutura dos quadros, a paleta, o fundo, a cor e o peso nas quatro telas em 140x42, e a falha do job quando um limite é passado.

### P22b. Telas novas da Fase 12 no `tui.html`

**Arquivos:** `docs/framework-ideas/mockup/tui.html` e `tui-render.cjs` (nenhum arquivo do P22a).

**O que faz:** desenha no `tui.html` as telas novas da Fase 12 que a TUI vai ter, com a revisão do dono antes de qualquer código na TUI. Só quando ele aprovar, cada tela ganha uma fixture em `packages/tui/fidelity/fixtures.ts` e passa a ser comparada.
- As variantes dos padrões das TUIs de referência (N403, seção AI Agents do awesome-tuis, indicada pelo dono em 2026-12-01), como **[proposta]**: layout (três colunas com abas Terminal, Mudanças e Arquivos; paleta com seções e rodapé sensível ao contexto; borda do foco e tema ao vivo), estado (símbolos com duração e contador, fila de atenção, Atores do turno e direcionar), permissão e diff (cartão com diff e uma vez, sessão ou negar; diff recolhível no chat; unificado e lado a lado) e cotas (linha do compositor, tabela de contas com % e reset por janela, previsão e explicação da rota). Só ideias de interface: crush (FSL), SpurCode (GPL) e Toad (AGPL) não têm código nem texto reaproveitados.
- A janela "Sobre" com ASCII art (N404): a cortina de palco com o letreiro OTHEATER em meios-blocos e gradiente (escolha do dono em 2026-12-01, no lugar da primeira arte em ASCII), a versão compacta para terminal estreito, e o conteúdo (versão, build, daemon, licença, créditos e links), aberta pela paleta Ctrl+P, por um link no rodapé da Ajuda e por um splash na partida (`ui.about.splash`, `ui.about.art` e `ui.about.color`). A implementação na TUI vem depois da revisão do dono; o P22b não mexe no `overlays.tsx`.
- As quatro telas atuais continuam a referência do job `tui-fidelity` até o dono aprovar as variantes.

### P22c, P22d e P22e. As telas do P22b na TUI

O dono mandou levar à TUI, em 2026-12-01, a janela "Sobre", o splash, as variantes N403 e os rótulos de teclas do mockup ("Todas acima"). Os três passos partem da main e mexem em arquivos próprios, salvo ganchos mínimos em `shell.tsx`.

- **P22c** (`packages/tui/src/about/`): a janela "Sobre" com a arte larga (80x12) e a compacta (56x8), o splash de tela inteira e as chaves `ui.about.*`. Fica para depois: o aviso de valor inválido vira evento quando a TUI tiver canal de evento [N]; o commit e o build do bundle aparecem como "—" [N].
- **P22d** (`packages/tui/src/variants/`): as três colunas, o bloco Atores do turno, a coluna de contexto (fila de atenção ou mudanças), a tabela de cotas na aba Uso e as chaves `ui.tuiLayout.*`. O cartão de permissão e o diff dobrável estão prontos como modelos e esperam o evento de permissão do P15. As abas Terminal, Mudanças e Arquivos e as teclas `^O`, `x`, `a/A/r` e `v` dependem do registro de teclas do P22e.
- **P22e**: a paleta com seções e rodapé que muda com o contexto, o tema ao vivo com a borda do painel em foco, e os rótulos de teclas da N35.

### P23b. O atualizador pede o UAC quando a instalação é para todos (N413)

Uma instalação para todos os usuários fica em `Program Files`, que o usuário comum não escreve; o daemon não troca o `ot.exe` ali. Neste caso a atualização roda o `setup.exe` novo com elevação. A instalação "só para mim" segue como antes, sem UAC.

**Feito no P23b** (2026-12-04, branch `fase12/p23b-uac-atualizador`):
- **O que mudou [V: `tsc -b`, `pnpm deps`, eslint e prettier nos arquivos tocados; o vitest não rodou aqui, só a CI leve].**
  - **O escopo da instalação** (`updates/setup/scope.ts`): `reg.exe query` em `HKLM\Software\OTheater` e depois em `HKCU\...` lê `InstallScope` e `InstallDir`, que o setup do P23 grava. [proposta] O escopo só vale quando o `InstallDir` é a pasta do `ot.exe` em execução; uma cópia solta (portátil, checkout) não é a instalação da chave e continua trocando o próprio executável. Fora do Windows, sem chave ou com `reg.exe` falhando, não há rota (o caminho antigo).
  - **O download** do manifesto passa a pegar o ativo `setup` da plataforma (`UpdateChecker.assetKind`, `assetFor(..., kind)`); o `exe` continua o padrão.
  - **A rota do setup** no `ApplyCoordinator` (`apply/coordinator.ts`): confere de novo o `setup.exe` guardado, faz o backup, grava o evento `service.elevation_requested` (método `uac`, finalidade nova `update_setup`) e chama um **lançador injetável** (`updates/setup/launcher.ts`). O lançador real roda um `powershell.exe` desligado do daemon; o dos testes é falso e grava o resultado como o script faria.
  - **Os dois scripts** (`updates/setup/script.ts`): o externo roda como o usuário, pede o UAC (`Start-Process -Verb RunAs`) e grava `updates/setup/result.json` (`elevated`, `exited`, `denied` pelo erro 1223, `request_failed`). O interno roda como administrador: copia o setup para uma pasta só de administradores e do sistema (`icacls`), **confere o SHA-256 da cópia** contra o manifesto assinado e roda a cópia. Isso fecha a janela entre a conferência e a execução numa pasta que o usuário escreve.
  - **O resultado vai por arquivo**, porque o setup para o daemon (`PrepareToInstall`) e não o reinicia. O daemon vivo lê o arquivo enquanto espera; o daemon novo o lê ao iniciar e diz como acabou (`applied` ou `failed`) uma vez só (`reported`).
  - **Recusa e falha geram aviso e evento.** UAC recusado: `service.elevation_failed` (`reason: denied`), `daemon.update` `failed` com a razão nova `elevation_denied` e o aviso `update_failed`. Falha ao pedir (sem `powershell.exe`, sem área de trabalho, UAC sem resposta no prazo): `service.elevation_failed` (`no_helper` ou `failed`) e `elevation_failed`. Setup com erro ou cópia que não confere (código 1240): `setup_failed`. Códigos 24 a 26 do setup (o serviço de boot não ficou inteiro) contam como aplicada, com o aviso `update_setup_warning`.
  - **Chaves novas** [proposta: nomes e modos]: `updates.elevation` (`prompt`, padrão; `auto`; `never`) e `updates.elevation_timeout` (`2m`, de `10s` a `30m`). Os tipos novos do protocolo: razões `elevation_denied`, `elevation_failed` e `setup_failed`; avisos `update_needs_elevation` e `update_setup_warning`.
- **Como funciona [proposta].**
  - `prompt`: o daemon baixa e confere, avisa uma vez por versão (`update_needs_elevation`) e só pede o UAC quando o Produtor manda aplicar. `auto` segue o `apply_when`, como numa instalação sem UAC. `never` só avisa e recusa `POST /v1/updates/apply`.
  - O UAC sem resposta em `updates.elevation_timeout` é abandonado: o daemon cria o marcador `abandoned`, que o script interno confere antes de rodar o setup, e mata o script externo. Depois de aceito o UAC, `updates.health_timeout` limita o tempo do setup.
  - Recusa ou falha **bloqueiam** nova tentativa automática da mesma versão (o arquivo de resultado fica); um pedido manual do Produtor apaga os arquivos e tenta de novo.
  - Os argumentos do setup: `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /ALLUSERS /DIR=<InstallDir> /VAULT=keep /PREFETCH_ADAPTERS=0` e o serviço conforme `service.autostart` (`/LOGON_SERVICE=1 /SERVICE_MODE=logon|boot`, ou `/LOGON_SERVICE=0` no modo `manual`). Não há `/LOG`: o setup roda como administrador e um log numa pasta do usuário poderia ser um link para um arquivo protegido.
  - Depois de um setup que acabou bem (0, ou 24 a 26), o script externo roda `ot service start` (melhor esforço). O daemon antigo não se desliga depois de um sucesso visto ao vivo, porque o setup já o parou.
- **Testes:** `coordinator-setup.test.ts` (o coordenador com lançador falso: sucesso, avisos, recusa, falha do pedido, `no_helper`, prazo, os três modos, o daemon novo ao iniciar), `setup/*.test.ts` (escopo com `reg.exe` falso, argumentos, resultado, texto dos scripts, lançador com `spawn` falso), `config.test.ts`, `update-events.test.ts` e `manifest.test.ts`. Nenhum teste pede UAC, roda setup ou PowerShell; o Windows é uma plataforma simulada.
- **Não testado [N]:** a execução real dos scripts no Windows (UAC, `icacls`, o código 1223); o limite de tamanho da linha de comando do `ShellExecute` (o teste mantém a do script interno abaixo de 2048 caracteres); se o `powershell.exe` desligado sobrevive ao fim do daemon; como o Inno Setup lê valores entre aspas em `/DIR="..."`; o reinício de quem tem o serviço em modo `manual`; um `exe` antigo da mesma versão na pasta de espera daria SHA-256 diferente.

### P23c. O serviço do Windows de verdade (SCM) com a conta do usuário (N413)

Com a instalação para todos e o serviço sem login, a tarefa de boot do P5 da Fase 10b dá lugar a um serviço do Windows de verdade, `OTheater-<usuário>`, que roda com a conta do usuário (para achar o cofre, o `HOME` e os logins oficiais dos clientes). No modo só para mim fica só a tarefa de logon, como antes.

**Feito no P23c** (2026-12-04, branch `fase12/p23c-servico-scm`):
- **O que mudou [V: `tsc -b`, eslint e prettier nos arquivos tocados; `cargo fmt --check`, `cargo clippy` e os 41 testes de `cargo test` do crate novo, em Linux, só a parte que não depende do Windows; o vitest não rodou aqui, só a CI leve].**
  - **O host em Rust** (`native/windows-service-host/`, `ot-service-host.exe`; MPL-2.0, com `Cargo.lock` e `THIRD_PARTY_NOTICES.md` próprios, como o `job-launcher`). [proposta] A ponte com o Windows é a `windows-sys` 0.61 (com a `windows-link`), que o `job-launcher` já usa, e não o crate `windows-service`: um crate a menos para conferir a licença, e as chamadas ficam à vista. Comandos: `run` (o ponto de entrada que o SCM inicia: sobe o daemon e fica de olho nele), `install`, `uninstall`, `start`, `stop`, `query` e `set-password`. A resposta dos comandos de gestão são linhas `chave=valor` na saída padrão, e os códigos de saída ficam no bloco `0x4F53_xxxx`.
  - **O stop do SCM** chama `POST /v1/daemon/stop`. O host lê o endereço em `api.json` e o token em `api-token`, na pasta de dados, logo antes do stop (o daemon os reescreve a cada início), e só envia o token a um endereço de loopback. Se o daemon não parar em `service.windows_scm_stop_timeout`, o host o encerra pelo processo e grava `stop_forced`. Se o daemon sai sozinho, o host sai com um código de falha (e a política de reinício do SCM, `on_failure` por padrão, o sobe de novo) e grava `daemon_exited`.
  - **A senha da conta fica no LSA**: é o SCM que a guarda, como segredo do LSA, ao criar o serviço com `CreateServiceW` **[S: documentação do Windows sobre as contas de serviço]**. O OTheater **nunca** a guarda nem a recebe por argumento, e ela não vai a log, evento nem aviso. O host a lê da variável de ambiente que `service.windows_scm_password_env` nomeia (`OT_SERVICE_PASSWORD`) ou a pede no próprio console, sem eco. O lado TypeScript só confere que a variável existe, nunca o valor. O direito `SeServiceLogonRight` é concedido por `LsaAddAccountRights`; se falhar, vira só um aviso (`service.scm_warning`, `what: logon_right`), e a falha de logon do Windows (erro 1069) aparece no `start`.
  - **No TypeScript** (`packages/daemon/src/service/windows-scm.ts`, `windows-service.ts`, `scm-pending.ts`): o `WindowsScmServiceManager` roda os comandos do host por uma **porta** de processos (a mesma de `schtasks`) e, para o que muda o serviço, pelo `ElevatorPort` (UAC), de modo que os testes trocam as duas por falsas. O `WindowsServiceManager` compõe a tarefa e o SCM: só um dos dois existe por vez. `kind` continua `task`, e `status.backend` (`task` ou `scm`) diz qual respondeu.
  - **`ot service set-password`** (comando novo) troca a senha que o SCM guarda, quando o usuário muda a senha do Windows. Gera `service.scm_password_changed` e o aviso `scm_password_changed`.
  - **Os eventos** são `service.scm_installed`, `scm_uninstalled`, `scm_password_changed`, `scm_fallback`, `scm_warning`, `scm_failed` e `scm_host_event`, mais a finalidade nova `service_password` em `service.elevation_requested`. **Os avisos** são `scm_password_changed`, `scm_fallback`, `scm_warning`, `scm_failed`, `scm_daemon_exited`, `scm_stop_forced`, `scm_stop_request_failed` e `scm_spawn_failed`. O `ot service` roda sem daemon e o host não tem o barramento, então os dois gravam uma linha JSON em `<dados>/service/scm-pending.jsonl`; o daemon, ao iniciar, lê o arquivo, grava um evento (e um aviso, quando a situação piorou) por linha e remove o arquivo. Linha inválida é descartada e contada num aviso só.
  - **O instalador** (`installer/inno/`): o `otheater.iss` instala o `ot-service-host.exe` ao lado do `ot.exe`, o `build.ps1` ganhou `-ServiceHost`, o `dist-setup.yml` compila o host, e a espera do `StopWait` também espera o host. Não há campo novo na tela: o `ot service install` do setup já roda com o administrador e, com a senha da conta em `OT_SERVICE_PASSWORD` no ambiente do setup silencioso, registra o serviço; sem ela, o `auto` mantém a tarefa de boot e diz isso. [proposta]
  - **A CI**: `cargo fmt`, `clippy`, `test` e `cargo check --target x86_64-pc-windows-msvc` do host, no `ci.yml` (job `linux` e job `windows-launcher`) e no `agent-ci.yml`; o `cargo fetch --locked` do crate, porque o `pnpm verify` lê os crates sem rede; e os filtros de caminho do `dist-setup.yml` e do `dist-sea.yml`. O `pnpm verify` junta as licenças do host aos avisos de terceiros do Windows.
- **Como funciona [proposta].**
  - O SCM só vale com `service.autostart: boot` e `service.windows_mode` em `auto` ou `scm`. Com `task`, ou nos modos `logon` e `manual`, fica a tarefa, e um serviço que sobrou de antes é removido (nota `scm_replaced_other`).
  - No `auto`, um SCM que não pode ser usado (sem host, sem fonte da senha, host que falhou) cai para a tarefa de boot e diz por quê: `service.scm_fallback` com `reason` `no_host`, `no_password_source` ou `host_failed`, mais o aviso `scm_fallback`. No `scm`, o erro sobe. A negação do UAC nunca é motivo de queda: sobe como erro.
  - Trocar a tarefa pelo serviço (ou o contrário) remove o outro. Reinstalar sobre um serviço existente é desinstalar e instalar, ou seja, dois pedidos de UAC.
  - Instalar, desinstalar, iniciar, parar e trocar a senha passam pelo UAC; o resultado se lê com um `query` sem elevação, porque a saída da janela elevada não volta.
  - **Chaves novas** [proposta: nomes, modos e padrões], todas em `service`: `windows_mode` (`auto`, padrão; `task`; `scm`), `windows_scm_host_path` (caminho absoluto do host, opcional; se estiver escrito, é o único lugar procurado), `windows_scm_password_env` (`OT_SERVICE_PASSWORD`), `windows_scm_start` (`delayed`, padrão; `immediate`) e `windows_scm_stop_timeout` (`30s`, de `1s` a `5m`).
- **Testes:** `windows-scm.test.ts` (um host falso com estado e o elevador falso: instalação, a senha que nunca vai nos argumentos, host ausente, troca de serviço, UAC recusado, 1069 no `start`, `set-password`; e o composto: os modos, a queda do `auto` com cada motivo, o roteamento), `scm-pending.test.ts` (pasta temporária), `commands/service.test.ts`, `config-service.test.ts`, `service-events.test.ts` e `events.test.ts` do protocolo e os de `tools/verify` e `tools/release`. No Rust, 41 testes do que não depende do SCM (argumentos, citação da linha de comando, política de reinício, texto de saída, arquivo de descoberta, a recusa fora do Windows). Nenhum teste instala serviço, roda `sc.exe` ou `schtasks`, ou mexe no LSA ou no chaveiro; o Windows é uma plataforma simulada.
- **Não testado [N]:** tudo o que é o Windows de verdade: a criação do serviço, o `LsaAddAccountRights`, o início atrasado, o erro 1069, o `stop` com o daemon vivo e o encerramento forçado; se a variável da senha chega ao `powershell` elevado por `Start-Process -Verb RunAs` (se não chegar, o host a pede no console elevado); se um usuário sem administrador pode iniciar e parar o serviço (por isso o início e o stop também pedem o UAC); a conta de domínio ou da Microsoft (o formato `.\usuario` ou `DOMINIO\usuario`); o teste do setup na CI, que continua esperando a tarefa de boot, e é o que o `auto` faz sem a senha. Sem o host instalado, `status` e `uninstall` não enxergam o serviço, e não há queda para o `sc.exe`.
- **Perguntas para o dono** (nada foi decidido aqui; vão ao `docs/13` pelo orquestrador): (1) `windows_mode: auto` como padrão ou `task`; (2) a senha só por variável de ambiente e console, ou também um campo no setup; (3) o início atrasado como padrão; (4) o `sc.exe` como alternativa quando o host faltar; (5) o host sempre no pacote do setup; (6) o limite de 30 s para o stop.

## Fora desta fase

- A sandbox do sistema operacional para os plugins e as ferramentas de rede fica numa fase própria, depois desta (N397). Até lá vale o modelo da Fase 9.
- O pareamento por QR e a tela Aparelhos no celular ficam na Fase 14 (N398).

## Dúvidas da auditoria (N395), decididas na N415

- O toque vale desde o início: alvos de 44 px e gestos básicos na web, conferidos pelo Playwright em 760 px (N415, dono, 2026-12-02).
- A fidelidade é conferida também com a interface em `en`, numa largura só (N415, dono, 2026-12-02).
- Os visualizadores de Office e de mídia ficam fora da Fase 12 (N407, dono, 2026-12-01): as licenças duplas voltam ao dono numa fase seguinte (R6).
- Os modos `per_domain` e `always` do `browser.write_approval` usam a porta assíncrona do P15 (N415, dono, 2026-12-02).

## Riscos

- **R1. A fidelidade por pixels é frágil entre sistemas e fontes** **[N]**. Mitigação: a comparação roda só no Linux, com as fontes fixadas no job, e o limite fica numa chave. Uma tela instável vai ao dono antes de o limite subir.
- **R2. O mockup estendido atrasa a onda 3** **[proposta]**. Mitigação: as ondas 1 e 2 seguem sem esperar o ok do dono, porque usam só as telas que o mockup já tem. O P9 pega a Agenda e as Ordens depois do P1.
- **R3. O `node-pty` tem build nativo** e pode falhar no Windows ou no macOS **[N]**. Mitigação: conferir no P13, com o launcher do projeto como alternativa.
- **R4. O screencast do CDP pode ser lento em telas grandes** (§5.19, [a confirmar]). Mitigação: o P16 mede; a qualidade e os quadros por segundo ficam em chaves.
- **R5. O Tailscale da máquina do dono traz dados pessoais** (nomes de nós e e-mails). Mitigação: o P6 não grava a saída no repositório, e os testes usam uma LocalAPI falsa.
- **R6. Os visualizadores do Folder Browser trazem dependências** com licença que precisa ser conferida (por exemplo, o pdf.js e os leitores de Office) **[N]**. Mitigação: o P12a confere cada uma pela política antes de copiar.
- **R7. A extensão no Opera real não pode ser testada na CI** **[S]**. Mitigação: o Chromium com a extensão carregada na CI e o Opera no roteiro do dono.
