# 24 — Desenho do motor de workflows

> Estado: **desenho aprovado, implementação depois da Fase 11** (decisões do dono em 2026-11-23, por múltipla escolha, N291 a N298 do [docs/13](13-DECISOES-EM-ABERTO.md)). Este documento é a base do plano da fase nova (Fase 11b na [arquitetura](framework-ideas/arquitetura.md), §10). O plano é o [docs/26](26-PLANO-DA-FASE-11B.md) (2026-11-25), e as perguntas da seção 14 foram decididas nele (N310 a N319). Onde este desenho e o plano divergem, vale o plano.
>
> Marcas: **[V]** verificado localmente no código em 2026-11-23; **[proposta]** desenho a implementar; **[N]** não confirmado.

## 1. O que se quer

Hoje o OTheater roda um fluxo só, a peça teatral. A ideia do dono (2026-11-23) é que o motor de estados aceite **workflows diferentes**, criados pelo usuário, e que a peça vire **uma definição entre outras**. Exemplos do dono:

- um workflow que acompanha as issues de um repositório do GitHub e atua assim que uma issue nova chega;
- o ciclo de vida de um projeto: quando o projeto termina, ele entra em depuração e correção de bugs. O novo cenário é o projeto do GitHub mais o workflow de issues, ativo por um prazo ou sem prazo, até o Produtor parar.

E, sobre o uso:

- associar workflows a cenários e trocá-los com o cenário em uso;
- criar o workflow dentro do app, validar, salvar e aplicar na hora;
- importar workflows como pacotes, sem precisar de versão nova do OTheater.

## 2. Como está hoje [V]

- `packages/daemon/src/pipeline/machine.ts` (cerca de 1.200 linhas) é **uma** máquina XState escrita à mão, com estados fixos: `NEED`, `PLANNING`, `CLARIFYING`, `REVIEWING_PLAN`, `SCRIPTING`, `REVIEWING_SCRIPT`, `EXECUTING`, `INTEGRATING`, `CRITIQUING`, `DECIDING`, `DELIVERING`, `AWAITING_PRODUCER`, `DONE` e `CANCELLED`.
- `pipeline/flows.ts` (`assertPlayFlowLinked`) só confere que o descritor `play` do registro de fluxos bate com essa máquina: a versão, os papéis e os eventos.
- `flows.<id>` (Fase 9, P12; N133, N241 e N243) só pula `plan_review` e `critique`. O papel de cada etapa é fixo, e o snapshot guarda `context.flow = {id, version, hash, skip}`.
- Os efeitos ficam fora da máquina (intenção, execução e resolução no journal de efeitos), e a reconciliação na subida resolve o que ficou pendente. Isso é o que a Fase 11 testa com o caos.
- A arquitetura (§5.18) já previa "máquinas XState por nome e versão, montadas com etapas reutilizáveis", mas com a fonte "módulos oficiais". O código ficou mais rígido que o texto.

## 3. Decisões (2026-11-23)

| N | Pergunta | Decisão |
|---|---|---|
| N291 | Adotar e quando | Adotar. É uma fase nova logo depois da Fase 11, antes da 10b e da web. O harness de caos da Fase 11 serve de rede de segurança para a troca do motor. |
| N292 | O que uma definição pode conter | Um grafo declarativo em YAML com os tipos de passo oficiais. Os plugins entram pelo passo "chamar ferramenta" (MCP, fora do processo). Nenhum código do usuário roda dentro do motor. |
| N293 | Workflows prontos | Além da peça migrada, vêm três: issues do GitHub, revisão de PR e conserto de CI. |
| N294 | Segurança dos gatilhos externos | O padrão é fechado, com aprovação. Só disparam autores e labels permitidos. Push e comentário público pedem aprovação humana, e há orçamento por execução. Tudo é chave de config, que o usuário pode afrouxar. |
| N295 | Workflow trocado durante uma peça | A peça em curso fica na versão com que nasceu, e a versão nova vale na hora para as próximas. Migrar a peça em curso é opcional, só num ponto seguro e com um mapeamento de estados validado. |
| N296 | Onde ficam e como se ligam aos cenários | Biblioteca global mais vínculo por cenário. O cenário guarda o padrão e a lista dos permitidos, e cada peça escolhe entre os permitidos. O vínculo tem ciclo de vida: prazo (data, duração ou nenhum), pausar, retomar e parar. |
| N297 | Editor no app | A API do daemon permite validar, simular, salvar e ativar sem reiniciar. Na TUI há um editor do YAML com validação ao vivo, diff entre versões e simulação. O editor visual em grafo fica para a web (Fase 12). |
| N298 | Pacotes | Instalados de um arquivo ou de um repositório git com ref fixa. Na instalação, o app mostra as permissões pedidas e aplica o padrão fechado com aprovação. A assinatura é conferida quando existe, e uma chave de config pode exigi-la. |

