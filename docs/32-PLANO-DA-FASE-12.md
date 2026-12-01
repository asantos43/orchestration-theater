# 32. Plano da Fase 12

Versão 1, de 2026-12-01. Este documento divide em passos a Fase 12 da [arquitetura](framework-ideas/arquitetura.md) (§10, "Fase 12 — Interface web"), com as seções 5.12 (acesso remoto e autodescoberta), 5.13 (mapa de teclas e capacidades do Claude Desktop) e 5.19 (navegador compartilhado e extensão). O formato segue o do [docs/31](31-PLANO-DA-FASE-10B.md).

A Fase 10b fechou em 2026-12-01 (#476 a #520, N382 a N384) [V: `git log`]. A Fase 12 começa depois dela (§12, item 12).

Pela autorização do dono de 2026-11-29 ("Pode seguir com as proximas fases com a dispensa de OK para merge."; N354), os PRs desta fase mesclam com a CI verde, por squash, sem o ok do dono em cada PR. O PR deste plano também. A exceção é o P1: a web só implementa um painel novo depois de o dono olhar o mockup estendido (D1).

**Regra central da fase:** a web segue **à risca** o mockup [`mockup/app.html`](framework-ideas/mockup/app.html) (ordem do dono, 2026-12-01: "Importante seguir a risca o mockup da interface").
- O mockup é a referência visual. Toda tela da web tem a sua no mockup antes de ser implementada; o que faltar entra primeiro no mockup (D1).
- A fidelidade é conferida pela máquina, não só pelo olhar: a CI compara capturas do mockup e da web com os mesmos dados e reprova o PR que passar do limite (D2).
- O CSS e os tokens do mockup viram o CSS da web. Nenhuma biblioteca traz visual próprio (D3).

## Decisões do plano (2026-12-01)

Foram tomadas pelo dono por múltipla escolha, todas iguais à recomendação. Estão registradas no [docs/13](13-DECISOES-EM-ABERTO.md) (N385 a N391) e na §12 da arquitetura (item 41).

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
| P2 | Esqueleto de `packages/web`: Vite, React DOM, o CSS do mockup e o shell (lateral, chat, abas, cartões, tema, 760 px) | 1 | P0 | P1, P4, P5, P6 | a fazer |
| P3 | Comparação de fidelidade na CI (D2): Playwright, o job `web-fidelity` e os limites em config | 1 | P2 | P4, P5, P6 | a fazer |
| P4 | O daemon serve a web e autentica com código único (D4) | 1 | P0 | P1, P2, P5, P6 | a fazer |
| P5 | A lógica pura da TUI movida para o `packages/client` | 1 | P0 | P1, P2, P4, P6 | feito (branch `fase12/p5-modelos-no-client`) |
| P6 | Medição do Tailscale (LocalAPI e `whois`), em `spikes/` | 1 | P0 | P1 a P5 | feito (branch `fase12/p6-tailscale-spike`) |
| P7 | Chat | 2 | P2, P3, P5 | P8, P9 | a fazer |
| P8 | Visão geral (pipeline, DAG, eventos, atores, cota), Trajetórias e Consumo | 2 | P2, P3, P5 | P7, P9 | a fazer |
| P9 | Lateral, Configurações, Plugins (painéis declarativos), Agenda e Ordens | 2 | P1, P2, P3, P5 | P7, P8 | a fazer |
| P10 | Mapa de teclas da web: o preset `claude`, a paleta, a ajuda e a tela de atalhos | 2 | P7 | P8, P9 | a fazer |
| P11 | Painel Mudanças (diff com comentários que viram `code_snippet`) | 3 | P1, P7 | P12a, P13, P14, P15 | a fazer |
| P12a | `packages/file-viewers` (D5) | 3 | P1 | P11, P12b, P13 a P15 | a fazer |
| P12b | Rotas dos arquivos do worktree, `app.files.edit` e a ferramenta `show_file` | 3 | P0 | P11, P12a, P13 a P15 | a fazer |
| P12c | Painel Arquivos | 3 | P12a, P12b | P13 a P15 | a fazer |
| P13 | Painel Terminal: porta `TerminalSession`, WebSocket e xterm.js | 3 | P1, P2 | P11, P12a a P12c, P14, P15 | a fazer |
| P14 | Ditado: porta `Dictation`, com medição do motor | 3 | P7 | P11 a P13, P15 | a fazer |
| P15 | Aprovação assíncrona de permissão e sandbox no `readonly` (D6) | 3 | P1, P7 | P11 a P14 | a fazer |
| P16 | Navegador na tela: screencast do CDP, controle, modo indicar, `web_element` | 4 | P1, P7 | P17 | a fazer |
| P17 | Extensão Manifest V3 (o Opera primeiro) | 4 | P16 | nada | a fazer |
| P18 | `api.remote: vpn`, TLS com impressão digital fixada, `ot pair` e tokens por aparelho | 5 | P4 | P19, P20 | a fazer |
| P19 | Autodescoberta na tailnet (`discovery.mode: tailnet`, N381) | 5 | P6, P18 | P20 | a fazer |
| P20 | A peça no `WorkflowRuntime` (N338) | 6 | P0 | as ondas 2 a 5 | a fazer |
| P21 | Aceite da fase | 6 | P1 a P20 | nada | a fazer |

**Ondas.**
- **1:** P1 a P6.
- **2:** P7 a P10.
- **3:** P11 a P15, só depois do ok do dono no P1.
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
| `web.fidelity.mode` | `fail` (reprova o PR), `report` (só o artefato), `off` | P3 | D2 (N386) com os modos [proposta] |
| `web.fidelity.threshold` | fração de pixels diferentes por captura; padrão `0.002` | P3 | [proposta] |
| `web.fidelity.widths` | `[1440, 1024, 760]` | P3 | D2 com as larguras [proposta] |
| `app.keymap.preset` | `claude` (novo), `agents`, `classic` | P10 | §5.13 (N39); o padrão da web é [proposta] |
| `app.files.edit` | `idle_only`, `always`, `off` | P12b | §10 (N376); os outros modos são [proposta] |
| `actors.show_file` | `auto`, `ask`, `off` | P12b | §10 (N376); os outros modos são [proposta] |
| `app.terminal` | `sandbox`, `host`, `off` (já existe) | P13 | §5.13 |
| `app.dictation.engine` | escolhido pela medição do P14 | P14 | §5.13 |
| `permissions.async` | `on` (pausa e pergunta), `off` (só a política síncrona de hoje) | P15 | D6 (N390) com os modos [proposta] |
| `direct.readonly_sandbox` | `sandbox`, `check_writes`, `off` | P15 | D6 com os modos [proposta] |
| `browser.screencast.quality` e `browser.screencast.max_fps` | padrão `70` e `15` | P16 | [proposta] (o desempenho é [a confirmar], §5.19) |
| `api.remote` | `off`, `vpn`, `proxy` (passa a aceitar `vpn`) | P18 | §5.12 (N168) |
| `discovery.mode` | `off`, `tailnet` | P19 | §5.12 (N381); o padrão é [proposta] na arquitetura |

## Eventos

**[proposta]**, no catálogo do protocolo:
- `web.session.opened`, `web.session.closed` e `web.session.rejected` (código vencido, já usado ou de outra origem), sem o código nem o cookie;
- `web.fidelity` não é evento: o resultado da comparação é artefato da CI;
- `terminal.session.opened`, `terminal.session.closed` e `terminal.session.denied` (o `terminal.output` já existe);
- `files.opened`, `files.saved` e `files.edit_refused` (com o motivo, por exemplo `actor_active`);
- `permission.requested`, `permission.granted`, `permission.denied` e `permission.expired` (D6);
- `browser.screencast.started`, `browser.screencast.stopped`, `browser.control.taken`, `browser.control.released` e `browser.annotation.added` (`web_element`);
- `extension.paired`, `extension.unpaired` e `extension.stop_pressed`;
- `pairing.started`, `pairing.completed` e `pairing.failed`;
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

### P2. Esqueleto de `packages/web`

**Arquivos:** `packages/web/` (novo), mais a entrada no alias do vitest, nas references do tsconfig, no eslint (`globals.browser` e a regra de texto literal em JSX) e no depcruise.

**O que faz:**
- Vite com React DOM. O CSS do mockup entra copiado literalmente (`src/styles/mockup.css`), com os tokens.
- O shell com a lateral retrátil, o chat redimensionável (largura guardada no `LayoutStore` da interface `web`), o painel de abas, os cartões recolhíveis, o tema (claro, escuro e o do sistema) e o corte de 760 px.
- O i18n com o namespace `web`, em `en` e `pt-BR`.
- Os componentes repetem a estrutura do DOM do mockup (as mesmas classes e a mesma hierarquia), para a comparação do P3 bater.
- As dependências novas, todas com licença permitida: `vite`, `@vitejs/plugin-react`, `react-dom` e Radix primitives. Cada uma é conferida pela `tools/verify/policy.json`.

### P3. Comparação de fidelidade (D2)

**Arquivos:** `packages/web/fidelity/` e um job novo `web-fidelity` no `ci.yml`, só quando `packages/web/` ou o mockup mudam.

**O que faz:**
- O Playwright abre o mockup e a web com os mesmos dados (o bloco `MOCK` do P1 vira o fixture da web, por um cliente falso), em claro e escuro e nas larguras de `web.fidelity.widths`.
- Compara as capturas por tela (pixelmatch ou o `toHaveScreenshot` do Playwright) e, acima de `web.fidelity.threshold`, reprova (`web.fidelity.mode: fail`).
- As capturas e a imagem da diferença saem como artefato do PR.
- O navegador é o Chromium do `playwright-core` que o projeto já usa, sem baixar outro na máquina do dono. Na CI, o `npx playwright install chromium` entra só no job novo.

### P4. Servir e autenticar (D4)

**Arquivos:** `packages/daemon/src/api/web/` (novo), o comando `ot web` na CLI, as chaves `web.*` e os eventos `web.session.*`.

**O que faz:**
- O daemon serve o build de `packages/web` na própria porta, com cabeçalhos de segurança (CSP restrita à mesma origem, `X-Content-Type-Options`, `frame-ancestors 'none'`).
- `ot web` pede ao daemon um código de uso único (`POST /v1/web/codes`, com o Bearer) e abre `http://127.0.0.1:<porta>/?code=...`. A página troca o código por um cookie `HttpOnly`, `SameSite=Strict`, e tira o código do endereço.
- A guarda aceita o cookie além do Bearer, só na mesma origem, e confere o `Origin` nas rotas que mudam estado.
- Testes: código vencido, código usado duas vezes, Origin de fora e cookie sem o daemon.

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
  - enfileirar, parar a resposta, editar ou voltar a última mensagem e bifurcar;
  - os menus de modelo e de esforço.
- **P8:**
  - a Visão geral: Pipeline, Demandas (o DAG com @xyflow/react, no estilo do mockup), Eventos, Atores ativos e Cota por assinatura;
  - Trajetórias, com viewer próprio no estilo do mockup;
  - Consumo.
- **P9:**
  - a lateral, com os cenários e os filtros, as assinaturas, Daemon e Tema;
  - Configurações;
  - Plugins, com o desenho gráfico dos painéis declarativos;
  - Agenda e Ordens.
- **P10:** o preset `claude` na superfície `web`, a paleta, a ajuda, a tela de atalhos e um e2e do Playwright para cada atalho.

### P11 a P15. Os painéis novos (depois do ok do dono no P1)

- **P11, Mudanças:** o diff da demanda (a rota já existe) e o comentário numa linha, que vira `code_snippet` no chat.
- **P12a:**
  - Cria o `packages/file-viewers`, copiado do Folder Browser, com a nota de origem e a MPL-2.0 por arquivo.
  - A interface `FileSource` (ler, listar, gravar e saber o tipo) fica no lugar do `window.fb`.
  - O estilo usa os tokens do mockup.
  - Uma dependência com licença proibida fica de fora e vai ao dono.
- **P12b:**
  - `GET /v1/scenarios/:id/files` e `GET` e `PUT` do conteúdo, presos ao worktree.
  - `app.files.edit: idle_only` recusa a gravação com um Ator ativo.
  - A ferramenta `show_file` dos agentes abre o arquivo no painel.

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
- **P13, Terminal:**
  - A porta `TerminalSession` no daemon: abrir, escrever, redimensionar e fechar, por WebSocket com ticket de uso único, como o `ChatSocket`.
  - Roda sob a sandbox (`app.terminal: sandbox`).
  - xterm.js com o tema do mockup.
  - O `node-pty` vai à conferência de licença e de build nos três sistemas antes de entrar; a alternativa é o launcher do projeto.
- **P14, Ditado:**
  - A porta `Dictation`.
  - O motor é escolhido por medição: a Web Speech API do navegador ou um motor local.
  - O resultado da medição vai ao dono antes de virar padrão.
- **P15:**
  - Uma porta assíncrona de permissão no core: a sessão pausa, o cartão aparece na web e na TUI, e a resposta (ou o prazo) a retoma.
  - A sandbox do launcher na sessão direta em `readonly`.

### P16 e P17. O navegador

- **P16:**
  - O screencast do CDP pela API (WebSocket).
  - O controle pelo Produtor: mouse e teclado repassados.
  - O modo **indicar**: sobreposição, escolha do elemento e a indicação `web_element` anexada à mensagem.
  - Mede o desempenho em telas grandes (§5.19, [a confirmar]).
- **P17:**
  - A extensão MV3: pareamento por WebSocket, controle pela `chrome.debugger`, grupo de abas por cenário, o botão de parar e o espelho da aba no painel.
  - O teste automático roda no Chromium da CI, com a extensão carregada.
  - O Opera real fica no roteiro do dono.

### P18 e P19. Remoto e autodescoberta

- **P18:**
  - `api.remote: vpn` com TLS de certificado próprio e impressão digital fixada no client (`DaemonDirectory.fingerprint`).
  - `ot pair` com código curto e tokens por aparelho, revogáveis.
  - Segue a N168.
- **P19:**
  - `GET /v1/discovery` e o adaptador da LocalAPI do Tailscale, com o resultado do P6.
  - Por padrão mostra só os daemons do mesmo usuário (`whois`).
  - Os eventos `discovery.*`.
  - O teste usa dois daemons e uma LocalAPI falsa, sem rede externa.

### P20. A peça no `WorkflowRuntime` (N338)

Registra a ponte `PlayStageHost` no `compose.ts` com o host real. A `play` passa a rodar no motor genérico e a migrar de verdade entre versões; os testes do `PlayRunner` continuam valendo até a troca.

### P21. Aceite da fase

- **Automático:** o Playwright de ponta a ponta com o daemon real em processo e o `fake-agent`, cobrindo cada item do critério de aceite que não exige o Opera real nem login. Inclui a fidelidade de todas as telas.
- **Roteiro manual mínimo (dono):** a extensão no Opera real com uma página logada dele e o olhar visual final. O roteiro diz o que o automático já cobriu.
- A tabela critério × teste × run, como a da 10b.

## Riscos

- **R1. A fidelidade por pixels é frágil entre sistemas e fontes** **[N]**. Mitigação: a comparação roda só no Linux, com as fontes fixadas no job, e o limite fica numa chave. Uma tela instável vai ao dono antes de o limite subir.
- **R2. O mockup estendido atrasa a onda 3** **[proposta]**. Mitigação: as ondas 1 e 2 seguem sem esperar o ok do dono, porque usam só as telas que o mockup já tem. O P9 pega a Agenda e as Ordens depois do P1.
- **R3. O `node-pty` tem build nativo** e pode falhar no Windows ou no macOS **[N]**. Mitigação: conferir no P13, com o launcher do projeto como alternativa.
- **R4. O screencast do CDP pode ser lento em telas grandes** (§5.19, [a confirmar]). Mitigação: o P16 mede; a qualidade e os quadros por segundo ficam em chaves.
- **R5. O Tailscale da máquina do dono traz dados pessoais** (nomes de nós e e-mails). Mitigação: o P6 não grava a saída no repositório, e os testes usam uma LocalAPI falsa.
- **R6. Os visualizadores do Folder Browser trazem dependências** com licença que precisa ser conferida (por exemplo, o pdf.js e os leitores de Office) **[N]**. Mitigação: o P12a confere cada uma pela política antes de copiar.
- **R7. A extensão no Opera real não pode ser testada na CI** **[S]**. Mitigação: o Chromium com a extensão carregada na CI e o Opera no roteiro do dono.
