# 30. Plano da Fase 9b

Versão 1, de 2026-11-29. Este documento divide em passos a Fase 9b da [arquitetura](framework-ideas/arquitetura.md): §10, "Fase 9b — Agendador e tarefas"; §5.15, "Agendador"; e §5.20, a tarefa. As regras e os padrões do agendador estão no [docs/10](10-TAREFAS-GERAIS-E-AGENDAMENTO.md). O formato segue o do [docs/28](28-PLANO-DA-FASE-11C.md).

A Fase 11c terminou (N353). Ao abrir a próxima fase, o dono decidiu que a 9b vem antes da 10b, como fase própria (N354), porque o aceite da 10b roda uma tarefa agendada. A medição da 10b (P1 do [docs/31](31-PLANO-DA-FASE-10B.md)) corre em paralelo com esta fase.

Pela autorização do dono de 2026-11-29 ("Pode seguir com as proximas fases com a dispensa de OK para merge."; N354), os PRs desta fase mesclam com a CI verde e por squash, sem o ok do dono em cada PR.

**Regra central da fase:** uma tarefa é um workflow do motor que já existe (Fase 11b), com passos e gatilhos novos. Não há um segundo motor. O agendador só decide **quando** um workflow roda e com que regras (janela, sobreposição, cota, decisão sem ninguém olhando). O Diretor dorme durante a execução e só acorda quando um passo pede julgamento ou falha.

## Decisões do plano (2026-11-29)

Foram tomadas pelo dono por múltipla escolha, todas iguais à recomendação. Estão registradas no [docs/13](13-DECISOES-EM-ABERTO.md) (N356 a N363) e na §12 da arquitetura (item 40).

| D | N | Decisão |
|---|---|---|
| D1 | N356 | **As tarefas rodam no motor de workflows** (Fase 11b). O `task.run` da §5.20 deixa de ser um motor próprio. Entram: os tipos de passo `code`, `model` e `delivery`; os gatilhos `schedule.*` (uma vez, cron, intervalo, após o reset da cota); uma pasta por execução; o `run_task`; e a promoção de chat para tarefa. O texto da §5.20 muda para dizer isso. |
| D2 | N357 | **O croner é a biblioteca de cron**, com fuso explícito. É dependência nova: a licença é conferida no P1, antes de entrar. |
| D3 | N358 | **Um despertador só no sistema operacional**, rolante: ele aponta para o próximo disparo de qualquer tarefa e é regravado a cada mudança. O gatilho chama `ot run`. É a chave `schedule.os_trigger` (`next_due`, padrão; `per_task`, um gatilho por tarefa; `off`). |
| D4 | N359 | **O aceite roda na CI**, com o `fake-agent`, o `FakeClock`, um code host falso, um plugin de e-mail falso e os dois exemplos em `examples/`. O dono roda um roteiro curto no Windows, para a tela bloqueada e o Modern Standby. |
| D5 | N360 | **Uma fase só, em ondas**: 16 passos em 4 ondas. |
| D6 | N361 | **Manter a máquina acordada pelos comandos do sistema:** `systemd-inhibit` no Linux, `caffeinate` no macOS e `SetThreadExecutionState` (por PowerShell) no Windows. É a chave `schedule.keep_awake` (`while_running`, padrão; `off`). |
| D7 | N362 | **Quem não responde segue a regra que já existe.** A `chat.unanswered` (declarada em `rule-keys.ts` e sem uso) passa a valer para o `ask_producer` e para as aprovações das tarefas. Nas tarefas agendadas, valem os padrões da N13 e da N30 em `schedule.unattended_decision.*`, com override por tarefa. Uma decisão irreversível só segue com a opção segura. |
| D8 | N363 | **A Agenda é uma aba própria da TUI, na F9.** O registro de abas já reserva o lugar. |

Da 10b (D7 do docs/31, N355): **a porta oficial `Notifier` e os eventos `notification.*`** entram nesta fase (P3), e a 10b só os usa.

## Como usar

Cada passo é uma branch e um PR, a partir da main, com arquivos próprios. Os agentes de código rodam com `model: sonnet` e `effort: high`, até 5 ao mesmo tempo, sem vitest local: rodam `tsc` e eslint/prettier nos arquivos tocados, fazem push da branch sem PR e leem a CI leve (`Agent CI`). Só um PR roda a CI completa por vez. As ondas começam sem pedir ok; as escolhas marcadas **[proposta]** que mudarem o comportamento vão ao dono por múltipla escolha.