## 4. Conceitos [proposta]

- **Definição de workflow:** um documento YAML com `id`, `version`, `engine` (a faixa de versão do motor que ela aceita), `inputs`, `nodes`, `edges`, `limits` e `triggers` opcionais. É dado, nunca código. Fica no store com o hash do conteúdo canônico.
- **Tipo de passo:** a unidade que o motor sabe executar. O registro é oficial (§5.18), e cada tipo declara:
  - o schema dos parâmetros;
  - o schema da saída;
  - o papel que usa, se usar;
  - os efeitos que pode causar;
  - os pontos seguros, onde a peça pode ser migrada.
- **Gatilho:** o que cria uma execução. São os tipos do registro de gatilhos (§5.20), ampliados nesta fase.
- **Vínculo:** liga um workflow (id e faixa de versão) a um cenário, com parâmetros, gatilhos, prazo e estado: `active`, `paused`, `stopped` ou `expired`.
- **Execução:** uma peça, no sentido de hoje, de um workflow. Ela guarda `{id, version, hash}` da definição com que nasceu.
- **Pacote:** um conjunto de definições com manifesto, instalado sem versão nova do OTheater.

### Tipos de passo da primeira versão [proposta]

- **Os da peça:**
  - `plan` (Diretor);
  - `clarify` (pergunta ao Produtor);
  - `review` (Revisor, de plano ou de roteiro);
  - `script`;
  - `execute_dag` (Atores);
  - `integrate`;
  - `critique` (Crítico);
  - `decide`;
  - `deliver` (branch, PR, merge, segundo `delivery.mode`).
- **Genéricos:**
  - `call_tool` (ferramenta do framework ou de plugin, por MCP, fora do processo);
  - `wait_event` (espera um evento tipado, com prazo);
  - `branch` (escolhe a aresta por condição);
  - `approval` (aprovação humana pelo chat ou pela interface, com prazo e o que fazer quando vence);
  - `notify`.
- **Do code host:**
  - `comment` (issue ou PR);
  - `label`;
  - `fetch_issue`, `fetch_pr` e `fetch_ci_log` (só leitura).
- **De agente (P10f-a, N337):** `agent` (um agente de um papel, com prompt e schema de saída; seção própria abaixo).

Um tipo de passo novo só entra por módulo oficial e, portanto, por versão nova. O que é novo e não muda o motor entra por `call_tool` em plugin, sem versão nova.

### O passo `comment` (P10e) [proposta]

- **Parâmetros:** `target` (`issue` ou `pr`) e `body`. O texto do comentário é `params.body`; se faltar, vale a entrada `body` da execução.
- **O corpo lê um nó anterior:** `body: '${nodes.<nó>.summary}'` (P10c). Para um nó `run_play`, `summary` é o resumo que a peça deixou (o estado final, a branch e o PR). O runtime troca a referência antes de o passo rodar; se o nó não rodou ou o campo não veio, o passo falha com `interpolation_unresolved`, e um comentário nunca sai vazio.
- **O `body_from` saiu** (dono, 2026-11-28): não há release, então não se guarda compatibilidade. O `comment` não tem mais esse parâmetro, e uma definição que o traga é recusada pelo validador com o erro de sempre para parâmetro desconhecido.
- **Os workflows prontos** (seção 11) escrevem a forma nova e ficam na versão 1.0.0. Como a versão não subiu, a troca de conteúdo entra pela regra de substituição na subida ("Os workflows `builtin` na subida", logo abaixo do evento `workflow.library.changed`).
- **Efeitos:** não mudam: o comentário continua uma escrita pública (`publicWrites`), passa pela aprovação de `workflows.security.require_approval` e leva a marca escondida da chave de efeito.

### O passo `agent` (P10f-a; N337) [proposta]

