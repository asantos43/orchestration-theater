# SPDX-License-Identifier: MPL-2.0
# Spike descartavel (Fase 13, P1): a tabela de processos do Windows em JSON (pid, pai, working set, privado).
$ErrorActionPreference = 'Stop'
Get-CimInstance Win32_Process |
  Select-Object ProcessId, ParentProcessId, WorkingSetSize, PrivatePageCount, Name |
  ConvertTo-Json -Compress
