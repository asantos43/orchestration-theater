# Spike do MCP: skills, tasks e elicitation nos três clientes (Fase 11c, P1)

Medido em **2026-11-28 (UTC-3)**, para a N336 do [docs/13](../../docs/13-DECISOES-EM-ABERTO.md) e o P1 do [docs/28](../../docs/28-PLANO-DA-FASE-11C.md). Código descartável: nada daqui entra em `packages/` (o que servir é reescrito no P13).

**Pergunta:** quando o OTheater passa um servidor MCP na sessão ACP (`mcpServers` do `session/new`), o Claude Code, o Codex e o OpenCode (a) usam as skills (`io.modelcontextprotocol/skills`) desse servidor, (b) aceitam uma chamada longa como task (`io.modelcontextprotocol/tasks`), (c) respondem a uma elicitation do servidor? E o `settingSources: []` do Claude (arquitetura §5.2) corta as skills vindas do MCP?

Legenda: **[V]** medido aqui, com o trecho do log; **[N]** não medido, com o motivo; **[S]** fonte secundária.

## Resultado

| Recurso | Claude Code 2.1.323 (`claude-agent-acp` 0.107.0) | Codex 0.172.0 (`codex-acp` 2.6.0) | OpenCode 1.19.6 (`opencode acp`) |
|---|---|---|---|
| **1. Versão e capabilities que o cliente manda ao servidor MCP** | [V] **`server/discover`** (sem `initialize`), `protocolVersion` `2026-07-28` em cada `_meta`. Capabilities: `roots.listChanged`, `elicitation {form, url}`; `extensions["io.modelcontextprotocol/tasks"]` só no `discover`, `resources/list` e `tools/list` | [V] **`initialize`** com `2025-06-18`. Capabilities: `experimental["codex/auth-change"]` e `elicitation {form, url}`; sem `extensions`, sem `roots` | [V] **`initialize`** com `2025-11-25`. Capabilities: só `roots {}`; sem `elicitation`, sem `extensions` |
| **2. Chama `skills/list` ou `skills/get`** | [V] não. Métodos recebidos: `server/discover`, `resources/list`, `tools/list` | [V] não. Métodos recebidos: `initialize`, `notifications/initialized`, `tools/list` | [V] não no `probe` (`initialize`, `notifications/initialized`, `tools/list`). Rodadas com modelo: [N] (ver abaixo) |
| **3. Usa a skill sozinho** (prompt neutro, "não sei onde está") | [V] não: resposta "Not found", sem chamar ferramenta; com e sem `settingSources: []` | [V] não: resposta "not found" | [N] chave do provedor `opencode/` expirada |
| **4. Usa a skill quando o prompt aponta a URI** (`skill://…`) | [V] sim, pelas ferramentas genéricas do cliente (`ListMcpResourcesTool`, `ReadMcpResourceTool`): 2 × `resources/read` (`SKILL.md` e `references/DETAIL.md`); respondeu `ZEBRA-4417` e `QUOKKA-9031` | [V] sim, pelas ferramentas `list_mcp_resources` e `read_mcp_resource`: `resources/list` e 2 × `resources/read`; respondeu os dois códigos | [N] chave expirada |
| **5. Aceita a chamada longa como task** | [V] não: o `tools/call` não traz `extensions["io.modelcontextprotocol/tasks"]` no `_meta`; o servidor bloqueou 8 s e devolveu o resultado direto; nenhum `tasks/get` | [V] não: sem `params.task` e sem `_meta` de tasks; chamada bloqueante, sem `tasks/*` | [N] chave expirada (e o `initialize` não declara extensão de tasks) |
| **6. Responde à elicitation do servidor** | [V] não: o servidor mandou `elicitation/create` no meio da chamada e **não houve resposta em 20 s**; o Claude seguiu e relatou o erro | [V] responde na hora, mas **`{"action":"cancel"}`** (4 ms), sem pedir nada a ninguém | [N] chave expirada (o cliente nem declara `elicitation`) |
| **7. `settingSources: []` corta skills do MCP** | [V] não corta o acesso: com `settingSources: []` (visto no `session/new`) o Claude leu a mesma skill pelo MCP quando apontada. E sem apontar, a skill do MCP não aparece nem com a configuração padrão | não se aplica | não se aplica |

