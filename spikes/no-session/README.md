<!-- SPDX-License-Identifier: MPL-2.0 -->

# Spike no-session (Fase 10b, P1: medição)

Código descartável (N33). Mede o que a Fase 10b ([docs/31](../../docs/31-PLANO-DA-FASE-10B.md), D3 a D6; [arquitetura §5.21](../../docs/framework-ideas/arquitetura.md); N355 em [docs/13](../../docs/13-DECISOES-EM-ABERTO.md)) afirma sem ter medido: **os clientes e o cofre dependem da sessão do usuário?** A hipótese de partida é que rodar sem login muda o instalador e o adaptador do cofre, não o núcleo do daemon.

Nada em `packages/` mudou. Medido em 2026-11-29 (UTC-3), Fedora, kernel 7.3.4, Claude Code 2.1.329, Codex 0.172.0, OpenCode 1.19.6.

Legenda: **[V]** verificado localmente; **[S]** fonte secundária (documentação, com URL e data); **[N]** não confirmado. **[proposta]** é escolha do Claude, para o dono decidir.

## Resultado em uma linha

Local, Linux: os três clientes responderam sem sessão nos três ambientes **[V]**, e o `encrypted-file` abriu e fechou sem sessão **[V]**; o Secret Service **não** responde sem sessão **[V]**. Na CI (seção 3), o daemon e o fake-agent sobem sem login nos três sistemas, com o cofre trancado **[V]**; os candidatos sem senha que funcionaram sem login são o `systemd-creds` (Linux) e o DPAPI na tarefa S4U (Windows) **[V]**; no macOS, o Keychain do usuário não abre num LaunchDaemon **[V]**. Os clientes reais no Windows sem sessão dependem do roteiro do dono **[N]**.

## Limite da medição local (leia antes das tabelas)

`setsid` e `env -i` **não criam um boot sem login**: o `$HOME` continua o mesmo (os logins dos clientes são arquivos nele), o chaveiro do kernel `@u` continua existindo e o processo roda sob a sessão do dono. Só se tirou o que o cliente enxerga da sessão. Por isso:

- `control`: ambiente mínimo **mais** as variáveis de sessão (`DBUS_SESSION_BUS_ADDRESS`, `XDG_RUNTIME_DIR`, `DISPLAY`, `WAYLAND_DISPLAY`, `XAUTHORITY`, `XDG_SESSION_TYPE`). Difere do `nosession` só nelas.
- `nosession`: `setsid -w env -i HOME PATH USER LANG`, stdin de `/dev/null`, sem aquelas variáveis.
- `nosession-hidden`: o `nosession` dentro de `bwrap --dev-bind / / --tmpfs /run/user`, que esconde o barramento de usuário e o socket do chaveiro.
- As variáveis `CLAUDE*`, `ANTHROPIC*` e `OPENAI*` do processo pai foram removidas dos três (o pai é uma sessão do Claude Code).
- Nunca se leu nem listou `~/.claude`, `~/.codex`, `~/.config/opencode`, `~/.config/gh`. Nada foi gravado no chaveiro real.

## 1. Clientes x ambiente (Linux local)

Comando: prompt "Responda só: ok", modelo barato, modo não interativo, `timeout 120`. "Respondeu" é saída 0 e a palavra `ok` no stdout. Scripts: [`run-clients.sh`](run-clients.sh), [`lib-env.sh`](lib-env.sh); dados brutos (já sem tokens, e-mails e caminhos do usuário): [`results/clients.jsonl`](results/clients.jsonl).

| Cliente (comando) | control | nosession | nosession-hidden |
| --- | --- | --- | --- |
| Claude Code (`claude -p --model haiku --effort low --tools "" --no-session-persistence`) | saída 0, respondeu, 4 s **[V]** | saída 0, respondeu, 4 s **[V]** | saída 0, respondeu, 3 s **[V]** |
| Codex (`codex exec --skip-git-repo-check --ephemeral -s read-only -m gpt-6-luna`) | saída 0, respondeu, 3 s **[V]** | saída 0, respondeu, 3 s **[V]** | saída 0, respondeu, 5 s **[V]** |
| OpenCode (`opencode run -m openai/gpt-6-luna`) | saída 0, respondeu, 8 s **[V]** | saída 0, respondeu, 7 s **[V]** | saída 0, respondeu, 7 s **[V]** |

