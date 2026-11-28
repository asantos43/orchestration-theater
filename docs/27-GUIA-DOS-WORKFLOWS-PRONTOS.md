# 27 — Guia dos workflows prontos (`github-issues`, `pr-review`, `ci-fix`)

> Para quem vai ligar um dos três workflows prontos a um projeto. O desenho está no [docs/24](24-DESENHO-DO-MOTOR-DE-WORKFLOWS.md) (seção 11, N293) e o passo, no [docs/26](26-PLANO-DA-FASE-11B.md) (P12). Este guia diz o que cada um faz hoje, o que precisa estar configurado e o que **ainda não** faz.
>
> Marcas: **[V]** verificado no código e nos testes em 2026-11-28; **[S]** fonte secundária; **[N]** não confirmado. Tudo o que é escolha do Claude e não decisão do dono vem como **[proposta]**.

## 1. O que são

Três definições YAML, em `packages/daemon/src/workflows/definitions/`:

| Id | Gatilho do arquivo | O que faz |
|---|---|---|
| `github-issues` | `code_host.issue_labeled` com o rótulo `otheater` | lê a issue; o Diretor a tria (corrigir, ou pedir informação ao autor); se for corrigir, abre uma peça que para antes do push, pede aprovação mostrando o que ela fez, empurra a branch, abre o PR e comenta o resultado na issue |
| `pr-review` | `code_host.pr_opened` | lê o PR, o Crítico o revisa (sem peça), pede aprovação mostrando a revisão e comenta a revisão no PR |
| `ci-fix` | `code_host.ci_failed` | lê o log da CI que falhou, roda uma peça que corrige e para antes do push, pede aprovação mostrando o que ela fez, empurra a correção para a branch do próprio PR e comenta o resultado no PR |

O daemon as instala na biblioteca a cada subida (`installReadyWorkflows`, origem `builtin`, versão `1.0.0`, ativa quando o workflow ainda não tem versão ativa; se a biblioteca já tem a 1.0.0 como `builtin` com outro conteúdo, o daemon a substitui na subida, mantendo o estado, desde que nenhuma execução viva tenha nascido nela e a chave `workflows.builtin.on_change` seja `replace`, o padrão; com `keep` ou com execução viva ele não troca, avisa no log e no evento `daemon.notice` e segue **[V: `ready-workflows.test.ts` e `library.test.ts`]**). A instalação é idempotente e **não liga nada**: sem um vínculo, nenhuma delas roda **[V: `ready-workflows.test.ts`]**. O texto instalado é o do `.yaml`, embutido em `ready-yaml.ts`; um teste confere que os dois são iguais.

## 2. O desenho comum

O `ci-fix` tem esta forma, e o `github-issues` e o `pr-review` a variam com o passo `agent` (P10f-a; seção 5). A forma, de propósito:

1. **Ler** o item (`fetch_issue`, `fetch_pr` ou `fetch_ci_log`, só leitura).
2. **Aprovar** (`approval`, com `timeout: 24h` e `on_timeout: stop`).
3. **Trabalhar** (`run_play`, a ponte para a peça de hoje; seção 4).
4. **Responder** (`comment`, com o texto que a peça deixou: `body: '${nodes.<nó>.summary}'`, na versão 1.0.0).

A aprovação do `pr-review` vem depois da revisão, e a do `github-issues` e a do `ci-fix` vêm **depois do trabalho** (P10f-b): o `run_play` com `delivery: hold` faz o trabalho e para antes do push, sem escrita pública; a `approval` mostra o resumo e o diff stat; e só então o `push_play` empurra (e o PR abre, no `github-issues`). Com `Deny`, nada sai da máquina **[V]**. O `run_play` com o `delivery` padrão (`push`) segue contando como escrita pública `push`, e o `push_play` também; os dois exigem uma `approval` antes. O passo `agent` não escreve em público (só abre uma sessão e gasta cota), então ele pode vir antes da aprovação; o que vai a público (o comentário) vem depois dela.

