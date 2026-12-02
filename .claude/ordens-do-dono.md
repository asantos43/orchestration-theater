# Ordens permanentes do dono (OTheater)

Juntadas em 2026-11-25 a partir da memória local do Claude, que não vai junto com o clone. O [CLAUDE.md](../CLAUDE.md) traz as regras gerais e importa este arquivo, então qualquer clone (Linux, macOS ou Windows) já o lê. Quando uma ordem nova do dono vier, ela entra aqui também.

A `.claude/` é versionada de forma seletiva (dono, 2026-11-25). Ficam fora do git o `settings.local.json`, os `worktrees/` e o `launch.json` (que pode ter caminhos da máquina). Como o repositório é público, nada pessoal entra aqui: nenhum caminho com o nome do usuário, e-mail ou segredo.

## Decisões
- Toda dúvida ou decisão em aberto vai ao dono por múltipla escolha (AskUserQuestion), com a recomendada em primeiro e no máximo 4 perguntas por chamada. Depois registre a resposta em `docs/13` e, se for o caso, na seção 12 da arquitetura.
- Em toda pergunta de seleção múltipla, a última opção é "Todas acima", mesmo quando é a recomendada (aí leva o "(Recomendado)" no rótulo).
- Todo valor padrão novo vira uma chave de configuração, de preferência com vários modos. O que for escolha do Claude é marcado [proposta] e vai como pergunta ao dono.
- O Claude age como co-dono: atualiza tudo o que uma mudança toca (arquitetura, docs/13, planos) e propõe riscos e capacidades, marcando-os como proposta. A arquitetura e as decisões em aberto continuam com o dono.
- Toda situação que hoje só vai ao log (aviso, desvio, falha que degrada) também gera um evento no protocolo, para hooks e plugins.

## Branches, PRs, CI e merge
- Cada passo tem uma branch e um PR, sempre a partir da main e com arquivos próprios, sem branch sobre branch. Commit e push na branch são livres.
- Nunca use `git add -A`: adicione os arquivos por nome. Não faça force push nem rebase, e não crie repositório remoto.
- **Só um PR roda a CI por vez.** Disparar um workflow por `workflow_dispatch` também ocupa a vez. Os outros PRs fazem commit e esperam antes do push.
- **CI leve dos agentes** (dono, 2026-11-28; workflow `Agent CI`, `.github/workflows/agent-ci.yml`): roda no push de uma branch sem PR aberto, só no Linux e só com os testes afetados (sem cross, Chaos e Dist). Com PR aberto ela pula, porque a CI completa já cobre. O agente faz push da branch (sem PR) e lê o resultado: `gh run list --branch <branch> --workflow "Agent CI"`. Ela **não ocupa a vez** da CI completa. A variável `OT_AGENT_CI` (`affected`, `full` ou `off`) e `OT_AGENT_CI_SHARDS` (padrão 2) a ajustam (dono, 2026-11-28).
- **DCO em todos os commits** (dono, 2026-11-30, N379): todo commit leva `Signed-off-by` (`git commit -s`; num merge, `git merge --signoff`), inclusive os do Claude e dos agentes em nome do dono. A checagem `dco.yml` roda nos PRs. Só membros contribuem; PRs de fora são limitados pelo ajuste do GitHub, que o dono liga.
- A checagem da fila da CI completa ignora o `Agent CI`: `gh run list --json status,workflowName -q '[.[]|select(.workflowName!="Agent CI" and (.status=="in_progress" or .status=="queued"))]|length'` deve dar 0 antes do push de um PR.
- **Com a CI verde, o merge é feito sem pedir** (Fases 11, 11b e 11c, N319; desde 2026-11-29, as próximas fases, da 9b e da 10b em diante: "Pode seguir com as proximas fases com a dispensa de OK para merge.", N354), sempre por squash, e a branch é apagada depois.
- O repositório não tem proteção de branch, então `gh pr merge --auto` mescla na hora: confira antes `gh pr checks N`.
- Uma CI verde vale para outro commit com a mesma árvore.
- **macOS sem capacidade não bloqueia** (dono, 2026-12-01, N400): um job de macOS cancelado com a anotação "not acquired by Runner" e 0 passos conta como não rodado. Com o resto verde e uma reexecução tentada, o merge segue. Um job de macOS que rodou e falhou continua bloqueando.
- Na máquina do dono, o merge passa por `nota-de-passagem/merge-pr.sh` e `ci-tree.sh`. Esses scripts não estão no git e têm caminhos fixos daquela máquina. Em outra máquina, use `gh pr merge N --squash --delete-branch` depois de conferir os checks.
- Antes do primeiro PR numa máquina nova, confira se a conta ativa do `gh` tem push no repositório: `gh api repos/asantos43/orchestration-theater --jq .permissions.push` deve dar `true`. Se der `false`, peça ao dono para trocar a conta (`gh auth login` ou `gh auth switch`); não faça login por ele.
- As ondas dos planos das fases começam sem pedir ok.
- **Bugs viram issues** (dono, 2026-12-01: "Melhor lançar esses erros no issues do repo para vc nao se perder."): cada bug que o dono relata vira um issue com o rótulo `bug`, antes ou junto da correção. O issue diz a causa conhecida e a branch da correção, com as marcas [V], [S] e [N] e sem caminhos com o nome do usuário. O PR da correção leva `Closes #N`.

