# Resultado do spike Electron × Tauri (Fase 13, P1, D1/N451)

Spike descartável (veja o [README](README.md)). Medido só na CI do GitHub, em 2026-12-07, com as versões fixadas: Electron 45.6.1 (`@electron/packager` 20.3.1), Tauri 2.13.0 (`tauri-build` 2.8.0, plugin de atalho global 2.4.1). Este arquivo **não decide**: a decisão da Q6/N7 é do dono.

Marcas: [V] medido na CI (run `47732585017`, a rodada 4 do spike, que é a tabela; a rodada 5, run `47735738396`, repetiu tudo e serve de repetibilidade; as rodadas 1 a 3 foram os runs 47727052602, 47728777385 e 47730180610, que corrigiram o spike); [S] fonte secundária; [N] não confirmado.

Runners: `ubuntu-latest` (x64, sob `xvfb-run`, openbox e `dbus-run-session`), `windows-latest` (x64) e `macos-latest` (arm64). Cada tabela vem de uma execução em runner compartilhado; a segunda execução (seção "Repetibilidade") mostra a variação. Os tamanhos estão em MiB. A memória é a **mediana** das amostras de 20 s (ocioso) e de 57 s (com a peça).

## Tabela por sistema

| Medida | Linux Electron | Linux Tauri | Windows Electron | Windows Tauri | macOS Electron | macOS Tauri |
|---|---|---|---|---|---|---|
| Pasta empacotada, sem instalador | 274,4 | 12,4 (um binário) | 357,7 | 9,3 | 256,5 | 10,7 |
| Pasta comprimida (gzip 6, arquivos concatenados) | 120,1 | 3,3 | 154,5 | 2,9 | 117,0 | 3,0 |
| Tempo de build (só o empacotamento) | 2,3 s | 144,7 s | 10,6 s | 316,9 s | 4,4 s | 198,3 s |
| RSS ociosa (árvore da casca) | 854 | 755 | 380 | 386 | 531 | 479 (casca 95 + serviços WebKit 384 [N]) |
| RSS com a peça do fake-agent, 57 s | 831 | 740 | 350 | 376 | 511 | 416 (casca 95 + serviços WebKit 321 [N]) |
| PSS ociosa (só Linux) / bytes privados (Windows) | PSS 387 | PSS 549 | privados 163 | privados 159 | n/d | n/d |
| PSS com a peça / privados com a peça | PSS 364 | PSS 541 | privados 140 | privados 140 | n/d | n/d |
| Processos da árvore (ocioso) | 6 | 6 | 4 | 7 | 4 | 1 (+ serviços do sistema) |
| Início até a página pronta | 1,0 s | 1,9 s | 1,1 s | 3,7 s | 3,7 s | 3,5 s |
| Atalho global Ctrl+Alt+K com a janela escondida | disparou | disparou | disparou | disparou | disparou | disparou |
| Ícone na bandeja criado | sim | sim | sim | sim | sim | sim |
| Fechar a janela mantém o processo (bandeja) | sim | sim | sim | sim | sim | sim |
| Pacote de avisos de licença | `LICENSES.chromium.html` 5,3 MiB (663 KiB gzip) | 294 crates; 508 arquivos de licença, 2,3 MiB | idem Linux: 5,4 MiB (675 KiB gzip) | 258 crates; 469 arquivos, 2,1 MiB | idem Linux: 5,3 MiB | 249 crates; 433 arquivos, 2,0 MiB |
| Pacotes de sistema instalados pelo job | 0 (as bibliotecas do Electron já estavam na imagem; o passo `apt` do Electron saiu com código 100 e a casca rodou mesmo assim) | 170 pacotes novos, 252 MiB, 28 s (WebKitGTK 4.1, GTK 3, appindicator, ssl...) | 0 | 0 (WebView2 vem no Windows) | 0 | 0 (WKWebView é do sistema) |

Todos os números acima são [V] com o run `47732585017`, salvo onde há outra marca.