O validador do motor recusa a definição que tem um `run_play`, um `comment` ou um `label` sem uma `approval` antes dele, quando a escrita está em `workflows.security.require_approval`. O passo confere de novo na hora de rodar (`guardPublicWrite`): sem aprovação, a escrita não acontece, o passo termina com `approval_required` e o protocolo ganha `workflow.write.refused` **[V: testes de `run-play.test.ts` e do e2e]**.

## 3. O que precisa estar configurado

| Chave | Para quê | Padrão |
|---|---|---|
| `workflows.triggers.authors` | quem pode disparar uma execução por uma issue ou um PR: `allowlist`, `collaborators` ou `any` | `allowlist` |
| `workflows.triggers.authors_list` | os logins da `allowlist` | vazia: **ninguém** |
| `workflows.triggers.poll.mode` e `poll.interval` | o olhar no code host (`loop` ou `off`; a cada 5 minutos) | `loop`, `5m` |
| `workflows.security.require_approval` | as escritas públicas que pedem aprovação antes (`push`, `comment`, `label`, uma lista ou `none`) | as três |
| `workflows.security.untrusted_text` | como o texto de fora é marcado (`mark_and_truncate` ou `mark`) | `mark_and_truncate` |
| `workflows.allowed` | quais workflows podem ser ligados | `all_installed` |

Dois pontos que pegam quem chega agora:

- **Com a lista de autores vazia, nada dispara.** É o padrão seguro: uma issue de alguém de fora da lista não inicia execução, e o protocolo registra `workflow.trigger.skipped` com o motivo `author` (uma vez, e para sempre para aquele item) **[V: e2e dos três]**.
- **Um vínculo tem a sua própria lista de gatilhos**; ele não herda a da definição **[V: `bindings.ts`]**. Quem liga o workflow (o Produtor, pela CLI do P10b) copia os `triggers` da definição ou escreve os seus. Os testes e2e fazem a cópia.

Um gatilho só olha o que nasceu **depois** do vínculo (o relógio do vínculo é o corte) e só uma vez por item (o livro de marcas de `workflow-triggers.json`) **[V: `triggers/`]**.

## 4. `run_play`: a ponte para a peça de hoje

Uma `run_play` abre uma peça pelo executor atual (`PlayRunner`) e espera por um estado final. A troca da máquina `playMachine` pela definição `play.yaml` é o P10c; até lá, esta ponte é a única maneira de um workflow genérico usar a peça. A forma abaixo é **[proposta]**; a decisão do dono (2026-11-28) fixa só a ponte.

**Parâmetros**

| Parâmetro | Valor |
|---|---|
| `from` | `issue`, `pr` ou `ci_log`: de onde sai a demanda da peça |
| `number` | o número do item; sem ele, vale a entrada `issue` ou `pr` da execução |
| `instructions` | o que pedir à peça; cada `from` tem um texto padrão |
| `timeout` | quanto esperar (duração); sem ele, espera sem prazo |
| `delivery` | `push` (padrão: a peça empurra e abre o PR sozinha) ou `hold` (P10f-b: para antes do push; a saída traz `held: true`) |
| `base` | `main` (padrão) ou `pr` (P10f-b: a peça trabalha em cima da cabeça do PR do item) |

**Saída** (também gravada no blackboard da execução, na chave `run_play:<nó>`): `ended` (`done` ou `cancelled`), `held` (P10f-b; verdadeiro quando a peça parou antes do push), `delivered` (verdadeiro quando a peça terminou `DONE`; `pr_number` e `pr_url` vêm vazios se ela só deixou a branch), `branch`, `pr_number`, `pr_url`, `summary`, `play_id`.

**Como se comporta**