Rodadas gastaram pouco: Claude (Haiku, esforço baixo) de 26 mil a 135 mil tokens por rodada; Codex (`gpt-6-luna`, esforço baixo) de 46 mil a 127 mil.

### Trechos dos logs (versionados em `out/`, sem caminhos nem credenciais)

- Claude, `out/claude-probe.mcp.jsonl`: `server/discover` com `_meta` `"io.modelcontextprotocol/protocolVersion":"2026-07-28"` e `"io.modelcontextprotocol/clientCapabilities":{"roots":{"listChanged":true},"elicitation":{"form":{},"url":{}},"extensions":{"io.modelcontextprotocol/tasks":{}}}`.
- Claude, `out/claude-task-lock.mcp.jsonl`: o `tools/call` de `long_job` traz `clientCapabilities` **sem** `extensions`; o servidor loga `newStyle:false, legacy:false` e responde `long_job finished after 8s (blocking call)`.
- Claude, `out/claude-ask-lock2.mcp.jsonl`: `elicitation_sent` (`declared:true`), depois `elicitation_answer {"timeout":true}` 20 s depois.
- Codex, `out/codex-probe.mcp.jsonl`: `initialize` com `"protocolVersion":"2025-06-18"`, `"capabilities":{"experimental":{"codex/auth-change":{}},"elicitation":{"form":{},"url":{}}}` e `clientInfo` `codex-mcp-client` 0.172.0.
- Codex, `out/codex-ask-lock.mcp.jsonl`: `elicitation/create` (id 1000) respondido em 4 ms com `{"action":"cancel"}`.
- OpenCode, `out/opencode-probe.mcp.jsonl`: `initialize` com `"protocolVersion":"2025-11-25"`, `"capabilities":{"roots":{}}` e `clientInfo` `opencode` 1.19.6.
- Claude e Codex, `out/*-skill-lock-pointer.mcp.jsonl`: `resources/read` de `skill://otheater-codeword/SKILL.md` e de `skill://otheater-codeword/references/DETAIL.md`.
- Claude, `out/claude-skill-hint-nolock.summary.json`: rodada **sem travas** (ferramentas de arquivo e shell liberadas). O agente tentou achar a palavra varrendo o disco com comandos de shell (omitidos do arquivo) antes de usar as ferramentas de recurso do MCP; gastou 136 s e cerca de 224 mil tokens. Serve de aviso: sem as travas o cliente busca em qualquer lugar, e o resultado não mede o MCP.

### O que ficou [N] e por quê

- **OpenCode, linhas 3 a 6:** todas as rodadas com modelo falharam com `This API key has expired` (a chave do provedor `opencode/` da conta do dono; o `session/prompt` volta erro `-32603` em menos de 1 s; ver `out/opencode-skill-lock.summary.json`). Pelas regras da rodada, o spike **não faz login** e só usa modelos OpenAI (a lista do OpenCode só mostra os provedores `opencode`, `google` e `openrouter`, e o padrão é um modelo MiniMax). Falta renovar a chave ou apontar um modelo OpenAI no OpenCode e repetir `node src/run.ts opencode <skill|task|ask>` com `--lock`.
- **Elicitação pelo caminho da spec 2026-07-28** (resultado `input_required` e reenvio com `inputResponses`, em vez de um `elicitation/create` no meio da chamada): o servidor do spike só testa o `elicitation/create` clássico; o caminho novo ficou sem ser exercitado. Como o Claude Code já fala `2026-07-28`, é provável que só esse caminho funcione nele [N, hipótese].
- **`tasks/get`, `tasks/update` e `tasks/cancel`:** o servidor os implementa, mas nenhum cliente chegou a criar uma task, então nunca foram chamados. Fica [N] se o cliente os usaria direito.
- **`skills/list` e `skills/get`:** o servidor responde, mas nenhum cliente os chama; só dá para afirmar o que o cliente **não** faz.
- **Uma rodada por célula:** os resultados de "usa a skill" dependem do modelo e do prompt; a parte do handshake (linha 1) não depende.

## Como rodar

Sem dependências (JSON-RPC escrito à mão, cliente ACP de ndjson escrito à mão). Usa os adaptadores já instalados dos spikes `acp-claude` e `acp-codex`:

