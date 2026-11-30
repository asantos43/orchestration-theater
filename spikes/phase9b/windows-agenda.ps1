# SPDX-License-Identifier: MPL-2.0
# Fase 9b, P16: o roteiro do Windows da agenda, que o DONO roda na máquina dele.
# Nenhum agente roda este script. Ele não lê credenciais, não faz login, não pede administrador
# e não toca no perfil real do OTheater: tudo vai para um PERFIL DE TESTE numa pasta temporária.
#
# O que ele faz:
#  1. confere os pré-requisitos (ot, node, git) e que NÃO existe nenhum gatilho real do OTheater
#     (tarefa agendada `otheater-run-*`): se existir, para, para não mexer nele;
#  2. cria o perfil de teste (pasta de dados, com o cofre `encrypted-file` e sem o Credential
#     Manager), um projeto git com um script de teste e o workflow `ot-agenda-teste` (um passo
#     `code`, sem cliente real, sem modelo e sem rede);
#  3. sobe o daemon desse perfil e abre um cenário de teste;
#  4. AGENDA 1: dispara em agora + 3 a 4 min. Você trava a tela (Win+L), espera e destrava;
#  5. AGENDA 2 (Modern Standby): mostra `powercfg /a`, dispara em agora + N min. Você põe a máquina
#     para dormir e a acorda DEPOIS do horário;
#  6. lê o histórico das duas, grava .\out\windows-agenda.txt, pausa para você olhar a aba Agenda
#     da TUI (F9) e limpa tudo: apaga as agendas, para o daemon de teste (por pid) e remove a
#     pasta temporária.
#
# Uso, num PowerShell comum (sem administrador), na pasta spikes\phase9b:
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\windows-agenda.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\windows-agenda.ps1 -MinutosStandby 20
# O `ot` vem do PATH; para usar outro binário, defina OT_BIN com o caminho dele.
# Se algo exigir administrador, o script para e diz; nada mais muda.
param(
  # Em quantos minutos a agenda 2 dispara. Dê tempo de pôr a máquina para dormir.
  [int]$MinutosStandby = 15
)
$ErrorActionPreference = 'Continue'