Notas da tabela:
- **Tauri não leva o motor.** No Linux ele depende do WebKitGTK do sistema (as bibliotecas de execução somam 104 pacotes e 237 MiB no runner [V]); no Windows, do WebView2 (Chromium 158 no runner [V]); no macOS, do WKWebView. A pasta pequena do Tauri não conta o motor, que o usuário já tem no Windows e no macOS e precisa instalar no Linux.
- **RSS não é comparável entre sistemas.** No Linux, o RSS soma páginas compartilhadas várias vezes; o PSS é mais justo e inverte a ordem: o Tauri usa **mais** PSS (549 contra 387 MiB) porque o WebKitGTK carrega o motor e as bibliotecas na própria árvore [V]. No macOS, o RSS do Tauri separa os serviços `com.apple.WebKit` (fora da árvore de processos da casca), que somei à parte [N]. No Windows, o RSS (conjunto de trabalho) das duas cascas ficou parecido.
- **Os crates com licença fora da política** (`tools/verify/policy.json`): 21 por sistema, todos `Zlib` (2) e `Unicode-3.0` (19). Nenhum termo proibido (LGPL/GPL) [V]. O Electron traz o texto das licenças do Chromium num único arquivo, com 36 menções a LGPL [V]; o pacote de avisos de um app Electron é, assim, cerca de 2,3 a 2,7 vezes o de um app Tauri em bytes, sem comprimir [V].
- **A peça de 60 s** (`#script:slow`, 150 trechos a cada 400 ms numa sessão direta do daemon) roda no daemon; a página mostra o chat, não a sessão direta, então a medida mostra a casca com o daemon e o fluxo de eventos ocupados, **não** a renderização de um chat em streaming [V]. O fluxo de eventos do daemon teve 8 pedaços e 3953 bytes passando pelo proxy local em todos os sistemas; a página respondeu 43 batimentos (39 no macOS Tauri).
- No Linux, o Electron rodou com `--no-sandbox` porque o runner não tem o `chrome-sandbox` com SUID. Um app instalado de verdade precisa do auxiliar com SUID ou de user namespaces [N].

## Fidelidade (comparador de `packages/web/fidelity/compare.ts`, mesmo limite: threshold 0,002, pixelTolerance 0,1)

Telas `shell`, `settings` e `shortcuts`, janela de 1000×640 (os runners de Windows e macOS têm tela de 1024×768; com a barra de menus e a de tarefas, a área útil é 1024×720 no Windows e 1024×677 no macOS; a janela sem moldura do Tauri no Windows ainda ganha 8 px de sombra). Referências: capturas do Chromium do Playwright do mockup. A captura da casca é a captura do sistema recortada no retângulo do conteúdo; só vale se o `innerWidth`/`innerHeight` da página for igual à janela (confirmado em todas as seis combinações [V]).

| Tela | Linux Electron | Linux Tauri | Windows Electron | Windows Tauri | macOS Electron | macOS Tauri |
|---|---|---|---|---|---|---|
| `shell` (web na casca × mockup) | 0,0581 | 0,0661 | 0,0634 | 0,0653 | 0,0622 | 0,0736 |
| `settings` | 0,0517 | 0,0699 | 0,0608 | 0,0627 | 0,0572 | 0,0769 |
| `shortcuts` | 0,0618 | 0,0711 | 0,0653 | 0,0672 | 0,0675 | 0,0763 |
| Controle: web no Chromium × mockup, `shell` / `settings` / `shortcuts` | 0 / 0 / 0 | 0 / 0 / 0 | 0 / 0,0110 / 0 | 0 / 0,0110 / 0 | 0 / 0 / 0 | 0 / 0 / 0 |

(Todos os valores [V], `47732585017`.) **Nenhuma captura de casca passa do limite de 0,002**: a razão fica entre 0,05 e 0,08, de 25 a 38 vezes o limite. O controle (a mesma web no Chromium do Playwright) fica em 0 em quase tudo, o que mostra que o comparador e as referências estão certos e que a diferença vem da captura feita pelo sistema operacional (suavização de texto do sistema, cor, bordas da janela) e do motor. Só a tela `settings` do controle no Windows passa o limite (0,0110, fontes do Windows). Não separei quanto da diferença vem do motor e quanto da captura do sistema [N]. **O resultado serve para comparar as cascas entre si, não para dizer que alguma delas já cumpre a régua de fidelidade**; o Electron (Chromium, o mesmo motor da referência) ficou mais perto que o Tauri nas nove telas, por pouco no Windows (cerca de 0,002) e por 0,008 a 0,020 no Linux e no macOS.
Nenhum arquivo de `packages/web/fidelity/` foi alterado; o spike só importa o comparador.

## Teclas

`P` = o evento de tecla chegou à página; `M` = o acelerador do menu da casca disparou. A injeção é de teclado do sistema (xdotool no Linux, `keybd_event` no Windows, osascript no macOS).

| Combinação | Linux Electron | Linux Tauri | Windows Electron | Windows Tauri | macOS Electron | macOS Tauri |
|---|---|---|---|---|---|---|
| Ctrl+N | P + M | M (a página não recebe) | não medido [N] | P (sem M), só na rodada 4 [N] | P + M | P (menu não disparou) |
| Ctrl+W | P + M | M | não medido [N] | P (sem M), só na rodada 4 [N] | P + M | P |
| Ctrl+T | P + M | M | não medido [N] | P (sem M), só na rodada 4 [N] | P + M | P |
| Ctrl+Tab | P + M | P (sem M) | não medido [N] | P (sem M), só na rodada 4 [N] | P + M | P |
| Ctrl+K (sem acelerador de menu; só a página) | P | P | não medido [N] | P (sem M), só na rodada 4 [N] | P | P |
| Ctrl+Alt+K global, janela escondida | disparou | disparou | disparou | disparou | disparou | disparou |

