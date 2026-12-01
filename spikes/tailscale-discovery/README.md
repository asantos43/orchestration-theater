# spikes/tailscale-discovery

Spike da Fase 12, P6 ([docs/32](../../docs/32-PLANO-DA-FASE-12.md), N381 e N391 do [docs/13](../../docs/13-DECISOES-EM-ABERTO.md); arquitetura §5.12 e §10, Fase 12). Pergunta: com o Tailscale instalado, o daemon do OTheater consegue achar os outros nós da tailnet e saber quem é o dono de cada um **sem login, sem `sudo` e sem mudar a tailnet**, só lendo a LocalAPI (socket `tailscaled.sock`)?

Marcas: **[V]** = verificado localmente nesta execução; **[S]** = fonte secundária (código ou doc lido, não executado); **[N]** = não confirmado.

## Regras do passo

- Só leitura: o script faz `GET` em `/localapi/v0/status` e `/localapi/v0/whois?addr=...`. Nenhum `POST`, nenhum `tailscale up/down/set/login/logout`, nenhum `sudo`. [V]
- Nenhum dado pessoal neste repositório: nomes de nós, e-mails, nomes de usuário, IPs da tailnet e IDs ficam de fora. O script mascara a saída (só a forma: tipos, contagens, `<host-1>`, `<user-1>`) e não grava nada em arquivo. [V]
- Os testes do P19 usarão uma LocalAPI falsa; este spike não deixa fixture com dado real.

## Como rodar

```
node spikes/tailscale-discovery/probe.ts [--socket CAMINHO] [--runs N] [--json]
```

Node 24 (roda TypeScript direto), `node:http` com `socketPath`, sem dependência nova. Sem socket legível, o script diz isso e para.

## Ambiente medido

| | |
|---|---|
| Data | 2026-12-01 (UTC-3) |
| Sistema | Fedora Linux 45, kernel 7.3.4 |
| Tailscale | 1.104.7 (`tailscale version`); `tailscaled` ativo no systemd [V] |
| Node | v24.18.0 |
| Tailnet | 1 usuário, 4 peers (todos do mesmo usuário), todos offline no momento da medição |

## Resultados

### O socket [V]

- O Linux aqui tem `/var/run/tailscale/tailscaled.sock` (o mesmo que `/run/tailscale/tailscaled.sock`). É um socket Unix, dono `root`, modo `0666`. Qualquer usuário local conecta e lê.
- O usuário comum (no grupo `wheel`, sem `sudo`) leu `status` e `whois` com HTTP 200. Nenhum prompt, nenhum login.
- Requisito do servidor: o cabeçalho `Host` precisa ser `local-tailscaled.sock` (ou vazio) e a requisição não pode ter `Origin`/`Referer`. O script manda `Host: local-tailscaled.sock`. [S] (`ipn/localapi/localapi.go`, `ServeHTTP` e `validHost`, lido em 2026-12-01)

### Caminho do socket por sistema [S]

Fonte: `paths/paths.go` do repositório `tailscale/tailscale`, ramo `main`, lido em 2026-12-01 (`DefaultTailscaledSocket`).

| Sistema | Caminho |
|---|---|
| Linux (e FreeBSD) | `/var/run/tailscale/tailscaled.sock` se `/var/run` existir; senão `tailscaled.sock` relativo. Variantes de NAS: Synology `/var/packages/Tailscale/var/tailscaled.sock` (DSM 7), QNAP `/tmp/tailscale/tailscaled.sock`, Gokrazy `/perm/tailscaled/tailscaled.sock` |
| macOS (`tailscaled` de código aberto) | `/var/run/tailscaled.socket` |
| Windows | pipe nomeado `\\.\pipe\ProtectedPrefix\Administrators\Tailscale\tailscaled` (só administradores criam pipes nesse prefixo, então o cliente confia em quem responde); em modo dev, `\\.\pipe\tailscale-<SID>` |

- macOS com o app da loja ou o app independente: o código lido não traz o mecanismo (porta TCP local com senha). Como o app expõe a LocalAPI não foi confirmado. [N]
- Windows: o `node:http` com `socketPath` aceita pipe nomeado (`\\.\pipe\...`), mas isso não foi testado aqui. [N]
- Nenhum dos três foi medido além do Linux. [V] (só o Linux foi executado)

### Permissão [S] e [V]

- `status` e `whois` exigem `PermitRead` no servidor; as rotas que mudam algo exigem `PermitWrite` (fonte: `ipn/localapi/localapi.go`, lido em 2026-12-01). [S]
- No Linux, quem é `root` tem direito de administração; o operador (`--operator`) não vira admin pelo código lido (`ipn/ipnserver/actor.go`, 2026-12-01). [S]
- Na prática, o usuário comum leu os dois endpoints. [V]
- Não testei o que acontece com um socket de modo mais restrito (por exemplo `0660`) nem em um servidor com `--socket` próprio. [N]

