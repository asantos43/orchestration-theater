# 07. Assinaturas e termos de uso

**Aviso.** Termos de uso mudam. Este documento junta três leituras:
- **2026-11-30**: busca na web, em páginas da Anthropic, **fonte secundária [S]** (a seção "Consulta de 2026-11-30", abaixo). Elas apoiam a decisão N377, mas não respondem as perguntas 1 e 4 da seção "Perguntas a responder".
- **2026-11-13**: a arquitetura v0.10 (§3, §11 e §14) cita a documentação oficial do Claude Code (*legal-and-compliance*, *authentication*) e da OpenAI (*auth*), consultadas nessa data. **Nesta revisão do repositório, essas páginas não foram reabertas**: a informação é de segunda mão, a partir da arquitetura. Depois dessa leitura, o §3 mudou na v0.30 (várias contas do mesmo provedor, abaixo); este documento não registra nova consulta aos termos.
- **2026-11-08**: busca na web, só em fontes secundárias ([FONTES](FONTES.md)).

Antes de aumentar a automação, releia os termos atuais de cada provedor. Desde 2026-11-30 (N377), a confirmação da Anthropic deixou de ser condição para o release; ver a seção "Consequência para o OTheater".

## Premissa da arquitetura (§3)

- **A assinatura é usada só pelo cliente oficial, sem tocar no token.** O OTheater nunca lê, copia nem reaproveita tokens OAuth. Ele dispara o login oficial num diretório de perfil isolado e executa o CLI oficial.
- **O sistema aceita assinaturas e chaves de API.** A chave fica no cofre do sistema operacional e é injetada só no processo do Executor ([09](09-ISOLAMENTO-E-SEGURANCA.md)).

## Resumo por provedor

| Provedor | O que se sabe | Fonte e data | Confiança |
|---|---|---|---|
| **Anthropic (Claude Pro/Max)** | O login OAuth é para o "uso comum do Claude Code e de outros aplicativos nativos da Anthropic". Quem desenvolve **produtos**, inclusive com o Agent SDK, precisa usar **chave de API**: não pode oferecer login do Claude.ai, encaminhar requisições pelas credenciais de assinatura em nome de usuários, nem coletar ou intermediar esses tokens. É permitido que um usuário final entre com a própria assinatura no **binário do Claude Code sem modificação**. | Arquitetura §3, citando code.claude.com/docs (legal-and-compliance), 2026-11-13. Não reaberto nesta revisão | Média (documentação oficial, mas lida por intermédio) |
| **Anthropic (contexto anterior)** | Bloqueio do uso de tokens OAuth de assinatura em produtos de terceiros, em prática desde cerca de 2026-01-09. Termos atualizados em 2026-02-19/20. O OpenCode removeu o suporte à assinatura do Claude. | Busca na web, 2026-11-08 | Média (fontes secundárias) |
| **OpenAI (ChatGPT / Codex)** | O Codex CLI oficial aceita login da assinatura. A documentação recomenda chave de API para automação e pede tratar o `auth.json` como senha. Há relatos de que o uso do login ChatGPT em ferramentas de terceiros é permitido por parceria **[a confirmar]**. | Arquitetura §3 (learn.chatgpt.com/docs, auth), 2026-11-13; busca na web, 2026-11-08 | Baixa a média |
| **MiniMax (Token Plan)** | Plano próprio, com janelas de 5 h e semanal (endpoint `/v1/token_plan/remains`). Há um endpoint oficial compatível com a Anthropic (`https://api.minimax.io/anthropic`). Os termos sobre uso programático não foram lidos. Em 2026-11-08, o saldo estava zerado (`insufficient balance (1008)`). | Arquitetura §5.6 e §5.7 (platform.minimax.io/docs), 2026-11-13; observação local, 2026-11-08 | Baixa |

## Consulta de 2026-11-30 (busca na web [S])

