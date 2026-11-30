# SPDX-License-Identifier: MPL-2.0
# Fase 10b, P1 (CI, windows-latest): o daemon do repositório, com o `fake-agent`, sem login.
# Roda da raiz do repositório, depois de `pnpm install` e `pnpm build`. Só no runner descartável.
#
# 1. controle: a sonda no contexto normal do runner (e um blob DPAPI gravado nele);
# 2. uma tarefa agendada de TESTE com `Register-ScheduledTask` e o principal `-LogonType S4U` (sem
#    senha guardada e sem sessão interativa), disparada com `schtasks /run`, que roda a
#    sonda (daemon + fake-agent + DPAPI + Credential Manager) naquele logon;
# 3. o blob gravado pela tarefa é aberto aqui, no contexto normal (e o do controle, na tarefa);
# 4. a tarefa é apagada.
$ErrorActionPreference = 'Continue'
$repo = (Get-Location).Path
$out = Join-Path $env:RUNNER_TEMP 'no-session'
New-Item -ItemType Directory -Force $out | Out-Null
$node = (Get-Command node).Source
$probe = Join-Path $repo 'spikes\no-session\ci\service-probe.mjs'
$extrasPs1 = Join-Path $repo 'spikes\no-session\ci\windows-extras.ps1'
$taskName = 'OTheaterNoSessionProbe'
$me = (whoami)

function Log($m) { Write-Host ("[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m) }

Log '1. controle (contexto normal do runner)'
$blobControl = Join-Path $out 'dpapi-control.bin'
$blobTask = Join-Path $out 'dpapi-task.bin'
$extrasControl = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File $extrasPs1 -WriteBlob $blobControl"
& $node $probe --repo $repo --out (Join-Path $out 'windows-control.json') --label windows-control --extras $extrasControl

Log "2. tarefa S4U de teste ($taskName)"
$taskScript = Join-Path $out 'task-run.ps1'
$extrasTask = "powershell.exe -NoProfile -ExecutionPolicy Bypass -File $extrasPs1 -WriteBlob $blobTask -ReadBlob $blobControl"
@(
  "`$ErrorActionPreference = 'Continue'",
  "& '$node' '$probe' --repo '$repo' --out '$(Join-Path $out 'windows-s4u.json')' --label windows-s4u-task --extras '$extrasTask' *> '$(Join-Path $out 'task-console.txt')'",
  "'done' | Set-Content '$(Join-Path $out 'task-done.txt')'"
) | Set-Content -Encoding ascii $taskScript

# `schtasks /create /ru <usuário> /NP` pede a senha no runner (medido em 2026-11-29); o logon S4U
# vem do principal `-LogonType S4U` do Register-ScheduledTask, que não guarda senha.
try {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File $taskScript"
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date.AddHours(23).AddMinutes(59)
  $principalIn = New-ScheduledTaskPrincipal -UserId $me -LogonType S4U -RunLevel Limited
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principalIn -Force | Out-Null
  "exit=0 Register-ScheduledTask S4U" | Set-Content (Join-Path $out 'schtasks-create.txt')
  Log 'Register-ScheduledTask S4U: ok'
} catch {
  "exit=1 Register-ScheduledTask: $($_.Exception.Message)" | Set-Content (Join-Path $out 'schtasks-create.txt')
  Log ("Register-ScheduledTask falhou: " + $_.Exception.Message)
}
try {
  $principal = (Get-ScheduledTask -TaskName $taskName).Principal
  "LogonType=$($principal.LogonType) RunLevel=$($principal.RunLevel) UserId=$($principal.UserId)" | Set-Content (Join-Path $out 'task-principal.txt')
} catch {
  "erro: $($_.Exception.Message)" | Set-Content (Join-Path $out 'task-principal.txt')
}

$run = (schtasks /run /tn $taskName 2>&1 | Out-String)
"exit=$LASTEXITCODE $run" | Set-Content (Join-Path $out 'schtasks-run.txt')
Log ("schtasks /run exit=$LASTEXITCODE")

$done = Join-Path $out 'task-done.txt'
$deadline = (Get-Date).AddSeconds(180)
while (-not (Test-Path $done) -and (Get-Date) -lt $deadline) { Start-Sleep -Seconds 2 }
Log ("tarefa terminou: " + (Test-Path $done))
try {
  $info = Get-ScheduledTaskInfo -TaskName $taskName
  "LastTaskResult=$($info.LastTaskResult) LastRunTime=$($info.LastRunTime)" | Set-Content (Join-Path $out 'task-info.txt')
} catch {
  "erro: $($_.Exception.Message)" | Set-Content (Join-Path $out 'task-info.txt')
}

Log '3. o blob gravado pela tarefa, aberto no contexto normal'
$back = (powershell.exe -NoProfile -ExecutionPolicy Bypass -File $extrasPs1 -ReadBlob $blobTask) | Out-String
$back | Set-Content (Join-Path $out 'dpapi-task-blob-read-in-control.json')

Log '4. apaga a tarefa'
Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
Log 'fim'

if ($env:GITHUB_STEP_SUMMARY) {
  & $node (Join-Path $repo 'spikes\no-session\ci\summary.mjs') $out | Add-Content -Encoding utf8 $env:GITHUB_STEP_SUMMARY
}
exit 0