$work = Join-Path $env:TEMP ("ot-agenda-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
$data = Join-Path $work 'data'
$proj = Join-Path $work 'projeto'
$outDir = Join-Path $PSScriptRoot 'out'
$report = Join-Path $outDir 'windows-agenda.txt'
$wfId = 'ot-agenda-teste'
$linhas = New-Object System.Collections.Generic.List[string]
$schedules = New-Object System.Collections.Generic.List[string]
$daemonPids = New-Object System.Collections.Generic.List[int]
$oldDataDir = $env:OT_DATA_DIR

function Log([string]$t) {
  Write-Host $t
  $script:linhas.Add($t)
}

# Grava texto em UTF-8 sem BOM (o YAML e o JS do projeto de teste não gostam de BOM).
function Write-Utf8([string]$path, [string]$text) {
  [System.IO.File]::WriteAllText($path, $text, (New-Object System.Text.UTF8Encoding($false)))
}

# O `ot` do perfil de teste: sempre com --data-dir e sem perguntas. Devolve texto e código de saída.
function Invoke-Ot([string[]]$ArgList) {
  $all = @($ArgList) + @('--data-dir', $data, '--non-interactive')
  $text = (& $script:otExe @all 2>&1 | Out-String)
  return @{ Code = $LASTEXITCODE; Text = $text }
}

# O instante como DateTime UTC, venha como DateTime, número (epoch em ms) ou texto ISO.
function ConvertTo-Utc($v) {
  if ($null -eq $v -or "$v" -eq '') { return $null }
  if ($v -is [datetime]) { return $v.ToUniversalTime() }
  if ($v -is [long] -or $v -is [int] -or $v -is [double]) {
    return [DateTimeOffset]::FromUnixTimeMilliseconds([int64]$v).UtcDateTime
  }
  return [DateTimeOffset]::Parse("$v", [Globalization.CultureInfo]::InvariantCulture).UtcDateTime
}

# O histórico de execuções de uma agenda, pela API local do daemon de teste (token do próprio perfil
# de teste; ele nunca é impresso nem gravado no relatório).
function Get-Runs([string]$id) {
  try {
    $info = Get-Content (Join-Path $data 'api.json') -Raw | ConvertFrom-Json
    $token = (Get-Content (Join-Path $data 'api-token') -Raw).Trim()
    $r = Invoke-RestMethod -Uri ("{0}/v1/schedules/{1}/runs" -f $info.url.TrimEnd('/'), $id) `
      -Headers @{ Authorization = "Bearer $token" } -TimeoutSec 15
    if ($r -is [array]) { return $r }
    foreach ($nome in 'items', 'runs') {
      if ($r.PSObject.Properties[$nome]) { return @($r.$nome) }
    }
    return @($r)
  } catch {
    return $null
  }
}

# Espera (pelo relógio de parede, que continua depois do sono) uma execução da agenda terminar.
function Wait-Run([string]$id, [datetime]$quando, [int]$extraMin) {
  $limite = $quando.AddMinutes($extraMin)
  while ((Get-Date).ToUniversalTime() -lt $limite) {
    $runs = Get-Runs $id
    if ($runs) {
      $feito = @($runs | Where-Object { $_.state -in 'finished', 'failed', 'missed', 'skipped' })
      if ($feito.Count -gt 0) { return }
    }
    Start-Sleep -Seconds 5
  }
}

function Add-Historico([string]$rotulo, [string]$id, [datetime]$quando) {
  Log ''
  Log ("== {0} ({1}), marcada para {2:yyyy-MM-dd HH:mm}Z" -f $rotulo, $id, $quando)
  $runs = Get-Runs $id
  if ($null -eq $runs -or @($runs).Count -eq 0) {
    Log 'nenhuma execução registrada no histórico (não disparou nem foi marcada como perdida)'
    return
  }
  foreach ($r in $runs) {
    $sf = ConvertTo-Utc $r.scheduledFor
    $fi = ConvertTo-Utc $r.firedAt
    $fn = ConvertTo-Utc $r.finishedAt
    $late = if ($sf -and $fi) { [int64]($fi - $sf).TotalMilliseconds } else { $null }
    Log ("estado={0} id={1} scheduledFor={2:o} firedAt={3:o} finishedAt={4:o}" -f $r.state, $r.id, $sf, $fi, $fn)
    Log ("  lateMs(aprox, firedAt - scheduledFor)={0} motivo={1} workflowRunId={2}" -f $late, $r.reason, $r.workflowRunId)
  }
}

function Stop-Tudo {
  # Apaga as agendas de teste (o daemon de teste ainda está de pé: ele também retira o gatilho).
  foreach ($id in $script:schedules) {
    if ($script:otExe) { Invoke-Ot @('schedule', 'rm', $id, '--yes') | Out-Null }
  }
  # Para o daemon de teste, só por pid (nunca por nome) e com a árvore de processos dele.
  try {
    $api = Join-Path $data 'api.json'
    if (Test-Path $api) {
      $p = (Get-Content $api -Raw | ConvertFrom-Json).pid
      if ($p) { $script:daemonPids.Add([int]$p) }
    }
  } catch { }
  foreach ($p in ($script:daemonPids | Select-Object -Unique)) {
    taskkill /PID $p /T /F 2>&1 | Out-Null
  }
  Start-Sleep -Seconds 2
  # O pré-teste garantiu que não havia `otheater-run-*` antes; se o daemon de teste deixou um, é dele.
  $sobra = schtasks /query /fo csv /nh 2>$null | Where-Object { $_ -match 'otheater-run-' }
  foreach ($linha in $sobra) {
    $nome = ($linha -split '","')[0].Trim('"').TrimStart('\')
    if ($nome -like 'otheater-run-*') {
      schtasks /delete /tn $nome /f 2>&1 | Out-Null
      Write-Host "Gatilho de teste $nome apagado."
    }
  }
  $env:OT_DATA_DIR = $script:oldDataDir
  Remove-Item -Recurse -Force $script:work -ErrorAction SilentlyContinue
}

New-Item -ItemType Directory -Force -Path $outDir | Out-Null
$otExe = $null

try {
  # ---- 1. pré-requisitos ----
  $admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if ($admin) {
    Write-Host 'Aviso: este PowerShell está como administrador. O teste não precisa disso; prefira um comum.'
  }
  $otExe = if ($env:OT_BIN) { $env:OT_BIN } else {
    (Get-Command ot -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
  }
  if (-not $otExe -or -not (Test-Path $otExe)) {
    Write-Host 'Não achei o `ot` no PATH. Instale o OTheater ou aponte OT_BIN para o binário.'
    exit 1
  }
  foreach ($cmd in 'node', 'git') {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) {
      Write-Host "Não achei o '$cmd' no PATH; o projeto de teste precisa dele."
      exit 1
    }
  }
  $reais = schtasks /query /fo csv /nh 2>$null | Where-Object { $_ -match 'otheater-run-' }
  if ($reais) {
    Write-Host 'Já existe um gatilho do OTheater (tarefa agendada `otheater-run-*`) neste usuário.'
    Write-Host 'Para não mexer nele, o roteiro para aqui. Apague ou renomeie o gatilho e rode de novo.'
    $reais | ForEach-Object { Write-Host "  $_" }
    exit 1
  }

  # ---- 2. perfil de teste ----
  New-Item -ItemType Directory -Force -Path $data, (Join-Path $proj 'scripts') | Out-Null
  $env:OT_DATA_DIR = $data   # qualquer chamada sem --data-dir também cai no perfil de teste
  # `encrypted-file` evita o Credential Manager real; `locale: en` fixa a frase que o script lê.
  Write-Utf8 (Join-Path $data 'config.yaml') @'
adapters:
  vault: encrypted-file
ui:
  locale: en
'@
  Write-Utf8 (Join-Path $proj 'scripts\stamp.mjs') @'
// Script de teste: só carimba a hora e o id da execução em stamp.txt. Não chama cliente nenhum.
import { appendFileSync } from 'node:fs';
appendFileSync('stamp.txt', `${new Date().toISOString()} run=${process.env.OT_RUN_ID ?? '?'}\n`);
process.stdout.write(JSON.stringify({ stamped: true }) + '\n');
'@
  $wfFile = Join-Path $work "$wfId.yaml"
  Write-Utf8 $wfFile @"
id: $wfId
version: 1.0.0
engine: '>=1 <2'
description: 'Teste da agenda (Fase 9b, P16): um script que carimba a hora, sem cliente real.'
nodes:
  stamp: { step: code, params: { script: scripts/stamp.mjs, timeout: 1m } }
edges:
  - stamp -> done when output.exit_code == 0
  - stamp -> failed
"@
  Push-Location $proj
  git init -q 2>&1 | Out-Null
  git add scripts/stamp.mjs 2>&1 | Out-Null
  git -c user.name=ot-teste -c user.email=ot-teste@example.invalid commit -q -m teste 2>&1 | Out-Null
  Pop-Location

  # ---- 3. daemon de teste e cenário ----
  Write-Host 'Subindo o daemon do perfil de teste...'
  $d = Start-Process -FilePath $otExe -ArgumentList @('daemon', '--data-dir', $data, '--non-interactive') `
    -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $work 'daemon.out.txt') -RedirectStandardError (Join-Path $work 'daemon.err.txt')
  $daemonPids.Add($d.Id)
  $pronto = $false
  for ($i = 0; $i -lt 30 -and -not $pronto; $i++) {
    Start-Sleep -Seconds 2
    if ((Test-Path (Join-Path $data 'api.json')) -and (Test-Path (Join-Path $data 'api-token'))) {
      $pronto = ((Invoke-Ot @('schedule', 'list')).Code -eq 0)
    }
  }
  if (-not $pronto) {
    Write-Host 'O daemon de teste não respondeu em 60 s. Saída dele:'
    Get-Content (Join-Path $work 'daemon.err.txt') -ErrorAction SilentlyContinue | Select-Object -Last 20
    exit 1
  }

  $vazio = Join-Path $work 'stdin-vazio.txt'
  Write-Utf8 $vazio ''
  $chat = Start-Process -FilePath $otExe -ArgumentList @('chat', '--repo', $proj, '--data-dir', $data, '--non-interactive') `
    -WindowStyle Hidden -PassThru -RedirectStandardInput $vazio `
    -RedirectStandardOutput (Join-Path $work 'chat.out.txt') -RedirectStandardError (Join-Path $work 'chat.err.txt')
  if (-not $chat.WaitForExit(60000)) { taskkill /PID $chat.Id /T /F 2>&1 | Out-Null }
  $chatOut = Get-Content (Join-Path $work 'chat.out.txt') -Raw -ErrorAction SilentlyContinue
  if (-not ($chatOut -match 'scenario (\S+?)\. Type')) {
    Write-Host 'Não consegui abrir o cenário de teste. Saída do `ot chat`:'
    Write-Host $chatOut
    exit 1
  }
  $scenario = $Matches[1]

  $save = Invoke-Ot @('flow', 'save', $wfFile, '--activate')
  if ($save.Code -ne 0) { Write-Host "Falha ao salvar o workflow de teste:`n$($save.Text)"; exit 1 }

  Log "Roteiro da agenda, Fase 9b P16 (perfil de teste em pasta temporária; o perfil real não foi tocado)."
  Log ("início: {0:yyyy-MM-dd HH:mm:ss}Z; PowerShell {1}" -f (Get-Date).ToUniversalTime(), $PSVersionTable.PSVersion)
  Log ("sistema: {0}" -f [Environment]::OSVersion.VersionString)

  # ---- 4. agenda 1: tela travada ----
  $quando1 = (Get-Date).ToUniversalTime().AddMinutes(4)
  $quando1 = $quando1.AddSeconds(-$quando1.Second).AddMilliseconds(-$quando1.Millisecond)
  $add1 = Invoke-Ot @('schedule', 'add', $wfId, '--at', $quando1.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'"), '--scenario', $scenario, '--os-trigger', 'off', '--yes')
  if ($add1.Code -ne 0 -or -not ($add1.Text -match '(SCH\d+)')) { Write-Host "Falha ao criar a agenda 1:`n$($add1.Text)"; exit 1 }
  $sch1 = $Matches[1]
  $schedules.Add($sch1)
  Write-Host ''
  Write-Host ("AGENDA 1 criada ({0}): dispara às {1:HH:mm} (horário local, {2:HH:mm}Z)." -f $sch1, $quando1.ToLocalTime(), $quando1)
  Write-Host 'Agora TRAVE A TELA (Win+L), espere passar do horário, destrave e volte a este PowerShell.'
  Read-Host 'Depois de destravar, aperte Enter (se ainda faltar tempo, o script espera o disparo)'
  Wait-Run $sch1 $quando1 10

  # ---- 5. agenda 2: Modern Standby ----
  $pw = (powercfg /a 2>&1 | Out-String)
  Write-Host ''
  Write-Host '--- powercfg /a ---'
  Write-Host $pw
  $disponiveis = ($pw -split '(?im)^.*(not available|n.o est.o dispon).*$')[0]
  $modern = ($disponiveis -match 'S0')
  $quando2 = (Get-Date).ToUniversalTime().AddMinutes($MinutosStandby)
  $quando2 = $quando2.AddSeconds(-$quando2.Second).AddMilliseconds(-$quando2.Millisecond)
  $add2 = Invoke-Ot @('schedule', 'add', $wfId, '--at', $quando2.ToString("yyyy-MM-dd'T'HH:mm:ss'Z'"), '--scenario', $scenario, '--yes')
  if ($add2.Code -ne 0 -or -not ($add2.Text -match '(SCH\d+)')) { Write-Host "Falha ao criar a agenda 2:`n$($add2.Text)"; exit 1 }
  $sch2 = $Matches[1]
  $schedules.Add($sch2)
  Write-Host ("AGENDA 2 criada ({0}): dispara às {1:HH:mm} (horário local, {2:HH:mm}Z)." -f $sch2, $quando2.ToLocalTime(), $quando2)
  Write-Host ("Agora ponha a máquina para DORMIR (Iniciar, Energia, Suspender) e a acorde DEPOIS das {0:HH:mm}." -f $quando2.ToLocalTime())
  Write-Host 'Volte a este PowerShell e, só então, aperte Enter.'
  Read-Host 'Enter, depois de acordar a máquina'
  Wait-Run $sch2 $quando2 10

  # ---- 6. relatório ----
  Log ''
  Log '--- powercfg /a (estados de sono desta máquina) ---'
  $pw -split '\r?\n' | ForEach-Object { Log $_ }
  Log ("Modern Standby (heurística: S0 antes de 'not available'/'não estão disponíveis') [N]: {0}" -f $(if ($modern) { 'sim' } else { 'não' }))
  Add-Historico 'AGENDA 1 (tela travada)' $sch1 $quando1
  Add-Historico 'AGENDA 2 (máquina dormindo, Modern Standby se a heurística acima deu sim)' $sch2 $quando2
  Log ''
  Log '--- stamp.txt do projeto de teste (uma linha por execução do script) ---'
  $stamp = Join-Path $proj 'stamp.txt'
  if (Test-Path $stamp) { Get-Content $stamp | ForEach-Object { Log $_ } } else { Log '(vazio: o script não rodou)' }
  Log ''
  Log '--- gatilho do sistema (schtasks) do daemon de teste ---'
  $q = (schtasks /query /tn otheater-run-next /v /fo list 2>&1 | Out-String)
  ($q -split '\r?\n' | Where-Object { $_ -match 'TaskName|Nome da tarefa|Next Run|Pr.xima|Status|Wake|Last Run|.ltima' }) | ForEach-Object { Log $_ }
  Log ''
  Log 'Nota: o resultado fica [N] até alguém ler este arquivo (lateMs é firedAt menos scheduledFor, uma aproximação do evento schedule.fired).'
  Write-Utf8 $report (($linhas -join "`r`n") + "`r`n")
  Write-Host ''
  Write-Host "Relatório gravado em $report."

  # ---- 7. olhar a TUI, depois limpar ----
  Write-Host ''
  Write-Host 'Para olhar a aba Agenda (F9), abra OUTRO PowerShell e rode:'
  Write-Host ("  `"{0}`" tui --data-dir `"{1}`"" -f $otExe, $data)
  Read-Host 'Depois de olhar (ou se não quiser), aperte Enter para apagar as agendas, parar o daemon de teste e limpar'
} catch {
  Write-Host "O roteiro falhou: $_"
  if ($linhas.Count -gt 0) { Write-Utf8 $report (($linhas -join "`r`n") + "`r`n") }
  exit 1
} finally {
  Stop-Tudo
}
Write-Host "Pronto: as agendas de teste, o daemon de teste e a pasta temporária foram apagados. Resultado em $report."
