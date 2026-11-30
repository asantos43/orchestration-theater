# Aceite da Fase 9b: critério × teste × PR

Levantamento do P15, fechado no P16 (2026-11-30, horário de São Paulo; branch `fase9b/p16-aceite`). Cruza cada critério de aceite da Fase 9b ([docs/30](../30-PLANO-DA-FASE-9B.md)) com o teste que o cobre (arquivo e linha ou nome do `it`) e os PRs que o entregaram. Os PRs #477 a #493 estão na main (4a471b21) e as linhas dos testes foram conferidas no arquivo da main **[V]**.

**Marcas.** **[V]** conferido aqui: `tsc -b`, eslint e prettier nos arquivos tocados. **[N]** não confirmado: nenhum vitest rodou localmente (ordem do dono); o resultado dos testes é o da CI leve (Agent CI) e da CI completa do PR.

O relógio é o `FakeClock`, o agente é o `fake-agent`, o servidor de código e o plugin de e-mail são os falsos. Nada dorme em tempo real e nada sai da máquina. Os critérios 1 a 5 passam pelo agendador e pelo motor de workflows reais, atrás das rotas REST reais da agenda; os critérios 6 a 8 passam pelo serviço das tarefas com os dois exemplos de `examples/tasks/` (no critério 7, disparados pelo agendador).

## Critérios

Os caminhos são relativos a `packages/daemon/src/`. `E2E` é `phase9b-acceptance.e2e.test.ts`.

| Critério | Teste (arquivo e linha ou `it`) | PRs que o entregaram |
|---|---|---|
| 1. Uma tarefa diária dispara na hora e abre o PR (servidor de código falso) | `E2E:71` ("criterion 1"): nada antes do momento, um disparo no momento (`schedule.fired` com `origin: time` e `lateMs: 0`), o PR `reports/2026-01-01` aberto no servidor falso, a máquina mantida acordada e devolvida, o próximo momento já marcado. Reforço: `scheduler/service.test.ts:131` e `:184` | #485 (agendador, P6), #480 (manter acordada, P4), #479 (passos `code`, `model` e `delivery`, P2), #488 (rotas, P10) |
| 2. Execução perdida com o daemon parado: roda uma vez na volta, dentro da janela; fora dela, pulada e registrada | `E2E:122` (três momentos perdidos: os dois fora da janela de 12 h ficam `missed` com `schedule.skipped` de motivo `missed_window`, o de dentro roda uma vez com `origin: missed`, um PR só) e `E2E:159` (um momento além da janela não roda nada, e o dia seguinte roda na hora). Reforço: `scheduler/service.test.ts:253` | #485 (agendador, P6) |
| 3. Execução sobreposta é pulada e registrada | `E2E:187`: a primeira execução espera uma resposta sem prazo, o momento seguinte vira `skipped` com `schedule.skipped` de motivo `overlap`, só uma execução existe e a máquina é segurada uma vez. Reforço: `scheduler/service.test.ts:382` | #485 (agendador, P6) |
| 4. Com a cota esgotada, a tarefa é adiada até o reset, dentro do atraso máximo | `E2E:227` (adiada com `schedule.deferred`, uma vez só; com a cota de volta roda a mesma linha, com `origin: quota`) e `E2E:275` (reset além de `schedule.quota.max_delay`: `skipped`, `schedule.skipped` de motivo `quota` e o aviso ao dono). Reforço: `scheduler/service.test.ts:439`, `scheduler/quota-gate.test.ts` | #485 (agendador, P6) |
| 5. Decisão do Produtor sem ninguém olhando: espera o prazo e segue com a recomendada; a irreversível só segue com a opção segura | `E2E:300` (no prazo de 30 min a decisão sai `recommended`, `by: timeout`, o PR é aberto) e `E2E:333` (irreversível: `safe_option`, nega, a execução termina `cancelled`, sem PR). Reforço: `workflows/steps/approval-unattended.test.ts` | #481 (decisão sem ninguém olhando, P7) |
| 6. Tarefa criada pelo chat só é salva depois da confirmação do Produtor | `E2E:361` (`POST /v1/schedules` sem `confirm` devolve o rascunho e não grava nada, nem evento; com `confirm: true` salva), `E2E:390` (o caso do MCP, P11: `schedule` com a resposta Cancel não grava nada, nem o evento `schedule.created`; com Save grava, e o evento traz `source: mcp`; `pause_schedule` com Cancel deixa a agenda ativa, e só com Pause ela pausa e deixa de disparar; as perguntas mostram as opções Save/Cancel e Pause/Cancel) e `E2E:509` (a promoção e o `task.define` deixam rascunho; a tarefa e a versão só existem depois do `confirm`). Reforço: `scheduler/tools.test.ts`, `api/routes/schedules.test.ts`, `tasks/service.test.ts` | #488 (rotas, P10), #491 (ferramentas MCP, P11), #484 (tarefas no motor, P8) |
| 7. `daily-headlines` e `daily-consolidation` passam no ensaio, rodam e entregam o artefato (plugin de e-mail falso), com o Diretor dormindo | `E2E:584` (ensaio `done` dos dois, execução até o fim, artefatos entregues pelo e-mail falso, nenhum acordar do Diretor, nenhum julgamento) e `E2E:658` (a parte "pelo agendador", P15b: o `ScheduleManager` salva uma agenda para cada tarefa, sem `rules.scenario`; nada dispara um milissegundo antes; no momento os dois disparam, cada execução tem o id `run-<taskId>-1`, termina `done` com `report.html` e `consolidated.zip` entregues pelo e-mail falso e o PR aberto, e os eventos `schedule.fired`, `task.run.started`, `task.run.finished` e `schedule.run_finished` estão no registro). Reforço: `tasks/examples.test.ts`, `scheduler/task-example.test.ts`, `scheduler/task-target.test.ts` | #487 (exemplos, P13), #479 (P2), #478 (notificador, P3), #484 (P8), #493 (agendador dispara a tarefa, P15b) |
| 8. Um passo `code` que falha acorda o Diretor, que abre a correção da definição | `E2E:766`: a fonte que não responde falha o passo `fetch`, o julgamento `task_step_failed` abre, o Diretor é acordado uma vez, e a resposta `fix_definition` abre um rascunho `1.0.1` sem mudar as versões salvas. Reforço: `tasks/step-failed.test.ts`, `tasks/service.test.ts:700` em diante | #489 (falha de passo, P14), #484 (P8) |
| 9. O caso da tarefa agendada de `daemon-killed.chaos.test.ts` roda e passa | `chaos/daemon-killed.chaos.test.ts:420` (`it.runIf`; "a scheduled task that fell due while the daemon was dead runs once on the next start"). Não é repetido no `E2E`; roda na suíte Chaos (`vitest.chaos.config.ts`) | #489 (P14) |

