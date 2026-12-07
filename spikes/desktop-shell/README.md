# Spike da casca desktop: Electron × Tauri (Fase 13, P1; D1, N451)

**Descartável.** Mede as duas cascas com a web atual do OTheater, na CI, nos três sistemas, para o dono
decidir a Q6/N7 (docs/13). Nada aqui entra no produto: o app desktop de verdade (P7 em diante) nasce
depois da decisão, em `packages/`. O spike fica fora do workspace do pnpm e do cargo, não muda
`pnpm-lock.yaml` nem `Cargo.lock`, e **não roda na máquina local** (baixa binários e crates): só a CI
roda. Resultado e recomendação: [RESULTADO.md](RESULTADO.md).

## O que tem

- `electron/`: a casca em Electron (`main.cjs`; versões exatas no `package.json`; empacotada com o
  `@electron/packager`, só a pasta, sem instalador).
- `tauri/`: a casca em Tauri 2 (`src-tauri/`, Rust; `tauri build --no-bundle`, só o binário).
- `ci/`: o que mede. `measure.mjs` é o driver (um por casca), `bus.mjs` o proxy local e o canal de
  eventos, `probe.js` o script que o proxy injeta na página, `os.mjs` e `win-*.ps1` a parte de cada
  sistema (memória, teclas, captura), `build.mjs` o build e os tamanhos, `summary.mjs` o resumo,
  `linux.sh`, `windows.ps1` e `macos.sh` os roteiros, `stub-shell.mjs` o ensaio local do driver.
- `../../.github/workflows/spike-desktop-shell.yml`: o workflow. Dispara no push da branch
  `fase13/p1-medicao-desktop` (só se mexer em `spikes/desktop-shell/**` ou no próprio workflow) e por
  `workflow_dispatch`. Não publica nada (sem release, tag nem segredo). Artefato JSON por sistema, 3 dias.

## O que as duas cascas fazem (as mesmas coisas)

Abrem a URL com o código (`OT_SPIKE_URL`) numa janela de 1000x640; registram o atalho global Ctrl+Alt+K e
os aceleradores de menu Ctrl+N, Ctrl+W, Ctrl+T e Ctrl+Tab; têm o ícone na bandeja; ao fechar a janela
ficam na bandeja. Contam o que acontece ao driver por `POST /event` e recebem comandos por
`GET /cmd` (hide, show, close, rect, quit). Ficam atrás do **proxy local** de `bus.mjs`: a CSP da web
do daemon só deixa a página falar com o próprio daemon, então o proxy reescreve Host, Origin e a CSP e
injeta o `probe.js`, que conta as teclas que chegam à página.

## O que se mede

Tamanho da pasta e comprimido (gzip -6 da concatenação); tempo de build; pacotes de sistema que o job
instalou (apt, no Linux); avisos de licença (`LICENSES.chromium.html` do Electron; crates do Tauri contra
`tools/verify/policy.json`); RSS da casca e dos filhos, ociosa (20 s) e com a peça do fake-agent
(`#script:slow`, 60 s); teclas que chegam à página e que disparam o acelerador do menu; atalho global com
a janela escondida; fechar vai para a bandeja; fidelidade de 3 telas (`shell`, `settings`, `shortcuts`)
cortadas da captura da tela e comparadas com o mockup pelo `comparePngs` de `packages/web/fidelity`
(importado, não copiado), com o mesmo limite (`threshold` 0,002, `pixelTolerance` 0,1). O que o sistema não
deixa medir sai como `{"unavailable": "<motivo>"}`, nunca inventado.

## Como roda (na CI)

`pnpm install`, `pnpm build`, `pnpm --filter @otheater/web build`, e então `ci/linux.sh` (sob `xvfb-run`,
com `openbox` e `xdotool`), `ci/windows.ps1` ou `ci/macos.sh`. O daemon é o do repositório, o mesmo
de `packages/web/e2e/daemon-harness.ts` (fake-agent, dados temporários, só 127.0.0.1): nenhum login,
credencial ou rede externa.

## Limites conhecidos

- O viewport é 1000x640 (e não 1024x900 como na fidelidade do repositório) para a janela caber na tela
  1024x768 dos runners do Windows e do macOS (barra de tarefas, barra de menus e a sombra de 8 px da janela sem moldura do Tauri no Windows).
- Teclas e atalho global dependem de a sessão ter área de trabalho e permissões: no macOS, o runner pode
  negar o `osascript` (Acessibilidade) e a captura da tela. Fica `unavailable` com o motivo.
- No macOS, a memória do WebKit do Tauri vive em serviços do sistema (`com.apple.WebKit.*`); o driver
  as soma à parte, e a conta é [N].
- A peça do fake-agent roda numa sessão direta que a página não está mostrando: o RSS com a peça mede o
  daemon ocupado e o stream de eventos, não o desenho de um chat longo.
