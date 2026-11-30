# SPDX-License-Identifier: MPL-2.0
# Fase 10b, P1 (CI, Windows): o DPAPI e o Credential Manager no contexto em que roda (a tarefa S4U
# sem login, ou o contexto normal do runner). Só segredos de teste, só no runner descartável.
# Escreve UM JSON no stdout (o service-probe.mjs o lê).
#
# -WriteBlob <arquivo>  grava um blob protegido (DPAPI, escopo do usuário) neste contexto;
# -ReadBlob <arquivo>   tenta abrir um blob gravado em OUTRO contexto (mesma conta).
param(
  [string]$WriteBlob = '',
  [string]$ReadBlob = ''
)
$ErrorActionPreference = 'Continue'
Add-Type -AssemblyName System.Security

function Try-Step([scriptblock]$Block) {
  try { & $Block } catch { 'erro: ' + ($_.Exception.Message -replace '\s+', ' ') }
}

$secret = [System.Text.Encoding]::UTF8.GetBytes('test-secret')
$result = [ordered]@{ outcome = 'windows_extras' }
$result.whoami = (whoami)
$result.sessionId = (Get-Process -Id $PID).SessionId
$result.userInteractive = [Environment]::UserInteractive
$result.profileLoaded = Test-Path 'HKCU:\Software'
$result.userProfileDirExists = Test-Path $env:USERPROFILE

# DPAPI, escopo do usuário: protege e abre aqui mesmo.
$result.dpapiCurrentUserRoundTrip = Try-Step {
  $blob = [System.Security.Cryptography.ProtectedData]::Protect($secret, $null, 'CurrentUser')
  $back = [System.Security.Cryptography.ProtectedData]::Unprotect($blob, $null, 'CurrentUser')
  if ([System.Text.Encoding]::UTF8.GetString($back) -eq 'test-secret') { 'ok' } else { 'conteúdo diferente' }
}
# DPAPI, escopo da máquina (não depende de perfil de usuário).
$result.dpapiLocalMachineRoundTrip = Try-Step {
  $blob = [System.Security.Cryptography.ProtectedData]::Protect($secret, $null, 'LocalMachine')
  $back = [System.Security.Cryptography.ProtectedData]::Unprotect($blob, $null, 'LocalMachine')
  if ([System.Text.Encoding]::UTF8.GetString($back) -eq 'test-secret') { 'ok' } else { 'conteúdo diferente' }
}

if ($WriteBlob -ne '') {
  $result.dpapiBlobWritten = Try-Step {
    $blob = [System.Security.Cryptography.ProtectedData]::Protect($secret, $null, 'CurrentUser')
    [System.IO.File]::WriteAllBytes($WriteBlob, $blob)
    'ok'
  }
}
if ($ReadBlob -ne '') {
  $result.dpapiBlobFromOtherContext = Try-Step {
    if (-not (Test-Path $ReadBlob)) { return 'sem arquivo' }
    $blob = [System.IO.File]::ReadAllBytes($ReadBlob)
    $back = [System.Security.Cryptography.ProtectedData]::Unprotect($blob, $null, 'CurrentUser')
    if ([System.Text.Encoding]::UTF8.GetString($back) -eq 'test-secret') { 'ok' } else { 'conteúdo diferente' }
  }
}

# Credential Manager: grava, lista e apaga uma credencial de teste (genérica, escopo do usuário).
$target = 'ot-ns-test'
$add = (cmdkey /generic:$target /user:ot-ns /pass:test-secret 2>&1 | Out-String).Trim()
$addExit = $LASTEXITCODE
$list = (cmdkey /list:$target 2>&1 | Out-String) -replace '\s+', ' '
$listExit = $LASTEXITCODE
$del = (cmdkey /delete:$target 2>&1 | Out-String).Trim()
$delExit = $LASTEXITCODE
$result.credentialManager = [ordered]@{
  addExit = $addExit
  addText = $add.Substring(0, [Math]::Min(160, $add.Length))
  listExit = $listExit
  listFoundTarget = ($list -match $target)
  deleteExit = $delExit
}

$result | ConvertTo-Json -Compress -Depth 5