## Ponto de partida

Lido no código em 2026-11-29 [V]:
- **Motor de workflows.** Os tipos de passo (`packages/daemon/src/workflows/steps/step-types.ts`) são `call_tool`, `wait_event`, `branch`, `approval` (com prazo e `on_timeout: stop|reject`), `notify`, `agent`, os passos da peça, `validate_bundle` e `deliver_bundle`. Não há `code`, `model` nem `delivery`.
- **Gatilhos.** Só `event` e os `code_host.*`. Não há rota para rodar um workflow à mão nem `ot flow run`.
- **Concorrência.** Por vínculo, com `onBusy: queue|skip|replace`.
- **Orçamento.** Por vínculo, em US$ por período. Os `limits.budget_usd`, `max_duration` e `max_steps` da definição são validados, mas não aplicados.
- **Restos da tarefa.** O `SCENARIO_TYPE_IDS` tem `task`, com os fluxos `task.define` e `task.run`, mas o `run_task` e a promoção não têm handler, e o ponto de julgamento `task_step_failed` é declarado e não usado.
- **`chat.unanswered`.** Declarada em `packages/core/src/registries/rule-keys.ts`, sem ninguém que a leia.
- **Cota.** O `WakeupManager` (`packages/daemon/src/quota/wakeups.ts`) tem o gancho `scheduled_tasks`, que nunca recebe `setHook`, e o `osTriggerId` nunca é preenchido.
- **Relógio.** O `FakeClock` está em `packages/core/src/testing/fake-clock.ts`. O fuso é tratado à mão sobre o `Intl` (`packages/core/src/directives/validity.ts`).
- **Dependências.** Não há croner nem outra biblioteca de cron.
- **TUI.** O registro de abas (`packages/client/src/ui/default-registry.ts`) usa da F5 à F8. A F9 está livre, e o lugar da Agenda já está reservado.
- **Exemplos.** O `daily-headlines` e o `daily-consolidation` estão descritos no docs/10, mas nada existe em `examples/`.
- **Caos.** O caso de tarefa agendada em `packages/daemon/src/daemon-killed.chaos.test.ts` está pulado (`SCHEDULED_TASKS_EXIST = false`).
- **Serviço e cofre:** ver o "Ponto de partida" do [docs/31](31-PLANO-DA-FASE-10B.md). Nesta fase, o gatilho do sistema operacional só precisa rodar com o usuário conectado; sem login é a 10b.

## Dependências novas

| Pacote | Uso | Licença | Passo |
|---|---|---|---|
| `croner` | Expressões cron com fuso e o próximo disparo (D2) | MIT **[S: npm e repositório do projeto; a conferir no P1]** | P1 |

Nenhuma outra. Os comandos de manter acordada (D6) e os agendadores do sistema são do próprio sistema operacional.

## Passos