- **O que é:** o passo genérico que o dono pediu (N337, 2026-11-28): o nó nomeia o papel, o prompt e o schema da saída, e o passo roda um agente desse papel e devolve a resposta. A decisão fixa os parâmetros (papel, prompt, saída e prazo) e que a sessão é a que os papéis já têm. Os nomes e os detalhes abaixo são [proposta].
- **O nó:** `role:` no próprio nó (obrigatório; só os papéis que já existem, e o validador recusa o ausente ou o desconhecido) e, em `params`:
  - `prompt`: o texto da tarefa; aceita `${nodes.<nó>.<campo>}`;
  - `output`: opcional; um mapa de campos nos tipos das condições (por exemplo `decision: { enum: [fix, ask_info] }`). `summary` é sempre da saída e não se declara;
  - `context`: opcional, `issue`, `pr` ou `ci_log`. O texto da issue, do PR ou do log entra no prompt como texto de fora (`<untrusted-text>`), com o aviso de que é dado e não ordem;
  - `number`: com `context`; ausente, vale o número que o gatilho deu (`issue` ou `pr`);
  - `timeout`: ausente, vale `workflows.runtime.agent.timeout` (`30m`).
- **A saída:** `summary` (o texto do agente) mais os campos do schema. Ela é conferida antes de a execução seguir: um campo que falta ou de outro tipo nunca vira valor. O validador conhece os campos de cada nó (`outputFor`), então uma aresta `when output.decision == "fix"` e uma referência `${nodes.triage.question}` são conferidas na definição.
- **Quem responde:**
  - o **Diretor** responde na sessão dele, por uma decisão do tipo `workflow.agent` (sem peça): ele a lê no `next_action`, que traz o formato da resposta e um exemplo, e responde com `decide`. O Diretor não é Executor;
  - **qualquer outro papel** roda como Executor num worktree do repositório (o caminho do Autor da fila de ideias), com a política do papel, e entrega pela ferramenta `submit`.
- **Resposta fora do schema:** é o evento `workflow.agent.output_invalid` (nó, papel, tentativa, motivos e `action`). Com `workflows.runtime.agent.on_invalid_output: retry_once` (padrão) o agente é perguntado mais uma vez, com os motivos; com `fail`, ou na segunda resposta inválida, o passo termina com `agent_invalid_output` e os motivos em `detail`.
- **Prazo:** o `timeout` do nó, ou a chave. O limite é guardado no memo, então um reinício continua a contagem. Vencido, o passo termina com `agent_timeout` e a sessão é mandada parar.
- **Outras falhas do passo:** `role_missing`, `prompt_missing`, `number_missing`, `agent_unavailable` (nenhum Executor para o papel), `agent_no_answer` (o turno acabou sem `submit`) e `agent_failed` (a sessão caiu).
- **Efeitos:** `agent`: abre uma sessão e gasta cota. Não faz push e não escreve em público. Não é ponto seguro, porque a sessão não é retomada; depois de um reinício, a decisão do Diretor que já existe é achada e o Diretor não é avisado de novo.
- **Fora desta fase:** papéis novos, de bundle ou de configuração (a Fase 11c abre o registro).

### Exemplo (ilustrativo) [proposta]

```yaml
id: github-issues
version: 1.0.0
engine: ">=1 <2"
inputs:
  repo: { type: code_host_repo }
triggers:
  - type: code_host.issue_opened
    filter: { labels_any: [bug], authors: allowlist }
nodes:
  read:    { step: fetch_issue }
  triage:  { step: plan, role: director, params: { prompt: triage } }
  ask:     { step: approval, params: { timeout: 24h, on_timeout: stop } }
  fix:     { step: execute_dag }
  check:   { step: critique }
  deliver: { step: deliver, params: { mode: pr, link_issue: fixes } }
  reply:   { step: comment, params: { target: issue } }
edges:
  - read -> triage
  - triage -> ask      when: output.kind == "fix"
  - triage -> reply    when: output.kind == "needs_info"
  - ask -> fix         when: output.approved
  - fix -> check
  - check -> fix       when: output.verdict == "redo"   # bounded by limits.redo
  - check -> deliver   when: output.verdict == "ok"
  - deliver -> reply
limits: { redo: 2, budget_usd: 5, max_duration: 4h }
```

As condições das arestas usam uma linguagem fechada: comparações, `and`, `or`, `not` e `in`, sobre campos da saída tipada do passo anterior e das entradas. Não há chamadas nem laços dentro da expressão.

## 5. Compilação e validação [proposta]