Leitura **[V]** para esta máquina, **[N]** para as outras:

- Nenhum dos três precisou de sessão gráfica, de barramento D-Bus ou de terminal: as credenciais estão em arquivos sob `$HOME`. Isso é consequência do `HOME` ter ficado igual; num boot sem login o `$HOME` também existe, então a conclusão tende a valer, mas só a CI com o daemon completo e o repositório confirma o conjunto **[N]**.
- Claude Code escreveu no stderr um aviso de que o login pode expirar numa data próxima (omitida aqui) e de que a renovação não prolonga o prazo (o aviso aparece nos três ambientes). A documentação sugere `claude setup-token` para trabalho sem navegador (seção 4) **[V]** (aviso) e **[S]** (sugestão). Um daemon sem login precisa de um caminho para renovar esse login: **[proposta]** o evento do protocolo `daemon.notice` com o aviso, e a renovação continua sendo do dono.
- OpenCode com `openai/gpt-5.4-mini` falhou nas rodadas anteriores desta medição com a mensagem de que o modelo não é aceito "when using Codex with a ChatGPT account". O provedor `openai` do OpenCode, nesta máquina, autentica com a conta ChatGPT, então só aceita os modelos dela; a medição passou a usar `openai/gpt-6-luna` **[V]**.
- Os modelos nesta tabela são os baratos que a conta de cada cliente aceitou hoje; trocam por `OT_NS_MODEL_CLAUDE`, `OT_NS_MODEL_CODEX`, `OT_NS_MODEL_OPENCODE`.
- Onde cada cliente guarda o login (de onde vem a dependência da sessão): Claude Code, em `~/.claude/.credentials.json` no Linux, no Keychain no macOS com esse arquivo de reserva, e em `%USERPROFILE%\.claude\.credentials.json` no Windows **[S]** (https://code.claude.com/docs/en/authentication, acesso 2026-11-29); Codex, em `~/.codex/auth.json` ou no repositório de credenciais do sistema, conforme `cli_auth_credentials_store` (`file`, `keyring`, `auto`, `ephemeral`) **[S]** (https://learn.chatgpt.com/docs/auth, acesso 2026-11-29); OpenCode: a documentação oficial consultada não diz **[N]** (https://opencode.ai/docs/providers/ e https://opencode.ai/docs/cli/, acesso 2026-11-29; fontes de terceiros apontam `~/.local/share/opencode/auth.json`, não confirmado).

## 2. Cofre x ambiente (Linux local)

Scripts: [`probe-vaults.sh`](probe-vaults.sh), [`vault-probe.mjs`](vault-probe.mjs); dados: [`results/vaults.jsonl`](results/vaults.jsonl). O Secret Service só foi **sondado** (estado do barramento, busca de um atributo que não existe, leitura de uma entrada que não existe); nada foi gravado no chaveiro real. O `encrypted-file` rodou numa pasta temporária, com senha de teste.

| Cofre / sonda | control | nosession | nosession-hidden |
| --- | --- | --- | --- |
| Barramento de usuário (`busctl --user status`) | responde **[V]** | falha: `$DBUS_SESSION_BUS_ADDRESS and $XDG_RUNTIME_DIR not defined` **[V]** | idem **[V]** |
| `org.freedesktop.secrets` no barramento | registrado (1) **[V]** | 0 (não há barramento) **[V]** | 0 **[V]** |
| Secret Service (`secret-tool search`) | não sondado de propósito (poderia abrir pedido de senha na tela do dono) | falha: `Cannot autolaunch D-Bus without X11 $DISPLAY` **[V]** | idem **[V]** |
| `@napi-rs/keyring`, store `secret-service` (o padrão do vault-keyring) | não sondado | erro de plataforma (`DBus error ... set your DBUS_SESSION_BUS_ADDRESS`) **[V]** | idem **[V]** |
| `@napi-rs/keyring`, store `auto` (cai no chaveiro do kernel) | não sondado | respondeu "sem entrada", sem erro **[V]** | idem **[V]** |
| Chaveiros do kernel `@u`, `@s` (só `keyctl describe`) | existem **[V]** | existem **[V]** | existem **[V]** |
| `encrypted-file` (`EncryptedFileVault`, pasta temporária) | nasce trancado, recusa leitura trancado, `roundTrip` ok, reabre trancado, precisa de senha para reabrir **[V]** | idem **[V]** | idem **[V]** |
| Daemon `--non-interactive` com `encrypted-file` (esperado: sobe trancado, `daemon.notice vault_locked`) | **[N]** localmente; na CI, sobe trancado no Linux e no macOS **[V]** (seção 3) | idem | idem |

Leitura:

- O Secret Service **depende da sessão** **[V]**: sem `DBUS_SESSION_BUS_ADDRESS` e `XDG_RUNTIME_DIR` ele não é alcançável, com ou sem o socket escondido. É o que o `linuxStore: secret-service` (padrão) faria num boot sem login.
- O store `auto` não falhou, mas ele só responde porque o chaveiro do kernel existe aqui **[V]**; o chaveiro `@u` do kernel é **volátil** (some no reboot) e, num boot sem login, o `@u` do usuário só existe enquanto houver processo dele. Se isso serve de cofre para um daemon de longa duração é **[N]** (a CI mede a gravação e a leitura da chave de teste no contexto sem login, em `keyctl add` no `linux-extras.sh`).
- O `encrypted-file` funciona sem sessão **[V]**, mas só desbloqueia por senha digitada em terminal: sem terminal, o daemon sobe trancado **[V]** (código lido em 2026-11-29: `packages/adapters/vault-file/src/vault.ts` e o `daemon.notice vault_locked` do `cli.ts`). Quem destranca depois, e como, é a lacuna que o adaptador **[proposta]** abaixo cobre.
- **O daemon com o cofre não rodou localmente**: o `dist` do checkout principal é de 2026-11-20, não conhece `--non-interactive` nem `clients.adapters` e falha na validação dos prompts (`Invalid prompts (7 problems)`). Construir de novo aqui (`pnpm install` e `tsc -b`, mais de 6 GB de heap) não cabia nos cerca de 7 GB livres. A CI (seção 3) mediu o mesmo com o código atual: o daemon sobe trancado sem sessão **[V]**.
- `systemd-creds` (candidato nativo sem senha): não foi medido localmente (exige root); na CI, cifra e decifra como root e como usuário, sem login **[V]** (seção 3).

## 3. Medição em CI

Workflow: [`.github/workflows/spike-no-session.yml`](../../.github/workflows/spike-no-session.yml) **[proposta]** (só `workflow_dispatch`; ubuntu, windows e macos; `timeout-minutes` curto; só ids e segredos de teste; só no runner; nada é publicado). Cada job instala, constrói, roda a sonda e escreve o resumo em `$GITHUB_STEP_SUMMARY`; o JSON vai como artefato com retenção de 1 dia (`no-session-<os>`). Rodou em 2026-11-29 ([execução 46335410197](https://github.com/asantos43/orchestration-theater/actions/runs/46335410197)), num gatilho de `push` provisório da branch (o `workflow_dispatch` exige o arquivo na main), já retirado; a segunda rodada mediu a tarefa S4U do Windows.

A sonda ([`ci/service-probe.mjs`](ci/service-probe.mjs)) sobe o daemon do repositório (`daemon --data-dir D --non-interactive`, cofre `encrypted-file`, pasta temporária), espera o `api.json`, chama a API pelo endereço dele, sobe o `fake-agent` e faz um `initialize` de ACP. Ela roda duas vezes: no contexto normal do runner (controle) e no contexto sem sessão.

| Sistema | Contexto sem sessão | O que o job mede | Resultado |
| --- | --- | --- | --- |
| ubuntu | `loginctl enable-linger`, sessões encerradas, `user@<uid>.service` iniciado, sonda como unit de `systemd-run --user` (sem `DISPLAY`, sem sessão); `systemd-creds` como root | daemon e fake-agent sobem? o barramento de usuário existe sem sessão? há Secret Service? `systemd-creds` (usuário e root), chaveiro do kernel | Daemon e fake-agent sobem na unit de `systemd-run --user`, sem login (só a sessão de classe `manager` do próprio `user@1001`) **[V]**; o daemon sobe trancado ("The vault is locked") **[V]**; barramento de usuário existe **[V]**; **sem Secret Service** **[V]**; `systemd-creds` cifra e decifra no escopo do usuário e como root (chave do host, sem TPM2) **[V]**; o chaveiro `@u` do kernel **falha** sem sessão **[V]** |
| windows | tarefa de teste com `Register-ScheduledTask` e principal `-LogonType S4U`, disparada por `schtasks /run` | daemon e fake-agent sobem na tarefa? DPAPI do usuário e da máquina; um blob DPAPI gravado fora abre na tarefa e o contrário; Credential Manager (`cmdkey`) | Na primeira rodada, o `schtasks /create /ru <usuário> /NP` **pediu a senha** e a tarefa não foi criada **[V]**. Na segunda ([execução 46341447082](https://github.com/asantos43/orchestration-theater/actions/runs/46341447082)), o `Register-ScheduledTask` S4U criou a tarefa sem senha (`LogonType=S4U`, `RunLevel=Limited`) **[V]**; ela rodou na sessão 0, sem interação (`UserInteractive=false`), com o perfil do usuário carregado **[V]**; daemon e fake-agent subiram, o daemon trancado **[V]**; DPAPI do usuário e da máquina funcionam na tarefa, e um blob DPAPI do usuário gravado num contexto abre no outro, nos dois sentidos **[V]**; o Credential Manager (`cmdkey`) grava, lista e apaga na tarefa **[V]**. O usuário do runner é administrador (`runneradmin`); com usuário comum é **[N]**. O acesso à rede de uma tarefa S4U não foi medido **[N]** |
| macos | LaunchDaemon de teste com `UserName`, `sudo launchctl bootstrap system` | daemon e fake-agent sobem? `launchctl managername`; o Keychain do usuário abre (`security`), grava e lê? | Daemon e fake-agent sobem no LaunchDaemon com `UserName=runner` (`managername` = `System`) **[V]**; daemon trancado **[V]**; o Keychain de login do usuário **não abre** ("User interaction is not allowed", exit 36) e **não grava** (exit 195); a lista de chaveiros fica só com o do sistema **[V]**. No controle (Aqua), grava e lê **[V]** |

Leitura: no Linux, o `systemd-creds` do usuário é o candidato sem senha que funciona sem login **[V]**; no Windows, a tarefa S4U alcança o DPAPI do usuário e o Credential Manager sem senha guardada **[V]**, então o DPAPI é o candidato lá; no macOS, um LaunchDaemon não alcança o Keychain do usuário, então o cofre sem login lá precisa do Keychain do sistema (exige root) ou de outro meio **[V]** para o que foi medido, **[N]** para as alternativas. O runner é descartável e não é a máquina do dono: o boot real sem login (sem nenhum processo do usuário antes) fica **[N]**.

## 4. Termos de uso: rodar com assinatura, sem atendimento, como serviço

Acesso a todas as fontes em 2026-11-29. Não é parecer jurídico. Termos mudam: reconfira antes de decidir.

**Claude Code**

- A documentação oficial diz que o OAuth (assinatura) é destinado a quem comprou os planos e desenhado para o uso comum do Claude Code; para quem constrói produtos ou serviços a orientação é chave de API. Diz também que os limites anunciados dos planos pressupõem uso individual comum e que, para dúvidas sobre o método permitido, se fala com vendas. **[S]** https://code.claude.com/docs/en/legal-and-compliance
- A mesma página não permite a terceiros oferecer o login do Claude.ai nos seus aplicativos nem "coletar, guardar ou intermediar" as credenciais; ressalva que não impede o usuário final de entrar no binário sem modificação com a própria assinatura. **[S]** idem.
- Os Termos de Consumo (seção 3, item 7, vigência 2025-10-08) proíbem acessar os Serviços por meios automatizados ou não humanos, salvo por chave de API ou onde a Anthropic permitir explicitamente. Se um daemon que roda o `claude` sem atendimento, com a assinatura, cai nisso é **[N]** (não há texto que diga sim ou não para esse caso). **[S]** https://www.anthropic.com/legal/consumer-terms
- A documentação de autenticação oferece `claude setup-token` para CI, scripts e ambientes sem login por navegador: token de um ano, vinculado à assinatura (Pro, Max, Ultra, Team ou Enterprise), lido pela variável `CLAUDE_CODE_OAUTH_TOKEN`. Ela descreve a capacidade, não diz que é permitido em qualquer caso. **[S]** https://code.claude.com/docs/en/authentication

**Codex**

- A documentação oficial recomenda chave de API como padrão para automação e descreve, como caminho avançado, manter o login da conta ChatGPT em "trusted CI/CD runners": um `auth.json` por runner ou fila serial de jobs, nunca compartilhado entre máquinas ou jobs simultâneos, e nunca para repositórios públicos. A página diz que a recomendação é chave de API e que esse fluxo é para quem precisa rodar como a própria conta Codex. **[S]** https://learn.chatgpt.com/docs/auth/ci-cd-auth (redirecionada de https://developers.openai.com/codex/auth/ci-cd-auth)
- A página de autenticação diz para tratar o `auth.json` como senha, não expor o Codex em ambientes públicos ou não confiáveis, e que os tokens de acesso (Enterprise, liberados pelo administrador) servem a scripts e CI privados. Não há afirmação explícita, nessa página, de que o login por assinatura seja permitido ou proibido em serviço sem atendimento. **[S]** https://learn.chatgpt.com/docs/auth
- Os Termos de Uso da OpenAI (vigência 2026-01-01) proíbem extrair dados ou saídas de forma automática ou programática e compartilhar credenciais da conta; nenhuma cláusula consultada trata de ferramenta oficial rodando sem atendimento. **[S]** https://openai.com/policies/row-terms-of-use/

**OpenCode**

- A documentação diz que se pode usar um plano ChatGPT Plus ou Pro no lugar da chave de API ("Sign in with ChatGPT"), e que o uso conta contra o plano. A página do `opencode run` o descreve como feito para scripts, jobs de CI e outros fluxos. Nenhuma das duas fala de termos de uso nem de uso sem atendimento com a assinatura. **[S]** https://opencode.ai/docs/providers/ e https://opencode.ai/docs/cli/
- Como o login do OpenCode no provedor `openai` é da conta ChatGPT, valem os termos da OpenAI acima; o texto que autoriza ou veta esse caminho **[N]** (sem fonte).

**Conclusão (sem parecer jurídico):** nenhuma das fontes lidas diz "é permitido" ou "é proibido" rodar um daemon sem atendimento com a assinatura, para os três clientes. Os dois fornecedores com texto próprio (Anthropic, OpenAI) apontam a chave de API como o caminho para automação **[S]**. Para o OTheater, que aceita assinatura e chave de API, a consequência **[proposta]** é o modo sem login exigir que o dono reconheça, em chave de configuração, que a conta é a dele e que o uso é do próprio dono; a decisão sobre assumir o risco é do dono.

## 5. [proposta] Itens para o dono decidir

1. **Adaptador de cofre para o contexto sem login** (o `encrypted-file` abre só por senha em terminal; o Secret Service não existe sem sessão). Candidatos (o que a CI mediu está na seção 3; o adaptador em si é **[N]**): (a) `encrypted-file` com a senha entregue por credencial do serviço (`systemd-creds` / `LoadCredentialEncrypted` no Linux; DPAPI da máquina ou do usuário S4U no Windows; Keychain do sistema no macOS); (b) cofre de arquivo com chave guardada fora do arquivo; (c) manter trancado e deixar o dono destrancar pela TUI depois de entrar. Chave de configuração sugerida: `vault.unlock` com os modos `prompt` (hoje), `service_credential`, `os_native` (nome e modos são escolha minha, **[proposta]**).
2. **`service.windows_logon`** com os modos `s4u` (tarefa sem senha guardada, só recursos locais) e `password` (a senha guardada no Gerenciador de Credenciais, rede disponível). Na CI, o `s4u` abriu o DPAPI do usuário e o Credential Manager **[V]** (seção 3). Padrão sugerido: `s4u` **[proposta]**.
3. **`service.linux_scope`** (`user_linger` com `loginctl enable-linger` e `systemd --user`, ou `system` com unit de sistema e `User=`) e **`service.macos_scope`** (`launch_agent` ou `launch_daemon` com `UserName`). Padrões ficam para depois da medição.
4. O aviso de login expirando do Claude Code vira evento `daemon.notice` (hoje só vai ao stderr do cliente).

## O que ficou [N] e por quê

- O boot real sem login (Linux, Windows, macOS): só a CI mede; localmente `setsid` e `env -i` não o reproduzem.
- O daemon do repositório com o cofre sem sessão, localmente: o `dist` está antigo e não coube reconstruir (a CI cobriu no runner).
- O runner da CI é descartável: os resultados da seção 3 valem para ele, não para a máquina do dono.
- Os clientes reais (Claude Code, Codex, OpenCode) numa tarefa S4U do Windows: o roteiro do dono.
- Se a assinatura é permitida em serviço sem atendimento, para os três clientes: nenhuma fonte diz.
- Onde o OpenCode guarda o login: a documentação oficial consultada não diz.

## Como rodar

```bash
# Linux local (ordem: memória e disco antes; um cliente por vez; não lê credenciais)
free -g && df -h ~
bash spikes/no-session/run-clients.sh          # grava out/clients.jsonl (ignorado pelo git; a cópia versionada está em results/)
OT_NS_REPO=<checkout construído> bash spikes/no-session/probe-vaults.sh   # grava out/vaults.jsonl
# CI: gh workflow run spike-no-session.yml (só o orquestrador dispara)
```

No Windows do dono (item 4 do P1; só o dono roda, nenhum agente): [`windows-roteiro.ps1`](windows-roteiro.ps1) cria uma tarefa de teste S4U ("executar estando o usuário conectado ou não", sem senha guardada), chama cada cliente com um prompt curto e modelo barato, grava `out\windows-roteiro.txt` (ignorado pelo git) e apaga a tarefa. Não lê credenciais nem faz login.

```powershell
cd spikes\no-session
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows-roteiro.ps1
```

Resultado: **[N]** até o dono rodar.

O modo `boot` do mesmo script (P6b) e o roteiro do reinício de verdade nos três sistemas estão em [`reinicio-real.md`](reinicio-real.md) (opcional, só o dono; a simulação de boot da CI é o `dist-no-session.yml`).

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows-roteiro.ps1 -Modo boot       # cria a tarefa de inicialização; reinicie sem entrar
powershell -NoProfile -ExecutionPolicy Bypass -File .\windows-roteiro.ps1 -Modo verificar  # depois de entrar
```

## Fontes (acesso em 2026-11-29)

- https://code.claude.com/docs/en/legal-and-compliance
- https://code.claude.com/docs/en/authentication
- https://www.anthropic.com/legal/consumer-terms
- https://learn.chatgpt.com/docs/auth
- https://learn.chatgpt.com/docs/auth/ci-cd-auth
- https://openai.com/policies/row-terms-of-use/
- https://opencode.ai/docs/providers/
- https://opencode.ai/docs/cli/
