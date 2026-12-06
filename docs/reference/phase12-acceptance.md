# Aceite da Fase 12: critério × teste × PR

Levantamento do P21 (2026-12-05, horário de São Paulo; branch `fase12/p21-aceite-e2e`). Cruza o critério de aceite da Fase 12 ([docs/32](../32-PLANO-DA-FASE-12.md), "Critério de aceite"; [arquitetura §10](../framework-ideas/arquitetura.md)) com o teste que cobre cada parte dele e os PRs que a entregaram. O critério é o da Fase 7, feito só pela interface web, mais quatro itens da própria Fase 12; a tabela o abre nas partes que ele junta. A parte da extensão no Opera real e a revisão de segurança da API remota (N396) não estão aqui: a primeira vai para o roteiro do dono (última seção), a segunda é outro entregável do P21.

**Marcas.** **[V]** conferido aqui: `tsc`, eslint, prettier, a leitura dos arquivos de teste da main e uma rodada local do e2e novo (as cinco seções passaram). **[S]** fonte secundária: nenhuma usada. **[N]** não confirmado: nenhum vitest rodou localmente (ordem do dono), então o `role-play.test.ts` novo só tem o resultado da CI; o job `web-e2e` do `ci.yml` só roda na CI, e o resultado dele é o da coluna "run" abaixo.

**O que o e2e prova e o que não prova.** `packages/web/e2e/acceptance.ts` usa o `playwright-core` (o Chromium da revisão que ele fixa) sobre o daemon **de verdade**, no mesmo processo (`startDaemon`, pelo `packages/web/e2e/daemon-harness.ts`), com o `fake-agent` em todos os papéis, o servidor de código falso, o cofre em memória e um repositório git real numa pasta temporária. A web é a do build do `packages/web`, servida pelo próprio daemon (`web.serve: daemon`), e o teste entra pelo código de uso único do `ot web` (`POST /v1/web/codes` e `/?code=`), como o dono entraria. Nada real roda: nenhum cliente oficial, nenhum login, nenhuma rede além de 127.0.0.1, nada baixado (fora o Chromium, que o job instala). O que **não** prova: o Opera real com a extensão e uma página logada (roteiro), o olhar visual (a fidelidade ao mockup é outro job, `web-fidelity`) e os clientes reais.

## Critérios

Os caminhos são relativos à raiz do repositório. `e2e` é `packages/web/e2e/acceptance.ts`; cada seção é uma função com a letra abaixo (`node e2e/acceptance.ts` roda todas; `OT_E2E_SECTIONS=a,c` roda algumas).