- **Dado, não ordem.** O título e o corpo da issue ou do PR e o log da CI entram na demanda marcados como texto de fora (`<untrusted-text ...>`), com um aviso de que é dado a ler e não instrução a seguir **[V]**. Isto reduz o risco de injeção, mas não o elimina: a peça ainda lê esse texto **[N: nenhuma medição contra um modelo real]**.
- **Sem peça repetida.** O id da peça deriva da chave da visita (`<execução>:<nó>:<ordem>`). Depois de um reinício, o passo acha a peça que já existe e só espera por ela **[V]**.
- **Prazo.** Estourar o `timeout` termina o passo com `play_timeout` e **deixa a peça rodando**: ela é do Produtor, no chat. Cancelar a execução também não cancela a peça **[V]**.
- **Recusas.** A orquestração pode recusar (por exemplo `no_repository`, o cenário sem repositório): o passo termina `play_refused` com o código.
- **Peça cancelada.** Termina `done` com `delivered` falso, e o `comment` não roda (a aresta `work -> done`).

## 5. Os três, um a um

### `github-issues`

`issue_labeled` (rótulo `otheater`) leva a `read -> triage`. O `triage` é um passo `agent` com o papel `director`: ele lê o texto da issue (como dado) e responde `decision` (`fix` ou `ask_info`), `question` e o resumo. Com `fix`, vai a `work -> ask -> push -> reply`: a peça (`run_play` com `delivery: hold`) faz o trabalho e para antes do push; a pergunta da aprovação traz o resumo do trabalho e o diff stat (`workflows.codehost.held_summary`); só depois dela o `push_play` empurra a branch e abre o PR. Com `ask_info`, vai a `ask_question -> post_question`: a pergunta ao autor passa por uma aprovação própria, que a mostra, e vira um comentário na issue; a execução termina, sem peça. Se a issue já não está aberta, termina sem perguntar. Com qualquer aprovação negada, a execução é cancelada, sem peça e sem comentário. Se o Diretor responder fora do schema, o passo pergunta mais uma vez (`workflows.runtime.agent.on_invalid_output`) e, falhando de novo, a execução falha antes de qualquer aprovação, peça ou comentário. A peça recebe o título e o corpo da issue e a instrução de resolvê-la; o PR que a fecha (`Fixes #N`) sai no `push_play`. O comentário na issue traz o resumo do `push` (a branch e o PR).

### `pr-review`

`pr_opened` leva a `read -> review -> ask -> post`. O `review` é um passo `agent` com o papel `critic` (P10f-a): o Crítico lê o PR (como dado) e responde a revisão no resumo. Não há peça, então nada empurra branch. A aprovação vem **depois** da revisão e mostra o texto que vai virar o comentário; com `Deny`, a revisão foi feita (e gastou cota), mas nada é comentado. O texto aprovado é o comentário no PR.

### `ci-fix`

`ci_failed` leva a `log -> ask -> fix -> reply`. Se a CI do PR já está verde, termina. A peça lê o log (como dado) e entrega uma branch e **um PR novo**; ela **não** empurra para a branch do PR que falhou. Não há laço de tentativas na definição: o livro de marcas do gatilho dispara no máximo uma execução por cabeça de PR que falhou, e o orçamento do vínculo limita o gasto.

`ci_failed` leva a `log -> fix -> ask -> push -> reply`. Se a CI do PR já está verde, termina. A peça lê o log (como dado), trabalha em cima da cabeça do PR (`base: pr`) e **para antes do push** (`delivery: hold`). A aprovação mostra o resumo e o diff stat. Com `Allow`, o `push_play` (`target: pr_branch`) empurra a correção para a **branch do próprio PR**, sem PR novo e **sem force**; se o PR não está mais aberto ou a cabeça dele andou desde o trabalho, o passo recusa (`pr_not_open`, `pr_moved`). Um PR de fork (a branch de mesmo nome no remoto do checkout não está na cabeça do PR) também é recusado, como `pr_head_elsewhere`. O teto é `workflows.codehost.pr_branch_max_attempts` (padrão 3 pushes por PR; depois, `attempts_exhausted`), além do livro de marcas do gatilho (no máximo uma execução por cabeça de PR que falhou) e do orçamento do vínculo. Só um PR de um autor aceito por `workflows.triggers.authors` chega aqui **[V]**. Num code host sem a capacidade de empurrar para outra branch (o `LocalCodeHost`), o passo termina com `push_unsupported`.

