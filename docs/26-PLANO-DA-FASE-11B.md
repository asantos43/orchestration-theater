# 26. Plano da Fase 11b

Versão 1, de 2026-11-25. Este documento divide em passos a Fase 11b da [arquitetura](framework-ideas/arquitetura.md) (§10, "Fase 11b — Motor de workflows"). O desenho do motor está no [docs/24](24-DESENHO-DO-MOTOR-DE-WORKFLOWS.md), com as decisões N291 a N298. A conversa entre Executores vem da N308, e a supervisão do Diretor vem da N309. O formato segue o do [docs/23](23-PLANO-DA-FASE-11.md).

A Fase 11 terminou: os passos P0 a P13 do docs/23 estão na main [V: `git log`, PRs #342 a #357]. Pela N319, os PRs desta fase mesclam com a CI verde e por squash, sem o ok do dono em cada PR. O PR deste plano também.

**Regra central da fase:** a peça deixa de ser uma máquina escrita à mão e vira uma definição entre outras.
- Tudo o que vale para a peça de hoje passa a valer para qualquer workflow: os efeitos no journal, os invariantes de caos I1 a I8 e a aprovação antes do que é público.
- Isso é conferido por teste, e não só pela leitura do código.

## Decisões do plano (2026-11-25)

Foram tomadas pelo dono por múltipla escolha, todas iguais à recomendação. Estão registradas no [docs/13](13-DECISOES-EM-ABERTO.md) e na §12 da arquitetura (item 38).

| D | N | Decisão |
|---|---|---|
| D1 | N310 | **A v1 fica onde está:** depois da 11c e antes da 10b, quando o dono autorizar o release. O plano não trata de release. Como nunca houve release, não há usuário com dado a migrar, e isso não pesa nas escolhas desta fase. |
| D2 | N311 | **Sem migração da peça 1.x.** A `play` 2.0 substitui a máquina escrita à mão de uma vez, e a máquina antiga sai do código no mesmo passo. Um snapshot 1.x (só de desenvolvimento) é recusado com aviso e evento. O mecanismo da N295 entra mesmo assim (versão de nascimento, migração em ponto seguro) e é testado com uma 2.0 → 2.1 de teste. |
| D3 | N312 | **Da Fase 9b, só o mínimo.** Esta fase traz um laço de sondagem sobre os `wakeups` que já existem, sem acordar a máquina e sem tarefas. A 9b completa (cron, gatilho do sistema, aba Agenda, `schedule`) continua fase própria e reaproveita esse laço. |
| D4 | N313 | **Porta própria `IssueTracker`** para issue, comentário e rótulo. O adaptador do GitHub implementa as duas portas. As issues podem viver num lugar diferente do código. |
| D5 | N314 | **Assinatura SSHSIG**, o mesmo formato do `install.sh` (N288), conferida com `ssh-keygen -Y verify`. Há uma lista de chaves confiáveis por usuário (`workflows.packages.trusted_keys`). Um pacote sem assinatura só instala com confirmação, no modo padrão. |
| D6 | N315 | **Eventos de plugin como gatilho só com três condições:** o plugin está instalado e ativo, o manifesto declara o evento como gatilho e o vínculo pede o evento pelo nome (`workflows.triggers.plugin_events`, padrão `declared`). |
| D7 | N316 | **O aceite tem as três partes:** os workflows prontos e o pacote; o caos e a N295; a conversa e a supervisão (seção "Critério de aceite"). |
| D8 | N317 | **Ordem da conversa:** primeiro o mural, depois a supervisão e por fim o `ask_director`, em série, porque os três mexem no servidor MCP. **O aviso chega ao Ator na próxima resposta MCP** (`supervision.delivery: tool_reply`); o `redirect` cancela e relança com o aviso no prompt. |
| D9 | N318 | **O motor fica num pacote novo, `@otheater/workflows`.** Ele é código puro (schema, linguagem de condição, compilador, validador), para que o daemon, a CLI e o editor da TUI usem o mesmo validador. O runtime e os tipos de passo ficam no daemon. **Ondas:** o motor e a conversa andam em paralelo desde a onda 1. |
| D10 | N319 | **O merge com a CI verde, sem pedir,** vale também para as Fases 11b e 11c (dono, 2026-11-25: "Sim, vale para a 11b e a 11c"). |

## Como usar

- Cada passo tem uma branch e um PR, com o título "Fase 11b: ...".
  - A branch parte da main, sem branch sobre branch. O passo que depende de outro só começa depois do merge dele.
  - O PR que conclui um passo muda o estado dele na tabela e preenche o "Como ficou".
- O merge é feito pelo `merge-pr.sh`, com squash, depois da CI verde. Vale a CI do próprio head ou a de uma rodada verde da mesma árvore (`ci-tree.sh`). Nunca se usa `gh pr merge --auto`. **Só um PR roda a CI por vez.**
- Todo passo exige, além do aceite próprio, `build`, `lint`, `format:check`, `test`, `verify` e `deps` verdes.
- O que está marcado **[proposta]** é detalhe deste plano, ainda sem decisão do dono. Todo padrão novo vira uma chave de configuração, com um padrão e os seus modos (seção "Chaves de configuração").
- Toda situação que só iria ao log (aviso, desvio, falha que degrada) também gera um evento no protocolo (seção "Eventos").
- Marcas de confiança:
  - **[V]** verificado nesta máquina, lendo o código ou rodando;
  - **[S]** fonte secundária (documentação, arquitetura), com a data;
  - **[N]** não confirmado; o passo que usa a informação tem de medir.
- Paralelismo:
  - no máximo três agentes de código ao mesmo tempo, e no máximo dois com a suíte completa;
  - dois passos nunca mexem nos mesmos arquivos. As exceções são as das fases anteriores, e em cada uma o passo acrescenta só o seu bloco:
    - o `DaemonConfigSchema` (`daemon/src/config.ts`);
    - o catálogo de eventos;
    - o registro de ferramentas (`core/src/registries/tools.ts`);
    - o `compose.ts`;
    - a tabela de estado deste documento.
- **Nada real roda nos testes (N57).** Os clientes são o `fake-agent`. O GitHub é o code host falso com diário e o `IssueTracker` falso. Os pacotes git são repositórios locais em pasta temporária, e as chaves SSH de teste são geradas no teste e não ficam no repositório. As rodadas reais ficam no nível manual do dono.
- **Nenhuma dependência nova sem decisão do dono.** O caminho recomendado não traz nenhuma (seção "Dependências novas").

## Ponto de partida

Conferido no código em 2026-11-25, no commit `7ef3805` (a main depois do PR #357) **[V]**. Os caminhos são relativos a `packages/`, salvo indicação.

- **A máquina da peça:** `daemon/src/pipeline/machine.ts`, com 1.206 linhas, é XState v5 (`xstate` 5.33.3 no `daemon/package.json`) escrito à mão.
  - Os estados são NEED, PLANNING, CLARIFYING, REVIEWING_PLAN, SCRIPTING, REVIEWING_SCRIPT, EXECUTING, INTEGRATING, CRITIQUING, DECIDING, DELIVERING, AWAITING_PRODUCER, DONE e CANCELLED (docs/24, §2).
  - Os arquivos vizinhos são `runner.ts` (570 linhas), `context.ts`, `effects.ts` (`STAGE_ROLES`), `events.ts` (`PLAY_EVENT_DEFINITIONS`), `judgment.ts` e `definitions.ts` (`PLAY_FLOW_ID`, `PLAY_FLOW_VERSION`).
  - Os testes da máquina são `machine.test.ts` (511 linhas), `runner.test.ts` (881), `flow-machine.test.ts`, `menu.test.ts` e `merge-conflicts.test.ts`, além dos e2e de `daemon/src/orchestration/*-e2e.test.ts`.
- **O vínculo com o registro de fluxos:** `pipeline/flows.ts` tem o `assertPlayFlowLinked`, que confere a mesma versão, os papéis e os eventos registrados. Os fluxos por configuração ficam em `daemon/src/flows-config.ts`: a chave `flows.<id>` só liga ou desliga `plan_review` e `critique` (N243), e `scenario.flow` aceita `play` ou uma chave de `flows`.
- **As ferramentas MCP:** ficam em `core/src/registries/tools.ts`, por papel.
  - O Diretor tem `next_action`, `status`, `decide`, `pause`, `resume`, `cancel_actor`, `ask_producer`, `open_pr`, `schedule`, `list_schedules`, `pause_schedule`, as `*_directive` e `promote`.
  - Os papéis comuns têm `read_contract`, `read_decision`, `read_indication`, `read_attachment` e `submit`.
  - O Ator tem `run_tests`, `install_deps`, `git_commit`, `restricted_shell` e `http_get`.
  - As ferramentas de leitura (`read_blackboard`, `read_contract`, `read_decision`) estão em `daemon/src/mcp/read-tools.ts`. O servidor está em `daemon/src/mcp/server.ts`, e o `submit*` é embutido (`mcp/submit.ts`). O `ask_producer` tem tratamento próprio no servidor (`mcp/ask-producer.ts`, modos `choices|choices_strict|free`).
  - **Não há** ferramenta para um Ator deixar recado ou perguntar ao Diretor; a única saída do Ator é o `submit`.
- **O blackboard:** a porta é `core/src/ports/blackboard.ts`. Ela guarda chave, versão e valor JSON por `playId`, e uma versão nunca é sobrescrita. As chaves são definidas em `core/src/blackboard-keys.ts`. É a base natural do mural (N308).
- **As ferramentas da agenda** (`schedule`, `list_schedules`, `pause_schedule`) estão registradas para o Diretor, mas **não têm** agendador por trás: a Fase 9b não está no código (N285). O que acorda o daemon no tempo são os `wakeups` (`core/src/ports/wakeups.ts`, `daemon/src/quota/wakeups.ts`) e a agenda do backup (`daemon/src/recovery/schedule.ts`).
- **O code host:** a porta `core/src/ports/code-host.ts` (contrato `0.1.0`) só tem push, PR (abrir, achar) e merge de branch. **Não há** issue, comentário, rótulo nem log de CI. A ligação em produção é `adapters.code_host` (Fase 11, P13, N289).
- **As portas em `core/src/ports`:** não há `IssueTracker` nem `OsScheduler` [V: `ls`].
- **As suítes de conformidade** ficam em `sdk/src/conformance` (há uma de `CodeHost`). O guia de quem escreve adaptador é o [docs/25](25-GUIA-DE-ADAPTADORES-E-PLUGINS.md).
- **A assinatura:** o `install.sh` confere SSHSIG com `ssh-keygen -Y verify` (N288) [S: docs/21 e docs/13, N288; o script não foi relido neste plano].
- **O harness de caos da Fase 11:** `daemon/src/chaos/`, com `faults.inject`, pontos de queda nomeados, censo de processos e os invariantes I1 a I8 (docs/23) [V: pasta].

## Dependências novas

**Nenhuma no caminho recomendado [proposta]:**
- o YAML já é lido pelo daemon (o `flows.<id>` é YAML);
- o XState já é dependência;
- a conferência de SSHSIG usa o `ssh-keygen` do sistema, como o `install.sh`. Se ele não estiver no `PATH`, um pacote assinado instala só com confirmação, no modo `verify_if_present`, ou é recusado, no modo `require`;
- os pacotes git usam o `git` que o adaptador `vcs-git` já chama.

O `@otheater/workflows` é pacote novo do monorepo, não dependência de fora. Ele depende só de `zod`, que já é usado, e de `@otheater/core`.

## Passos

| Passo | Título | Depende de | Pode correr junto com | Estado |
|---|---|---|---|---|
| P0 | Plano e decisões (este documento) | nada | todos os que dependem só dele | feito (este PR) |
| P1 | `@otheater/workflows`: schema da definição, linguagem de condição, compilador para XState, validador e hash | P0 | P7, P13 | feito (#359) |
| P2 | Runtime do motor no daemon e tipos de passo genéricos (`call_tool`, `wait_event`, `branch`, `approval`, `notify`) | P1 | P5, P14 | feito (#413) |
| P3 | A definição `play` 2.0: os tipos de passo da peça, a troca da máquina, o `flows.<id>` como parâmetro, o snapshot 1.x recusado | P2 | P6, P8, P9 | feito (#418) |
| P4 | Versão de nascimento e migração em ponto seguro (N295), com a 2.0 → 2.1 de teste e o caos sobre workflows gerados | P10a | P12 | feito (#426) |
| P5 | Biblioteca e vínculos (N296): tabelas, `workflows.default` e `allowed`, estados do vínculo, prazo, orçamento por período, concorrência | P1 | P2, P14 | feito (#412) |
| P6 | Gatilhos: laço de sondagem mínimo (D3), eventos internos, eventos de plugin declarados (D6), filtro de autor | P5 | P3, P8, P9 | feito (#421) |
| P7 | Porta `IssueTracker` (D4), adaptador GitHub, falso, conformidade; `fetchPullRequest` e `fetchCiLog` na `CodeHost` | P0 | P1, P13 | feito (#362) |
| P8 | Tipos de passo do code host (`fetch_issue`, `fetch_pr`, `fetch_ci_log`, `comment`, `label`), aprovação antes de push e comentário, texto externo marcado | P2, P7 | P3, P6, P9 | feito (#416) |
| P9 | Pacotes de workflow (N298): arquivo ou git com ref fixa, permissões na instalação, SSHSIG e chaves confiáveis (D5) | P1, P5 | P3, P6, P8 | feito (#417) |
| P10a | Os gatilhos do P6 e o motor na composição do daemon e os leitores GitHub de PR, colaborador e CI (a troca da máquina passou ao P10c) | P3, P6, P8 | nada | feito (#423) |
| P10c | A peça pela `play.yaml`: o `PlayStageHost` no runtime, as cinco diferenças do P3, o snapshot e a retomada da peça, e o `playMachine` sai (critério 4); a parte da N295 que vale só para a peça | P4, P12 | nada | parcial (a troca passou ao P10d) |
| P10d | A troca da máquina reescrita por estágio (opção A do dono): um redutor por estágio, o driver da peça sobre o runtime, um `Model` novo e a suíte da máquina substituída por uma equivalente; o `playMachine` sai; o caos I1 a I8 sobre a `play` 2.0, o I3 e o I6; os desvios do docs/24 §11 que dependem da peça; o `simulate` rodando o `fake-agent` e a triagem pelo Diretor no `github-issues` (decisões do dono sobre o P10b) | P10b, P10c | nada | feito (em camadas; o restante passou ao P10f) |
| P10e | O evento da biblioteca (a aba Workflows da TUI recarrega ao recebê-lo) e a troca do `body_from` dos workflows prontos pela interpolação `${nodes...}` (decisões do dono, 2026-11-28) | P10d, P11 | nada | feito (#433) |
| P10f | O que ficou do P10d: os desvios do docs/24 §11 que dependem da peça (`pr-review` só com o Crítico, a aprovação depois do trabalho com parada antes do push, `ci-fix` na mesma branch do PR), o `simulate` rodando o `fake-agent`, a triagem pelo Diretor no `github-issues` e o passo genérico `agent` (papel, prompt e schema de saída), com o papel conferido contra o registro e só os papéis que já existem (N337) (decisões do dono, 2026-11-28) | P10d | nada | feito (P10f-a, P10f-b e P10f-c: ver "Como ficou" de cada um) |
| P10b | API e CLI: validar, simular com o `fake-agent`, salvar, ativar, desativar, diff, listar, instalar (`ot flow ...`) | P4, P5, P9, P10a | P12, P10c | feito |
| P11 | Editor do YAML na TUI, com o validador do P1 | P10b | P15, P16 (a parte automática) | feito |
| P12 | Workflows prontos: `github-issues`, `pr-review` e `ci-fix` | P6, P8, P10a | P4, P10b | feito (#425) |
| P13 | Mural de recados da peça (N308, opção 1): `post_note`, `read_notes` | P0 | P1, P7 | feito (#360) |
| P14 | Supervisão do Diretor (N309): sinais, `warn` e `redirect`, o canal pela resposta MCP (D8) e os três extras | P13 | P2, P5 | feito (#414) |
| P15 | `ask_director` (N308, opção 2): o `blocked` que não encerra, com espera, prazo e o modo `relay` pelo canal do P14 | P14 | P3 a P12 | feito (#420) |
| P16 | Aceite da fase | P1 a P15 (com P10a, P10b, P10c, P10d, P10e e P10f), P17, P18 | nada | feito (aceite automático e os três extras da N338: Chaos completo, #443 e #444; o teste manual do dono no Windows fica como item aberto) |
| P17 | Testes da TUI num terminal real com o `@microsoft/tui-test` (N320) | P1, P7, P13 | os da onda 2 | feito (este PR) |
| P18a | Nova detecção dos clientes (N321, itens 2 e 5): sem reiniciar o daemon, a cada abertura do assistente e ao criar uma conta; no Windows, o `Path` do registro; o motivo de cada cliente não achado na API | P7 | os da onda 2 | feito (#367) |
| P18b | O assistente resolve na tela (N321, itens 1 e 4): as teclas I, R e A, o motivo na tela e as mensagens sem comandos `ot` | P18a | os da onda 2 | feito (#371) |

Ondas **[proposta, forma decidida na D9]**:

- onda 1, logo depois do merge deste plano: **P1, P7 e P13**, em paralelo (três agentes);
- onda 2: **P2, P5 e P14**, e o **P17** (N320, acrescentado em 2026-11-25), que mexe só nos testes da TUI e na CI;
- onda 3: **P3, P8 e P9**, e depois **P6** e **P15**, assim que uma vaga abrir;
- onda 4 (reordenada pelo dono em 2026-11-28, com a divisão do P10): primeiro o **P10a**, sozinho; depois **P4 e P12**, em paralelo; por fim o **P10b** e o **P10c** (a troca da máquina, acrescentada pelo dono em 2026-11-28), e depois deles o **P10d** (a troca reescrita por estágio, dono, 2026-11-28);
- onda 5: **P11** (em paralelo com o P10d), depois o **P10e** e o **P10f** e por fim o **P16**.

O P3 é o passo de maior risco, porque troca o núcleo mais testado. Ele corre sozinho na suíte completa: enquanto ele roda os e2e, os outros dois agentes da onda só rodam os testes do próprio pacote.

## Critério de aceite

Tudo com o `fake-agent`, o code host falso e o `IssueTracker` falso, na CI em Linux (D7) **[proposta, partes decididas na D7]**.

1. **Workflows e pacote:**
   - `play`, `github-issues`, `pr-review` e `ci-fix` rodam de ponta a ponta;
   - push, comentário e rótulo só acontecem depois da aprovação (`workflows.security.require_approval`);
   - uma issue de autor fora da lista não dispara nada e gera `workflow.trigger.skipped`;
   - um workflow de pacote git assinado, numa ref fixa, é instalado com as permissões mostradas, validado, simulado e ativado pela API, pela CLI e pelo editor da TUI, sem reiniciar o daemon;
   - um pacote com assinatura inválida é recusado.
2. **Caos e N295:**
   - os invariantes I1 a I8 da Fase 11 passam sobre a `play` 2.0 e sobre um workflow que não é a peça (gerado pelo harness);
   - uma peça que nasceu na 2.0 continua na 2.0 depois da ativação da 2.1;
   - a migração pedida espera um ponto seguro e recusa sem mapeamento;
   - um snapshot 1.x é recusado com o evento.
3. **Conversa e supervisão:** numa peça com dois Atores:
   - o recado de um chega ao outro pelo mural, dentro dos limites;
   - um desvio (arquivo fora da demanda) gera o sinal, e o Diretor manda o aviso, que chega na próxima resposta MCP do Ator;
   - um `redirect` relança com o aviso;
   - o `ask_director` espera a resposta e, no prazo vencido, segue `collab.ask_director.on_timeout`;
   - todo limite atingido gera `collab.limit_reached` ou `supervision.limit_reached`.
4. A suíte que a máquina escrita à mão tinha passa sobre a `play` 2.0 sem mudar o que cada teste confere. Só mudam o modo de montar a máquina e os nomes internos.

**Estimativa [proposta]:** 4 a 5 semanas sem agentes; 2 a 3 com.

## Chaves de configuração

Todas **[proposta]**, salvo as que o docs/24 (§12) ou as decisões já fixaram. O padrão vem primeiro. As chaves entram no `DaemonConfigSchema`, cada passo com o seu bloco.

| Chave | Modos ou valores (padrão primeiro) | Passo | Origem |
|---|---|---|---|
| `workflows.default` | `play` ou o id de uma definição da biblioteca | P5 | docs/24 §12 |
| `workflows.allowed` | `all_installed`, lista de ids | P5 | docs/24 §12 |
| `workflows.running_on_change` | `pin`, `migrate_at_safe_point` | P4 | docs/24 §12, N295 |
| `workflows.legacy_snapshot` | `reject`, `cancel` (cancela a peça 1.x e a registra) | P3 | D2 |
| `workflows.triggers.authors` | `allowlist`, `collaborators`, `any` | P6 | docs/24 §12 |
| `workflows.triggers.authors_list` | lista vazia | P6 | [proposta] |
| `workflows.triggers.plugin_events` | `declared`, `off` | P6 | D6 |
| `workflows.triggers.poll.mode` | `loop`, `off` | P6 | D3 |
| `workflows.triggers.poll.interval` | `5m` (mínimo `1m`) | P6 | D3 |
| `workflows.triggers.poll.on_error` | `backoff`, `pause_binding` | P6 | [proposta] |
| `workflows.security.require_approval` | `[push, comment, label]`, `none`, lista | P8 | docs/24 §12 |
| `workflows.security.untrusted_text` | `mark`, `mark_and_truncate` | P8 | [proposta] |
| `workflows.budget.on_exhausted` | `pause`, `stop` | P5 | docs/24 §12 |
| `workflows.binding.concurrency` | `1` | P5 | docs/24 §12 |
| `workflows.binding.on_busy` | `queue`, `skip`, `replace` | P5 | docs/24 §12 |
| `workflows.packages.sources` | `[file, git]`, `file`, `git` | P9 | docs/24 §12 |
| `workflows.packages.signature` | `verify_if_present`, `require`, `off` | P9 | docs/24 §12, D5 |
| `workflows.packages.trusted_keys` | lista vazia (chaves públicas SSH) | P9 | D5 |
| `workflows.packages.unsigned` | `confirm`, `reject` | P9 | D5 |
| `workflows.simulate.max_steps` | `200` | P10 | [proposta] |
| `workflows.simulate.mode` | `dry`, `fake_agent` | P10f-c | dono, 2026-11-28 |
| `workflows.simulate.approvals` | `approve_all`, `deny_all` | P10f-c | dono, 2026-11-28 |
| `adapters.issue_tracker` | `same_as_code_host`, `github`, `none` | P7 | D4 |
| `collab.notes.mode` | `play`, `deps`, `off` | P13 | N308 |
| `collab.notes.max_per_actor` | `20` | P13 | N308 |
| `collab.notes.max_chars` | `2000` | P13 | N308 |
| `supervision.mode` | `warn`, `off`, `log`, `redirect` | P14 | N309 (padrão decidido) |
| `supervision.delivery` | `tool_reply`, `next_turn`, `relaunch` | P14 | D8 |
| `supervision.triggers.outside_demand` | `on`, `off` | P14 | N309 |
| `supervision.triggers.contract_changed` | `on`, `off` | P14 | N309 |
| `supervision.triggers.test_loop` | `3` falhas seguidas do mesmo teste; `off` | P14 | N309 |
| `supervision.triggers.budget_fraction` | `0.8`; `off` | P14 | N309 |
| `supervision.max_warnings_per_demand` | `3` | P14 | N309 |
| `supervision.director_budget` | `0.1` da cota da peça | P14 | N309 |
| `supervision.broadcast` | `on`, `off` | P14 | N309 (extra) |
| `supervision.status_request` | `on`, `off` | P14 | N309 (extra) |
| `collab.ask_director.mode` | `answer`, `relay`, `off` | P15 | N308 |
| `collab.ask_director.timeout` | `10m` | P15 | N308 |
| `collab.ask_director.on_timeout` | `blocked`, `continue` | P15 | N308 |
| `collab.ask_director.max_per_demand` | `3` | P15 | N308 |
| `ui.workflowsTab.onLibraryChange` | `reload`, `notify`, `off` | P10e | dono, 2026-11-28 |
| `workflows.builtin.on_change` | `replace`, `keep` | P10e | dono, 2026-11-28 (nome e modos também, na mesma data) |
| `workflows.runtime.agent.timeout` | `30m` | P10f-a | N337 (nome e padrão: dono, 2026-11-28) |
| `workflows.runtime.agent.on_invalid_output` | `retry_once`, `fail` | P10f-a | N337 (nome e modos: dono, 2026-11-28) |
| `workflows.codehost.pr_branch_max_attempts` | `3` (inteiro de 1 a 20) | P10f-b | dono, 2026-11-28 (nome e padrão também, na mesma data) |
| `workflows.codehost.held_summary` | `stat`, `none` | P10f-b | dono, 2026-11-28 (nome e modos também, na mesma data) |

A chave `flows.<id>` (N243) continua aceita. O P3 a traduz para parâmetros da definição `play`, com o mesmo efeito, e o `ot config` mostra a forma nova.

## Eventos

Todos **[proposta]** quanto ao nome. Cada um entra no catálogo do protocolo e no do daemon, no passo que o emite.

- P1 a P4: `workflow.validated`, `workflow.rejected` (motivo e caminho do erro), `workflow.run.started`, `workflow.step.started`, `workflow.step.finished`, `workflow.run.finished`, `workflow.migrated`, `workflow.migration_refused` e `workflow.snapshot_rejected`.
- P5: `workflow.binding.changed` (estado anterior e novo) e `workflow.budget_exhausted`.
- P6: `workflow.trigger.fired`, `workflow.trigger.skipped` (motivo: autor, ocupado, pausado, orçamento) e `workflow.poll.failed`.
- P8: `workflow.approval.requested` e `workflow.approval.resolved`.
- P9: `workflow.package.installed`, `workflow.package.removed` e `workflow.package.signature_failed`.
- P13: `note.posted` e `collab.limit_reached`.
- P14: `supervision.signal`, `supervision.warning`, `supervision.redirect`, `supervision.broadcast`, `supervision.status_requested` e `supervision.limit_reached`.
- P15: `actor.question` e `actor.answer`; o prazo vencido gera `actor.question_timeout`.
- P10f-a: `workflow.agent.output_invalid` (nó, papel, tentativa, motivos e se foi perguntado de novo ou falhou).
- P10f-b: `delivery.held` (a entrega parou antes do push: branch, base, cabeça e quantos arquivos mudaram), `workflow.push.completed` (nó, alvo, peça, branch, sha, PR e a tentativa) e `workflow.push.refused` (o motivo: `nothing_held`, `pr_not_open`, `pr_moved`, `pr_head_elsewhere`, `attempts_exhausted` ou `push_unsupported`).
- P10e: `workflow.library.changed` (versão instalada, ativada, desativada, removida ou, na subida, `replaced`); a situação "o `builtin` não foi trocado" sai como `daemon.notice` (`builtin_workflow_not_replaced`, nome aprovado pelo dono em 2026-11-28).

## Detalhe dos passos

### P1. `@otheater/workflows`

**Arquivos:** `packages/workflows/` (novo), `pnpm-workspace.yaml` se for preciso, `tsconfig` de referência, `docs/reference/workflow-definition.schema.json` (gerado).

- Schema zod da definição (docs/24 §4): `id`, `version`, `engine`, `inputs`, `nodes`, `edges`, `limits` e `triggers`. O JSON Schema é gerado a partir dele, como o `flow-config.schema.json`.
- Linguagem de condição fechada (docs/24 §4 e §13): a lista de operadores é fixa, e cada operador tem teste. Não há chamada nem laço.
- Compilador para uma configuração XState (puro, sem `createActor`), com os tipos de passo vindos de um registro que o chamador passa.
- Validador (docs/24 §5): schema, tipos, alcance, ciclos limitados por `limits`, plugins exigidos e aprovação antes de `push`, `comment` e `label`. Os erros têm caminho (`nodes.review.edges[1]`) e texto.
- Hash estável da definição normalizada.
- **Aceite próprio:** a definição `play` (escrita neste passo, só como dado) valida e compila; casos negativos para cada regra do validador; o hash não muda com a ordem das chaves.

**Como ficou** (2026-11-25, [V] com 145 testes locais):

- O pacote é puro: depende só de `@otheater/core`, `zod` e `yaml`. O `xstate` entra só como dependência de desenvolvimento, para o teste que roda a configuração compilada num ator real. A regra `workflows-pure` do dependency-cruiser impede que ele importe o daemon, o cliente ou o Node.
- Módulos:
  - `definition` (schema zod);
  - `condition` (análise, checagem de tipos e avaliação);
  - `step-types` (registro de tipos de passo, com os genéricos, os do code host e os da peça);
  - `validate`, `compile` (configuração XState com guardas e ações nomeadas, sem `createActor`) e `hash` (SHA-256 do JSON canônico);
  - `yaml`, que lê o YAML com posição de linha e coluna;
  - `schema-file`, que gera `docs/reference/workflow-definition.schema.json` (pelo script `pnpm workflow:schema`);
  - `definitions/play` (a peça só como dado).
- Arestas: aceitam a forma curta (`'a -> b when cond'`) e a de objeto (`from`, `to`, `when`, `limit`, `on_limit`). As duas dão o mesmo hash.
- Os erros levam o caminho real no documento (`edges[3].when`, `nodes.review.step`) e um código da lista `VALIDATION_CODES`. Cada código tem um caso negativo, e um teste confere que nenhum fica sem caso.
- Regra dos ciclos: todo ciclo precisa de uma aresta com `limit`. O caminho por `on_limit` também conta, então `a -(limit, on_limit c)-> b` com `c -> a` é recusado.
- No YAML, chaves repetidas, tags desconhecidas e avisos do parser viram erro com linha e coluna. O tamanho e o número de aliases têm limite.
- A linguagem de condição tem:
  - os operadores `==`, `!=`, `<`, `<=`, `>`, `>=`, `in`, `and`, `or`, `not` e parênteses;
  - os literais string, número, booleano, `null` e lista à direita do `in`;
  - os caminhos `output.*` e `inputs.*`, sem ler o protótipo.
  O tamanho (500) e a profundidade (32) são opções.
- A peça como dado valida sem erro nem aviso, compila e percorre o caminho feliz, os atalhos e os limites. O hash não muda com a ordem das chaves.
- **[proposta], perguntas ao dono (vão no PR):**
  1. `deliver` sem modo segue o `delivery.mode` das regras do Produtor, e conta como aprovação; com `ask` também. Com `pr` ou `direct_merge` fixo na definição, ele passa por cima dessas regras e exige um `approval` antes.
  2. `on_limit` padrão é `failed`; a peça manda ao Produtor.
  3. `producer_rounds: 20` limita as voltas pelo Produtor.
  4. Os tipos nomeados de entrada são `code_host_repo` e `duration`.
  5. Os limites do YAML (256 KiB, 50 aliases) e da condição (500, 32) são opções do pacote. A chave de configuração entra no P2 ou no P10.
  6. As escolhas de `await_producer` são `plan`, `script`, `execution`, `deliver` e `cancel`.
  7. Na peça, a falha da integração vai ao Produtor.
  8. A faixa de `engine` aceita só inteiros (`>=1 <2`).
  9. Os avisos do parser YAML contam como erro.
  10. `approval.on_timeout` tem os modos `stop` e `reject`.

### P2. Runtime do motor e tipos de passo genéricos

**Arquivos:** `daemon/src/workflows/` (novo): `runtime.ts`, `steps/{call-tool,wait-event,branch,approval,notify}.ts`, o bloco no catálogo de eventos.

- O runtime monta o ator XState pelo compilador do P1 e guarda no snapshot `{id, version, hash}` (docs/24 §6). Os efeitos passam pelo `runEffect` (`workspace/effects.ts`), com a chave de idempotência declarada por tipo de passo.
- `call_tool` chama uma ferramenta MCP de plugin fora do processo (N292); `wait_event` espera um evento do log com prazo; `approval` usa o `ask_producer`; `notify` usa o canal de notificação do chat e dos plugins.
- **Aceite próprio:** um workflow pequeno de teste roda com o `fake-agent`; `kill -9` no meio de um `call_tool` retoma sem repetir o efeito (o harness da Fase 11).

**Como ficou** (2026-11-27, [V] com 39 testes locais de unidade e 4 de caos; PR #413; as escolhas do Claude foram aceitas pelo dono em 2026-11-27):

- Módulos novos em `daemon/src/workflows/`:
  - `machine.ts`: monta a máquina XState a partir do `compileWorkflow` do P1, com as guardas e as ações do compilador como `assign` puros, para usar o `transition()` puro como o `PlayRunner`;
  - `runtime.ts`: a classe `WorkflowRuntime` (`start`, `resume`, `resumeAll`, `cancel`, `isActive`, `idle`, `stop`);
  - `steps/{call-tool,wait-event,branch,approval,notify}.ts`, mais `steps/index.ts` (`GENERIC_STEP_RUNNERS`);
  - `effects.ts` (verificadores de `workflow.notify` e `workflow.approval`), `plugin-tool-caller.ts` (adaptador sobre o `PluginAggregator`) e `runtime-config.ts`.
- Como uma execução fica gravada:
  - é um registro de `plays` (`id` = id da execução, `flowId` = id da definição, `state` = nó ou estado final, `counters` = contagem das arestas com `limit`);
  - o snapshot guarda `{workflow: {id, version, hash}, machine, runtime}`;
  - cada transição é uma só transação: registro, snapshot, `workflow.step.finished` e, se terminou, `workflow.run.finished`.
- Retomada: o runtime recalcula o hash da definição que a fonte devolve. Se ela sumiu ou mudou, recusa e grava `workflow.run.refused` (`definition_missing`, `hash_mismatch` e outros), sem mexer no registro. A migração entre versões é do P3/P4.
- Efeitos: `call_tool` de ferramenta que escreve (`local_write`, `network`, `external_write`) e `notify` passam pelo `runEffect`, com a chave `<execução>:<nó>:<visita>` e o tipo `<plugin>.<ferramenta>` (o verificador é o que o plugin registra no `PluginEffectRegistry`). `approval` usa o `ask_producer`; depois de uma queda, a pergunta antiga não pode mais ser respondida, então o passo pergunta de novo.
- Config: bloco `workflows.runtime` em `config.ts` (`wait_event.poll`, `approval.timeout`, `approval.on_timeout` com `stop` ou `reject`, `call_tool.timeout`).
- Eventos novos no catálogo (bloco em `protocol/src/workflow-events.ts`): `workflow.run.started`, `workflow.step.started`, `workflow.step.finished`, `workflow.run.finished`, `workflow.run.refused` e `workflow.notified`.
- Aceite próprio:
  - unidade: um workflow com os cinco tipos de passo roda até o fim; queda simulada em cada ponto `effects.*` retoma sem repetir a escrita (o mundo de teste tem uma escrita só);
  - caos, com `kill -9` de verdade (`workflows/call-tool.chaos.test.ts`, `vitest.chaos.config.ts`, exige `pnpm build`): um processo filho com o store SQLite em disco morre em `effects.after_intend`, `after_execute` e `after_resolve` no meio de um `call_tool`, e um segundo processo retoma; o efeito acontece uma vez só e a execução termina `done`;
  - o `fake-agent` fica de fora: ele serve ao passo `play` (P3), então o aceite usa ferramentas falsas e o plugin de teste do agregador.
- Limites desta etapa (ficam para os passos seguintes):
  - `max_steps`, `max_duration` e `budget_usd` ainda não são aplicados;
  - os `args` do `call_tool` não são interpolados e a chave de idempotência não é repassada ao plugin;
  - o runtime e o `registerWorkflowEffects` ainda não estão ligados à composição do daemon;
  - o `PlayRunner.resumeAll` (P3) emitirá `play_not_resumed` para essas execuções até ser separado;
  - uma aprovação que estoura o prazo deixa a entrada no quadro, e uma aberta logo antes de uma queda pode ficar pendente.

### P3. A definição `play` 2.0

**Arquivos:** `daemon/src/workflows/steps/play/*` (novo), `daemon/src/workflows/definitions/play.yaml`, `daemon/src/pipeline/*` (a máquina escrita à mão sai), `daemon/src/pipeline/flows.ts`, `daemon/src/flows-config.ts`.

- Tipos de passo da peça: `plan`, `clarify`, `review`, `script`, `execute_dag`, `integrate`, `critique`, `decide` e `deliver`. Cada um embrulha o código de etapa que já existe (`runner.ts`, `judgment.ts`, `merge-conflicts`), sem reescrever a etapa.
- A `play` 2.0 tem os mesmos estados de hoje. `PLAY_FLOW_VERSION` passa a 2, e o `assertPlayFlowLinked` confere a definição, e não a máquina.
- O `flows.<id>` vira parâmetro (`skip: [plan_review, critique]`), com o mesmo efeito.
- Snapshot 1.x: `workflows.legacy_snapshot` (`reject`, com `workflow.snapshot_rejected` e um aviso no chat; `cancel`, que cancela a peça e a registra). D2 tira a migração.
- **Aceite próprio:** a suíte da máquina e os e2e da peça passam sem mudar o que conferem (critério 4); o caos da Fase 11 passa sobre a `play` 2.0.

**Como ficou** (2026-11-27, [V] com os testes locais de core, protocol e daemon; PR #418; o desvio e as escolhas do Claude foram aceitos pelo dono em 2026-11-28):
- **A máquina escrita à mão ficou, e a definição a confere.** O plano manda a máquina sair. Para não trocar o núcleo mais testado, e porque o critério 4 pede a mesma suíte sem mudar o que ela confere, o P3 manteve o `playMachine` e fez do `play.yaml` a fonte que o daemon valida, estado a estado, na subida (`assertPlayFlowLinked`) e nos testes. A troca da máquina pela execução da definição fica para o P10, que liga o `PlayStageHost`. O desvio é de risco, não de arquitetura, e o dono o aceitou em 2026-11-28, por múltipla escolha ("Aceitar, troca no P10").
- **`play.yaml` 2.0.0** (`daemon/src/workflows/definitions/`): 11 nós, um por estado da peça (menos `NEED` e os finais), parâmetro `skip` e as arestas de `plan_review` e `critique` condicionadas a ele. O texto é embutido em `play-yaml.ts` (cópia conferida por teste contra o arquivo) para o binário único não depender do disco [proposta]. `PLAY_FLOW_VERSION` e a versão do `flow` `play` no `core` passaram a 2.
- **Diferenças fixadas em teste [proposta]:** a definição tem `EXECUTING -> PLANNING` que a máquina não tem como alvo estático; a máquina tem cinco transições que a definição deixa de fora (`CRITIQUING -> PLANNING`, `DECIDING -> PLANNING`, `DELIVERING -> SCRIPTING`, `PLANNING -> AWAITING_PRODUCER`, `REVIEWING_SCRIPT -> INTEGRATING`), por precisarem de saídas que os tipos de passo ainda não têm. Mudar um dos lados quebra o teste. `limits.producer_rounds` e os papéis do YAML (`author`) não são impostos pela máquina.
- **Tipos de passo** (`workflows/steps/play/`): módulos que embrulham `entryEffects` (sem reescrever a etapa) para `plan`, `clarify`, `review`, `script`, `execute_dag`, `integrate`, `critique`, `decide`, `deliver` e `await_producer`; `createPlayStepRunners(host)` os expõe como `StepRunner` por uma porta `PlayStageHost` [proposta]. Nada ficou ligado ao runtime (`runtime.ts` e `steps/index.ts` intactos): quem liga é o P10.
- **`flows.<id>` como parâmetro:** `playParamsOfFlow` e `flowsAsPlayParams` (`pipeline/flow-selection.ts`) dão a forma `{workflow: 'play', params: {skip, limits}}`, e `flowRefOf` usa o mesmo `skip`; o efeito na máquina é o de antes (teste com o fluxo `quick`). [N] Não achei no repositório a superfície do `ot config` que mostra os fluxos, então a forma nova só existe como função; ligá-la fica para quem tocar essa superfície [proposta].
- **Snapshot 1.x:** `workflows.legacy_snapshot` (`reject` por padrão, `cancel`), com o evento `workflow.snapshot_rejected` (`flowId`, `savedVersion`, `currentVersion`, `mode`) e o aviso `play_not_resumed` (detalhe `legacy_snapshot`) no chat, em vez de um tipo de aviso novo [proposta]. No `cancel` a peça vira `CANCELLED` e o fim é notificado. Sem migração (D2/N311). `resumeAll` passou a ignorar registros de outro `flowId` (são execuções do motor genérico, que o runtime do P2 retoma) [proposta].
- **Os ganchos do P14** (`redirectReason`/`redirectFeedback`) ficaram como estavam; só o `wiring.ts` ganhou `legacySnapshot`.
- **Escolhas do Claude (decidido pelo dono em 2026-11-28, "Aceitar todas"):** as marcadas acima, que valem como estão: o texto embutido em `play-yaml.ts`; as diferenças entre a máquina e a definição fixadas em teste; a porta `PlayStageHost` e o `createPlayStepRunners`; a forma `{workflow, params}` só como função, até alguém tocar a superfície do `ot config`; o aviso `play_not_resumed` com o detalhe `legacy_snapshot`, em vez de um tipo novo; os modos de `workflows.legacy_snapshot`; e o `resumeAll` que ignora os registros de outro `flowId`.
- **Testes novos:** `play-definition.test.ts`, `play-steps.test.ts`, `runner-legacy.test.ts`, `flow-params.test.ts`, `legacy-snapshot-config.test.ts` e o do payload do evento; ajustes de versão em `flows.test.ts` e `flow-machine.test.ts` (sem mudar o que conferem) e a contagem do catálogo (169 com o P3 sozinho; 176 na main, com P8 e P9).

### P4. Versão de nascimento e migração em ponto seguro (N295)

**Arquivos:** `daemon/src/workflows/migrate.ts`, `daemon/src/workflows/fixtures/play-2.1.yaml` (só de teste), `daemon/src/chaos/` (o gerador de workflows).

- Implementa a migração da N295, com `workflows.running_on_change` e o mapeamento `estado antigo -> estado novo` validado pelo compilador.
- O harness de caos ganha um gerador de definições pequenas e roda I1 a I8 sobre elas (docs/24 §6).
- **Aceite próprio:** a parte 2 do critério de aceite.

**Como ficou** (2026-11-28, PR #426; [V] com os testes locais de protocol, workflows e daemon e com o caos de `kill -9` sobre o `pnpm build`; as escolhas marcadas [proposta] foram aceitas pelo dono em 2026-11-28, por múltipla escolha: "Aceitar todas"). Por ordem do dono de 2026-11-28, a troca da `playMachine` pela execução da `play.yaml` ficou para um passo próprio, o **P10c**: o P4 vale só para o motor genérico (`WorkflowRuntime`), e a `play` continua no `PlayRunner` (`pipeline/` e a máquina intactos).
- **Versão de nascimento:** o snapshot da execução guarda `born: {id, version, hash}` (a definição em que ela nasceu) ao lado de `workflow` (a de agora). Sem migração, as duas são iguais. [V] Teste: uma execução nascida na 2.0 continua na 2.0 depois de a 2.1 ser ativada, com `pin`.
- **`workflows.running_on_change`:** `pin` (padrão) ou `migrate_at_safe_point`. A biblioteca avisa o runtime depois de ativar uma versão (gancho `onActivated`, com `runtime.onActivated`). Com `pin`, o runtime não pede nada e as execuções vivas ficam onde nasceram. Com `migrate_at_safe_point`, ele pede a migração das execuções abertas do workflow à versão ativada (só se for maior que a delas). [V] O Produtor também pode pedir uma migração explícita (`runtime.requestMigration(runId, versão)`), nos dois modos [proposta].
- **Ponto seguro:** a migração só se aplica entre dois passos, com `inFlight === null`, sem efeito aberto no diário (`pending` ou `ambiguous`; `not_done` é veredito fechado) e com `safePoint` no tipo de passo do nó que a execução está para entrar. Uma execução parada em `approval` ou `wait_event` não está em ponto seguro. O pedido fica gravado no snapshot (`runtime.migration`), então sobrevive a uma queda; um pedido novo substitui o antigo [proposta]. [V]
- **Mapeamento:** vive na definição NOVA, em `migrate_from: {<versão antiga>: {<nó antigo>: <nó novo>}}` [proposta]. O compilador (`@otheater/workflows`) valida a forma: versão em semver menor que a da definição (`migration_version`) e destino que seja nó dela (`migration_target`). O runtime confere, ao migrar, que a origem é nó da versão antiga (`mapping_invalid`). O JSON Schema de `docs/reference` foi regenerado. [V]
- **Recusa:** sem mapeamento para a versão da execução, ou com o nó atual fora do mapa, a migração é recusada com o evento `workflow.migration_refused` (oito motivos: `no_mapping`, `mapping_invalid`, `state_unmapped`, `inputs_incompatible`, entre outros), e a execução segue na versão em que está. A migração feita grava `workflow.migrated` (`fromState`, `toState`, versões, contadores levados e descartados). Os dois eventos entram no catálogo (184). [V]
- **Atomicidade:** `#applyMigration` grava o registro, o snapshot e `workflow.migrated` numa só transação. Os contadores levam-se por chave (os que a versão nova não tem são descartados e nomeados no evento); a memória dos passos zera; as entradas são resolvidas de novo contra a definição nova e precisam caber (`inputs_incompatible`) [proposta]. O `flowVersion` do registro não muda [proposta].
- **Fixture (só de teste):** `daemon/src/workflows/fixtures/migration-fixture.ts` tem a 2.0 e a 2.1 de um fluxo `ticket` e variantes (sem mapa, mapa parcial, entrada nova, limite renomeado). [V] `migration.test.ts` (15 testes): a nascida na 2.0 fica na 2.0; o pedido espera o ponto seguro; sem mapa é recusado. O `play-2.1.yaml` do plano ficou de fora, por causa da ordem do dono (vai ao P10c).
- **Caos (gerador):** `daemon/src/chaos/workflow-generator.test-support.ts` faz, de uma semente, um par de definições pequenas (1.0.0 e 1.1.0: cadeia de 4 a 7 nós, um passo-portão de leitura no meio, nós renomeados e um passo inserido na nova), com os efeitos esperados em ordem. [V] `workflow-generator.test.ts` (93 testes) confere determinismo, validade, mapa e que o motor entrega o que o par diz.
- **Caos (`kill -9`):** `migration.chaos.test.ts` roda um processo filho com o store SQLite em disco, que morre nos pontos `effects.after_intend`, `after_execute` e `after_resolve` de uma escrita, de um aviso e do primeiro efeito da 1.1.0, e em `store.before_commit` e `store.after_commit` da transação da própria migração, e logo depois de o pedido ser gravado; um segundo processo retoma, e um terceiro nada muda. O portão pede a migração de dentro do passo, para o pedido sempre vir antes dos efeitos seguintes. [V] 13 casos, com as sementes 1, 99, 4242, 31337 e uma aleatória. Invariantes:
  - I1, I2, I4, I5, I7 e I8 conferidos de fato (I4 pelo arquivo do mundo, que faz de diário externo; I8 com `workflow.migrated`, `workflow.migration_refused` e `workflow.notified` entre os eventos que ocorrem uma vez);
  - [proposta] I3 (clientes) e I6 (subida do daemon inteiro) não se aplicam a esse processo filho, que só tem store, runtime e ferramentas falsas; foram trocados por asserções diretas (versão final, `born`, `runtime.migration` nulo, um `workflow.migrated`, nenhuma recusa, nenhum efeito `pending` ou `ambiguous`).
- **Aceite próprio:** a parte 2 do critério, no motor genérico: a nascida na 2.0 fica na 2.0 depois de a 2.1 entrar; o pedido espera o ponto seguro; sem mapa é recusado; o caos I1 a I8 passa sobre as definições geradas.
- **Decisões do dono (2026-11-28, por múltipla escolha, iguais à recomendação):**
  - as escolhas abaixo ficam como estão;
  - a ligação da chave e do gancho na composição do daemon entra no **P10b**, junto com o `require_approval` que a composição ainda não passa aos validadores (achado no P12);
  - os desvios (I3 e I6 por asserções diretas; fluxo genérico no lugar do `play-2.1.yaml`) ficam aceitos e se completam no **P10c**.
- **Escolhas do Claude [proposta, aceitas]:**
  - o mapa na definição nova (`migrate_from`);
  - a regra do ponto seguro (`safePoint` do nó a entrar mais nenhum efeito aberto);
  - o pedido guardado no snapshot e a substituição por um pedido novo;
  - o `born` no snapshot;
  - os contadores levados por chave e as entradas conferidas de novo;
  - o nome `migrate_at_safe_point`;
  - o pedido explícito do Produtor, nos dois modos;
  - o gancho `onActivated` da biblioteca, cujas falhas são engolidas para não impedir a ativação (o resultado vai ao evento);
  - o `liveRuns` da biblioteca contado pela versão atual da execução;
  - os nomes e os motivos dos dois eventos;
  - o `flowVersion` do registro intacto;
  - o desenho do caos (portão que pede a migração, morte na transação da migração por um invólucro da transação, I4 pelo mundo, I3 e I6 fora).
- **Fica para o P10c** (a `play` na definição):
  - a peça nascida na `play` 2.0 continuar nela depois da 2.1, e a migração da peça pelo `playMachine` e pelo snapshot dela;
  - (passou ao P10b, por decisão do dono de 2026-11-28) ligar na composição do daemon (`compose.ts`, fora do escopo do P4) a opção `runningOnChange` do runtime à chave `workflows.running_on_change` e o gancho `library.onActivated` a `runtime.onActivated`; [N] até lá, o gancho existe e está testado, mas o daemon não o liga;
  - o `play-2.1.yaml` de teste e o caos I1 a I8 sobre a `play` 2.0 rodando pela definição.

### P5. Biblioteca e vínculos (N296)

**Arquivos:** `core/src/ports/workflows.ts` (novo agregado do store), `adapters/store-sqlite/src/` (migração com as tabelas `workflow_definitions` e `workflow_bindings`), `daemon/src/workflows/library.ts`, `daemon/src/workflows/bindings.ts`.

- A biblioteca é global, e as versões antigas ficam enquanto houver execução viva nelas.
- O vínculo liga um cenário a um workflow. Os estados são `active`, `paused`, `stopped` e `expired`; há prazo (`until`), orçamento por período, `concurrency` e `on_busy`.
- **Aceite próprio:** suíte de conformidade do agregado novo no store SQLite e no de memória; transições de estado do vínculo com o relógio falso.

**Como ficou** (2026-11-27, [V] com os testes locais de core, sdk, adaptador SQLite, protocol e daemon; PR #412):

- **Store (porta 0.9.0):** `store.workflowDefinitions` (biblioteca: `put`, `get`, `active`, `list`, `activate`, `remove`) e `store.workflowBindings` (`create`, `get`, `list`, `update`, `transition`, `recordSpend`, `rollPeriod`), sobre as tabelas `workflow_definitions` e `workflow_bindings` (migração `0011_workflows`). O core não importa `@otheater/workflows`; por isso o store guarda a definição como JSON opaco e só confere que `id` e `version` do documento batem com as colunas. Quem valida e calcula o hash é a biblioteca do daemon.
- **Biblioteca (`library.ts`):** `install` valida com `validateWorkflow`, calcula `workflowHash` e salva a versão; uma versão nunca muda (mesmo hash é idempotente, outro hash é `Conflict`). `resolve` entende `*` (a versão ativa), a versão exata e `1.x`/`1.2.x` (a maior que casa). `remove` recusa a versão ativa e a versão com execução viva nela. Banco: no máximo uma versão ativa por workflow (índice único parcial).
- **Vínculos (`bindings.ts`):** `create` aplica os padrões das chaves e confere `workflows.allowed` e a existência de versão na biblioteca; `until` aceita data, duração (`7d`) ou `none`; `pause`, `resume` e `stop` são do Produtor; `tick()` expira o vínculo cujo prazo passou e retoma o pausado por orçamento quando o período novo liberou; `recordSpend` pausa (ou encerra, por `workflows.budget.on_exhausted`) ao atingir o orçamento. Banco: um vínculo vivo (`active` ou `paused`) por cenário e workflow.
- **Eventos novos:** `workflow.binding.changed` (criação e toda mudança de estado) e `workflow.budget_exhausted`. O aviso no chat sai pelo callback `onBudgetExhausted`; quem liga o canal é o P10.
- **Chaves novas:** `workflows.default`, `workflows.allowed`, `workflows.budget.on_exhausted`, `workflows.budget.period`, `workflows.binding.concurrency`, `workflows.binding.on_busy`.
- **Aceite próprio:** a suíte `describeWorkflowAggregatesConformance` (sdk) roda no store de memória e no SQLite (os dois drivers); a migração tem teste de subida e prova dos índices únicos parciais; as transições do vínculo (pausa, retomada, parada, prazo, orçamento, virada de período) são testadas com o relógio falso, no store e no daemon.
- **Escolhas do Claude (decidido pelo dono em 2026-11-27):**
  - o estado do vínculo guarda o motivo (`producer`, `budget`, `deadline`);
  - o período do orçamento é uma janela fixa de 24 h, 7 d ou 30 d, contada do início do vínculo (e não o calendário), com a chave `workflows.budget.period`;
  - o gasto é gravado em qualquer estado, e o que fazer ao esgotar é do daemon, não do store;
  - o pause por orçamento volta sozinho no período seguinte (no `tick()`), e o Produtor pode retomar à mão só depois que o período virou;
  - as versões antigas ficam enquanto houver um play aberto do mesmo `flowId` (sonda conservadora, trocável por `liveRuns`), porque o play guarda `flowVersion` inteiro e a definição tem versão semântica;
  - o formato `*`, `1.x`, `1.2.x` ou exata para `versionRange`;
  - a primeira versão salva de um workflow vira a ativa, e as outras só ficam salvas, a menos que se peça `activate`;
  - as colunas e os nomes dos campos dos dois eventos.

### P6. Gatilhos e o laço de sondagem (D3, D6)

**Arquivos:** `daemon/src/workflows/triggers/` (novo): `poll-loop.ts`, `internal.ts`, `plugin-events.ts`, `authors.ts`.

- O laço de sondagem usa a porta `Clock` e os `wakeups`, sem gatilho do sistema operacional. A Fase 9b, quando vier, o reaproveita (D3).
- Gatilhos internos: eventos do log, filtrados pelo nome.
- Gatilhos do code host, por sondagem: `issue_opened`, `issue_labeled`, `pr_opened` e `ci_failed`, pela porta do P7, com filtro de autor e de rótulo.
- Eventos de plugin: as três condições da D6. O manifesto de plugin ganha o campo `triggers` opcional (`docs/reference/plugin-manifest.schema.json`).
- **Aceite próprio:** com o relógio falso, a issue nova dispara uma vez; o autor fora da lista é pulado; o vínculo ocupado segue `on_busy`; um evento de plugin não declarado não dispara.

**Como ficou** (2026-11-28, [V] com tsc, os testes locais do protocolo, do núcleo e do daemon; PR #421; o desvio da D3 e as escolhas do Claude foram aceitos pelo dono em 2026-11-28):

- **Montagem:** `createWorkflowTriggers(deps)` (`triggers/service.ts`) devolve `start`, `stop`, `pass` e o `ledger`. São dois laços sobre o `Clock`: um para o code host (a cada `poll.interval`) e outro para o log de eventos (a cada `event_poll`). `pass()` faz um olhar de cada laço agora, para os testes e para um comando que peça uma olhada. [V] Nenhum gatilho do sistema operacional em modo algum (D3). O `PollLoop` (`poll-loop.ts`) é genérico (`PollSource {id, poll}`), então a Fase 9b pode emprestar o mesmo laço às suas fontes.
- **Gatilhos do vínculo:** o campo `triggers` do vínculo ganhou forma (`types.ts`): `event` (`filter.name`), `code_host.issue_opened`, `code_host.issue_labeled` (`filter.label`), `code_host.pr_opened` e `code_host.ci_failed`, os quatro do code host com `filter.labels` (todos) e `filter.labels_any` (algum). Um gatilho que o daemon não entende gera um `workflow.trigger.skipped` (motivo `invalid`) uma vez por processo e é ignorado.
- **Uma vez só, durável:** o livro `<dados>/workflow-triggers.json` (modo 0600, escrita atômica) guarda o que cada vínculo já tratou (`issue_opened:12`, `pr_opened:7`, `ci_failed:7:<sha>`, `event:<id>`), o cursor do log e a fila de eventos que esperam. A outra metade da garantia é o id da execução, que é função do vínculo e do item: um segundo início é `Conflict`, lido como "já disparou". [V] testado com reinício do serviço sobre a mesma pasta e com o livro apagado.
- **Itens antigos não disparam:** um item criado antes do vínculo (`createdAt`) é ignorado, e o primeiro olhar do log só põe o cursor no fim, sem responder ao histórico.
- **Disparo (`fire.ts`):** respeita os vínculos do P5. Vínculo pausado ou orçamento esgotado não dispara (o item fica para o olhar seguinte, `retry: true`, avisado uma vez). Ocupado segue `on_busy` do vínculo: `queue` guarda o item, `skip` o descarta, `replace` cancela as execuções mais antigas do vínculo (motivo `replaced`) e abre a vaga. Uma execução recusada pelo runtime é descartada com o motivo.
- **Autor (`authors.ts`):** `workflows.triggers.authors`: `allowlist` (padrão, só `authors_list`, sem diferenciar maiúsculas), `collaborators` (pergunta ao code host, resposta guardada por 10 min; a lista também vale) e `any`. Um autor recusado vira `workflow.trigger.skipped` com motivo `author`, `retry: false`, e o item é marcado.
- **Eventos internos (`internal.ts`):** uma fonte lê o log desde o cursor, em lotes de 200, e entrega cada evento aos vínculos que pediram o nome. Os eventos do próprio gatilho (`workflow.trigger.*`, `workflow.poll.failed`) nunca disparam, para o vínculo não se alimentar da própria saída. O evento que chega com o vínculo ocupado (`queue`), pausado ou sem orçamento espera na fila do livro (até 100 por vínculo) e é tentado de novo a cada olhar.
- **Eventos de plugin (`plugin-events.ts`, D6):** só dispara se (1) o plugin está instalado e ativo no cenário e `workflows.triggers.plugin_events` é `declared`, (2) o manifesto declara o evento no campo novo e opcional `triggers`, (3) o vínculo pede o evento pelo nome. A recusa vira `workflow.trigger.skipped` (`plugin_events_off`, `plugin_inactive` ou `undeclared`), uma vez por vínculo, motivo e tipo a cada olhar. O evento de plugin precisa trazer o cenário do vínculo. O esquema `docs/reference/plugin-manifest.schema.json` foi regerado.
- **Falha de sondagem:** o olhar que falha escreve `workflow.poll.failed` (`bindingId`, `triggerType`, `error`, `failures`, `action`, `retryInMs`). Com `poll.on_error: backoff` a fonte espera `interval * 2^falhas` (até `poll.backoff_max`) e as outras fontes seguem; com `pause_binding` o vínculo da fonte é pausado (`bindings.pause`, motivo `producer`) e o Produtor o retoma. A falha de montar a lista de fontes e a do olhar do log sempre fazem `backoff`.
- **Eventos novos:** `workflow.trigger.fired`, `workflow.trigger.skipped` (motivos: `author`, `busy`, `paused`, `budget`, `undeclared`, `plugin_inactive`, `plugin_events_off`, `refused`, `no_workflow`, `invalid`) e `workflow.poll.failed`, nos catálogos do protocolo e do daemon (contagens 179 e 181).
- **Chaves novas:** `workflows.triggers.authors`, `authors_list`, `plugin_events`, `poll.mode`, `poll.interval` (mínimo `1m`), `poll.on_error`, e as [proposta] `poll.backoff_max` (`1h`), `poll.limit` (30, máximo 100) e `event_poll` (`2s` ou `off`).
- **Aceite próprio:** com o relógio falso (`service.test.ts`): a issue nova dispara uma vez (e não de novo após reinício); o autor fora da lista é pulado; o vínculo ocupado segue `queue`, `skip` e `replace`; o evento de plugin não declarado não dispara (e o declarado dispara); o erro de sondagem segue `backoff` (com dobra e teto) e `pause_binding`. Também: `pr_opened`, `ci_failed` (um disparo por sha), filtros de rótulo, `poll.mode: off`, vínculo pausado ou sem orçamento não olhado, `start`/`stop` sem timer sobrando. Mais testes de `poll-loop`, `seen`, `authors`, `types`, `plugin-events`, `fire`, da configuração e do manifesto.
- **Desvio da D3 (aceito pelo dono em 2026-11-28, por múltipla escolha: "Aceitar"):** a D3 fala em um laço "sobre os `wakeups` que já existem". O laço dorme no `Clock` e guarda em memória o próximo olhar de cada fonte, porque a tabela `wakeups` serve ao perfil que espera cota e tem uma linha por perfil. O "uma vez só" continua durável pelo livro e pelo id da execução. Registrado também na N312 do docs/13.
- **Escolhas do Claude (decidido pelo dono em 2026-11-28, "Aceitar todas"):** valem como estão:
  - o laço dorme no `Clock` e guarda em memória o próximo olhar de cada fonte, em vez de usar a tabela `wakeups`, que serve ao perfil que espera cota e é uma linha por perfil;
  - duas portas estreitas injetadas, `PullRequestLister` e `CollaboratorCheck` (e o `CiReader`), porque `CodeHost` e `IssueTracker` não listam PRs nem dizem quem é colaborador;
  - o filtro de autor é uma chave global, não um campo do gatilho;
  - `pause_binding` reaproveita o motivo `producer`, porque não existe motivo de erro de sondagem;
  - o livro em `workflow-triggers.json`, com o limite de 5000 chaves por vínculo e a fila de 100 eventos;
  - os eventos do próprio gatilho não disparam; o vínculo novo não responde ao histórico;
  - as chaves `poll.backoff_max`, `poll.limit` e `event_poll`;
  - a lista `authors_list` também vale no modo `collaborators`;
  - o tipo do gatilho como texto livre no evento, e os nomes dos motivos de `skipped`.
- **[N] Falta para o P10 (agora P10a):** ligar `createWorkflowTriggers` na composição do daemon (`start` ao subir, `stop` ao descer) com o `WorkflowRuntime`, a `WorkflowLibrary`, os `WorkflowBindings`, o registro de plugins e `repoOf` (o repositório do projeto de cada cenário); escrever os adaptadores reais de `PullRequestLister` e `CollaboratorCheck` sobre o GitHub (hoje só falsos nos testes); e a superfície de rotas e CLI que cria vínculos com `triggers` e pede um olhar (`pass`). [N] Sem isso o laço não roda no daemon real, e sem `pullRequests` os gatilhos `pr_opened` e `ci_failed` falham o olhar com `AdapterUnavailable` e seguem `poll.on_error`.

### P7. Porta `IssueTracker` (D4)

**Arquivos:** `core/src/ports/issue-tracker.ts` (novo), `core/src/ports/code-host.ts` (`fetchPullRequest`, `fetchCiLog`; o contrato passa a `0.2.0`), `adapters/codehost-github/src/` (as duas portas), `sdk/src/conformance/issue-tracker.ts`, o falso com diário, `daemon/src/code-host.ts` (`adapters.issue_tracker`).

- `IssueTracker`: buscar e listar issues (com filtro de rótulo, autor e data), comentar em issue e em PR, pôr e tirar rótulo.
- **[proposta]** O log de CI e os dados do PR ficam na `CodeHost`, que é onde o GitHub os serve; só issue, comentário e rótulo vão para a porta nova.
- **Aceite próprio:** a suíte de conformidade passa no falso e no adaptador GitHub (este com o `gh` falso dos testes de hoje); o guia do docs/25 ganha a porta.

**Como ficou** (2026-11-25, [V] com os testes locais de core, sdk, adaptador GitHub, protocol e daemon):

- Porta `IssueTracker` 0.1.0 em `core/src/ports/issue-tracker.ts`. Ela busca e lista issues (filtro de estado, de todos os rótulos, de autor e de data, `limit` de 1 a 100), comenta em issue e em PR, e põe e tira rótulo. Os erros são `NotFound` para número ausente ou do outro tipo e `InvalidInput` para entrada ruim. O falso tem diário e fica em `core/testing`.
- Na `CodeHost` (contrato `0.2.0`): `fetchPullRequest` (corpo, autor, rótulos e sha da cabeça) e `fetchCiLog` (as rodadas do sha, com o log das que falharam, cortado no tamanho pedido). O `LocalCodeHost` responde pelo PR gravado, com autor `local` e CI vazia.
- Adaptador GitHub (`GithubIssueTracker`): `gh api` sobre a API REST, com a autenticação do próprio `gh`, as mesmas opções do code host e o `gh` falso dos testes. A lista pula os PRs que a API mistura nas issues e lê no máximo 5 páginas.
- Suítes `describeIssueTrackerConformance` e as novas da `describeCodeHostConformance`, no falso e no adaptador GitHub.
- No daemon: a chave `adapters.issue_tracker` (`same_as_code_host`, o padrão; `github`; `none`). Com o code host `auto`, o tracker segue o code host de cada repositório. O code host e o tracker do GitHub saem de uma montagem só, que lê o token uma vez. Quando o tracker `github` não pode ser montado, há aviso e o evento `daemon.notice` `issue_tracker_unavailable`, e as chamadas caem em `AdapterUnavailable` com o motivo.
- Escolhas [proposta], que vão ao dono:
  - o log de CI e os dados do PR ficam na `CodeHost`;
  - o mapeamento `queued`;
  - os limites de página (`MAX_LIST_PAGES = 5`) e de lista;
  - `ghost` para conta apagada e `local` como autor do code host local;
  - sem tracker quando o code host é `none` ou `fake`;
  - REST pelo `gh api`, com as mesmas opções do code host;
  - o `remote` das opções, que o `gh` não usa;
  - o evento `issue_tracker_unavailable`;
  - o padrão `same_as_code_host`.

### P8. Tipos de passo do code host e a aprovação

**Arquivos:** `daemon/src/workflows/steps/codehost/*` (novo), `daemon/src/workflows/untrusted.ts`.

- `fetch_issue`, `fetch_pr`, `fetch_ci_log`, `comment` e `label`. O `comment` e o `label` são efeitos `external_write` com chave de idempotência.
- A aprovação antes de push, comentário e rótulo segue `workflows.security.require_approval`. O validador do P1 já recusa a definição que não a tem; o runtime confere de novo.
- O texto que vem de fora (corpo de issue, comentário, log) chega marcado como não confiável no prompt do Ator (docs/24 §9), e o modo `mark_and_truncate` corta pelo tamanho.
- **Aceite próprio:** um comentário sem aprovação não sai; um `kill -9` entre a aprovação e o comentário não comenta duas vezes.

**Como ficou** (2026-11-27, [V] com os testes locais de protocol e daemon; o `kill -9` roda sobre o build, com `vitest.chaos.config.ts`; PR #416; as escolhas do Claude foram aceitas pelo dono em 2026-11-28):

- Os cinco passos estão em `workflows/steps/codehost/`. Eles leem as portas `CodeHost` e `IssueTracker` pelo `StepDeps.codeHost` (opcional; sem ele os passos falham com `code_host_unavailable`). Quem monta o runtime junta `CODE_HOST_STEP_RUNNERS` à lista genérica e chama `registerCodeHostEffects`; a lista padrão continua `GENERIC_STEP_RUNNERS`.
- `fetch_issue`, `fetch_pr` e `fetch_ci_log` só leem, sem efeito no diário. A saída tem os campos tipados, para as condições das arestas, e `text` e `log`, que são o que vai ao prompt. O número vem de `params.number` ou da entrada `issue` ou `pr` da execução. O `fetch_ci_log` dá `failed` e `checks` (os nomes das rodadas que falharam) e guarda o fim do log.
- `comment` e `label` passam por `runEffect` (`external_write`, tipos `workflow.comment` e `workflow.label`), com a chave `<run>:<nó>:<visita>`. O comentário leva no fim um marcador oculto com a chave (`<!-- otheater-effect: ... -->`), e o verificador procura por ele no tracker. O rótulo se repete sem dano, então o verificador dele sempre diz `not_done`.
- A aprovação: o runtime guarda `approvals` no estado da execução (soma 1 quando um `approval` termina com sim), e `comment` e `label` conferem `workflows.security.require_approval` de novo. Sem aprovação o passo falha com `approval_required`, o evento `workflow.write.refused` sai e o tracker nem é chamado. O `approval` passou a emitir `workflow.approval.requested` e `workflow.approval.resolved`.
- O texto de fora vem em `<untrusted-text source="...">`, com um aviso fixo de que é dado e não instrução. Dentro do texto, qualquer `<untrusted-text` ou `</untrusted-text` é reescrito, para ele não fechar o bloco. `mark_and_truncate` corta em caracteres (nunca no meio de um par substituto) e emite `workflow.untrusted.truncated`.
- Chaves novas: `workflows.security.require_approval` (`[push, comment, label]`, `none` ou lista), `untrusted_text` (`mark_and_truncate`, `mark`), `untrusted_max_chars` (20000) e `workflows.codehost.comment_marker` (`on`, `off`).
- Aceite: [V] sem aprovação o comentário não sai, nem com a definição que passou pelo validador; [V] com `kill -9` em `after_intend`, `after_execute` e `after_resolve` entre a aprovação e o comentário, o tracker fica com um comentário só e a execução termina `done` (`comment.chaos.test.ts`, processo filho e SQLite em disco); [V] os mesmos pontos em processo (`codehost.test.ts`).
- Limite: a porta `IssueTracker` não lista comentários. A busca do comentário pelo marcador é um gancho (`findComment`) que o daemon liga; sem ele, depois de uma queda no meio do comentário o passo falha com `effect_ambiguous` (um comentário, nunca dois), e [V] isso também está testado.
- Os tipos dos passos (`CodeHostStepDeps`, `CommentFinder`, `FoundComment`) ficam em `steps/codehost/deps.ts`, para o `steps/types.ts` não importar o `support.ts` (a CI pegou o ciclo no `no-circular`).
- **Escolhas do Claude (decidido pelo dono em 2026-11-28, "Aceitar todas"):**
  - o `approvals` no estado da execução (o log não se consulta por execução);
  - o marcador oculto no comentário e o gancho `findComment` (e, como seguimento, um `listComments` na porta, no P7);
  - o formato do bloco `<untrusted-text>` e do corte, e os nomes `text`, `log`, `url` e `head_sha` na saída;
  - o padrão de 20000 caracteres e de `mark_and_truncate`;
  - os eventos `workflow.approval.requested`, `workflow.approval.resolved`, `workflow.write.refused` e `workflow.untrusted.truncated` (os dois primeiros têm o nome do plano; os campos são [proposta]);
  - as razões de falha `approval_required`, `number_missing`, `comment_body_missing`, `label_nothing_to_do` e `code_host_unavailable`;
  - o corpo do comentário literal, sem interpolação de parâmetros.

### P9. Pacotes de workflow (N298, D5)

**Arquivos:** `daemon/src/workflows/packages/` (novo): `install.ts`, `git-source.ts`, `sshsig.ts`, `permissions.ts`.

- Fontes: pasta ou arquivo, e git com ref fixa (sha; uma branch ou tag é resolvida para o sha na instalação e gravada).
- As permissões (ferramentas, plugins exigidos, efeitos externos) são mostradas antes de instalar.
- Assinatura SSHSIG, conferida com `ssh-keygen -Y verify` contra `workflows.packages.trusted_keys`. Sem `ssh-keygen` no `PATH`, um pacote assinado conta como não conferido e segue `workflows.packages.unsigned`.
- **Aceite próprio:** com chaves geradas no teste, a assinatura válida instala, a inválida é recusada, a ausente pede confirmação (`confirm`) ou é recusada (`reject`); a ref muda no remoto e o pacote instalado não muda.

**Como ficou** (2026-11-28, [V] com 83 testes locais do pacote, os de protocol e o `ssh-keygen` real; PR #417; as escolhas do Claude foram aceitas pelo dono em 2026-11-28):

- Módulos novos em `daemon/src/workflows/packages/`:
  - `install.ts`: `WorkflowPackageInstaller` (`preview`, `install`, `remove`, `list`, `get`), com a política `decidePolicy`;
  - `source.ts` (pasta ou arquivo), `git-source.ts` (git com ref fixa, sobre o `fetchGit` dos plugins: sem hooks, ref resolvida para o commit, `.git` apagado), `manifest.ts`, `sshsig.ts`, `permissions.ts`, `registry.ts` (o arquivo `workflow-packages.json` no diretório de dados) e `config.ts`.
- Formato:
  - uma pasta tem `package.yaml` (id, versão e, por arquivo de workflow, o sha256) e a assinatura `package.yaml.sshsig`: uma só assinatura sobre os bytes do manifesto cobre todos os arquivos;
  - um arquivo de workflow sozinho é um pacote de um workflow, com a assinatura em `<arquivo>.sshsig`;
  - o namespace SSHSIG é `otheater-workflow-package`.
- Assinatura: o JS só lê o SSHSIG para separar a inválida (malformada, outro namespace) da não conferida (chave fora de `trusted_keys`, sem `ssh-keygen`, tempo esgotado). O `verified` vem sempre do `ssh-keygen -Y verify` (código 0 e `Good "` na saída). Estados: `verified`, `invalid`, `unverified`, `absent`, `skipped` (`signature: off`).
- Política: a `invalid` é sempre recusada (evento `workflow.package.signature_failed`); `signature: require` recusa a ausente e a não conferida; com `unsigned: reject` também; com `unsigned: confirm` a instalação pede a confirmação `unsigned`. Uma atualização que traz permissão nova pede ainda `new_permissions`.
- Permissões mostradas na pré-visualização: ferramentas, plugins exigidos e efeitos externos (escritas públicas e ferramentas que escrevem). O registro guarda as permissões da versão atual (troca, não soma).
- Instalação: tudo ou nada (valida todos os workflows antes de gravar). Versão igual com conteúdo igual é `unchanged` e não escreve nada; versão igual com outro conteúdo, ou workflow que já é de outro pacote, é `Conflict`. Grava com `activate: false` e ativa conforme `workflows.packages.activate`. Se algo falha no meio, desfaz: apaga o que criou e reativa as versões que estavam ativas. As instalações são serializadas.
- A ref que muda no remoto não muda o instalado: a definição fica na biblioteca, e o registro guarda `{url, ref, commit}`. Ver o novo estado é uma nova instalação.
- Config: bloco `workflows.packages` em `config.ts`: `sources`, `signature`, `trusted_keys`, `unsigned` (as do plano) e, escolhas do Claude, `activate` (`when_none`, `always`, `never`), `fetch_timeout` (2m), `verify_timeout` (15s), `max_workflows` (50) e `ssh_keygen` (`auto`, ou o caminho do programa).
- Eventos novos no catálogo (`protocol/src/workflow-package-events.ts`): `workflow.package.installed`, `workflow.package.removed` e `workflow.package.signature_failed`. Sozinho, este PR leva o daemon a 171 eventos e o registro a 173; com o P8 já na main, somam 175 e 177.
- Aceite próprio (`install.test.ts`, com chaves Ed25519 geradas no teste e o `ssh-keygen` real, `describe.skipIf` se ele faltar): a assinatura válida instala sem confirmação; a adulterada e a de outro namespace são recusadas, mesmo com `confirm`; a ausente pede confirmação (`confirm`) ou é recusada (`reject`); a chave não confiável e a falta do `ssh-keygen` seguem `unsigned`; a branch que anda no remoto não muda o pacote instalado, a biblioteca nem o registro, e uma nova pré-visualização já mostra a versão nova.
- Limites desta etapa:
  - o instalador não está ligado à composição do daemon nem às rotas (`ot flow install` é do P10);
  - o store não tem desativar: um pacote com versão ativa não sai (`Conflict`); o P10 acrescenta o desativar;
  - `npm` não é fonte (recusada).
- **Escolhas do Claude (decidido pelo dono em 2026-11-28, "Aceitar todas"):** o formato do pacote (`package.yaml` com o sha256 de cada arquivo e uma assinatura só, o arquivo sozinho com `<arquivo>.sshsig`, o namespace `otheater-workflow-package`); os cinco estados da assinatura; as confirmações `unsigned` e `new_permissions`; o registro em `workflow-packages.json`, que guarda as permissões da versão atual; a instalação tudo ou nada, com `unchanged` e `Conflict`; as chaves `activate`, `fetch_timeout`, `verify_timeout`, `max_workflows` e `ssh_keygen`, com os padrões acima; e o desativar no P10.

### P10. A peça pela definição (P10a) e a API e a CLI (P10b) (N297)

**Divisão (dono, 2026-11-28, por múltipla escolha: "Dividir o P10"):** o P4 e o P12 dependem de a peça rodar pela `play.yaml`, que o P10 herdou do P3. Por isso o P10 se divide em dois. O **P10a** vai primeiro e sozinho:
- liga o `PlayStageHost` e o `createPlayStepRunners` ao runtime, a peça passa a rodar pela `play.yaml` e o `playMachine` sai, valendo o critério 4;
- monta o `createWorkflowTriggers` do P6 na composição do daemon;
- escreve os adaptadores GitHub de `PullRequestLister`, `CollaboratorCheck` e `CiReader`.

Depois, o P4 e o P12 correm em paralelo. O **P10b** vem por último, com o resto desta seção: as rotas, a CLI e o desativar.

**Arquivos:** `daemon/src/api/routes/workflows.ts` (novo), `docs/reference/api-routes.json`, `daemon/src/commands/flow.ts` (novo), `client/src/` (os métodos da API).

- As rotas são `validate`, `simulate` (com o `fake-agent`, limitada por `workflows.simulate.max_steps`), `save`, `activate`, `diff`, `list`, `install`, `bindings` e `runs`.
- A CLI é `ot flow validate|simulate|save|activate|diff|list|install|bind|pause|resume|stop`.
- Ativar não reinicia o daemon.
- **Aceite próprio:** os comandos de ponta a ponta contra o daemon de teste; `activate` com uma peça em curso segue a N295.
- **Herdado do P3 e do P9 (dono, 2026-11-28):**
  - a troca da máquina da peça pela definição: ligar o `PlayStageHost` e o `createPlayStepRunners` ao runtime, a peça passar a rodar pela `play.yaml` e o `playMachine` escrito à mão sair; o critério 4 continua valendo (a suíte da máquina e os e2e da peça passam sem mudar o que conferem);
  - o desativar de uma versão na biblioteca, para um pacote com versão ativa poder sair (`ot flow` e a rota).

**Como ficou (P10a)** (2026-11-28, PR #423; [V] com os testes locais de `codehost-github` e `daemon`; sem rede, sem cliente real; as rotas, a CLI e o desativar são do P10b; as escolhas do Claude foram aceitas pelo dono em 2026-11-28):
- **Decisões do dono (2026-11-28, por múltipla escolha):**
  - a troca da máquina (o desvio abaixo) segue por **ponte, e a troca depois**. O P12 cria o tipo de passo `run_play`, que abre uma peça pelo `PlayRunner` atual, e o P4 aplica a N295 ao motor genérico. A troca virou o passo **P10c**, sozinho, depois do P4 e do P12 e antes do P16, ainda com o critério 4. A D2 (N311) continua valendo: a máquina sai, só que no P10c;
  - as escolhas [proposta] deste bloco foram aceitas como estão ("Aceitar todas");
  - com `event_poll: off`, o laço de eventos nem começa; a correção vai no P12, que toca os gatilhos.
- **Os leitores do code host para os gatilhos** (`adapters/codehost-github/src/repo-reader.ts`): `GithubRepoReader`, com `listOpen({repo, since, limit})` para o `PullRequestLister` e `isCollaborator({repo, login})` para o `CollaboratorCheck`, sobre o mesmo `gh api` do adaptador (mesmas opções, mesmo lançador, mesmo token do cofre). O `CiReader` é o próprio `CodeHost` composto (`fetchCiLog`), então não ganhou classe. [V] testados contra o `fake-gh` (4 testes novos; os 66 do pacote passam).
  - [proposta] Uma classe à parte, fora da porta `CodeHost` (0.2.0), para não mudar a porta. Mudar a porta fica com o dono.
  - [proposta] Colaborador é quem tem `admin` ou `write`; `read` fica de fora, porque num repositório público todo mundo o tem.
  - [proposta] `listOpen` lê no máximo 5 páginas de 100 (`MAX_PAGES`), para no primeiro item mais velho que `since` e ordena por atualização, da mais nova para a mais velha. Um login que o GitHub não aceita (conta `[bot]`, caminho com `..`) responde `false` sem chamar a API; 404 responde `false`; qualquer outra falha da API é lançada, para ninguém ler "falhou" como "não é colaborador".
- **A composição do motor** (`daemon/src/workflows/compose.ts`, novo; `compose.ts`, `code-host.ts` e `daemon.ts`): `composeWorkflows` monta a biblioteca, os vínculos, o runtime (só os `StepRunner` genéricos e os do code host), o registro de verificadores de efeito e os gatilhos. No `startDaemon`:
  - os verificadores de efeito entram no `reconcileBeforeResume` (um efeito de workflow cortado por queda é resolvido antes de qualquer retomada);
  - `runtime.resumeAll()` roda depois do `resumeAll` das peças, e as execuções recusadas viram aviso no log;
  - `triggers.start()` roda por último, depois de tudo o que pode falhar na subida, e `triggers.stop()` e `runtime.stop()` são os primeiros passos do desligamento sobre os workflows (antes de a orquestração quiescer);
  - com `workflows.triggers.poll.mode: off` o laço do code host não chama o tracker, a lista de PRs, o CI nem a checagem de colaboradores (o laço dos eventos segue o `event_poll`). [V] 2 testes novos em `daemon-workflows.test.ts` (relógio falso: olha na subida e a cada intervalo, para ao parar, e `off` não chama nada).
  - [proposta] Os portos de `pull_requests` e `collaborators` por `adapters.code_host`: `github` usa o leitor; `auto` (padrão) escolhe por repositório e, onde o code host é o local, a chamada falha com `AdapterUnavailable` e o motivo (`AutoCodeHost.reasonFor`), de modo que a sondagem daquele vínculo falha com mensagem clara e segue o `poll.on_error`; `none`, `fake` e um `codeHost` sobrescrito não têm leitor. As sobrescritas `pullRequests` e `collaborators` (testes) trocam cada porta. [V] 3 testes novos em `compose.test.ts`.
  - [proposta] Sem localizador de comentários (`findComment`): um `comment` cortado por queda termina `effect_ambiguous`, em vez de arriscar um segundo comentário (a porta `IssueTracker` não lista comentários).
  - [proposta] A composição só existe quando há code host e tracker (sempre, fora de sobrescritas que os tirem).
  - [V] Efeito colateral nos testes: os laços dos gatilhos dormem no `Clock` do daemon, então um teste que avança um relógio falso por dias (`daemon-directives.test.ts`, `command-routes.test.ts`) passou a rodar dezenas de milhares de voltas e estourava o tempo. Os dois testes agora configuram `triggers.poll.interval: 1d` e `event_poll: 1d` (o que conferem não mudou). [N] O P6 deixa o laço dos eventos dar volta a cada 2 s mesmo com `event_poll: off` (sem fontes, só dorme); não mudei o P6, mas vale o dono decidir se o laço deve nem começar nesse caso.
- **Desvio: a troca da máquina da peça pela definição NÃO foi feita no P10a.** O `playMachine` continua em `daemon/src/pipeline/` e o `play.yaml` continua só conferindo a máquina (`assertPlayFlowLinked`); `PlayStageHost` e `createPlayStepRunners` continuam sem ligação ao runtime, e as cinco diferenças do P3 não foram resolvidas. O critério 4 ficou intacto, porque nenhum teste da suíte da máquina nem do e2e da peça mudou. Os motivos [V]:
  - o `PlayRunner` é dirigido por evento (`send(playId, evento)`, com a caixa de saída transacional e o `resumeAll` por snapshot do XState), e o `WorkflowRuntime` é dirigido por passo; trocar um pelo outro muda o formato do snapshot e do ponto de retomada, que o caos da Fase 11 (I1 a I8) confere. As cinco transições que a máquina tem e a definição não tem (`CRITIQUING -> PLANNING`, `DECIDING -> PLANNING`, `DELIVERING -> SCRIPTING`, `PLANNING -> AWAITING_PRODUCER`, `REVIEWING_SCRIPT -> INTEGRATING`) pedem saídas novas nos tipos de passo, e o roteiro manda parar e relatar quando o critério 4 não puder ser cumprido de algum jeito, em vez de decidir sozinho;
  - os dois motores convivem sem conflito: o `PlayRunner.resumeAll` pula o que não é `flowId: 'play'` e o `WorkflowRuntime.resumeAll` pula o snapshot que não passa em `SavedRunSchema`; o `workflows.legacy_snapshot`, o `assertPlayFlowLinked`, os ganchos do P14 e o `ask_director` do P15 continuam como estavam.
- **Fica para o P10b (e a troca da máquina, a decidir):** a troca da máquina (exige decidir as cinco diferenças e a forma do snapshot da peça), as rotas e o `ot flow`, o desativar de uma versão, a exposição da biblioteca e dos vínculos no `DaemonHandle`, a instalação da `play` embutida na biblioteca na subida (hoje o teste a instala à mão), o localizador de comentários e o canal do chat para `onBudgetExhausted` (a composição o deixa sem destino).

**Como ficou (P10b)** (2026-11-28; [V] com os testes locais de `core`, `codehost-github`, `protocol`, `client`, `daemon` e `tui`, com o `fake-gh`, o `fake-agent` e o relógio falso; sem rede, sem cliente real; não mexi no que é do P10c):
- **As rotas** (`daemon/src/api/routes/workflows.ts`, registradas em `protocol/src/api/workflows.ts` e em `docs/reference/api-routes.json`): `validate`, `simulate`, `save`, `activate`, `deactivate`, `diff`, `list` (versões), `install` (e a lista e a remoção de pacotes), `bindings` (criar, listar, pausar, retomar, parar) e `runs`. O `client` ganhou 17 métodos. [V] testes de rota com o motor montado como o daemon o monta.
- **A CLI** (`daemon/src/commands/flow.ts`): `ot flow validate|simulate|save|activate|deactivate|diff|list|install|bind|pause|resume|stop`, com ajuda (`ot help flow`) e catálogos `en` e `pt-BR`. Os erros da API saem com o código e os `issues`. Guia de uso na seção 7 do `docs/27`. [V] 30 testes de `flow.test.ts` contra o daemon de teste (sem rede): o `main()` só cobre o uso, a ausência de daemon e a ajuda; o resto chama `runFlowCommand` com um cliente montado no rig, porque o `main()` não aceita um cliente injetado.
- **Na biblioteca e na composição:**
  - o desativar de uma versão (`deactivate`), com o evento e sem versão ativa depois;
  - `running_on_change` (`pin` ou `migrate_at_safe_point`) e `onActivated`: a ativação com peça em curso segue a N295 e a resposta diz o modo; a migração que falha vira `daemon.notice` (`workflow_migration_failed`);
  - `require_approval` chega aos validadores;
  - a biblioteca e os vínculos no `DaemonHandle`;
  - a `play` embutida é instalada na subida, se faltar;
  - `onBudgetExhausted` tem o canal do chat (tipo novo `workflow_budget` em `scenario.system_message`, mostrado na TUI) e o evento do protocolo;
  - o localizador de comentários é uma porta à parte (`workflows/comment-finder.ts`), com o verificador de `comment` resolvendo o efeito cortado por queda em vez de `effect_ambiguous`.
- **Chaves de configuração novas:** `workflows.simulate.max_steps` (padrão 200) e `workflows.simulate.on_limit` (`truncate`, o padrão, ou `fail`).
- **[proposta] (perguntas ao dono; nada aqui decide o `docs/13`):**
  1. `simulate` é um passeio seco pelo grafo, sem rodar o `fake-agent`: os executores dos passos da peça só ligam no P10c. Troca por rodar o `fake-agent` quando o P10c ligar.
  2. O localizador é uma porta separada (`IssueCommentLister`), fora do `IssueTracker`, para não mudar a porta.
  3. `deactivate` deixa o workflow sem versão ativa (em vez de reativar a anterior).
  4. A triagem `ask_director` fica fora do `github-issues` [N]: ela é uma ferramenta do Ator, não um tipo de passo, e o yaml pronto não muda (`ready-yaml.ts` continua igual ao `.yaml`).
  5. A instalação de pacote é em duas fases (prévia, depois `approvedHash`); se o pacote mudou entre as duas, a resposta é 409 `conflict`. Foi acrescentada a remoção de pacote.
  6. `bind` copia os gatilhos da definição no daemon; `triggers: []` quer dizer nenhum.
  7. A resposta de `activate` traz o `runningOnChange`.
  8. Rotas a mais do que o plano listava: ler uma versão, listar pacotes e remover pacote.
  9. O localizador lê até 1000 comentários; uma conversa maior sem marca faz o verificador responder `ambiguous`.
  10. O aviso do chat é o tipo `workflow_budget` em `scenario.system_message`.
  11. O `daemon.notice` ganhou o tipo `workflow_migration_failed`.
  12. A `play` embutida é instalada na subida, se faltar (não sobrescreve).
  13. O instalador é composto com `process.env` e `process.cwd()`.
  14. As mensagens das rotas estão em inglês (como as outras); as da CLI, nos catálogos.
  15. As chaves `workflows.simulate.max_steps` e `workflows.simulate.on_limit`, acima, e os padrões.
  16. A forma da CLI: `list <o quê>`; `activate <id> <versão>` ou `<id>@<versão>`; `simulate <arquivo | id[@versão]>`; `install` em duas chamadas com `--approve <hash>`; simulação truncada sai com 0 e recusa com 1; as opções novas (`--workflow`, `--state`, `--input`, `--outputs`, `--fail`, `--activate`, `--approve`, `--range`, `--params`, `--triggers`, `--budget`, `--period`, `--concurrency`, `--on-busy`); `--until` só com dígitos vira número (época em ms); reaproveita `chat.noDaemon` e `chat.connectFailed`.
- **Fica de fora:** a troca da máquina da peça (P10c), a triagem do Diretor no `github-issues` [N] e a tela da TUI (P11). [N] Nada foi exercitado com GitHub, modelo ou cliente reais.
- **Decisões do dono (2026-11-28, por múltipla escolha):**
  - as 16 escolhas [proposta] acima foram aceitas ("Aceitar todas");
  - o `simulate` rodando o `fake-agent` (em vez do passeio seco) e a triagem pelo Diretor no `github-issues` passam ao **P10d**.

**Como ficou (P10c)** (2026-11-28; [V] com tsc, lint e prettier nos arquivos tocados e os testes locais de `workflows`, `protocol` e `daemon`; sem rede e sem cliente real; **a troca da máquina NÃO foi feita**, por causa do critério 4, e o passo ficou parcial):
- **Troca da `playMachine` pela `play.yaml`: parada e relatada, como o roteiro manda.** O critério 4 (a suíte da máquina e os e2e da peça passam sem mudar o que conferem) não pode ser cumprido por uma troca direta. Os motivos [V], lendo o código:
  - a peça é dirigida por **evento no tempo** (`PlayRunner.send`, os handlers, a API e os comandos de barra, a pausa, os prazos), e o `WorkflowRuntime` roda **passos que bloqueiam** e devolvem uma saída. O `PlayStageHost` roda os efeitos de **um** estágio; o que a máquina faz **dentro** do estágio existe só nela: as tentativas, os pontos de julgamento do Diretor, o menu e o `limitBonus`, os reinícios estruturais, a pausa e as decisões. Passar isso para os passos é reescrever a lógica que a suíte da máquina afirma;
  - a tabela `plays` e todos os consumidores (API, TUI, cliente, caos) usam `flowId: 'play'` e o `PlayState` em maiúsculas; o runtime guarda estados em minúsculas e o snapshot `{workflow, born, machine, runtime}`. A suíte (`machine.test.ts`) e o `Model` afirmam direto sobre o `playMachine`, então tirar a máquina muda o que elas conferem;
  - as cinco transições que a máquina tem e a definição não tem (`CRITIQUING -> PLANNING`, `DECIDING -> PLANNING`, `DELIVERING -> SCRIPTING`, `PLANNING -> AWAITING_PRODUCER`, `REVIEWING_SCRIPT -> INTEGRATING`) pedem saídas novas nos tipos de passo, uma decisão de desenho que é do dono.
  - **Perguntas ao dono (a decidir; marcadas [proposta], nada foi decidido por mim):**
    1. **A) Reescrever por estágio:** um redutor por estágio (a lógica de dentro do estágio sai da máquina e vai para o passo), um driver da peça sobre o runtime e um `Model` novo; a suíte da máquina é substituída por uma equivalente, com o dono aceitando que o critério 4 vira "mesmos casos, novo alvo". É o caminho mais fiel à D2 e o maior.
    2. **B) Passo híbrido:** um único tipo de passo (`play`) que roda a máquina atual por dentro, e a `play.yaml` descreve só as quatro ou cinco fases visíveis. Mantém o critério 4 como está, mas a `play.yaml` deixa de ser a definição de cada estado e a D2 (N311) fica pela metade.
    3. **C) Ficar com a ponte** (o `run_play` do P12) e a máquina para a 1.0 do produto, revendo a D2.
  - [V] Nada da suíte da máquina nem dos e2e da peça mudou. O `assertPlayFlowLinked`, os ganchos do P14, o `ask_director` do P15 e o `workflows.legacy_snapshot` ficaram como estavam, porque a máquina continua no lugar.
- **A saída de um nó nos nós seguintes (interpolação)** [V]: `packages/workflows/src/interpolation.ts` (novo) e `validate.ts`.
  - [proposta] A sintaxe: `${nodes.<nó>.<campo...>}` e `${inputs.<nome>}` em parâmetros de texto; `$${` escreve um `${` literal. Uma referência sozinha mantém o tipo do valor; com texto em volta, só texto, número ou booleano.
  - O validador ganhou os códigos `interpolation_syntax` e `interpolation_ref` (o nó existe e chega antes do que o lê por alguma aresta, o campo existe no tipo de saída do passo, a entrada é declarada). Em execução, valor ausente falha o passo com `interpolation_unresolved` no `workflow.step.finished`, nunca vira texto vazio.
  - O runtime guarda no snapshot (`runtime.outputs`, `default({})`, então snapshots antigos leem) só a saída dos nós que algum parâmetro lê, e mantém o valor na retomada depois de uma queda.
  - [V] 167 testes do pacote `workflows` (interpolação, validador) e 3 novos em `runtime.test.ts` (o valor passa, a falha tem o motivo, sobrevive a reinício). O `body_from` do `comment` valia nesta data (saiu no P10e, 2026-11-28); os workflows prontos **não** foram trocados por `${nodes.<nó>.summary}` [proposta: trocar depois, com o dono].
- **Cancelar a execução cancela a peça que o `run_play` abriu** [V]:
  - [proposta] O `StepRunner` ganha o gancho opcional `onCancel(ctx)`; o runtime o chama quando a execução é **cancelada** (não quando o daemon só para: o sinal `stop` é outro) e também quando o `cancel` pega uma execução que a retomada ainda não assumiu. `PlayRunPort` ganhou `cancel(playId, reason)` (`cancelled`, `already_final` ou `not_found`), que o adaptador faz por `runner.send(playId, {type: 'CANCEL'})`.
  - Pela regra de situações viram eventos, o novo evento `workflow.play.cancelled` (`runId`, `node`, `play`, `outcome` = `cancelled`, `already_final` ou `failed`, `detail`) é escrito quando o cancelamento da peça é pedido, falha ou a peça já tinha acabado. O catálogo foi de 184 para 185 tipos do protocolo (187 no registro do daemon). Uma falha do cancelamento não impede a execução de terminar `cancelled`; a peça que seguiu rodando fica com o Produtor, e o evento é como ele (e os ganchos) ficam sabendo.
  - [V] 6 testes novos em `run-play.test.ts` (cancelada, já terminada, falha, nó que nunca abriu peça, parada do daemon sem cancelar a peça, cancelamento depois de um reinício) e 2 de payload em `workflow-play-events.test.ts`.
- **N295 sobre a peça (parcial):**
  - [V] A fixture de teste `daemon/src/workflows/fixtures/play-2.1.yaml` (não é definição entregue): a `play.yaml` 2.0 com `plan_reviews: 3` e o `migrate_from` de cada nó.
  - [V] `workflows/play-migration.test.ts` (4 testes) roda a `play.yaml` **de verdade**, no runtime genérico, com um `PlayStageHost` **falso** que responde cada estágio: a nascida na 2.0 fica na 2.0 com `pin`; com `migrate_at_safe_point` o pedido espera o estágio em curso, migra entre dois estágios (do `scripting` para o `scripting`), termina na 2.1 nascida na 2.0, cada estágio uma vez, e um reinício antes do ponto seguro mantém o pedido. [N] Isso prova a definição, o mapa e o runtime, **não** o código dos estágios.
  - [N] **Não feito:** o caos I1 a I8 sobre a `play` 2.0 e o complemento do I3 e do I6 (docs/26, P4). Eles dependem de a peça rodar pelo runtime, ou seja, da troca acima; sobre o `PlayRunner` eles já rodam, como na Fase 11. O `workflows/migration.chaos.test.ts` do P4 segue sobre o par gerado do fluxo genérico.
- **Desvios do docs/24 (seção 11) que dependem da peça: ficam pendentes** (`ci-fix` na mesma branch, `pr-review` só com o Crítico, a aprovação depois do trabalho, `Fixes #N`), todos atrás da troca da máquina. Não comecei esta parte: o roteiro a pede só com 1 a 3 verdes, e o item 1 não está.
- **Docs tocados:** docs/24 (a seção 5 ganha a interpolação e dois códigos de validação) e docs/27 (a observação sobre as saídas de um nó). A linha do P10c na tabela **não** foi mexida.
- **Perguntas ao dono (resumo):** (1) A, B ou C para a troca da máquina; (2) aceitar a sintaxe `${nodes...}` e `$${`; (3) aceitar o gancho `onCancel` e o evento `workflow.play.cancelled`; (4) trocar o `body_from` dos workflows prontos pela interpolação; (5) como completar I3 e I6 e o caos da 2.0 (junto com a troca).
- **Decisões do dono (2026-11-28, por múltipla escolha):**
  - a troca da máquina segue pela **opção A, reescrever por estágio**, num passo próprio, o **P10d**, depois do P10b e antes do P16. O critério 4 passa a ser "os mesmos casos, com novo alvo": a suíte da máquina e o `Model` são substituídos por equivalentes. O caos I1 a I8 sobre a `play` 2.0, o I3, o I6 e os desvios do docs/24 §11 que dependem da peça vão junto;
  - as escolhas [proposta] deste bloco foram aceitas ("Todas acima"): a sintaxe `${nodes...}` e `$${`, o gancho `onCancel` com o `PlayRunPort.cancel` e o evento `workflow.play.cancelled`, e a troca do `body_from` dos workflows prontos pela interpolação (num passo seguinte);
  - o que foi feito aqui vai à main agora, como passo parcial.

**Como ficou (P10d)** (2026-11-28, [V] com os testes locais; as escolhas [proposta] foram decididas pelo dono, no fim do bloco):

- **Feito, na opção A do dono:**
  - **Um redutor por estágio.** `daemon/src/pipeline/stages/` tem um arquivo por estado (`planning.ts`, `deciding.ts`...), mais `kit.ts`, `global.ts` (CANCEL, PAUSE, RESUME) e `index.ts` (`STAGES`). Cada estágio é `{ state, handlers }`; um ramo é `{ guard?, target?, reenter?, actions? }` e uma ação é `patch`, `emit` ou `record`. `pipeline/reducer.ts` tem `initialPlay`, `canPlay` e `reducePlay(snapshot, evento)`, que é puro: devolve o próximo snapshot, os efeitos e as decisões.
  - **O `playMachine` (XState) saiu** (`pipeline/machine.ts` apagado). O `xstate` continua dependência, porque o motor genérico o usa.
  - **O driver da peça é o `PlayRunner` de sempre, sobre os redutores.** `send(playId, evento)`, os handlers, a API, os comandos de barra, a pausa (efeitos retidos), os prazos, o outbox transacional e a tabela `plays` (`flowId: 'play'`, `PlayState` em maiúsculas) seguem iguais. A transação grava as decisões, o `plays.update` e o `play.transitioned`; depois arma os prazos e despacha os efeitos (ao menos uma vez).
  - **As cinco transições** que a máquina tinha e a definição não: viraram arestas do `play.yaml` e saídas novas dos tipos de passo (`step-types.ts`), sem subir a versão (continua 2.0.0): `plan -> awaiting_producer` (`submit_failed`), `review_script -> integrate` (`kept_all`), `critique -> plan` (`restart_plan`), `decide -> plan` (`decision: plan`) e `deliver -> script` (`outcome: base_moved`). `MACHINE_ONLY` do `play-definition.test.ts` ficou vazio e o `play-yaml.ts` é igual ao arquivo.
  - **Um `Model` novo** (`pipeline/model-fixture.ts`) sobre `reducePlay`, e a suíte da máquina passou a rodar nele (tabela abaixo).
  - **Snapshots antigos:** uma peça gravada pela máquina XState continua. O formato é o mesmo (`status`, `value`, `context`); as chaves que o XState punha (`historyValue`, `children`) são ignoradas na leitura e somem no próximo salvamento. `pipeline/runner-xstate-snapshot.test.ts` (10 testes) usa snapshots **reais** gerados pela máquina no commit `f7b33a50` (`pipeline/fixtures/xstate-v2-snapshots.json`): NEED, EXECUTING, AWAITING_PRODUCER pausada, DECIDING e DONE continuam; `resume` e `resumeAll` seguem iguais. Uma 1.x segue pelo caminho de `legacySnapshot` (rejeitar ou cancelar).
  - **`Fixes #N`:** uma peça aberta pelo `run_play` a partir de uma issue grava a origem no blackboard (chave `origin`, `{ issue }`; porta `PlayRunPort.link`, idempotente). A entrega termina o texto do PR com `Fixes #N` (`buildDeliveryArtifacts`, `fixesIssue`). Sem origem, o texto é o de antes.
- **Equivalência com a máquina [V]:** antes de apagá-la, um teste diferencial rodou a máquina e os redutores lado a lado sobre eventos sorteados (65.314 passos, mesmos estados, mesmos contextos, mesmos efeitos e mesmas decisões); ele está no commit `f7b33a50` e saiu junto com a máquina, porque não há mais com o que comparar.
- **Tabela de correspondência (caso antigo -> caso novo).** Os casos **mantêm o nome e o que conferem**; o alvo mudou, de `playMachine` para os redutores, pelo `Model` novo:

| Caso antigo (máquina XState) | Caso novo (redutores) |
| --- | --- |
| `machine.test.ts`, "the states of the play" (14) | o mesmo arquivo e os mesmos 14 casos, sobre `Model` |
| "the limits overrides" (1) | o mesmo caso |
| "the Critic" (4) | os mesmos 4 casos |
| "the critical exceptions" (1) | o mesmo caso |
| "the classification of a critique (judgment point 1)" (5) | os mesmos 5 casos, mais o `classifyCritique` puro do `stages/deciding.ts` |
| "pause and resume of the play (N176)" (5) | os mesmos 5 casos |
| `flow-machine.test.ts`, "a flow of the configuration in the play (P12)" (8) | os mesmos 8 casos |
| `runner.test.ts` (49), `runner-legacy.test.ts` (3), `delivery-ask.test.ts`, `merge-conflicts.test.ts`, `menu.test.ts`, `judgment.test.ts`, `flows.test.ts` | sem mudança nenhuma: rodam sobre o `PlayRunner` |
| `reducer-diff.test.ts` (o teste diferencial, do passo anterior) | substituído por `runner-xstate-snapshot.test.ts` (10) e pela prova do commit `f7b33a50` |
| os e2e da peça (`orchestration/*-e2e.test.ts`) | sem mudança nenhuma no que conferem |
| `play-definition.test.ts`, `machineTargets` lido da máquina | lido de `STAGES` e dos ramos (`Branch`); `MACHINE_ONLY = []` |

- **Caos [V]:** os arquivos do caos da Fase 11 (I1 a I8, `chaos/*.chaos.test.ts`) rodaram nas 6 fatias (`tools/ci/chaos-shard.sh i/6`, depois de `pnpm build`), todas com saída 0 (2026-11-28: 35, 35, 35, 35, 34 e 32 testes passaram no lote fatiado de cada fatia, com 11 a 14 pulados pelo `ChaosSlicer`, que é o que pertence às outras fatias).
- **O que NÃO foi feito, e por quê:**
  - **A peça não roda pelas etapas bloqueantes do `WorkflowRuntime`.** O `play.yaml` é o descritor que o daemon confere contra os redutores na subida (`assertPlayFlowLinked`, `playDefinitionProblems`) e nos testes, e não dirige a execução. Os motivos [V] de eu não ter ligado `createPlayStepRunners(host)`: (1) os limites da definição contam visitas por aresta, e a máquina tem contadores por demanda (um laço que o runtime contaria diferente; é o ponto de maior risco do núcleo mais testado); (2) o tipo de passo bloqueante do runtime não casa com um executor guiado por eventos (`JUDGED`, `DEMAND_APPROVED`...), e a ponte pediria reescrever o `PlayEffects` inteiro. Isto é um **desvio da opção A** ("o driver da peça sobre o runtime") e vai ao dono como pergunta (1) abaixo.
  - **O caos da `play` 2.0 pelo runtime e o complemento do I3 e do I6:** não se aplicam enquanto a peça não roda pelo runtime. O I1 a I8 da Fase 11 (`chaos/*.chaos.test.ts`) já rodam sobre a peça real pelo `PlayRunner`, que agora é o dos redutores. A parte da N295 sobre a peça (`play-2.1.yaml` sob `kill -9`) segue só com o `PlayStageHost` falso (`play-migration.test.ts`).
  - **Os desvios do docs/24 (seção 11) que pedem novo comportamento da peça** (`pr-review` só com o Crítico, a aprovação depois do trabalho com parada antes do push, `ci-fix` na mesma branch do PR): não entraram. Cada um muda a entrega (`workspace.deliver`) e o contexto da peça, e um deles (só o Crítico) pede uma peça que começa em `CRITIQUING` sobre um diff que ela não produziu. Sem o runtime dirigindo a peça, não vi forma segura de fazê-los neste passo.
  - **O `simulate` com o `fake-agent`** e **a triagem pelo Diretor no `github-issues`:** não foram feitos. O `simulate` de hoje é o passeio seco (`workflows/simulate.ts`, cortado em `workflows.simulate.max_steps` e `on_limit`); trocá-lo por uma execução com o `fake-agent` pede montar o motor inteiro com fakes por chamada. A triagem usa o `ask_director` (P15), que hoje é uma ferramenta do Ator e não um tipo de passo; um tipo de passo novo (`triage`) mexe nas `.yaml`, em `ready-yaml.ts` e no catálogo de tipos. Passaram ao **P10f** (dono, 2026-11-28).
  - Nenhuma situação nova foi só ao log, e nenhum padrão novo foi criado: não há evento nem chave de configuração novos neste passo.
- **Decisões do dono (2026-11-28, por múltipla escolha, iguais à recomendação):**
  1. **Em camadas agora:** o P10d entra como está (redutores, o runner e o `play.yaml` conferido). Levar a peça ao `WorkflowRuntime`, com a contagem dos limites por visita, fica para um passo próprio depois do aceite da 11b.
  2. **A versão continua 2.0.0:** ela nunca saiu da main, e as saídas novas são aditivas.
  3. **Aceitas:** os nomes das saídas novas (`submit_failed`, `kept_all`, `restart_plan`, `decision: plan`, `outcome: base_moved`), os arquivos `machine.test.ts` e `flow-machine.test.ts` com o mesmo nome e a chave `origin` do blackboard para o `Fixes #N`.
  4. **O restante vai ao P10f,** antes do P16: os desvios do docs/24 §11, o `simulate` com o `fake-agent` e a triagem pelo Diretor. O P10f também traz o passo genérico `agent` com os papéis atuais (N337, dono, 2026-11-28).

### P11. Editor do YAML na TUI

**Arquivos:** `tui/src/` (uma tela nova de workflows e o editor), os catálogos `en` e `pt-BR`.

- Lista, abre, edita, valida enquanto digita (o validador do P1, no cliente) e salva ou ativa pela API. O editor visual fica para a Fase 12 (N297).
- **Aceite próprio:** o teste da TUI, nos dois idiomas, cria, valida com erro apontado, corrige e ativa.

**Como ficou (P11)** (2026-11-28; [V] com tsc, lint e prettier nos arquivos tocados e os testes locais de `tui`, `client`, `protocol`, `workflows` e a configuração do `daemon`; sem rede e sem cliente real):
- **A aba Workflows (F7)** [V]: `tui/src/tabs/workflows/{api,model,workflows-tab,index}.ts(x)`, ligada em `layout/tab-content.ts`.
  - Lista as versões da biblioteca (workflow, versão, estado `active` ou `inactive`, origem, data em UTC), a mais nova primeiro dentro de cada workflow, e mostra qual está ativa. Um painel de detalhe mostra a versão sob o cursor.
  - `E` abre a versão num editor de texto; `N` abre um modelo novo; `A` ativa; `D` desativa; `R` recarrega; `Esc` fecha. Ativar e desativar perguntam antes (`y`/`n`, `s`/`n` em pt-BR), e a resposta de `activate` mostra o modo `runningOnChange` (`pin` ou `migrate_at_safe_point`) do N295 com a frase de cada modo.
  - O editor é próprio (cursor, seleção de linha, rolagem, recuo automático depois de `:`), sem `ink-text-input`, porque o texto tem várias linhas. `Ctrl+S` grava, `Ctrl+G` grava e ativa, `Ctrl+N` vai ao próximo problema, `Esc` fecha (duas vezes para descartar o que mudou).
- **Valida enquanto digita, no cliente** [V]: o `validateWorkflowYaml` do P1 (`@otheater/workflows`, novo para a `tui`), com atraso configurável. Cada problema sai como `linha:coluna  caminho  mensagem` (por exemplo `9:5  edges[0]`), a linha com problema é marcada na margem, e a barra diz `válido` ou `N erros`. O texto com YAML quebrado aponta a linha e a coluna do analisador; o texto bom mostra também a aprovação exigida (`requireApproval`).
- **O veredito do daemon vale no fim** [V]: a gravação com erro local nem chega à API (`Não gravou: 1 erro no texto.`); o `invalid_input` e o `conflict` do daemon são mostrados com a mensagem dele. A primeira versão de um workflow nasce ativa, e a tela diz isso.
- **`stringifyWorkflowYaml`** [V]: `packages/workflows/src/yaml.ts` ganhou o inverso do `parseWorkflowYaml` (6 testes: ida e volta de cada definição pronta, recuo configurável, chaves na ordem do esquema). A versão aberta no editor vem da definição guardada, então **os comentários do YAML original não aparecem** [proposta].
- **Chaves de configuração (todo padrão novo vira chave)** [V] em `protocol/src/ui-config.ts` e `daemon/src/config.ts`, bloco `ui.workflowsTab`:
  - `validate`: `typing` (padrão) ou `save`;
  - `validateDelayMs`: 0 a 5000, padrão 250;
  - `activate`: `confirm` (padrão) ou `direct`;
  - `indent`: 1 a 8, padrão 2.
- **Teclas e registro** [V] (`client/src/ui/{default-registry,keys}.ts`): a aba `workflows` (F7, ordem 80) e as ações `workflows.*` entram no registro, então a ajuda e o remapeamento já as conhecem. `Ctrl+S` e `Ctrl+G` aparecem na tabela de colisões como teclas do editor (a lista do 5.13 tem o `Ctrl+S` como controle de fluxo; o precedente é o `Ctrl+Q` como tecla de sair). Os exemplos de teclas do `keymap.test.ts` do cliente mudaram (`F7` e `Ctrl+S` agora estão presos).
- **Catálogos** [V]: `locales/{en,pt-BR}/tui.json` com o bloco `workflows.*`, na mesma paridade de sempre.
- **Testes** [V]:
  - `model.test.ts`: 22 (ordenação, ativa, posição dos erros, próximo problema, cursor, rolagem, edição);
  - `workflows-tab.test.tsx`: 21, com uma API falsa (17 da aba e 4 do editor em en e pt-BR: cria, valida com erro apontado, corrige, grava e ativa);
  - `tmux.smoke.test.ts` (a F7 troca para a aba) e `tui-terminal.e2e.test.ts` (F7, `n` e o modelo no editor, num terminal de verdade com o `@microsoft/tui-test`): 19 testes dos dois arquivos passam [V];
  - `workflows-tab.integration.test.tsx`: 3, contra um **daemon de verdade** do processo (em memória, relógio falso, sem cliente): o aceite do passo em en e pt-BR (modelo novo, erro em `9:5 edges[0]`, gravação barrada, correção, `Ctrl+S` grava e ativa a primeira versão, `0.2.0` com `Ctrl+G` e a pergunta, o texto do `pin`, a biblioteca com `0.1.0` inativa e `0.2.0` ativa) e a desativação.
- **[proposta] (a decidir pelo dono):**
  1. As quatro chaves `ui.workflowsTab.*` e os padrões acima.
  2. As teclas `K/J`, `E`, `N`, `A`, `D`, `R`, `Ctrl+N`, `Ctrl+S`, `Ctrl+G`, `Esc`; a aba na F7; as teclas do editor ficam fora da paleta de comandos.
  3. O YAML mostrado perde os comentários do original.
  4. O recuo automático depois de `:`.
  5. `Esc` duas vezes para descartar.
  6. O veredito do daemon na gravação é o final.
  7. O modelo novo é `my-workflow` 0.1.0.
  8. A versão mais nova primeiro; datas em UTC.
  9. `Ctrl+S` e `Ctrl+G` na lista de colisões, e a troca dos exemplos de teclas no `keymap.test.ts` do cliente.
- **Fica de fora:** o editor visual (Fase 12, N297); o evento da biblioteca no daemon (a aba recarrega no `R` e depois dos próprios comandos, então uma mudança vinda da CLI só aparece ao recarregar); a área de transferência (colar vem do terminal); a chave `approvalNote`, que não é usada. A linha do P11 na tabela **não** foi mexida.
- **Para a arquitetura:** a tabela das teclas, a das chaves de configuração e a lista das abas ganharam a aba Workflows e as `ui.workflowsTab.*` (seção 5.13 e a da TUI).
- **Decisões do dono (2026-11-28, por múltipla escolha):**
  - as 9 escolhas [proposta] acima foram aceitas ("Aceitar todas");
  - o evento da biblioteca, para a aba se atualizar sozinha, e a troca do `body_from` pela interpolação (aceita no P10c) vão num passo pequeno depois do P10d, o **P10e**.

**Como ficou (P10e)** (2026-11-28, e a segunda rodada do mesmo dia, com as decisões do dono; [V] com tsc, eslint e prettier nos arquivos tocados e os testes locais de `protocol`, `daemon`, `workflows` e `tui`, só com o `fake-agent`, o relógio falso e o daemon em memória; sem rede, sem cliente real e sem credencial; a linha do P10e na tabela **não** foi mexida):
- **O evento `workflow.library.changed`** [V] (`protocol/src/workflow-library-events.ts`, registrado em `events.ts`): payload estrito `{workflowId, version, change, source, packageId}`, com `change` em `installed`, `activated`, `deactivated`, `removed` ou `replaced` (este vem da substituição na subida, abaixo).
  - Sai de dentro da `WorkflowLibrary` (`#announce`, pelo `SituationSink`), então cobre a API, a CLI, a TUI, a instalação de pacote e as instalações da subida (o `play` e os três prontos). A composição (`compose.ts`) e o `daemon.ts` passam o `situations`.
  - Só sai numa mudança de verdade: instalar uma versão que ainda não existia, ativar uma que não era a ativa, desativar a que era, remover, substituir. Repetir o mesmo comando não gera evento, e a escrita do evento nunca derruba a mudança (o `record` não lança).
  - Contagens: o catálogo do protocolo foi de 185 para 186 tipos, e o do daemon de 187 para 188 (os dois testes de registro foram atualizados). A segunda rodada não mudou as contagens: a situação nova reaproveita o `daemon.notice`.
- **A aba Workflows recarrega sozinha** [V] (`tui/src/tabs/workflows/{model,workflows-tab}.ts(x)`): ao receber o evento, a aba recarrega a lista (com atraso de 30 ms, para juntar uma rajada), no mesmo molde da aba de Plugins. `replaced` conta como mudança (o `libraryChangeOf` lê os valores de `WORKFLOW_LIBRARY_CHANGES`), com o texto "substituída" / "replaced" em `locales/*/tui.json`.
  - **O editor aberto nunca é tocado.** Se o evento é do mesmo workflow que está no editor, a aba mostra um aviso fixo (campo próprio do editor, que as teclas não apagam): "mudou em outro lugar" e, se a versão de onde o texto saiu foi removida, "a versão de origem foi removida". O texto, o cursor e o que foi digitado ficam como estavam; gravar continua valendo o veredito do daemon.
  - **O que a própria aba fez não conta como mudança de fora:** uma janela de 5 s por `id@versão` (`OwnChanges`) marcada ao ativar, desativar ou gravar. Uma janela de tempo, e não uma contagem, porque gravar e ativar emitem dois eventos e a ordem em que chegam à aba não é fixa.
  - Em `notify`, uma mudança de fora com o editor fechado mostra uma mensagem com o workflow e a mudança ("a biblioteca mudou, tecle R"), em `en` e `pt-BR`. Em `reload` não há mensagem: a lista só se atualiza.
- **A chave `ui.workflowsTab.onLibraryChange`** [V] (`protocol/src/ui-config.ts`, `tui/src/settings.ts`, a linha da tabela da arquitetura): `reload` (padrão), `notify` ou `off`.
- **Decisões do dono, 2026-11-28 (segunda rodada)** [V]:
  - **As três escolhas da aba foram aceitas:** o nome e os modos da chave `ui.workflowsTab.onLibraryChange`, a janela de 5 s, e o aviso do editor valer para qualquer mudança do mesmo `workflowId` (e não só da versão aberta). Saíram da lista de [proposta].
  - **O `body_from` saiu agora** (não há release, então sem compatibilidade): foi tirado do tipo `comment` (`workflows/src/step-types.ts`), do `steps/codehost/write.ts` e do que o `run-play.ts` fazia para servi-lo (o `run-play.ts` segue escrevendo o resumo no quadro-negro da execução; só o `comment` deixou de lê-lo). Uma definição com `body_from` é recusada pelo validador com o erro normal de parâmetro desconhecido (teste em `run-play.test.ts` e em `ready-workflows.test.ts`). Os testes "`body` ganha de `body_from`" e "o mesmo texto que o `body_from`" saíram; o de `${nodes.work.summary}` ficou. As menções saíram do docs/24, 26 e 27.
  - **Os três prontos voltaram à 1.0.0** (`github-issues`, `pr-review`, `ci-fix`, nos `.yaml`, em `ready-yaml.ts`, nos testes e no docs/27), com o `comment` em `body: '${nodes.<nó>.summary}'`. O teste do caminho 1.0.0 para 1.0.1 saiu.
  - **O daemon troca um `builtin` na subida** (`WorkflowLibrary.installBuiltin`, usado por `installReadyWorkflows` e `installBuiltinPlay`): o mesmo `id@versão` como `builtin` com outro hash é trocado pelo conteúdo novo, numa transação do store (sem mudar a porta nem o contrato do store), mantendo o estado, desde que nenhuma execução viva tenha nascido nele. Com execução viva, ou com `keep`, não troca, a subida segue, e a situação vai ao log e ao evento `daemon.notice` (`kind: builtin_workflow_not_replaced`, [proposta] o nome). `user` e `package` continuam imutáveis, com o `Conflict` de sempre.
  - **A chave `workflows.builtin.on_change`** [V] (`daemon/src/config.ts`, `daemon/src/workflows/config.ts`): `replace` (padrão) ou `keep`; linha na tabela de chaves acima e na da arquitetura. O nome e os modos foram aprovados pelo dono (abaixo).
- **Testes** [V]:
  - `protocol`: o esquema estrito do evento com `replaced`, o novo `kind` do `daemon.notice`, o registro e `ui-config`;
  - `daemon`: `library.test.ts` (o `installBuiltin`: instala, mesmo conteúdo não faz nada, troca quando o hash muda e emite `replaced`, mantém o estado inativo, não mexe nas outras versões, não troca com execução viva, não troca com `keep`, `user` e `package` seguem com `Conflict`, documento inválido, ajuste ao esquema do protocolo), `compose.test.ts` (o `installBuiltinPlay` troca e respeita o `keep`), `config.test.ts` (a chave), `ready-workflows.test.ts` (as três definições sem `body_from` e a recusa dele; a troca na subida), `run-play.test.ts` (o comentário de `${nodes.work.summary}`, o `comment_body_missing` e a recusa do `body_from`), e as contagens de `registries.test.ts`;
  - `tui`: `model.test.ts` (o leitor do payload, com `replaced`; `OwnChanges`; `elsewhereOf`), 8 testes de componente em `workflows-tab.test.tsx` (recarrega sem tocar no editor, aviso de mudança de fora, versão de origem removida, o que a aba fez não avisa, os três modos da chave) e 1 de integração, `workflows-tab.integration.test.tsx`, contra um **daemon de verdade**: uma ativação feita pela API aparece na lista **sem o `R`**; o e2e dos prontos (`ready-workflows.e2e.test.ts`) rodou as três definições no runtime de verdade.
- **[N] Não confirmado:** o aviso e as notificações na tela do **terminal real do dono**, só no componente e na integração (a F7 e os modos da chave não foram vistos num `tmux` nem no `@microsoft/tui-test` neste passo); a troca de um `builtin` num perfil real (só com a biblioteca em memória e o `fake-agent`).
- **[proposta] (a decidir pelo dono):**
  1. O nome do `kind` `builtin_workflow_not_replaced` do `daemon.notice`, e os nomes da chave `workflows.builtin.on_change` e dos seus modos.
  2. No modo `reload` a lista muda sem mensagem (só o aviso do editor aparece); a mensagem de mudança de fora existe só no `notify`. O aviso do editor aparece nos três modos.
- **Decisões do dono, 2026-11-28 (terceira rodada)** [V]: as duas escolhas [proposta] acima foram aceitas ("Todas acima"), por múltipla escolha, igual à recomendação.
- **Fica de fora:** o `R` continua valendo nos três modos; o validador não **avisa** do `body_from`, porque ele agora é só um parâmetro desconhecido.
- **Para a arquitetura:** as linhas `ui.workflowsTab.onLibraryChange` e `workflows.builtin.on_change` na tabela das chaves (o evento não entra em tabela de lá: a arquitetura não lista os eventos `workflow.*`).

**Como ficou (P10f-c)** (2026-11-28; [V] com tsc, eslint e prettier nos arquivos tocados e os testes locais de `protocol` e `daemon`, só com o `fake-agent` simulado, o relógio virtual e um SQLite descartável; sem rede, sem cliente real e sem credencial; a linha do P10f na tabela só ganhou a menção do P10f-c):
- **O modo `fake_agent` do `ot flow simulate`** [V] (`daemon/src/workflows/simulate-run.ts`, `simulation/{clock,recorder,hosts,runners}.ts`): roda a definição no `WorkflowRuntime` de verdade, sobre um store descartável e um `VirtualClock`, com um executor por tipo de passo de `BUILTIN_STEP_TYPES`. O passeio seco continua do lado, no modo `dry`.
  - **Ambiente descartável:** `simulationEnvironment(config)` (em `compose.ts`, o único lugar que importa os adaptadores) abre um SQLite num arquivo `simulation.db` de uma pasta temporária `ot-simulate-*` e a apaga ao fechar. O orquestrador recebe o ambiente por injeção (`SimulationEnvironment`), então o código de produção não importa `@otheater/core/testing`. Os eventos da simulação ficam nesse store e nunca vão ao store real.
  - **Efeitos externos só são anotados:** o hospedeiro de código e o rastreador de issues são simulados (`SIMULATED_REPO`, PR numerado a partir de 9001); comentário, push, PR, `play` e `notify` entram em `recorded` (`kind`, `target`, `node`, `detail`) e nada sai da máquina. O `notify` roda o passo de verdade sobre o store descartável e é anotado.
  - **O fake-agent faz todos os papéis:** os passos que usam o Executor (`run_play`, `integrate`, `await_producer` e afins) vêm de uma tabela de caminho feliz (`HAPPY_PATH`); um tipo de passo novo em `BUILTIN_STEP_TYPES` é simulado sozinho, com uma amostra tipada pelo esquema de saída (`sampleOf`).
  - **As aprovações vêm de uma política do chamador:** `approve_all` ou `deny_all`, ou um objeto nó a `approve`/`deny`. No `await_producer` da peça, aprovar dá `deliver` e negar dá `cancel`. Como o `approvalStep` só conta o rótulo exato `Allow`, a política responde por ele.
  - **`outputs` e `fail` por nó seguem valendo:** a saída forçada pula o passo, e o `fail` termina o nó com `step_failed` e `reason: simulated_failure`. O corte `max_steps` / `on_limit` (`truncate` ou `fail`) também vale.
  - **O resultado:** `mode`, o caminho (agora com `ordinal`, `source` em `step`, `policy`, `forced` ou `fake_agent`, e `reason`), as saídas de verdade, `recorded` (os efeitos que teriam acontecido) e `events` (contagem por tipo no store descartável). O caminho é refeito dos eventos `workflow.step.finished`; o `chooseEdge` é repetido para nomear a aresta e, se discordar do evento, o evento vence e a aresta não é nomeada.
- **A chave `workflows.simulate.mode`** [V] (`daemon/src/workflows/config.ts`, `daemon/src/config.ts`): `dry` (padrão) ou `fake_agent`; mais `workflows.simulate.approvals` (`approve_all` padrão, ou `deny_all`). Linhas na tabela de chaves acima e na da arquitetura. A opção `--mode` e `--approvals` do `ot flow simulate` e os campos `mode` e `approvals` do corpo da rota `POST /workflows/:id/simulate` mandam sobre a chave. Sem o serviço de simulação, a rota responde 503 `unavailable` no modo `fake_agent`.
- **Testes** [V]:
  - `simulate-run.test.ts` (17): `github-issues`, `pr-review` e `ci-fix` com a pergunta aprovada (nós, fontes, o comentário com "Pull request #9001" anotado e não postado, os eventos do motor, o store fechado) e negada (termina `cancelled`, `recorded` vazio); nada escrito num store que não é o seu e o mesmo resultado em duas chamadas; a `play` (todos os estágios pelo fake-agent e entrega; o `await_producer` aprovado e negado); o `notify`; resposta por nó; saída forçada; `fail`; `max_steps` com `truncate` e com `fail`; as recusas (sem abrir store);
  - `compose-simulation.test.ts` (2): o arquivo SQLite na pasta própria, apagada no fim, e um pronto rodado por cima sem deixar pasta;
  - rotas (`workflows.test.ts`): 5 novos (modo da chave, modo do corpo, aprovado, negado, 503 sem o serviço);
  - CLI (`flow.test.ts`): 3 novos, mais o teste de leitura das opções (33 passam);
  - `workflows/config.test.ts` e `config.test.ts` com as chaves novas; o catálogo das rotas (`docs/reference/api-routes.json`) regenerado.
- **[N] Não confirmado:**
  - Não há processo `fake-agent` de verdade nem daemon aninhado, e não há `git` de verdade: a peça é movida por saídas tipadas, e não pelo `packages/fake-agent`. O que a simulação prova é o motor, as arestas, as aprovações e os efeitos anotados, não o comportamento de um cliente real.
  - Com o P10f-a, o `pr-review` deixou de usar o `run_play`: o modo `fake_agent` anota só o comentário, e o `push` e o `pull_request` que apareciam antes sumiram.
  - O modo `fake_agent` não foi visto no terminal real do dono (só nos testes da CLI e das rotas).
- **[proposta] (a decidir pelo dono):**
  1. O nome e os modos das chaves `workflows.simulate.mode` (`dry` padrão) e `workflows.simulate.approvals`, e das opções `--mode` e `--approvals`.
  2. A saída forçada pula o passo (em vez de só valer como amostra); o `wait_event` é simulado como já chegado.
  3. A tabela `HAPPY_PATH` e o mapa do `await_producer` (aprovar dá `deliver`, negar dá `cancel`).
  4. O `run_play` roteirizado: termina `DONE` com PR numerado a partir de 9001, com o push e o PR anotados; toda ferramenta conta como `external_write`.
  5. O relógio virtual (o `sleep` espera uma volta do laço de eventos e avança o tempo) e as amostras fixas; a guarda de 60 s de relógio real.
  6. O SQLite descartável com `synchronous: normal`, numa pasta temporária.
- **Decisões do dono, 2026-11-28** [V]: as seis escolhas [proposta] acima foram aceitas ("Todas acima"), por múltipla escolha, igual à recomendação.
- **Gancho:** nada foi mudado em `workflows/src/step-types.ts`, em `steps/index.ts` nem nas `.yaml`. Um tipo novo (o `agent` do P10f) entra no modo `fake_agent` sozinho, pela amostra tipada; só quem quiser um comportamento melhor que a amostra precisa de uma linha no `HAPPY_PATH`.
- **Para a arquitetura:** as linhas `workflows.simulate.mode` e `workflows.simulate.approvals` na tabela das chaves (já acrescentadas).

### P10f-a. O passo genérico `agent`, o `pr-review` com o Crítico e a triagem do `github-issues`

**Arquivos:** `workflows/src/{step-types,agent-output,field-types,validate}.ts` (o tipo, o validador e a conferência da saída), `protocol/` (o evento), `daemon/src/workflows/steps/agent/` (o passo, a porta e o adaptador sobre a orquestração), `daemon/src/workflows/{compose,runtime,runtime-config}.ts`, `daemon/src/orchestration/handlers.ts`, `daemon/src/workflows/definitions/{pr-review,github-issues}.yaml` com `ready-yaml.ts`, os testes e os docs 24, 26 e 27.

**Como ficou (P10f-a)** (2026-11-28; [V] com tsc, eslint e prettier nos arquivos tocados e os testes locais, só com o `fake-agent` e fakes em memória; sem rede, sem cliente real e sem credencial; a linha do P10f na tabela só foi marcada como feita no P10f-b):
- **O passo `agent`** (decisão N337 do dono, 2026-11-28; os detalhes são [proposta], descritos no docs/24, seção 4) [V]: `role:` no nó, `prompt`, `output` (schema), `timeout`, e os extras `context` (`issue`, `pr` ou `ci_log`) e `number`. A saída é `summary` mais os campos do schema, conferida antes de a execução seguir. O Diretor responde por uma decisão `workflow.agent` (sem peça), pelo `next_action` e `decide`; qualquer outro papel roda como Executor num worktree do repositório, com `submit`. O passo declara o efeito `agent` (abre sessão e gasta cota) e nenhum `push`.
- **Chaves de configuração** (nomes e modos [proposta]): `workflows.runtime.agent.timeout` (`30m`) e `workflows.runtime.agent.on_invalid_output` (`retry_once`, `fail`). Estão na tabela de chaves acima e na da arquitetura.
- **Evento** [proposta]: `workflow.agent.output_invalid` (`runId`, `node`, `role`, `attempt`, `problems`, `action: retried | failed`), no catálogo do protocolo, para a resposta fora do schema, que também é erro do passo (`agent_invalid_output`).
- **`pr-review.yaml`** [V]: `read -> review -> ask -> post`. O `review` é um `agent` com o papel `critic` e `context: pr`; a `ask` mostra o texto da revisão; o `post` comenta a revisão. Não há `run_play`: nada abre peça nem empurra. Com `Deny` a revisão foi feita (e paga), mas nenhum comentário sai. Segue na 1.0.0.
- **`github-issues.yaml`** [V]: `read -> triage`, com o `triage` sendo um `agent` com o papel `director`, `context: issue` e a saída `decision` (`fix` ou `ask_info`) e `question` (texto; vazio quando `fix`). Com `fix` segue o desenho de antes: `ask` (que mostra o resumo da triagem) `-> work -> reply`. Com `ask_info`, a pergunta passa por uma aprovação própria (`ask_question`, que a mostra), vira um comentário na issue (`post_question`) e a execução termina, sem peça. A aprovação depois do trabalho veio no P10f-b (`ask -> push`). Segue na 1.0.0.
- **O `ask_question` é uma segunda aprovação** [proposta]: a regra `approval_missing` do validador pede uma aprovação em todo caminho antes de um `comment`, então a pergunta pública não pode sair sem a sua. A alternativa, desligar a regra para esse caminho, enfraqueceria uma proteção.
- **Testes** [V]: `steps/agent/agent.test.ts` (17) e `agent-port.test.ts` (12); `handlers-workflow-agent.test.ts` (4); `compose.test.ts` (18, 3 novos); os da pasta `definitions` (59: `ready-workflows.test.ts` 29, o e2e 17 e `play-definition.test.ts` 13). O e2e liga um `FakeAgentRunPort` ao `composeWorkflows` e cobre: a revisão antes da aprovação, o texto do PR como dado no prompt do Crítico, `Deny` e falha do agente sem comentário, a triagem `fix`, a `ask_info` (pergunta aprovada, comentada e sem peça), a pergunta negada e a resposta fora do schema (duas tentativas, `workflow.agent.output_invalid` com `retried` e `failed`, nenhuma aprovação, peça ou comentário). O teste unitário confere que, tirando todas as aprovações, a definição é recusada com `approval_missing`. Um conjunto maior (`flow.test.ts`, `routes/workflows.test.ts`, `simulate.test.ts`, `daemon.test.ts`, `acceptance.test.ts`, a aba Workflows da TUI) deu 87 testes verdes.
- **Na junção com o P10f-c** [V]: o fake-agent responde ao passo `agent` com a amostra dos campos que o nó declara (`outputOfStep`; num `enum`, o primeiro valor) e um `summary` não vazio, "Simulated answer of the <papel> at <nó>." [proposta]; o passeio seco (`dry`) também tira as amostras do tipo de saída do nó. Os testes do `simulate-run` seguem os caminhos novos (`read → triage → ask → work → reply` e `read → review → ask → post`).
- **O que NÃO foi feito:** a aprovação depois do trabalho com parada antes do push e o `ci-fix` na mesma branch do PR (P10f-b). Nenhuma rodada real com Claude Code, Codex ou OpenCode: o Diretor e o Crítico são falsos nos testes **[N: o comportamento com um modelo real, e a taxa de respostas fora do schema, não foram medidos]**.
- **Escolhas [proposta] deste passo, para o dono confirmar:** os nomes das duas chaves e o padrão `retry_once` e `30m`; o nome do evento; os parâmetros `context` e `number`; o `role:` no nível do nó; o tipo de decisão `workflow.agent`; os códigos de falha do passo (`agent_*`); o nó `ask_question`; o campo `question` obrigatório (vazio com `fix`); o resumo da triagem na pergunta da `ask`.
- **Decisões do dono, 2026-11-28** [V]: as escolhas [proposta] deste passo, com o resumo falso da simulação, foram aceitas ("Todas acima"), por múltipla escolha, igual à recomendação (registro no N337 do docs/13).

### P10f-b. A aprovação depois do trabalho e o `ci-fix` na mesma branch do PR

**Arquivos:** `core/src/{blackboard-keys,ports/code-host,testing/fake-code-host}.ts` (a chave `delivery`/`held`, a capacidade `CodeHostPushTo` e o falso), `adapters/codehost-github/src/code-host.ts` (o `pushRefTo`), `protocol/src/{events,workflow-play-events}.ts`, `daemon/src/{code-host,config,daemon}.ts`, `daemon/src/workspace/workspace.ts` (`deliver` com `hold` e `pushToBranch`), `daemon/src/orchestration/{open-play,play-effects,wiring}.ts`, `daemon/src/workflows/{compose,security-config}.ts`, `daemon/src/workflows/steps/play/{run-play,run-play-port,push-play}.ts`, `daemon/src/workflows/simulation/{hosts,runners}.ts`, `workflows/src/step-types.ts`, `definitions/{github-issues,ci-fix}.yaml` com `ready-yaml.ts`, os testes e os docs 24, 26, 27 e a arquitetura.

**Como ficou (P10f-b)** (2026-11-28; [V] com tsc, eslint e prettier nos arquivos tocados e a leitura da CI leve (`Agent CI`) do push da branch; **nenhum vitest rodou na máquina do agente** (ordem do dono sobre a CI leve); só com o `fake-agent` e fakes em memória, sem rede, sem cliente real e sem credencial):
- **Parar antes do push** [V]: o `run_play` ganhou `delivery: push | hold` (padrão `push`, o de antes) e `base: main | pr`. Com `hold`, a peça faz o trabalho, a entrega **não** empurra nem abre PR: ela devolve `held` (a branch local, a base, a cabeça e o resumo das mudanças), emite `delivery.held` (uma vez por cabeça) e o passo termina com `held: true`, `summary` (o resumo da peça mais a linha de mudanças e, com `workflows.codehost.held_summary: stat`, o `diff --stat`), `branch` e `play_id`. Um `run_play` com `hold` não declara escrita pública `push`: o que ele faz fica na máquina. O ajuste da entrega fica no blackboard da peça (chave `delivery`) e o que ficou parado, na chave `held`.
- **O `push_play`** [V], passo novo (`play`, `target`, `number`): depois da `approval`, empurra o que a peça deixou parado. Ele declara a escrita pública `push`, então o validador recusa a definição sem uma `approval` antes (`approval_missing`, quando `workflows.security.require_approval` nomeia `push`) e o passo confere de novo na hora de rodar (`guardPublicWrite`; sem aprovação, `approval_required` e `workflow.write.refused`). Com `Deny` o nó não existe no caminho: nada sai da máquina.
  - `target: pr` (padrão): empurra a branch da peça e abre o PR (com o texto e o `Fixes #N` de sempre).
  - `target: pr_branch`: empurra para a branch do próprio PR que falhou, **sem PR novo e sem force**. Antes confere que o PR está aberto e que a cabeça dele (branch e sha) é a base em que a peça trabalhou; senão recusa (`pr_not_open`, `pr_moved`). Confere também que a branch de mesmo nome no remoto do checkout está na cabeça do PR; senão (um PR de fork, ou o remoto sem a branch) recusa como `pr_head_elsewhere`, porque o push criaria ou moveria outra branch (correção do orquestrador na revisão). Um push que não é avanço rápido (conflito) vira `pr_moved`; um code host sem a capacidade vira `push_unsupported`.
  - **O teto de tentativas**: conta os eventos `workflow.push.completed` com `target: pr_branch` para o mesmo PR do mesmo cenário (o número de um PR se repete entre repositórios; correção do orquestrador na revisão) e recusa a partir de `workflows.codehost.pr_branch_max_attempts` (`attempts_exhausted`). Um reinício depois do push acha o resultado na memória da visita e não conta de novo.
- **Chaves de configuração** (nomes e modos [proposta]; estão na tabela acima e na da arquitetura): `workflows.codehost.pr_branch_max_attempts` (`3`, de 1 a 20) e `workflows.codehost.held_summary` (`stat` ou `none`).
- **Eventos** [proposta]: `delivery.held`, `workflow.push.completed` e `workflow.push.refused` (cada recusa do `push_play` também falha o passo, com o motivo como razão). Entraram nos catálogos do protocolo.
- **Capacidade opcional do code host** [V]: `CodeHostPushTo.pushRefTo` (empurra uma ref local para uma branch de outro nome no remoto, só avanço rápido). O adaptador do GitHub e o `FakeCodeHost` a implementam; o `LocalCodeHost` não, então nele o `pr_branch` dá `push_unsupported`.
- **`github-issues.yaml`** [V]: `triage -> work` (`run_play` com `delivery: hold`) `-> ask -> push -> reply`. A pergunta da `ask` traz o resumo do trabalho (e o diff stat), e só depois dela o `push_play` empurra e abre o PR. O `reply` comenta o resumo do `push`. Segue na 1.0.0.
- **`ci-fix.yaml`** [V]: `log -> fix` (`run_play` com `from: ci_log`, `delivery: hold` e `base: pr`, a peça trabalha em cima da cabeça do PR) `-> ask -> push` (`push_play` com `target: pr_branch`) `-> reply`. Só chega aqui um PR de um autor que o gatilho aceitou (`workflows.triggers.authors`); o passo não confere o autor de novo. Segue na 1.0.0.
- **Simulação** [V]: o modo `fake_agent` do `ot flow simulate` continua rodando os dois: o code host simulado ganhou o `pushRefTo`, que só anota o push; com `deny_all` a execução termina antes do `push_play` e nenhum `push` ou `pull_request` é anotado.
- **Testes** (escritos neste passo; o primeiro sinal é a CI leve) [N: não rodados na máquina do agente]: `steps/play/push-play.test.ts` (o passo sobre um runtime de verdade, com o `run_play` e o `push_play` falsos: aprovação e push, `Deny`, a recusa do validador e do runtime, os motivos de recusa, o teto de tentativas a cabeça do PR fora do remoto, o teto por cenário e a porta tardia), `run-play.test.ts`, `run-play-port.test.ts`, `open-play.test.ts`, `workspace.test.ts` (`hold`, `delivery.held` uma vez por cabeça e `pushToBranch` uma vez por cabeça), `code-host.test.ts` do GitHub, `security-config.test.ts`, `validate.test.ts`, `simulate-run.test.ts`, `ready-workflows.test.ts`, o e2e `ready-workflows.e2e.test.ts` (a peça para antes do push, a aprovação depois do trabalho, `Deny` sem push, o push à branch do PR e o PR que andou) e os testes dos eventos do protocolo.
- **O que NÃO foi feito / segue [N]:**
  - a base pode andar entre a parada e o push: só a cabeça do PR é conferida no `pr_branch`, e no `pr` o PR é aberto contra a base de hoje;
  - o `push_play` não confere o autor do PR de novo (só o gatilho confere);
  - a cabeça do PR precisa existir no repositório local da peça; não há `fetch` pelo `Vcs`;
  - o worktree da peça parada não é limpo depois do push nem depois do `Deny` (a peça segue sendo do Produtor);
  - nenhuma rodada real com o Claude Code, o Codex ou o OpenCode, nem com o GitHub de verdade.
- **Escolhas [proposta] deste passo, para o dono confirmar:**
  1. os nomes e os valores de `delivery` (`push`, `hold`) e `base` (`main`, `pr`) do `run_play` e o nome do passo `push_play` (`play`, `target: pr | pr_branch`);
  2. as chaves `workflows.codehost.pr_branch_max_attempts` (padrão `3`) e `workflows.codehost.held_summary` (`stat`, `none`);
  3. os eventos `delivery.held`, `workflow.push.completed` e `workflow.push.refused` e os seis motivos;
  4. o teto de tentativas contado pelos eventos `workflow.push.completed` do mesmo PR (e não por um campo na definição);
  5. a recusa (e não o ajuste automático) quando a cabeça do PR andou desde o trabalho (`pr_moved`), em vez de um `rebase` ou `merge`;
  6. o `LocalCodeHost` sem `pushRefTo` (`push_unsupported`), em vez de simular o push a outra branch com `git`;
  7. a aprovação única antes do `push_play`, cobrindo o `comment` seguinte (o `reply`), como já era nos outros workflows;
  8. no `deny_all` da simulação, o efeito `play` do trabalho segue anotado (é local, e não uma escrita pública).
  9. (acrescentada na revisão do orquestrador) a recusa `pr_head_elsewhere` quando a branch de mesmo nome no remoto não está na cabeça do PR (um PR de fork), e o teto contado por cenário.
- **Decisões do dono, 2026-11-28** [V]: as escolhas [proposta] acima (de 1 a 9) foram aceitas ("Todas acima" nas três perguntas: nomes, segurança do push à branch do PR e comportamento), por múltipla escolha, igual à recomendação. O P10f-b não tem N próprio no docs/13.

### P12. Workflows prontos (N293)

**Arquivos:** `daemon/src/workflows/definitions/{github-issues,pr-review,ci-fix}.yaml`, os testes e2e de cada um, e um guia de uso em `docs/` (o número é definido no passo).

- `github-issues`: a issue com rótulo vira uma peça, e a peça vira um PR, com aprovação antes do push.
- `pr-review`: o PR aberto recebe a revisão de um Crítico, que vira um comentário aprovado.
- `ci-fix`: a CI que falhou num PR vira a leitura do log, a correção numa branch e um PR, com aprovação.
- **Aceite próprio:** a parte 1 do critério de aceite, menos o pacote e o editor.

**Como ficou:** [V] feito (2026-11-28, PR #425; as escolhas do Claude e os desvios foram aceitos pelo dono em 2026-11-28). O guia de uso é o [docs/27](27-GUIA-DOS-WORKFLOWS-PRONTOS.md).
- **Decisões do dono (2026-11-28) que o passo seguiu:**
  - o `run_play` é a ponte para a peça de **hoje** (o `PlayRunner`); a troca da `playMachine` por `play.yaml` fica no P10c;
  - a demanda sai da issue, do PR ou do log, espera um estado final, retoma sem abrir uma segunda peça e marca o texto de fora como dado;
  - `event_poll: off` não inicia o laço de eventos do P6 (commit `77fce795`, com teste em `triggers/service.test.ts`).
- **O passo `run_play`:**
  - o tipo está em `workflows/src/step-types.ts` (`BRIDGE_STEP_TYPES`) e o passo, em `daemon/src/workflows/steps/play/run-play.ts`, registrado em `compose.ts`;
  - o adaptador sobre a orquestração é `run-play-port.ts`, e o `open-play.ts` ganhou o id da peça como quarto parâmetro, para o reinício achar a peça;
  - o daemon liga a porta depois do `startOrchestration` (a composição dos workflows vem antes dele), com uma porta tardia;
  - o `run_play` conta como escrita `push`: o validador exige uma `approval` antes e o passo confere `workflows.security.require_approval` de novo (`approval_required` e `workflow.write.refused`);
  - o `comment` ganhou `body_from` (removido no P10e, 2026-11-28) (lê do blackboard da execução o que o `run_play` deixou).
- **As três definições** (`daemon/src/workflows/definitions/*.yaml`, embutidas em `ready-yaml.ts` e instaladas pelo daemon como `builtin` e ativas, sem ligar nada):
  - `github-issues`, `pr-review` e `ci-fix`, todas com `approval`, `run_play` e `comment`;
  - cada uma passa no validador do P1 sem erro e sem aviso, e a versão embutida é igual ao arquivo.
- **Testes [V]:**
  - os do passo e do adaptador (`steps/play/`);
  - `ready-workflows.test.ts`, de cada definição;
  - `ready-workflows.e2e.test.ts`, com o motor montado por `composeWorkflows`, o `fake` do code host e do rastreador, o relógio falso e a peça falsa;
  - o e2e prova que a peça, o comentário e o `label` só saem depois da aprovação, e que um autor de fora da lista não inicia nada e gera `workflow.trigger.skipped`.
- **Nada real foi rodado:** nenhum cliente, nenhuma rede, nenhum GitHub. [N] O efeito de uma peça de verdade, com um modelo, fica para o roteiro do dono.
- **Decisões do dono sobre este passo (2026-11-28, por múltipla escolha, iguais à recomendação):**
  - as escolhas [proposta] abaixo ficam como estão ("Aceitar todas"), com o guia como docs/27;
  - os desvios do docs/24 (seção 11) ficam aceitos por agora e se completam no P10b ou no P10c: a peça só com o Crítico, a peça que para antes do push, o push na branch do PR que falhou, o `Fixes #N` e a triagem pelo Diretor;
  - o `require_approval` que a composição não passa aos validadores se corrige no **P10b** (o validador hoje só recusa a mais, nunca a menos).
- **[proposta, aceitas]** (a forma do `run_play` e das definições):
  - parâmetros `from` (`issue`, `pr`, `ci_log`), `number`, `instructions` e `timeout`; saída `ended`, `delivered`, `branch`, `pr_number`, `pr_url`, `summary` e `play_id`;
  - a aprovação vem **antes** do trabalho, e não só antes do comentário;
  - o rótulo `otheater` do `github-issues`;
  - `body_from` no `comment` (removido no P10e);
  - sem um laço de tentativas no `ci-fix`.
- **Desvios do docs/24 (seção 11), por falta do que vem no P10b e no P10c:**
  - sem a triagem pelo Diretor no `github-issues` e sem `Fixes #N` no PR;
  - `pr-review` roda uma peça inteira com a instrução de revisar, porque não há peça só com o Crítico;
  - `ci-fix` abre um PR novo e não faz push na branch do PR que falhou;
  - a aprovação antes da peça existe porque a peça empurra sozinha; uma aprovação depois do trabalho pede um modo de a peça parar antes do push.
- **Observações [V] para quem fizer o P10b e o P10c:**
  - um vínculo não herda os `triggers` da definição (a CLI do P10b deve copiá-los);
  - as saídas de um nó ainda não aparecem nos nós seguintes (a interpolação tiraria o `body_from`);
  - cancelar a execução não cancela a peça que ela abriu;
  - `composeWorkflows` não passa `workflows.security.require_approval` ao validador do motor nem ao da biblioteca: o validador usa o padrão (`push`, `comment`, `label`), e só a guarda de execução segue a configuração.

### P13. Mural de recados (N308, opção 1)

**Arquivos:** `daemon/src/collab/notes.ts` (novo), o bloco de `post_note` e `read_notes` em `core/src/registries/tools.ts`, o handler em `daemon/src/mcp/`, `core/src/blackboard-keys.ts`.

- `post_note` grava no blackboard da peça (`notes/<demanda>`), versionado e com autor; `read_notes` lê os recados das demandas que o modo deixa ver:
  - `play`: todas;
  - `deps`: só as dependências e as dependentes no DAG;
  - `off`: nenhuma.
- Os limites são `max_per_actor` e `max_chars`. Cada recado gera `note.posted`; o limite atingido gera `collab.limit_reached`.
- O recado é dado, não ordem: o texto chega ao outro Ator marcado como vindo de outro Ator, e o contrato continua sendo a interface.
- **Aceite próprio:** dois Atores do `fake-agent` (script `role-play`) trocam um recado pelo mural; o limite é respeitado; com `off`, as ferramentas não aparecem.

**Como ficou:** [V] feito, em PR (2026-11-25).
- A configuração é a seção `collab.notes`, em `daemon/src/collab/notes-config.ts` e `config.ts`:
  - `mode` pode ser `play` (o padrão), `deps` ou `off`;
  - `max_per_actor` vai de 1 a 1000, e o padrão é 20;
  - `max_chars` vai de 1 a `NOTE_TEXT_MAX`, e o padrão é 2000.
- As chaves (`NOTES_KEY_PREFIX`, `notesKey`) estão em `core/src/blackboard-keys.ts`. As ferramentas, só do Ator, estão em `core/src/registries/tools.ts`. Os eventos `note.posted` e `collab.limit_reached` estão em `protocol/src/collab-events.ts`.
- Os handlers estão em `daemon/src/collab/notes.ts`.
  - Cada recado é uma versão de `notes/<demanda>`, com a tentativa como autora. `note.posted` leva o tamanho do texto, não o texto.
  - `read_notes` devolve `source: notes_from_other_actors` e um aviso de que os recados são dados, não ordens.
  - Os erros são `collab_off`, `no_demand`, `limit_reached` (com `limit` e `max`) e `not_visible`.
  - O evento é gravado à parte: se a gravação falhar, o recado fica.
- No modo `off`, o servidor MCP tira as duas ferramentas da lista (a opção `hiddenTools`, lida a cada sessão), e os handlers recusam.
- O `fake-agent` ganhou duas fichas no `role-play`: `#actor-note:<id>=<texto>[*n]` e `#actor-read-notes:<id>`.
- [V] Testes: 12 de unidade (`collab/notes.test.ts`), 1 no servidor (`mcp/server.test.ts`) e 3 de ponta a ponta com o `fake-agent` (`orchestration/notes-e2e.test.ts`: a troca, o limite e o `off`). Todas as suítes afetadas passam (819 testes).
- [proposta] `collab.*` não entrou nas seções quentes de `config-hot.ts`. Os handlers leem a seção na hora do uso, mas uma mudança feita pelo `PUT /v1/config` ainda pede reinício, como as outras seções que não estão na lista.

### P14. Supervisão do Diretor (N309, D8)

**Arquivos:** `daemon/src/supervision/` (novo): `signals.ts`, `channel.ts`, `director-call.ts`; o bloco das ferramentas novas do Diretor (`warn_actor`, `redirect_actor`, `broadcast`, `request_status`) em `core/src/registries/tools.ts`; o anexo do aviso na resposta em `daemon/src/mcp/server.ts`.

- Os sinais são determinísticos e vêm do que o daemon já vê:
  - um arquivo editado fora da demanda;
  - o contrato mudado;
  - o mesmo teste falhando seguidas vezes;
  - uma fração do orçamento passada.
- O Diretor só é chamado quando um sinal dispara, dentro de `supervision.director_budget`.
- O canal é `supervision.delivery: tool_reply`: o aviso entra na resposta da próxima ferramenta MCP que o Ator chamar, marcado como vindo do Diretor. O `redirect` usa `cancel_actor` e relança com o aviso no prompt.
- Os extras usam o mesmo canal, cada um com chave e limite:
  - o aviso de contrato mudado vai a quem depende do contrato;
  - o aviso para todos vai a todos os Atores da peça;
  - o pedido de situação faz o Ator responder pelo `submit` com um estado parcial, sem encerrar.
- **Aceite próprio:** a parte 3 do critério de aceite, menos o `ask_director`.

**Como ficou** (2026-11-27, [V] com os testes locais de protocol, core, daemon e fake-agent; PR #414):

- **Sinais (`supervision/signals.ts`):** o `SignalDetector` vê só o que o daemon já tem (eventos da tentativa, `expectedFiles` da demanda, o roteiro e o tempo gasto) e dispara `outside_demand`, `contract_changed`, `test_loop` (N falhas seguidas do mesmo teste) e `budget_fraction`. Cada sinal vira o evento `supervision.signal` e é dedupado por tentativa e chave.
- **Canal (`supervision/channel.ts`):** os avisos ficam na fila da demanda, persistem no blackboard (`supervision/<demanda>`, chave em `core/src/blackboard-keys.ts`) e sobrevivem ao resume. O MCP (`mcp/server.ts`, opção `notices`) acrescenta o aviso, marcado `[Director supervision, ...]`, na resposta da próxima ferramenta do Ator (menos o `submit`). Se o Ator termina sem recebê-lo, grava `supervision.warning` com `delivered: false`.
- **Chamada ao Diretor (`supervision/director-call.ts`, `service.ts`):** só um sinal chama o Diretor, pela fila de prompts da sessão dele, dentro de `supervision.director_budget`. Ferramentas novas (`core/src/registries/tools.ts`): `warn_actor`, `redirect_actor`, `broadcast`, `request_status`. O `redirect_actor` cancela a tentativa (`cancel_actor`) e a relança com o texto no prompt: o pipeline abre o ponto de julgamento 2 e os ganchos novos `redirectReason` e `redirectFeedback` (`orchestration/play-effects.ts`) devolvem o texto do aviso.
- **Extras:** o aviso de contrato mudado vai do daemon a quem depende do contrato, sem chamar o Diretor; `broadcast` avisa todos os Atores da peça; `request_status` faz o Ator responder pelo `submit` com `result.state === 'status'`, que não encerra a tentativa nem conta como entrega.
- **Eventos novos:** `supervision.signal`, `.warning`, `.redirect`, `.broadcast`, `.status_requested`, `.limit_reached` (168 eventos do daemon e 170 no registro, com os dois da peça).
- **Chaves novas:** `supervision.mode` (`warn` padrão, `off`, `log`, `redirect`), `.delivery` (`tool_reply` padrão, `next_turn`, `relaunch`), `.triggers.outside_demand`, `.contract_changed`, `.test_loop` (3), `.budget_fraction` (0.8), `.max_warnings_per_demand` (3), `.director_budget` (0.1), `.broadcast` e `.status_request` (`on`).
- **Aceite próprio:** `orchestration/supervision-e2e.test.ts` (6 testes, fake-agent com `#actor-supervise` e Diretor falso): a edição fora da demanda gera o sinal e o aviso chega na resposta MCP seguinte; o `redirect` relança com o aviso; cada limite gera `supervision.limit_reached`; a nota entre dois Atores chega pelo quadro de notas (P13). Os módulos têm testes próprios (`signals`, `channel`, `director-call`, `service`, `mcp/server`, `config`).
- **Não coberto por e2e (só por teste de unidade):** `contract_changed`, `broadcast` e `request_status`. [N] Não foi verificado que o `submit` com `state: 'status'` de um Ator real (Claude Code, Codex, OpenCode) deixa a tentativa viva.
- **Escolhas do Claude (decidido pelo dono em 2026-11-27):**
  - `off` não faz nada; `log` só grava o sinal (as ferramentas ficam ocultas); `warn` chama o Diretor; `redirect_actor` só existe no modo `redirect`;
  - `next_turn` só vale a partir do turno seguinte ao da fila; com `relaunch` ou modo `redirect`, o aviso vira redirecionamento;
  - a cota de chamadas é `max(1, floor(director_budget x passos))` (0 desliga as chamadas);
  - `max_warnings_per_demand` conta por demanda (aviso, redirecionamento, contrato, pedido de situação); o `broadcast` é limitado por peça;
  - o roteiro é conferido por mudança de contrato no máximo a cada 2 s e sempre em `demand.transitioned`;
  - o rótulo `[Director supervision, ...]` e os tokens do fake-agent (`#actor-supervise`).

### P15. `ask_director` (N308, opção 2)

**Arquivos:** `daemon/src/collab/ask-director.ts` (novo), o bloco da ferramenta em `core/src/registries/tools.ts`, o handler em `daemon/src/mcp/`.

- O Ator pergunta, e a chamada espera a resposta até `collab.ask_director.timeout`. É o `blocked` que não encerra a demanda.
- No modo `answer`, o Diretor responde da informação que tem. No modo `relay`, ele passa a pergunta ao Ator dono da informação pelo canal do P14 e devolve a resposta.
- No prazo vencido, segue `on_timeout`: `blocked` encerra como hoje, `continue` devolve "sem resposta" e o Ator segue.
- **Aceite próprio:** a pergunta respondida, a pergunta que estoura o prazo nos dois modos e o limite `max_per_demand`.

**Como ficou** (2026-11-28, [V] com 24 testes de unidade e 6 e2e locais, mais os de protocol, core, daemon e fake-agent; PR #420; as escolhas do Claude foram aceitas pelo dono em 2026-11-28):

- **Serviço (`collab/ask-director.ts`, `ask-director-config.ts`):** o `AskDirectorService` registra os handlers das três ferramentas na cadeia do `daemon.ts` e liga ao runtime (sessões do Diretor, fila de prompts, hub de eventos) junto com a supervisão (`orchestration/wiring.ts`). A pergunta vai ao Diretor pela fila de prompts da sessão dele, como prompt `#ot-question`; o texto do Ator vai marcado como dado a pesar, não como ordem.
- **Espera:** a chamada `ask_director` espera até `collab.ask_director.timeout` (`10m`), pelo `Clock`. É cancelável: pelo sinal da requisição MCP (`mcp/server.ts` agora repassa `ctx.mcpReq.signal` em `ToolCaller.signal`), por `attempt.cancelled`, `attempt.aborted` e `session.closed` (menos `interrupted`) da tentativa, por uma peça que chega a estado final e pelo `unbind` do serviço. Em todos os casos o timer é solto.
- **Modos:** `answer` (padrão): o Diretor responde com `answer_actor`. `relay`: o Diretor chama `relay_question` e o aviso (tipo `question`) vai pelo canal do P14 ao Ator dono da informação, que responde com `submit {result: {state: 'answer', questionId, text}}`; esse `submit` não encerra a tentativa (`isStatusAnswer`, em `orchestration/play-effects.ts`, passou a aceitar também `answer`), e a resposta volta ao Ator que perguntou, marcada como vinda de outro Ator. `off`: as três ferramentas ficam ocultas e também são recusadas (`collab_off`) se forem chamadas.
- **Prazo (`on_timeout`):** `continue` devolve `{answered: false, reason: 'timeout'}` e o Ator segue; `blocked` grava um `attempt.submitted` de estado `blocked` em nome do Ator e a resposta manda encerrar o turno. A pergunta some no prazo: uma resposta tardia é recusada (`not_found`).
- **Limite:** `collab.ask_director.max_per_demand` (3), contado pelas versões da chave `questions/<demanda>` do blackboard (`core/src/blackboard-keys.ts`). Acima dele a chamada é recusada (`limit_reached`) e grava `collab.limit_reached` (do P13) com `feature: 'ask_director'` e `limit: 'max_per_demand'`; o Diretor nem é chamado.
- **Eventos novos:** `actor.question`, `actor.answer`, `actor.question_timeout` (`protocol/src/collab-events.ts`, `events.ts`; o registro de eventos passou de 179 para 182 depois do P6 (184 no registro com os 2 de play)). O tipo de aviso `question` entrou em `SUPERVISION_NOTICE_KINDS`.
- **Chaves novas:** `collab.ask_director.mode` (`answer` padrão, `relay`, `off`), `.timeout` (`10m`), `.on_timeout` (`blocked` padrão, `continue`), `.max_per_demand` (3, de 1 a 100).
- **Prompts e fake-agent:** `prompts/actor.md` ganhou "Asking the Director" e `prompts/director.md` ganhou "Questions from the Actors" (snapshots do `prompts-files` atualizados). O fake-agent ganhou `#actor-ask:<id>=<pergunta>[*<n>][@<tentativa>]`, `#actor-answer:<id>=<texto>`, o turno do Diretor para `#ot-question` (a pergunta `silent` fica sem resposta; `relay <demanda> ...` repassa) e `#independent` no pedido, que tira a dependência do `beta` para os dois Atores rodarem juntos.
- **Aceite próprio:** `collab/ask-director.test.ts` (24 testes: resposta, os dois `on_timeout` com o `FakeClock`, relay, limite, cancelamento, modo `off`) e `orchestration/ask-director-e2e.test.ts` (6 testes com o fake-agent: pergunta respondida, prazo em `continue` e em `blocked`, relay entre dois Atores, limite e modo `off`).
- **Não coberto:** [N] não foi verificado com Claude Code, Codex ou OpenCode reais que a chamada MCP longa (até 10 minutos) sobrevive ao tempo limite de chamada de ferramenta de cada cliente, nem que um Ator real responde a pergunta repassada pelo `submit` com `state: 'answer'`. [N] A pergunta pendente vive em memória: um reinício do daemon perde a espera (a pergunta fica no blackboard, mas a chamada do Ator já terá caído com a sessão).
- **Escolhas do Claude (decidido pelo dono em 2026-11-28, "Aceitar todas"):** valem como estão, inclusive a pergunta pendente só em memória:
  - o serviço fica em `collab/ask-director.ts` e a pergunta pendente fica só em memória;
  - os nomes `ask_director` (Ator), `answer_actor` e `relay_question` (Diretor), e o tipo de aviso `question` no canal do P14;
  - o modo `off` oculta e também recusa as três ferramentas; `relay_question` fica oculta fora do modo `relay` e exige `supervision.mode` diferente de `off` e `log`;
  - a resposta repassada é o `submit` com `state: 'answer'`, que não encerra a tentativa;
  - a contagem do limite é o número de versões de `questions/<demanda>`, e o `collab.limit_reached` do P13 é reaproveitado;
  - no `blocked` o daemon grava um `attempt.submitted` de estado `blocked` em nome do Ator;
  - as respostas (do Diretor e de outro Ator) vão marcadas como dado, e o prompt `#ot-question` e as seções novas dos prompts;
  - as quatro chaves `collab.ask_director.*`, a faixa de 1 a 100 do limite e os três eventos novos.

### P16. Aceite da fase

**Arquivos:** `daemon/src/phase11b-acceptance.e2e.test.ts` (novo), a tabela de estado deste documento, o estado da Fase 11b na §10 da arquitetura.

- Roda o critério de aceite inteiro e registra o resultado.
- Lista o que ficou para depois:
  - a pergunta direta a outro Ator (N308, opção 3) fica para depois da 10b;
  - o editor visual fica para a Fase 12;
  - a Fase 9b completa continua fase própria.

**Como ficou (P16)** (2026-11-28; [V] com tsc, eslint e prettier nos arquivos tocados e a leitura da CI leve (`Agent CI`) do push da branch; **nenhum vitest rodou na máquina do agente** (ordem do dono sobre a CI leve); só com o `fake-agent`, o `FakeCodeHost`, o `FakeIssueTracker`, o relógio falso e fakes em memória, sem rede, sem cliente real e sem credencial):

- **Um arquivo, o critério inteiro** [V]: `daemon/src/phase11b-acceptance.e2e.test.ts` percorre os itens 1 a 4 do critério acima. Cada `describe` ou `it` leva o número e o texto do item no nome (por exemplo, "1.2 push, comentário e rótulo só depois da aprovação" e "2.3 a migração pedida espera um ponto seguro e recusa sem mapeamento"). O apoio de que ele precisa foi **importado, não copiado**: o dos workflows prontos foi para `workflows/definitions/ready-workflows.test-support.ts` (o `makeRig`, o `bind`, o `answer`, o `holdPlay` e afins; o `ready-workflows.e2e.test.ts` passou a importá-lo) e o da migração da peça para `workflows/play-migration.test-support.ts` (o `makeHost`, o `startHeld`, o `load`; o `play-migration.test.ts` passou a importá-lo). Nenhum caso existente mudou o que confere. As poucas funções pequenas dos e2e de orquestração (`deliveredPlay`, `typesOf`, `eventsOfType`, `fileOf`) seguem privadas nos três e2e de lá e foram redefinidas no arquivo, sem refatorar esses três.
- **Tabela do critério para o teste** (o nome do teste começa pelo número do item):

| Item | Teste (`it` ou `describe`) | Apoio importado |
| --- | --- | --- |
| 1.1 `play` | a peça 2.0 entrega um PR pelo code host falso, com o `fake-agent` (daemon inteiro) | `orchestration/e2e-fixture.ts` (`withPlayDaemon`), `launcher-fixture.ts` |
| 1.1 `github-issues` | triagem pelo Diretor, a peça para antes do push, a entrega só depois do Allow, o texto da issue como dado | `ready-workflows.test-support.ts` |
| 1.1 `pr-review` | revisão pelo Crítico, comentário só depois do Allow | `ready-workflows.test-support.ts` |
| 1.1 `ci-fix` | o CI que falhou, a correção na branch do mesmo PR, só depois do Allow | `ready-workflows.test-support.ts` |
| 1.2 push, comentário, rótulo | cinco casos: push antes do Allow e com `Deny`; PR que andou (`pr_moved`); comentário com `Deny`; rótulo só depois do Allow; um workflow com o nó de rótulo e sem aprovação é recusado pelo motor | `ready-workflows.test-support.ts` |
| 1.3 autor fora da lista | a issue do estranho não abre execução, pergunta, peça nem comentário; `workflow.trigger.skipped` com `reason: author`, sem `fired` | `ready-workflows.test-support.ts` |
| 1.4 pacote git assinado | prévia com assinatura, permissões e hash; hash errado dá 409; instalado numa ref fixa (sha); a versão ativada pela API, pela CLI (`runFlowCommand`) e pelo cliente (`ApiClient`), com validação e simulação pelas três portas, sobre o mesmo servidor e a mesma composição (sem reiniciar); `workflow.library.changed` a cada mudança; a CLI instala só com `--approve` | `api/routes/workflows.test-support.ts`, `workflows/packages/packages.test-support.ts` |
| 1.5 assinatura inválida | o manifesto editado depois de assinado é recusado (`invalid`), nada é instalado, sai `workflow.package.signature_failed`, e a CLI sai com 1 | idem |
| 2.1 `play` 2.0 | a peça 2.0 termina `DONE` com o daemon inteiro e, depois de parar o daemon, valem I1, I2, I4, I5, I6, I7 e I8, e o I3 no Linux | `chaos/invariants.ts`, `chaos/census.ts`, `orchestration/e2e-fixture.ts` |
| 2.1 workflow gerado | três sementes do `generateWorkflowPair`, no motor genérico, sobre um SQLite em disco: migra uma vez de 1.0.0 para 1.1.0, cada efeito uma vez, e valem I1, I2, I4, I5, I7 e I8 | `chaos/workflow-generator.test-support.ts`, `workflows/runtime.test-support.ts` |
| 2.2 continua na 2.0 | a execução nascida na 2.0.0, com a 2.1.0 ativada (`pin`), termina na 2.0.0, sem `workflow.migrated` | `play-migration.test-support.ts` |
| 2.3 ponto seguro e sem mapeamento | a migração pedida fica `pending` até o fim do estágio e se faz entre dois estágios, sem repetir nenhum (`workflow.migrated` com `scripting -> scripting`); sem mapeamento sai `no_mapping` com `workflow.migration_refused` e a execução segue na versão dela | `play-migration.test-support.ts`, `workflows/fixtures/migration-fixture.ts` |
| 2.4 snapshot 1.x | `reject` (padrão): a peça não é tocada, sai `workflow.snapshot_rejected` e `play.notice`; `cancel`: a peça termina `CANCELLED` | `pipeline/runner.ts` (`PlayRunner`) |
| 3.1 recado pelo mural | o recado de `alpha` chega a `beta`, marcado como dado; `max_per_actor` recusa com `collab.limit_reached` | `orchestration/e2e-fixture.ts` |
| 3.2 desvio e aviso | `supervision.signal` (`outside_demand`), aviso na fila e depois entregue na resposta MCP, registro no mural | idem |
| 3.3 `redirect` | `supervision.redirect`, `attempt.cancelled` e a demanda relançada com o aviso | idem |
| 3.4 `ask_director` | respondida pelo Diretor; prazo vencido com `on_timeout: continue` (o relógio falso anda 5 s) e com `blocked` (a demanda bloqueia e a peça não termina) | idem |
| 3.5 limites | `collab.limit_reached` (`ask_director.max_per_demand`) e `supervision.limit_reached` (`max_warnings_per_demand` e `director_budget`) | idem |
| 4 suíte da máquina | confere que a suíte equivalente existe (`pipeline/machine.test.ts`, `runner.test.ts`, `runner-legacy.test.ts`, `runner-xstate-snapshot.test.ts`, `flow-machine.test.ts`, `workflows/play-migration.test.ts`, `steps/play/play-steps.test.ts`) e anda a `play` 2.0 pelos oito estágios, na ordem da máquina antiga | `play-migration.test-support.ts` |

- **Resultado** [V]: o `Agent CI` do push do commit `55942bee` ficou verde (gate, estática e os dois shards de testes); o arquivo de aceite rodou com 33 testes em cerca de 58 s, nenhum pulado (o `ssh-keygen` existe na CI de Linux). Um 34º teste (a conferência da suíte do item 4) entrou no commit seguinte, `89c41769`, e o `Agent CI` dele também ficou verde (run `46207081786`), com 34 testes em cerca de 53 s, nenhum pulado. O tempo cabe na CI: os grupos de `ask_director` e de supervisão são `describe`s com prazo próprio de 120 s e 180 s.
- **O que NÃO foi coberto, e por quê** (marcado [N]; nada foi inventado):
  - [N] **O `kill -9` de verdade.** O harness do caos mata o processo filho, e este arquivo roda tudo no mesmo processo. Os invariantes I1 a I8 valem aqui sobre o store em disco de uma execução limpa; a morte do processo está nos `workflows/migration.chaos.test.ts`, `call-tool.chaos.test.ts`, `comment.chaos.test.ts` e nos `chaos/*.chaos.test.ts`, que rodam por `pnpm test:chaos`, **fora** do `Agent CI`. O I3 e o I6 não se aplicam ao workflow gerado em processo (não há cliente nem subida do daemon), como o `migration.chaos.test.ts` já documenta.
  - [N] **A migração da `play` 2.1 e o `pin` da 2.0 sobre a peça de verdade.** A peça real roda no `PlayRunner` e nos redutores (P10d), não no `WorkflowRuntime`; os itens 2.2 e 2.3 rodam a `play.yaml` e a `fixtures/play-2.1.yaml` no motor genérico com um `PlayStageHost` falso (como o `play-migration.test.ts`). A peça real cobre o item 2.1 (caos) e o item 2.4 (snapshot 1.x, no `PlayRunner`). Para a recusa sem mapeamento não há uma 2.x da `play` sem mapeamento, então ela roda na definição `ticket` da fixture de migração.
  - [N] **O editor da TUI.** O item 1.4 diz "pela API, pela CLI e pelo editor da TUI": aqui são a API, a CLI (`runFlowCommand`) e o cliente (`ApiClient`), que é o caminho que o editor usa. O editor de verdade (tela, teclas, validação ao digitar) está em `packages/tui/src/tabs/workflows/workflows-tab.integration.test.tsx` (mais `workflows-tab.test.tsx` e `model.test.ts`), e não num terminal real contra o daemon do `fake-agent`.
  - [N] **O teste manual do dono no Windows.** Fica por fora, e o fechamento da fase espera por ele.
  - [N] Nenhuma rodada real com Claude Code, Codex ou OpenCode: tudo é `fake-agent`, e o comportamento com um modelo real não foi medido.
- **O que fica para depois** (da lista do passo): a pergunta direta a outro Ator (N308, opção 3), depois da 10b; o editor visual, na Fase 12; a Fase 9b completa, como fase própria. Mais o que está marcado [N] acima.
- **Estado da fase** (ao fim do P16): o aceite automático está feito, e a §10 da arquitetura diz isso. A fase ainda não estava fechada. O fechamento veio depois, pela N338 (abaixo, "Fechamento da fase").
- **[proposta] (a decidir pelo dono):**
  1. **Fechar a Fase 11b só depois do teste manual no Windows** (instalar um pacote assinado, abrir a aba Workflows, ativar uma versão), com um roteiro curto que diga o que o aceite automático já cobriu. Alternativa: fechar já, e o Windows vira um item aberto.
  2. **Rodar o `pnpm test:chaos` (o `kill -9` de verdade sobre a migração e os passos) uma vez antes do fechamento**, e não só quando alguém lembrar. Alternativa: deixar como está, só na CI completa.
  3. **Ligar a peça real ao `WorkflowRuntime`** (a `play` 2.1 migrando de verdade), num passo próprio da Fase 12, ou aceitar que a migração da peça fique coberta só com o `PlayStageHost` falso.
  4. **Um e2e do editor da TUI num terminal real** contra o daemon do `fake-agent` (o `@microsoft/tui-test` do P17), que abre a aba Workflows, valida, grava e ativa uma versão. Alternativa: manter o editor coberto só pelo `workflows-tab.integration.test.tsx`.
  5. **Uma chave (por exemplo `OT_REQUIRE_SSH_KEYGEN=1`, no estilo do `OT_REQUIRE_PTY`)** que transforme em falha o pulo dos itens 1.4 e 1.5 quando o `ssh-keygen` não existe, para uma máquina sem OpenSSH não passar o aceite em silêncio. Alternativa: manter o pulo.
- **Decisões do dono, 2026-11-28 [V]** (por múltipla escolha; N338 do [docs/13](13-DECISOES-EM-ABERTO.md)):
  - item 1: **a fase fecha já, sem esperar o teste manual no Windows**, que vira um item aberto; o fechamento acontece quando entrarem os três extras abaixo (Claude entendeu as duas respostas juntas assim: "fechar já" e "os extras antes do fechamento");
  - itens 2, 4 e 5 ("Todas acima"): os três extras entram antes do fechamento, cada um no seu PR: o `pnpm test:chaos` completo (o workflow `Chaos` por `workflow_dispatch` na main, porque no #441 ele foi pulado: nenhum caminho do filtro mudou [V]), o e2e do editor da TUI num terminal real e a chave `OT_REQUIRE_SSH_KEYGEN`;
  - item 3: **a peça real ligada ao `WorkflowRuntime` vira um passo próprio da Fase 12** (a `play` 2.1 migrando de verdade, sem o `PlayStageHost` falso).

#### Fechamento da fase (2026-11-28, N338)

Os três extras da N338 entraram na main, e **a Fase 11b está fechada** [V]:

| Extra | Onde | Resultado |
|---|---|---|
| `pnpm test:chaos` completo | workflow `Chaos` por `workflow_dispatch` na main, run 46208418211, no commit 28bf9ec2 (o merge do P16) | os seis shards e o `chaos sea (linux-x64)` passaram [V] |
| Chave `OT_REQUIRE_SSH_KEYGEN` | PR #443 | com `OT_REQUIRE_SSH_KEYGEN=1` e sem o `ssh-keygen` no PATH, os testes do pacote assinado falham em vez de pular. A chave está ligada no `linux-tests` da CI e no `Agent CI` [V] |
| e2e do editor da TUI num terminal real | PR #444 | o `workflows-editor.terminal.e2e.test.ts` passou no job `tui-terminal` no Linux, no macOS e no Windows [V] |

**Como ficou o #443:**
- O `packages.test-support.ts` ganhou o `hasSshKeygen()` e o `describeWithSshKeygen(nome, [opções,] corpo)`:
  - com o `ssh-keygen` no PATH, é um `describe` comum;
  - sem ele e com a chave em `1`, vira um teste que falha com "OT_REQUIRE_SSH_KEYGEN=1 but ssh-keygen is not available in PATH: install the OpenSSH client.";
  - sem ele e sem a chave, pula, como antes.
- Usam o helper: o `phase11b-acceptance.e2e.test.ts`, o `install.test.ts` e o `sshsig.test.ts`.
- No `cross` (macOS e Windows), a chave não está ligada; lá há só um comentário [N: não foi conferido se os runners têm o `ssh-keygen` no PATH].

**Como ficou o #444:**
- O teste é um `it` único, num terminal de 240x60, contra o daemon do `fake-agent`:
  1. F7 abre a aba Workflows, e `n` cria um workflow novo;
  2. um YAML inválido mostra "1 error", a posição `9:5` e o caminho `edges[0]`;
  3. o Ctrl+S é recusado;
  4. depois da correção, a 0.1.0 é gravada e nasce ativa;
  5. `e` reabre a versão, e Ctrl+G com `y` ativa a 0.2.0;
  6. pelo `ApiClient`, no mesmo daemon, a biblioteca mostra `0.1.0:inactive` e `0.2.0:active`, com pelo menos 3 eventos `workflow.library.changed`.
- O `terminal.test-support.ts` passou a exportar o `LOGIN_URL` e o `startTerminalDaemon()`, que o `tui-terminal.e2e.test.ts` também usa.
- O teste rodou só com o terminal `alacritty`, o padrão [N: o `xtermjs` e o `ghostty` não rodaram]. Isso cobre o [N] "O editor da TUI" do P16: o editor de verdade agora roda num terminal real.

**Itens abertos depois do fechamento:**
- o teste manual do dono no Windows: instalar um pacote assinado, abrir a aba Workflows e ativar uma versão. O e2e do #444 já cobre a aba no Windows, mas com um workflow criado no editor, e não com um pacote assinado instalado de um repositório git;
- a peça real ligada ao `WorkflowRuntime`, num passo próprio da Fase 12 (N338);
- o que ficou [N] no "Como ficou" do P16 e não foi coberto pelos extras: a migração da `play` 2.1 sobre a peça real (vai ao passo da Fase 12) e nenhuma rodada real com Claude Code, Codex ou OpenCode. O `kill -9` de verdade foi coberto pelo Chaos completo.

**[proposta] (a decidir pelo dono):**
1. O helper do `ssh-keygen` fica no `packages.test-support.ts`, junto do suporte dos pacotes, e não num arquivo próprio.
2. O `install-sh.test.ts`, que exige OpenSSH 8.0 ou mais novo, fica fora da chave e continua pulando sozinho.
3. A mensagem de falha da chave é em inglês, como as outras mensagens dos testes.
4. O e2e do editor usa um `it` único, num terminal de 240x60, com o suporte em `terminal.test-support.ts`.
5. O e2e confere pelo menos 3 eventos `workflow.library.changed`, e não um número exato.
6. Para navegar, o e2e desce com `j` até "Origin: yours" e usa PageUp e End, e não Ctrl+Home e Ctrl+End.
- **Decisões do dono, 2026-11-28** [V]: as seis escolhas [proposta] acima foram aceitas ("Todas acima" nas duas perguntas: a chave do `ssh-keygen` e o e2e do editor), por múltipla escolha, igual à recomendação. Não há N próprio no docs/13; o fechamento está na N338.

### P17. Testes da TUI num terminal real (N320)

**Arquivos:** `packages/tui/package.json` (o `@microsoft/tui-test` fixado em `0.1.1`, só como dependência de desenvolvimento), `packages/tui/src/terminal.test-support.ts` (novo), `packages/tui/src/pty.focus.test.ts` (refeito em cima dele), `packages/tui/src/tui-terminal.e2e.test.ts` (novo) e o job da CI que roda esses testes nos três sistemas.

- O suporte abre o `ot tui` compilado contra o daemon do fake-agent (`startChatDaemon`), num terminal emulado, com HOME e pastas temporárias, e fecha tudo no fim.
- O terminal vem da chave `OT_TUI_TEST_BACKEND`: `alacritty` (o padrão), `xtermjs`, `ghostty` ou `all`, que roda cada teste nos três.
- O e2e cobre o que o `ink-testing-library` não vê: as cores do tema, o link OSC 8, o clique do mouse por área, o redimensionamento, o Ctrl+C e a saída limpa do binário real.
- Na falha, o trace (`trace.md`) e o texto da tela vão como artefato da CI, para leitura sem rodar de novo.
- Onde falta o build ou o binário da plataforma, o teste é pulado; com `OT_REQUIRE_PTY=1`, o pulo vira falha, como hoje.
- **Aceite próprio:** os testes passam na CI de Linux, macOS e Windows. Um tema com a cor trocada faz o teste de cor falhar.

**Como ficou** (2026-11-26; [V] no Linux, com os três terminais emulados; macOS e Windows pela CI deste PR):

- O `terminal.test-support.ts` abre o `main.js` da TUI ou o `ot tui` compilado contra o daemon do fake-agent, com HOME e pastas temporárias. A função `withTui` grava o trace e o texto da tela em `OT_TUI_TEST_ARTIFACTS` quando o teste falha.
- O `ui` do teste vai pelo `OT_TUI_UI`, por cima do `SAFE_UI` (assistente `never`, navegador do login `off`). O daemon recebe o mesmo no `config.yaml`, que o `ot tui` lê. Assim nenhum teste abre navegador nem o assistente.
- O `tui-terminal.e2e.test.ts` tem 8 testes por terminal (24 com `OT_TUI_TEST_BACKEND=all`, [V] todos passam):
  - as cores do tema `otheater` por célula (cabeçalho, borda da área com foco, as outras);
  - o tema `terminal`, que sai com as cores nomeadas 12 e 8 da paleta de 16, e não em cor verdadeira;
  - o redimensionamento de 120x30 para 213x83;
  - o clique do mouse em cada área;
  - o link OSC 8 do painel de login (`getByLink`), com o endereço `.invalid` e sem navegador;
  - o Ctrl+C no `main.js` e no `ot tui`, com código 0;
  - um sinal (fora do Windows).

  No fim, o terminal tem de voltar como estava: sem tela alternativa, com o cursor visível, sem bracketed paste e sem modo de mouse.
- O `pty.focus.test.ts` saiu do `pty` do Python e roda em cima do suporte. Ele manda os três pedaços SGR medidos no terminal do Claude desktop, depois do redimensionamento, agora nos três sistemas.
- **Bug achado e corrigido:** com o protocolo de teclado do kitty, o Ctrl+C chega como `ESC [99;5u`, e a TUI não saía. O `isCtrlC` (`keys/use-keymap.ts`) aceita as duas formas, e os testes de `app` e `run` cobrem as duas.
- **Aceite da cor** [V]: com a borda ativa trocada para `#7d8cfe` na paleta, o teste falhou com "expected '#7d8cfe' to be '#7d8cff'"; com a cor de volta, passou.
- [N] Com o `signal('TERM')` do tui-test 0.1.1, o código de saída é 129 e não 143, provavelmente porque a sessão termina com um hang-up (não confirmado no código dele). O teste aceita qualquer código de sinal; o código de cada sinal continua testado no `run.test.tsx`.
- CI: o job novo `tui-terminal` roda os dois arquivos no Ubuntu, no macOS e no Windows, com `OT_REQUIRE_PTY=1`, nas mesmas condições do `linux`. No Windows, ele compila antes o `ot-job-launcher.exe`. Na falha, sobe o artefato `tui-terminal-<sistema>`. Os dois arquivos levam `// ot-ci: no-cross`, para o `cross` não repetir.
- O que a CI mostrou (2026-11-26):
  - Nos runners, a tela ficava vazia. O Ink 8 (`is-in-ci`) trata como CI qualquer `CI` cujo valor não seja `0` nem `false`, até a vazia, e aí só escreve o último quadro. O `supports-color` tira a cor quando a chave `CI` existe. O suporte apaga `CI` e `CONTINUOUS_INTEGRATION` do processo do teste [V: com `CI=true`, os 10 testes passam].
  - No macOS, o aviso da tecla Option toma o lugar da barra de atalhos até a primeira tecla. Depois de desenhar a tela, o suporte aperta F12, que não tem atalho.
  - No Windows, o ConPTY do runner descarta o desligamento do mouse (`?1006l ?1002l ?1000l`). A TUI escreve as sequências duas vezes, como no Linux, e o `?2004l` e o `?1049l` entre elas passam [N: visto no trace, não no código do ConPTY]. Lá o teste não confere o modo do mouse. Fica para o roteiro manual: no Windows Terminal, sair com Ctrl+C e mexer o mouse não pode escrever nada no shell.
- **Decidido pelo dono** (2026-11-26, por múltipla escolha, tudo igual à recomendação; docs/13, N320):
  - o `alacritty` é o terminal padrão;
  - as cores ficam escritas em hexadecimal no teste, e não lidas da paleta, para que uma cor trocada por engano falhe;
  - o `SAFE_UI` fica como está (assistente `never`, navegador do login `off`);
  - os testes rodam num job próprio da CI, o `tui-terminal`, e não no `cross`;
  - a variável do repositório `OT_TUI_TEST_BACKEND` escolhe o terminal na CI, e sem ela vale o `alacritty`. Quem cria a variável é o dono; o Claude não cria.

## Riscos

Os do docs/24 §13 continuam valendo. Este plano acrescenta três **[proposta]**:
- **O P3 troca o núcleo de uma vez (D2), sem a máquina antiga como rede de segurança.** Mitigação: o critério 4 (a mesma suíte) e o caos verde são condição de merge do P3. Se o P3 não fechar, a máquina escrita à mão continua na main, porque o P3 é um PR só.
- **O aviso pela resposta MCP pode não chegar** se o Ator não chamar mais nenhuma ferramenta. Mitigação: se o Ator encerrar sem receber o aviso, o daemon registra `supervision.warning` com `delivered: false`, e o Diretor decide no `submit`. A injeção direta (N308, opção 3) fica para depois da 10b.
- **Sondagem e cota do GitHub.** O laço gasta chamadas da API do GitHub. Mitigação: `poll.interval` com mínimo de `1m`, `on_error: backoff` e o evento `workflow.poll.failed`. [N] O limite de chamadas do `gh` autenticado não foi medido neste plano.
