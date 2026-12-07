# SPDX-License-Identifier: MPL-2.0
# Fase 13, P1 (CI, windows-latest): mede o Electron e o Tauri com a web atual.
# Roda da raiz do repositorio, depois de `pnpm install`, `pnpm build` e `pnpm --filter @otheater/web build`.
# Teclas por keybd_event e captura por CopyFromScreen dependem de a sessao ter area de trabalho:
# o que falhar vira "unavailable" no JSON.
$ErrorActionPreference = 'Continue'
$repo = (Get-Location).Path
$ci = Join-Path $repo 'spikes/desktop-shell/ci'
$tempRoot = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
$out = Join-Path $tempRoot 'desktop-shell'
New-Item -ItemType Directory -Force -Path $out | Out-Null
function Log($text) { Write-Host ("[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $text) }

Log 'Chromium do Playwright (so a referencia da fidelidade)'
pnpm --filter '@otheater/web' exec playwright-core install chromium *> (Join-Path $out 'playwright-install.log')
if ($LASTEXITCODE -ne 0) { Log 'playwright install falhou (fidelidade fica unavailable)' }

Log 'Electron: build'
node (Join-Path $ci 'build.mjs') shell --shell electron --repo $repo --out (Join-Path $out 'electron-build.json') --exe-out (Join-Path $out 'electron.exe.txt')
if ($LASTEXITCODE -ne 0) { Log 'build do electron falhou' }
Log 'Tauri: build'
node (Join-Path $ci 'build.mjs') shell --shell tauri --repo $repo --out (Join-Path $out 'tauri-build.json') --exe-out (Join-Path $out 'tauri.exe.txt')
if ($LASTEXITCODE -ne 0) { Log 'build do tauri falhou' }

foreach ($shellName in 'electron', 'tauri') {
  $marker = Join-Path $out "$shellName.exe.txt"
  if ((Test-Path $marker) -and ((Get-Item $marker).Length -gt 0)) {
    $exe = (Get-Content $marker -Raw).Trim()
    Log "medicao: $shellName"
    node (Join-Path $ci 'measure.mjs') --shell $shellName --bin $exe --repo $repo --out (Join-Path $out "$shellName.json")
    if ($LASTEXITCODE -ne 0) { Log "medicao do $shellName falhou" }
  } else {
    Log "sem binario do ${shellName}: medicao pulada"
  }
}

node (Join-Path $ci 'summary.mjs') $out $env:GITHUB_STEP_SUMMARY
Log 'fim'
exit 0
