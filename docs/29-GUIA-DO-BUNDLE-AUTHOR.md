# 29 — Guia do `bundle-author` (D13, N351)

> Para quem vai criar um bundle, com ou sem a ajuda do workflow pronto `bundle-author`. O desenho está no [docs/28](28-PLANO-DA-FASE-11C.md) (P15). Este guia diz o que o workflow e os dois comandos fazem hoje, que chaves ligam e o que eles **nunca** fazem.
>
> Marcas: **[V]** verificado no código ou com o `tsc` em 2026-11-29; **[S]** fonte secundária; **[N]** não confirmado (os testes foram escritos, mas o vitest só roda na CI). Tudo o que é escolha do Claude e não decisão do dono vem como **[proposta]**. Este guia inteiro é [proposta] (o plano pede "um guia curto").

## 1. O que há

| Peça | O que faz |
|---|---|
| `ot bundle new <pasta>` | cria o esqueleto de um bundle: o `bundle.yaml`, as pastas das seções e um `docs/README.md` (para o esqueleto já passar no `validate`). Com `--plugin`, também um plugin mínimo (um servidor MCP em TypeScript com o `@otheater/sdk`). Roda local, **sem daemon** **[V]** |
| `ot bundle validate <pasta>` | roda o validador do instalador e mostra o que o bundle traria e pediria (seções, itens, permissões, hash), sem instalar e sem assinar. Sai com 1 se o bundle não vale **[V]** |
| `validate_bundle` | o tipo de passo de workflow que faz a mesma conferência dentro de um workflow **[V]** |
| `deliver_bundle` | o tipo de passo que entrega o rascunho (pasta ou PR) **[V]; [proposta]** |
| `bundle-author` | o workflow pronto que usa os passos acima (seção 3) **[V]** |

A rota `POST /v1/bundles/validate` (corpo `{path}`) é o que o `ot bundle validate` chama; a resposta é `200` com `valid: true` e a prévia, ou `valid: false` com o motivo, o caminho e a mensagem **[V]; [proposta]**.

## 2. `ot bundle new` e `ot bundle validate`

```
ot bundle new minha-pasta                # esqueleto sem plugin
ot bundle new minha-pasta --plugin       # com um plugin mínimo em TypeScript
ot bundle new minha-pasta --id meu-kit   # o id do bundle, em vez do nome da pasta
ot bundle validate minha-pasta           # prévia sem instalar; --json para a resposta crua
```

- A pasta tem de não existir ou estar vazia; senão o comando recusa e **não grava nada** **[V]**.
- O id vem do nome da pasta (`idFromFolder`, em minúsculas, só letras, números, `-` e `_`) ou de `--id`. Um id que não pode ser id é erro de uso **[V]; [proposta]**.
- A versão inicial é `0.1.0`. O `bundle.yaml` do esqueleto leva o hash do `docs/README.md`; nunca vem com assinatura **[V]**.
- `--plugin` cria `plugins/<id>/` com `plugin.yaml`, `package.json` (depende do `@otheater/sdk`), `tsconfig.json` e `src/server.ts` (uma ferramenta, com `servePlugin`) **[V]; [proposta]**. O código não é compilado nem instalado.
- O `validate` termina dizendo que nada foi instalado nem assinado.

Depois de preencher as seções, o bundle é instalado como qualquer outro: `ot bundle install <pasta>` mostra a prévia de permissões, pede o ok e confere o hash. Um bundle sem assinatura segue `bundles.packages.unsigned` **[V]**.

## 3. O workflow `bundle-author`

Definição em `packages/daemon/src/workflows/definitions/bundle-author.yaml` (embutida em `ready-yaml.ts`; um teste confere que os dois textos são iguais), instalada na biblioteca a cada subida do daemon, como os outros prontos. **Sem gatilho**: só roda quando alguém o inicia **[V]; [proposta]**.

Os passos, em ordem:

1. **`gather`** (`agent`, papel Diretor): reúne o pedido (o domínio, os papéis, as ferramentas) numa conversa.
2. **`draft`** (`agent`, papel autor): escreve os arquivos do bundle como uma lista `{path, content}`. Se `bundle_author.generate_plugin_code` estiver `on`, inclui também o código do plugin.
3. **`validate`** (`validate_bundle`): o daemon sela o rascunho (escreve ele mesmo o `bundle.yaml`, com os hashes) numa pasta temporária e roda o validador do instalador. Um rascunho que não vale **não falha o passo**: ele devolve `valid: false` e o protocolo ganha `bundle.draft.invalid` com o motivo, o caminho e o texto do validador **[V]; [proposta]**.
4. **`ask`** (`approval`): mostra a prévia do que o bundle traria e pediria. Com `Deny`, nada é entregue.
5. **`deliver`** (`deliver_bundle`): entrega conforme `bundle_author.delivery` (seção 4). Confere de novo o rascunho e o hash aprovado antes de gravar **[V]; [proposta]**.