### Tempo de resposta [V]

Uma máquina, 10 execuções por rota, socket local:

| Rota | Mediana | Pior caso |
|---|---|---|
| `status` (7,5 KB, 4 peers) | 0,6 ms | 9,1 ms (um pico isolado; provavelmente a primeira chamada, não conferido) |
| `whois` (peer ou o próprio nó) | 0,2 a 0,3 ms | abaixo de 1 ms |

Custo desprezível para um laço de descoberta de poucos em poucos segundos.

### Formato dos campos [V]

`GET /localapi/v0/status` devolve um objeto com: `Version`, `BackendState` (aqui `Running`), `Self`, `Peer`, `User`, `MagicDNSSuffix`, `CurrentTailnet`, `TailscaleIPs`, `Health`, `AuthURL` e outros.

- **`Peer` é um mapa** (chave pública do nó para o nó), não um array. O adaptador do P19 faz `Object.values(Peer)`. Achado do spike.
- **`Self` e cada peer** trazem `HostName` (string), `DNSName` (string), `TailscaleIPs` (array de 2 strings: IPv4 e IPv6), `UserID` (número), `Online` (booleano), `OS`, `ID`, `PublicKey`, `Active`.
- **`Tags`**: ausente quando o nó não tem tag (não é array vazio). O campo só aparece em nó com tag. Aqui nenhum nó tinha tag, então o formato do array de tags não foi visto. [N]
- **`User`** é um mapa `UserID` (como texto) para `{ID, LoginName, DisplayName, ProfilePicURL}`. O `UserID` do `Self` e o de todos os peers estavam no mapa `User`. O `LoginName` é e-mail na maioria das tailnets, então é dado pessoal: o adaptador não deve logar nem repassar.
- **`Online`**: todos os 4 peers estavam `false` na medição. A forma é booleano, mas o valor `true` num peer não foi visto aqui. [N]

`GET /localapi/v0/whois?addr=<ip>:<porta>` (a porta é obrigatória no formato; usei `:1`):

- Resposta `{Node, UserProfile, CapMap}`. `Node` traz `ID`, `StableID`, `Name`, `User` (número), `Key`, `Addresses`, `Hostinfo`, `Online`, `ComputedName`, `ComputedNameWithHost` e, em peer, `LastSeen`. `UserProfile` traz `ID`, `LoginName`, `DisplayName`, `ProfilePicURL`. `Node.Tags` só aparece em nó com tag. [V]
- Funciona para peer e para o próprio nó. [V]
- Um endereço fora da tailnet devolve **HTTP 404 com corpo que não é JSON**. O adaptador trata 404 como "desconhecido". [V]

### Quem é o dono do nó [V]

Dois caminhos, ambos sem login:

1. **`status`**: `Peer[x].UserID === Self.UserID` já diz que o peer é do mesmo usuário, sem chamar `whois`, e o mapa `User` dá o `LoginName`. Todos os 4 peers tinham `UserID` e todos eram do mesmo usuário do `Self`.
2. **`whois`**: confirma por endereço (útil para o lado que recebe uma conexão e quer saber quem chama: `Node.User` e `UserProfile`).

Nó com tag (`tag:...`) é de "servidor", não de pessoa; a forma do `UserID` desses nós não foi vista aqui. [N]
Nós compartilhados de outra tailnet (N380) aparecem com outro `UserID`? Não havia nenhum aqui para medir. [N]

## O que muda para o P19

- A premissa da N381 se mantém: a LocalAPI responde a leitura para o usuário comum, sem `sudo`, e dá o dono do nó. [V]
- **[proposta]** O P19 pode usar só `status` para o filtro "mesmo usuário" (`UserID === Self.UserID` e sem `Tags`) e deixar o `whois` para o caso de checar um chamador. A chave de configuração precisa de modos (por exemplo: o caminho do socket automático, fixo ou desligado).
- **[proposta]** `Peer` como mapa, `Tags` ausente e `whois` 404 sem JSON entram na LocalAPI falsa dos testes.
- Falhas (socket ausente, negado, `BackendState` diferente de `Running`) viram um evento do protocolo, não só log (ordem do dono).

## Escolhas minhas marcadas [proposta]

- A lista de caminhos candidatos do socket no `probe.ts`.
- 10 execuções por rota e `:1` como porta fictícia do `whois`.
- A leitura "mesmo usuário = `UserID` igual ao do `Self` e sem `Tags`".

## Não testado

- macOS e Windows (só pelas fontes).
- Nó com tag, peer online, nó compartilhado de outra tailnet e tailnet com mais de um usuário.
- Socket de modo mais restrito e `--socket` próprio.
- O app da loja do macOS (LocalAPI por porta local com senha). [N]