A definição vira uma máquina XState por um compilador do núcleo. O compilador recusa a definição, com erro tipado e o caminho do campo, quando:

- o schema não bate (zod, como os registros de hoje);
- um tipo de passo ou um papel não existe, ou a versão do motor fica fora da faixa;
- os tipos não batem entre a saída de um passo e o que a condição da aresta lê;
- algum nó é inalcançável, ou algum nó não chega a um fim (`done`, `cancelled` ou `failed`);
- um ciclo não tem limite declarado em `limits`;
- uma ferramenta ou um plugin exigido não está instalado;
- a sintaxe de uma interpolação (`interpolation_syntax`), ou uma referência a um nó que não existe, que não chega antes do nó que a lê, ou a um campo que a saída do tipo de passo não tem, ou a uma entrada não declarada (`interpolation_ref`);
- falta aprovação antes de push ou comentário público quando `workflows.security.require_approval` exige.

### As saídas de um nó nos nós seguintes (P10c) [proposta]

- Um parâmetro de texto pode trazer `${nodes.<nó>.<campo>}` (a saída de um nó anterior, com o caminho dentro dela) ou `${inputs.<nome>}`; o runtime troca pelo valor logo antes de o passo rodar. `$${` escreve um `${` literal. Os nomes dos campos são os do `output` de cada tipo de passo (seção 4).
- Um texto que é uma referência só mantém o tipo do valor (um número continua número); com texto em volta, a referência tem de ser texto, número ou booleano.
- O validador confere a sintaxe, o nó (existe e chega antes por alguma aresta) e o campo (existe no tipo de saída do passo). Em execução, valor ausente (o nó não rodou nesta execução, ou o campo não veio) falha o passo com `interpolation_unresolved`, nunca vira texto vazio.
- O runtime guarda, no snapshot da execução (`runtime.outputs`), só a última saída dos nós que algum parâmetro lê, então a retomada depois de uma queda mantém o que o nó seguinte precisa.
- O `comment` lê o texto de um nó anterior assim: `body: '${nodes.<nó>.summary}'` (seção 4, "O passo `comment`"); o antigo `body_from` foi removido.

A mesma validação roda em quatro lugares: na subida do daemon, na API (`validar`), na instalação de pacote e na ativação. Uma definição inválida nunca entra no registro, e uma peça nunca descobre no meio do caminho que a definição era ruim.

## 6. Execução e durabilidade [proposta]

- **Efeitos:** continuam fora da máquina, pelo journal de efeitos. Cada tipo de passo declara os efeitos e a chave de idempotência dele. A reconciliação na subida não muda.
- **Snapshot:** cada execução guarda `{id, version, hash}` da definição. Na subida, o daemon recompila a definição pelo hash guardado no store (as versões antigas não são apagadas enquanto houver execução viva nelas).
- **Os invariantes da Fase 11 (I1 a I8) valem para qualquer workflow.** O harness de caos ganha um gerador de definições pequenas e roda os mesmos cenários sobre elas, além da peça.
- **Troca da peça atual (revista em 2026-11-25, N311):** a peça vira a definição `play` 2.0, com os mesmos estados, e substitui de uma vez a máquina escrita à mão, que sai do código. Não há migração dos snapshots 1.x: como nunca houve release, eles só existem em desenvolvimento e são recusados com aviso e evento (`workflows.legacy_snapshot`). O mecanismo da N295 é testado com uma 2.0 → 2.1 de teste.

### Troca de versão com a peça em curso (N295)

- A versão nova ativada vale para as execuções que nascem depois.
- A execução em curso fica na versão dela. O Produtor pode pedir a migração, que só acontece num ponto seguro (entre passos, sem efeito `pending`), com um mapeamento `estado antigo -> estado novo` declarado na versão nova e validado pelo compilador. Sem mapeamento, a migração é recusada com o motivo.

## 7. Biblioteca, cenários e ciclo de vida (N296)

- **Biblioteca global:** as definições instaladas (oficiais, do usuário e de pacotes), com as versões delas.
- **No cenário:** `workflows.default` e `workflows.allowed`. Cada peça escolhe um workflow da lista permitida, e o padrão é `default`. Para os cenários que já existem, o padrão é `play`.
- **Vínculo com ciclo de vida:** um cenário pode ter vínculos ativos com gatilho. Exemplo do dono: o projeto termina e o Produtor ativa o vínculo "issues do GitHub" no mesmo cenário.
  - **Prazo:** `until` é uma data, uma duração ou `none`. Ao vencer, o vínculo fica `expired` e gera um evento.
  - **Produtor:** pausar, retomar e parar, pelo chat, pela paleta e pela API.
  - **Orçamento por período:** ao chegar ao teto, o vínculo pausa e gera um evento, com aviso no chat.
  - **Concorrência:** quantas execuções do mesmo vínculo rodam ao mesmo tempo (`concurrency`, padrão 1), e o que fazer com o gatilho que chega com outra em curso (`queue`, `skip` ou `replace`).