O agente **nunca escreve o `bundle.yaml`**: quem calcula os hashes e o monta é o daemon (`sealDraft`). Um caminho que sai da pasta, um `bundle.yaml` dentro dos arquivos ou uma lista vazia dão `draft_files` **[V]; [proposta]**.

### O que ele nunca faz

- **Não instala.** Nada vai para a biblioteca, para o registro de plugins ou para o de papéis; os testes conferem que nada ficou instalado **[N: testes não rodados localmente]**.
- **Não assina.** O bundle entregue não tem `bundle.yaml.sig`.
- **Não escreve em público sem aprovação.** O `deliver_bundle` conta como escrita pública `push` (`publicWrites`), então o validador do motor exige uma `approval` antes dele, em qualquer modo **[V]**.

## 4. As chaves

| Chave | Modos | Padrão | Efeito |
|---|---|---|---|
| `bundle_author.delivery` | `folder`, `pr` | `folder` | onde o rascunho aprovado vai parar |
| `bundle_author.generate_plugin_code` | `on`, `off` | `on` | `off`: o rascunho só traz dados; arquivos de plugin no rascunho dão `draft_files` ([proposta]) |
| `bundle_author.output_dir` | `auto` ou uma pasta | `auto` (`<data>/bundle-drafts`) | a pasta que guarda os rascunhos no modo `folder`, e a pasta do repositório (`bundles/` por padrão) no modo `pr` ([proposta]) |

- **`folder`**: grava em `<output_dir>/<id>-<versão>/`. Uma pasta que já existe é recusada; o workflow não sobrescreve.
- **`pr`**: faz tudo num `git worktree` temporário do repositório do projeto (o checkout do usuário não é tocado), na branch `bundle-author/<id>-<versão>`, com os arquivos em `bundles/<id>-<versão>/`; o push e o PR (rascunho, ou *draft*) passam pelo diário de efeitos e pela aprovação do passo `ask`. O worktree temporário é removido no fim **[V: o código; N: os testes, rodados só com um repositório git local e o `FakeCodeHost`]**.

## 5. Os eventos

Os dois estão no catálogo do protocolo (221 tipos) e no registro do daemon (223):

- `bundle.draft.created`: `bundleId`, `version`, `delivery`, `location` (a pasta, ou o endereço do PR, ou a branch), `files`, `plugin` e `hash`. Não leva o conteúdo dos arquivos.
- `bundle.draft.invalid`: `bundleId` e `version` (nulos se o rascunho não tinha cabeçalho legível), `reason` (um motivo do `bundle.rejected` ou `draft_files`), `path` e `detail`.

Cada um vai também ao log. Nenhum evento novo leva segredo.

## 6. Como foi testado

Sem nada real: o agente é o `fake-agent` (as respostas por nó), o plugin é um servidor MCP de mentira, o git é um repositório local numa pasta temporária e o host de código é o `FakeCodeHost` **[V: o desenho dos testes; N: ainda não rodaram no vitest]**. Os arquivos: `bundle-author.e2e.test.ts` (o caminho feliz com plugin em `folder` e em `pr`, `Deny`, rascunhos inválidos, a simulação com o `fake-agent`), `draft.test.ts`, `validate.test.ts`, `bundle-new.test.ts`, `bundles.test.ts` (a rota) e `config.test.ts` (as três chaves).

## 7. O que ainda não faz

- Não há uma rodada com um cliente real (Claude Code, Codex ou OpenCode) escrevendo o bundle **[N]**; o aceite do P15 usa o `fake-agent`.
- O workflow não compila nem testa o código do plugin que gera: o `validate_bundle` confere o bundle (manifesto, seções, hashes e permissões), não o TypeScript do servidor.
- O modo `pr` empurra para o remoto do repositório do projeto; não cria repositório.
- O bundle de exemplo `tech-docs` (P16) é gerado por ele, com o `fake-agent`, e conferido contra o escrito à mão: é o passo seguinte.