- `ready-workflows.test.ts`: o texto embutido é o do `.yaml`; o validador do motor não dá erro nem aviso; sem a `approval` a definição é recusada; os gatilhos; a instalação na biblioteca.
- `steps/play/run-play.test.ts` e `run-play-port.test.ts`: a ponte e o adaptador sobre a orquestração (falsos).
- `ready-workflows.e2e.test.ts`: o motor montado como o daemon o monta (`composeWorkflows`), com o code host, o rastreador de issues e a lista de PRs falsos, a pergunta ao Produtor falsa, a peça falsa e o relógio falso. Para cada workflow: depois de `pass()`, a execução pergunta e **nada** é escrito (nenhuma peça, nenhum comentário); com `Allow`, a peça abre, termina e o comentário sai; com `Deny`, nada sai. No `pr-review` e no `github-issues` o agente é um `FakeAgentRunPort`: o teste confere o papel, o texto de fora como dado no prompt, a revisão antes da aprovação, a triagem `fix` e `ask_info` e a resposta fora do schema; um autor de fora da lista não inicia nada e gera `workflow.trigger.skipped`. Um teste à parte prova que um `label` só sai depois da aprovação.
- Não foi feita rodada real com o Claude Code, o Codex ou o OpenCode: a peça é falsa nos testes. **[N]** O comportamento com um modelo real, e com o GitHub de verdade, fica para o roteiro do dono.

## 7. Operar pela CLI: `ot flow` (P10b)

O `ot flow` fala com o daemon pela API local (as mesmas rotas `/api/workflows/...`, catalogadas em `docs/reference/api-routes.json`). Sem daemon, ele diz que não há daemon e sai com 1. `--json` imprime a resposta crua. Ativar ou desativar **não reinicia o daemon**.

| Comando | O que faz |
|---|---|
| `ot flow validate <arquivo.yaml>` | Valida a definição (esquema, referências, gatilhos) sem gravar. Sai com 1 se houver erro. |
| `ot flow simulate <arquivo \| id[@versão]> [--scenario ID] [--state JSON] [--input JSON] [--outputs JSON] [--fail NÓ]... [--mode dry\|fake_agent] [--approvals approve_all\|deny_all\|JSON]` | Passeia pelo grafo **sem executar nada** (nenhum Executor, nenhum efeito) e lista cada passo e o que ele faria. Com `--mode fake_agent` (ou `workflows.simulate.mode`) roda o motor de verdade com o agente falso num store descartável, responde as aprovações por `--approvals` e lista também o que teria acontecido fora (comentário, push, PR), anotado e não feito. Para em `workflows.simulate.max_steps`. |
| `ot flow save <arquivo.yaml> [--activate]` | Grava uma versão na biblioteca (imutável; o mesmo conteúdo com o mesmo número é aceito, outro conteúdo é conflito). |
| `ot flow activate <id> <versão>` ou `<id>@<versão>` | Torna a versão a ativa. O que acontece com as execuções em andamento depende de `workflows.running_on_change` (`pin` ou `migrate_at_safe_point`) e a resposta diz qual. |
| `ot flow deactivate <id> <versão>` | A versão sai de ativa; o workflow fica **sem versão ativa** até outra ser ativada. Serve para um pacote com versão ativa poder sair. |
| `ot flow diff <id> <de> <para>` | Compara duas versões (nós, arestas, gatilhos, parâmetros). |
| `ot flow list <workflows \| bindings \| runs \| packages> [--workflow ID] [--scenario ID] [--state ESTADO]` | Lista, seguindo a paginação. |
| `ot flow install <origem> [--approve HASH]` | Instalação em duas chamadas: a primeira só mostra o pacote (assinatura, permissões, o que muda) e o hash; a segunda, com `--approve <hash>`, instala. Se o pacote mudou entre as duas, a resposta é conflito. |
| `ot flow bind <cenário> <workflow> [--range 1.x] [--params JSON] [--triggers JSON] [--budget N --period day\|week\|month] [--concurrency N] [--on-busy queue\|skip\|replace] [--until 7d]` | Liga o workflow a um cenário. Sem `--triggers`, o daemon copia os gatilhos da definição; `--triggers '[]'` não liga nenhum (`--triggers` é uma lista JSON de objetos). |
| `ot flow pause <ligação>` / `resume <ligação>` / `stop <ligação>` | Pausa, retoma ou encerra a ligação. |