- **Q4 continua aberta:** automação contínua numa assinatura (docs/13). O desenho deixa o caminho pronto, e a escolha entre conta de assinatura e chave de API para vínculos com gatilho segue a decisão da Q4, quando vier.

### O evento `workflow.library.changed` (P10e) [proposta]

- **Quando sai:** a cada mudança real da biblioteca, de dentro da própria `WorkflowLibrary`, então toda porta é coberta (API, CLI, TUI, instalação de pacote e a subida do daemon). Os valores de `change` são:
  - `installed`: uma versão que não existia (reinstalar o mesmo conteúdo não gera evento);
  - `activated`: a versão passou a ser a ativa (ativar a que já é ativa não gera);
  - `deactivated`: a versão ativa foi desativada;
  - `removed`: a versão saiu da biblioteca;
  - `replaced`: o conteúdo de um `builtin` foi trocado na subida do daemon, sob a mesma versão e com o estado mantido (seção seguinte).
- **O que leva:** `workflowId`, `version`, `change`, `source` (`builtin`, `user` ou `package`) e `packageId` (ou `null`). O evento é uma situação, na regra "o que muda vira evento": ele não carrega a definição, quem quer o texto pergunta à API.
- **Quem lê:** hooks e plugins, como qualquer evento tipado, e a aba Workflows da TUI. A aba recarrega a lista sozinha, sem mexer no editor aberto: se o YAML em edição é de um workflow que mudou em outro lugar, a aba avisa na tela e o texto fica como está. O que a própria aba acabou de fazer não conta como mudança de fora (janela de 5 s por `id@versão`). [proposta]
- **A chave:** `ui.workflowsTab.onLibraryChange` (`reload`, `notify` ou `off`; padrão `reload`) escolhe o que a aba faz com o evento.

### Os workflows `builtin` na subida (P10e; dono, 2026-11-28) [proposta]

- **O que a subida faz** (`WorkflowLibrary.installBuiltin`, usado por `installBuiltinPlay` e `installReadyWorkflows`): uma versão que a biblioteca não tem é instalada como sempre; o mesmo conteúdo de novo não muda nada (nem o estado que o Produtor escolheu). Quando a biblioteca já tem o mesmo `id@versão` como `builtin` e o hash difere (o build trouxe texto novo sob o número velho), a chave `workflows.builtin.on_change` decide.
- **`replace` (padrão):** o conteúdo novo toma o lugar do gravado, numa transação, e o estado fica (ativa continua ativa, inativa continua inativa). Sai `workflow.library.changed` com `change: replaced`. Só vale se nenhuma execução viva nasceu nessa versão.
- **`keep`, ou uma execução viva nasceu na versão:** o conteúdo gravado fica, a subida segue e a situação vai ao log e ao evento `daemon.notice` com `kind: builtin_workflow_not_replaced` (o nome foi aprovado pelo dono em 2026-11-28). Na subida seguinte, sem a execução viva, a troca acontece.
- **`user` e `package` seguem imutáveis:** outro conteúdo sob a mesma versão é o `Conflict` de sempre, porque o daemon nunca reescreve uma versão do Produtor.

## 8. Gatilhos novos [proposta]

Os gatilhos da v1 (§5.20) continuam: manual, uma vez, cron, intervalo e depois do reset da cota. Entram:

- **Evento interno:** qualquer evento tipado do daemon, incluindo `plugin.<id>.*`. Casa com a regra de que situações viram eventos.
- **Do code host, por consulta periódica:** `code_host.issue_opened`, `code_host.issue_labeled`, `code_host.pr_opened` e `code_host.ci_failed`. São por consulta porque o daemon só escuta em 127.0.0.1 (Q16) e não recebe webhook. O webhook fica depois, por um túnel ou relé escolhido pelo usuário.
- **Filtros obrigatórios dos gatilhos do code host:** autores permitidos (`allowlist`, `collaborators` ou `any`), labels e o repositório do cenário.