[V] para o que foi observado. Leitura:
- No **Electron**, o acelerador de menu e a página recebem a tecla nos dois sistemas em que a injeção funcionou (Linux e macOS), e o `preventDefault` da página decide o resto (o fluxo é o mesmo do navegador). 
- No **Tauri**, o comportamento muda por sistema: no Linux (GTK) o acelerador do menu consome Ctrl+N/W/T antes da página (a página não os vê) e Ctrl+Tab chega à página sem passar pelo menu; no macOS o acelerador do menu **não disparou** em nenhuma combinação e a página recebeu todas [N: causa não investigada; pode ser o WKWebView tratando as teclas antes do menu, ou o menu não anexado no spike]. Isso afeta o mapa de teclas da N39: a mesma tecla pode ir ao menu ou à página conforme o sistema.
- O Ctrl+Alt+K global funcionou, com a janela escondida, nas seis combinações (no Linux sob `xvfb-run` e openbox, que fazem o papel de sessão gráfica) [V]; o Wayland não foi testado [N].

**Windows: as teclas ficaram sem medida confiável [N].** A injeção de teclado do runner do Windows não é estável: na rodada 4 (run 47732585017) o Electron não recebeu nenhuma das cinco teclas na página e o Tauri recebeu as cinco (sem o acelerador do menu); na rodada 5 (run 47735738396) nenhuma das duas cascas recebeu, porque a janela não ficou em primeiro plano (o primeiro plano foi para a janela de console do agente do próprio runner, `hosted-compute-agent`, mesmo com `AttachThreadInput`, `SwitchToThisWindow` e um clique no centro) e a janela ficou sem janela visível depois da primeira tecla. Não afirmo, então, nada sobre Ctrl+N/W/T/Tab no Windows. O resultado só vale como "a injeção por `keybd_event` no runner hospedado não é confiável"; medir as teclas no Windows pede uma máquina real ou um runner próprio com sessão interativa [N]. O Ctrl+Alt+K global, ao contrário, foi registrado e disparou nas duas cascas do Windows nos dois runs (o atalho é global e não depende do foco da janela) [V].


## Repetibilidade (segunda execução, run 47735738396, [V])

Fidelidade e teclas do Linux e do macOS saíram idênticas; as demais medidas variaram assim (rodada 4 → rodada 5): build Tauri Linux 145 → 181 s, Tauri Windows 317 → 215 s, Tauri macOS 198 → 201 s, Electron 2 a 11 s nos dois; RSS ociosa Linux Electron 854 → 852, Linux Tauri 755 → 765, Windows Electron 380 → 378, Windows Tauri 386 → 386, macOS Electron 531 → 531, macOS Tauri 479 → 412 MiB (o total do Tauri no macOS oscila porque os serviços WebKit vêm e vão [N]); PSS Linux Electron 387 → 392 e Tauri 549 → 550 MiB. O tempo de build do Tauri varia até 40 % entre execuções; o resto, menos de 3 %, com a exceção do macOS Tauri.

## Recomendação [proposta]

Não é a decisão; é a leitura do Claude para o dono decidir a Q6/N7.

- **Tauri** ganha em tamanho (de 9 a 12 MiB contra 256 a 358 MiB; de 3 MiB contra 117 a 155 MiB comprimido) e em avisos de licença (cerca de dois quintos do tamanho), e a memória por processo é igual ou menor no Windows e no macOS. Custo: o build é de 2 a 3 minutos a mais por sistema (145 a 317 s), a dependência do motor do sistema (WebKitGTK no Linux, com 104 pacotes e 237 MiB; WebView2 no Windows; WKWebView no macOS), três motores de renderização diferentes a testar, e as teclas que mudam por sistema.
- **Electron** ganha em previsibilidade: o mesmo Chromium nos três sistemas (a fidelidade ficou um pouco mais perto da referência), aceleradores e página com comportamento igual nos dois sistemas em que medi as teclas (Linux e macOS), e build de segundos. Custo: 256 a 358 MiB por instalação, e o pacote de avisos de licença do Chromium.
- Se a prioridade da Q6/N7 for **um comportamento de teclas e de renderização igual em todo sistema** (o mapa de teclas da N39, a fidelidade com o mockup), o Electron é a opção mais segura. Se for **tamanho de instalação e memória no Windows/macOS**, o Tauri vence, desde que o dono aceite testar três motores e tratar as teclas por sistema.
- Antes de decidir, falta o que este spike não mediu [N]: Wayland, o instalador e a atualização automática, a assinatura, a exibição da bandeja em cada ambiente de desktop do Linux, e a repetibilidade das medidas.
