# SPDX-License-Identifier: MPL-2.0
# Spike descartavel (Fase 13, P1): manda uma combinacao de teclas ao Windows (keybd_event), depois de
# trazer a janela do processo para a frente. Uso: win-keys.ps1 -Keys "ctrl+alt+k" [-ProcessId 123]
param([string]$Keys, [int]$ProcessId = 0)
$ErrorActionPreference = 'Stop'
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class SpikeKeys {
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
}
"@
if ($ProcessId -gt 0) {
  $p = Get-Process -Id $ProcessId -ErrorAction SilentlyContinue
  if ($p -and $p.MainWindowHandle -ne 0) {
    [SpikeKeys]::ShowWindow($p.MainWindowHandle, 5) | Out-Null
    [SpikeKeys]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
    Start-Sleep -Milliseconds 300
  }
}
$map = @{ ctrl = 0x11; alt = 0x12; shift = 0x10; tab = 0x09; win = 0x5B }
$codes = @()
foreach ($part in $Keys.ToLower().Split('+')) {
  if ($map.ContainsKey($part)) { $codes += [byte]$map[$part] }
  elseif ($part.Length -eq 1) { $codes += [byte][char]$part.ToUpper() }
  else { throw "unknown key: $part" }
}
foreach ($c in $codes) { [SpikeKeys]::keybd_event($c, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40 }
[array]::Reverse($codes)
foreach ($c in $codes) { [SpikeKeys]::keybd_event($c, 0, 2, [UIntPtr]::Zero); Start-Sleep -Milliseconds 40 }
