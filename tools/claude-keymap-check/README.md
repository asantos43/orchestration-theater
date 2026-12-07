# claude-keymap-check

Confere o preset `claude` do registro de interface (`packages/client/src/ui`) contra o Claude Desktop instalado na máquina. É uma ferramenta de desenvolvimento: **não roda na CI** (só os testes dela, com um asar sintético) e **não grava nada do app** no repositório.

## O que faz

1. Lê os arquivos `.asar` do app (um leitor mínimo do formato, sem extrair nada para o disco) e procura, no JS, por padrões de texto, sem depender de nomes minificados:
   - os aceleradores do menu (`accelerator: "CmdOrCtrl+..."`);
   - a tabela de atalhos do processo principal (`id: ["Command+...", ...]`);
   - o registro de atalhos da interface (`shortcut: { bindings: [...] }`, com `mac` e `non-mac`);
   - a tabela de comandos (`{ command, key, ... }`).
2. Compara, por superfície (`web` e, quando o registro tiver teclas do `claude` nela, `desktop`) e por plataforma, com o que o OTheater espera.
3. Imprime só as diferenças: a ação do Claude, a combinação esperada pelo OTheater, a combinação encontrada e a plataforma. Também lista as ações do app sem equivalente no OTheater e a versão do app lida.

A tabela que liga as ações do app às entradas do registro é `src/mapping.ts` (só nomes curtos e ids).

## Uso

```sh
pnpm --filter @otheater/tools-claude-keymap-check check            # constrói e roda
node tools/claude-keymap-check/dist/cli.js [pasta-do-app] [--json] [--fail-on-diff]
```

A pasta do app vem do argumento, da variável `OT_CLAUDE_DESKTOP_DIR` ou, no Linux, de `/usr/lib/claude-desktop`. Em outra plataforma, passe a pasta.

- `--json`: o relatório em JSON.
- `--fail-on-diff`: sai com código 1 se houver diferença (o padrão é 0).
- Código 2: erro de uso ou app não encontrado.

## Limites

- O que é lido é texto minificado: um padrão novo no app pode não ser achado (a ferramenta avisa quando não entende um valor) e comandos montados por modelo de texto (`${...}`) não entram.
- Ligações montadas por uma função auxiliar são inferidas (Cmd no macOS, Ctrl nas outras, mais Shift/Alt) e marcadas assim.
- O macOS só é lido do JS: não foi conferido num Mac.