Os critérios 7 e 8 usam `itWithLauncher`: rodam os scripts dos exemplos como processos reais e só rodam onde o lançador existe.

## Na main

Os workflows que a fase deixa na main para o orquestrador disparar (o Chaos prova o critério 9; os `Dist` são regressão da Fase 10 com a agenda já dentro, **[N]** até o run). Quem os dispara é o orquestrador (`workflow_dispatch`, um por vez, só um PR ou workflow ocupa a CI de cada vez); este passo não disparou nenhum. A coluna "run" é preenchida com o id e o resultado depois de cada disparo.

| Workflow | Arquivo | O que prova na 9b | run |
|---|---|---|---|
| Chaos | `.github/workflows/chaos.yml` | o caso da tarefa agendada com o daemon morto (critério 9) e o resto da suíte Chaos, com o relógio real | [46361718815](https://github.com/asantos43/orchestration-theater/actions/runs/46361718815), success [V] |
| Dist service | `.github/workflows/dist-service.yml` | o serviço de logon real (`systemctl --user`, `launchctl`, `schtasks`) com um id de teste, o que o gatilho do sistema (P9) usa; nunca na máquina do dono | [46362537964](https://github.com/asantos43/orchestration-theater/actions/runs/46362537964), success [V] |
| Dist acceptance | `.github/workflows/dist-acceptance.yml` | a distribuição como uma pessoa a encontra (Fase 10, P12): regressão do pacote com a agenda dentro | [46362785258](https://github.com/asantos43/orchestration-theater/actions/runs/46362785258), success [V] |
| Dist SEA | `.github/workflows/dist-sea.yml` | o executável único (SEA) construído em cada plataforma e o teste de fumaça (regressão) | [46363411004](https://github.com/asantos43/orchestration-theater/actions/runs/46363411004), success [V] |
| Dist MSI | `.github/workflows/dist-msi.yml` | o `.msi` instalado de verdade no runner e removido (regressão) | [46363753635](https://github.com/asantos43/orchestration-theater/actions/runs/46363753635), success [V] |
| Dist install.sh | `.github/workflows/dist-install-sh.yml` | o `install.sh` e o serviço de logon real (regressão) | [46364172205](https://github.com/asantos43/orchestration-theater/actions/runs/46364172205), success [V] |

## O que fica para o roteiro do Windows

Dois itens do critério 1 não se testam com relógio e agente falsos e ficam para o roteiro do Windows (docs/30; `spikes/phase9b/README.md` e `spikes/phase9b/windows-agenda.ps1`, que o dono roda) **[N]** até o dono rodar:

- **a tela bloqueada**: a tarefa dispara e o PR abre com a sessão bloqueada;
- **o Modern Standby**: a máquina é mantida acordada (P4) ou acordada pelo gatilho do sistema (P9) até o fim da execução.

O que os testes cobrem desse critério é a parte do daemon: o pedido de manter acordada é feito e devolvido (`keepAwake.acquire` e `release`), e o gatilho do sistema tem os testes do P9.

## Defeito achado e resolvido: o agendador não disparava uma tarefa [V]

Achado na leitura do código do P15, sem rodar. O `daemon.ts` entregava ao agendador só `workflows.library`, que resolve as definições de `store.workflowDefinitions`, e uma tarefa mora no `TaskStore` (a pasta da tarefa). Além disso, o agendador nomeava a execução `sch-<id>-<momento>`, e o passo `code` só acha a pasta da execução (`OT_RUN_DIR`), o `run.json` e os eventos `task.run.*` pelo nome `run-<taskId>-<n>` (`taskRunFolderOf`, `tasks/service.ts`). Por isso o critério 7 teve um `it.todo` explicado, e não um teste que contornasse a junção.

**Resolvido pelo P15b** (a opção (a) da proposta do P15). O agendador resolve o alvo `task-...` por uma porta pequena (`ScheduledTaskPort`, `scheduler/task-port.ts`), que o `daemon.ts` liga ao `TaskService.run` (`tasks/scheduled.ts`): a execução sai com o id `run-<taskId>-<n>` e o `workflow_run` da linha de `schedule_runs` guarda esse id. A janela, a execução perdida, a sobreposição, a cota, os limites, o keep-awake e os eventos `schedule.*` valem como antes. Alvo que não é tarefa continua na biblioteca. O `ScheduleManager.create` aceita uma tarefa como alvo, confere que ela existe e tem uma versão confirmada, e `rules.scenario` deixa de ser exigido para ela. O `E2E:658` é o teste que o `it.todo` esperava.

Limite que fica **[N]**: o id da execução de uma tarefa só se conhece depois do início; se o daemon cair entre a alocação da execução e o registro dela na linha, a linha fica `fired` sem execução e a varredura a fecha como `failed`. Também não há `Conflict` por momento repetido para tarefas (o id não é determinístico).

## Escolhas deste passo

Todas [proposta]:

- Os workflows dos critérios 1 a 5 são de uma biblioteca do teste (`daily-report`, `held-report`, `gated-publish`), com um passo `call_tool` que abre o PR no servidor falso; o motor e o agendador são os de produção.
- O ajudante `phase9b-acceptance.test-support.ts` monta o agendador, o motor, a porta da cota e o notificador falsos sobre o mesmo `makeRig` das rotas da agenda (`api/routes/schedules.test-support.ts`, acrescentado de opções, sem mudar o que existia) e o `exampleHarness` (acrescentado da opção `director`).
- O critério 6 tem três partes: a rota, as ferramentas MCP da agenda (`schedule` e `pause_schedule`, sobre o mesmo `ScheduleManager` da rota) e o serviço das tarefas.