O Claude consultou estas páginas em 2026-11-30, por busca na web. O texto delas não foi guardado no repositório; quem for citá-las deve reabri-las. Tudo abaixo é **[S]**, e termos mudam.

| Página | O que diz (resumo) |
|---|---|
| code.claude.com/docs/en/legal-and-compliance | O OAuth é para quem compra os planos e para o uso comum do Claude Code. Quem desenvolve produtos, inclusive com o Agent SDK, usa chave de API e não pode oferecer o login do claude.ai, encaminhar requisições pelas credenciais de assinatura em nome dos seus usuários nem guardar essas credenciais. O Claude Code roda como publicado, e cada usuário final se autentica com as próprias credenciais. |
| docs.anthropic.com/en/docs/claude-code/sdk (Agent SDK) | Terceiros não podem oferecer o login do claude.ai nem os limites da assinatura nos seus produtos, inclusive agentes feitos com o Agent SDK, "unless previously approved". |
| support.claude.com/en/articles/13189465-log-in-to-your-claude-account | Proíbe ferramentas de terceiros que se passam por outra identidade nos servidores da Anthropic ou que encaminham tráfego de terceiros contra os limites da assinatura. |
| anthropic.com/legal/consumer-terms | Não compartilhar a conta e não burlar sistemas ou medidas de proteção. Nenhum trecho encontrado trata de várias contas da mesma pessoa. |

**O que a consulta não resolve:** o texto do Agent SDK sobre produtos continua como risco (R1). Ninguém da Anthropic confirmou se acionar o Claude Code pelo `claude-agent-acp` conta como o "binário sem modificação" permitido ao usuário final, nem se várias contas da mesma pessoa em revezamento são aceitas. As perguntas 1 e 4 abaixo **continuam sem resposta oficial**.

## Decisão N377 (2026-11-30)

O dono decidiu, por múltipla escolha, com a resposta em texto livre: "Sem trava de release e apenas aviso na hora de se conectar a outra assinatura, a ferramenta permitir é diferente da pessoa usar. Ninguem sera obrigado a fazer, mas nao será proibido." O argumento dele:
- o OTheater faz o mesmo que chamar cada cliente com um prompt na linha de comando, direto ou por agendamento, e isso é uso normal da ferramenta;
- quanto a várias assinaturas, se fosse proibido, o Claude Code não deixaria definir o caminho do perfil por variável de ambiente.

Numa segunda resposta, no mesmo dia, o dono estendeu a decisão a **todos os provedores** (Anthropic, OpenAI/Codex e OpenCode): para todos, o release não tem trava e a outra assinatura recebe só um aviso com o link para os termos do provedor; cada usuário responde pelo próprio uso. A consulta de 2026-11-30 abaixo cobriu só páginas da Anthropic; as da OpenAI e do OpenCode não foram reabertas **[N]**.

Efeito: o release não tem mais trava, o aviso da segunda assinatura do mesmo provedor continua sem aceite por padrão, e o R1 fica aceito pelo dono. O projeto continua sem afirmar que os termos permitem, e quem usa é responsável. O registro está na N377 em [13](13-DECISOES-EM-ABERTO.md) e na arquitetura v0.99 (§3, §5.6, §10, §11 e §12).

## Consequência para o OTheater (risco R1)

