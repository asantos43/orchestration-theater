# Aceite da Fase 9b: levantamento dos critérios

Levantamento só de leitura (P15, 2026-11-30, horário de São Paulo; branch `fase9b/p15-testes-aceite`). Cruza cada critério de aceite da Fase 9b ([docs/30](../30-PLANO-DA-FASE-9B.md)) com o teste que o cobre e o PR em que entrou. Os PRs #479 a #489 foram conferidos com `git log --oneline` da main (22341ff2) **[V]**.

**Marcas.** **[V]** conferido aqui: `tsc -b`, eslint e prettier nos arquivos tocados. **[N]** não confirmado: nenhum vitest rodou localmente (ordem do dono); o resultado dos testes é o da CI leve (Agent CI) e da CI completa do PR.

O relógio é o `FakeClock`, o agente é o `fake-agent`, o servidor de código e o plugin de e-mail são os falsos. Nada dorme em tempo real e nada sai da máquina. Os critérios 1 a 5 passam pelo agendador e pelo motor de workflows reais, atrás das rotas REST reais da agenda; os critérios 6 a 8 passam pelo serviço das tarefas com os dois exemplos de `examples/tasks/`.

## Critérios

Os caminhos são relativos a `packages/daemon/src/`. `E2E` é `phase9b-acceptance.e2e.test.ts`.

| Critério | Teste | PR |
|---|---|---|
| 1. Uma tarefa diária dispara na hora e abre o PR (servidor de código falso) | `E2E:61` ("criterion 1"): nada antes do momento, um disparo no momento (`schedule.fired` com `origin: time` e `lateMs: 0`), o PR `reports/2026-01-01` aberto no servidor falso, a máquina mantida acordada e devolvida, o próximo momento já marcado. Reforço: `scheduler/service.test.ts:131` e `:184` | #485, #480, #479, #488 |
| 2. Execução perdida com o daemon parado: roda uma vez na volta, dentro da janela; fora dela, pulada e registrada | `E2E:112` (três momentos perdidos: os dois fora da janela de 12 h ficam `missed` com `schedule.skipped` de motivo `missed_window`, o de dentro roda uma vez com `origin: missed`, um PR só) e `E2E:149` (um momento além da janela não roda nada, e o dia seguinte roda na hora). Reforço: `scheduler/service.test.ts:253` | #485 |
| 3. Execução sobreposta é pulada e registrada | `E2E:177`: a primeira execução espera uma resposta sem prazo, o momento seguinte vira `skipped` com `schedule.skipped` de motivo `overlap`, só uma execução existe e a máquina é segurada uma vez. Reforço: `scheduler/service.test.ts:382` | #485 |
| 4. Com a cota esgotada, a tarefa é adiada até o reset, dentro do atraso máximo | `E2E:217` (adiada com `schedule.deferred`, uma vez só; com a cota de volta roda a mesma linha, com `origin: quota`) e `E2E:265` (reset além de `schedule.quota.max_delay`: `skipped`, `schedule.skipped` de motivo `quota` e o aviso ao dono). Reforço: `scheduler/service.test.ts:439`, `scheduler/quota-gate.test.ts` | #485 |
| 5. Decisão do Produtor sem ninguém olhando: espera o prazo e segue com a recomendada; a irreversível só segue com a opção segura | `E2E:290` (no prazo de 30 min a decisão sai `recommended`, `by: timeout`, o PR é aberto) e `E2E:323` (irreversível: `safe_option`, nega, a execução termina `cancelled`, sem PR). Reforço: `workflows/steps/approval-unattended.test.ts` | #481 |
| 6. Tarefa criada pelo chat só é salva depois da confirmação do Produtor | `E2E:351` (`POST /v1/schedules` sem `confirm` devolve o rascunho e não grava nada, nem evento; com `confirm: true` salva) e `E2E:380` (a promoção e o `task.define` deixam rascunho; a tarefa e a versão só existem depois do `confirm`). **O caso do MCP entra depois do P11** (ferramentas `schedule.*`; hoje só há a rota). Reforço: `api/routes/schedules.test.ts`, `tasks/service.test.ts` | #488, #484 |
| 7. `daily-headlines` e `daily-consolidation` passam no ensaio, rodam e entregam o artefato (plugin de e-mail falso), com o Diretor dormindo | `E2E:458` (ensaio `done` dos dois, execução até o fim, artefatos entregues pelo e-mail falso, nenhum acordar do Diretor, nenhum julgamento). **Falta a parte "pelo agendador"**: `E2E:535` é um `it.todo` explicado (ver "Defeito achado"). Reforço: `tasks/examples.test.ts` | #487, #479, #484 |
| 8. Um passo `code` que falha acorda o Diretor, que abre a correção da definição | `E2E:541`: a fonte que não responde falha o passo `fetch`, o julgamento `task_step_failed` abre, o Diretor é acordado uma vez, e a resposta `fix_definition` abre um rascunho `1.0.1` sem mudar as versões salvas. Reforço: `tasks/step-failed.test.ts`, `tasks/service.test.ts:700` em diante | #489 |
| 9. O caso da tarefa agendada de `daemon-killed.chaos.test.ts` roda e passa | `chaos/daemon-killed.chaos.test.ts:421` ("a scheduled task that fell due while the daemon was dead runs once on the next start"). Não é repetido no `E2E`; roda na suíte Chaos (`vitest.chaos.config.ts`) | #489 |

