# SPDX-License-Identifier: MPL-2.0
# Fase 10b, P1 (item 4): o roteiro curto do Windows, que o DONO roda na máquina dele.
# Nenhum agente roda este script. Ele não lê credenciais, não faz login e não guarda senha.
#
# 1. cria uma tarefa agendada de TESTE ("executar estando o usuário conectado ou não"), com o
#    principal S4U (sem senha guardada), que chama cada cliente com um prompt curto e modelo barato;
# 2. dispara a tarefa uma vez (`schtasks /run`) e espera até 5 minutos;
# 3. copia o resultado para .\out\windows-roteiro.txt e apaga a tarefa e a pasta temporária.
#
# Uso, num PowerShell comum (sem administrador), na pasta spikes\no-session:
#   powershell -NoProfile -ExecutionPolicy Bypass -File .\windows-roteiro.ps1
# Os modelos podem ser trocados pelas variáveis OT_NS_MODEL_CLAUDE, OT_NS_MODEL_CODEX e
# OT_NS_MODEL_OPENCODE. Se a criação da tarefa pedir administrador ou senha, o script para e diz.
$ErrorActionPreference = 'Continue'
$taskName = 'OTheaterRoteiroTeste'
$me = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$work = Join-Path $env:TEMP ("ot-roteiro-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
$outDir = Join-Path $PSScriptRoot 'out'
New-Item -ItemType Directory -Force -Path $work, $outDir | Out-Null
$result = Join-Path $work 'result.txt'
$done = Join-Path $work 'done.txt'

$mClaude = if ($env:OT_NS_MODEL_CLAUDE) { $env:OT_NS_MODEL_CLAUDE } else { 'haiku' }
$mCodex = if ($env:OT_NS_MODEL_CODEX) { $env:OT_NS_MODEL_CODEX } else { 'gpt-6-luna' }
$mOpencode = if ($env:OT_NS_MODEL_OPENCODE) { $env:OT_NS_MODEL_OPENCODE } else { 'openai/gpt-6-luna' }

# O script que a tarefa roda. Só registra a saída e o código de saída; o texto é cortado.
$taskScript = Join-Path $work 'task.ps1'
@"
`$ErrorActionPreference = 'Continue'
`$r = '$result'
"user=`$([Environment]::UserName) session=`$([System.Diagnostics.Process]::GetCurrentProcess().SessionId) interactive=`$([Environment]::UserInteractive)" | Set-Content `$r
function Probe(`$name, [scriptblock]`$cmd) {
  `$t0 = Get-Date
  try { `$out = & `$cmd 2>&1 | Out-String } catch { `$out = "erro: `$_" }
  `$code = `$LASTEXITCODE
  `$secs = [int]((Get-Date) - `$t0).TotalSeconds
  `$head = (`$out -replace '\s+', ' ').Trim()
  if (`$head.Length -gt 300) { `$head = `$head.Substring(0, 300) }
  "== `$name exit=`$code segundos=`$secs saída: `$head" | Add-Content `$r
}
Probe 'claude' { claude -p 'Responda só: ok' --model '$mClaude' --effort low --tools '' --no-session-persistence }
Probe 'codex' { codex exec --skip-git-repo-check --ephemeral -s read-only -m '$mCodex' -c model_reasoning_effort=low 'Responda só: ok' }
Probe 'opencode' { opencode run -m '$mOpencode' 'Responda só: ok' }
'done' | Set-Content '$done'
"@ | Set-Content -Encoding UTF8 $taskScript

try {
  $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$taskScript`""
  $trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).Date.AddHours(23).AddMinutes(59)
  $principal = New-ScheduledTaskPrincipal -UserId $me -LogonType S4U -RunLevel Limited
  Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Force -ErrorAction Stop | Out-Null
} catch {
  Write-Host "A tarefa S4U não foi criada: $_"
  Write-Host 'Se pediu administrador, rode de novo num PowerShell como administrador; nada mais muda.'
  Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
  exit 1
}

schtasks /run /tn $taskName | Out-Null
for ($i = 0; $i -lt 60 -and -not (Test-Path $done); $i++) { Start-Sleep -Seconds 5 }

$info = Get-ScheduledTaskInfo -TaskName $taskName -ErrorAction SilentlyContinue
$report = Join-Path $outDir 'windows-roteiro.txt'
"tarefa: S4U, usuário $me, LastTaskResult=$($info.LastTaskResult), terminou=$(Test-Path $done)" | Set-Content $report
if (Test-Path $result) { Get-Content $result | Add-Content $report }
else { 'a tarefa não gravou resultado' | Add-Content $report }

Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
Write-Host "Resultado em $report (a tarefa de teste já foi apagada)."
Get-Content $report