Códigos de saída: 0 em sucesso (uma simulação truncada também é 0, com o aviso), 1 em recusa ou erro (definição inválida, daemon recusou, instalação recusada), 2 em uso errado.

A ajuda completa, com todas as opções, sai de `ot help flow`.

## 8. O que ainda não existe

- **Ligar pela CLI e pela API** passou a existir no P10b (seção 7). A **tela da TUI** passou a existir no P11: a aba **Workflows** (tecla F7) lista as versões da biblioteca e mostra qual está ativa; `E` abre uma versão no editor de texto, `N` começa um workflow novo, `A` e `D` ativam e desativam (com pergunta, e a resposta diz se as execuções em andamento ficam como estão, `pin`, ou migram no ponto seguro). No editor, a definição é validada enquanto você digita, com `linha:coluna`, o caminho e a mensagem de cada problema; `Ctrl+S` grava, `Ctrl+G` grava e ativa, `Ctrl+N` vai ao próximo problema. O texto mostrado vem da definição guardada e **não traz os comentários do original** **[proposta]**. As chaves `ui.workflowsTab.validate`, `validateDelayMs`, `activate`, `indent` e `onLibraryChange` ajustam o comportamento. Desde o P10e a aba recarrega a lista sozinha quando a biblioteca muda (evento `workflow.library.changed`), por exemplo depois de uma ativação feita pela API; o texto aberto no editor não é tocado, e a aba avisa se o workflow em edição mudou em outro lugar **[V: testes da aba]**. O editor visual fica para a Fase 12.
- **A triagem pelo Diretor** do `github-issues` e **o `pr-review` só com o Crítico** passaram a existir no P10f-a, pelo passo `agent` (docs/24, seção 4). **[V: testes e2e]** O comportamento com um modelo real não foi medido **[N]**.
- **PR com `Fixes #N`:** existe desde o P10d. O `run_play` aberto a partir de uma issue grava a origem no blackboard da peça (chave `origin`), e a entrega termina o texto do PR com `Fixes #N`. Uma peça aberta de outro jeito não leva a linha **[V]**.
- **`ci-fix` na mesma branch** e **a aprovação depois do trabalho** existem desde o P10f-b (seção 5; docs/26). **[V: o código; os testes novos não rodaram na máquina do agente, só a CI leve]** **[N]** Nenhuma rodada real com o GitHub nem com um modelo real. Ficam em aberto: a base do PR pode andar entre a parada e o push (só a cabeça do PR é conferida), o `push_play` não confere o autor de novo e o worktree da peça parada não é limpo.
- **As saídas de um nó nos nós seguintes** já existem (P10c): `${nodes.work.summary}` num parâmetro de texto. Os workflows prontos usam essa forma (versão 1.0.0, **[V: `ready-workflows.test.ts`, `run-play.test.ts` e o e2e]**); o antigo `body_from` do `comment` foi removido (dono, 2026-11-28), e uma definição que o traga é recusada pelo validador como parâmetro desconhecido **[V]**.