| Critério | Teste (arquivo e `it`) | PRs que o entregaram |
|---|---|---|
| 1. O mesmo da Fase 7, pela web: o assistente da primeira vez, uma conta, uma regra de papel editada, a necessidade no chat, o cartão da entrega respondido, a peça em `DONE` e um PR | `e2e`, seção **(a)** (`phase7`): o assistente abre sozinho e não deixa seguir sem conta; a conta `codex` (cliente falso) entra pelas Configurações; a regra `roles.director.when_exhausted` vai a `wait` (eventos `config.edited` e `config.changed` com a chave); o assistente é reaberto pela paleta e fechado em Confirmar; a necessidade `#ot-play write alpha and beta #outcome:approved` vai ao chat; o cartão `producer_menu` mostra as três opções (abrir PR, mesclar, cancelar); a opção 1 gera `decision.created` e `decision.answered` (`decidedBy: producer`), a peça chega a `DONE`, `delivery.completed {mode: 'pr', requestedBy: 'producer'}` e um PR no CodeHost falso. A base da Fase 7 em si está nos testes dela, no [docs/18](../18-PLANO-DA-FASE-7.md) | P4 (#529), P2b (#552), P7 (#555), P9 (#559), P9b (#598) |
| 2. O Produtor indica dois elementos numa página e o Ator corrige os dois a partir das indicações | `e2e`, seção **(b)** (`indicate`): o Ator abre a página local do teste na aba Navegador e mostra o arquivo (`#actor-browse`, `#actor-show`); o Produtor liga o modo indicar duas vezes e clica no título e no parágrafo; as duas indicações vão ao chat (a bandeja mostra duas); o Diretor (`#ot-fix-indicated page.html`) lê os anexos `I1-web_element.txt` e `I2-web_element.txt` com `read_attachment` e abre a peça; o Ator corrige **só** os dois ids (`data-bug` vira `data-fixed`), o terceiro elemento continua como estava, conferido no commit empurrado (`git show <sha>:page.html`), e o segundo PR fecha a peça | P7 (#555), P16 (#601), P16 parte 2 (#606), P17b (#608) |
| 3. O Produtor comenta uma linha no painel Mudanças e roda um comando no Terminal sob a sandbox, só com o teclado | `e2e`, seção **(c)** (`keyboardOnly`): depois de uma peça pronta, **sem o mouse**: Ctrl+K e "Abrir uma aba" abrem o painel Mudanças, o Tab chega ao botão "Comentar a linha N", Enter, o texto, Tab até "Enviar ao chat" e Enter (a bandeja ganha o chip `código · CHANGELOG.md:L<n>`); o mesmo caminho abre o Terminal, o Tab chega a "+ nova sessão", e o comando `echo ola-$((40+2)); touch /etc/ot-nope` mostra `ola-42` e `Read-only file system` (o `/etc` é só leitura sob a sandbox); o evento `terminal.opened` diz `place: sandbox` e `origin: producer` | P10 (#575), P10b (#581), P11 (#576), P13a (#553), P13b (#573) |
| 4. O Produtor abre no painel Arquivos um texto, uma imagem e um PDF do worktree, edita e grava o texto com a demanda parada, vê a edição recusada com um Ator ativo, e um Ator mostra um arquivo pelo `show_file` | `e2e`, seção **(d)** (`files`), em dois daemons. Primeiro: o Ator mostra `notes.txt` (`#actor-show`; evento `files.shown` e o arquivo na tela), o Produtor abre `pic.png` (a imagem de 16 px carrega) e `doc.pdf` (o `canvas` do pdf.js), edita `notes.txt` e grava ("Salvo.") com a demanda parada. Depois, com o Ator preso (`#actor-hang`): "Ator ativo — edição bloqueada", o campo e o botão Salvar desligados, o `PUT` direto da página volta 409 (`actor_active`), o evento `files.edit_refused`, e o arquivo no repositório não muda | P12a (#539), P12b (#530), P12c (#557), P12d (#572) |
| 5. O editor de workflows em grafo: abrir, editar um nó, ver o YAML em sincronia e ativar | `e2e`, seção **(e)** (`workflows`): "Novo" abre o modelo, o nó é renomeado para `ler` no painel de propriedades, o YAML do editor passa a ter `ler:` e `- ler -> done`, o grafo mostra o nó `ler`, "Ativar" grava `my-workflow 0.1.0` e a biblioteca a lista ativa | P15b (#571), P20 (#542) |
| 6. Com a extensão pareada no Opera, o Ator abre uma página logada do Produtor, preenche um formulário de teste sem aprovação e para na hora pelo botão da extensão | **Automático, só o protocolo:** `packages/daemon/src/browser/extension/chromium.e2e.test.ts` (P17b): a extensão carregada num Chromium de verdade, pareada e conectada (`paired and connected`), a página local aberta, lida, digitada e clicada, a captura pelo relé, o espelho da aba, o modo indicar no navegador (o clique é uma indicação e não chega à página), e o botão "Parar", que devolve as abas na hora e recusa o Ator depois (`"Parar" takes the tabs back at once`). **Não coberto:** o Opera real e a página logada do dono (roteiro, abaixo) | P17a (#607), P17b (#608) |
| 7. Pela D2, todo painel passa na comparação de fidelidade com o mockup | Job `web-fidelity` do `ci.yml` (`pnpm --filter @otheater/web fidelity`), em modo `fail` desde o P21d (N440). Cobre 20 telas, nas larguras 1440, 1024 e 760 e nos temas escuro e claro: o `shell`, Trajetórias, Consumo, Mudanças, Terminal, Navegador, Arquivos, Configurações, Plugins, Agenda, Ordens, Bundles, Sessão direta, Daemons, Atalhos, Workflows (o editor em grafo do P15b), o cartão de permissão do chat, a paleta de comandos, a tela dividida e o assistente da primeira vez (P9b). `PENDING_SCREENS` está vazia. Rodada local do P21d [V], com o antialiasing subpixel (LCD) forçado como no runner: 120 capturas, 0 acima do limite (0,2%); o maior desvio foi 0,026%. Na CI (run 47560913079, PR #615) [V]: 120 capturas, 0 acima, maior desvio 0,007%. O Chromium da comparação roda com `--disable-lcd-text` (`web.fidelity.textAntialias: grayscale`, N441). A Visão geral entra pelo `shell` | P3 (#540), P1c (#541), P8 (#558), P9 (#559), P11 (#576), P12c (#557), P13b (#573), P15b (#571), P18b (#595), P21d (#615) |

## Na main

O job novo e os que ele usa. O `web-e2e` roda em todo PR que mexe em `packages/`, em `locales/` ou no `ci.yml`, em todo push na main e no `workflow_dispatch`; o `Agent CI` (a CI leve dos agentes) **não** o roda: ele só roda o build, o lint, o `pnpm verify` e os testes afetados do vitest. A coluna "run" é preenchida pelo orquestrador com o id e o resultado.

| Workflow | Arquivo | O que prova | run |
|---|---|---|---|
| CI, job `web-e2e` | `.github/workflows/ci.yml` | o aceite da Fase 12 pela web, seções (a) a (e): instala o bubblewrap (o Terminal roda sob a sandbox), faz o build, instala o Chromium com `playwright-core install --with-deps chromium` e roda `pnpm --filter @otheater/web e2e:accept`. **Falha, não pula,** se o Chromium não instala ou não abre (o `chromium.launch()` do script sai com código 1 e uma linha `FAIL: Chromium did not load`). Os prints de uma seção que falha sobem como o artefato `web-e2e` | run 47539643619 da main (416c7876, #613): passou [V] |
| CI, job `web-fidelity` | `.github/workflows/ci.yml` | a comparação das telas com o mockup (critério 7) e o e2e dos atalhos do mapa `claude` (P10) | só roda quando o PR mexe na web; no push da main de 416c7876 foi pulado. Run do PR do P21d (#615): 47560913079, passou [V], 120 capturas, nenhuma acima do limite, maior desvio 0,007% |
| CI, job `linux-tests` | `.github/workflows/ci.yml` | o `chromium.e2e.test.ts` do P17b e o `role-play.test.ts` (os três casos novos do P21) | run 47539643619 da main (416c7876, #613): passou [V] |

## O que fica para o roteiro

O roteiro mínimo do dono. O que o e2e não prova, e por quê **[N]**:

- **A extensão no Opera real, com uma página logada dele.** O teste carrega a extensão num Chromium de teste, com uma página local do próprio teste: prova o protocolo (pareamento, relé, espelho, indicar e Parar), não o Opera, nem uma sessão logada, nem o formulário de uma página de verdade. No roteiro, com o `otheater` rodando e o Opera aberto:
  1. instalar a extensão (carregar a pasta descompactada) e **parear** pelo código que a aba Navegador mostra;
  2. abrir uma página em que ele já está logado e pedir ao Ator que a abra (o Ator usa a aba do dono pelo relé);
  3. pedir que o Ator **preencha um formulário de teste** da página, e ver que ele o faz **sem pedir aprovação** (a política `roles.actor.policy.browser: full` do projeto);
  4. apertar o botão **Parar** da extensão e ver o Ator parar **na hora**, sem mais nenhum clique ou digitação dele.
- **O olhar visual final.** A fidelidade ao mockup é por pixels e por tela (`web-fidelity`); ver se a web "parece certa" no dia a dia, nos temas claro e escuro, em tela larga e estreita, é do dono.

O que o automático já cobriu, e que o dono **não** precisa repetir: o assistente da primeira vez, a conta, a regra de papel, a necessidade no chat e o cartão da entrega até o PR (seção a); a indicação de dois elementos e a correção deles pelo Ator (seção b); o comentário em Mudanças e o comando no Terminal sob a sandbox só com o teclado (seção c); os três tipos de arquivo, a edição, a recusa com Ator ativo e o `show_file` (seção d); o editor de workflows em grafo, do nó ao YAML e à ativação (seção e); o protocolo da extensão com um Chromium de verdade (P17b).

### Passo a passo do roteiro

Escrito em 2026-12-06, depois das correções dos issues #619, #620 e #622, para começar de uma pasta de dados vazia. Os nomes dos botões vêm dos textos em pt-BR da web (`locales/pt-BR/web.json`) **[V]**; a rodada em si é do dono **[N]**. Cada bug achado vira um issue com o rótulo `bug`.

**1. Preparar** (primeiro terminal, na raiz do repositório):

```bash
git pull --ff-only && pnpm install --offline --frozen-lockfile && pnpm build && pnpm --filter @otheater/web build && pnpm --filter @otheater/browser-extension bundle
alias ot="node $PWD/packages/daemon/dist/cli.js" && export OT_DATA_DIR=~/ot-roteiro-f12 && mkdir -p "$OT_DATA_DIR"
printf 'roles:\n  actor:\n    policy:\n      browser: full\n' > "$OT_DATA_DIR/config.yaml"
ot daemon
```

**2. Abrir a web** (segundo terminal, com o mesmo `alias` e o mesmo `OT_DATA_DIR`): `ot web`. O código de entrada vale uma vez e expira em 60 s.

**3. O que testar:**

- **A. O assistente da primeira vez, com o projeto opcional (#620, N442).**
  1. Passar por Detectar e Contas.
  2. No passo Projeto, com o campo vazio, o Continuar fica ligado, o rodapé diz que o projeto é opcional e aparece o botão **Pular**.
  3. Um caminho inválido trava o Continuar.
  4. Apagar o caminho e clicar em **Pular**: em Confirmar, o resumo diz "sem projeto".
  5. Confirmar: o assistente fecha com "Configuração concluída. Abra um projeto quando quiser."
- **B. A conta e os modelos depois do login (#619).**
  1. Antes de qualquer conta, Configurações → Executores diz "Nenhum Executor. Em Assinaturas, use Modelos numa conta para escolher os modelos.", com o botão **Ir para Assinaturas**.
  2. Em Assinaturas, cadastrar a conta `claude-code/main` e fazer o login. Ao terminar, a lista de modelos abre na própria aba.
  3. Marcar os modelos e clicar em **Gravar como Executores**: eles aparecem em Executores.
  4. O botão **Modelos** da conta avisa que todos já estão registrados ou mostra os que faltam.
- **C. A cota (#622, N443).**
  1. Usar a conta uma vez (`ot profile exec claude-code/main`, uma mensagem curta) para haver leitura.
  2. A linha `5 h · 7 d` das Assinaturas traz o rótulo "restante".
  3. O número é o mesmo nas Assinaturas, na barra lateral (a dica diz "restante") e na Visão geral.
  4. Opcional: com `ui.quota.show: used` no `config.yaml` e o daemon reiniciado, as três telas dizem "usado".
- **D. Abrir o projeto depois.** O botão **Novo cenário** (+) da barra lateral escolhe a pasta, e o projeto abre normalmente.
- **E. A extensão no Opera real** (os quatro passos da lista acima):
  1. Em `opera://extensions`, ligar o modo de desenvolvedor e carregar sem compactação a pasta `packages/browser-extension/dist/extension`.
  2. Parear pelo código da aba Navegador.
  3. Pedir ao Ator que abra uma página logada e preencha um formulário de teste. Ele o faz sem aprovação, pelo `browser: full` do `config.yaml`.
  4. Apertar **Parar** na extensão: o Ator para na hora.
- **F. O olhar visual.** Temas claro e escuro, janela larga e estreita.

## Escolhas deste passo

Todas [proposta]:

- **O e2e é um script, não um teste do vitest** (`node e2e/acceptance.ts`, como o `fidelity/run.ts` e o `e2e/shortcuts.ts` do mesmo pacote): sobe um daemon por seção, por isso as seções não dividem estado, e a saída diz qual seção falhou, com o print dela em `packages/web/e2e-out/` (fora do git). `OT_E2E_SECTIONS` escolhe as seções e `OT_E2E_OUT` a pasta.
- **O daemon real entra por importação do `dist/`**, não por dependência do pacote da web: a regra do `dependency-cruiser` `web-only-client-protocol-and-ui-libs` continua valendo, e o harness (`packages/web/e2e/daemon-harness.ts`) só carrega os módulos por caminho de arquivo, depois do build.
- **O Chromium falhar é falha do job.** O script sai com 1 se `chromium.launch()` lança; o passo de instalação do `ci.yml` também não tem `continue-on-error`.
- **O `fake-agent` ganhou o que o aceite precisa, sem mudar o que já fazia** (`packages/fake-agent/src/role-play.ts`, com três casos novos no `role-play.test.ts`): a marca `#actor-browse:<demanda>=<url>[@<tentativa>]` (o Ator abre a página pela ferramenta do navegador), `#actor-show:<demanda>=<caminho>[:<linha>][@<tentativa>]` (o Ator mostra um arquivo pelo `show_file`), `#actor-fix:<demanda>=<arquivo>:<id1>,<id2>[@<tentativa>]` (o Ator corrige só os elementos listados: `data-bug="1"` vira `data-fixed="1"`) e, para o Diretor, `#ot-fix-indicated <arquivo>` (lê os anexos `I<n>-web_element.txt` com `read_attachment`, tira os ids e abre uma peça com o `#actor-fix`). Sem essas marcas, o comportamento é o de antes.
- **O teclado é só o do Playwright, sem `locator.click()` na parte do critério 3.** Como o F6 não era confiável no Chromium sem cabeça, o teste chega aos botões com Tab (`tabTo`), que é também o que o dono faria; a abertura do painel usa a paleta (Ctrl+K), o mesmo caminho do mapa de teclas `claude`.
- **O CI do job novo** reaproveita os mesmos passos do `linux` para o bubblewrap (`kernel.apparmor_restrict_unprivileged_userns=0` e o perfil `bwrap-userns-restrict`, só no runner descartável) e o mesmo `playwright-core` já fixado (1.64.1) no `packages/web` e no adaptador do navegador.