```
cd spikes/mcp-skills-tasks
OT_SPIKE_MODULES=<pasta spikes do checkout principal> node src/run.ts <claude|codex|opencode> <probe|skill|task|ask|task-ask> [--model trecho] [--lock] [--pointer] [--no-setting-sources] [--tag X]
```

- `--lock` bloqueia as ferramentas de arquivo e shell do cliente (Claude: `disallowedTools`; OpenCode: `OPENCODE_PERMISSION`; os pedidos de permissão que não citam o spike são negados). Sem isso o cliente sai buscando no disco.
- `--pointer` põe a URI da skill no prompt; sem ele o prompt é neutro.
- `--no-setting-sources` manda `_meta.claudeCode.options.settingSources: []` (só Claude).
- Os logs completos do ACP ficam fora do repositório, em `<tmpdir>/otheater-spikes/mcp-skills-tasks/`; `out/` guarda só o resumo e o log do servidor, limpos de caminhos do usuário.
- O servidor (`src/mcp-server.ts`) fala ndjson por stdio e publica: a skill `otheater-codeword` (`skill://otheater-codeword/SKILL.md` e `references/DETAIL.md`, com `sha256` e tamanho), `skills/list` e `skills/get`, a ferramenta `long_job` (task nova de `2026-07-28` ou antiga de `2025-11-25`, ou bloqueante quando o cliente não declara) e a ferramenta `ask_user` (`elicitation/create`).

Ambiente: Fedora (kernel 7.3.4), Node v24.18.0, 30 GB de RAM. Antes de cada bloco: `free -g` com 4 GB ou mais disponíveis. Nenhum login feito, nenhuma credencial lida, nenhum pacote instalado. Os clientes rodaram com o login que já existia na conta do dono.

## Fontes

- [S] modelcontextprotocol.io, página da extensão de skills (SEP-2640, "Final"), lida em 2026-11-28 por subagente.
- [S] modelcontextprotocol.io, página geral das extensões e a de tasks (`io.modelcontextprotocol/tasks`), e o rascunho `ext-tasks` no repositório da spec, lidos em 2026-11-28.
- [S] artigo da Anthropic "MCP servers can now ship skills, run tasks, and more with Claude" (2026-11-24), citado na N336.
- Os termos de uso dos provedores não entram nesta medição.

## Proposta para o P13 [proposta]

O dono decide; isto é só o que a medição sugere.

1. **`mcp.skills: off | role_prompts`**, padrão **`off`** até o P4. Nenhum dos clientes carrega skills de um servidor MCP sozinho (linhas 2 e 3), e `settingSources: []` não muda isso. Portanto o `role_prompts` não deve depender do cliente: o próprio OTheater lê a skill do papel (pelo servidor MCP dele, filtrada pelo papel) e **põe o texto no prompt do papel**, com a mesma aprovação por digest da N298. Dá para oferecer um segundo modo só de ponteiro (a URI no prompt, o cliente lê por `resources/read`), que funcionou no Claude e no Codex (linha 4), mas gasta mais tokens e depende do modelo [proposta de variante].
2. **`mcp.long_calls: block | task | auto`**, padrão **`block`**. Nenhum cliente declarou `io.modelcontextprotocol/tasks` na chamada de ferramenta (linha 5); o Claude só a declara no `server/discover`. O `task` ainda não funcionaria em nenhum dos três. `auto` fica como "`block` agora e `task` quando o cliente declarar a extensão no `_meta` da chamada", e o `ask_director` segue com a espera de `collab.ask_director.timeout`.
3. **Elicitation dos plugins:** o Claude não responde a um `elicitation/create` no meio da chamada e o Codex cancela na hora (linha 6). O pedido ao Produtor deve sair pela fila de aprovação do próprio OTheater, não pelo cliente.
4. **Versão do protocolo:** o servidor MCP do OTheater precisa atender três jeitos de falar: `server/discover` + `2026-07-28` sem estado (Claude), `initialize` `2025-06-18` (Codex) e `initialize` `2025-11-25` (OpenCode). Se o `@modelcontextprotocol/server` 2.4.0 atende o `server/discover` não foi verificado [N]; confira no P13.
5. **Repetir** a linha 3 a 6 do OpenCode quando a chave voltar, antes de fechar o P13.
