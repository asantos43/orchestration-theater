<!-- SPDX-License-Identifier: MPL-2.0 -->

# Spike phase9b (Fase 9b, P16: o roteiro do Windows da agenda)

Código descartável (N33). É o roteiro que **o dono** roda no Windows para o que a CI não prova: o agendador disparar com a **tela travada** e depois de a máquina **dormir** (Modern Standby). O critério e o que a CI já cobre estão em [docs/reference/phase9b-acceptance.md](../../docs/reference/phase9b-acceptance.md), seção "O que fica para o roteiro do Windows"; o plano é [docs/30](../../docs/30-PLANO-DA-FASE-9B.md) (P9, o gatilho do sistema, e P16).

Legenda: **[V]** verificado localmente; **[S]** fonte secundária; **[N]** não confirmado. **[proposta]** é escolha do Claude.

**O script não foi executado por ninguém [N].** Foi escrito no Linux, sem PowerShell na máquina, e só foi lido com cuidado, sem parser. O resultado do Windows fica **[N]** até o dono rodar. Nenhum agente roda este roteiro.

## O que o script faz e o que ele NÃO faz

- Usa um **perfil de teste** numa pasta temporária (`%TEMP%\ot-agenda-<id>\data`), passada como `--data-dir` em toda chamada e também em `OT_DATA_DIR`. Nunca toca em `%LOCALAPPDATA%\OTheater`.
- O `config.yaml` de teste usa `adapters.vault: encrypted-file`: **não** usa o Credential Manager. Não lê credenciais, não faz login, não guarda senha e não pede administrador (se o PowerShell estiver como administrador, só avisa). O cofre sobe trancado, o que basta, porque nada aqui chama cliente real **[N]** (trancado, ele sobe na CI; no Windows ninguém viu).
- A tarefa de teste é o workflow `ot-agenda-teste` **[proposta]**: um passo `code` que roda `scripts/stamp.mjs` (anota a hora e o id da execução em `stamp.txt`). Sem modelo, sem cliente real, sem rede. É um workflow de usuário, e não uma tarefa `task-...`, porque as tarefas só se criam pelo Diretor (MCP), sem comando nem rota. Por isso a agenda leva um cenário (`--scenario`), aberto com `ot chat --repo <projeto de teste> --non-interactive` e stdin vazio; que abrir o cenário não acorda um cliente real é **[N]**.
- Antes de começar, **para** se já existir uma tarefa agendada `otheater-run-*` no seu usuário (o gatilho real do OTheater). O motivo: o daemon de teste reconcilia os gatilhos desse prefixo e poderia mexer no real. Para rodar o roteiro, apague ou renomeie o gatilho real antes.
- No fim, apaga as agendas (`ot schedule rm`), para o daemon de teste **por pid** (`taskkill /PID <pid> /T /F`, nunca por nome), apaga um `otheater-run-*` que tenha sobrado (só o do teste, porque o pré-teste garantiu que não havia outro) e remove a pasta temporária.

## Como rodar

Pré-requisitos: `ot`, `node` e `git` no `PATH` (ou `OT_BIN` com o caminho do `ot`). Num PowerShell **comum**, na pasta `spikes\phase9b`:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows-agenda.ps1
# ou, com mais tempo para pôr a máquina para dormir (padrão: 15 min):
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows-agenda.ps1 -MinutosStandby 20
```

Conecte o carregador (um notebook no modo bateria pode ter outro plano de energia, e isso muda o resultado). Se algo exigir administrador, o script para e diz.

1. **Agenda 1 (tela travada).** O script cria uma agenda que dispara em agora + 4 min (`--os-trigger off`: só o daemon dispara) e diz o horário. Você **trava a tela com Win+L**, espera passar do horário, destrava e aperta Enter.
2. **Agenda 2 (Modern Standby).** O script mostra o `powercfg /a`, cria uma agenda para agora + `-MinutosStandby` min (com o gatilho do sistema no padrão `next_due`, que usa a tarefa agendada com `WakeToRun`) e diz o horário. Você **põe a máquina para dormir** (Iniciar, Energia, Suspender), a **acorda depois do horário**, volta ao PowerShell e aperta Enter.
3. O script lê o histórico das duas, grava `out\windows-agenda.txt` e pergunta se você quer olhar a aba Agenda na TUI. Se quiser, abra **outro** PowerShell e rode o `ot tui --data-dir <pasta de teste>` que o script imprime; aperte **F9**.
4. Aperte Enter no primeiro PowerShell: ele limpa tudo.

Se o script morrer no meio, o `finally` limpa do mesmo jeito. Se a máquina for desligada, sobra só a pasta `%TEMP%\ot-agenda-*` (apague) e, talvez, a tarefa `otheater-run-next` (`schtasks /delete /tn otheater-run-next /f`).

## O que observar

Em `out\windows-agenda.txt`, para cada agenda:

- **A linha da execução**: `estado=fired` ou `finished` (disparou) e `estado=missed` (o daemon viu que perdeu o horário). Num disparo sem atraso o estado vai a `finished` com o `workflowRunId` preenchido; com a máquina dormindo, o que importa é se foi `fired`/`finished` (acordou e disparou) ou `missed` (perdeu e registrou).
- **O `lateMs`**: quanto passou do horário até o disparo. É `firedAt - scheduledFor`, calculado pelo script, uma **aproximação [N]** do `lateMs` do evento `schedule.fired` (a API de histórico não traz o campo; o evento traz). Tela travada: espera-se um atraso de alguns segundos (o `schedule.check_every` padrão é 10 s). Máquina dormindo: o atraso é o tempo até acordar, mais o do próximo ciclo.
- **O `stamp.txt`**: uma linha por execução do script de teste. Uma agenda `fired` sem linha no `stamp.txt` é um defeito do passo, não da agenda.
- **O `powercfg /a`** e a linha "Modern Standby": a heurística é "há `S0` na parte antes de `not available`/`não estão disponíveis`" **[N]**; leia o texto cru, que também fica no relatório.
- **A aba Agenda (F9)** na TUI: as duas agendas, o estado e as execuções coincidem com o relatório?
- **O gatilho do sistema** (`schtasks`, no fim do relatório): a tarefa `otheater-run-next` existiu durante a agenda 2, com o próximo disparo no horário dela.

Hipóteses a confirmar ou derrubar, todas **[N]**: (a) com a tela travada o daemon dispara no horário, porque o processo continua rodando; (b) com a máquina dormindo em Modern Standby, o `WakeToRun` da tarefa agendada acorda a máquina no horário ou o daemon dispara ao acordar (com atraso) ou registra `missed`; (c) o `StartBoundary` de uma tarefa agendada com horário em UTC (`Z`) cai na hora certa no Windows; (d) o `schedule.keep_awake` (`while_running`) não impede o sono pedido por você. Qualquer diferença disso é um achado, e não uma falha do roteiro: cole o `out\windows-agenda.txt` (sem nada pessoal; ele não tem token nem caminho com seu usuário, mas confira) onde o orquestrador disser.

## Resultado

**[N]**: o dono ainda não rodou. Quando rodar, o orquestrador registra aqui e em [docs/reference/phase9b-acceptance.md](../../docs/reference/phase9b-acceptance.md) o que o Windows mostrou, com a data e a versão do Windows.