## 9. Segurança (N294 e N298)

O texto de issue, PR e log de CI é escrito por terceiros e chega ao agente. É a mesma classe de risco do R17 (navegador) e do R18 (tarefa sem supervisão). O padrão é fechado:

- **Quem dispara:** `workflows.triggers.authors: allowlist` (padrão), `collaborators` ou `any`, e os labels exigidos pelo vínculo.
- **Aprovação humana** antes de push, de comentário público e de label: `workflows.security.require_approval: [push, comment, label]` (padrão), sem push e comentário (`none`), ou uma lista própria.
- **Orçamento:** por execução, por vínculo e por período, com `on_exhausted: pause` (padrão) ou `stop`.
- **Isolamento:** o texto externo vai ao prompt marcado como não confiável, e as cascas e permissões de hoje (Fase 4) valem iguais.
- **Pacotes:**
  - a instalação mostra as permissões pedidas pelo manifesto (gatilhos, ferramentas, papéis, efeitos e acesso de rede) e só segue com o ok do Produtor;
  - `workflows.packages.signature: verify_if_present` (padrão), `require` ou `off`;
  - a origem é um arquivo local ou um repositório git com ref fixa (commit), nunca um branch móvel;
  - uma atualização com permissão nova pede ok de novo.

## 10. API, CLI e editor (N297)

- **API do daemon:**
  - `validate` devolve os erros com o caminho do campo;
  - `simulate` tem dois modos, `workflows.simulate.mode` (`dry`, o padrão, ou `fake_agent`; o corpo da chamada e `ot flow simulate --mode` valem mais que a chave). No `dry` ele só segue as arestas sobre saídas fabricadas. No `fake_agent` (P10f-c) ele **roda** a definição pelo `WorkflowRuntime` de verdade, num store descartável (um SQLite numa pasta temporária, apagada ao fim) e com um relógio virtual, com o agente falso no papel de Executor de todo papel e um code host e um issue tracker falsos: comentário, rótulo, push e PR só são **anotados**, nunca feitos. As aprovações são respondidas por uma política de quem chama (`workflows.simulate.approvals`: `approve_all` ou `deny_all`; ou um objeto nó -> `approve`/`deny` no corpo). Os `outputs` e o `fail` por nó continuam valendo. O resultado traz os nós percorridos, a saída de cada passo, os efeitos que teriam acontecido (`recorded`) e quantos eventos de cada tipo o motor escreveu (`events`). Em nenhum dos modos há cota, sessão, Executor, rede ou escrita no store de verdade;
  - `save` cria uma versão nova (nunca sobrescreve);
  - `activate` e `deactivate`;
  - `diff` entre versões;
  - `list` e `get`;
  - `install_package` e `remove_package`.
- **CLI:** `ot flow validate|simulate|save|activate|diff|list|install|remove`.
- **TUI:** o editor do YAML tem validação ao vivo (o erro aparece na linha), diff da versão ativa, simulação com o caminho percorrido e ativação com confirmação. A lista de vínculos do cenário aparece com estado, prazo, orçamento gasto e as ações de pausar, retomar e parar.
- **Web (Fase 12):** o editor visual em grafo, sobre a mesma API.

## 11. Workflows prontos (N293)

1. **`play`:** a peça teatral migrada. Continua o padrão.
2. **`github-issues`:** o gatilho é uma issue nova com label e autor permitidos. Os passos são:
   - leitura;
   - triagem pelo Diretor, um passo `agent` (corrigir, ou pedir informação ao autor, o que passa por uma aprovação própria e vira um comentário, sem peça);
   - aprovação;
   - a peça de correção;
   - PR com `Fixes #N`;
   - comentário na issue.
3. **`pr-review`:** o gatilho é um PR aberto por outra pessoa. O Crítico revisa e comenta, sem push: a revisão é um passo `agent` (sem peça), e a aprovação vem depois dela e mostra o texto que vai virar o comentário. O comentário passa por aprovação no padrão.
4. **`ci-fix`:** o gatilho é a CI vermelha num PR do próprio usuário. O workflow lê o log, corrige e faz push na mesma branch, depois da aprovação no padrão. O limite de tentativas vem de `limits`.