## Execução e recursos
- Subagentes de código rodam com `model: sonnet` e `effort: high`; a conversa principal planeja e confere. Com a CI leve (acima), até 5 agentes de código ao mesmo tempo; sem ela, no máximo 3. Os agentes de código não rodam vitest local: rodam só `tsc` e eslint/prettier nos arquivos tocados, fazem push da branch (sem PR) e leem a CI leve.
- O que for independente roda em paralelo: chamadas de ferramenta, subagentes, trabalho adiantado. Fica em série o que depende de outro resultado, o que mexe nos mesmos arquivos e o que espera o dono.
- Memória:
  - o orquestrador roda `vitest run --maxWorkers=2`, um vitest por vez (os agentes de código não rodam vitest, ver acima);
  - rode o eslint e o prettier só nos arquivos tocados;
  - o `eslint .` inteiro passa de 6 GB de heap: use `NODE_OPTIONS=--max-old-space-size=8192`;
  - rode `pnpm verify:docs` quando mexer em docs.
  - se o Opera estiver aberto e faltar memória, o Claude pode fechá-lo (dono, 2026-12-01): `kill -TERM` só no processo principal (o `opera` sem `--type=`), nunca `pkill` nem `killall`, e avisa o dono em uma linha.
- Esperas:
  - nunca use `pgrep -f` com um padrão que aparece no próprio comando;
  - todo comando leva `timeout`;
  - no fim de cada passo, pare as tarefas de espera que sobrarem.
- Testar automaticamente o máximo (dono, 2026-11-25): o dono tem pouco tempo para testes manuais. O que der para testar sozinho (API local com `packages/client`, TUI com o fake-agent, rodadas reais baratas) o Claude testa; o roteiro manual fica só com o que exige o dono (login oficial, olhar visual, PR real na conta dele) e diz o que já foi coberto.
- Rodadas reais com Claude Code, Codex e OpenCode (modelos OpenAI) estão autorizadas sem ok por rodada, usando modelos baratos. Nessas rodadas:
  - nunca leia credenciais (`~/.claude`, `~/.codex`, `~/.config/opencode`, `~/.config/gh`, perfis de teste);
  - nunca faça login pelo dono;
  - confira memória e disco antes;
  - use `timeout`.

## Segurança (o repositório é público)
- Nenhum segredo, chave, token, e-mail ou caminho com o nome do usuário entra em código, teste, fixture, log ou doc.
- Nada é publicado: nenhum release, tag, `gh release` ou `npm publish`. Não dispare o workflow de release e não defina variáveis nem segredos do GitHub.
- Não instale serviço ou tarefa real na máquina (no Windows, nada de `schtasks` de verdade) e não rode o instalador contra o perfil real.
- Não use o chaveiro real (no Windows, o Credential Manager). Não mate processos de outros, não use `taskkill /im` por nome e não use privilégio de administrador.

## Estilo
- Responda em português do Brasil, no horário de São Paulo (UTC-3), em mensagens curtas.
- Marque cada informação: [V] verificada localmente, [S] fonte secundária, [N] não confirmada.
- Termos de uso dos provedores: sempre cite a fonte e a data.
- Commits terminam com `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` e levam o `Signed-off-by` (N379). O corpo dos PRs termina com `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.
