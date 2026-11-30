# Como contribuir com o OTheater

Decisão do dono, de 2026-11-30 (N379). As regras abaixo são **[proposta]** quanto ao texto e firmes quanto ao que o dono decidiu: o código só entra por **membros** do repositório, com a **DCO**, e issues são abertas a todos.

## Quem contribui

- **Só membros do repositório enviam código** (pull requests, branches, commits). Contribuição livre, de quem não é membro, não é aceita.
- Para virar membro, fale com o dono do repositório por uma issue (modelo "Pedir um recurso", dizendo o que você quer fazer). O dono decide, e o membro aceita o [termo de membro](docs/legal/TERMO-DE-MEMBRO.md) antes da primeira contribuição.
- **Por que não há PR externo:** o repositório limita a criação de pull requests a colaboradores, pelo ajuste do próprio GitHub (fonte [S]: GitHub changelog de 2026-02-13, "new repository settings for configuring pull request access"). O ajuste está ligado desde 2026-11-30 (`pull_request_creation_policy: collaborators_only`, verificado pela API) [V]. Um pull request de quem não é membro não pode ser aberto, ou será fechado sem revisão.

## Issues

- **Qualquer pessoa pode abrir uma issue**: um erro ("Relatar um erro") ou um pedido de recurso ("Pedir um recurso"). Issues em branco ficam desligadas; use um dos dois modelos.
- **Só membros resolvem issues.** Abrir uma issue não dá direito a um conserto nem a uma resposta em prazo certo, e a arquitetura e as decisões em aberto continuam com o dono.
- O repositório é público: **não cole segredos, chaves, tokens, e-mails nem caminhos com o seu nome de usuário** em issues, logs ou anexos.

## A DCO (Developer Certificate of Origin)

Todo commit leva uma linha `Signed-off-by`, e a checagem `DCO` (`.github/workflows/dco.yml`) roda em todo pull request. Ela vale para **todos os commits**, inclusive os do dono e os que o Claude faz em nome dele.

```
git commit -s -m "Mensagem do commit"
```

O `-s` acrescenta `Signed-off-by: Seu Nome <seu-email>` ao fim da mensagem, com o nome e o e-mail do `user.name` e do `user.email` do Git. O nome **ou** o e-mail do `Signed-off-by` precisa bater com o autor do commit. Regras:

- Num merge, use `git merge --signoff` (o merge também leva o sign-off).
- Esqueceu num commit? `git commit -s --amend` (o último) ou `git rebase --signoff <base>` (vários), e envie de novo. O dono não reescreve a `main`; reescrever a sua branch de trabalho é com você.
- Os commits de bots (`[bot]`) não são checados. Os commits com data anterior a 2026-11-30 18:00 (UTC-3) também não, para não quebrar as branches que já estavam em curso [proposta].
- O modo da checagem vem da variável do repositório `OT_DCO_CHECK`: `enforce` (padrão, falha o PR), `warn` (só avisa) ou `off` [proposta]. Quem a ajusta é o dono.

O texto oficial, que pode ser copiado literalmente (fonte: <https://developercertificate.org/>; o texto abaixo foi comparado com a página em 2026-11-30 e confere [S]):

```
Developer Certificate of Origin
Version 1.1

Copyright (C) 2004, 2006 The Linux Foundation and its contributors.

Everyone is permitted to copy and distribute verbatim copies of this
license document, but changing it is not allowed.


Developer's Certificate of Origin 1.1

By making a contribution to this project, I certify that:

(a) The contribution was created in whole or in part by me and I
    have the right to submit it under the open source license
    indicated in the file; or

(b) The contribution is based upon previous work that, to the best
    of my knowledge, is covered under an appropriate open source
    license and I have the right under that license to submit that
    work with modifications, whether created in whole or in part
    by me, under the same open source license (unless I am
    permitted to submit under a different license), as indicated
    in the file; or

(c) The contribution was provided directly to me by some other
    person who certified (a), (b) or (c) and I have not modified
    it.

(d) I understand and agree that this project and the contribution
    are public and that a record of the contribution (including all
    personal information I submit with it, including my sign-off) is
    maintained indefinitely and may be redistributed consistent with
    this project or the open source license(s) involved.
```

## O termo de membro

Além da DCO, o membro aceita o [termo de membro](docs/legal/TERMO-DE-MEMBRO.md): ele concede ao dono do projeto uma licença perpétua, irrevogável e sublicenciável sobre as contribuições, inclusive o direito de relicenciá-las (o que mantém aberta uma licença dupla ou uma versão comercial), sem transferir a autoria. O aceite é registrado numa issue ou num pull request, com a frase "Li e aceito o termo de membro versão 1." O termo é um **rascunho [proposta]**, não é parecer jurídico, e o dono o revisa antes do primeiro membro.

## Licença

O código do OTheater é licenciado sob a **MPL-2.0** (arquivo [LICENSE](LICENSE)). O código de terceiros fica restrito a licenças permissivas e à MPL-2.0. Cada arquivo de código novo leva o cabeçalho `SPDX-License-Identifier: MPL-2.0`. Antes de enviar, rode `pnpm verify:docs` (licenças, avisos, cabeçalhos, credenciais e catálogos).

## Para membros: o fluxo de trabalho

Veja o [CLAUDE.md](CLAUDE.md) e as [ordens do dono](.claude/ordens-do-dono.md): uma branch e um PR por passo, a partir da `main`; arquivos adicionados por nome; sem force push; o merge é por squash, depois da CI verde.

## In English (short)

- **Only repository members contribute code.** Free contributions are not accepted. The repository restricts pull request creation to collaborators with GitHub's own setting (secondary source [S]: GitHub changelog, 2026-02-13, "new repository settings for configuring pull request access"); it is on since 2026-11-30 (`pull_request_creation_policy: collaborators_only`, checked through the API).
- **Anyone can open an issue** (bug report or feature request; blank issues are off). **Only members resolve issues.** Never paste secrets, tokens, e-mails or paths with your user name.
- **DCO on every commit**, the owner's and Claude's included: `git commit -s`, and `git merge --signoff` for merges. The `DCO` workflow runs on every pull request; the name or the e-mail of the `Signed-off-by` line must match the commit author. The official text is above (Developer Certificate of Origin 1.1, https://developercertificate.org/).
- **Member term** ([docs/legal/TERMO-DE-MEMBRO.md](docs/legal/TERMO-DE-MEMBRO.md), in Portuguese, draft, not legal advice): the member certifies the DCO and grants the project owner a perpetual, irrevocable, sublicensable license over their contributions, including the right to relicense them, without transferring authorship.
- **License:** MPL-2.0 (see [LICENSE](LICENSE)).