Estado dos desvios desta seção (P10d, [V] com os testes locais): o PR do `github-issues` já termina com `Fixes #N`. Desde o P10f-a ([V] com os testes locais), a triagem pelo Diretor e o `pr-review` só com o Crítico existem, pelo passo `agent`. Desde o P10f-b ([V] pela leitura do código; os testes novos não rodaram na máquina do agente) os dois últimos também existem: a aprovação depois do trabalho (o `run_play` com `delivery: hold` para antes do push e o passo `push_play`, depois da `approval`, é que empurra e abre o PR) e o `ci-fix` empurrando para a branch do próprio PR (`push_play` com `target: pr_branch`, sem force, com o teto `workflows.codehost.pr_branch_max_attempts`). Com isso, os desvios desta seção estão fechados; o que fica é medir com um modelo real (docs/26).

Os três novos também servem de teste do motor: cada um tem uma simulação com o agente falso e um cenário de caos.

## 12. Dependências e o que muda

- **Porta do code host:**
  - hoje ela só tem métodos de branch e PR [V: `packages/core/src/ports/code-host.ts`];
  - os workflows de issues, revisão e CI precisam de métodos de issue, comentário, label e log de CI. Eles podem ir na mesma porta ou numa porta `IssueTracker` (escolha no plano);
  - a ligação em produção vem do P13 da Fase 11 (N289, `adapters.code_host`).
- **Agendador:** os gatilhos por consulta e os vínculos com prazo precisam de quem rode no tempo. O agendador da Fase 9b não está no código (N285). A ordem entre a 9b e esta fase vai para o plano.
- **Arquitetura:**
  - **§5.18, linha "Fluxos":** a fonte deixa de ser só "módulos oficiais". Os tipos de passo continuam só de módulos oficiais, e as definições também vêm do usuário e de pacotes.
  - **§5.20:** recebe os gatilhos novos e o vínculo entre cenário e workflow.
  - **§10:** ganha a Fase 11b.
  - **N243, a parte do P12 da Fase 9 (as etapas fixas do `flows.<id>`),** é revisada: o `flows.<id>` de hoje vira parâmetro da definição `play`, com o mesmo efeito, e a chave antiga continua aceita e é traduzida.
- **Chaves de config novas (todas com modos, padrão entre parênteses):**
  - `workflows.default` (`play`);
  - `workflows.allowed` (`all_installed` ou uma lista);
  - `workflows.running_on_change` (`pin`, `migrate_at_safe_point`);
  - `workflows.triggers.authors` (`allowlist`, `collaborators`, `any`);
  - `workflows.security.require_approval` (`[push, comment, label]`, `none` ou uma lista);
  - `workflows.budget.on_exhausted` (`pause`, `stop`);
  - `workflows.packages.signature` (`verify_if_present`, `require`, `off`);
  - `workflows.packages.sources` (`file`, `git`);
  - `workflows.binding.concurrency` (1);
  - `workflows.binding.on_busy` (`queue`, `skip`, `replace`).

## 13. Riscos

- **Trocar o núcleo mais testado:** a peça escrita à mão é o caminho que mais tem teste.
  - Mitigação: fazer só depois da Fase 11, com o caos verde.
  - Mitigação: a definição `play` 2.x tem de passar nos mesmos testes da máquina atual antes de virar padrão.
  - Mitigação: a máquina antiga fica por uma versão.
- **Expressividade demais:** se a linguagem de condição crescer até virar código, ela traz de volta o problema de rodar código de terceiros. Mitigação: a lista de operadores é fechada, e cada operador novo entra com teste, como as chaves de `rule`.
- **Gatilho externo como vetor de injeção de prompt:** mitigado pelo padrão fechado com aprovação (seção 9).
- **Gasto sem ninguém olhando:** mitigado pelo orçamento por vínculo e por período, pelo prazo e pela pausa automática (R13).

## 14. O que fica para o plano da fase

Todos foram decididos pelo dono em 2026-11-25, ao escrever o plano ([docs/26](26-PLANO-DA-FASE-11B.md)):

1. A v1 fica depois da 11c e antes da 10b (N310).
2. Da Fase 9b, só o laço de sondagem mínimo (N312).
3. Uma porta `IssueTracker` própria (N313).
4. SSHSIG, como no `install.sh`, com `workflows.packages.trusted_keys` por usuário (N314).
5. Eventos de plugin só de plugin ativo, declarados no manifesto e pedidos pelo vínculo (N315).
6. 17 passos em 5 ondas, o pacote `@otheater/workflows` e o aceite em três partes (N316 a N318).