| Passo | Título | Onda | Depende de | Estado |
|---|---|---|---|---|
| P0 | Plano e decisões (este documento, versão 1) | — | nada | feito (este PR) |
| P1 | Agenda no store: tabelas `schedules` e `schedule_runs`, o croner e o cálculo do próximo disparo | A | P0 | feito (#477) |
| P2 | Passos `code`, `model` e `delivery` no motor | A | P0 | feito (#479) |
| P3 | Porta `Notifier` e eventos `notification.*`: chat, sistema operacional e plugin | A | P0 | feito (#478) |
| P4 | Manter acordada (D6) | A | P0 | feito (#480) |
| P5 | Os limites da definição aplicados: `budget_usd`, `max_duration` e `max_steps` | A | P0 | feito (#483) |
| P6 | O agendador: gatilhos `schedule.*`, janela, execução perdida, sobreposição e cota | B | P1 | feito (#485) |
| P7 | Decisão sem ninguém olhando (D7) | B | P0 | feito (#481) |
| P8 | Tarefas no motor: definição versionada, pasta por execução, `task.define`, `run_task` e promoção | B | P2 | feito (#484) |
| P9 | Gatilho do sistema operacional (D3) e `ot run` | B | P1 | feito (#482) |
| P10 | API e CLI: as rotas da agenda e `ot schedule …` | C | P6, P8 | feito (#488) |
| P11 | Ferramentas MCP do Diretor: `schedule`, `list_schedules` e `pause_schedule` | C | P6, P8 | feito (#491) |
| P12 | Aba Agenda na TUI, F9 (D8) | C | P10 | feito (#490) |
| P13 | Os dois exemplos em `examples/tasks/`, com o code host e o plugin de e-mail falsos | C | P2, P3, P8 | feito (#487) |
| P14 | Falha de passo de código acorda o Diretor (`task_step_failed`) e o caso do caos | D | P6, P8 | feito (#489) |
| P15 | Testes do aceite com o `FakeClock` | D | P6 a P14 | feito (#492) |
| P15b | O agendador dispara uma tarefa pelo caminho do `run_task` | D | P6, P8 | feito (#493) |
| P16 | Aceite da fase e fechamento, com o roteiro do Windows | D | P15 | feito (este PR) |
| P17 | Os nomes da §5.15 em `schedule.unattended_decision.mode` (`recommended` vira `wait_then_recommended`, N365) | D | P16 | feito (este PR) |

Na onda A, os cinco passos correm juntos (arquivos próprios). Na B, o P6 e o P9 dividem o store da agenda: o P9 só lê o próximo disparo pela interface do P1. Na C, o P12 espera as rotas do P10.

## Critério de aceite

O da arquitetura (§10, Fase 9b), na CI (D4), com o `fake-agent` e o `FakeClock`:
1. uma tarefa diária dispara no horário e abre o PR (code host falso). A tela bloqueada e o Modern Standby ficam no roteiro do Windows;
2. a execução perdida com o daemon parado roda uma vez ao voltar, dentro da janela, e é pulada e registrada fora dela;
3. a execução sobreposta é pulada e registrada;
4. com a cota esgotada, a tarefa é adiada até o reset, dentro do prazo máximo;
5. uma decisão do Produtor sem ninguém olhando espera o prazo e segue com a recomendada; numa decisão irreversível, segue só com a opção segura;
6. a tarefa criada pelo chat só é salva depois da confirmação do Produtor;
7. o `daily-headlines` e o `daily-consolidation` passam no ensaio, rodam pelo agendador e entregam o artefato (plugin de e-mail falso), com o Diretor adormecido durante a execução;
8. um passo de código que falha acorda o Diretor, que abre a correção da definição;
9. o caso de tarefa agendada do `daemon-killed.chaos.test.ts` roda e passa.

## Chaves de configuração

Todas **[proposta]**, salvo as que as decisões e o docs/10 já fixaram. O padrão vem primeiro.

| Chave | Modos ou valores (padrão primeiro) | Passo | Origem |
|---|---|---|---|
| `schedule.preset` | `balanced`, `conservative`, `relaxed` | P6 | N13 |
| `schedule.missed.window` | 12 h (pelo preset) | P6 | N13 |
| `schedule.missed.mode` | `run_once`, `skip`, `run_all` | P6 | [proposta] (`run_once` é a N13) |
| `schedule.overlap` | `skip`, `queue`, `replace` (o `onBusy` do vínculo) | P6 | N13 |
| `schedule.quota.max_delay` | 6 h (pelo preset) | P6 | N13 |
| `schedule.unattended_decision.mode` | `wait_then_recommended`, `pause_notify` | P7, P17 | N30, N365 |
| `schedule.unattended_decision.wait_for` | 1 h (pelo preset) | P7 | N30 |
| `schedule.unattended_decision.irreversible` | `safe_option`, `pause_notify` | P7 | [proposta] (`safe_option` é a N30) |
| `schedule.budget.max_duration` e `schedule.budget.usd` | 1 h e US$ 5 (pelo preset) | P5 | N13 |
| `schedule.os_trigger` | `next_due`, `per_task`, `off` | P9 | D3 |
| `schedule.keep_awake` | `while_running`, `off` | P4 | D6 |
| `notification.channels` | `chat`, `os`, `plugin` (todos ligados) | P3 | [proposta] |
| `notification.os` | `when_graphical`, `always`, `off` | P3 | [proposta] |
| `tasks.definition_versions` | `all`, `last_n` | P8 | §5.20 |
| `tasks.runs` | 30 inteiras; das antigas, o artefato e o registro | P8 | §5.20 |
| `chat.unanswered` | a que já existe | P7 | D7 |

Todas valem globalmente e por tarefa, como as regras do docs/10.

## Eventos

**[proposta]**, no catálogo do protocolo:
- `schedule.created`, `schedule.updated`, `schedule.paused`, `schedule.resumed` e `schedule.deleted`;
- `schedule.fired`, `schedule.skipped` (com `reason`: `overlap`, `missed_window`, `quota`, `paused`), `schedule.deferred` (cota) e `schedule.missed`;
- `schedule.run_started`, `schedule.run_finished` e `schedule.run_failed`;
- `schedule.os_trigger_set` e `schedule.os_trigger_failed` (com o sistema e o erro);
- `schedule.keep_awake_started`, `schedule.keep_awake_released` e `schedule.keep_awake_failed`;
- `decision.unattended` (prazo vencido, com a opção escolhida e se era a segura);
- `notification.sent` e `notification.failed`, por canal;
- `limits.exceeded`, com o limite (`budget_usd`, `max_duration`, `max_steps`).

Toda situação que hoje só iria ao log (gatilho que não grava, pedido de manter acordada recusado, canal de notificação fora) gera um desses eventos.

## Detalhe dos passos

### P1. Agenda no store

**Arquivos:** a migração e o repositório de `schedules` e `schedule_runs` no store do daemon; `packages/core/src/schedule/` (novo) com os tipos e o cálculo do próximo disparo; o `croner` no `package.json` do pacote que o usa.

**Faz:** os quatro tipos (uma vez, cron com fuso explícito, intervalo a partir do fim da anterior, após o reset da cota, que lê o `resetsAt` das sondas); o próximo disparo gravado no SQLite e recalculado a cada execução e a cada mudança; o relógio sempre injetado (`Clock`), para o `FakeClock`. **Antes de instalar o croner, o passo confere a licença** no `package.json` publicado e no repositório, e registra a fonte e a data.

**Testes:** o próximo disparo com o `FakeClock` na troca de horário de verão de outro fuso (São Paulo não tem desde 2019), no fim do mês e no intervalo.

### P2. Passos `code`, `model` e `delivery`

**Arquivos:** `packages/daemon/src/workflows/steps/` (os três tipos novos) e o schema da definição.

**Faz:** o `code` roda um script da pasta da tarefa sob o lançador e o sandbox, sem modelo, com chave de idempotência; o `model` é uma chamada com entrada e saída validadas por schema, com o papel escolhendo o Executor; o `delivery` envia o artefato por ferramenta de plugin ou pelo `Notifier` (P3), com destinatário fixo na definição. **[proposta]**: enquanto o P3 não estiver na main, o `delivery` aceita só a ferramenta de plugin.

### P3. Porta `Notifier` e eventos `notification.*`

**Arquivos:** a porta em `packages/core/src/ports/`, o adaptador do chat, o do sistema operacional (`notify-send`, `osascript`, toast do Windows, só com sessão gráfica) e o de plugin (entrega aos plugins que declaram a capacidade `notification`).

**Faz:** notifica quando a tarefa termina, falha, pausa ou pede decisão (docs/10). Sempre no chat e como evento; os outros canais pela chave. Sem sessão gráfica, o canal do sistema é pulado com `notification.failed` e `reason: no_session`, sem erro.

### P4. Manter acordada

**Arquivos:** uma porta `KeepAwake` e os três adaptadores, no daemon.

**Faz:** segura a máquina acordada só enquanto um workflow agendado roda e solta no fim, também em falha e no cancelamento. Linux: `systemd-inhibit --what=sleep` com um processo filho; macOS: `caffeinate -i -w <pid>`; Windows: `SetThreadExecutionState` por um PowerShell filho. Os testes usam um adaptador falso; o comando real roda só na CI, nos três runners, sem instalar nada.

### P5. Os limites da definição

**Arquivos:** o executor do motor de workflows.

**Faz:** aplica `limits.budget_usd`, `max_duration` e `max_steps`, que hoje só são validados. Ao passar de um, a execução para com `limits.exceeded` e notifica. O orçamento por vínculo continua como está.

### P6. O agendador

**Arquivos:** `packages/daemon/src/schedule/` (novo): o laço do agendador, os gatilhos `schedule.*` do motor e o gancho `scheduled_tasks` no `WakeupManager`.

**Faz:** dispara o workflow no horário; aplica a regra de execução perdida (janela), a de sobreposição (reusa o `onBusy`) e a de cota (adia até o reset, dentro do prazo máximo, e depois pula e notifica); grava cada execução em `schedule_runs`. Na subida do daemon, a reconciliação confere o que ficou perdido.

### P7. Decisão sem ninguém olhando

**Arquivos:** o leitor de `chat.unanswered` e o das aprovações do motor.

**Faz:** quando o prazo vence, o `ask_producer` e a aprovação de uma tarefa seguem com a opção recomendada (ou pausam e notificam, pelo modo). Uma decisão marcada como irreversível só segue com a opção segura, que a pergunta tem de declarar; sem ela, pausa e notifica. O `on_timeout` do passo `approval` passa a aceitar `recommended`. Sai `decision.unattended`.

### P8. Tarefas no motor

**Arquivos:** os fluxos `task.define` e `task.run` sobre o motor, a pasta da tarefa (`scenarios/<id>/`), a pasta por execução (`scenarios/<id>/runs/<n>/`) e os handlers `run_task` e de promoção.

**Faz:** a definição versionada e validada por schema; o `task.define` com o ensaio (a peça curta da §5.20); o `task.run`, que agora é um workflow do motor; a retomada do último passo concluído; a promoção de um chat para tarefa, com a definição salva só depois da confirmação do Produtor. Muda o texto da §5.20 (D1).

### P9. Gatilho do sistema operacional

**Arquivos:** uma porta `OsTrigger` e os três adaptadores (timer do `systemd --user`, Agendador de Tarefas com "despertar o computador", launchd), o comando `ot run` e o preenchimento do `osTriggerId`.

**Faz:** com `next_due`, mantém um gatilho só, regravado a cada mudança do próximo disparo; com `per_task`, um por tarefa; com `off`, nenhum. O `ot run` (sem argumento: o que estiver vencido; com `<task>`: aquela) acorda o daemon, ou o sobe se ele não estiver de pé. Os testes usam um adaptador falso; o gatilho real só no `dist-service.yml` da CI, num id de teste, nunca na máquina do dono. O gatilho roda com o usuário conectado; sem login é a 10b.

### P10. API e CLI

**Faz:** as rotas da agenda (criar, listar, pausar, retomar, apagar e rodar agora), sempre com confirmação explícita ao criar; `ot schedule add|list|pause|resume|rm|run` e `ot run`.

### P11. Ferramentas MCP do Diretor

**Faz:** `schedule` (o Diretor monta um rascunho e o Produtor confirma antes de salvar), `list_schedules` e `pause_schedule`, com o papel do Diretor.

### P12. Aba Agenda

**Faz:** a aba na F9, com a lista das tarefas, o próximo disparo, a última execução, as ações de pausar, retomar e rodar agora, e o histórico de `schedule_runs`. Teste num terminal real, como o da aba Bundles.

**Resultado (2026-11-30):** a aba `agenda` (F9, `packages/tui/src/agenda/`) lista as tarefas com o estado, o próximo disparo e a última execução, mostra o detalhe e o histórico da selecionada, e pausa, retoma e roda agora (pausar e rodar agora pedem confirmação, retomar não). Os testes foram escritos (modelo, componente com API falsa, integração com o daemon real em en e pt-BR, e2e em terminal real no job `tui-terminal`); a execução local não foi feita, a prova é a CI. [N]
- **Rota nova, só de leitura** [proposta]: o P10 não tinha como ler o histórico, então entrou `GET /v1/schedules/:scheduleId/runs` (mais nova primeiro, paginada), com `listScheduleRuns` no cliente tipado e o `docs/reference/api-routes.json` regenerado. O `ScheduleManager` não foi tocado. [V]
- **Chaves** [proposta]: `ui.agenda.historyRows` (padrão 10, de 1 a 100) e `ui.agenda.confirm` (`ask` ou `direct`, padrão `ask`). As teclas da aba (`K`/`J`, `P`, `E`, `N`, `R`) também são proposta.
- **"Última execução"**: a lista da API não traz esse campo, então a aba lê a execução mais nova de cada tarefa (`runs(id, 1)`).
- **Atualização**: eventos `schedule.*` disparam uma leitura nova com 30 ms de pausa, e `R` lê quando se quer.
- **Teste sem workflow real**: o "rodar agora" é feito numa tarefa pausada, o que só grava o momento como `skipped` no histórico.

### P13. Os dois exemplos

**Arquivos:** `examples/tasks/daily-headlines/` e `examples/tasks/daily-consolidation/`, mais um code host falso e um plugin de e-mail falso nos ajudantes de teste.

**Faz:** as manchetes (buscar, resumir, montar o relatório e abrir o PR) e a consolidação do dono (baixar, descomprimir, extrair, montar a planilha e enviar), como no docs/10. Nos testes, nenhuma rede externa: as fontes são arquivos locais servidos pelo teste.

### P14. Falha de passo de código e caos

**Faz:** um passo `code` que falha usa o ponto de julgamento `task_step_failed`, acorda o Diretor e abre um `task.define` sobre a versão atual. Liga o caso pulado do `daemon-killed.chaos.test.ts`.

### P15. Testes do aceite

**Faz:** um teste por critério, com o `FakeClock`, o `fake-agent` e os exemplos do P13. Um levantamento só de leitura cruza os critérios com os testes, como o do P17b da 11c.

### P15b. O agendador dispara uma tarefa

**Defeito achado pelo P15** [V]: o `daemon.ts` entregava ao agendador só a biblioteca de workflows (`workflows.library`), e uma tarefa mora no `TaskStore`; além disso, o agendador nomeava a execução `sch-<id>-<momento>`, e o passo `code` só acha a pasta da execução pelo nome `run-<taskId>-<n>`. Uma agenda com alvo `task-...` não disparava a tarefa.

**Correção** [proposta]: uma porta pequena, `ScheduledTaskPort` (`scheduler/task-port.ts`), que o `daemon.ts` liga ao `TaskService.run` (`tasks/scheduled.ts`). O alvo `task-...` inicia pelo caminho do `run_task`, com o id `run-<tarefa>-<n>`, que o `workflow_run` da linha de `schedule_runs` guarda. Janela, execução perdida, sobreposição, cota, limites, manter acordada e eventos `schedule.*` valem como antes; alvo que não é tarefa continua na biblioteca. O `ScheduleManager.create` confere que a tarefa existe e tem versão confirmada, e `rules.scenario` deixa de ser exigido para ela. Limite que fica [N]: se o daemon cair entre a alocação da execução e o registro na linha, a linha fica `fired` sem execução e a varredura a fecha como `failed`.

### P16. Aceite e fechamento

**Faz:** a tabela critério × teste × PR, os Chaos e os `Dist` na main por `workflow_dispatch`, um por vez, e o roteiro curto do Windows para o dono: uma tarefa de teste num perfil de teste que dispara com a tela bloqueada e outra com o Modern Standby, com o resultado lido pela aba Agenda.

## Riscos

Este plano acrescenta seis **[proposta]**:
- **R1. Mudar o `task.run` para o motor de workflows** mexe na §5.20 e no que a 11b testou. Mitigação: o P8 migra os restos (`SCENARIO_TYPE_IDS`, `task_step_failed`) no mesmo PR, e a suíte inteira verde é condição de merge.
- **R2. O despertador único (D3) perde um disparo** se for regravado fora de hora. Mitigação: a reconciliação na subida (P6) roda o que estiver vencido, e o modo `per_task` fica como saída.
- **R3. Acordar a máquina pode exigir administrador** (`pmset` no macOS, "despertar o computador" no Windows sem a política de energia) **[N]**. Mitigação: sem permissão, o gatilho funciona sem acordar e sai `schedule.os_trigger_failed`; a escolha vai ao dono se a CI mostrar que é preciso.
- **R4. O Modern Standby do Windows estrangula o processo** mesmo com `SetThreadExecutionState` **[N]**. Mitigação: o roteiro do Windows (D4) mede; o que não for provado fica [N].
- **R5. A decisão irreversível sem opção segura declarada** pode travar uma tarefa. Mitigação: sem a opção segura, pausa e notifica; o `task.define` exige a opção segura nas aprovações irreversíveis.
- **R6. O teste com relógio simulado esconde corridas reais.** Mitigação: o caso do caos (P14) e os Chaos da main rodam com o relógio real.