- O **uso pessoal**, em que cada pessoa roda o daemon com os próprios logins acionando o CLI oficial, **se encaixa na permissão**, segundo a leitura da arquitetura.
- **Publicar o OTheater não tem mais trava** (N377, 2026-11-30), **para todos os provedores** (Anthropic, OpenAI/Codex e OpenCode). Até 2026-11-29, distribuir para terceiros com assinatura Claude exigia confirmação com a Anthropic (portão da N48 e da N244). Agora o release não depende dela nem de confirmação de outro provedor: o OTheater não oferece login do Claude.ai, não encaminha requisições pelas credenciais de ninguém e não guarda tokens, e cada usuário entra com a própria assinatura no cliente oficial, ou usa chave de API. O modo produto com chave de API para o Claude segue em aberto (N2 em [13](13-DECISOES-EM-ABERTO.md)).
- **Ponto sensível:** o adaptador `claude-agent-acp` usa o **Agent SDK**. A própria arquitetura registra isso no R1 ("inclusive com Agent SDK, que o `claude-agent-acp` usa"). Ainda não foi confirmado se acionar o Claude Code por esse adaptador conta como o "binário sem modificação" permitido ao usuário final, e a consulta de 2026-11-30 não responde isso. O dono **aceitou esse risco** (N377): a mitigação é usar o cliente oficial sem modificação, sem tocar no token, com o login de cada usuário. Pedir a confirmação à Anthropic deixou de ser condição do release.
- **Saída se algum dia a Anthropic disser que não** (não confirmada como suficiente):
  - o modo headless do binário oficial (`claude -p --output-format stream-json`, §5.2);
  - chave de API para o Claude;
  - Executores de outros provedores.

  A troca de Executor sem reescrever o núcleo continua sendo a mitigação geral.

## Perguntas a responder nos termos oficiais

1. O uso pessoal do Claude Code por meio do `claude-agent-acp` (Agent SDK), com o login do próprio usuário, está coberto pela permissão ao usuário final? **Sem resposta oficial** (consulta de 2026-11-30 [S]); risco aceito pela N377.
2. A automação contínua e agendada (§5.15) sobre uma assinatura Pro ou Max tem limite de uso automatizado ou de simultaneidade?
3. A OpenAI permite que um programa de terceiros dispare o Codex (`codex-acp`, `app-server`) com o login ChatGPT?
4. Há restrição a várias contas pessoais do mesmo dono usadas em revezamento por cota? (Risco de isso ser lido como contornar limites.) **Sem resposta oficial** (consulta de 2026-11-30 [S]); o aviso do cadastro continua, sem trava (N377).
5. Os planos de outros provedores (MiniMax etc.) permitem uso programático por assinatura?
6. O `claude setup-token` (token de longa duração, "requires Claude subscription", segundo `claude setup-token --help`, verificado localmente em 2026-11-08) pode ser usado em várias sessões simultâneas? A validade de 1 ano citada pelo dono **não foi confirmada**. A arquitetura não usa o `setup-token`: o login é feito no diretório de cada perfil.

## Multi-conta: um alerta

Usar **várias assinaturas do mesmo provedor para somar cota** pode ser tratado como contornar limites de uso. A arquitetura (§3) diz para conferir os termos de cada provedor e aponta os **planos de time/empresa com vários assentos** como o caminho limpo. **Decisão do dono (2026-11-14, Q15 em [13](13-DECISOES-EM-ABERTO.md), arquitetura v0.30):** o OTheater suporta várias contas do mesmo provedor como qualquer perfil, mas não divulga o recurso, e cada usuário o usa por conta e risco. O projeto não afirma que isso é permitido; a pergunta 4 acima continua sem resposta oficial. Ao cadastrar a segunda conta de assinatura do mesmo provedor, de qualquer plano, a interface mostra um aviso com o link para os termos (arquitetura §5.6). **Desde 2026-11-30 (N377), por padrão o aviso não pede aceite nem registra aceite no perfil**: é só informar, porque a ferramenta permitir é diferente de a pessoa usar, e ninguém é obrigado a fazer; vale para todos os provedores. A chave `profiles.same_provider_notice` tem quatro modos, `once | always | require | off`, com padrão `once`: `once` avisa na primeira assinatura extra de cada provedor e segue; `always` avisa em toda assinatura extra e segue; `require` mantém o aceite explícito, gravado no perfil, para quem quiser; `off` não avisa. Todo aviso também vira evento no protocolo. O código ainda é o da v0.98 **[N]**; a mudança vem num PR separado. Contas de API não disparam o aviso, porque são cobradas por uso e não somam cota.