Os critérios 7 e 8 usam `itWithLauncher`: rodam os scripts dos exemplos como processos reais e só rodam onde o lançador existe.

## O que fica para o roteiro do Windows

Dois itens do critério 1 não se testam com relógio e agente falsos e ficam para o roteiro do Windows (docs/30) **[N]**:

- **a tela bloqueada**: a tarefa dispara e o PR abre com a sessão bloqueada;
- **o Modern Standby**: a máquina é mantida acordada (P4) ou acordada pelo gatilho do sistema (P9) até o fim da execução.

O que os testes cobrem desse critério é a parte do daemon: o pedido de manter acordada é feito e devolvido (`keepAwake.acquire` e `release`), e o gatilho do sistema tem os testes do P9.

## Defeito achado: o agendador não dispara uma tarefa [V]

Verificado na leitura do código, sem rodar. O `daemon.ts` entrega ao agendador `workflows.library`, que só resolve as definições de `store.workflowDefinitions`. Uma tarefa mora no `TaskStore` (a pasta da tarefa), e o `TaskService.confirm` não a publica na biblioteca. Além disso:

- o agendador nomeia a execução `sch-<id>-<momento>`, e o passo `code` só acha a pasta da execução (`OT_RUN_DIR`), o `run.json` e os eventos `task.run.*` pelo nome `run-<taskId>-<n>` (`taskRunFolderOf`, `tasks/service.ts:58`).

Efeito: as duas metades funcionam sozinhas (os critérios 1 a 5 com workflows da biblioteca; 7 e 8 com a execução da tarefa pelo serviço), mas a junção "uma tarefa disparada pelo agendador" não existe. Por isso o critério 7 tem um `it.todo` explicado e não um teste que a contorne.

**Proposta [proposta]:** um passo próprio, que decida entre (a) o agendador resolver o alvo também no `TaskStore` e iniciar a execução pelo `TaskService` (que dá o nome `run-<taskId>-<n>`), ou (b) o `confirm` publicar a tarefa na biblioteca e o nome da execução aceitar o agendador. A escolha é do dono.

## Escolhas deste passo

Todas [proposta]:

- Os workflows dos critérios 1 a 5 são de uma biblioteca do teste (`daily-report`, `held-report`, `gated-publish`), com um passo `call_tool` que abre o PR no servidor falso; o motor e o agendador são os de produção.
- O ajudante `phase9b-acceptance.test-support.ts` monta o agendador, o motor, a porta da cota e o notificador falsos sobre o mesmo `makeRig` das rotas da agenda (`api/routes/schedules.test-support.ts`, acrescentado de opções, sem mudar o que existia) e o `exampleHarness` (acrescentado da opção `director`).
- O critério 6 tem duas partes (a rota e o serviço das tarefas), porque o caso do MCP ainda não existe.
