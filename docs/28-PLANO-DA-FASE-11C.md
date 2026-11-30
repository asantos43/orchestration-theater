# 28. Plano da Fase 11c

Versão 2, de 2026-11-28 (a versão 1 é o PR #447). Este documento divide em passos a Fase 11c da [arquitetura](framework-ideas/arquitetura.md) (§10, "Fase 11c — Bundles"). O desenho de partida é a N299, e a fase foi aberta pela N300. Os documentos vêm da N327, o spike do MCP da N336 e os papéis novos da N337. O formato segue o do [docs/26](26-PLANO-DA-FASE-11B.md).

A Fase 11b terminou: os passos P0 a P18 do docs/26 estão na main, e o fechamento é a N338 [V: `git log`, PRs #359 a #446]. Pela N319, os PRs desta fase mesclam com a CI verde e por squash, sem o ok do dono em cada PR. O PR deste plano também.

**Regra central da fase:** o que hoje só os módulos oficiais estendem passa a aceitar dados de um bundle (papéis, prompts, cenários, documentos, predefinições, plugins e workflows).
- O que vale para um papel ou um workflow oficial vale para o de um bundle: o teto de efeitos, a aprovação antes do que é público e os eventos.
- Nenhum código de terceiros roda no processo do daemon nem na interface. O código de um bundle vive só nos servidores MCP dos plugins, fora do processo (§5.14).
- Isso é conferido por teste, e não só pela leitura do código.

## Decisões do plano (2026-11-28)

Foram tomadas pelo dono por múltipla escolha, todas iguais à recomendação. Estão registradas no [docs/13](13-DECISOES-EM-ABERTO.md) e na §12 da arquitetura (item 39).

| D | N | Decisão |
|---|---|---|
| D1 | N339 | **O `bundle.yaml` substitui o `package.yaml` da 11b.** Um formato e um instalador só: o pacote de workflow vira um bundle que só tem a seção `workflows`. Não há versão lançada, então não há compatibilidade a manter (N310). O código da 11b (hash por arquivo, assinatura única, prévia, reaprovação, registro, origem git fixa) é reaproveitado. |
| D2 | N340 | **Os plugins do bundle vão embutidos ou citados.** Embutido é uma pasta do bundle. Citado é uma origem fixa: git com commit ou npm com versão exata. Tudo é instalado com uma aprovação só, e a prévia mostra o hash de cada um. |
| D3 | N341 | **Os papéis passam a ser um registro em tempo de execução, com `extends` opcional.** O `ROLE_IDS` deixa de ser a lista que valida, e os schemas validam pelo registro. Um papel com `extends` herda de um papel oficial. Sem `extends`, o efeito máximo padrão é `read`, e o resto é declarado. Os 7 papéis oficiais ficam protegidos: um bundle só os estende. |
| D4 | N342 | **A entrega por mudança aplicada é um modo oficial novo**, `applied_change`, em `DELIVERY_MODES`. A entrega chama uma ferramenta de plugin com efeito `external_write` e aprovação do Produtor. Ela grava um recibo (o que mudou e onde) e, se o plugin declarar, a ferramenta que desfaz a mudança. |
| D5 | N343 | **A edição de distribuição fica só em dados.** Um `edition.yaml` com nome, marca, bundles pré-instalados e padrões de configuração, lido pela CLI, pela TUI e pelo daemon. Os binários, as pastas e o instalador próprios da edição ficam para depois do R1. |
| D6 | N344 | **A assinatura reaproveita o SSHSIG da 11b** (N314), com o namespace `otheater-bundle`. As chaves `bundles.packages.*` (`signature`, `trusted_keys`, `unsigned`) substituem as `workflows.packages.*`. |
| D7 | N345 | **As ferramentas de rede seguem o modelo da Fase 9.** Os plugins rodam em processo próprio, com efeitos declarados, aprovação e o teto do papel (`max_effect`); a chave `roles.plugin_ceiling` diz de quais papéis (P17c, dono, 2026-11-29). A sandbox do sistema operacional fica **[proposta]** para a Fase 12. |
| D8 | N346 | **O aceite usa um bundle de exemplo que exercita tudo:** um bundle de documentação técnica, `tech-docs`. Ele traz um papel derivado, um papel novo sem `extends`, prompts, documentos, um modelo de cenário, uma predefinição, um workflow e um plugin MCP falso de publicação, com a entrega por mudança aplicada num servidor local. Roda com o `fake-agent`. |
| D9 | N347 | **O spike do MCP (N336) é o P1, e o resto depende dele.** Ele mede os três clientes pela sessão ACP numa rodada real barata. Se as skills passarem, os prompts de papel do bundle podem ir como skill (P13). Se não passarem, os prompts ficam como texto e vale `mcp.long_calls: block`. A fase não para por causa do resultado. |
| D10 | N348 | **Os documentos do bundle (N327) entram em Markdown e texto** (`.md` e `.txt`), com a busca `lexical` ou `off`, os limites como chaves e o texto marcado como vindo do bundle. PDF e imagem ficam **[proposta]** para depois. |
| D11 | N349 | **Os segredos de vários alvos ficam num alvo nomeado no cofre:** `plugin/<id>/<alvo>/<NOME>`. O manifesto declara os alvos, e o padrão é `default`. O cenário ou a tarefa escolhe o alvo. Reaproveita o cofre da Fase 9. |
| D12 | N350 | **A 11c é uma fase só, em ondas:** 18 passos (P0 a P17) em 4 ondas. O merge com a CI verde e sem pedir continua valendo (N319). |
| D13 | N351 | **Um workflow pronto cria bundles e plugins**, o `bundle-author` (sugestão do dono, 2026-11-28), num passo próprio (P15). Ele gera os dados do bundle e também o código do servidor MCP de um plugin, em TypeScript com o SDK. Entrega por `bundle_author.delivery` (`folder`, padrão; ou `pr`, com aprovação antes do push). Nunca instala sozinho e nunca assina. O bundle de exemplo do aceite é gerado por ele e conferido contra o escrito à mão. |

**Respostas do dono às escolhas do plano (2026-11-28, por múltipla escolha, iguais às recomendações; N350 do docs/13):**
- as ondas e a estimativa ficam como estão, com o P2 sozinho na suíte completa;
- papéis e prompts ("Todas acima"): `roles.bundle.on_collision: reject`, `roles.bundle.escalation: ask_producer`, `prompts.derived.mode: extend`, `prompts.on_missing: fallback_to_parent` e `prompts.layers: [builtin, bundle, user]`;
- entrega `applied_change` ("Todas acima"): `delivery.applied_change.approval: always`, `undo: offer` e `receipt_retention: 90d`;
- camadas e edição ("Todas acima"): `config.layers: [defaults, edition, bundle, user]`, `bundles.presets.apply: ask`, `edition.preinstalled.enable: ask` e `edition.file: auto`.

As outras marcas [proposta] (nomes de eventos, arquivos, formas de detalhe) seguem abertas e vão ao dono no PR de cada passo.

## Como usar

- Cada passo tem uma branch e um PR, com o título "Fase 11c: ...".
  - A branch parte da main, sem branch sobre branch. O passo que depende de outro só começa depois do merge dele.
  - O PR que conclui um passo muda o estado dele na tabela e preenche o "Como ficou".
- O merge é feito com squash, depois da CI verde. Vale a CI do próprio head ou a de uma rodada verde da mesma árvore. Nunca se usa `gh pr merge --auto`.
- **CI:** só um PR roda a CI completa por vez. Os agentes de código fazem push da branch sem PR e leem o `Agent CI` (só Linux, só os testes afetados), que não ocupa a vez.
- Todo passo exige, além do aceite próprio, `build`, `lint`, `format:check`, `test`, `verify` e `deps` verdes.
- O que está marcado **[proposta]** é detalhe deste plano, ainda sem decisão do dono. Todo padrão novo vira uma chave de configuração, com um padrão e os seus modos (seção "Chaves de configuração").
- Toda situação que só iria ao log (aviso, desvio, falha que degrada) também gera um evento no protocolo (seção "Eventos").
- Marcas de confiança:
  - **[V]** verificado nesta máquina, lendo o código ou rodando;
  - **[S]** fonte secundária (documentação, arquitetura), com a data;
  - **[N]** não confirmado; o passo que usa a informação tem de medir.
- Paralelismo:
  - no máximo cinco agentes de código ao mesmo tempo (com a CI leve). Eles rodam só `tsc` e eslint e prettier nos arquivos tocados; o vitest local fica com o orquestrador;
  - dois passos nunca mexem nos mesmos arquivos. As exceções são as das fases anteriores, e em cada uma o passo acrescenta só o seu bloco:
    - o `DaemonConfigSchema` (`daemon/src/config.ts`);
    - o catálogo de eventos;
    - o registro de ferramentas (`core/src/registries/tools.ts`);
    - o `compose.ts` e a composição do `daemon.ts`;
    - os tipos de passo (`workflows/src/step-types.ts`);
    - o registro de seções do bundle (P5);
    - a tabela de estado deste documento.
- **Nada real roda nos testes (N57).** Os clientes são o `fake-agent`. Os plugins são servidores MCP falsos, locais. Os bundles git são repositórios locais em pasta temporária, e as chaves SSH de teste são geradas no teste e não ficam no repositório. A única exceção é o P1, uma medição com rodadas reais baratas, autorizadas sem ok por rodada; ela não lê credenciais e não faz login pelo dono.
- **Nenhuma dependência nova sem decisão do dono.** O caminho recomendado não traz nenhuma (seção "Dependências novas").

## Ponto de partida

Conferido no código em 2026-11-28, no commit `d817121d` (a main depois do PR #446). Os pontos foram levantados por um subagente que leu o código; a parte do MCP foi conferida de novo pelo orquestrador **[V]**. Os caminhos são relativos a `packages/`, salvo indicação.

- **Papéis:**
  - a lista é fechada em `core/src/registries/roles.ts` (`ROLE_IDS`, 7 papéis; `EXECUTOR_ROLE_IDS` tira o Diretor; `OFFICIAL_ROLES` só tem id e resumo);
  - o registro (`core/src/registries/registries.ts`, `officialRegistryEntries`) já aceita papéis como dados, e o `RegistryHolder.contribute` (`daemon/src/registries.ts`) também aceitaria, mas hoje só os eventos de plugin usam esse ponto;
  - dependem do enum fechado:
    - os schemas zod da API: `protocol/src/api/executors.ts` e `protocol/src/api/setup.ts`;
    - a config `roles.<papel>`, um `strictObject` montado a partir de `ROLE_IDS` (`daemon/src/role-policy-config.ts`), e o `short_output_roles` (`daemon/src/config.ts`);
    - as tabelas `Record<RoleId, …>` dos presets e requisitos (`core/src/executor-roles/presets.ts`) e da resolução dos Executores (`executor-roles/resolve.ts`);
    - os laços sobre `ROLE_IDS` em `daemon/src/setup/plan.ts`, `executors/service.ts` e `orchestration/role-executors.ts`;
  - as permissões por papel saem de `defaultPolicySettings(role)` (`daemon/src/orchestration/role-policy.ts`), com os conjuntos fixos `WRITING_ROLES` e `SHELL_ROLES`;
  - no MCP, cada ferramenta tem `roles: string[]` (`core/src/registries/tools.ts`, com `COMMON = EXECUTOR_ROLE_IDS`), e o servidor filtra em `daemon/src/mcp/server.ts`;
  - o manifesto de plugin aceita só os papéis de Executor (`z.enum(EXECUTOR_ROLE_IDS)` em `core/src/plugins/manifest.ts`);
  - o passo `agent` declara `allowed: ROLE_IDS` (`workflows/src/step-types.ts`), e o validador usa `options.roles ?? ROLE_IDS` (`workflows/src/validate.ts`); o daemon não passa `roles` (`daemon/src/workflows/compose.ts`).
- **Prompts:**
  - a porta é `core/src/ports/prompt-source.ts` (`roles()` e `get(role)`, um texto por papel, sem template);
  - a única implementação real é `adapters/prompts-files/src/file-prompt-source.ts`, que lê `prompts/<papel>.md` do repositório ou dos assets do executável;
  - o override é um só, `prompts.directory` (`daemon/src/prompts.ts`), e troca a pasta inteira;
  - na partida, `assertValidPrompts` (`core/src/prompts/validate.ts`) falha se faltar o prompt de um papel registrado, se houver papel desconhecido ou se o prompt citar uma ferramenta que o papel não vê.
- **Cenários e entrega:**
  - os tipos são `project`, `task` e `chat` (`core/src/registries/scenario-types.ts`), com uma segunda lista fechada em `core/src/ports/scenarios.ts` (`SCENARIO_RECORD_KINDS`);
  - o perfil de projeto é texto livre no registro, mas só `software` existe, fixo em código (`daemon/src/project/template.ts`, `scenarios/service.ts`, `project/init.ts` e `EMPTY_INIT_MODES` em `config.ts`);
  - a entrega é o enum `DELIVERY_MODES = ['pr', 'direct_merge', 'ask']` (`core/src/registries/rule-keys.ts`), decidida pela função pura `resolveDeliveryMode` (`daemon/src/workspace/delivery-policy.ts`); o passo `deliver` aceita `mode`.
- **Plugins (Fase 9):**
  - o manifesto `plugin.yaml` (`core/src/plugins/manifest.ts`, `manifest_version: 1`) tem `server` (stdio ou http), `tools` (com `roles`, `effects` e `requires_producer_approval`), `secrets`, `events`, `triggers`, `panel` e `i18n`;
  - a instalação é um plugin por vez (`daemon/src/plugins/install.ts`; origens `path`, `npm:` e `git:url#ref`) e nunca liga o plugin; o `enable` é por projeto, mostra o texto de ativação e grava o hash aprovado em `<data>/plugins.json`;
  - a API não tem rota de instalação; os segredos ficam em `plugin/<id>/<NOME>` e `plugin/<id>/<projeto>/<NOME>` (`plugins/secrets.ts`).
- **Pacotes de workflow (11b), a base do bundle:**
  - `daemon/src/workflows/packages/`: o `package.yaml` (`{id, version, description, workflows: [{path, sha256}]}`) com a assinatura única `package.yaml.sshsig`, a leitura segura das origens (`source.ts`, sem symlink e com limites), a origem git com commit fixo (`git-source.ts`), o SSHSIG (`sshsig.ts`, namespace `otheater-workflow-package`), a prévia de permissões (`permissions.ts`), o instalador tudo-ou-nada (`install.ts`) e o registro `<data>/workflow-packages.json`;
  - as chaves `workflows.packages.sources`, `signature`, `trusted_keys`, `unsigned`, `activate` (`when_none`, `always`, `never`), `fetch_timeout`, `verify_timeout`, `max_workflows` e `ssh_keygen`;
  - os eventos `workflow.package.installed`, `workflow.package.removed` e `workflow.package.signature_failed`;
  - as rotas `POST /v1/workflow-packages/install`, `GET` e `DELETE /:packageId`, e a CLI `ot flow install` (em duas chamadas, com `--approve <hash>`) e `ot flow list packages`.
- **MCP:**
  - o servidor usa `@modelcontextprotocol/server` 2.4.0; nenhum `protocolVersion` é fixo no daemon, e o `stdio-shim` só repassa a versão que o `initialize` devolveu. O `2025-06-18` aparece só no cliente de teste de plugin do SDK (`sdk/src/plugin/stdio-client.ts`) e no `fake-agent` **[V, corrige a N336]**;
  - as ferramentas por papel são montadas a cada requisição (registro × `tool.roles` × ferramentas escondidas × concessões, mais as dos plugins ativos);
  - o servidor não tem estado, e o shim não faz requisição do servidor para o cliente: nada de skills, tasks, elicitation, prompts ou resources.
- **Configuração:** um só `config.yaml`, num `DaemonConfigSchema` estrito com padrões do zod, editado e recarregado a quente (`config-edit.ts`, `config-reload.ts`). Não há camada de padrões abaixo do `config.yaml`. Os presets estão em código (`limits`, `resume` e `roles.preset`). A política por papel tem camadas: o padrão do papel, `roles.<papel>.policy` e o `configOverride` do cenário.
- **Edição e marca:** tudo fixo: `app.name` e `app.title` nos `locales`, os binários `ot` e `otheater`, as pastas de dados (`daemon/src/paths.ts`) e o instalador (`installer/install.sh`, `installer/wix`).

## Dependências novas

**Nenhuma no caminho recomendado [proposta]:**
- o YAML, o zod, o SSHSIG (pelo `ssh-keygen` do sistema) e a origem git já existem na 11b;
- a origem npm dos plugins citados reaproveita a instalação da Fase 9;
- a busca `lexical` dos documentos é escrita no código, sem biblioteca de índice;
- os documentos são só `.md` e `.txt` (D10), sem leitor de PDF;
- o código de plugin que o `bundle-author` gera usa o `@otheater/sdk` e o SDK MCP que já são dependência do monorepo, e ele mesmo não traz dependência nova ao OTheater.

## Passos

| Passo | Título | Depende de | Pode correr junto com | Estado |
|---|---|---|---|---|
| P0 | Plano e decisões (este documento) | nada | todos os que dependem só dele | feito (este PR) |
| P1 | Spike do MCP (N336, D9): skills, tasks e elicitation nos três clientes pela sessão ACP, e o `settingSources: []` | P0 | P2, P5, P9 | feito (#449) |
| P2 | Registro de papéis em tempo de execução (D3): o contrato do papel, a origem, os 7 protegidos e o `RoleId` validado pelo registro nos schemas da API, da config, do manifesto de plugin e do passo `agent` | P0 | P1, P5, P9 | feito (#452) |
| P3 | O comportamento dos papéis novos: presets e Executores herdados, a política por `max_effect`, as ferramentas por papel, os papéis do usuário na config e a origem na TUI | P2 | P4, P6, P8, P11 | feito (#458) |
| P4 | `PromptSource` em camadas (oficial, bundle, usuário), o prompt do papel derivado (`extend` ou `replace`) e a validação dos prompts com o registro dinâmico | P2 | P3, P6, P8, P11 | feito (#454) |
| P5 | `bundle.yaml` e o instalador (D1, D6): as seções, a migração do `package.yaml`, as chaves `bundles.packages.*`, a API `/v1/bundles` e a CLI `ot bundle` | P0 | P1, P2, P9 | feito (#451) |
| P6 | Plugins no bundle (D2): embutidos ou citados, uma aprovação só, a ativação por projeto e por cenário e os papéis de bundle no `plugin.yaml` | P2, P5 | P3, P4, P8, P11 | feito (#455) |
| P7 | Segredos de vários alvos (D11): `targets` no manifesto, `plugin/<id>/<alvo>/<NOME>` e o alvo escolhido pelo cenário ou pela tarefa | P6 | P10, P12, P13, P14 | feito (#464) |
| P8 | Cenários e perfis de projeto em registro: modelos de cenário como dados sobre os tipos oficiais, o perfil com template em dados e a seção `scenarios` | P2, P5 | P3, P4, P6, P11 | feito (#456) |
| P9 | Entrega `applied_change` (D4): o modo oficial, a ferramenta de aplicar e a de desfazer, a aprovação, o recibo e os eventos | P0 | P1, P2, P5 | feito (#450) |
| P10 | Documentos do bundle (N327, D10): a seção `docs`, as ferramentas oficiais de listar, ler e buscar, os limites, a marcação e a permissão por papel e por cenário | P4, P5 | P7, P12, P13, P14 | feito (#460) |
| P11 | Camada de padrões e predefinições: os padrões do bundle e da edição entre os do zod e o `config.yaml`, a seção `presets` e a origem de cada valor no `ot config` | P5 | P3, P4, P6, P8 | feito (#457) |
| P12 | Edição em dados (D5): o `edition.yaml`, o nome e a marca na CLI e na TUI e os bundles pré-instalados | P11 | P7, P10, P13, P14 | feito (#463) |
| P13 | O MCP conforme o P1: os prompts de papel como skills e as tasks do `ask_director` e do `call_tool`, se o P1 mostrar suporte; senão, só a chave `mcp.long_calls: block` registrada | P1, P4 | P7, P10, P12, P14 | feito (#461) |
| P14 | TUI dos bundles: a lista, instalar com a prévia, ligar e desligar, atualizar e remover, e a origem dos papéis na tela de Executores | P3, P5, P6 | P7, P10, P12, P13 | feito (#462) |
| P15 | Workflow `bundle-author` (D13, N351): `ot bundle new` e `ot bundle validate`, o tipo de passo `validate_bundle` e o workflow pronto que gera bundle e plugin | P5, P6, P10 | P12, P13, P14 | feito (#466) |
| P16 | Bundle de exemplo `tech-docs` (D8), escrito à mão e gerado pelo `bundle-author` com o `fake-agent` | P3 a P15 | nada | feito (#467) |
| P16b | A entrega `applied_change` a partir do workflow (critério 4a): o passo `deliver` com `mode: applied_change` e o bundle `tech-docs` sobre `project` | P9, P16 | P16c, P17a | feito (#471) |
| P16c | O hash do manifesto de cada plugin na prévia (critério 1b; decisão do dono, 2026-11-29) | P6, P14 | nada | feito (#468) |
| P16d | A chave `ui.bundle_plugin_hash`: quanto do hash do plugin a prévia mostra (decisão do dono, 2026-11-29, N352) | P16c | nada | feito (#470) |
| P17a | Testes que faltam ao aceite (levantamento do dono, 2026-11-29): a instalação completa do `tech-docs`, os papéis do bundle num passo `agent`, a remoção, a edição, a origem na tela de Executores e os documentos | P16 | P16b, P16c | feito (#469) |
| P17b | Testes que faltam ao aceite, segunda leva (levantamento de 2026-11-29): a prévia do `tech-docs` com os cenários e os papéis, a negação acima do teto com um papel do `tech-docs` e o resultado do `bundle-author` sem assinatura | P16 | P17c | feito (#472) |
| P17c | O teto dos papéis (decisão do dono, 2026-11-29): o teto e o `extends` em cada item de papel da prévia, e o teto do papel nas ferramentas de plugin (D7), com a chave `roles.plugin_ceiling` | P3, P6 | P17b | feito (#473) |
| P17 | Aceite da fase | P1 a P17c | nada | feito (#474) |
| P18 | Os dois testes instáveis, depois do fechamento (N353, item 2): `tui/src/setup/setup-screen.test.tsx` e `daemon/src/compose-clients.test.ts` no Windows | P17 | nada | feito (este PR) |

Ondas (aceitas pelo dono em 2026-11-28, N350):

- onda 1, logo depois do merge deste plano: **P1, P2, P5 e P9**, em paralelo. O P1 é uma medição e não escreve código do produto: o código dele vai em `spikes/`;
- onda 2: **P3, P4, P6, P8 e P11**, cinco agentes, depois do merge do P2 e do P5;
- onda 3: **P7, P10, P12, P13 e P14**, assim que as dependências de cada um mesclarem, e depois o **P15**;
- onda 4: **P16** e por fim o **P17**.

O P2 é o passo de maior risco, porque o `RoleId` aparece em todo o daemon. Ele corre na suíte completa sozinho: enquanto ele roda, os outros agentes da onda 1 só leem o `Agent CI` dos próprios testes afetados.

## Critério de aceite

Tudo com o `fake-agent`, servidores MCP falsos e repositórios git locais, na CI em Linux **[proposta, partes decididas na D8]**.

1. **Bundle e instalação:**
   - o bundle `tech-docs`, assinado e num repositório git local com commit fixo, é instalado com uma aprovação só pela API, pela CLI e pela TUI, sem reiniciar o daemon;
   - a prévia mostra os papéis novos e os tetos deles, os plugins (embutidos e citados) com os efeitos e os hashes, os documentos, os cenários, as predefinições e os workflows;
   - um bundle com assinatura inválida é recusado; um sem assinatura segue `bundles.packages.unsigned`;
   - uma atualização que pede mais permissão pede a aprovação de novo; a remoção tira tudo o que o bundle trouxe;
   - um pacote só com workflows, no formato novo, instala como antes (os testes da 11b passam sobre o `bundle.yaml`).
2. **Papéis e prompts:**
   - o papel derivado `tech-docs/writer` (`extends: actor`) e o papel novo `tech-docs/diagrammer` (sem `extends`, teto `read`) rodam num passo `agent`;
   - uma ferramenta acima do teto do papel é negada e gera o evento;
   - um bundle que tenta redefinir um dos 7 papéis oficiais, ou repetir um nome, é recusado;
   - o prompt do bundle vale acima do oficial, e o do usuário vale acima do bundle;
   - a tela de Executores mostra a origem de cada papel.
3. **Documentos:** os documentos do bundle são listados, lidos e buscados só pelos papéis e cenários que podem; o texto chega marcado como vindo do bundle; os limites geram `bundle.docs.limit_reached`.
4. **Cenários, plugins e entrega:**
   - o modelo de cenário do bundle cria uma tarefa que termina por `applied_change` no servidor falso: a aprovação vem antes, o recibo é gravado e o desfazer funciona;
   - dois alvos do mesmo plugin, com segredos diferentes, chegam a dois servidores falsos diferentes.
5. **Edição:** um `edition.yaml` de teste troca o nome na CLI e na TUI, aplica os padrões dele e deixa o bundle pré-instalado desligado até a aprovação.
6. **Autoria:** o `bundle-author`, rodando com o `fake-agent`, gera o `tech-docs` (dados e o servidor MCP falso em TypeScript); o resultado passa no `ot bundle validate` e bate com o escrito à mão nas partes conferidas pelo teste; o resultado não é instalado nem assinado sozinho.
7. **Spike:** o relatório do P1 diz, para cada cliente, o que foi medido **[V]** e o que não foi **[N]**, e o P13 diz o que entrou por causa dele.

**Estimativa** (aceita pelo dono em 2026-11-28, N350): 4 a 5 semanas sem agentes; 2 a 3 com.

## Chaves de configuração

Todas **[proposta]**, salvo as que as decisões já fixaram. O padrão vem primeiro. As chaves entram no `DaemonConfigSchema`, cada passo com o seu bloco.

| Chave | Modos ou valores (padrão primeiro) | Passo | Origem |
|---|---|---|---|
| `bundles.packages.sources` | `[file, git]`, `file`, `git` | P5 | D1 (substitui `workflows.packages.sources`) |
| `bundles.packages.signature` | `verify_if_present`, `require`, `off` | P5 | D6 |
| `bundles.packages.trusted_keys` | lista vazia (chaves públicas SSH) | P5 | D6 |
| `bundles.packages.unsigned` | `confirm`, `reject` | P5 | D6 |
| `bundles.packages.activate` | `when_none`, `always`, `never` | P5 | 11b (substitui `workflows.packages.activate`) |
| `bundles.packages.fetch_timeout` | `2m` | P5 | 11b |
| `bundles.packages.verify_timeout` | `15s` | P5 | 11b |
| `bundles.packages.max_files` | `500` | P5 | [proposta] (substitui `max_workflows`, que vira limite da seção) |
| `bundles.packages.max_bytes` | `50MB` | P5 | [proposta] |
| `bundles.packages.ssh_keygen` | `auto` ou o caminho | P5 | 11b |
| `bundles.plugins.references` | `pinned`, `off` (só embutidos) | P6 | D2 |
| `bundles.plugins.enable` | `ask`, `on_install` | P6 | [proposta] |
| `roles.bundle.default_max_effect` | `read`, `local_write` | P3 | D3 |
| `roles.bundle.on_collision` | `reject`, `prefix` | P2 | N337, dono, 2026-11-28 |
| `roles.bundle.escalation` | `ask_producer`, `deny` | P3 | N299, dono, 2026-11-28 |
| `roles.unknown_in_config` | `warn`, `reject` (um `roles.<papel>` de papel que saiu) | P3 | [proposta] |
| `roles.custom` | mapa vazio (papéis do usuário, na mesma forma do bundle) | P3 | N337 ([proposta]) |
| `prompts.layers` | `[builtin, bundle, user]` | P4 | dono, 2026-11-28 |
| `prompts.derived.mode` | `extend`, `replace` | P4 | dono, 2026-11-28 |
| `prompts.on_missing` | `fallback_to_parent`, `fail` | P4 | dono, 2026-11-28 |
| `delivery.mode` | acrescenta `applied_change` | P9 | D4 |
| `delivery.applied_change.approval` | `always`, `first_per_target` | P9 | D4, dono, 2026-11-28 |
| `delivery.applied_change.undo` | `offer`, `off` | P9 | D4 |
| `delivery.applied_change.receipt_retention` | `90d` | P9 | dono, 2026-11-28 |
| `bundles.docs.access` | `declared_roles`, `all_roles`, `off` | P10 | N327 |
| `bundles.docs.search` | `lexical`, `off` | P10 | N327, D10 |
| `bundles.docs.max_read_chars` | `20000` | P10 | N327 |
| `bundles.docs.max_results` | `10` | P10 | N327 |
| `bundles.docs.max_file_bytes` | `1MB` | P10 | N327 |
| `bundles.docs.untrusted_text` | `mark`, `mark_and_truncate` | P10 | N327 |
| `plugins.targets.default` | `default` | P7 | D11 |
| `plugins.targets.on_missing` | `fail`, `ask` | P7 | D11 ([proposta] os modos) |
| `config.layers` | `[defaults, edition, bundle, user]` | P11 | dono, 2026-11-28 |
| `bundles.presets.apply` | `ask`, `on_enable`, `off` | P11 | dono, 2026-11-28 |
| `bundles.presets.approved` | lista vazia de `<bundle>/<predefinição>@<versão>` | P11 | [proposta] |
| `bundles.presets.deny` | `security`, `sandbox`, `shell`, `api`, `vault`, `plugins`, `mcp`, `adapters`, `store`, `service`, `updates`, `telemetry`, `backup`, `faults` | P11 | [proposta] |
| `bundles.sections.presets.max_presets` | `20` | P11 | [proposta] |
| `edition.file` | `auto` (a variável `OT_EDITION_FILE`, a pasta de dados e ao lado do executável, nessa ordem), `off` ou o caminho | P12 | D5; a ordem e o `off` são [proposta] |
| `edition.preinstalled.enable` | `ask`, `off` | P12 | D5, dono, 2026-11-28 |
| `mcp.long_calls` | `block`, `task`, `auto` | P13 | N336 (padrão depois do P1) |
| `mcp.skills` | `off`, `role_prompts` | P13 | N336 (padrão depois do P1) |
| `bundle_author.delivery` | `folder`, `pr` | P15 | D13 |
| `bundle_author.generate_plugin_code` | `on`, `off` | P15 | D13 ([proposta] a chave) |
| `bundle_author.output_dir` | `<data>/bundle-drafts` | P15 | [proposta] |

As chaves `workflows.packages.*` saem no P5, e o `ot config` aponta a chave nova quando acha a antiga **[proposta]**. Como nunca houve release, não há migração automática do arquivo (N310).

## Eventos

Todos **[proposta]** quanto ao nome. Cada um entra no catálogo do protocolo e no do daemon, no passo que o emite.

- P1: nenhum no produto; o relatório vai ao `spikes/` e ao docs/13.
- P2 e P3: `role.registered` (id, origem, `extends`), `role.rejected` (motivo: `protected`, `collision`, `unknown_extends`, `invalid`), `role.effect_denied` (papel, ferramenta, efeito, teto) e `role.escalation_requested`.
- P4: `prompt.layer_applied` (papel e camada que valeu) e `prompt.fallback` (faltou o prompt e valeu o do pai).
- P5: `bundle.installed`, `bundle.updated`, `bundle.removed`, `bundle.rejected` (motivo e caminho) e `bundle.signature_failed`. Eles substituem os `workflow.package.*` da 11b (D1).
- P6: `bundle.plugin.installed` e `bundle.plugin.hash_changed` (o plugin desliga, como na Fase 9).
- P7: `plugin.target_missing` (plugin, alvo, projeto, motivo e desfecho; o `plugin.target.missing` do rascunho não é um nome válido do registro).
- P8: `scenario.template.applied` (modelo, bundle e cenário criado).
- P9: `delivery.applied` (alvo, ferramenta, recibo), `delivery.apply_failed`, `delivery.undone` e `delivery.undo_failed`.
- P10: `bundle.docs.read`, `bundle.docs.denied` (papel ou cenário sem acesso) e `bundle.docs.limit_reached`.
- P11: `config.preset.applied` (a predefinição entrou na camada `bundle`), `config.layer.shadowed` (um valor do usuário encobre o do bundle ou da edição), `config.layer.rejected` ([proposta]: a predefinição não entrou; motivo `denied_key`, `invalid` ou `not_approved`) e `config.layer.remount_failed` ([proposta]: as predefinições de um bundle mudaram, mas o daemon não conseguiu montar as camadas de novo).
- P12: `edition.loaded` e `edition.invalid` (a edição é ignorada e vale a padrão) e, [proposta], `edition.preinstalled` (o bundle entrou, desligado) e `edition.preinstall_failed` (hash diferente do fixado, instalador recusou ou sem instalador).
- P13: `mcp.task.started`, `mcp.task.finished` e `mcp.task.input_required`, se entrarem; senão, nenhum.
- P15: `bundle.draft.created` (pasta ou PR) e `bundle.draft.invalid` (o que o `validate_bundle` recusou).

## Detalhe dos passos

### P1. Spike do MCP (N336, D9)

**Arquivos:** `spikes/mcp-skills-tasks/` (novo), o relatório no próprio spike e o resumo na N336 do docs/13.

**O que mede [N, nada medido ainda]:**
- se o Claude Code, o Codex e o OpenCode, como clientes ACP, carregam skills (`io.modelcontextprotocol/skills`) de um servidor MCP passado pela sessão (`mcpServers`);
- se aceitam tasks (`io.modelcontextprotocol/tasks`) e elicitation desse servidor;
- se o `settingSources: []` (§5.2) corta as skills vindas do MCP;
- qual `protocolVersion` cada cliente pede no `initialize`.

**Como:** um servidor MCP mínimo do spike, com uma skill, uma ferramenta longa por task e uma elicitation. Rodadas reais baratas, com `timeout`, depois de conferir memória e disco. O spike não lê credenciais e não faz login pelo dono; o cliente sem login pronto fica [N] no relatório.

**Aceite:** a tabela cliente × recurso, cada célula com [V] ou [N], e a proposta do que entra no P13.

**Como ficou (P1):** feito em 2026-11-28, em `spikes/mcp-skills-tasks/` (servidor MCP mínimo escrito à mão, sem dependências, e o script das rodadas). O relatório, com a tabela cliente × recurso e os trechos dos logs, está em [spikes/mcp-skills-tasks/README.md](../spikes/mcp-skills-tasks/README.md). Resumo [V, rodadas reais baratas, com as ferramentas de arquivo e shell travadas]: o Claude Code 2.1.323 fala `2026-07-28` sem estado (`server/discover`), o Codex 0.172.0 manda `initialize` com `2025-06-18` e o OpenCode 1.19.6 com `2025-11-25`; nenhum chama `skills/list` ou `skills/get`, nem usa a skill sozinho; com a URI no prompt, o Claude e o Codex leem a skill por `resources/read`; nenhum aceita a chamada longa como task (o Claude só declara a extensão no `discover`); o Claude não responde à elicitation em 20 s e o Codex cancela na hora; o `settingSources: []` não corta as skills do MCP. O OpenCode ficou [N] nas rodadas com modelo, porque a chave do provedor `opencode/` expirou; só o handshake foi medido. O que o P13 herda [proposta]: `mcp.skills: off | role_prompts` com o texto da skill posto pelo OTheater no prompt do papel (o cliente não carrega sozinho), `mcp.long_calls` com padrão `block`, e a elicitation dos plugins pela fila do Produtor, não pelo cliente. A repetição das rodadas do OpenCode fica para quando houver chave válida.

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas as três propostas para o P13: `mcp.skills: off | role_prompts` (padrão `off` até o P4), `mcp.long_calls: block | task | auto` (padrão `block`; `auto` só vira task quando o cliente declarar a extensão no `_meta` da chamada) e a elicitation dos plugins pela fila de aprovação do Produtor. Registro na N336.

### P2. Registro de papéis em tempo de execução (D3)

**Arquivos:** `core/src/registries/roles.ts`, `core/src/registries/registries.ts`, `core/src/roles/` (novo: o schema do papel), `protocol/src/api/executors.ts`, `protocol/src/api/setup.ts`, `core/src/plugins/manifest.ts` (só o campo `roles`), `workflows/src/step-types.ts` e `workflows/src/validate.ts` (só o `allowed` do `agent`), e os tipos nos consumidores do daemon.

**Forma [proposta]:**
- o contrato do papel, como dados: `id`, `name`, `summary`, `extends` (opcional, um dos 7), `prompt` (caminho), `tools` e `plugins` declarados, `output_schema` (opcional), `executors` preferidos, `max_effect` (`read`, `local_write`, `network`, `external_write`), `escalates_to` (opcional) e `specialties`;
- a origem de cada papel: `builtin`, `bundle`, `user` ou `workflow_package`;
- os nomes: os 7 oficiais ficam como estão; os de bundle são `<bundle>/<papel>`; os do usuário são `user/<papel>`;
- o `OfficialRoleId` continua literal para os 7, e o `RoleId` passa a ser texto validado pelo registro;
- os schemas da API e da config validam com o registro carregado, e não com `z.enum`;
- este passo só troca o contrato e os tipos. O comportamento novo (herança, política, ferramentas) é do P3.

**Aceite:** a suíte inteira passa sem mudança de comportamento com só os 7 papéis; um papel registrado em teste aparece na API, na config e no `allowed` do passo `agent`; um nome repetido ou protegido é recusado.

**Como ficou (P2)** (2026-11-28):
- **Verificado localmente [V]:** `tsc -b` do repositório inteiro, eslint e prettier nos arquivos tocados e os quatro arquivos de `docs/reference` regenerados passam. **Não verificado localmente [N]:** os testes novos (`core/src/roles/registry.test.ts`, `daemon/src/role-registry.test.ts`) e a suíte inteira; o agente não roda vitest (ordem do dono). O critério de merge, a suíte inteira verde sem mudança de comportamento, fica para a CI completa do PR [N].
- **O contrato e o registro** estão em `core/src/roles/`: `contract.ts` (o schema zod do papel, a origem, o `max_effect`, os motivos de recusa e os modos de colisão), `builtin.ts` (os 7 oficiais como entradas `builtin` protegidas), `registry.ts` (a classe `RoleRegistry`) e `active.ts` (o registro ativo do processo). O `OfficialRoleId` continua literal; `RoleId` virou texto, e `ROLE_IDS` ficou como apelido dos 7 oficiais.
- **A validação pelo registro:** os schemas são montados na carga do módulo, então eles consultam o registro ativo a cada `parse` (`roleIdSchema()` e `executorRoleIdSchema()`, que exclui o `director`). Assim passaram a validar pelo registro: os schemas da API (`api/executors.ts`, `api/setup.ts`), a config (`roles.<papel>` e `short_output_roles`), o `roles` das ferramentas do manifesto de plugin e o `allowed` do passo `agent` (o `validate.ts` e o `compose.ts` passam os papéis do registro). Sem registro ativo (cliente, TUI), vale o que for bem formado: os 7 ids ou `<dono>/<papel>`.
- **A chave `roles.bundle.on_collision`** (`reject`, padrão, ou `prefix`) está em `daemon/src/role-policy-config.ts`. No modo `prefix`, o nome repetido ganha `_2` a `_99`.
- **Os eventos** `role.registered` (id, nome pedido, origem, `extends`) e `role.rejected` (id, origem, motivo, mensagem) estão em `protocol/src/role-events.ts` e no catálogo (190 para 192 tipos). O `registerRole` do daemon (`daemon/src/role-registry.ts`) registra o papel, escreve o log e grava o evento pelo `SituationSink`.
- **A ordem das checagens** do registro: `invalid`, dono, `protected`, prefixo, `unknown_extends`, `collision`.
- **Sem mudança de comportamento:** a herança, a política por `max_effect` e as ferramentas por papel não foram feitas (P3). As tabelas de presets e de Executores continuam indexadas pelos 7 oficiais.

**Escolhas que não estavam no plano, todas [proposta]:**
- **Registro ativo por processo** (`setActiveRoleRegistry`), porque os schemas zod nascem na carga do módulo. `clearActiveRoleRegistry(registro)` só limpa se o registro dado ainda for o ativo, então um segundo daemon no mesmo processo (testes) o substitui sem que o `stop` do primeiro o desfaça.
- **O dono do papel** (`owner`): `acme` para o bundle `acme`, `user` para os papéis do usuário. O papel nomeado sem barra ganha o prefixo do dono; o nome com barra precisa trazer o prefixo do próprio dono, e `user` não vale para bundle.
- **`max_effect` sem declaração:** o do contrato, senão o do pai (`extends`), senão `read`.
- **O `extends` só aceita um dos 7 oficiais** (um papel não estende outro papel de bundle), e o nome do papel segue `^(?:[a-z0-9][a-z0-9_-]*/)?[a-z][a-z0-9_]*$`.
- **O contrato é `strictObject`:** um campo desconhecido é `invalid`.
- **O registro é instalado antes do `loadConfig`**, para o `roles.<papel>` de papel não registrado ser recusado como erro de digitação. Efeito: um `roles.<papel de bundle>` no YAML só vale quando o bundle se registra antes da config; essa ordem é do P5.
- **O modo de colisão vale só na partida**, sem recarga a quente.
- **`SetupRolePlacementSchema`:** o limite de papéis por posicionamento passou de 7 fixo para o número de papéis do registro; e `SETUP_OFFICIAL_ROLE_IDS` (protocolo) dá à TUI a lista dos 7 sem importar o core.
- **Até o P3:** os papéis não oficiais em posicionamentos de `setup/plan.ts` são ignorados pelos filtros dos 7; o `handoff` devolve `no_role` para um papel não oficial; e a escolha de papéis da TUI lista só os 7.

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P2: o registro ativo por processo e o prefixo do dono; o `extends` só dos 7 e o `max_effect` herdado (senão `read`); a colisão no modo `prefix` com sufixo `_2` a `_99`, só na partida. Registro na N341.

### P3. O comportamento dos papéis novos

**Arquivos:** `core/src/executor-roles/presets.ts`, `executor-roles/resolve.ts`, `daemon/src/orchestration/role-policy.ts`, `daemon/src/role-policy-config.ts`, `daemon/src/setup/plan.ts`, `daemon/src/executors/service.ts`, `daemon/src/orchestration/role-executors.ts`, `daemon/src/mcp/server.ts` (o filtro por papel) e `tui/src/setup/role-pick.ts`.

**Forma [proposta]:**
- o papel com `extends` herda do pai o preset de Executor, os requisitos, a política e as ferramentas, e só pode restringir; o teto dele é o menor entre o do pai e o declarado;
- o papel sem `extends` recebe as ferramentas comuns de leitura, mais as declaradas que caibam no teto (`roles.bundle.default_max_effect`);
- os conjuntos fixos `WRITING_ROLES` e `SHELL_ROLES` passam a sair do `max_effect`;
- uma ferramenta acima do teto é negada com `role.effect_denied`; o `escalates_to` leva o pedido ao Produtor (`roles.bundle.escalation`);
- os papéis do usuário vêm de `roles.custom`, com a mesma forma do bundle;
- a TUI mostra a origem de cada papel e permite escolher o Executor de um papel novo.

**Aceite:** um papel derivado e um novo rodam num passo `agent` com o `fake-agent`; a negação acima do teto e a escalada são testadas; a tela de Executores lista os dois com a origem.

**Como ficou (P3)** (2026-11-29, horário de São Paulo; o que o plano não fixa é [proposta]):
- **Verificado localmente [V]:** `tsc -b` do repositório inteiro, eslint e prettier nos arquivos tocados, e o catálogo da API (`docs/reference/api-routes.json`) regenerado. **Não verificado localmente [N]:** os testes novos e a suíte inteira, porque o agente de código não roda vitest (ordem do dono); o critério de merge é a CI.
- **A herança** está em `core/src/roles/behavior.ts` (`roleBehaviorOf`, `baseRoleOf`, `toolVisibleToRole`, `effectFits`, `lowerEffect`, `extraRolesOf`). O papel com `extends` usa a linha do preset, os requisitos, a política e as ferramentas do pai (`executor-roles/presets.ts`, `resolve.ts`, `selection.ts`); o teto é o menor entre o do pai e o declarado. Sem `extends`, o papel usa as ferramentas comuns (inclusive `submit`) e as declaradas em `tools`.
- **A política** (`orchestration/role-policy.ts`): `WRITING_ROLES` e `SHELL_ROLES` continuam valendo para os 7 oficiais; para os outros, a escrita no worktree e os shells saem do teto (`local_write` ou mais). O papel derivado lê primeiro as chaves `roles.<pai>.policy` e depois as suas.
- **O teto no portão do MCP** (`mcp/server.ts`): a ferramenta acima do teto é negada na chamada, com `{error: 'effect_denied'}` e o evento `role.effect_denied` (papel, ferramenta, efeito, teto, motivo). Com `roles.bundle.escalation: ask_producer` (padrão), o servidor antes pede ao Produtor (cartão de aprovação) e grava `role.escalation_requested` e `role.escalation_answered`; o `escalates_to` do contrato vai no pedido. Sem cartão ou sem resposta, a chamada é negada (`escalation_unavailable`); com `deny`, é negada na hora.
- **Os papéis do usuário** vêm de `roles.custom` (nome curto em snake case, contrato sem `id`) e entram como `user/<nome>`. `roles.unknown_in_config` (`warn` ou `reject`) trata o `roles.<dono>/<papel>` de um papel que não existe (`role.config_unknown`). Os dois valem só na partida.
- **A seção `roles` do bundle** (`daemon/src/bundles/sections/roles.ts`, registrada em `workflows/compose.ts` logo depois da `workflows`, antes das seções que validam um papel pelo registro): `roles/*.yaml`, nome `<bundle>/<papel>`, origem `bundle`, limite `bundles.sections.roles.max_roles`. Os contratos ficam em `<dados>/bundles/roles.json` e voltam ao registro na partida (`restoreBundleRoles`), só dos bundles ligados.
- **As limitações do P2 saíram:** o `setup/plan.ts`, o `handoff`, as tabelas de Executores (`GET /v1/executors` e `GET /v1/roles` listam os papéis novos, com `origin` e `extends`) e a escolha de papéis da TUI (a origem aparece, e o Executor de um papel novo se escolhe) deixaram de ficar nos 7 oficiais.
- **Os eventos novos** são `role.effect_denied`, `role.escalation_requested`, `role.escalation_answered` e `role.config_unknown` (207 para 211 tipos no protocolo e 209 para 213 no registro do daemon, depois do P8 e do P11).
- **O aceite:** `execution/role-behavior-e2e.test.ts` roda um papel derivado e um novo numa tentativa do passo `agent` com o `fake-agent` real (a entrega, as ferramentas listadas e a negação acima do teto); `mcp/role-ceiling-server.test.ts` cobre a negação e a escalada (sim, não e sem cartão); a tela de Executores (a seção de papéis da Configuração e a escolha de papéis do assistente) lista os dois com a origem.

**Escolhas que não estavam no plano, todas [proposta]:**
- **O teto vale na chamada, não na lista:** a ferramenta acima do teto aparece na lista do papel e é negada ou escalada ao ser chamada, porque o Produtor pode liberá-la.
- **O papel novo usa a linha do preset do Autor** e o mínimo de contexto de 64k (`NEW_ROLE_REQUIRES`); os `executors` do contrato ficam abaixo das camadas da config.
- **O prompt do papel é gerado do contrato** quando a fonte não tem camadas (`registryRolePromptOf`). Depois do P4, o `rolePromptOf` de `core/src/prompts/layered.ts` usa as camadas e só cai no texto gerado para um papel novo (sem `extends`) que nenhuma camada tem, para a sessão ter sempre a seção do papel. O texto gerado: o derivado leva o do pai mais uma linha com o nome e o resumo; o novo leva só essa linha (`core/src/prompts/role-prompt.ts`).
- **O papel derivado usa a lista de ferramentas de plugin do pai.**
- **`roles.unknown_in_config`** (`warn`, `reject`) e **`bundles.sections.roles.max_roles`** (20) são chaves novas, e os eventos `role.escalation_answered` e `role.config_unknown` não estavam na lista do plano.
- **Os contratos ficam em `bundles/roles.json`**, fora do `registry.json` dos bundles, e a prévia das permissões mostra `role_<efeito>` (por exemplo `role_local_write`).
- **`ApiRole`** ganhou `origin` e `extends`; a TUI mostra `[origem]` só nos papéis que não são oficiais e monta as opções do assistente a partir de `GET /v1/roles`.

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P3: o teto na chamada e a escalação ao Produtor; o papel novo com o preset do Autor, o prompt gerado do contrato e as ferramentas do pai no derivado; as chaves `roles.unknown_in_config` e `max_roles`, os contratos em `bundles/roles.json` e a ordem das seções. Registro na N341.

### P4. `PromptSource` em camadas

**Arquivos:** `core/src/ports/prompt-source.ts`, `core/src/prompts/validate.ts`, `core/src/prompts/prefix.ts`, `adapters/prompts-files/src/`, `daemon/src/prompts.ts` e `core/src/testing/in-memory-prompt-source.ts`.

**Forma [proposta]:**
- uma fonte composta, na ordem de `prompts.layers`: a oficial, a de cada bundle ativo e a do usuário (o `prompts.directory` de hoje vira a camada do usuário, por papel e não mais a pasta inteira);
- o prompt do papel derivado segue `prompts.derived.mode`: `extend` acrescenta ao do pai, `replace` troca;
- a validação de partida usa o registro dinâmico: falta de prompt num papel novo segue `prompts.on_missing`; a citação de ferramenta fora do papel continua sendo erro;
- o texto que vem de um bundle é marcado no prefixo, para o Executor saber a origem.

**Aceite:** a ordem das camadas é testada nos três sentidos; o `extend` e o `replace`; um papel novo sem prompt cai no do pai ou falha, conforme a chave.

**Como ficou (P4)** (2026-11-29, horário de São Paulo; branch `fase11c/p4-prompts-camadas`; tudo o que o plano não fixa é [proposta]). **[V]** é conferido aqui: `tsc -b` do repositório inteiro, eslint e prettier nos arquivos tocados. **[N]** não foi confirmado: nenhum teste rodou localmente (ordem do dono: o agente de código não roda vitest), então os testes novos e os antigos dependem da CI leve.
- **Fonte composta.** `core/src/prompts/layered.ts` traz a `LayeredPromptSource`, que implementa a nova `ResolvingPromptSource` (porta `PromptSource` 0.2.0, compatível: `get` e `roles` continuam). `prompts.layers` vai da menor para a maior precedência e a última camada que tem o papel vale, papel por papel; camada fora da lista não é lida. Entre bundles vale o instalado por último (a ordem de instalação é mantida na atualização). A camada oficial é o adaptador `prompts-files`; a do usuário é o `prompts.directory` de hoje (só existe se a chave estiver posta; relativo, vale contra o diretório de dados); a de bundle é uma fonte por bundle ativo.
- **Papel derivado.** `prompts.derived.mode`: `extend` junta o prompt do pai ao do papel (o do pai primeiro), `replace` fica só com o do próprio papel. A cadeia `extends` é seguida até a raiz (o `RoleDefinition` ganhou `extends` e `tools`).
- **Papel novo sem prompt.** `prompts.on_missing`: `fallback_to_parent` usa o prompt do pai (evento `prompt.fallback`), `fail` dá `NOT_FOUND`. A validação de partida (`validate.ts`) usa o registro dinâmico; citar ferramenta fora do papel continua erro (as ferramentas do papel derivado incluem as dos ancestrais e as do contrato).
- **Prefixo.** O trecho que vem de bundle abre com `(The text below comes from the bundle "<id>", not from OTheater.)`; o oficial e o do usuário não levam marca. Os seis pontos que montam o prefixo passam o `rolePromptParts`.
- **Seção `prompts`.** `daemon/src/bundles/sections/prompts.ts`, registrada em `workflows/compose.ts` junto da `workflows`. No `bundle.yaml`: `prompts: [{path, sha256}]`, arquivos `.md`, cobertos pelos hashes do manifesto. O papel sai do nome do arquivo: `legal.md` do bundle `acme` é `acme/legal`; um nome de papel oficial (`actor.md`) é um prompt para o papel oficial, mostrado na prévia como o efeito `prompt_override`, e só passa com `prompts.bundle.official_roles: allow`. O texto é copiado para `<dados>/bundle-prompts.json` (escrita atômica, privada). `activate: never` instala desligado; `enable` e `disable` entram e saem da camada. Prompt de papel que o registro não tem fica guardado e não é lido.
- **Eventos.** `prompt.layer_applied` (papel, camada, origem, modo e pai) e `prompt.fallback` (papel, pai, camada e origem do pai). Sem o texto. Contam 200 no protocolo (eram 198) e 202 no registro do daemon. O papel oficial com o prompt oficial não escreve nada; cada prompt é contado uma vez e de novo só quando muda o que decide.
- **Chaves novas.** `prompts.layers` (`[builtin, bundle, user]`), `prompts.derived.mode` (`extend` | `replace`; padrão `extend`), `prompts.on_missing` (`fallback_to_parent` | `fail`; padrão `fallback_to_parent`), `prompts.bundle.official_roles` (`allow` | `deny`; padrão `allow`), `bundles.sections.prompts.max_prompts` (50) e `bundles.sections.prompts.max_prompt_bytes` (65536).
- **Adaptador de arquivos.** Aceita `<dono>/<papel>.md` para os papéis de bundle; o nome do papel segue o `ROLE_NAME_PATTERN` do P2 (também no `InMemoryPromptSource` e na conformidade do SDK).
- **[proposta]** (para o dono olhar): o papel da seção sai do nome do arquivo; o efeito `prompt_override` e a chave `official_roles` (padrão `allow`, com a prévia avisando); a ordem entre bundles (o último instalado vence); o `extend` põe o do pai antes; o prompt do usuário relativo vale contra o diretório de dados; os limites de 50 prompts e 64 KB; a marca do bundle no prefixo; os campos dos dois eventos.
- **Não verificado [N]:** vitest (nada rodou localmente), a CI leve (leitura abaixo, se já veio), e uma rodada real com um Executor lendo o prefixo marcado. Não mexi no P3 (`executor-roles/`, `role-policy*.ts`, `mcp/server.ts`) nem na camada de padrões do P11 (só o bloco `prompts` no schema do `config.yaml`).

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P4: o papel pelo nome do arquivo e o `prompt_override` com `official_roles=allow`; a ordem entre bundles, o `extend` e o caminho relativo; os limites, a marca no prefixo e os campos dos eventos. Registro na N341.

### P5. `bundle.yaml` e o instalador (D1, D6)

**Arquivos:** `daemon/src/bundles/` (novo, a partir de `daemon/src/workflows/packages/`, que sai), `protocol/src/api/bundles.ts` (novo; as rotas de `workflow-packages` saem de `protocol/src/api/workflows.ts`), `daemon/src/commands/bundle.ts` (novo) e `daemon/src/commands/flow.ts` (o `ot flow install` vira atalho do `ot bundle install`).

**Forma [proposta]:**
- o manifesto: `manifest_version: 1`, `id`, `version`, `description`, `requires` (a versão mínima do OTheater) e as seções `workflows`, `roles`, `prompts`, `scenarios`, `docs`, `presets` e `plugins`, cada arquivo com o `sha256`;
- uma assinatura única, `bundle.yaml.sshsig`, com o namespace `otheater-bundle`;
- um registro de seções: cada seção tem o seu schema, a sua prévia de permissões e o seu instalar e remover. Este passo traz a seção `workflows`; as outras entram nos passos delas;
- a prévia soma as permissões de todas as seções, e a atualização com permissão a mais pede aprovação de novo (como na 11b);
- o registro em `<data>/bundles.json`; a instalação é tudo ou nada;
- a API `POST /v1/bundles/install` (prévia sem `approvedHash`), `GET /v1/bundles`, `GET` e `DELETE /v1/bundles/:id`, e `POST /v1/bundles/:id/enable` e `/disable`;
- a CLI `ot bundle install|list|show|update|remove|enable|disable`;
- os testes da 11b (incluindo o e2e do editor e o `Dist acceptance` com `OT_REQUIRE_SSH_KEYGEN`) migram para o formato novo no mesmo PR.

**Aceite:** os critérios da 11b para pacotes passam sobre o `bundle.yaml`; um bundle com uma seção desconhecida é recusado com o caminho do erro.

**Como ficou (P5)** (2026-11-29, horário de São Paulo; tudo o que o plano não fixa é [proposta]):
- **Formato.** Um bundle é uma pasta (ou um commit do git) com o `bundle.yaml`; o pacote de arquivo único some. O cabeçalho tem `manifest_version: 1`, `id`, `version`, `description` e `requires: {otheater: "<semver>"}`; qualquer outra chave do primeiro nível é uma seção, e cada arquivo dela leva o `sha256`. A assinatura é uma só, `bundle.yaml.sshsig`, no namespace `otheater-bundle`. O `package.yaml` da 11b não é lido (sem compatibilidade, como a D1 manda). [V: testes escritos; só o `tsc` rodou aqui]
- **Seções.** O `daemon/src/bundles/sections.ts` tem o `BundleSectionRegistry`: cada seção traz o schema, a prévia das permissões, o instalar (em duas etapas, `prepare` e `commit` com desfazer), o remover e o ligar e desligar. Só a `workflows` vem neste passo (`bundles/sections/workflows.ts`). As seções `roles`, `prompts`, `scenarios`, `docs`, `presets` e `plugins` ainda são recusadas, com o motivo `unknown_section` e o caminho `bundle.yaml: <seção>`; cada passo seguinte (P2/P3, P4, P6, P8, P10, P11) registra a sua no mesmo ponto.
- **Instalador.** `bundles/install.ts`: a política `decidePolicy` da 11b (assinatura `invalid` sempre recusada; `require` ou `unsigned: reject` recusam a não conferida; o resto pede a confirmação `unsigned`), mais a confirmação `new_permissions` quando a atualização soma permissão. A instalação é tudo ou nada: se uma seção falha, as já salvas são desfeitas. O registro é o `<data>/bundles.json` (modo 0600, escrita atômica); o `workflow-packages.json` da 11b não é lido.
- **Ligar e desligar.** `enable` ativa as versões do bundle, `disable` desativa as ativas. O `remove` dá conflito enquanto algo do bundle está ativo ou preso a uma execução viva (desligue antes).
- **API.** `POST /v1/bundles/install` (sem `approvedHash` é só a prévia; hash diferente do atual dá 409), `GET /v1/bundles`, `GET` e `DELETE /v1/bundles/:bundleId`, `POST /v1/bundles/:bundleId/enable` e `/disable`. As três rotas `workflow-packages` saíram do `protocol/src/api/workflows.ts`; o `packages/client` ganhou `installBundle`, `listBundles`, `getBundle`, `removeBundle`, `enableBundle` e `disableBundle`. O catálogo `docs/reference/api-routes.json` foi regerado (saem 3 rotas, entram 6).
- **CLI.** `ot bundle install|list|show|update|remove|enable|disable` (`daemon/src/commands/bundle.ts`). `install` mostra a prévia e só instala com `--approve <hash>`; `update <id> [origem]` reinstala da origem gravada (ou de outra) pelo mesmo caminho. O `ot flow install` virou atalho do `ot bundle install`; o `ot flow list packages` saiu (use `ot bundle list`).
- **Configuração.** `bundles.packages.{sources,signature,trusted_keys,unsigned,activate,fetch_timeout,verify_timeout,max_files,max_bytes,ssh_keygen}` com os mesmos padrões da 11b (`max_files` 500 e `max_bytes` 50MB são [proposta]). O `max_workflows` passou a ser da seção: `bundles.sections.workflows.max_workflows` (padrão 50). Quem ainda tiver `workflows.packages` recebe, no erro de configuração, a dica da chave nova.
- **Eventos.** `bundle.installed`, `bundle.updated`, `bundle.removed`, `bundle.rejected` (com o motivo e o caminho) e `bundle.signature_failed` substituem os `workflow.package.*`. O `bundle.rejected` também sai na prévia recusada.
- **Migração no mesmo PR.** Os testes de pacote da 11b (instalador, fontes, assinatura, permissões, registro, rotas, CLI e o aceite `phase11b-acceptance.e2e.test.ts`), as notas do `OT_REQUIRE_SSH_KEYGEN` no `ci.yml` e as traduções `en` e `pt-BR` passaram para o formato novo. Ficaram sem mudança, por serem históricos, o docs/26 e as menções à 11b neste plano.
- **Verificado.** `tsc -b` (todo o repositório) passa [V]; eslint e prettier nos arquivos tocados passam [V]; `pnpm verify:docs` passa [V]; vitest não foi rodado pelo agente (ordem do dono) [N]; a Agent CI do branch passou (run 46219857063) [V].

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P5: o bundle só como pasta ou commit; os limites `max_files` 500, `max_bytes` 50MB e `max_workflows` 50 (chaves); o `remove` só com o bundle desligado, a saída do `ot flow list packages` e a dica da chave antiga. Registro na N339.

### P6. Plugins no bundle (D2)

**Arquivos:** `daemon/src/bundles/sections/plugins.ts` (novo), `daemon/src/plugins/install.ts`, `daemon/src/plugins/registry.ts`, `daemon/src/plugins/command.ts` e `core/src/plugins/manifest.ts` (a referência a papéis de bundle).

**Forma [proposta]:**
- um plugin embutido é uma pasta do bundle, coberta pelos hashes do manifesto;
- um citado é `git:<url>#<commit>` ou `npm:<nome>@<versão exata>` (`bundles.plugins.references`); uma ref que não é commit nem versão exata é recusada;
- a aprovação do bundle grava o hash do manifesto de cada plugin no `plugins.json`, como o `enable` da Fase 9; se o hash mudar, o plugin desliga com `bundle.plugin.hash_changed`;
- a ativação é por projeto e por cenário (`bundles.plugins.enable`);
- o `roles` de uma ferramenta de plugin pode citar papéis do bundle.

**Aceite:** um bundle com um plugin embutido e um citado instala com uma aprovação; a ferramenta só aparece para os papéis declarados; a mudança de hash desliga.

**Como ficou (P6)** (2026-11-29, horário de São Paulo; tudo o que o plano não fixa é [proposta]):
- **Seção `plugins`.** `daemon/src/bundles/sections/plugins.ts`, registrada como a `workflows` (`compose.ts` e `daemon.ts`). O valor da seção é uma lista: um plugin embutido são os arquivos `plugins/<pasta>/<arquivo>` (cada um com `sha256` no manifesto, então coberto pelo hash do bundle; a pasta precisa do `plugin.yaml`), e um citado é `{ref: "git:<url>#<commit de 40 ou 64 hex>"}` ou `{ref: "npm:<nome>@<versão exata>"}`. Uma ref que não é commit nem versão exata, uma ref repetida e um `id` de plugin repetido são recusados com o caminho do erro. [V: testes escritos; só o `tsc` rodou aqui]
- **Uma aprovação só.** A prévia traz os plugins e as permissões deles (`describePluginPermissions`: `plugins`, `tools` como `<id>__<ferramenta>` e os efeitos `plugin_server_<tipo>`, `plugin_secrets` e `plugin_<efeito>` para o que não é leitura). Instalar o bundle coloca cada plugin em `<data>/plugins/<id>/<versão>/` e grava no `plugins.json` a origem `bundle` e o dono `{id, approvedManifestHash}`. Desligados por padrão. [V: testes escritos]
- **Hash.** Se o manifesto do plugin muda em disco (o `refresh` do registro), o plugin desliga em todos os projetos e sai `bundle.plugin.hash_changed` (aviso `bundle_hash_changed` do registro, mapeado em `plugins/events.ts`). A instalação emite `bundle.plugin.installed`. [V: testes escritos]
- **Ativação.** `bundles.plugins.enable`: `ask` (padrão, o plugin fica desligado até alguém ligá-lo com `ot plugin enable`) ou `on_install` (liga, com o hash aprovado, em cada projeto = id de cenário que existe na hora; uma atualização do bundle reaprova). `bundles.plugins.references`: `pinned` (padrão) ou `off` (só embutidos). O `enable` e o `disable` do bundle religam e desligam só sob `on_install`, e desligam sempre.
- **Papéis.** O `roles` do `plugin.yaml` já aceita `<bundle>/<papel>` pela validação do P2, sem mudança no `core`; o filtro por papel do `PluginAggregator` o aplica (testado com o papel registrado direto no `RoleRegistry` do P2). O filtro do `daemon/src/mcp/server.ts` e os papéis de bundle são do P3: só conferidos.
- **Eventos novos.** `bundle.plugin.installed` (`bundleId`, `plugin`, `version`, `source` embedded|git|npm, `reference`, `manifestHash`, `enabledProjects`, `update`) e `bundle.plugin.hash_changed` (`bundleId`, `plugin`, `approvedHash`, `currentHash`, `projects`). Contagem do registro de eventos: 198 para 200 no protocolo e 200 para 202 no daemon.
- **Chaves novas.** `bundles.plugins.references` e `bundles.plugins.enable`.
- **Ganchos do instalador de bundles** (`bundles/sections.ts`, `install.ts`): `PrepareContext.value` (o valor da seção no manifesto), `PreparedSection.discard` (solta o que a seção preparou, chamado sempre, inclusive na prévia) e `CommittedSection.finish` (depois de gravar o registro do bundle). Mexeram só nesse ponto comum; a seção `workflows` não os usa.
- **`PluginInstaller`.** Ganhou `stageCited` e `stageEmbedded` (buscam e conferem o manifesto, sem instalar) e o `place()` com desfazer. O `ot plugin update` e o `ot plugin remove` recusam um plugin que é de um bundle (use `ot bundle update` e `ot bundle remove`); um plugin cujo `id` já veio de outra fonte ou de outro bundle dá conflito. O `plugins.install.sources` continua valendo para as citações. O `daemon.ts` constrói o `PluginInstaller` para os bundles.
- **Não verificado.** Vitest não foi rodado pelo agente (ordem do dono) [N]; o `ot plugin list --json` não mostra o campo `bundle` (fica para o P14) [N]; a ativação por cenário de um modelo de cenário depende do P8 [N]; `docs/reference` não precisou de regeração: nenhuma rota e nenhum schema de manifesto mudou [V].

**Escolhas que não estavam no plano, todas [proposta]:**
- o formato da seção: arquivos `plugins/<pasta>/...` para o embutido e `{ref}` para o citado;
- os três ganchos novos do instalador (`value`, `discard`, `finish`);
- a origem `bundle` e o dono `{id, approvedManifestHash}` no `plugins.json`, e o aviso `bundle_hash_changed`;
- os campos em camelCase dos dois eventos;
- `ask` e `on_install` como os dois modos, com projeto = id de cenário e a reaprovação na atualização;
- um `id` de plugin vindo de outra fonte ou de outro bundle é conflito;
- `git:` só com commit completo e `npm:` só com versão exata; `plugins.install.sources` ainda se aplica;
- `ot plugin update` e `remove` recusam o plugin de bundle;
- os nomes dos efeitos na prévia (`plugin_server_<tipo>`, `plugin_secrets`, `plugin_<efeito>`);
- o `remove` do bundle exige o plugin desligado em todos os projetos;
- o desfazer de uma atualização é de melhor esforço;
- os arquivos embutidos perdem o bit de execução;
- a ordem da seção `plugins` frente à `roles` do P3 fica para o P3 (o `roles` de uma ferramenta é validado pelo `RoleRegistry` do P2 na leitura do `plugin.yaml`, então o papel citado já precisa existir).

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P6: o formato e os ganchos do instalador; os modos de ativação e as fontes; o ciclo de vida (update, remove e desfazer). Registro na N340.

### P7. Segredos de vários alvos (D11)

**Arquivos:** `core/src/plugins/manifest.ts` (o campo `targets`), `daemon/src/plugins/secrets.ts`, `daemon/src/plugins/` (a escolha do alvo na chamada) e o `configOverride` do cenário.

**Forma [proposta]:** o manifesto declara `targets` (nomes e descrição), com `default` implícito; a chave do cofre é `plugin/<id>/<alvo>/<NOME>`; o cenário ou a tarefa escolhe o alvo em `plugins.<id>.target`; sem alvo, vale `plugins.targets.default`; um alvo sem segredo segue `plugins.targets.on_missing`.

**Aceite:** dois alvos do mesmo plugin chegam a dois servidores falsos diferentes; a falta de segredo gera `plugin.target.missing`.

**Como ficou (P7)** (2026-11-29, horário de São Paulo; branch `fase11c/p7-segredos-alvos`; o que o plano não fixa é [proposta]). **[V]** é conferido aqui: `tsc -b` do repositório inteiro, eslint e prettier nos arquivos tocados e a regeração do `docs/reference/plugin-manifest.schema.json`. **[N]** não foi confirmado: nenhum teste rodou localmente (ordem do dono: o agente de código não roda vitest), então os testes novos e os antigos dependem da CI leve.
- **Manifesto.** `targets` é uma lista (até 32) de `{name, description?}`, com `name` no formato do id do plugin; um nome repetido é recusado com o caminho `targets[i].name`. O alvo `default` existe sempre, declarado ou não. O JSON Schema de `docs/reference` foi regerado [V].
- **Chave do cofre.** Para um plugin que declara `targets`: `plugin/<id>/<alvo>/<NOME>`; o alvo `default` (ou o que `plugins.targets.default` nomear) também cai na chave geral `plugin/<id>/<NOME>`. A chave por projeto antiga (`plugin/<id>/<projeto>/<NOME>`) tem o mesmo formato, então num plugin **com** `targets` o segmento do meio é sempre um alvo, nunca um projeto.
- **Escolha do alvo.** `daemon/src/plugins/targets.ts` (`PluginTargets`) lê `plugins.<id>.target` do `configOverride` do cenário, em chave plana (`plugins.<id>.target`) ou aninhada (`plugins: {<id>: {target}}`), na cadeia de origem (a tarefa herda do projeto; a camada mais nova vale). Sem escolha, vale `plugins.targets.default`. O `PluginAggregator` resolve o alvo antes de cada chamada e de cada reconciliação; o alvo faz parte da identidade do processo no `PluginProcessPool` (um alvo novo troca o processo, como uma mudança de hash, com `process_stopped` e razão `replaced`), e o `pluginExtraEnv` põe no ambiente só os segredos daquele alvo.
- **Alvo sem segredo (`plugins.targets.on_missing`).** `fail` (padrão) recusa a chamada (`plugin_unavailable`) com a mensagem `ot plugin secret set <id> <NOME> --target <alvo>`. `ask` pergunta ao Produtor se o alvo `default` pode valer no lugar; só pergunta quando o `default` tem os segredos e não é o próprio alvo escolhido. A decisão (aprovada ou negada) fica guardada por projeto, plugin e alvo até o segredo aparecer; "sem ninguém para perguntar" e "pergunta cancelada" não ficam guardadas. Um alvo que o manifesto não declara (`unknown_target`) ou um nome inválido (`invalid_target`) também recusa a chamada.
- **Evento novo: `plugin.target_missing`** (`plugin`, `project`, `target`, `reason` `no_secret`|`unknown_target`|`invalid_target`, `outcome` `refused`|`fallback`, `secrets?` só os nomes, `fallback?`), com o aviso `target_missing` do `PluginNotice` e a linha no log; sai uma vez por situação de um plugin num projeto. O nome do plano, `plugin.target.missing`, é inválido no registro (o evento do daemon `plugin.<nome>` tem um segmento só), então ficou `plugin.target_missing`. Contagem do registro de eventos: 211 para 212 no protocolo e 211 para 212 no daemon. Nenhum valor de segredo vai ao evento, ao aviso ou ao log.
- **Chaves novas.** `plugins.targets.default` (padrão `default`) e `plugins.targets.on_missing` (`fail`, `ask`).
- **CLI.** `ot plugin secret set <id> <NOME> --target <alvo>` (não combina com `--project`; recusa um alvo que o manifesto não declara, salvo `default`). Chaves de tradução novas em `en` e `pt-BR`: `usage.pluginSecretTarget`, `usage.pluginSecretTargetProject`, `plugin.secretStoredTarget`, `plugin.secretTargetUnknown` e a opção `target` da ajuda.
- **Plugin sem `targets`.** Segue como hoje: mesma chave geral e por projeto, mesmo processo. `plugins.<id>.target` num plugin assim é ignorado se faltar ou for `default`, e recusado com `unknown_target` se nomear outro. `plugins.targets.default` só vale para plugins que declaram `targets`.
- **Testes escritos** (não rodados) [N]: `plugins/targets.test.ts` (escolha plana e aninhada, cadeia da tarefa, `fail`, `ask` com aprovação, negação e sem ninguém para perguntar, `unknown_target`, `invalid_target`, cofre trancado), `plugins/targets-daemon.test.ts` (o aceite: dois cenários com alvos diferentes chegam a dois processos, pid e sha256 do segredo diferentes, e o alvo sem segredo gera o evento no log, uma vez), `secrets.test.ts`, `process-pool.test.ts` (alvo novo troca o processo), `manifest.test.ts`, `config.test.ts`, `events.test.ts` dos dois pacotes e a contagem do registro. Cofre em memória; nada toca o chaveiro real.
- **Não verificado.** Vitest não rodou (ordem do dono) [N]; a TUI não mostra o alvo (fica para o P14) [N]; a escolha do alvo por modelo de cenário (P8) só funciona pelo `configOverride`, que o modelo já preenche [N].

**Escolhas que não estavam no plano, todas [proposta]:**
- o nome do evento `plugin.target_missing` e os campos dele (`reason`, `outcome`, `fallback`);
- o `ask` pergunta se o alvo `default` pode valer no lugar (não pergunta o valor de um segredo), e a decisão fica guardada até o segredo aparecer;
- o alvo `default` também lê a chave geral `plugin/<id>/<NOME>`, para um plugin que passa a declarar `targets` não perder os segredos que já tinha;
- um plugin sem `targets` fica como hoje; `plugins.<id>.target` fora de `default` nele é recusado (`unknown_target`);
- `plugins.targets.default` só vale para plugins que declaram `targets`;
- o alvo é parte da identidade do processo: trocar o alvo troca o processo (`replaced`);
- `ot plugin secret set --target <alvo>` e a exclusão mútua com `--project`;
- a chave por projeto e a chave por alvo têm o mesmo formato; num plugin com `targets` vale o alvo;
- o `secret_missing` do `pluginExtraEnv` continua saindo se o segredo some entre a escolha do alvo e a partida do servidor.

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P7: os nomes e a compatibilidade (o evento `plugin.target_missing`, o alvo `default` que também lê a chave antiga `plugin/<id>/<NOME>`, os erros `invalid_target` e `unknown_target`); a falta de segredo com `on_missing: ask` (a pergunta ao Produtor, a decisão em cache por projeto, plugin e alvo até o segredo aparecer, a recusa sem resposta e o `default` sem segredo sempre recusado); o alvo na identidade do processo no pool, o `secret set --target` sem `--project` e o cofre bloqueado que só avisa na partida. Registro na N349.

### P8. Cenários e perfis de projeto em registro

**Arquivos:** `core/src/registries/scenario-types.ts`, `core/src/ports/scenarios.ts`, `daemon/src/project/template.ts`, `daemon/src/project/init.ts`, `daemon/src/scenarios/service.ts` e `daemon/src/bundles/sections/scenarios.ts` (novo).

**Forma [proposta]:**
- um modelo de cenário é dado sobre um dos três tipos oficiais: tipo base, workflow, papéis, entrega, `configOverride` padrão e os campos que o usuário preenche;
- o perfil de projeto vira entrada de registro, com o template em dados; o `software` passa a ser o perfil oficial nessa forma;
- os tipos base continuam só oficiais.

**Aceite:** um modelo de bundle cria um cenário pela API e pela TUI; o perfil `software` continua igual; um modelo sobre um tipo que não existe é recusado.

**Como ficou (P8, 2026-11-29):** o código está na branch `fase11c/p8-cenarios-registro`. Tudo abaixo é **[proposta]**, salvo o que diz o contrário. **[V]** é conferido aqui: o `tsc -b` do repositório inteiro, o eslint e o prettier nos arquivos tocados e o `pnpm api:catalog`. **[N]** não foi confirmado: nenhum teste foi rodado neste passo (a ordem do dono é que o agente de código não rode vitest), então os testes novos dependem da CI, e a TUI não foi vista.
- **O modelo (`core/src/scenario-templates/`).** O arquivo da seção `scenarios` tem um `kind`: `scenario_template` (`template_version: 1`, `id`, `title`, `description`, `base`, `workflow`, `roles`, `delivery`, `profile`, `config_override`, `fields`) ou `project_profile` (`id`, `version`, `title` e os `files` com `path`, `content` e `executable`). Um campo diz para onde vai o valor (`into`: `name`, `repo`, `base` ou `config`, e este leva a `key`), se é obrigatório e o padrão.
- **Regras do modelo (`daemon/src/scenarios/template-rules.ts`).** O `base` tem de ser um dos tipos oficiais (`project`, `task`, `chat`): o tipo que não existe é recusado na instalação, com a frase "base type X does not exist ... never adds a type". Mais: perfil só em modelo sobre `project`; `repo` e `base` só em `project`; campo repetido; entrega dita duas vezes (`delivery` e `delivery.mode` no override); chave de override que não é chave de config ou está nas famílias proibidas (`security`, `permissions`, `sandbox`).
- **O registro (`daemon/src/scenarios/catalog.ts`).** O `<dados>/scenario-templates.json` guarda, por bundle, o estado (ligado ou desligado) e os arquivos. Um item se chama `<bundle>/<id>`; o do bundle desligado some da listagem e volta ao ligar. O perfil `software` é sempre a primeira entrada, com `bundleId: null`. A escrita é serializada.
- **O perfil `software` em dados (`daemon/src/project/profiles.ts`).** `SOFTWARE_PROFILE` é um `ProjectProfile` com os cinco arquivos de antes (marcadores `{{ot:name}}` e `{{ot:mainBranchJson}}`, este com a ramificação principal entre aspas no `ci.yml`). O `softwareTemplate` do `template.ts` agora só chama o `renderProfile`. **[N]** o `profiles.test.ts` compara os hashes SHA-256 dos cinco arquivos com os da saída de antes do registro; foram tirados da saída do código antigo, mas o teste não foi rodado.
- **A seção `scenarios` do bundle (`bundles/sections/scenarios.ts`).** Registrada no `compose.ts` ao lado da `workflows`, só quando o daemon tem o registro. Valida cada arquivo, o `base`, os papéis (pelo `isKnownRole` do `RoleRegistry` do P2: os oficiais, os que o registro já tem e os `<bundle>/<papel>` do próprio bundle) e o perfil citado (`software`, o do mesmo bundle ou um instalado); respeita `bundles.sections.scenarios.max_templates` (50) e `max_profiles` (20). Liga, desliga e remove com o bundle.
- **Criar a partir do modelo (`daemon/src/scenarios/template-service.ts`).** Ordem: o modelo existe (`not_found`); o `type` pedido, se vier, é o do modelo; as regras; os papéis (`scenarios.templates.roles`: `strict` recusa o desconhecido, `ignore` segue sem ele e diz quais deixou de fora); o workflow existe na biblioteca; o que o pedido diz direto (`name`, `repo`, `base`) vale sobre o campo; os campos obrigatórios e os desconhecidos; o perfil (`software`, ou o id sem barra vira `<bundle>/<id>`); o `configOverride` (o do modelo, depois a entrega como `delivery.mode`, depois os campos `config`, com o valor lido como número ou booleano quando for um); só então o `ScenarioService.create`. Quando o cenário é criado (e não reaberto), o workflow é ligado a ele e o evento é escrito. Reabrir um cenário que já existe não aplica nada e não escreve evento. O modelo sobre `task` falha como o `task` falha hoje ("ainda não pode ser criado").
- **API.** O corpo do `openScenario` ganhou `profile`, `template` e `fields`, e há uma rota nova, `GET /v1/scenario-templates` (`listScenarioTemplates`), com o que uma interface precisa para escolher e pedir os campos. O `docs/reference/api-routes.json` foi regenerado **[V]**. O `packages/client` ganhou `listScenarioTemplates` e `openScenarioFromTemplate`.
- **TUI.** Na criação de cenário há uma linha "Modelo:" quando existe modelo sobre o tipo escolhido e o daemon consegue abri-lo; `Ctrl+T` passa pelos modelos do tipo e volta a "nenhum"; trocar de tipo desfaz a escolha. O pedido leva `template`. A TUI só pergunta o nome ou a pasta que o prompt já perguntava: um modelo com campo obrigatório sem padrão (fora o nome e o repositório) falha no daemon com `invalid_input` e a mensagem aparece no prompt **[N]**.
- **Evento `scenario.template.applied`** (`scenarioId`, `template`, `bundleId`, `base`, `workflow`, `bindingId`, `roles`, `ignoredRoles`, `delivery`, `profile`, `overrideKeys`). Os totais de eventos nos testes de registro passaram a 199 (protocolo) e 201 (daemon).
- **Chaves de configuração.** `scenarios.templates.roles` (`strict`, padrão, ou `ignore`), `projects.init.profile` (`software`, padrão: o perfil de um projeto novo quando o pedido não diz), `bundles.sections.scenarios.max_templates` e `.max_profiles`. O `EMPTY_INIT_MODES` não mudou: o modo `software` continua o mesmo e agora usa o perfil de `projects.init.profile`.
- **Testes escritos, não rodados [N].** Unidade: `profiles`, `catalog`, `template-rules`, `template-service`, `bundles/sections/scenarios`, o cliente e a TUI (`new-project.test.ts` e o `.browser.test.tsx`, com o Ctrl+T). Aceite pela API: `api/scenario-templates.e2e.test.ts`, com o daemon de verdade e o agente falso: instala o bundle com a prévia e o hash, lista, abre um chat e um projeto a partir dos modelos, confere o evento e a recusa do modelo sobre o tipo `epic`.

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P8: o modelo e as regras; o registro e a ordem da criação; as chaves, a rota `GET /v1/scenario-templates` e o Ctrl+T na TUI. Registro na N299.

### P9. Entrega `applied_change` (D4)

**Arquivos:** `core/src/registries/rule-keys.ts`, `daemon/src/workspace/delivery-policy.ts`, `daemon/src/workspace/applied-change.ts` (novo), `workflows/src/step-types.ts` (o `mode` do `deliver`) e `core/src/plugins/manifest.ts` (a marca `delivery: apply | undo` numa ferramenta) **[proposta]**.

**Forma [proposta]:**
- o modo `applied_change` entra em `DELIVERY_MODES`; o cenário declara o plugin, a ferramenta de aplicar e, se houver, a de desfazer;
- a ferramenta de aplicar tem de ter efeito `external_write` e passa pela aprovação do Produtor (`delivery.applied_change.approval`);
- o recibo guarda o alvo, a ferramenta, os argumentos (sem segredos), a resposta e o identificador externo; fica `delivery.applied_change.receipt_retention`;
- o desfazer é oferecido na TUI e na API quando o plugin declara a ferramenta (`delivery.applied_change.undo`).

**Aceite:** uma tarefa entrega num servidor falso só depois da aprovação, grava o recibo e desfaz; uma ferramenta sem `external_write` é recusada para esse modo.

**Como ficou (P9, 2026-11-28):** o código está na branch `fase11c/p9-applied-change`. Tudo abaixo é **[proposta]**, salvo o que diz o contrário. **[V]** é conferido aqui: o `tsc -b` do repositório inteiro, o eslint e o prettier nos arquivos tocados. **[N]** não foi confirmado: nenhum teste foi rodado neste passo (a ordem do dono é que o agente de código não rode vitest), então os testes novos ainda dependem da CI.
- Modo `applied_change` em `DELIVERY_MODES` e em `resolveDeliveryMode`: vale seja qual for `allow_direct_merge`, quem pediu ou a presença; o `deliver` aceita `mode: applied_change` **[V]** (tipos).
- Marca `delivery: apply | undo` na ferramenta do manifesto, com duas regras cruzadas: a marca exige `effects: external_write`, e uma ferramenta `undo` exige uma `apply` no mesmo manifesto. O `plugin-manifest.schema.json` foi acrescentado à mão e o `api-routes.json` foi regenerado pelo `renderApiCatalog()` do `dist` **[V]**; o teste que gera o schema do manifesto não foi rodado **[N]**.
- `daemon/src/workspace/applied-change.ts` (`AppliedChangeService`), a ordem de `apply`:
  - sem declaração: `not_declared`;
  - ferramenta ausente ou de outro plugin: `tool_unavailable`;
  - sem `external_write`, ou marcada `undo`: `not_external_write`, sem perguntar nem chamar;
  - `plugins.permissions.external_write: deny`: `denied` (o bloqueio do dono vale para a entrega como vale para um agente);
  - aprovação do Produtor (`always`, ou `first_per_target`, que só pergunta quando nenhum recibo do cenário tem o mesmo plugin, ferramenta e alvo);
  - a chamada passa pelo diário de efeitos colaterais (`runEffect`, 5.21): depois de um reinício no meio da chamada, o verificador do plugin decide; sem verificador fica `ambiguous` e nunca se repete às cegas.
- **O recibo é o registro do diário**, sem tabela nova, sem migração e sem mudar a `STORE_PORT_VERSION`: `params.kind = applied_change`, tipo `<plugin>.<ferramenta>`, argumentos já passados por `redactTree` (a chave do teste não aparece no recibo nem no diário), resposta e identificador externo (`external_id`, `externalId`, `id` ou `url` da resposta) no `result`. A retenção (`receipt_retention`, 90d) é aplicada na leitura: o registro continua no diário, mas o recibo some da listagem e deixa de poder ser desfeito.
- Desfazer: exige `undo: offer`, a ferramenta declarada, recibo dentro da retenção e ainda não desfeito; pergunta ao Produtor sempre; os argumentos são `{target, external_id}`; é outro efeito do diário (chave `<recibo>:undo`), então o "desfeito" sobrevive a um reinício.
- API (três rotas): `GET /v1/scenarios/:scenarioId/applied-changes`, `POST` no mesmo caminho (aplica uma declaração, o que dá acesso de ponta a ponta sem o quadro) e `POST .../:receiptId/undo`. Uma recusa é resposta, não erro da API: status 200 com `outcome: failed` e o motivo; o cenário que não existe é 404 e o daemon sem o serviço é 503. A TUI fica para o P14.
- Chaves: `delivery.applied_change.approval` (`always`, padrão, ou `first_per_target`), `.undo` (`offer`, padrão, ou `off`) e `.receipt_retention` (`90d`), as três do dono.
- Eventos nos dois catálogos (o do protocolo passa a ter 194 tipos do daemon, e o registro do daemon 196 com os dois de jogada): `delivery.applied`, `delivery.apply_failed`, `delivery.undone` e `delivery.undo_failed`. Os nomes dos campos são **[proposta]**; nenhum evento leva argumentos.
- Ligação: a declaração é lida do quadro, na chave `applied_change` (`AppliedChangeDeclaration {plugin, applyTool, undoTool?, target, args}`), pelo `#deliver` do `play-effects` quando `delivery.mode` é `applied_change`; com `applied` a jogada segue para `DELIVERED`, e com qualquer recusa ela fica em `DELIVERING` com um aviso no log. `ToolRef` ganhou o campo `delivery`, preenchido pelo adaptador `createPluginToolCaller`.
- Testes escritos e **não rodados [N]**: `workspace/applied-change.test.ts` (só depois da aprovação, recibo sem segredo, `first_per_target`, desfazer, `undo: off`, retenção, ferramenta sem `external_write`, `external_write: deny`, erro da ferramenta), mais os do manifesto, da declaração do quadro, dos eventos e das rotas. O servidor falso é um `ToolCaller` em memória (um blog de mentira), não o servidor MCP local do `test-server-fixture`; o e2e com um plugin MCP real **[N]**.
- Não feito **[N]**: quem escreve a chave `applied_change` no quadro a partir do passo `deliver` ou de um workflow (hoje a declaração entra pela API ou pelo quadro); o desfazer na TUI (P14).

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P9: a marca `delivery: apply | undo` (exige `external_write`; `undo` exige `apply`); o recibo como registro do diário de efeitos, sem migração, com a retenção aplicada na leitura; as rotas `/v1/scenarios/:scenarioId/applied-changes` e `.../:receiptId/undo`, com a recusa em 200 e `outcome: failed`. Registro na N342.

### P10. Documentos do bundle (N327, D10)

**Arquivos:** `daemon/src/bundles/sections/docs.ts` (novo), `daemon/src/bundles/docs/` (novo: o índice e a busca), `core/src/registries/tools.ts` (as ferramentas oficiais) e `daemon/src/mcp/` (o filtro por papel e por cenário).

**Forma [proposta]:**
- a seção `docs` lista os arquivos `.md` e `.txt`, com título, etiquetas e os papéis que podem ler;
- as ferramentas `bundle_docs_list`, `bundle_docs_read` e `bundle_docs_search` (`effects: read`), dadas conforme `bundles.docs.access`;
- a busca `lexical` é um índice simples em memória, montado na ativação;
- o texto lido chega marcado como vindo do bundle (`bundles.docs.untrusted_text`) e cortado nos limites.

**Aceite:** só os papéis e cenários permitidos leem; a busca acha pelo termo; os limites geram o evento.

**Como ficou (P10)** (2026-11-29, horário de São Paulo; branch `fase11c/p10-docs-bundle`; o que o plano não fixa é [proposta]). **[V]** é conferido aqui: o `tsc -b` do repositório inteiro, o eslint e o prettier nos arquivos tocados e o `pnpm verify:docs`. **[N]** não foi confirmado: nenhum teste foi rodado localmente (ordem do dono: o agente de código não roda vitest), então os testes novos e os antigos dependem da CI leve; nenhuma rodada com cliente real, nem a TUI.
- **A seção `docs`** (`daemon/src/bundles/sections/docs.ts`, registrada em `workflows/compose.ts` com `env.docs`): no `bundle.yaml`, `docs: [{path, sha256, title?, tags?, roles?, scenarios?}]`, só `.md` e `.txt` (PDF, imagem e diagrama são recusados com o caminho da chave). O título vem do manifesto, depois do primeiro título `#` de um `.md` e por fim do nome do arquivo. Os papéis são guardados com o nome inteiro: um nome simples (`legal`) vira `<bundle>/legal`, e um papel oficial (`actor`) ou um nome com barra fica como está. A prévia descreve cada documento e não pede permissão (`effects` vazio); o texto vai para `<data>/bundle-docs.json`. [V: `tsc -b`]
- **O índice e a busca** (`daemon/src/bundles/docs/`: `store.ts`, `search.ts`, `index.ts`): `BundleDocsStore` guarda os documentos por bundle e conta uma revisão a cada escrita; `BundleDocsService` monta o índice em memória na primeira consulta depois de uma mudança (instalar, ligar, desligar ou remover) e o reaproveita enquanto a revisão não muda. A busca `lexical` ignora maiúsculas e acentos, descarta palavras de uma letra, deixa uma palavra de três letras ou mais casar o começo de outras e põe antes o documento que tem todas as palavras da consulta. Título e etiquetas entram no índice. Um bundle desligado não entra.
- **As ferramentas** (`core/src/registries/tools.ts`): `bundle_docs_list` (filtros `bundle` e `tag`), `bundle_docs_read` (`bundle` e `path`) e `bundle_docs_search` (`query`, `bundle?`), as três `effects: read`, de todos os papéis Executores (não do Diretor). O filtro por papel e por cenário está em `daemon/src/mcp/docs-tools.ts`, e o `daemon.ts` as registra e esconde as que a configuração desliga (`hiddenBundleDocsTools`). Os 12 retratos do prefixo dos papéis ganharam as três linhas.
- **Quem lê o quê.** Com `bundles.docs.access: declared_roles` (padrão), o papel de quem chama tem de estar em `roles` do documento (nome inteiro; um papel derivado não herda os documentos do pai). Com `all_roles`, todo papel lê. Um documento com `scenarios` só é lido a partir de uma jogada de um cenário daquele tipo (`project`, `task` ou `chat`); uma sessão sem jogada não lê um documento restrito. Com `off`, as três ferramentas ficam escondidas e, se a chamada chegar assim mesmo, responde `docs_off`.
- **O texto lido** chega entre uma linha de abertura (documento tal do bundle tal, texto do bundle e não ordem) e uma de fechamento. Com `bundles.docs.untrusted_text: mark_and_truncate` (padrão) o texto é cortado em `bundles.docs.max_read_chars` (20000), com um aviso `[Cut: ...]` no fim; com `mark` só é marcado. O trecho da busca começa com `[bundle text]`.
- **Eventos** (o catálogo do protocolo passa de 211 para 214 tipos; o registro do daemon, de 213 para 216): `bundle.docs.read` (`bundleId`, `path`, `role`, `chars`, `totalChars`, `truncated`; nunca o texto), `bundle.docs.denied` (`tool`, `bundleId`, `path`, `role`, `reason: role|scenario|access_off`, `scenarioKind`) e `bundle.docs.limit_reached` (`tool`, `limit: max_read_chars|max_results`, `max`, `actual`, `role`, `bundleId`, `path`).
- **Chaves novas:** `bundles.docs.access`, `.search`, `.max_read_chars`, `.max_results`, `.max_file_bytes` e `.untrusted_text` (as da tabela acima) e `bundles.sections.docs.max_docs` (200). O `max_file_bytes` e o `max_docs` valem na instalação; os outros, a cada chamada (a configuração é lida a quente).
- **Verificado.** `tsc -b` [V]; eslint e prettier nos arquivos tocados [V]; `pnpm verify:docs` [V]. Testes escritos, vitest **não rodado [N]**: `sections/docs.test.ts` (o manifesto, a prévia, instalar, ligar, desligar, desfazer e remover), `bundles/docs/docs.test.ts` (o depósito, o `tokenize`, o índice e o serviço), `mcp/docs-tools.test.ts` (papéis, cenários, `all_roles`, `off`, a lista, a busca, os cortes e os eventos, a marcação e `search: off`), `bundle-docs-events.test.ts` e os de contagem do protocolo e do registro.

**Escolhas que não estavam no plano, todas [proposta]:**
- **Um documento que o papel não pode ler responde `not_found`**, igual a um que não existe, para não dizer ao Executor o que o bundle guarda; o motivo vai só ao evento `bundle.docs.denied`. A lista e a busca deixam de fora, sem aviso, o que o papel não lê.
- **O papel casa pelo nome inteiro, sem herança**: um papel derivado de `actor` não lê os documentos de `actor`.
- **Um documento com `scenarios` exige jogada**: sem jogada (sessão fora de uma jogada) o tipo do cenário é desconhecido e o documento é negado.
- **O corte de `max_results` e de `max_read_chars` gera `bundle.docs.limit_reached`**, e a resposta diz `truncated: true`; um corte não é erro.
- **Um documento vazio e um arquivo que não é UTF-8 são recusados na instalação**, junto com todo outro problema da seção (coletados antes de recusar); um arquivo acima de `bundles.docs.max_file_bytes` é recusado como limite.
- **O texto vai para o arquivo `bundle-docs.json`**, e não para o `bundles.json` (que só guarda as referências); o índice não é gravado, é remontado.
- **A busca só olha o texto cru**: sem lematização, sem tradução e sem índice semântico (que continua para depois, como na N327).
- **O evento `bundle.docs.read` existe mesmo sem falha**, porque o plano pede o rastro de quem leu o quê, sem o texto.

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P10: o acesso e o sigilo (o documento negado responde `not_found`, como o inexistente, e o motivo vai só ao evento; o papel casa pelo nome inteiro, sem herança; o documento com `scenarios` exige jogada); os limites e a instalação (o corte gera `bundle.docs.limit_reached` e `truncated: true`, sem erro; o documento vazio ou fora de UTF-8 é recusado; o texto fica no `bundle-docs.json`); a busca lexical no texto cru e o evento `bundle.docs.read` sem o texto. Registro na N327.

### P11. Camada de padrões e predefinições

**Arquivos:** `daemon/src/config.ts` (a montagem em camadas), `daemon/src/config-layers.ts` (novo), `daemon/src/config-reload.ts`, `daemon/src/commands/config.ts` e `daemon/src/bundles/sections/presets.ts` (novo).

**Forma [proposta]:**
- a configuração efetiva sai, em ordem, dos padrões do zod, da edição, dos bundles ativos e do `config.yaml` do usuário (`config.layers`);
- uma predefinição de bundle é um pedaço de config validado pelo mesmo schema; aplicá-la segue `bundles.presets.apply`;
- o `ot config get` mostra de que camada veio cada valor; um valor do usuário que encobre um do bundle gera `config.layer.shadowed`;
- o `config.yaml` continua sendo o único arquivo que o usuário edita.

**Aceite:** a ordem das camadas é testada; remover o bundle tira os padrões dele sem mexer no `config.yaml`; o reload a quente continua funcionando.

**Como ficou (P11)** (2026-11-29, horário de São Paulo; o que o plano não fixa é [proposta]):
- **A montagem.** `daemon/src/config-layers.ts` (novo): a função `assembleConfig` junta, na ordem de `config.layers` (padrão `[defaults, edition, bundle, user]`), o pedaço da edição, as predefinições dos bundles ligados e o `config.yaml`. Um valor de uma camada posterior cobre o da anterior; objetos se fundem chave a chave e uma lista é trocada inteira. A fusão é feita nos documentos crus e o schema lê o resultado uma vez só, porque o `DaemonConfigSchema` tem transformações (`10m` vira milissegundos) que não podem rodar duas vezes. `loadLayeredConfig` lê os arquivos; antes ele roda o `parseConfig` do `config.yaml` sozinho, para a mensagem de erro de sempre. O `DaemonConfigSchema` só ganhou chaves (bloco `config`, e `bundles.presets` e `bundles.sections.presets`); nada foi reorganizado. [V: `tsc -b`]
- **A camada `edition`** existe e fica vazia (o `edition.yaml` é do P12): a função de carga recebe um `edition?: () => PlainObject`. Um pedaço da edição que deixa a configuração inválida é deixado de fora e dito (`config.layer.rejected`, camada `edition`).
- **A seção `presets`** (`bundles/sections/presets.ts`, registrada em `workflows/compose.ts` por último, depois das seções dos outros passos): no `bundle.yaml`, `presets: [{path, sha256}]` com arquivos `.yaml` ou `.yml`; o id da predefinição é o nome do arquivo sem a extensão. Cada pedaço é validado pelo mesmo `DaemonConfigSchema`. O que a seção guarda fica em `<data>/bundle-presets.json` (`bundles/preset-store.ts`, modo 0600, escrita atômica e em série), com o `enabled` do bundle, porque o instalador chama os ganchos das seções antes de gravar o registro. `disable` e `enable` viram a marca, `remove` esquece o bundle, e o `config.yaml` nunca é tocado. Depois de cada mudança a seção chama `onChange`, que refaz a montagem; uma falha dele vai ao log e vira o evento `config.layer.remount_failed`.
- **`bundles.presets.apply`.** `ask` (padrão): a predefinição só entra depois da aprovação do usuário para aquela versão (`bundles.presets.approved: ["<bundle>/<predefinição>@<versão>"]`); uma versão nova do bundle pergunta de novo. `on_enable`: entra quando o bundle está ligado. `off`: nenhuma entra. Uma predefinição que deixaria a configuração inválida (com as camadas que vêm depois dela) é recusada, e as outras seguem.
- **A origem de cada valor.** `AssembledConfig.origins` tem, para cada chave que as camadas definem, a camada e a fonte (`defaults`, `edition`, `user` ou `<bundle>/<predefinição>@<versão>`); o que não está lá é padrão. O `ot config get [caminho] [--json]` mostra o valor e a camada; sem caminho só aparecem os valores que as camadas definiram, com um caminho vêm todos os de baixo dele, os padrões também. Os valores passam pelo mesmo `redactConfig` do `GET /v1/config`. Lê os arquivos, então funciona com o daemon parado.
- **`ot config presets|apply|revoke`.** `presets` lista cada predefinição e o que houve com ela (em uso, espera aprovação, não usada, desligada, bundle desligado). `apply <bundle>[/<predefinição>]` e `revoke` escrevem `bundles.presets.approved` no `config.yaml`: pelo `PUT /v1/config` quando o daemon responde (vale na hora) e pelo `editConfigFile` quando não (mantém os comentários).
- **O reload a quente.** `config-reload.ts` ganhou a opção `layers` (`assemble`, `announce`, `initial`) e o `remount()`: depois de uma escrita o reloader monta as camadas de novo a partir dos arquivos e copia as partes quentes dessa configuração; os caminhos que ele devolve são os da escrita mais toda chave cujo valor mudou na montagem (`changedPaths`). A seção `presets` chama `remount` ao ligar, desligar, instalar ou remover um bundle. `config.*` e `bundles.presets.*` são quentes (`config-hot.ts`); um valor que a predefinição traz vale como o próprio caminho dele: `limits.preset` muda na hora, `pool.max_sessions` espera a partida.
- **Eventos** (o catálogo do protocolo passa de 203 para 207 tipos, depois do P8; o registro do daemon, de 205 para 209 com os dois de jogada): `config.preset.applied` (`bundleId`, `presetId`, `version`, `mode: on_enable|approved`, `paths`), `config.layer.shadowed` (`path`, `layer`, `source`, `coveredLayer`, `coveredSource`), `config.layer.rejected` (`layer`, `source`, `reason`, `detail`) e `config.layer.remount_failed` (`bundleId`, `detail`; [proposta], dito quando o `onChange` da seção `presets` falha). O `ConfigLayerAnnouncer` diz cada fato uma vez só; a primeira montagem do daemon diz os valores encobertos e as recusas, mas não as predefinições que já estavam em uso (reiniciar não é aplicar). Cada um vai também ao log, como manda a ordem dos eventos para situações. A falha do `onChange` (montar as camadas de novo depois de instalar, ligar, desligar ou remover um bundle, ou desfazer uma instalação) vai ao log e gera `config.layer.remount_failed`; a instalação segue.
- **Chaves novas:** `config.layers`, `bundles.presets.apply`, `bundles.presets.approved`, `bundles.presets.deny` e `bundles.sections.presets.max_presets`.
- **Verificado.** `tsc -b` do repositório inteiro [V]; eslint e prettier nos arquivos tocados [V]; `pnpm verify:docs` [V]. Testes escritos, mas **vitest não foi rodado pelo agente (ordem do dono) [N]**: `config-layers.test.ts` (a ordem, `config.layers`, os três modos, a lista negada, o inválido, o encoberto, as origens, a edição, o `config.yaml` intacto ao desligar e remover, os eventos), `bundles/sections/presets.test.ts` (a seção e o depósito), `config-reload.test.ts` e `config-hot.test.ts` (o reload com camadas e os caminhos quentes) e `commands/config.test.ts`. Não foi feita rodada com o daemon real nem o `ot config` contra um bundle instalado de ponta a ponta [N].

**Escolhas que não estavam no plano, todas [proposta]:**
- **A aprovação do `ask` mora no `config.yaml`** (`bundles.presets.approved`), presa à versão do bundle, em vez de um arquivo de estado à parte: o usuário vê, edita e versiona o que aprovou, e o `config.yaml` continua sendo o único arquivo que ele edita.
- **Uma predefinição não define `config` nem `bundles`** (as camadas e a confiança nos bundles) **nem uma seção de `bundles.presets.deny`**, cujo padrão são `security`, `sandbox`, `shell`, `api`, `vault`, `plugins`, `mcp`, `adapters`, `store`, `service`, `updates`, `telemetry`, `backup` e `faults`. As chaves de controle (`config.layers` e `bundles.presets.*`) são lidas só da edição e do `config.yaml`.
- **Uma predefinição tem de definir ao menos uma chave**, e um bundle traz no máximo `bundles.sections.presets.max_presets` (20).
- **O depósito das predefinições é o `<data>/bundle-presets.json`**, e não o `bundles.json` (que só guarda as referências do que cada seção salvou).
- **Ordem entre predefinições:** por id do bundle e depois por id da predefinição; a última vence.
- **`config.layers`** aceita cada camada uma vez, exige `user`, e o `defaults` (se listado) vai primeiro; uma camada fora da lista não conta.
- **O evento `config.layer.rejected`** (três motivos: `denied_key`, `invalid`, `not_approved`) e o fato de a predefinição que espera aprovação também gerar o evento (`not_approved`), para um hook ou plugin poder avisar o dono.
- **O `ot config get` sem caminho** mostra só o que as camadas definiram (sem os padrões); com caminho mostra tudo sob ele. `--json` dá `{path, value, layer, source}`.
- **O evento `config.layer.remount_failed`** em vez de reaproveitar outro: não existe evento de falha do reload da configuração, e o reload em si não é o que falhou (foi a montagem disparada por um bundle), então o evento leva o `bundleId`.
- **O `apply` com `bundles.presets.apply` diferente de `ask`** grava mesmo assim e avisa que a aprovação só importa com `ask`.

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P11: a aprovação no `config.yaml` e a lista `deny`; os limites, o depósito e a ordem; os eventos e o `ot config get`. Registro na N299.

### P12. Edição em dados (D5)

**Arquivos:** `daemon/src/edition.ts` (novo), `locales/` (o nome por chave), `tui/src/app.tsx` (o título), `daemon/src/commands/` (a ajuda e a versão) e o primeiro arranque (os bundles pré-instalados).

**Forma [proposta]:**
- o `edition.yaml` tem `id`, `name`, `short_name`, as cores da marca na TUI, a lista de bundles pré-instalados (caminho ou origem fixa, com hash) e um pedaço de config que entra na camada `edition` do P11;
- os bundles pré-instalados ficam instalados e desligados até o usuário aprovar (`edition.preinstalled.enable`);
- os binários, as pastas de dados e o instalador não mudam nesta fase (D5).

**Aceite:** um `edition.yaml` de teste troca o nome na CLI e na TUI e aplica os padrões; o bundle pré-instalado aparece desligado; uma edição inválida é ignorada com `edition.invalid`.

**Como ficou (P12)** (2026-11-29, horário de São Paulo; o que o plano não fixa é [proposta]):
- **O arquivo.** `daemon/src/edition.ts` (novo) lê o `edition.yaml` e nunca lança: devolve `none`, `off`, `loaded` ou `invalid` (com o motivo). Campos: `id` (minúsculas, dígitos, `-` e `_`), `name` (um texto, ou um texto por idioma: `{ en: ..., pt-BR: ... }`), `short_name` (até 12 caracteres: a marca no cabeçalho da TUI), `colors.primary` e `colors.accent` (`#rrggbb`), `bundles` (até 20, cada um com `origin` e `hash: sha256:<64 hex>`) e `config` (o pedaço da camada `edition` do P11, validado pelo `DaemonConfigSchema`; não pode definir `edition.*`). O schema é estrito: campo desconhecido invalida. [V: `tsc -b`]
- **Onde o arquivo é lido [proposta].** `edition.file: auto` (padrão) procura `OT_EDITION_FILE`, depois `<dados>/edition.yaml`, depois `edition.yaml` ao lado do executável (só no executável único); `off` não procura; qualquer outro valor é o caminho (relativo à pasta de dados). Um arquivo nomeado (variável ou caminho) que não existe é `invalid`; um lugar sem arquivo, que ninguém nomeou, é só "sem edição". `edition.file` é lido do `config.yaml` do usuário e de mais nenhuma camada: a edição não se move sozinha.
- **O nome na CLI e na TUI.** `ot --version` imprime `<nome> (OTheater <versão>)` e `ot --help` abre com `<nome>: uma edição do OTheater.` (chaves `version.withEdition` e `help.edition` em `locales/{en,pt-BR}/cli.json`). O nome vem no idioma da CLI, senão em inglês, senão o primeiro escrito. A CLI passa a marca ao `launchTui`, que a leva ao processo da TUI em `OT_TUI_EDITION` (JSON; a TUI nunca importa o daemon, e a variável nunca é herdada). Na TUI, o título é `<nome> (OTheater)` (chave `app.title_edition` em `locales/*/tui.json`; `layout/edition-context.tsx` e `tui/src/edition.ts`) e o cabeçalho mostra `◆ <short_name>` na cor `colors.primary`, no lugar de `◆ ot`. Sem edição, nada muda.
- **Os padrões.** O `config` do arquivo é a camada `edition` do P11: o `loadLayeredConfig` lê o arquivo e o anunciador diz o fato uma vez só (`edition.loaded` com o estado do pedaço: `applied`, `empty`, `rejected` ou `skipped`; `edition.invalid` com a origem, o motivo e o detalhe, e uma linha de aviso no log). O `loadLayeredConfig` aceita `env` e `execDir` para os testes; a função `edition` que já existia continua valendo e dispensa o arquivo.
- **Os bundles pré-instalados.** `daemon/src/edition-preinstall.ts` (novo): na partida, cada bundle da edição é instalado pelo instalador do P5 com `activate: never`, então fica instalado e **desligado** até o usuário ligar (`ot bundle enable <id>`). `edition.preinstalled.enable`: `ask` (padrão: instala desligado, e ligar é a aprovação) ou `off` (nada). O `hash` fixado no arquivo faz o papel da confirmação de um bundle sem assinatura: um bundle com outro hash não entra (`edition.preinstall_failed`, motivo `hash_mismatch`). `<dados>/edition-state.json` (modo 0600) lembra o que já entrou, por edição, origem e hash: um bundle que o usuário removeu não volta, e uma origem ou hash novos no arquivo são uma entrada nova. Uma falha não é gravada e é tentada de novo na partida seguinte. Um bundle que já está instalado, em outra versão, não é mexido. O `BundleInstaller.install` ganhou a opção `activate`, que troca `bundles.packages.activate` só naquela instalação.
- **Eventos** (depois do P10 e do P13, o catálogo do protocolo passa de 219 para 223 tipos; o registro do daemon fica em 225 com os dois de jogada): `edition.loaded` (`id`, `name`, `shortName`, `source`, `bundles`, `config`), `edition.invalid` (`source`, `reason`: `unreadable`, `not_yaml`, `schema`, `bundle` ou `fragment`; `detail`), `edition.preinstalled` ([proposta]: `editionId`, `bundleId`, `version`, `origin`, `hash`, `enabled: false`) e `edition.preinstall_failed` ([proposta]: `editionId`, `origin`, `reason`: `hash_mismatch`, `install_failed` ou `no_installer`; `detail`). O caminho do arquivo não vai nos eventos.
- **Chaves novas:** `edition.file` e `edition.preinstalled.enable`. A variável `OT_EDITION_FILE` não é chave.
- **Binários, pastas de dados e instalador:** não mudaram (D5).
- **Verificado.** `tsc -b` do repositório inteiro [V]; eslint e prettier nos arquivos tocados [V]; `pnpm verify:docs` [V se o comando acima passou]. Testes escritos, mas **vitest não foi rodado pelo agente (ordem do dono) [N]**: `edition.test.ts` (o carregador: os lugares, a ordem, `off`, os motivos de `invalid`, a origem relativa, o nome por idioma), `edition-config.test.ts` (as chaves, a camada, `OT_EDITION_FILE`, `edition.loaded` e `edition.invalid` uma vez só), `edition-preinstall.test.ts` (com um `BundleInstaller` de verdade: o bundle entra desligado, o evento, o estado, sem reinstalar, `hash_mismatch`, origem ilegível, `no_installer`, `off`), `cli-edition.test.ts` (`--version`, `--help`, a marca ao `launchTui`), `tui/src/edition.test.tsx` (a leitura da marca, a variável, o título e o cabeçalho) e `protocol/src/edition-events.test.ts`. Não houve rodada com o daemon real, nem bundle de um repositório git de verdade, nem a TUI num terminal de verdade [N].

**Escolhas que não estavam no plano, todas [proposta]:**
- **Onde a edição mora:** `edition.file` com `auto`, `off` ou um caminho, e a variável `OT_EDITION_FILE`, na ordem variável, pasta de dados, ao lado do executável.
- **`edition.preinstalled.enable` só com `ask` e `off`:** o bundle entra desligado, e ligá-lo é a aprovação; não há modo que ligue sozinho.
- **O hash fixado faz o papel da confirmação** do bundle sem assinatura; a origem é uma pasta (relativa ao arquivo) ou `git:<url>#<ref>` com o ref escrito, nunca `npm:`.
- **O `edition-state.json`**, para um bundle removido não voltar; um bundle que falhou é tentado de novo na partida seguinte; um bundle já instalado não é mexido.
- **O nome** como texto ou como texto por idioma dentro do `edition.yaml`, e não como chave de `locales`: a edição é só dados, e o arquivo não mexe nos catálogos do produto. O que `locales/` traz é o molde (`app.title_edition`, `version.withEdition`, `help.edition`).
- **`short_name` e `colors.primary` no cabeçalho** da TUI; `colors.accent` é lido e levado à TUI, mas ainda sem uso na tela.
- **`OT_TUI_EDITION`** (JSON) leva a marca da CLI à TUI, que nunca importa o daemon.
- **Os quatro eventos**, os nomes dos campos e os motivos; `edition.invalid` carrega o motivo e o detalhe, nunca o caminho do arquivo.
- **O `config` do arquivo não define `edition.*`:** a edição não se move nem se desliga sozinha.

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P12: o arquivo e as chaves (`edition.file` com `auto`, `off` ou um caminho, mais o `OT_EDITION_FILE`; a busca na variável, na pasta de dados e ao lado do executável; `edition.preinstalled.enable` com `ask` ou `off`; o config da edição sem `edition.*`); a pré-instalação (o bundle entra instalado e desligado e ligar é a aprovação; o hash fixado no arquivo faz o papel da confirmação; a origem pasta ou `git:<url>#<ref>`, nunca npm; o `edition-state.json` impede a volta de um bundle removido); o nome por idioma no `edition.yaml`, o `short_name` e o `colors.primary` no cabeçalho da TUI, o `OT_TUI_EDITION` e os eventos `edition.*` sem caminhos. Registro na N343.

### P13. O MCP conforme o P1

**Arquivos:** `daemon/src/mcp/` e `daemon/src/collab/` (o `ask_director`), conforme o resultado do P1.

**Forma [proposta]:** depende do P1, e o escopo vai ao dono antes de começar.
- se as skills passarem nos três clientes: os prompts de papel do bundle podem ir como skill (`mcp.skills: role_prompts`), com o digest reaproveitado da aprovação do bundle;
- se as tasks passarem: o `ask_director` e o `call_tool` longo viram tasks (`mcp.long_calls: task` ou `auto`), com o `taskId` no snapshot e o `input_required` levado à aprovação do Produtor;
- se nada passar: o passo só registra a chave `mcp.long_calls` com o modo `block` e fecha.

**Aceite:** o que entrar é testado com o `fake-agent` (que ganha o suporte necessário); o que não entrar fica registrado na N336.

**Como ficou (P13)** (2026-11-29, horário de São Paulo; o que o plano não fixa é [proposta]). Escopo decidido pelo dono em 2026-11-29 (N336, respostas ao P1): `mcp.skills: off | role_prompts`, `mcp.long_calls: block | task | auto` e a elicitation dos plugins pela fila do Produtor.
- **`mcp.long_calls`** (`daemon/src/mcp/server.ts`, `mcp/tasks.ts`). `block` (padrão) não muda nada: com o livro de tasks vazio o servidor nem lê o corpo da requisição. `task`: o `ask_director` e as ferramentas de plugin (o `call_tool` longo) viram tasks da extensão `io.modelcontextprotocol/tasks`; `auto`: só quando o `_meta["io.modelcontextprotocol/clientCapabilities"].extensions` da própria chamada declara a extensão. O `@modelcontextprotocol/server` 2.4.0 não tem tasks no servidor, então o `FrameworkMcpServer` intercepta no HTTP: responde `tools/call` das ferramentas longas, `tasks/get`, `tasks/update` e `tasks/cancel`, e deixa o resto para o SDK. O formato é o que o spike (P1) viu; o texto normativo da extensão não foi lido [N]. `tools/call` devolve `{resultType:'task', taskId, status, ttlMs, pollIntervalMs}`, o `tasks/get` devolve `{resultType:'complete', ...}` com `result`, `inputRequests` ou `error`, e uma task desconhecida (ou de outra concessão) dá `-32602`. Estados: `working`, `input_required`, `completed`, `failed`, `cancelled`.
- **O `taskId` no snapshot** é o do livro de tasks (`McpTaskBook`, em memória, preso à concessão que a criou): o `tasks/get` e os eventos o trazem. Revogar a concessão (o ataque acabou) cancela as tasks dela e aborta a espera do `ask_director`. Uma task que passa de `mcp.task.ttl` (padrão `1h`) é abortada, termina `failed` no fio e `expired` no evento, e é esquecida.
- **`input_required` vai ao Produtor.** Enquanto o cartão de aprovação de uma ferramenta de plugin está aberto, ou o plugin pergunta algo (elicitation), a task fica `input_required` com `inputRequests: {}`; o cliente não tem o que responder, e `tasks/update` nesse estado é `-32602`. A resposta vem pela fila de aprovação do Produtor, e a task volta a `working`.
- **A elicitation do plugin pela fila do Produtor** (`plugins/elicitation.ts`, `PluginElicitations`; `mcp.elicitation: off | producer`). Com `producer`, o `elicitation/create` do plugin vira um cartão na fila do projeto (Permitir ou Negar), e o plugin recebe `accept`, `decline` ou `cancel`. Um formulário com campos obrigatórios é recusado sem cartão (`unsupported`): um sim ou um não não o preenche. Um pedido `url` pede só o consentimento, e o OTheater não abre a URL. O evento nunca leva o texto da pergunta.
- **`mcp.skills: role_prompts`.** O OTheater põe no prompt do papel o texto do prompt do bundle, e o cliente não carrega skill nenhuma sozinho (o P1 mediu que nenhum chama `skills/list`). O digest é o da aprovação do bundle, reaproveitado: com `role_prompts` o texto lido é conferido contra o `sha256` guardado, e um texto que não bate fica de fora do prompt (cai na camada seguinte) e gera `mcp.skills.digest_mismatch`. Com `off` (padrão) vale o comportamento do P4, sem conferência.
- **O `fake-agent`** (`packages/fake-agent`): o `McpClient` ganhou a opção `tasks` (declara a extensão no `_meta` de `tools/call`, sonda o `tasks/get` até o fim e entrega o resultado como uma chamada normal) e os métodos `startTask`, `getTask`, `updateTask`, `cancelTask` e `awaitTask`; o script `mcp-call` aceita `"tasks": true`.
- **Eventos** (depois do P10, o catálogo do protocolo passa de 214 para 219 tipos; o registro do daemon, de 216 para 221): `mcp.task.started` (`taskId`, `tool`, `source: framework|plugin`, `mode: task|auto`, ids da jogada), `mcp.task.input_required` (`taskId`, `tool`, `reason: approval|elicitation`), `mcp.task.finished` (`taskId`, `tool`, `status: completed|failed|cancelled|expired`, `durationMs`), `mcp.elicitation.answered` (`plugin`, `outcome`, `reason`; [proposta]) e `mcp.skills.digest_mismatch` (`bundle`, `role`, `expected`, `actual`; [proposta]). Nenhum leva texto de pergunta, de resposta, argumento ou prompt. Cada um vai também ao log.
- **Chaves novas:** `mcp.long_calls` (`block`, `task`, `auto`; padrão `block`), `mcp.skills` (`off`, `role_prompts`; padrão `off`), `mcp.elicitation` (`off`, `producer`; padrão `off`; [proposta]), `mcp.task.ttl` (padrão `1h`) e `mcp.task.poll_interval` (padrão `2s`) ([proposta]).
- **Verificado.** `tsc -b` do repositório inteiro [V]; eslint e prettier nos arquivos tocados [V]; `pnpm verify:docs` [V]. Testes escritos, mas **vitest não foi rodado pelo agente (ordem do dono) [N]**: `mcp/tasks.test.ts` (o livro de tasks), `mcp/long-calls-server.test.ts` (o servidor HTTP em `block`, `task` e `auto`, o cancelamento, o `input_required` do cartão e da elicitation, a revogação e o ttl), `plugins/elicitation.test.ts`, `protocol/src/mcp-events.test.ts`, `prompts-layers.test.ts` (o digest do `role_prompts`), `config.test.ts` e `fake-agent/src/mcp-scripts.test.ts` (o cliente com tasks contra um servidor de mentira). Não houve rodada com um cliente real (Claude Code, Codex ou OpenCode) [N]; o P1 mediu que nenhum deles declara a extensão na chamada, então hoje `task` e `auto` só se exercitam com o `fake-agent`.

**Escolhas que não estavam no plano, todas [proposta]:**
- **"Skills" é lido como a conferência do digest dos prompts de papel do bundle.** O bundle não tem um conceito de skill além do prompt de papel, então `role_prompts` põe o texto do prompt no papel e confere o digest da aprovação; o servidor MCP não serve skills.
- **"O `taskId` no snapshot" é o snapshot do livro de tasks** (o `tasks/get` e os eventos), e não o snapshot XState da jogada.
- **"`call_tool` longo" são as chamadas de ferramentas de plugin pelo MCP.** O `ask_director` é a única ferramenta do OTheater que vira task; o `ask_producer` não vira.
- **Uma task cujo resultado tem `isError` termina `completed`** (a ferramenta respondeu); só uma exceção da execução é `failed`, e a mensagem nunca carrega o erro.
- **O `tasks/update` em `input_required` é `-32602`**, porque quem responde é o Produtor.
- **As tasks ficam em memória**, presas à concessão: um cliente só as consulta enquanto a concessão vive, e um reinício do daemon as perde.
- **O `mcp.elicitation`** como chave com os modos `off` e `producer`, porque todo padrão novo é uma chave; `off` mantém o comportamento de antes.
- **`mcp.task.ttl` e `mcp.task.poll_interval`** como chaves, com `1h` e `2s`.
- **Os eventos `mcp.elicitation.answered` e `mcp.skills.digest_mismatch`** além dos três do plano, porque são situações que só iriam ao log.
- **Limites conhecidos:** o cartão de uma task cancelada não é retirado da fila do Produtor; o digest do `role_prompts` é conferido na leitura do texto guardado, e não relendo o arquivo do bundle.

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P13: a leitura do escopo (as skills como a conferência do digest do prompt de papel do bundle, o `taskId` do livro de tasks, só o `ask_director` e as ferramentas de plugin como task); a semântica das tasks (o resultado com `isError` termina `completed` e só a exceção dá `failed`; o `tasks/update` em `input_required` dá `-32602`; as tasks em memória, presas à concessão); as chaves `mcp.elicitation` (`off` ou `producer`), `mcp.task.ttl` e `mcp.task.poll_interval`, os eventos `mcp.elicitation.answered` e `mcp.skills.digest_mismatch` e o texto do cartão ainda em inglês. Registro na N336.

### P14. TUI dos bundles

**Arquivos:** `tui/src/bundles/` (novo), a aba ou a tela de extensões da TUI, `packages/client` (as chamadas da API do P5) e os `locales`.

**Forma [proposta]:** a lista dos bundles com versão, origem, assinatura e estado; instalar com a prévia completa e a aprovação; ligar e desligar por projeto; atualizar com a prévia do que mudou; remover. Os testes num terminal real reaproveitam o `@microsoft/tui-test` (N320).

**Aceite:** instalar, ligar, atualizar e remover pela TUI com o `fake-agent`, num teste de terminal real.

**Como ficou (P14)** (2026-11-29, horário de São Paulo; o que o plano não fixa é [proposta]):
- **A aba.** `packages/tui/src/bundles/` (novo): `api.ts` (as chamadas, sobre o `ApiClient`), `model.ts` (as linhas puras: a prévia, o que mudou, o estado por projeto), `bundles-tab.tsx` (a aba) e `index.ts`. A aba `bundles` (F8, ordem 90) está no registro de interface do `packages/client` (`keys.ts`, `default-registry.ts`) e em `layout/tab-content.ts`. Ela segue as abas Plugins e Workflows: a lista com versão, origem (`pasta` ou `git`), assinatura e estado, e abaixo os detalhes do que está sob o cursor. [V: `tsc -b`]
- **Instalar** (`I`): a origem é digitada numa linha que toma o teclado; o Enter chama `POST /v1/bundles/install` sem `approvedHash`, só para a prévia, e a tela mostra a prévia inteira (assinatura, o que ele pode fazer, as permissões novas, as seções e os itens). Aprovar reenvia o mesmo pedido com o `hash` da prévia; se o conteúdo mudou entre a prévia e a aprovação o daemon responde 409 e a tela diz isso. Nada é salvo antes da aprovação. A API do `packages/client` já tinha as chamadas do P5 (`listBundles`, `installBundle`, `removeBundle`, `enableBundle`, `disableBundle`); não faltou nenhuma. [V: lido]
- **Atualizar** (`U`): lê de novo a origem gravada (o caminho ou `git:<url>#<ref>`) e mostra o que mudou, seção por seção (o que entra, o que sai, o que fica) e as permissões novas; mesma versão e mesmo conteúdo diz que nada muda.
- **Ligar e desligar.** Por projeto (`E`, `D`): liga ou desliga, no projeto escolhido na barra lateral, os plugins que o bundle trouxe, pelas rotas de plugins (a aprovação mostra o que cada um pede e usa o `currentManifestHash`). O bundle inteiro (`O`, `F`) liga e desliga pelas rotas de bundle e vale para todos os projetos. [V: lido nas rotas]
- **Remover** (`X`): confirma com `y/n`; o daemon recusa (409) enquanto o bundle está ligado, e a tela mostra a falha.
- **Aprovação.** Enter, quando a prévia está pronta e sem aviso; a letra de sim digitada (`y` em inglês, `s` em português) quando o daemon pede confirmação (`unsigned` ou `new_permissions`); nenhuma tecla quando o bundle foi recusado (só Esc). O que é vindo do bundle passa por `safeText` (nenhum escape ou controle chega ao terminal).
- **A origem dos papéis** na tela de Executores já estava no P3 (`[origem]` ao lado do papel); o P14 não mexeu nela.
- **Atualização por evento:** a aba lê de novo em `bundle.*` e `plugin.installed|removed|enabled|disabled` (não há evento de ligar e desligar o bundle; a aba que o fez já lê de novo ao terminar).
- **Eventos novos:** nenhum. **Chaves de configuração novas:** nenhuma. Chaves de tradução: `tabs.bundles`, `groups.bundles`, `actions.bundles.*` e `bundles.*`, em `en` e `pt-BR`.
- **Testes escritos, vitest não rodado pelo agente (ordem do dono) [N]:** `model.test.ts` (as linhas puras, o texto hostil), `bundles-tab.test.tsx` (a aba sobre uma API falsa: lista, instalar com `y` e com Enter, recusado, rolagem, 409, atualizar, ligar e desligar por projeto e inteiro, remover, evento, texto hostil), `bundles-tab.integration.test.tsx` (um daemon real no processo, em `en` e `pt-BR`: instalar um bundle local sem assinatura, desligar, ligar, atualizar e remover), `no-bundle-code.test.ts` (a aba não carrega nem executa código) e `bundles.terminal.e2e.test.ts` (terminal real com o `fake-agent`: o mesmo caminho, e confere pelo cliente e pelos eventos `bundle.*`). O e2e foi incluído na lista do job `tui-terminal` da CI. [V: tsc, eslint, prettier]
- **Não verificado [N]:** nenhuma rodada manual da TUI (o visual, as cores, a rolagem da prévia num terminal real), nenhum teste com um bundle assinado nem com um bundle `git:`, e nenhum teste da ligação por projeto contra um bundle com plugins num daemon real (só sobre a API falsa).

**Escolhas que não estavam no plano, todas [proposta]:**
- **O diretório** `packages/tui/src/bundles/` (o plano diz `tui/src/bundles/`) e a aba própria `bundles` em F8, em vez de uma tela dentro de Plugins.
- **As teclas**, letras soltas como nas abas Plugins e Workflows: `K`/`J` andam, `I` instala, `U` atualiza, `E`/`D` plugins no projeto, `O`/`F` o bundle inteiro, `X` remove, `R` lê de novo. Nenhuma está na paleta.
- **Ligar por projeto é dos plugins do bundle**, e o bundle inteiro liga e desliga para todos os projetos: a API não liga um bundle por projeto, só os plugins. A aba mostra os dois, com teclas diferentes.
- **A regra da aprovação** (Enter, a letra digitada ou nenhuma), para que um aviso de segurança nunca seja aprovado por um Enter distraído.
- **As permissões vêm antes das listas de itens** na prévia, e a prévia rola; cada seção mostra até 8 itens e diz quantos faltam.
- **A atualização lê a origem gravada** em vez de pedir de novo (um bundle de pasta lê a pasta, um `git:` lê a mesma `ref`).
- **A chave de idempotência** de cada comando é nova por chamada (`randomUUID`), como nas outras abas.
- **Sem evento e sem chave de configuração novos:** o que a aba faz já gera os eventos `bundle.*` e `plugin.*` do daemon.

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P14: a pasta `tui/src/bundles/`, a aba própria F8 e as teclas soltas (K/J, I, U, E/D, O/F, X e R); o ligar por projeto nos plugins do bundle e o bundle inteiro para todos, com a aprovação por Enter na prévia limpa, y/s quando o daemon pede e nenhuma tecla na recusa; as permissões antes das listas, a prévia que rola com até 8 itens por seção, a atualização pela origem gravada, a idempotência por comando e a releitura em `bundle.*` e `plugin.*`. Registro na N299.

### P15. Workflow `bundle-author` (D13, N351)

**Arquivos:** `daemon/src/commands/bundle.ts` (`new` e `validate`), `daemon/src/bundles/validate.ts` (o mesmo validador do instalador, exposto), `workflows/src/step-types.ts` (o tipo de passo `validate_bundle`), `daemon/src/workflows/builtin/bundle-author.yaml` (novo) e um guia curto em `docs/` **[proposta]**.

**Forma [proposta]:**
- `ot bundle new <pasta>` cria o esqueleto (o `bundle.yaml`, as pastas das seções e, se pedido, um servidor MCP mínimo em TypeScript com o `@otheater/sdk`);
- `ot bundle validate <pasta>` roda o validador do instalador e mostra a prévia de permissões, sem instalar;
- o workflow `bundle-author`: um passo `agent` reúne o pedido (o domínio, os papéis, as ferramentas); outro escreve os dados e, se `bundle_author.generate_plugin_code` estiver ligado, o código do plugin; o `validate_bundle` confere; a simulação roda com o `fake-agent`; a aprovação vem antes da entrega;
- a entrega segue `bundle_author.delivery`: `folder` grava em `bundle_author.output_dir`; `pr` abre um PR no repositório do bundle, com aprovação antes do push;
- o workflow nunca instala nem assina o que gerou: a instalação passa pela prévia e pela aprovação normais, e um bundle sem assinatura segue `bundles.packages.unsigned`.

**Aceite:** com o `fake-agent`, o workflow gera um bundle válido com um plugin; um bundle inválido gerado volta com `bundle.draft.invalid` e o motivo; nada é instalado.

**Como ficou (P15)** (2026-11-29, horário de São Paulo; o que o plano não fixa é [proposta]). O guia está em [docs/29](29-GUIA-DO-BUNDLE-AUTHOR.md).
- **`ot bundle new <pasta>`** (`commands/bundle-new.ts`, local, sem daemon): cria o `bundle.yaml` (versão `0.1.0`, sem assinatura), as pastas das seções e um `docs/README.md` para o esqueleto já passar no `validate`. Com `--plugin`, também `plugins/<id>/` com `plugin.yaml`, `package.json` (com o `@otheater/sdk`), `tsconfig.json` e `src/server.ts` (uma ferramenta, com `servePlugin`). Recusa uma pasta que não está vazia e não grava nada. As opções novas são `--id` e `--plugin`.
- **`ot bundle validate <pasta>`**: chama a rota nova `POST /v1/bundles/validate` (`{path}`), que roda o mesmo validador do instalador (`bundles/validate.ts`, extraído do `install.ts`, que passou a usá-lo; `BundleInstaller.validate`) e mostra seções, itens, permissões e hash. Sai com 1 se o bundle não vale e termina dizendo que nada foi instalado nem assinado. O cliente ganhou `validateBundle`.
- **`validate_bundle` e `deliver_bundle`** (`workflows/src/step-types.ts`, `daemon/src/workflows/steps/bundle-author.ts`). O `validate_bundle` sela o rascunho numa pasta temporária (`bundles/draft.ts`: o agente entrega arquivos `{path, content}` e o daemon escreve o `bundle.yaml` com os hashes), valida e devolve `valid` e o hash aprovado; um rascunho inválido não falha o passo, devolve `valid: false` e gera `bundle.draft.invalid`. O `deliver_bundle` confere de novo o rascunho e o hash, e conta como escrita pública `push`, então o validador do motor exige uma `approval` antes dele.
- **O workflow `bundle-author`** (`definitions/bundle-author.yaml`, embutido em `ready-yaml.ts`, instalado na subida como os outros prontos, sem gatilho): `gather` (`agent`, Diretor) → `draft` (`agent`, autor) → `validate` (`validate_bundle`) → `ask` (`approval`) → `deliver` (`deliver_bundle`). A definição passa pelo `validateWorkflowYaml` sem erro e sem aviso [V].
- **Entrega.** `folder` grava em `<output_dir>/<id>-<versão>/` (recusa uma pasta que já existe). `pr` faz a branch `bundle-author/<id>-<versão>` e o commit num `git worktree` temporário (o checkout do usuário não é tocado; o worktree sai no fim), com os arquivos em `bundles/<id>-<versão>/`; depois o `pushRef` e o `openPullRequest` (rascunho) pelo diário de efeitos, com a verificação da entrega. Nunca instala e nunca assina.
- **Eventos** (depois do P7, do P12 e do P13, o catálogo do protocolo passa de 224 para 226 tipos; o registro do daemon, de 226 para 228): `bundle.draft.created` (`bundleId`, `version`, `delivery: folder|pr`, `location`, `files`, `plugin`, `hash`) e `bundle.draft.invalid` (`bundleId` e `version` ou nulos, `reason`, `path`, `detail`). Nenhum leva o conteúdo dos arquivos. Cada um vai também ao log.
- **Chaves novas:** `bundle_author.delivery` (`folder`, `pr`; padrão `folder`), `bundle_author.generate_plugin_code` (`on`, `off`; padrão `on`; [proposta]) e `bundle_author.output_dir` (`auto` = `<data>/bundle-drafts`, ou uma pasta; no modo `pr`, `auto` é `bundles/` dentro do repositório; [proposta]).
- **Verificado.** `tsc -b` do repositório inteiro [V]; eslint e prettier nos arquivos tocados [V]; `pnpm api:catalog` e `pnpm verify:docs` [V]. Testes escritos, mas **vitest não foi rodado pelo agente (ordem do dono) [N]**: `bundles/draft.test.ts`, `bundles/validate.test.ts`, `commands/bundle-new.test.ts`, `workflows/definitions/bundle-author.e2e.test.ts` (folder e pr, `Deny`, rascunhos inválidos, a simulação com o `fake-agent`, nada instalado), `api/routes/bundles.test.ts`, `config.test.ts`, `commands/bundle.test.ts` e as contagens de `events.test.ts`, `event-registry.test.ts` e `registries.test.ts`. Não houve rodada com um cliente real [N]; o git dos testes é um repositório local numa pasta temporária e o host de código é o `FakeCodeHost`.

**Escolhas que não estavam no plano, todas [proposta]:**
- **O agente entrega arquivos `{path, content}` e o daemon sela o `bundle.yaml`.** O agente nunca calcula hash nem escreve o manifesto; um `bundle.yaml` entre os arquivos é recusado.
- **O `validate_bundle` devolve `valid: false` em vez de falhar o passo**, para o workflow poder mostrar o motivo ao Produtor; o motivo `draft_files` (lista vazia, caminho que sai da pasta, `bundle.yaml` entre os arquivos, ou plugin com `generate_plugin_code: off`) é novo, além dos do `bundle.rejected`.
- **O `deliver_bundle` como tipo de passo próprio**, com `publicWrites: ['push']`, que re-valida o rascunho e confere o `expected_hash` aprovado antes de gravar.
- **O PR é feito num `git worktree` temporário**, com a branch `bundle-author/<id>-<versão>` e o PR em rascunho; uma branch que já existe é recusada.
- **A rota `POST /v1/bundles/validate`** e o método `validateBundle` do cliente (o plano só fala do comando).
- **`ot bundle new` é local** e escreve um `docs/README.md` para o esqueleto passar no `validate`; as opções `--id` e `--plugin`.
- **`--plugin` cria um plugin de uma ferramenta**, em TypeScript com o `servePlugin` do SDK; o código não é compilado nem testado pelo comando.
- **O workflow não tem gatilho**; roda quando alguém o inicia. Os papéis são o Diretor (`gather`) e um papel autor (`draft`).
- **As chaves `bundle_author.generate_plugin_code` e `bundle_author.output_dir`** (o plano só nomeia as duas, sem os modos) e os dois eventos com os campos acima.
- **Limites conhecidos:** o `validate_bundle` confere o bundle (manifesto, seções, hashes, permissões), não compila nem roda o TypeScript do plugin; o modo `pr` empurra para o remoto do repositório do projeto e não cria repositório.

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P15: o rascunho e a validação (o agente entrega arquivos `{path, content}` e o daemon sela o `bundle.yaml`; o `validate_bundle` devolve `valid: false` com o evento em vez de falhar o passo, com o motivo novo `draft_files`; a rota `POST /v1/bundles/validate` e o `validateBundle` do cliente); a entrega (o `deliver_bundle` como tipo de passo próprio, escrita pública `push` com aprovação antes, que revalida e confere o hash; o modo `pr` num `git worktree` temporário, na branch `bundle-author/<id>-<versão>`, com o PR em rascunho); o `ot bundle new` local com `--id` e `--plugin`, o workflow sem gatilho com o Diretor e o autor, as chaves `bundle_author.generate_plugin_code` e `bundle_author.output_dir` e os eventos `bundle.draft.*` sem o conteúdo. Registro na N351.

### P16. Bundle de exemplo `tech-docs` (D8)

**Arquivos:** `examples/bundles/tech-docs/` (novo) e os testes de aceite.

**Conteúdo [proposta]:**
- os papéis `tech-docs/writer` (`extends: actor`) e `tech-docs/diagrammer` (sem `extends`, teto `read`, com uma ferramenta de plugin);
- os prompts dos dois;
- uma pasta de documentos (um guia de estilo e um glossário);
- o modelo de cenário "documentar um módulo", sobre o tipo `task`, com a entrega `applied_change`;
- uma predefinição (os limites de uma peça curta);
- um workflow `publish-docs`;
- um plugin MCP falso, embutido, que publica num servidor local e sabe desfazer, com dois alvos.

O mesmo bundle é gerado pelo `bundle-author` (P15) num teste com o `fake-agent`, e o resultado é conferido contra o escrito à mão.

**Aceite:** é o insumo do P17.

**Como ficou (P16)** (2026-11-29, horário de São Paulo; branch `fase11c/p16-tech-docs`; o que o plano não fixa é [proposta]). **[V]** é conferido aqui: `tsc -b` do repositório inteiro, eslint e prettier nos arquivos tocados e `pnpm verify:docs`; o plugin foi exercido à mão, em processo e por stdio real, com scripts descartáveis. **[N]** não foi confirmado: nenhum teste do vitest rodou localmente (ordem do dono: o agente de código não roda vitest), então os três aceites e os testes do plugin dependem da CI; a CI leve (Agent CI, run 46264064092, commit `fea396a1`) passou; as formas das respostas da API no teste (a) foram escritas a partir da leitura do código.
- **O bundle** está em `examples/bundles/tech-docs/` (`bundle.yaml` com as sete seções, `manifest_version: 1`, sem `requires`):
  - `roles/writer.yaml` (`extends: actor`) e `roles/diagrammer.yaml` (sem `extends`, teto `read`, uma ferramenta de plugin) e os dois prompts em `prompts/`;
  - `docs/style-guide.md` e `docs/glossary.md`, com título, etiquetas e papéis no manifesto;
  - `scenarios/document-module.yaml` (base `task`, entrega `applied_change`, campos `name` e `target`, este com padrão `staging` e gravado em `plugins.docs_publish.target`);
  - `presets/short-piece.yaml` (limites de uma peça curta, sobre `economical`);
  - `workflows/publish-docs.yaml` (`write` com `agent`, `ask` com `approval`, `publish` com `call_tool`);
  - o plugin embutido `plugins/docs_publish/`.
- **O plugin `docs_publish`** usa o `servePlugin` do `@otheater/sdk` (nenhuma dependência nova) e fala só com um servidor HTTP na máquina local (o cliente recusa uma URL que não seja de loopback). Quatro ferramentas: `list_pages` e `check_diagram` (leitura), `publish_doc` (`delivery: apply`) e `unpublish_doc` (`delivery: undo`), as duas últimas `external_write` com `requires_producer_approval`. Dois alvos (P7), `staging` e `production`, cada um com `DOCS_SERVER_URL` e `DOCS_SERVER_TOKEN` guardados à parte no cofre; o cenário escolhe o alvo. Emite `page_published` e `page_unpublished`. O servidor falso dos testes (`fake-docs-server.test-support.ts`) guarda as páginas na memória e recusa o token errado.
- **Os três aceites** (escritos, não rodados [N]):
  - (a) `packages/daemon/src/api/tech-docs-bundle.e2e.test.ts`: o bundle escrito à mão passa pelo validador (`POST /v1/bundles/validate`) e instala pela API de um daemon de teste (`fake-agent`, cofre em memória), com a prévia mostrando roles, prompts, docs, scenarios, presets, workflows e plugins; um teste à parte confere que o `sha256` de cada arquivo do manifesto é o dos bytes em disco (o manifesto não desvia);
  - (b) `packages/daemon/src/workflows/definitions/tech-docs-author.e2e.test.ts`: o `bundle-author` (P15) com o `fake-agent` entrega o mesmo bundle, e ele é conferido contra o escrito à mão; para isso o `makeAuthorRig` ganhou a opção `allSections`, que liga as seções que faltavam (papéis, prompts e cenários) como o daemon faz, desligada por padrão para não mexer nos testes do P15;
  - (c) `examples/bundles/tech-docs/plugins/docs_publish/src/plugin.test.ts` e `conformance.test.ts`: publica e desfaz no servidor falso, nos dois alvos, com 404, 401, segredo ausente, URL fora do loopback e `slug` inválido; a suíte de conformidade do SDK e dois testes por stdio real (nunca vaza o token).
- **Sem eventos novos e sem chaves de configuração novas.** `docs/reference` não mudou.

**Limites encontrados, sem mudar o motor [N], com a proposta de cada um:**
- **Uma ferramenta de plugin e o papel `agent` de um workflow não podem citar um papel do próprio bundle na primeira instalação**, porque o instalador prepara todas as seções antes de gravar e a ferramenta e o workflow são conferidos contra o registro ativo, onde o `tech-docs/writer` ainda não está. Por isso as ferramentas do plugin têm `roles: []` e o workflow usa `actor`. Proposta: as seções `plugins` e `workflows` aceitarem `<bundle>/<papel>` do mesmo bundle.
- **Não há como criar um cenário a partir de um modelo `task` ainda, nem quem grave a declaração `applied_change` a partir de um workflow.** O workflow publica por `call_tool` depois de uma aprovação, então não há recibo nem desfazer pela camada de entrega; o teste (a) só valida, instala e lista. Proposta: o P17 decidir se o exemplo deve ser ligado à camada de entrega.
- **Um plugin embutido não roda fora do monorepo**, porque depende do `@otheater/sdk` (privado) e de `workspace:*`. Proposta: empacotar o servidor com o esbuild, ou publicar o SDK (publicação é decisão do dono).
- **O `sealDraft` não escreve metadados dos documentos nem `requires`**, então o `bundle.yaml` gerado pelo `bundle-author` difere do escrito à mão nesses campos. Proposta: o agente poder entregar os metadados e o daemon gravá-los.

**Escolhas que não estavam no plano, todas [proposta]:**
- **O glob `examples/bundles/*/plugins/*` no `pnpm-workspace.yaml`**, o importador novo no `pnpm-lock.yaml` e a referência na raiz do `tsconfig.json`, para o plugin ser compilado e testado como o `examples/plugin-notes`.
- **O id `docs_publish`** (a regra das chaves de configuração não aceita `-`) e o comando `node src/server.ts`, com imports `.ts` (o Node 24 roda TypeScript) e `rewriteRelativeImportExtensions` no `tsconfig.src.json`.
- **O cliente só fala com loopback**; qualquer outra URL é um erro, para o exemplo nunca tocar a rede.
- **A ferramenta `check_diagram`** (só leitura, confere o cabeçalho e no máximo 12 nós) para o `diagrammer` ter uma ferramenta de plugin sem poder publicar; quem publica é a etapa do workflow depois da aprovação.
- **`roles: []` nas ferramentas e `actor` no workflow**, pelo primeiro limite acima.
- **O manifesto lista só os arquivos de execução do plugin** (`plugin.yaml`, `package.json` e três de `src/`); os testes, os `tsconfig` e o servidor falso não vão no bundle.
- **O padrão `staging` do alvo e a predefinição sobre `economical`**, com os limites da peça curta (`plan_reviews: 1`, `critic_rejections: 1`, `attempts_per_demand: 2`, `demand_timeout: 20m`, `turn_timeout: 10m`).
- **Os documentos com `roles: [writer, diagrammer]`** e sem `requires` no manifesto.
- **A forma da comparação do teste (b):** os arquivos são idênticos byte a byte, cada seção lista os mesmos caminhos com o mesmo `sha256`, e o instalador mostra a mesma prévia (itens por seção e permissões); o `bundle.yaml` em si não é comparado, pelo quarto limite.
- **O teste (a) fica em `packages/daemon/src/api/`**, onde estão os outros e2e da API, com o teste de desvio do manifesto.

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P16: a estrutura do plugin (o glob `examples/bundles/*/plugins/*` no workspace, com o importer no lockfile e a referência no `tsconfig`; o id `docs_publish` rodado por `node src/server.ts`; o cliente só em loopback; a ferramenta `check_diagram` só de leitura, com no máximo 12 nós; o manifesto só com os arquivos de runtime); o conteúdo do bundle (as ferramentas do plugin com `roles: []` e o workflow usando `actor`; o alvo padrão `staging`; o preset sobre o `economical`; os documentos com `roles: [writer, diagrammer]` e sem `requires`); e a forma dos testes (o teste (b) compara os arquivos byte a byte, os caminhos e o sha256 por seção e a prévia do instalador, não o `bundle.yaml`; o teste (a) em `daemon/src/api`, mais o teste de deriva do manifesto). Os limites [N] do P16 ficam como pendências. Registro na N346.

### P16b. A entrega `applied_change` a partir do workflow (critério 4a)

**Arquivos:** `packages/workflows/src/step-types.ts`, `packages/daemon/src/workflows/steps/applied-change.ts` (novo), `compose.ts`, `simulation/runners.ts`, `daemon.ts`, `plugins/targets.ts`, `examples/bundles/tech-docs/` e os testes.

**Decisão do dono (2026-11-29):** fechar o 4a com código. O modelo de cenário `tech-docs/document-module` passa a `base: project` (volta a `task` com a Fase 9b); o `task` **não** vira criável.

**Como ficou (P16b)** (2026-11-29, horário de São Paulo; branch `fase11c/p16b-entrega-applied-change`; o que o plano não fixa é [proposta]). **[V]** é conferido aqui: `tsc -b` do repositório inteiro, eslint e prettier nos arquivos tocados. **[N]** não foi confirmado: nenhum teste do vitest rodou localmente (ordem do dono), então os testes novos e o aceite dependem da CI; o e2e depende do `packages/sdk` compilado e do plugin subir com `node src/server.ts`.
- **O desenho: o passo `deliver` com `mode: applied_change`.** O tipo `deliver` (que já existia no catálogo de passos) ganha os parâmetros `plugin`, `tool`, `undo_tool`, `target` e `args`. O executor genérico novo monta a declaração e chama o `AppliedChangeService.apply` direto: **um só caminho** (a mesma checagem de ferramenta e permissões, a mesma pergunta ao Produtor, o mesmo recibo no diário de efeitos, os mesmos eventos `delivery.*` e o mesmo desfazer pela rota `/v1/scenarios/:id/applied-changes/:receiptId/undo`). Não há segunda aprovação nem segundo recibo. A `playId` da declaração é o `runId`, e a chave do efeito é `applied_change:<cenário>:<runId>:<alvo>`. A saída do passo é `outcome` (`delivered` ou `failed`), `receipt`, `target`, `external_id` e `reason`; uma recusa vira saída, para uma aresta decidir. Os outros modos (`pr`, `merge` etc.) falham com `deliver_mode_unsupported`: a entrega por git continua da peça.
- **O alvo:** `target` do nó, senão o do cenário (`plugins.<id>.target` da configuração do cenário, pelo `scenarioPluginTarget`), senão o padrão do plugin. O `daemon.ts` liga o serviço depois (porta tardia, como as outras) e expõe `workflowRuntime` no `DaemonHandle` para os testes iniciarem uma execução.
- **O bundle:** o workflow `publish-docs` troca `approval` + `call_tool` por um `deliver` (`mode: applied_change`, `plugin: docs_publish`, `tool: publish_doc`, `undo_tool: unpublish_doc`), a aprovação passa a ser a do serviço; o cenário passa a `base: project`; o `bundle.yaml` com os `sha256` novos.
- **Os testes (escritos, não rodados [N]):** `steps/applied-change.test.ts` (o passo e a porta tardia), `routes/applied-changes.test.ts` (as três rotas pelo servidor HTTP real, com um plugin falso), os dois testes novos de validação em `validate.test.ts`, `scenarioPluginTarget` em `targets.test.ts`, o `tech-docs-bundle.e2e.test.ts` ajustado e o aceite `packages/daemon/src/api/tech-docs-applied-change.e2e.test.ts`: instala o bundle, abre o cenário `tech-docs/document-module`, roda o workflow e (1) só publica depois do ok, vê a página no servidor, o recibo, o evento `delivery.applied` com `approval: asked`, desfaz pela rota (a pergunta do desfazer) e vê a página sumir; (2) um `Deny` termina a execução em `failed`, sem requisição nem recibo; (3) **critério 4b**: dois cenários em dois repositórios e dois alvos, cada página chega só ao seu servidor, sem nenhuma recusa de token, e desfazer a de produção não toca a de staging.
- **O `externalIdOf` lê um texto de JSON** (achado na primeira CI leve [V]): o SDK de plugins responde com um bloco de texto com JSON e sem `structuredContent`, então o recibo ficava sem `externalId` e o desfazer sem o argumento `external_id`. O `externalIdOf` agora lê um texto que traz um objeto JSON; a `response` do recibo continua o texto.
- **Os efeitos do `deliver` dependem do modo** (decisão do dono, 2026-11-29, que aceitou as escolhas [proposta] do P16b): o `StepTypeSpec` ganha `effectsFor(params)` e a função `effectsOfStep(tipo, params)`, como o `outputFor` e o `outputOfStep`. Com `mode: applied_change` o passo declara só `tool` (o efeito do `call_tool`: ele chama uma ferramenta de plugin, que é `external_write`), sem `workspace` nem `write_code_host`; nos outros modos continua `workspace` e `write_code_host`. Quem lê os efeitos usa a função nova: a prévia de permissões do bundle (`describeWorkflowPermissions`) e a simulação (`simulate`); o `bundle.yaml` não muda. [proposta] Escolhi `tool` em vez de um efeito novo (`external_write`) para não aumentar o catálogo de efeitos nem pedir uma permissão nova ao Produtor. Testes escritos, não rodados [N]: `validate.test.ts`, `permissions.test.ts` e a prévia do `tech-docs-bundle.e2e.test.ts` (com `tool` e sem `workspace`, `write_code_host` nem escrita pública).
- **Como o `docs_publish` roda no daemon de teste:** o plugin instalado é copiado para a pasta de plugins, mas o `node_modules` (links para o `@otheater/sdk` e o `zod` do monorepo) não pode ser copiado. O teste troca o `node_modules` da cópia por um link absoluto para o `node_modules` do plugin de exemplo. Os servidores falsos de docs foram reescritos no teste, porque importar o do plugin é barrado pelo `rootDir` do `tsc`. O `agent` do passo de escrita não roda no `fake-agent`, então o teste parte de uma definição derivada (sem o nó `write`, com `slug`, `title` e `markdown` como entradas).

**Alternativas:**
- (a) o workflow grava a declaração no quadro e a peça entrega por `deliverApplied` (precisa de uma máquina de peça, que o cenário `project` do workflow não tem);
- (b) manter `approval` + `call_tool` com uma marca `applied_change` (risco de uma segunda aprovação e de um segundo recibo);
- (c) um tipo de passo novo `apply_change` (um tipo a mais para o mesmo que o `deliver` já nomeia);
- (d) manter o desenho do P16 e mudar o texto do critério.

**Limites encontrados [N], todos [proposta] de correção:**
- Revisitar o mesmo nó e alvo na mesma execução repete o mesmo recibo (a chave é por `runId`).
- Num reinício com `approval: always`, o Produtor é perguntado de novo.
- O validador não confere se o plugin e a ferramenta do `deliver` estão instalados (só o serviço confere, na hora).
- Com `on_missing: ask` caindo no alvo padrão, o alvo declarado pode diferir do realmente usado.
- O papel `agent` do workflow não roda no `fake-agent`; o e2e usa uma definição derivada.
- O limite do P16 "não há quem grave a declaração a partir de um workflow" fica resolvido por este passo; "não há como criar um cenário a partir de um modelo `task`" continua até a Fase 9b (o modelo usa `project`).

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P16b:
- o desenho do `deliver` com `mode: applied_change`: um só caminho pelo `AppliedChangeService`, com a `playId` igual ao `runId` e `deliver_mode_unsupported` nos outros modos;
- a ordem do alvo (nó, cenário, padrão do plugin) e a forma da saída, em que uma recusa vira saída;
- o `externalIdOf` lendo o JSON de um bloco de texto;
- a forma do e2e.

Dos limites, só os efeitos declarados foram corrigidos agora: o modo `applied_change` declara o efeito `tool`, o mesmo do `call_tool`, em vez de um efeito novo, também por decisão do dono. Os outros quatro ficam como pendências [proposta]:
- o recibo repetido ao revisitar o mesmo nó e alvo;
- a pergunta de novo num reinício com `approval: always`;
- o validador, que não confere o plugin e a ferramenta do `deliver`;
- o alvo declarado com `on_missing: ask`.

Registro na N352.

### P16c. O hash do manifesto de cada plugin na prévia (critério 1b)

O critério 1 pede que a prévia da instalação mostre "os plugins (embutidos e citados) com os efeitos e os hashes". Até o P16 o item de plugin da prévia trazia só os efeitos (nas permissões da seção) e o `hash` do bundle inteiro; o `manifestHash` de cada plugin só aparecia no evento `bundle.plugin.installed`, depois de instalar. Decisão do dono (2026-11-29): mostrar na prévia o hash do manifesto de cada plugin, embutido ou citado. O passo põe esse hash no item da prévia, calculado pelo mesmo caminho do evento, e o leva à API, ao catálogo `docs/reference`, à CLI e à TUI.

**Arquivos:** `packages/daemon/src/bundles/sections.ts` e `sections/plugins.ts`, `packages/protocol/src/api/bundles.ts`, `packages/daemon/src/commands/bundle.ts`, `packages/tui/src/bundles/model.ts`, as traduções e os testes.

**Como ficou (P16c)** (2026-11-29, horário de São Paulo; branch `fase11c/p16c-hash-plugin-previa`; o que o plano não fixa é [proposta]). **[V]** é conferido aqui: `tsc -b` do repositório inteiro, eslint e prettier nos arquivos tocados e `api:catalog` regerado. **[N]** não foi confirmado: nenhum teste (nem o do P16c) rodou localmente, por ordem do dono; dependem da CI.
- **A origem do hash [V, leitura do código]:** a seção `plugins` já busca os plugins citados para a área de preparo no `prepare` (para ler o manifesto validado), então o `manifestHash` de um plugin citado (`git:<url>#<commit>` ou `npm:<nome>@<versão>`) já é conhecido antes da aprovação, a partir do manifesto que a busca trouxe, e não precisou de outra busca. O item da prévia recebe `staged.manifestHash`, o mesmo valor que o `commit` grava no `plugins.json` e que o `bundle.plugin.installed` conta; não há segundo cálculo.
- **O campo:** `manifestHash` (sha256 em hexadecimal, 64 caracteres) é opcional no item da prévia (`ApiBundleItemSchema`), só presente nos itens da seção `plugins`. Vale para a prévia de `POST /v1/bundles/install` e para o resultado de `POST /v1/bundles/validate`. O `ManifestHashSchema` do protocolo passou a ser exportado e é reaproveitado.
- **A CLI:** `ot bundle install` (e `ot flow install`, `ot bundle update` e `ot bundle validate`) mostra `notes@1.0.0 (manifest ab12cd34ef56)`; o `--json` traz o hash inteiro.
- **A TUI:** a tela de prévia da aba Bundles mostra `notes@1.0.0  manifest ab12cd34ef56  <descrição>`.
- **Testes (escritos, não rodados [N]):** em `plugins.test.ts` (um embutido e um citado, o hash da prévia igual ao do registro e ao do evento, e uma prévia sem instalar também traz o hash), em `commands/bundle.test.ts` (en, pt-BR e `--json`) e em `tui/src/bundles/model.test.ts`. A asserção do hash com o `tech-docs` fica para o P17.
- **Sem eventos novos.** `docs/reference/api-routes.json` foi regerado com `pnpm api:catalog` (o campo novo nas duas respostas).

**Escolhas que não estavam no plano, todas [proposta]:**
- **O campo opcional no item** (e não um campo obrigatório `null` em todos os itens de todas as seções), para não mexer na forma dos itens das outras seções.
- **O hash curto de 12 caracteres** na CLI e na TUI, como a constante `PLUGIN_HASH_SHOWN_LENGTH` do protocolo (`shortManifestHash`), e **não** como chave de configuração: a CLI e a TUI não leem a configuração do daemon (só a API). Se o dono quiser o padrão como chave (por exemplo `ui.bundle_plugin_hash`: `short`, `full`, `off`), é um passo à parte. O `--json` e a API trazem sempre o hash inteiro.
- **A CLI mostra o hash em todas as telas de prévia de bundle** (`install`, `update`, `validate`), não só no `install`.

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas as escolhas [proposta] do P16c sobre o campo `manifestHash` opcional, só nos itens da seção `plugins`, e o hash em todas as prévias da CLI (`install`, `update` e `validate`). O comprimento do hash curto **não** fica como constante: vira a chave `ui.bundle_plugin_hash` [proposta no nome], com os modos `short` (o padrão, 12 caracteres), `full` e `off`, lida pela CLI e pela TUI, num passo P16d. A API e o `--json` trazem sempre o hash inteiro. Registro na N352.

### P16d. A chave `ui.bundle_plugin_hash`

O P16c mostrou o hash do manifesto de cada plugin na prévia, com 12 caracteres fixos numa constante. Pela ordem do dono, todo padrão novo vira chave de configuração com modos; decisão do dono (2026-11-29, N352): "Chave na config da interface". O passo acrescenta `ui.bundle_plugin_hash` ao `DaemonConfigSchema` e faz a CLI e a TUI a lerem. Só a apresentação muda: a API e o `--json` trazem sempre o hash inteiro.

**Arquivos:** `packages/protocol/src/api/bundles.ts`, `packages/daemon/src/config.ts`, `packages/daemon/src/commands/bundle.ts`, `packages/tui/src/settings.ts`, `packages/tui/src/bundles/model.ts` e `bundles-tab.tsx`, e os testes.

**Como ficou (P16d)** (2026-11-29, horário de São Paulo; branch `fase11c/p16d-chave-hash-plugin`; o que o plano não fixa é [proposta]). **[V]** é conferido aqui: `tsc -b` do repositório inteiro, eslint e prettier nos arquivos tocados e `api:catalog` sem diferença (a chave não está em nenhuma rota do catálogo). **[N]** não foi confirmado: nenhum teste do passo rodou localmente, por ordem do dono; dependem da CI.
- **A chave:** `ui.bundle_plugin_hash` [proposta o nome], com os modos `short` (o padrão: os 12 primeiros caracteres), `full` (o hash inteiro), `off` (a prévia não mostra o hash) ou um número de caracteres, de 8 a 64 (o tamanho do hash), no estilo de `ui.help_width`. Um número fora da faixa, uma fração ou outra palavra faz o daemon recusar a config.
- **A função:** `shortManifestHash(hash, mode)` do protocolo devolve o texto mostrado, ou `undefined` no `off`. O 12 virou `PLUGIN_HASH_SHORT_LENGTH`, o valor do modo `short`, num lugar só (no lugar de `PLUGIN_HASH_SHOWN_LENGTH`); um número maior que o hash mostra o hash todo. O schema da chave (`BundlePluginHashSettingSchema`) e o padrão (`DEFAULT_BUNDLE_PLUGIN_HASH`) também ficam no protocolo, e o `DaemonConfigSchema` os usa.
- **Como a CLI lê [V, leitura do código]:** como `ui.help_width` e `ui.locale`, lê o `config.yaml` da pasta de dados (`loadConfig`) ao imprimir a prévia (`install`, `update`, `validate` e `ot flow install`). Sem arquivo ou com a config ilegível, usa `short`: uma config quebrada não impede a prévia (o daemon já a recusa por conta própria).
- **Como a TUI lê [V, leitura do código]:** pela rota que já existe, `GET /v1/config`: `parseUiSettings` ganhou `bundlePluginHash` (leitura tolerante: valor inválido vira `short`) e a aba Bundles o passa a `previewRows`. Nenhuma rota nova.
- **No `off`** a linha do item é só o `ref` (e a descrição), sem espaço nem parênteses vazios, na CLI e na TUI.
- **Testes (escritos, não rodados [N]):** `protocol/src/api/bundles.test.ts` (a função nos quatro modos e o schema: padrão `short`, 7 e 65 recusados), `daemon/src/config.test.ts` (padrão, modos e recusas), `daemon/src/commands/bundle.test.ts` (CLI com `full`, número e `off`, config ilegível e `--json` inteiro), `tui/src/settings.test.ts` e `tui/src/bundles/model.test.ts` (TUI com `full`, número e `off`).
- **Sem eventos novos.** A nota do P16c de que a CLI e a TUI "não leem a configuração do daemon" valia só para o caminho das rotas; as duas já têm como ler a config da interface, e é o que este passo usa.

**Escolhas que não estavam no plano, todas [proposta]:**
- **O nome `ui.bundle_plugin_hash`** e o bloco `ui` (a chave de apresentação mora ao lado de `locale`, `bare_command` e `help_width`).
- **O número de caracteres como quarto modo**, de 8 a 64, no estilo de `ui.help_width`.
- **Config ilegível na CLI cai em `short`** sem aviso extra: a prévia continua, e o erro da config aparece onde ela é usada de fato.

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): aceitas todas as escolhas [proposta] do P16d. A chave se chama `ui.bundle_plugin_hash` e fica no bloco `ui`; a CLI lê o `config.yaml` e a TUI lê `GET /v1/config`. O número de caracteres (8 a 64) é o quarto modo, ao lado de `short`, `full` e `off`. A leitura é tolerante: uma config ilegível na CLI ou um valor inválido na TUI caem em `short`, e um número maior que o hash mostra o hash inteiro. Registro na N352.

### P17a. Testes que faltam ao aceite

Passo acrescentado pelo dono em 2026-11-29, depois de um levantamento só de leitura que cruzou os critérios de aceite com os testes. É só teste (e ajudantes de teste): nenhum código de produto muda. Cada teste copia o `examples/bundles/tech-docs` numa pasta temporária e calcula os hashes na hora, então não depende do que o P16b e o P16c mudam no exemplo.

**Como ficou (P17a)** (2026-11-29, horário de São Paulo; branch `fase11c/p17a-testes-aceite`). **[V]** é conferido aqui: `tsc -b` do repositório inteiro, eslint e prettier nos arquivos tocados e `pnpm verify:docs`. **[N]** não foi confirmado: nenhum teste do vitest rodou localmente (ordem do dono: o agente de código não roda vitest), então todos os testes abaixo dependem da CI leve (Agent CI); as formas das respostas da API, da prévia e das telas foram escritas a partir da leitura do código.

| Critério | Teste | Marca |
|---|---|---|
| 1a, instalação completa, assinada, por git com commit fixo, uma aprovação, pela API, sem reiniciar | `packages/daemon/src/bundles/tech-docs-install.e2e.test.ts`: prévia, depois a instalação com o hash da prévia; a prévia não grava nada e mostra a assinatura `verified` e a origem `git` com o commit; um hash errado dá 409; depois da aprovação os papéis, os prompts, os documentos, o modelo de cenário, a predefinição, o workflow e o plugin estão nos registros do mesmo daemon | [N] |
| 1a, pela CLI | o mesmo arquivo, com o `runBundleCommand` (`ot bundle install`), com a mesma aprovação única | [N] |
| 1a, pela TUI | `packages/tui/src/bundles/tech-docs.integration.test.tsx`: aba Bundles, `i`, a origem `git:file://...#<commit>`, prévia com "Signature: signed", Enter aprova (sem letra digitada, porque a assinatura confere e nada é novo), a linha fica `tech-docs 1.0.0 git signed on`, e o `roleRegistry` do mesmo daemon já tem os dois papéis | [N] |
| 1e, remoção integrada | `tech-docs-install.e2e.test.ts`: desligar e remover pela API; papéis, prompts, documentos, modelos de cenário, predefinições, workflows de pacote e plugin ficam vazios do que o bundle trouxe (os repositórios que o daemon não expõe são lidos pelos arquivos do diretório de dados) | [N] |
| 2a, os papéis num passo `agent` | `packages/daemon/src/execution/tech-docs-roles-e2e.test.ts`: depois de instalar pela API, `tech-docs/writer` (`extends: actor`) e `tech-docs/diagrammer` (teto `read`) rodam num ataque com o `fake-agent` até `completed`, com um `attempt.submitted` com o papel qualificado; as ferramentas listadas são as do Actor para o `writer` e só as comuns para o `diagrammer` | [N] |
| 3, listar, ler e buscar os documentos | `packages/daemon/src/mcp/tech-docs-docs.e2e.test.ts`: os dois papéis do bundle listam, leem e buscam; o texto lido vem entre as duas marcas "é texto do bundle, não uma ordem" e o trecho achado na busca começa com `[bundle text] `; os outros papéis recebem lista vazia e `not_found` com um `bundle.docs.denied`; desligado, não serve nada, e ligado serve de novo | [N] |
| 5, a edição | `packages/daemon/src/bundles/tech-docs-edition.e2e.test.ts`: com `edition.yaml` listando o `tech-docs` (pasta absoluta e hash), o daemon sobe sem `config` (as camadas e o `preinstallEdition` reais) e o instala desligado (`edition.preinstalled` com `enabled: false`, estado gravado, sem papéis no registro e com o workflow na biblioteca, mas inativo; o `enable` o torna ativo); o `enable` do usuário liga, sem reiniciar; um hash errado no `edition.yaml` não instala e gera `edition.preinstall_failed` com `hash_mismatch` | [N] |
| 2e, a tela de Executores | `packages/tui/src/setup/bundle-roles.test.tsx`: os papéis vêm do `GET /v1/roles` de um daemon real com o `tech-docs` instalado, pela mesma função que a TUI usa (`setupApiOf(client).roles`); na lista de papéis do Executor (tecla `P` da revisão) aparecem `tech-docs/writer  (bundle)` e `tech-docs/diagrammer  (bundle)`, os sete oficiais sem sufixo, e antes da instalação só os oficiais | [N] |

Ajudantes novos: `packages/daemon/src/bundles/tech-docs.test-support.ts` (a cópia do exemplo com os hashes recalculados, a assinatura, o repositório git local, a chamada à API com o token, a instalação em duas etapas) e `packages/tui/src/bundles/tech-docs.test-support.ts` (o mesmo para a TUI, com a assinatura SSHSIG e o git copiados, porque a TUI só chega ao daemon pela API e não importa os ajudantes dele).

**Limites encontrados, sem mudar o motor [N], com a proposta de cada um:**
- **O papel de um bundle só é citado depois da instalação.** Os testes do 2a iniciam os ataques depois de instalar; é o que uma peça faz. O limite do P16 (um workflow ou uma ferramenta de plugin não cita o papel do próprio bundle na primeira instalação) continua; nenhum teste o contorna. Proposta: a do P16 (as seções `plugins` e `workflows` aceitarem `<bundle>/<papel>` do mesmo bundle).
- **A parte da TUI do 1a roda na tela emulada (Ink), não num terminal real.** O `startTerminalDaemon` não aceita configuração, então não dá para fazer o daemon confiar na chave do teste, e sem isso o bundle assinado aparece como não verificado. Proposta: o `startTerminalDaemon` aceitar o YAML de configuração, como o `startTuiTestDaemon`.
- **O 2e é no nível da tela de configuração (`SetupScreen`), com a lista de papéis vinda do daemon real, e não na tela de Executores inteira sobre um daemon real**, porque o fluxo do assistente precisa de contas e modelos que o daemon de teste não tem (nenhum cliente é achado). A tabela de Executores usa a mesma lista de opções. Proposta: nenhuma.

**Escolhas que não estavam no plano, todas [proposta]:**
- **Um arquivo de ajudantes por pacote** (`daemon` e `tui`), em vez de acrescentar ao `bundles.test-support.ts` do daemon, para não mexer em arquivo que outros passos usam.
- **Só os arquivos que o manifesto lista são copiados** do exemplo, e os `sha256` são reescritos na cópia (o plugin do exemplo pode ter `node_modules` e `dist` na máquina de quem roda, e a CI não tem).
- **A edição do 5 usa uma pasta absoluta como origem e o hash da cópia**, sem assinatura (o fixador de hash da edição já é a aprovação do dono da edição).
- **O teste 3 monta as ferramentas dos documentos sobre os arquivos do diretório de dados** que a instalação gravou, porque o `DaemonHandle` não expõe o repositório dos documentos.


### P17b. Testes que faltam ao aceite, segunda leva

Passo acrescentado pelo dono em 2026-11-29, depois de um segundo levantamento só de leitura que cruzou os critérios 1 a 7 com todos os testes. Ele achou três lacunas: a prévia do `tech-docs` sem conferência dos cenários e dos tetos (1b), a negação acima do teto sem um papel do `tech-docs` (2b) e o resultado do `bundle-author` sem conferência de que não é assinado (6). É só teste (e ajudantes de teste): nenhum código de produto muda.

**Como ficou (P17b)** (2026-11-29, horário de São Paulo; branch `fase11c/p17b-testes-aceite`). **[V]** é conferido aqui: `tsc -b` do repositório inteiro, eslint e prettier nos arquivos tocados, e a CI leve (Agent CI) verde com os testes novos. **[N]** não foi confirmado: nenhum vitest rodou localmente (ordem do dono).

| Critério | Teste | Marca |
|---|---|---|
| 1b, a prévia pela API | `packages/daemon/src/bundles/tech-docs-install.e2e.test.ts`, "the preview through the API shows the scenario template and the two roles with their ceiling (1b)": o item dos cenários (`template:document-module`), os dois papéis na ordem, os efeitos `role_*` iguais ao teto do `actor` (o `writer` herda, o `diagrammer` com `read` não soma) e nada gravado | [V] |
| 1b, a prévia pela CLI | o mesmo arquivo, "the preview of the CLI (ot bundle install, no --approve) has the lines of the roles, the ceiling and the scenarios (1b)" | [V] |
| 1b, a prévia pela TUI | `packages/tui/src/bundles/tech-docs.integration.test.tsx`, "shows the permissions with the ceiling of the roles, then the roles and the scenario template (1b)": rola até a seção `scenarios` e confere que nada foi instalado | [V] |
| 2b, com o `tech-docs` | `packages/daemon/src/execution/tech-docs-roles-e2e.test.ts`, "the diagrammer, with a tool above its ceiling declared, is refused with role.effect_denied (2b)": uma cópia em que `roles/diagrammer.yaml` declara `run_tests` (`local_write`); com `roles.bundle.escalation: deny`, a chamada dá `effect_denied`, sai um `role.effect_denied` com `ceiling: read` e `reason: above_ceiling`, e nenhum `tool.called` nem `tool.finished` | [V] |
| 6, sem assinatura | `packages/daemon/src/workflows/definitions/tech-docs-author.e2e.test.ts`: a pasta entregue tem `bundle.yaml` e nenhum arquivo `.sshsig`, em qualquer profundidade (o instalador só lê `bundle.yaml.sshsig`) | [V] |

O ajudante `copyTechDocs` do daemon aceita edições de texto por caminho publicado, aplicadas antes de recalcular os `sha256`.

**Achados de produto, verificados na leitura do código [V] e levados ao dono:**
- **A prévia não tem o teto por papel.** `rolesPermissions` (`packages/daemon/src/bundles/sections/roles.ts`) só soma em `permissions.effects` os tetos acima de `read`, e o item do papel traz o nome e o resumo. O teto `read` do `diagrammer` não aparece. Vai ao P17c.
- **O teto do papel não vale nas ferramentas de plugin.** O `#callPlugin` (`packages/daemon/src/mcp/server.ts`) só confere a lista permitida e a aprovação, e o `#pluginTools` consulta um papel derivado como o pai. Um papel `extends: actor` com o teto rebaixado para `read` recebe as ferramentas `external_write` do `actor` sem negação. A D7 diz que os plugins seguem o teto do papel. Vai ao P17c.
- **O `diagrammer` do exemplo não tem o que negar.** Um papel novo sem `extends` só vê as ferramentas comuns (todas `read`) e as que declara (`toolVisibleToRole`, `packages/core/src/roles/behavior.ts`), e as ferramentas do plugin do exemplo têm `roles: []`. Por isso o 2b usa a cópia.
- **O `tech-docs` não tem perfil de projeto**, só o modelo de cenário `document-module`, e o teste confere só o modelo.

**Escolhas que não estavam no plano, todas [proposta]:** o teto do `writer` comparado com o `max_effect` do `actor` no registro, e não com um valor fixo; a TUI rola com PageDown até a seção `scenarios`, para não depender do tamanho da tela; `run_tests` como a ferramenta acima do teto, como no `role-behavior-e2e`; `escalation: deny` só no caso novo; casos novos em vez de estender os existentes.

**Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): as três lacunas viram este passo; o teto e o `extends` em cada item de papel da prévia e o teto do papel nas ferramentas de plugin vão ao P17c; o 2b usa a cópia com `tools: [run_tests]`, sem mudar o exemplo. Os Chaos e os `Dist` do P17 rodam por `workflow_dispatch` na main, um por vez. Registro na N352.


### P17c. O teto dos papéis

Passo acrescentado pelo dono em 2026-11-29, a partir de dois achados do P17b: a prévia não mostrava o teto de cada papel (só somava em `permissions.effects` os que passam de `read`), e o teto do papel não valia nas ferramentas de plugin, embora a D7 diga que os plugins seguem o teto (`max_effect`).

**Como ficou (P17c)** (2026-11-29, horário de São Paulo; branch `fase11c/p17c-teto-dos-papeis`). **[V]** é conferido aqui: `tsc -b` do repositório inteiro, eslint e prettier nos arquivos tocados, `pnpm verify:docs` e a CI leve (Agent CI) verde com os testes novos. **[N]** não foi confirmado: nenhum vitest rodou localmente (ordem do dono).

- **A prévia.** Cada item da seção `roles` traz `maxEffect` (o teto resolvido, `read` também) e `extends` (o papel oficial que ele estende, ou `null` num papel novo). Os dois campos são opcionais e só aparecem nessa seção, como o `manifestHash` dos plugins (`packages/protocol/src/api/bundles.ts`; `docs/reference/api-routes.json` regenerado). A CLI mostra `tech-docs/writer (ceiling external_write, extends actor)` ou `tech-docs/diagrammer (ceiling read, new role)`; em pt-BR, `teto ..., estende ...` ou `papel novo`. A TUI põe a mesma marca depois da descrição. `permissions.effects` não mudou.
- **As ferramentas de plugin.** O `#callPlugin` (`packages/daemon/src/mcp/server.ts`) passa pelo mesmo `#aboveCeiling` das ferramentas do framework, com o nome `<plugin>__<tool>` e os `effects` do manifesto. O teto é conferido depois da lista permitida e do gate, e antes da aprovação do Produtor: uma chamada acima do teto não chega ao plugin e não pede a aprovação da ferramenta. A recusa (`effect_denied` e `role.effect_denied`) e a escalada (`roles.bundle.escalation`) são as de sempre. No evento, o `tool` é cortado em 128 caracteres, o máximo do schema.
- **A chave `roles.plugin_ceiling`** (dono, 2026-11-29) diz quem esse teto segura:
  - `bundle` (padrão): só os papéis que não são oficiais (os de bundle e os do usuário). Os oficiais ficam como antes; o teto deles vem das ferramentas do framework, e o manifesto decide quais ferramentas de plugin eles veem (por exemplo, o `author`, com teto `read`, usa uma ferramenta `external_write` que o manifesto lhe dá);
  - `all`: os oficiais também;
  - `off`: ninguém, como antes do P17c. A aprovação da própria ferramenta continua valendo.

  A chave é lida a cada chamada e recarrega a quente, como o resto de `roles.*`. Ela não tem padrão no schema; o daemon usa `DEFAULT_ROLE_PLUGIN_CEILING_MODE` quando nenhuma camada diz nada.

| Teste | O que confere | Marca |
|---|---|---|
| `packages/daemon/src/bundles/sections/roles.test.ts` | `maxEffect` e `extends` em cada item, com um papel novo `read` e um que estende `actor`; `permissions.effects` igual | [V] |
| `packages/daemon/src/commands/bundle.test.ts` | a linha do papel na CLI, em en e pt-BR | [V] |
| `packages/tui/src/bundles/model.test.ts` | a linha do papel na TUI, com `extends`, sem ele e sem `maxEffect` | [V] |
| `packages/daemon/src/bundles/tech-docs-install.e2e.test.ts` (do P17b) | a prévia do `tech-docs` pela API e pela CLI com o teto e o `extends` dos dois papéis | [V] |
| `packages/daemon/src/mcp/role-ceiling-plugin-server.test.ts` (novo) | `deny` (só `role.effect_denied`, o Produtor não é perguntado, o plugin não é chamado), `ask_producer` com sim (a pergunta do teto e depois a da ferramenta) e com não, ferramenta `read` sem evento, o `actor` oficial; e os três modos da chave (`all` nega o `author`, `off` deixa passar sem evento) | [V] |
| `packages/daemon/src/role-registry.test.ts` | os valores aceitos de `roles.plugin_ceiling` | [V] |

**Escolhas que não estavam no plano:** `maxEffect` e `extends` só nos itens de papel, no padrão do `manifestHash`; os textos da CLI e da TUI nos dois idiomas; o teto antes da aprovação da ferramenta; uma ferramenta de plugin acima do teto continua listada para o papel e é recusada na chamada, como as do framework. **Respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações): a chave `roles.plugin_ceiling` com os modos `bundle` (padrão), `all` e `off`, e a prévia como está. Registro na N352.

**Fora do passo [N]:** o `packages/tui/src/setup/setup-screen.test.tsx` falhou uma vez na CI leve e passou na rodada seguinte sem mudança. Parece instável; a causa não foi investigada. A causa e a correção estão no P18.

### P17. Aceite da fase

Roda os critérios 1 a 7, o Chaos completo e os `Dist` (SEA, MSI, `install.sh` e `acceptance`) sobre a main. O roteiro manual do dono fica só com o que exige o dono: o olhar visual da TUI dos bundles e uma rodada real com um bundle, se ele quiser. O resto é coberto pelos testes.

**Como ficou (P17)** (2026-11-29, horário de São Paulo; branch `fase11c/p17-aceite`). **[V]** é conferido aqui: a CI completa verde de cada PR da fase (com o `cross` de macOS e Windows, o Chaos e os `Dist`), os dispatches abaixo e `pnpm verify:docs` neste PR. **[N]** não foi confirmado: nenhum vitest rodou localmente neste passo, e tudo roda com o `fake-agent`, servidores MCP falsos e repositórios git locais. O P17 é só de docs: os testes do aceite entraram nos passos anteriores, sobretudo no P17a (#469), no P17b (#472) e no P17c (#473).

**Critérios para os testes** (os caminhos são relativos a `packages/`; cada teste rodou verde na CI completa do PR indicado e nas seguintes):

| Critério | Testes | PR |
|---|---|---|
| 1a, instalação com uma aprovação pela API, pela CLI e pela TUI, sem reiniciar | `daemon/src/bundles/tech-docs-install.e2e.test.ts` (API e CLI); `tui/src/bundles/tech-docs.integration.test.tsx` (TUI); `tui/src/bundles.terminal.e2e.test.ts` (a aba Bundles num terminal real, F8) | #462, #469 |
| 1b, a prévia | `daemon/src/api/tech-docs-bundle.e2e.test.ts` (seções e permissões); `bundles/sections/roles.test.ts` (papéis, teto e `extends`); `sections/plugins.test.ts` (`manifestHash` de cada plugin); `sections/docs.test.ts`, `sections/presets.test.ts`; `commands/bundle.test.ts` (o hash, `ui.bundle_plugin_hash` e a linha do papel na CLI); `tui/src/bundles/model.test.ts` (`previewRows`); `bundles/tech-docs-install.e2e.test.ts` e `tui/src/bundles/tech-docs.integration.test.tsx` (os cenários e o teto dos dois papéis na prévia do `tech-docs`) | #455, #457, #458, #460, #462, #467, #468, #470, #472, #473 |
| 1c, assinatura inválida recusada; sem assinatura segue `bundles.packages.unsigned` | `daemon/src/bundles/install.test.ts`; `daemon/src/phase11b-acceptance.e2e.test.ts` (1.5) | #451 |
| 1d, a atualização com mais permissão pede de novo | `bundles/install.test.ts` ("an update that adds one asks again"); `tui/src/bundles/bundles-tab.test.tsx` | #451, #462 |
| 1e, a remoção tira tudo | `bundles/tech-docs-install.e2e.test.ts` | #469 |
| 1f, pacote só com workflows no formato novo | `phase11b-acceptance.e2e.test.ts` (1.4, sobre `bundle.yaml`); `bundles/install.test.ts` | #451 |
| 2a, `tech-docs/writer` e `tech-docs/diagrammer` num passo `agent` | `daemon/src/execution/tech-docs-roles-e2e.test.ts` | #469 |
| 2b, ferramenta acima do teto negada com evento | `mcp/role-ceiling-server.test.ts`; `execution/role-behavior-e2e.test.ts`; `execution/tech-docs-roles-e2e.test.ts` (o `tech-docs/diagrammer`, numa cópia que declara `run_tests`); `mcp/role-ceiling-plugin-server.test.ts` (as ferramentas de plugin e a chave `roles.plugin_ceiling`) | #458, #472, #473 |
| 2c, redefinir papel oficial ou repetir nome é recusado | `bundles/sections/roles.test.ts` | #458 |
| 2d, bundle acima do oficial, usuário acima do bundle | `core/src/prompts/layered.test.ts`; `daemon/src/prompts-layers.test.ts`; `bundles/sections/prompts.test.ts` | #454 |
| 2e, a origem dos papéis na TUI | `tui/src/setup/bundle-roles.test.tsx` | #469 |
| 3, documentos por papel e cenário, marcados, limites | `mcp/tech-docs-docs.e2e.test.ts`; `mcp/docs-tools.test.ts` (`bundle.docs.limit_reached`) | #460, #469 |
| 4a, `applied_change` a partir do cenário: aprovação antes, recibo, desfazer | `daemon/src/api/tech-docs-applied-change.e2e.test.ts`; `workflows/steps/applied-change.test.ts`; `workspace/applied-change.test.ts` | #450, #471 |
| 4b, dois alvos, dois segredos, dois servidores | `api/tech-docs-applied-change.e2e.test.ts` (4b); `plugins/secrets.test.ts` | #464, #471 |
| 5, a edição | `bundles/tech-docs-edition.e2e.test.ts`; `cli-edition.test.ts`; `tui/src/edition.test.tsx`; `edition-config.test.ts` | #463, #469 |
| 6, a autoria | `workflows/definitions/tech-docs-author.e2e.test.ts` (com a conferência de que não há assinatura); `bundle-author.e2e.test.ts`; `commands/bundle-new.test.ts` | #466, #467, #472 |
| 7, o spike | `spikes/mcp-skills-tasks/README.md` (tabela por cliente com [V] e [N]); seções P1 e P13 deste documento; N336 | #449, #461 |

**Chaos e `Dist` na main** (decisão do dono, N352: por `workflow_dispatch`, um por vez, depois do merge do P17c; commit 3013a4a0, o merge do P17c):

| Workflow | Run | Resultado |
|---|---|---|
| `Chaos` | 46290002492 | os shards e o `chaos sea` passaram [V] |
| `Dist SEA` | 46290897238 | passou [V] |
| `Dist MSI` | 46291206284 | passou [V] |
| `Dist install.sh` | 46291603356 | passou [V] |
| `Dist acceptance` | 46291816898 | passou na segunda tentativa [V]. Na primeira, os três `acceptance` (Linux, macOS e Windows) passaram, e o job `msi` foi cancelado depois de 35 minutos, parado na sonda "msiexec with ot vault use only (VAULT=encrypted-file)". O limite de 6 minutos do passo não disparou, como nos travamentos de 2026-11-25 que deram origem às sondas da N322. O mesmo passo tinha passado minutos antes no `Dist MSI`, no mesmo commit. `gh run rerun --failed` rodou só o `msi`, e ele passou |
| `Dist service` | 46295179331 | passou [V] |

**O que NÃO foi coberto, e por quê** (marcado [N]; nada foi inventado):
- [N] **Nenhuma rodada real com Claude Code, Codex ou OpenCode.** Tudo roda com o `fake-agent`. O comportamento dos papéis de bundle com um modelo real (se o `writer` segue o prompt do bundle, se o `diagrammer` tenta ferramentas acima do teto) não foi medido.
- [N] **O olhar visual da TUI dos bundles.** O `bundles.terminal.e2e.test.ts` roda a aba num terminal real (`alacritty`, o padrão) e confere o texto e as teclas, mas ninguém olhou cores, cortes e alinhamento.
- [N] **A assinatura do `tech-docs` com a chave do dono.** Os testes assinam com uma chave gerada no próprio teste; nenhum bundle assinado de verdade foi instalado.
- [N] **Dois testes instáveis**, fora dos arquivos dos PRs em que falharam: `tui/src/setup/setup-screen.test.tsx` (uma vez no Agent CI do P17c) e `daemon/src/compose-clients.test.ts`, "installs the missing adapter in the background..." (uma vez no `cross (windows-latest, 1/4)` do #473, verde ao rodar de novo). A causa não foi investigada aqui; ela e a correção estão no P18.
- [N] **A sonda do MSI travou de novo** (a da N322, com `VAULT=encrypted-file`), uma vez em dois MSIs construídos do mesmo commit, e passou ao rodar de novo. A causa continua desconhecida; as sondas ficam até ela aparecer.

**Roteiro manual do dono** (curto; o resto está coberto acima):
1. Copiar `examples/bundles/tech-docs` para uma pasta temporária e fazer dela um repositório git com um commit (`git init`, `git add .`, `git commit -m tech-docs`); anotar o commit (`git rev-parse HEAD`).
2. Com o daemon de pé, rodar `ot bundle install git:file://<pasta>#<commit>`. A prévia deve mostrar os dois papéis com o teto (`tech-docs/writer (teto external_write, estende actor)` e `tech-docs/diagrammer (teto read, papel novo)`), o plugin com o hash, os documentos, o modelo de cenário, a predefinição, o workflow e o aviso de bundle sem assinatura. Nada é instalado ainda.
3. Rodar de novo com `--approve <hash>` (o hash da prévia). `ot bundle list` mostra o `tech-docs` ligado.
4. Na TUI: F8 abre a aba Bundles; conferir a prévia e os textos; na tela de Executores, conferir a origem dos dois papéis (bundle). Depois desligar, ligar e remover o bundle pela aba.
5. Opcional: uma rodada real curta, com um modelo barato, de uma tarefa pelo modelo de cenário `document-module`, para ver o `writer` e o `diagrammer` com um cliente de verdade.

Já cobertos sem o dono: a instalação pela API, pela CLI e pela TUI (inclusive num terminal real), a prévia, a remoção, os tetos, os prompts, os documentos, o `applied_change` em dois alvos, a edição e o `bundle-author`.

**[proposta] e respostas do dono** (2026-11-29, por múltipla escolha, iguais às recomendações; N353 do [docs/13](13-DECISOES-EM-ABERTO.md)):
1. **A fase fecha já**, assim que os seis dispatches acima passarem, sem esperar o roteiro manual, que fica como item aberto. A alternativa era fechar só depois do roteiro.
2. **Os dois testes instáveis viram um passo próprio**, depois do fechamento, para investigar e corrigir os dois. Ele não segura a fase. A alternativa era só registrar e esperar que voltassem a falhar.

#### Fechamento da fase (2026-11-29, N353)

Os seis dispatches passaram na main, no commit 3013a4a0, e **a Fase 11c está fechada** [V]. O `Dist acceptance` precisou de uma segunda tentativa do job `msi` (o travamento conhecido da sonda do MSI, acima).

**Itens abertos depois do fechamento:**
- o roteiro manual do dono, acima (a prévia, a TUI dos bundles e a rodada real opcional);
- o passo próprio dos dois testes instáveis (`tui/src/setup/setup-screen.test.tsx` e `daemon/src/compose-clients.test.ts` no Windows), feito no P18;
- o que ficou [N] acima e no "Como ficou" de cada passo: nenhuma rodada real com Claude Code, Codex ou OpenCode, e nenhum bundle assinado com a chave do dono;
- o que o plano já mandou para depois: a sandbox do sistema operacional para as ferramentas de rede, na Fase 12 (N345); PDF e imagem nos documentos (N348); binários, pastas e instalador próprios da edição, depois do primeiro release (N343; o portão do R1 foi removido pela N377, 2026-11-30); e o que sair do spike (N336).

### P18. Os dois testes instáveis (depois do fechamento)

O passo próprio da N353, item 2: achar a causa das duas falhas e corrigi-las sem afrouxar o que os testes conferem, sem retry e sem prazo maior.

**Como ficou (P18)** (2026-11-29, horário de São Paulo; branch `claude/amazing-wiles-cd5dcf`). Os dois defeitos eram dos testes, não do produto: cada teste supunha uma ordem entre dois trabalhos assíncronos que nada garantia.

- **`daemon/src/compose-clients.test.ts`, "installs the missing adapter in the background...".** O teste confere que o `launchSpec` recusa com "being installed" enquanto o adaptador se instala em segundo plano. Só que o `launchSpec` espera o `prepareProfile` antes de pedir o comando ao `AdapterManager.commandFor`, e a instalação vem de um registro falso local, sem demora nenhuma. Na primeira tentativa do run 46287827066 (`cross (windows-latest, 1/4)` do #473), a instalação acabou primeiro, e o `launchSpec` devolveu o comando do adaptador já instalado: "promise resolved ... instead of rejecting" [V, log da CI e código]. Que o preparo do perfil seja mais lento no runner do Windows é hipótese [N], porque não foi medido. O produto está certo nas duas ordens: recusa durante a instalação e usa o adaptador depois dela. **Correção:** o registro falso segura as respostas (`registry.hold()`, que já existia e o `manager.test.ts` usa) até a recusa ser conferida, e só então as solta. O resto do teste não mudou.
- **`tui/src/setup/setup-screen.test.tsx`.** Ele falhou duas vezes no Agent CI do P17c, cada vez num caso diferente, e os dois casos são de Esc: "Esc closes the list of efforts..." (run 46282076987) e "Esc drops the form and stays at the step" (run 46284274522) [V, logs da CI]. O Ink 8.0.0 segura por 20 ms um Esc que chega sozinho (`pendingInputFlushDelayMilliseconds`, em `build/components/App.js`), porque ele pode ser o começo de uma sequência. O `press` do teste escreve a tecla, espera 25 ms fixos e lê o quadro. Basta o laço de eventos atrasar 5 ms para os dois timers vencerem no mesmo ciclo, e aí o quadro é lido antes de o React desenhar a resposta [V, código do Ink]. O atraso do laço no runner não foi medido [N]. As outras teclas não passam por esse timer. **Correção:** um helper `escape(closes)`, que espera estar na tela o texto que o Esc fecha, escreve o Esc e espera o texto sumir, dentro do prazo do `waitFor`. Ele entrou nos seis lugares em que o teste lia o quadro logo depois do Esc: os dois que falharam e quatro com o mesmo risco, um deles já contornado com `seen`. O teste ficou mais estrito: agora confere também que o texto estava na tela antes do Esc.

**Verificado localmente [V]:**
- as duas corridas reproduzidas, em cópias temporárias dos testes (já apagadas). Com o laço de eventos travado 30 ms depois de cada tecla, a versão antiga do teste da TUI falha em quatro casos de Esc, entre eles os dois da CI, e a nova passa em todos. Com 1,5 s de espera antes do `launchSpec`, a versão antiga do teste do daemon falha com a mesma mensagem da CI, e a nova passa;
- o vitest dos dois arquivos (125 testes, `--maxWorkers=2`), o `tsc -b` do repositório inteiro, e o eslint e o prettier nos dois arquivos.

**Não verificado [N]:** os outros testes da TUI que apertam Esc usam helpers próprios (`app.settle()`, `waitForText`) e não foram revistos neste passo.

## Riscos

Este plano acrescenta cinco **[proposta]**:
- **O P2 mexe no `RoleId`, que aparece em todo o daemon.** Mitigação: o `OfficialRoleId` continua literal para os 7, o P2 só troca o contrato e os tipos (sem mudar o comportamento), e a suíte inteira verde é condição de merge. O comportamento novo fica para o P3.
- **Um papel novo sem `extends` pode pedir mais do que deveria.** Mitigação: o teto padrão `read`, a negação com evento e a escalada só pelo Produtor; o teste nega uma ferramenta acima do teto em cada efeito.
- **Trocar o `package.yaml` mexe no que a 11b testou** (o e2e do editor e o `Dist acceptance` com pacote assinado). Mitigação: o P5 migra esses testes no mesmo PR, e a CI completa (com os `Dist`) é condição de merge.
- **O spike depende dos logins do dono nos três clientes [N].** Se um cliente não tiver login pronto, a célula fica [N], e o P13 entra só com o que foi medido. A fase não para por isso (D9).
- **A mudança aplicada pode não ter volta.** Mitigação: a aprovação sempre antes, o recibo e o desfazer só quando o plugin declara; a TUI diz quando não há desfazer. O código de plugin gerado pelo `bundle-author` passa pelas mesmas regras de qualquer plugin: roda fora do daemon e só depois da instalação aprovada.
